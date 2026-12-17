// #162: scroll-up history loading. The initial agent snapshot is bounded (512 KB entry budget), so a
// long conversation arrives truncated. Older entries stay on the device behind the existing cursor
// paged `GET /v1/sessions/:s/agents/:a/entries` endpoint; this module owns the fetch loop that
// prepends pages above the rendered transcript while the reader scrolls to the top, until the
// beginning of the conversation is reached. Pure helpers (cursor encoding, page filtering, scroll
// restore) are exported for non-browser unit tests; the pager itself is dependency-injected.
import { ref, watch, nextTick, type Ref } from "vue";
import type { Page, WireEntry, WireSnapshotEvent } from "@sdk/api";

/** The device stores its scan continuation as `{ after, order }` (pi-durable cursor); the HTTP route
 *  base64url-decodes the `cursor` query value. A descending scan starting after an entry id returns
 *  the pages immediately below it, so the oldest rendered entry id acts as the "before" cursor. */
export const HISTORY_PAGE_LIMIT = 200;

export function encodeHistoryCursor(beforeId: number): string {
  // Browser-safe base64url (no Buffer in the web bundle): ASCII JSON → base64 → url-safe alphabet.
  const b64 = btoa(JSON.stringify({ after: beforeId, order: "descending" }));
  return b64.replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

/** Entries a page contributes above the currently rendered window: strictly below `beforeId`,
 *  deduplicated against ids we already hold. */
export function pickOlder(
  items: readonly WireEntry[],
  beforeId: number | undefined,
  held: ReadonlySet<number>,
): WireEntry[] {
  if (beforeId === undefined) return [];
  return items.filter((e) => e.id < beforeId && !held.has(e.id));
}

/** Scroll preservation: after older pages are prepended the document grows by the height of the new
 *  content; keeping the same content under the viewport means advancing scrollTop by exactly that
 *  growth (clamped so a collapsed layout can never scroll below zero). */
export function restoreScrollTop(previousHeight: number, previousTop: number, nextHeight: number): number {
  return Math.max(0, previousTop + Math.max(0, nextHeight - previousHeight));
}

export interface HistoryEntryFetcher {
  entries: (options: { cursor?: string; limit?: number }) => Promise<Page<WireEntry>>;
}

export interface HistoryDeps {
  /** The selected agent's entry fetcher, or undefined when no agent is selected/offline. */
  handle: () => HistoryEntryFetcher | undefined;
  /** The agent model's live view state. */
  state: () => {
    ready: boolean;
    entries: readonly WireEntry[];
    historyTruncated?: WireSnapshotEvent["historyTruncated"];
  };
  /** Apply a page to the model (AgentModel.prependHistory). */
  prepend: (entries: readonly WireEntry[]) => number;
  /** Invalidate paging when the selection or the agent snapshot changes. */
  resetKey: () => unknown;
}

export interface HistoryPaging {
  loading: Ref<boolean>;
  /** True only when the oldest fetched page reported no continuation (true exhaustion). A failed
   *  page never sets this: the pager stays retryable until the start is actually reached. */
  done: Ref<boolean>;
  /** True once at least one older page was applied (the loader indicator showed itself once). */
  started: Ref<boolean>;
  error: Ref<string>;
  /** Fetch one older page and prepend it. No-op while loading, when exhausted, or with nothing shown. */
  loadOlder: () => Promise<void>;
  /** Snapshot truncation marker (the initial snapshot reported dropped history). */
  truncated: Ref<boolean>;
}

export function createHistoryPaging(deps: HistoryDeps): HistoryPaging {
  const loading = ref(false);
  const done = ref(false);
  const started = ref(false);
  const error = ref("");
  const truncated = ref(false);
  /** Continuation from the last fetched page; undefined until the first page is fetched. */
  let next: string | undefined;

  const reset = () => {
    loading.value = false;
    done.value = false;
    started.value = false;
    error.value = "";
    next = undefined;
  };
  watch(deps.resetKey, reset);

  async function loadOlder(): Promise<void> {
    if (loading.value || done.value) return;
    const fetcher = deps.handle();
    const st = deps.state();
    if (!fetcher || !st.ready) return;
    const held = new Set(st.entries.map((e) => e.id));
    if (!held.size) return;
    // Minimum by loop, not spread: very long conversations accumulate thousands of held ids and a
    // spread argument list would eventually exceed the engine limit.
    let oldest = Number.POSITIVE_INFINITY;
    for (const id of held) if (id < oldest) oldest = id;
    if (!Number.isSafeInteger(oldest)) return;
    // First page: cursor from the oldest rendered entry; later pages: the server's continuation.
    const cursor = next ?? encodeHistoryCursor(oldest);
    loading.value = true;
    error.value = "";
    try {
      const page = await fetcher.entries({ cursor, limit: HISTORY_PAGE_LIMIT });
      const added = deps.prepend(pickOlder(page.items, oldest, held));
      started.value = true;
      if (page.next === undefined) {
        done.value = true;
        next = undefined;
      } else next = page.next;
    } catch (e) {
      // A failed page must stay retryable: surface the error but never mark exhaustion. The Retry
      // affordance re-invokes the fetcher; only a page with no continuation sets `done`.
      error.value = e instanceof Error ? e.message : String(e);
    } finally {
      loading.value = false;
    }
  }

  // The snapshot's truncation marker makes older history discoverable: a fresh snapshot that reports
  // truncation arms the loader (and the top-of-transcript affordance) immediately.
  watch(
    () => deps.state().historyTruncated,
    (t) => {
      truncated.value = !!t;
      if (t && !started.value) void loadOlder();
    },
  );

  return { loading, done, started, error, truncated, loadOlder };
}

/** Prepend a page inside the chat scroll container without jumping: measure the scroll height
 *  before the DOM updates, then advance scrollTop by the growth (see restoreScrollTop). */
export async function loadOlderPreservingScroll(
  pager: HistoryPaging,
  viewport: () => HTMLElement | undefined,
): Promise<void> {
  const el = viewport();
  const before = el ? { height: el.scrollHeight, top: el.scrollTop } : undefined;
  await pager.loadOlder();
  await nextTick();
  const after = viewport();
  if (el && after && before)
    after.scrollTo({ top: restoreScrollTop(before.height, before.top, after.scrollHeight), behavior: "instant" });
}
