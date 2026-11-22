import { defineTask, type TaskRuntime, type RunningTask } from "@earendil-works/pi-durable";
import type { Context } from "@earendil-works/chord/context";
import type { PackHost, PackJob, PackSession } from "../../../apps/fleet-sdk/src/node/pack-host.js";
import { JobRuns, startJobRun } from "../../../apps/fleet-sdk/src/node/job-runtime.js";
import type { JobDef } from "../../../apps/fleet-sdk/src/jobs.js";
import { BrowserManager, navigate, navigationUrl, screenshot, pdf } from "./browser.js";

type Input = { job: string; input: { url: string; format: string } };
type Checkpoint = { phase: string; url: string; format: string };
type Result = { summary: string };
type Run = TaskRuntime<Input, Checkpoint, Result, object>;
type Running = RunningTask<Input, Checkpoint, Result>;
export const captureDefinition: JobDef = {
  id: "browser.capture", version: 1, packId: "fleet-browser", title: "Browser capture",
  summary: "Navigate an isolated tab and publish a screenshot or PDF. Recovery may repeat HTTP navigation; no exactly-once external interaction guarantee.",
  phases: [{ id: "prepare", label: "Prepare", summary: "Validate and checkpoint the logical URL and format" }, { id: "capture", label: "Capture", summary: "Recreate the connection, load the URL and publish an immutable artifact" }],
  inputs: [{ name: "url", type: "string", default: "https://example.com", description: "Authorized HTTP(S) URL. Navigation can repeat on recovery." }, { name: "format", type: "string", default: "png", description: "png or pdf" }],
  approval: false, resultPath: "", seconds: 5,
};
export function createCaptureJob(host: PackHost, session: PackSession, manager: BrowserManager): PackJob {
  async function transition(task: Running, runtime: Run, context: Context, action: "prepare" | "complete" | "failed" | "aborted", detail = "") {
    await runtime.commit(async (tx) => {
      const runs = await tx.doc(JobRuns, task.conversationId);
      const run = runs.items[String(task.id)];
      if (!run) throw new Error("Browser capture run record is missing");
      const now = runtime.now();
      run.updatedAt = now;
      const phase = run.phases.find((item) => item.id === task.state.checkpoint.phase)!;
      phase.startedAt ??= now; phase.endedAt = now;
      phase.status = action === "failed" ? "failed" : action === "aborted" ? "aborted" : "done";
      phase.summary = detail;
      if (action === "prepare") {
        run.phase = "capture";
        return { status: "running", checkpoint: { phase: "capture", url: navigationUrl(task.input.input.url), format: task.input.input.format } };
      }
      run.endedAt = now;
      if (action === "complete") {
        run.status = "completed"; run.result = detail;
        return { status: "terminal", outcome: { status: "completed", result: { summary: detail } } };
      }
      if (action === "aborted") { run.status = "aborted"; return { status: "terminal", outcome: { status: "aborted" } }; }
      run.status = "failed"; run.error = detail;
      return { status: "terminal", outcome: { status: "failed", error: { message: detail } } };
    }, context);
  }
  const task = defineTask<Input, Checkpoint, Result>({
    name: "fleet.browser.capture", version: 1,
    initial: () => ({ phase: "prepare", url: "", format: "png" }),
    phases: {
      prepare: async (task, runtime, context) => {
        try {
          navigationUrl(task.input.input.url);
          if (!["png", "pdf"].includes(task.input.input.format)) throw new Error("Capture format must be png or pdf");
          await transition(task, runtime, context, "prepare", "Logical capture input checkpointed; browser handles are ephemeral");
        } catch (error) { if (runtime.signal.aborted) throw error; await transition(task, runtime, context, "failed", String(error)); }
      },
      capture: async (task, runtime, context) => {
        try {
          await runtime.commit(async (tx) => {
            const run = (await tx.doc(JobRuns, task.conversationId)).items[String(task.id)];
            const phase = run.phases[1];
            if (phase.status === "running") run.resumed++;
            phase.status = "running"; phase.startedAt ??= runtime.now(); run.updatedAt = runtime.now();
            return undefined;
          }, context);
          const checkpoint = task.state.checkpoint;
          const artifact = await manager.run(`${session.id}:job:${task.id}`, async (page) => {
            await navigate(page, checkpoint.url);
            const bytes = checkpoint.format === "pdf" ? await pdf(page) : await screenshot(page);
            return host.artifacts.publish({ sessionId: session.id, agentId: String(task.conversationId), bytes, name: `capture-${task.id}.${checkpoint.format}`, caption: `Capture of ${checkpoint.url}; recovery can repeat navigation`, receiptKey: `browser:capture:${task.id}` }, context);
          });
          await transition(task, runtime, context, "complete", `Published fleet-artifact:${artifact.id}`);
        } catch (error) { if (runtime.signal.aborted) throw error; await transition(task, runtime, context, "failed", String(error)); }
        finally { await manager.release(`${session.id}:job:${task.id}`); }
      },
    },
    abort: (task, runtime, context) => transition(task, runtime, context, "aborted", "Stopped; any external navigation already sent is not undone"),
  });
  return { definition: captureDefinition, task, start: (tx, input) => startJobRun(tx, { ...input, definition: captureDefinition, task }) };
}
