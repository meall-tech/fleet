import type { Context } from "@earendil-works/chord/context";
import type { Models } from "@earendil-works/pi-ai/models";
import type { AgentChange, AnyTask, Conversation, ConversationDocToken, ConversationId, Extension, Harness, JsonObject, ModelRef, SessionDocToken, TaskId, ToolRegistration, Tx } from "@earendil-works/pi-durable";
import type { Router } from "express";
import type { AgentSummary, SessionSummary } from "../api.js";
import type { ThinkingLevel } from "../api.js";
import type { ArtifactMetadata } from "../artifacts.js";
import type { JobDef, JobInputValue } from "../jobs.js";
import type { FleetPackManifest } from "../packs.js";

import type { OperatorInputSpec } from "../operator-input.js";
export type Dispose = () => void | Promise<void>;
export type ManagedAgentPolicy = {
  lockCwd?: boolean;
  requiredExtensions?: string[];
  derivedAgent: "detach";
};
export interface ManagedAgentSpec { key: string; name: string; agent: AgentChange; policy: ManagedAgentPolicy }
export interface ManagedAgent { summary: AgentSummary; conversation: Conversation }
export interface PackSessionStartOptions {
  /** Stable within this pack; a replay must use the original request specification. */
  key: string;
  name: string;
  cwd: string;
  model?: ModelRef;
  thinkingLevel?: ThinkingLevel;
  prompt?: string;
}
export interface PackSessionStartResult { session: SessionSummary; submissionId?: number }
export interface PackSession {
  readonly id: string;
  readonly cwd: string;
  /** Available in ready() and closures, not while session() constructs contributions. */
  readonly harness: Harness;
  ensureAgent(spec: ManagedAgentSpec, context: Context): Promise<ManagedAgent>;
  findAgent(key: string, context: Context): Promise<ManagedAgent | undefined>;
  configureAgent(key: string, change: AgentChange, context: Context): Promise<void>;
  renameAgent(key: string, name: string): Promise<void>;
}
export interface PackExtension {
  extension: Extension;
  selection: "optional" | "managed";
  title: string;
  description: string;
  /** For a checklist extension like system-prompts: the prompts it renders and their current default state. */
  prompts?: readonly { id: string; title: string; description: string; text: string }[];
}
export interface PackDocument { token: SessionDocToken<JsonObject> | ConversationDocToken<JsonObject>; expose: "none" | "agent" }
export interface PackJob {
  definition: JobDef;
  task: AnyTask;
  start(tx: Tx, input: { conversationId: ConversationId; values: Record<string, JobInputValue>; startedBy: "agent" | "you"; owner?: TaskId; toolCallId?: string; now: number }): Promise<TaskId>;
}
/** Backend contributions only. Browser panels use manifest.components.ui and PackUiModule from ../packs.js. */
export interface PackContributions {
  extensions?: readonly PackExtension[];
  tools?: readonly ToolRegistration[];
  tasks?: readonly AnyTask[];
  /** Contributed tools are write-capable unless their names are explicitly listed here. */
  readOnlyTools?: readonly string[];
  documents?: readonly PackDocument[];
  jobs?: readonly PackJob[];
}
export interface PackRuntime {
  session(session: PackSession, context: Context): Promise<PackContributions>;
  ready?(session: PackSession, context: Context): Promise<void>;
  quiesce(context: Context): Promise<void>;
  dispose(context: Context): Promise<void>;
}
/** Node runtime host. No panel registration method: runtime.uiEntry registers browser custom elements. */
export interface PackHost {
  readonly sdkVersion: 1;
  readonly manifest: FleetPackManifest;
  readonly packDir: string;
  /** The configured core model provider ("faux" during tests and offline demos); packs gate network calls on it. */
  readonly provider: string;
  readonly dataDir: string;
  readonly legacyDataDir: string;
  readonly router: Router;
  readonly recoveryRouter: Router;
  sessions: {
    list(): Promise<SessionSummary[]>;
    resolve(ref: string, context: Context): Promise<PackSession>;
    /** Start from action/task work, not from runtime contribution initialization. */
    start(input: PackSessionStartOptions, context: Context): Promise<PackSessionStartResult>;
  };
  models: { catalog: Models; resolve(preferred?: ModelRef): ModelRef };
  credentials: { read(provider: string, context: Context): Promise<string | undefined> };
  durable: { open(key: string, options: { cwd: string; extensions: Extension[]; tasks?: AnyTask[]; model?: ModelRef; legacyPath?: string }, context: Context): Promise<Harness> };
  events: { notify(): void; subscribe(listener: () => void): Dispose };
  artifacts: { publish(input: { sessionId: string; agentId: string; path?: string; bytes?: Uint8Array; name?: string; caption?: string; receiptKey: string }, context: Context): Promise<ArtifactMetadata> };
  inputs?: { ask(spec: OperatorInputSpec, context: Context): Promise<string> };
}
export interface FleetPackModule { register(host: PackHost, context: Context): Promise<PackRuntime> }
