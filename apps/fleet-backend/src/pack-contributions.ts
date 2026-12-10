import { defineDoc, type AnyTask, type Extension, type Registry, type TaskDefinition, type TaskId, type ToolExecutionResult, type ToolPark, type ToolRegistration } from "@earendil-works/pi-durable";
import type { JsonValue } from "@earendil-works/chord/json";
import type { PackContributions, PackDocument, PackExtension, PackJob } from "../../fleet-sdk/src/node/pack-host.js";
import type { Jobs } from "./jobs.js";
import { invalid } from "./errors.js";
import type { ManagedAgentPolicy } from "../../fleet-sdk/src/node/pack-host.js";

export const ManagedAgents = defineDoc<{
  items: Record<string, { packId: string; key: string; agentId: number; policy: ManagedAgentPolicy }>;
}>({
  kind: "fleet.managed-agents", version: 1, scope: "session", initial: () => ({ items: {} }), checkpointWhen: () => false,
});
export const PackDrain = defineDoc<{ items: Record<string, { tasks: number[]; submissions: number[] }> }>({
  kind: "fleet.pack-drain", version: 1, scope: "session", initial: () => ({ items: {} }), checkpointWhen: () => false,
});
export type PackOwnership = { extensions: string[]; optional: string[]; tools: string[]; tasks: string[]; documents: string[]; jobs: string[] };
export const PackMembers = defineDoc<{ items: Record<string, PackOwnership> }>({
  kind: "fleet.pack-members", version: 1, scope: "session", initial: () => ({ items: {} }), checkpointWhen: () => false,
});

export interface ContributionBundle {
  id: string;
  extensions: PackExtension[];
  definitions: Extension;
  documents: readonly PackDocument[];
  jobs: readonly PackJob[];
  taskNames: Set<string>;
  readOnlyTools: ReadonlySet<string>;
}
/** Names are globally owned even when two packs contribute only to disjoint sessions. */
export function validateContributionOwnership(bundles: Iterable<ContributionBundle>, retained: readonly { id: string; members: PackOwnership }[] = []) {
  const owners = new Map<string, string>();
  const claim = (kind: string, name: string, id: string) => {
    const key = `${kind}:${name}`, owner = owners.get(key);
    if (owner !== undefined && owner !== id) throw invalid(`${kind} collision: ${name} is owned by ${owner}`);
    owners.set(key, id);
  };
  for (const { id, members } of retained) {
    for (const name of members.extensions) claim("Extension", name, id);
    for (const name of members.tools ?? []) claim("Tool", name, id);
    for (const name of members.tasks ?? []) claim("Task", name, id);
    for (const name of members.documents ?? []) claim("Document", name, id);
    for (const name of members.jobs ?? []) claim("Job", name, id);
  }
  for (const bundle of bundles) {
    for (const { extension } of bundle.extensions) {
      claim("Extension", extension.name, bundle.id);
      for (const tool of extension.tools ?? []) claim("Tool", tool.name, bundle.id);
    }
    for (const name of bundle.taskNames) claim("Task", name, bundle.id);
    for (const { token } of bundle.documents) claim("Document", token.definition.kind, bundle.id);
    for (const job of bundle.jobs) claim("Job", job.definition.id, bundle.id);
  }
}

/**
 * Earlier Fleet pack runtimes returned `content`; pi-durable 1.6 consumes `output`.
 * Normalize the actual result shape so archived SDK-1 packs keep their model-visible output.
 * Parks are tagged unions since pi-durable 1.6.1 (`{ kind: "sleep" | "wait" }`); they pass through untouched.
 */
function adaptToolResult(result: ToolExecutionResult | ToolPark): ToolExecutionResult | ToolPark {
  if ("kind" in result && (result.kind === "sleep" || result.kind === "wait")) return result;
  if ("sleep" in result || "wait" in result) return result; // legacy untagged parks
  const legacy = result as ToolExecutionResult & { content?: ToolExecutionResult["output"] };
  if (!Object.hasOwn(legacy, "content")) return result;
  const { content, ...metadata } = legacy;
  return { ...metadata, output: legacy.output ?? content } as ToolExecutionResult;
}
function preserveLegacyDocumentCheckpoint(token: PackDocument["token"]) {
  const definition = token.definition as { checkpointWhen?: unknown };
  if (typeof definition.checkpointWhen === "function") return;
  // pi-durable 1.0.3 skipped checkpoint selection when the callback was absent.
  Object.defineProperty(definition, "checkpointWhen", { value: () => false, configurable: true });
}

