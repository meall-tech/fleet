// Minimal Jev client (TypeSafe System One), ported from the core client (apps/fleet-backend/src/jev.ts) and the
// harness copy (harness/extensions/jev-bash/core/client.ts): one call answers a few bounded questions about a JSON
// state in a few hundred milliseconds. Kept self-contained inside the pack so the archive is installable and
// reviewable without core internals; drift is pinned by packs/agent-safety/tests/agent-safety.test.ts, which
// covers the gate classification thresholds, offline rules and bounded question set ported from the harness copy.
export type JevQuestion =
  | { type: "noul"; instructions: string; criteria?: { true?: string; false?: string } }
  | { type: "choice"; instructions: string; criteria: Record<string, string> };
export type JevAnswer =
  | { type: "noul"; noul: number }
  | { type: "choice"; choice: string; confidence: number; probabilities: Record<string, number> };
export type JevCredentialProvider = "typesafe" | "openrouter";
export type JevCredentialResolver = (provider: JevCredentialProvider) => Promise<string | undefined>;

const RETRY = new Set([429, 502, 503, 529]);

export async function askJev(
  state: unknown,
  questions: Record<string, JevQuestion>,
  signal?: AbortSignal,
  resolveCredential?: JevCredentialResolver,
): Promise<Record<string, JevAnswer>> {
  const typesafeKey = process.env.TYPESAFE_API_KEY || (await resolveCredential?.("typesafe"));
  const openrouterKey = process.env.OPENROUTER_API_KEY || (await resolveCredential?.("openrouter"));
  const [endpoint, key, model] = typesafeKey
    ? ["https://api.typesafe.ai/v1/systemone", typesafeKey, "jev-latest"]
    : openrouterKey
      ? ["https://openrouter.ai/api/alpha/decisions", openrouterKey, "~typesafe/jev-latest"]
      : [];
  if (!endpoint) throw Error("Jev needs a TypeSafe/OpenRouter API key or provider credential");
  const body = JSON.stringify({ model, state, questions });
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body,
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000),
      redirect: "error",
    });
    if (RETRY.has(res.status) && attempt < 3) {
      await res.body?.cancel();
      await new Promise((r) => setTimeout(r, 400 * 2 ** attempt));
      continue;
    }
    if (!res.ok) throw Error(`Jev HTTP ${res.status}`);
    const data = (await res.json()) as { answers?: Record<string, JevAnswer> };
    for (const [id, q] of Object.entries(questions))
      if (data.answers?.[id]?.type !== q.type) throw Error(`Jev answer missing: ${id}`);
    return data.answers!;
  }
}
