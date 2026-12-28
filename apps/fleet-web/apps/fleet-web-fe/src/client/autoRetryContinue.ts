/**
 * Fleet-side auto-retry of the "Continue without a new message" action (#202).
 *
 * pi-durable already retries retryable model errors inside the run with exponential backoff; once
 * those attempts are exhausted the run fails and the operator has to press Continue manually. This
 * helper retries that continue action on its own — exponential backoff, a capped number of attempts,
 * cancel on any user action or a fresh run — so an overnight transient failure recovers unattended.
 * Per resolved operator decisions on #202: ANY error that stops the agent is retried, including
 * quota/billing/usage-limit failures (a Codex/OpenCode-style 5h usage window is eventually
 * restored, so the first continue waits 10 seconds and the backoff grows from there) and transport
 * errors the upstream classifier does not retry (TLS/EPROTO handshake text). Only operator-caused
 * stops (an interrupt, or nothing-to-answer) fail fast as before.
 */
import { ref, watch, type Ref, type WatchStopHandle } from "vue";

export interface AutoRetryContinuePolicy {
  /** Retries after the failed attempt that is being continued; total attempts = maxRetries + 1. */
  maxRetries: number;
  baseDelayMs: number;
  maxDelayMs: number;
  /** Run-failure reasons that surface as today without an automatic continue (operator-caused). */
  nonRetryableReasons: readonly string[];
}

export const DEFAULT_AUTO_RETRY_CONTINUE: AutoRetryContinuePolicy = {
  maxRetries: 3,
  baseDelayMs: 10_000,
  maxDelayMs: 60000,
  // Only operator-caused stops fail fast; every error class (quota, billing, TLS, unknown)
  // is retried with the same exponential-backoff policy.
  nonRetryableReasons: ["interrupted", "nothing_to_answer"],
};

/** Exponential backoff for one continue retry: `baseDelayMs * 2^(attempt-1)`, capped. */
export function retryDelayMs(policy: Pick<AutoRetryContinuePolicy, "baseDelayMs" | "maxDelayMs">, attempt: number): number {
  return Math.min(policy.baseDelayMs * 2 ** (Math.max(1, attempt) - 1), policy.maxDelayMs);
}

/** Whole seconds until the pending action fires, clamped at 0. */
export function secondsLeft(fireAt: number, now: number): number {
  return Math.max(0, Math.ceil((fireAt - now) / 1000));
}

export interface AutoRetryContinueState {
  /** 1-based attempt about to fire (1 = first continue after the failure); undefined when idle. */
  attempt?: number;
  /** Total attempts that will have been made once this one runs (maxRetries + 1). */
  of?: number;
  /** Epoch ms when the pending continue fires. */
  fireAt?: number;
  /** How many retries have already run without success; retries exhausted → error surfaces as today. */
  retriesUsed: number;
}

export interface AutoRetryContinueDeps {
  /** Schedule `run` after `ms`; returns a cancel function. Default: setTimeout. */
  setTimer?: (ms: number, run: () => void) => () => void;
  /** True when the agent can continue (device capability). */
  canContinue?: () => boolean;
  /** Called when a scheduled continue fires (the caller performs the continue call). */
  onFire?: () => void;
}

/**
 * State machine driving the automatic continue. Feed it run failures; it cancels itself when the
 * run resumes (the continue worked) and stops after the cap so the error surfaces as before.
 */
export class AutoRetryContinue {
  readonly state: Ref<AutoRetryContinueState> = ref({ retriesUsed: 0 });
  private cancel?: () => void;

  constructor(
    private readonly policy: AutoRetryContinuePolicy = DEFAULT_AUTO_RETRY_CONTINUE,
    private readonly deps: AutoRetryContinueDeps = {},
  ) {}

  get pending(): AutoRetryContinueState | undefined {
    const s = this.state.value;
    return s.attempt === undefined ? undefined : s;
  }

  /** Run ended with a failure: schedule the first (or next) automatic continue. Returns true if scheduled. */
  onRunFailure(reason: string): boolean {
    if (this.deps.canContinue?.() === false) return false;
    if (this.policy.nonRetryableReasons.includes(reason)) return false;
    if (this.state.value.retriesUsed >= this.policy.maxRetries) return false;
    const attempt = this.state.value.retriesUsed + 1;
    const delay = retryDelayMs(this.policy, attempt);
    this.cancelPending();
    this.state.value = {
      attempt,
      of: this.policy.maxRetries + 1,
      fireAt: Date.now() + delay,
      retriesUsed: this.state.value.retriesUsed,
    };
    const fire = () => {
      this.cancel = undefined;
      // The fired attempt counts against the cap; a later failure schedules the next one.
      this.state.value = { retriesUsed: this.state.value.retriesUsed + 1 };
      this.deps.onFire?.();
    };
    const setTimer = this.deps.setTimer ?? ((ms: number, run: () => void) => {
      const t = setTimeout(run, ms);
      return () => clearTimeout(t);
    });
    this.cancel = setTimer(delay, fire);
    return true;
  }

  /** The run resumed (the continue worked) or the operator acted: forget any pending retry. */
  cancelPending(): void {
    this.cancel?.();
    this.cancel = undefined;
    this.state.value = { retriesUsed: this.state.value.retriesUsed };
  }

  /** A run started or the agent reconnected cleanly: reset the retry budget. */
  reset(): void {
    this.cancel?.();
    this.cancel = undefined;
    this.state.value = { retriesUsed: 0 };
  }
}

/** Live countdown ref (seconds until fireAt) that ticks once per second while a retry is pending. */
export function countdownSeconds(pending: Ref<AutoRetryContinueState | undefined>): Ref<number> {
  const left = ref(0);
  let timer: ReturnType<typeof setInterval> | undefined;
  watch(
    pending,
    (p, _o, onCleanup) => {
      onCleanup(() => {
        if (timer) clearInterval(timer);
        timer = undefined;
      });
      if (p?.fireAt === undefined) {
        if (timer) clearInterval(timer);
        timer = undefined;
        left.value = 0;
        return;
      }
      const tick = () => (left.value = secondsLeft(p.fireAt!, Date.now()));
      tick();
      if (!timer) timer = setInterval(tick, 500);
    },
    { immediate: true },
  );
  return left;
}

/** Wire the controller into a reactive `runFailure`/`running` source pair; stops with the scope. */
export function watchRunFailure(
  controller: AutoRetryContinue,
  runFailure: Ref<{ reason: string } | undefined>,
  running: Ref<boolean>,
): WatchStopHandle[] {
  const stops: WatchStopHandle[] = [];
  stops.push(
    watch(running, (r) => {
      if (r) controller.reset();
    }),
  );
  stops.push(
    watch(
      runFailure,
      (f) => {
        if (f) controller.onRunFailure(f.reason);
      },
      { flush: "post", immediate: true },
    ),
  );
  return stops;
}
