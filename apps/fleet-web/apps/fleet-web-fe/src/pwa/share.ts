/**
 * Share-target drain (#89 item 5). The service worker stores shared text in
 * IndexedDB and redirects to /?share=<id>; this module reads the draft back
 * over a MessageChannel, injects it as a composer draft in the currently
 * selected session/agent, and clears the query parameter. No destination
 * picker and no backend endpoint in this slice.
 */
export interface SharedDraft {
  id: string;
  text: string;
  created: number;
}

export interface ShareQuery {
  id?: string;
  error?: "empty" | "too-large" | "storage";
}

/** Parses ?share=<id> / ?share-error=<code> from a location search string. */
export function parseShareQuery(search: string): ShareQuery {
  const params = new URLSearchParams(search);
  const id = params.get("share") ?? undefined;
  const raw = params.get("share-error");
  const error =
    raw === "empty" || raw === "too-large" || raw === "storage" ? raw : raw ? "storage" : undefined;
  return { id: id || undefined, error };
}

/** Removes share parameters without reloading or touching other query state. */
export function clearShareQuery(location: Location, history: History): void {
  const url = new URL(location.href);
  if (!url.searchParams.has("share") && !url.searchParams.has("share-error")) return;
  url.searchParams.delete("share");
  url.searchParams.delete("share-error");
  history.replaceState(null, "", url);
}

/** Asks the service worker for the draft; resolves undefined when unavailable. */
export async function readSharedDraft(
  serviceWorker: ServiceWorker | undefined,
  id: string,
  timeoutMs = 10000,
): Promise<SharedDraft | undefined> {
  if (!serviceWorker) return undefined;
  return new Promise<SharedDraft | undefined>((resolve) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => {
      channel.port1.close();
      resolve(undefined);
    }, timeoutMs);
    channel.port1.onmessage = (event) => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(event.data?.share ?? undefined);
    };
    try {
      serviceWorker.postMessage({ type: "fleet:share-read", id }, [channel.port2]);
    } catch {
      clearTimeout(timer);
      resolve(undefined);
    }
  });
}

export const SHARE_ERRORS: Record<string, string> = {
  empty: "No shared content could be received. Try sharing again.",
  "too-large": "Shared text is too large (up to 64 KB).",
  storage: "The share could not be stored. Try sharing again.",
};
