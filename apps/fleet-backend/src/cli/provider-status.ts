import { join } from "node:path";
import { builtinProviders } from "@earendil-works/pi-ai/providers/all";
import { loadConfig } from "../config.js";
import { SqliteCredentialStore } from "../credential-store.js";


export async function providerStatus(args: string[]): Promise<void> {
  if (args.some(arg => arg !== "--json") || args.length > 1) throw Error("Usage: fleet provider status [--json]");
  const config = loadConfig([]);
  const credentials = new SqliteCredentialStore(join(config.dataDir, "auth", "credentials.sqlite"));
  const providers = builtinProviders().map((provider) => ({
    id: provider.id,
    name: provider.name,
    methods: [
      ...(provider.auth.oauth?.login ? ["oauth"] : []),
      ...(provider.auth.apiKey?.login ? ["api_key"] : []),
    ],
    credential: null as string | null,
  }));
  try {
    const saved = new Map((await credentials.list()).map(({ providerId, type }) => [providerId, type]));
    for (const provider of providers) provider.credential = saved.get(provider.id) ?? null;
    const known = new Set(providers.map(({ id }) => id));
    const extra = [...saved.keys()]
      .filter((id) => !known.has(id))
      .map((id) => ({ id, name: "Unknown provider", methods: [], credential: "saved" }));
    const result = [...providers, ...extra].sort(
      (a, b) => Number(Boolean(b.credential)) - Number(Boolean(a.credential)) || a.name.localeCompare(b.name),
    );
    if (args.includes("--json")) {
      console.log(JSON.stringify({ providers: result }));
    } else {
      const idWidth = Math.max(2, ...result.map(({ id }) => id.length));
      const nameWidth = Math.max(8, ...result.map(({ name }) => name.length));
      console.log(`MeAll Fleet · Providers (${result.length})`);
      console.log(`  ${"ID".padEnd(idWidth)}  ${"PROVIDER".padEnd(nameWidth + 2)}  ${"AUTH METHODS".padEnd(16)}  CREDENTIAL`);
      for (const provider of result) {
        const methods = provider.methods.length ? provider.methods.join(", ") : "none";
        const credential = provider.credential ? `Configured (${provider.credential})` : "Not configured";
        const light = provider.credential ? "\u001b[32m●\u001b[0m" : "\u001b[31m●\u001b[0m";
        console.log(`  ${provider.id.padEnd(idWidth)}  ${light} ${provider.name.padEnd(nameWidth)}  ${methods.padEnd(16)}  ${credential}`);
      }
    }
  } finally {
    credentials.close();
  }

}