/**
 * SDK-1 archives can bundle document tokens inside job helpers rather than
 * declare them as panel documents. Normalize those tokens at their transaction
 * boundary too; never replace an explicitly declared checkpoint policy.
 */
function legacySdkBoundary<T extends object>(target: T): T {
  return new Proxy(target, {
    get(object, key) {
      const method = Reflect.get(object, key, object);
      if (typeof method !== "function") return method;
      if (key === "doc") return (token: PackDocument["token"], ...args: unknown[]) => {
        preserveLegacyDocumentCheckpoint(token);
        return Reflect.apply(method, object, [token, ...args]);
      };
      if (key === "commit") return (change: (...args: unknown[]) => unknown, ...args: unknown[]) =>
        Reflect.apply(method, object, [(tx: object, ...rest: unknown[]) => change(legacySdkBoundary(tx), ...rest), ...args]);
      return method.bind(object);
    },
  });
}
/** Per-session ownership catalog. Validation is pure; publication happens only after every session validates. */
export class SessionPacks {
  readonly bundles = new Map<string, ContributionBundle>();
  constructor(readonly registry: Registry, readonly coreJobs: Jobs, private readonly active: (id: string) => boolean,
    private readonly admitTool: (id: string, taskId: TaskId) => boolean | Promise<boolean>) {}
  prepare(id: string, contributions: PackContributions): ContributionBundle {
    if (this.bundles.has(id)) throw invalid(`Pack ${id} already contributes to this session`);
    const extensions = [...(contributions.extensions ?? [])];
    if (contributions.tools?.length) extensions.push({ extension: { name: `${id}.tools`, tools: contributions.tools }, selection: "optional", title: "Pack tools", description: `Tools provided by ${id}` });
    const snapshot = this.registry.snapshot();
    const extensionNames = new Set(snapshot.installed().map((extension) => extension.name));
    const toolNames = new Set(snapshot.tools().map(({ tool }) => tool.name));
    const taskNames = new Set(snapshot.tasks().map((task) => task.definition.name));
    const ownedTools = new Map<string, ToolRegistration>();
    const ownedTasks = new Map<string, AnyTask>();
    const addTask = (task: AnyTask) => {
      const name = task.definition.name, previous = ownedTasks.get(name);
      if (taskNames.has(name) || (previous !== undefined && previous.definition !== task.definition)) throw invalid(`Task collision: ${name}`);
      ownedTasks.set(name, task);
    };
    for (const member of extensions) {
      if (!member.extension.name || extensionNames.has(member.extension.name)) throw invalid(`Extension collision: ${member.extension.name}`);
      extensionNames.add(member.extension.name);
      for (const tool of member.extension.tools ?? []) {
        const previous = ownedTools.get(tool.name);
        if (toolNames.has(tool.name) || (previous !== undefined && previous !== tool)) throw invalid(`Tool collision: ${tool.name}`);
        ownedTools.set(tool.name, tool);
      }
      for (const task of member.extension.tasks ?? []) addTask(task);
    }
    const readOnlyTools = new Set(contributions.readOnlyTools ?? []);
    if ([...readOnlyTools].some((name) => !ownedTools.has(name))) throw invalid("Read-only tool declarations must name tools owned by this pack");
    const jobs = contributions.jobs ?? [];
    const jobIds = new Set([...this.coreJobs.defs, ...[...this.bundles.values()].flatMap((bundle) => bundle.jobs.map((job) => job.definition))].map((def) => def.id));
    for (const job of jobs) {
      if (jobIds.has(job.definition.id)) throw invalid(`Job collision: ${job.definition.id}`);
      if (!job.definition.phases.length) throw invalid(`Job ${job.definition.id} has no phases`);
      jobIds.add(job.definition.id); addTask(job.task);
    }
    for (const task of contributions.tasks ?? []) addTask(task);
    const docKinds = new Set(["demo.job-runs", "demo.workspace", "demo.prompt-checklist", "fleet.managed-agents", "fleet.pack-drain", "fleet.pack-members", "fleet.pack-selections", "fleet.agent-policy", "fleet.artifacts", "fleet.pack-review", ...[...this.bundles.values()].flatMap((bundle) => bundle.documents.map(({ token }) => token.definition.kind))]);
    for (const { token } of contributions.documents ?? []) preserveLegacyDocumentCheckpoint(token);
    for (const { token } of contributions.documents ?? []) {
      if (token.definition.kind.startsWith("pi.") || docKinds.has(token.definition.kind)) throw invalid(`Document collision: ${token.definition.kind}`);
      docKinds.add(token.definition.kind);
    }
    const definitionName = `fleet.pack.${id}.definitions`;
    if (extensionNames.has(definitionName)) throw invalid(`Extension collision: ${definitionName}`);
    // Shared registrations retain one guarded identity across the owner's selectable extensions.
    const guardedTools = new Map<ToolRegistration, ToolRegistration>();
    const guardTool = (tool: ToolRegistration): ToolRegistration => {
      let guarded = guardedTools.get(tool);
      if (!guarded) {
        guarded = { ...tool, execute: async (args, api, context) => {
          if (!await this.admitTool(id, api.taskId)) throw new Error(`Pack ${id} is not accepting new work`);
          return adaptToolResult(await tool.execute(args, legacySdkBoundary(api), context));
        } };
        guardedTools.set(tool, guarded);
      }
      return guarded;
    };
    const guarded = extensions.map((member) => ({ ...member, extension: {
      ...member.extension,
      tools: member.extension.tools && [...new Set(member.extension.tools)].map(guardTool),
      // Tasks are global definitions, not selectable capabilities; install each owned instance once.
      tasks: undefined,
    } }));
    const tasks = [...ownedTasks.values()].map(task => {
      const definition = task.definition as TaskDefinition<JsonValue, { phase: string }, JsonValue, object>;
      return {
        ...task,
        definition: {
          ...definition,
          phases: Object.fromEntries(Object.entries(definition.phases).map(([phase, handler]) => [
            phase,
            ((running, runtime, context) => handler(running, legacySdkBoundary(runtime), context)) as typeof handler,
          ])),
          abort: ((running, runtime, context) => definition.abort(running, legacySdkBoundary(runtime), context)) as typeof definition.abort,
        },
      };
    });
    return { id, extensions: guarded, definitions: { name: definitionName, tasks }, documents: contributions.documents ?? [], jobs, taskNames: new Set(ownedTasks.keys()), readOnlyTools };
  }
  publish(bundle: ContributionBundle) {
    this.registry.install(bundle.definitions);
    for (const { extension } of bundle.extensions) this.registry.install(extension);
    this.bundles.set(bundle.id, bundle);
  }
  remove(id: string) {
    const bundle = this.bundles.get(id);
    if (!bundle) return;
    for (const { extension } of bundle.extensions) this.registry.uninstall(extension);
    this.registry.uninstall(bundle.definitions);
    this.bundles.delete(id);
  }
  jobs(): Jobs {
    const core = this.coreJobs, self = this;
    return {
      tasks: core.tasks,
      get defs() { return [...core.defs, ...[...self.bundles.values()].filter((bundle) => self.active(bundle.id)).flatMap((bundle) => bundle.jobs.map((job) => ({ ...job.definition, packId: bundle.id })))]; },
      start: async (tx, conversationId, options) => {
        const owner = [...this.bundles.values()].find((bundle) => bundle.jobs.some((job) => job.definition.id === options.def.id));
        if (!owner) return core.start(tx, conversationId, options);
        if (!this.active(owner.id)) throw invalid(`Pack ${owner.id} is not accepting new jobs`);
        return owner.jobs.find((job) => job.definition.id === options.def.id)!.start(legacySdkBoundary(tx), { conversationId, values: options.input, startedBy: options.startedBy, owner: options.owner, toolCallId: options.toolCallId, now: options.now });
      },
    };
  }
}
