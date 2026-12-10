// Pending operator-input attention: poll the attached session and surface a status banner.
// Pure helpers and a poller class decoupled from App so they are unit-testable in Node.
import type { OperatorInputRequest } from "../../fleet-sdk/src/operator-input.ts";
import { c } from "./theme.ts";

/** Only pending requests deserve attention; answered/cancelled/interrupted never do. */
export const pendingOperatorInputs = (requests: readonly OperatorInputRequest[]): OperatorInputRequest[] =>
  requests.filter((request) => request.state === "pending");

/** Human hint at the nature of the expected reply. Never shows or hints at any value. */
export const inputNature = (request: OperatorInputRequest): string =>
  request.secret ? "secret prompt" : request.choices?.length ? `choices: ${request.choices.join("/")}` : "reply";

/**
 * One banner line per pending request: title, agent id, nature, and the action to take.
 * Multiple requests stay visible individually so the operator sees everything at once.
 */
export const operatorInputStatusLines = (requests: readonly OperatorInputRequest[]): string[] =>
  pendingOperatorInputs(requests).map((request) =>
    `${c.warn("✋")} ${c.warn(`Input needed: ${request.title}`)} ${c.muted("·")} ${c.secondary(`Agent #${request.agentId}`)} ${c.muted("·")} ${c.secondary(inputNature(request))} ${c.muted("· /inputs to respond")}`,
  );

export type OperatorInputFetch = (signal: AbortSignal) => Promise<OperatorInputRequest[] | undefined>;

/**
 * Polls pending operator inputs every `intervalMs` (like the Web client's 2500 ms
 * input-attention poll). Errors and aborts never throw out of the poll loop: the
 * attention list is cleared (stale) instead. In-flight requests abort on stop(),
 * and no timer survives it.
 */
export class OperatorInputPoller {
  pending: OperatorInputRequest[] = [];
  /** True after the last poll failed (device offline / HTTP error): attention is cleared, not crashed. */
  failed = false;
  private timer?: ReturnType<typeof setTimeout>;
  private inFlight?: AbortController;
  private stopped = false;
  private refreshing = false;

  constructor(
    private readonly fetch: OperatorInputFetch,
    private readonly onChange: () => void = () => {},
    private readonly intervalMs = 2500,
  ) {}

  /** Fire-and-forget: run one refresh and keep scheduling until stop(). */
  start() {
    if (this.stopped) return;
    void this.refresh();
  }

  /** Immediate re-poll (used after a reply/cancel clears the request); safe while stopped. */
  async refresh() {
    if (this.stopped || this.refreshing) return;
    this.refreshing = true;
    const controller = new AbortController();
    this.inFlight?.abort();
    this.inFlight = controller;
    try {
      const requests = await this.fetch(controller.signal);
      if (this.stopped || controller.signal.aborted) return;
      this.pending = pendingOperatorInputs(requests ?? []);
      this.failed = false;
    } catch {
      if (this.stopped || controller.signal.aborted) return;
      this.failed = true;
      this.pending = [];
    } finally {
      this.refreshing = false;
    }
    this.onChange();
    if (!this.stopped && !this.timer) this.schedule();
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.inFlight?.abort();
    this.inFlight = undefined;
    this.pending = [];
  }

  private schedule() {
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.refresh();
    }, this.intervalMs);
    // Never keep the process (or the test runner) alive just for the next poll.
    this.timer.unref?.();
  }
}
