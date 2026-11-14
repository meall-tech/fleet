import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { join } from "node:path";
import type { AuthInteraction, AuthPrompt, AuthType } from "@earendil-works/pi-ai";
import { createModels } from "@earendil-works/pi-ai/models";
import { builtinProviders } from "@earendil-works/pi-ai/providers/all";
import { loadConfig } from "../src/config.js";
import { SqliteCredentialStore } from "../src/credential-store.js";

const providers = builtinProviders();
const [providerId, requestedType] = process.argv.slice(2);
if (!providerId || !providers.some((provider) => provider.id === providerId)) {
  console.error(`Usage: npm run provider:login -- <provider-id> [oauth|api_key]`);
  console.error(`Providers: ${providers.map((provider) => provider.id).join(", ")}`);
  process.exit(2);
}
const config = loadConfig();
const credentialPath = join(config.dataDir, "auth", "credentials.sqlite");
const credentials = new SqliteCredentialStore(credentialPath);
const models = createModels({ credentials });
for (const provider of providers) models.setProvider(provider);
const provider = models.getProvider(providerId)!;
const methods: AuthType[] = [];
if (provider.auth.oauth?.login) methods.push("oauth");
if (provider.auth.apiKey?.login) methods.push("api_key");
if (methods.length === 0) throw new Error(`${provider.name} has no interactive login method`);
if (requestedType && !methods.includes(requestedType as AuthType))
  throw new Error(`${provider.name} does not support ${requestedType}; choose ${methods.join(" or ")}`);

const rl = createInterface({ input: stdin, output: stdout });
const readSecret = async (message: string): Promise<string> => {
  let resolve!: (value: string) => void;
  let reject!: (reason?: Error) => void;
  const promise = new Promise<string>((res, rej) => { resolve = res; reject = rej; });
  stdout.write(`${message}: `);
  let value = "";
  const wasRaw = stdin.isRaw;
  rl.pause();
  if (stdin.isTTY) stdin.setRawMode(true);
  const finish = (error?: Error) => {
    stdin.off("data", onData);
    if (stdin.isTTY) stdin.setRawMode(wasRaw ?? false);
    rl.resume();
    stdout.write("\n");
    if (error) reject(error); else resolve(value);
  };
  const onData = (chunk: Buffer) => {
    for (const character of chunk.toString()) {
      if (character === "\u0003") return finish(new Error("Interrupted"));
      if (character === "\r" || character === "\n") return finish();
      if (character === "\u007f" || character === "\b") value = value.slice(0, -1);
      else value += character;
    }
  };
  stdin.on("data", onData);
  stdin.resume();
  return promise;
};
const interaction: AuthInteraction = {
  signal: new AbortController().signal,
  prompt: async (prompt: AuthPrompt) => {
    if (prompt.type === "select") {
      console.log(`\n${prompt.message}`);
      prompt.options.forEach((option, index) => console.log(`  ${index + 1}. ${option.label}${option.description ? ` — ${option.description}` : ""}`));
      const answer = await rl.question(`Enter number (1-${prompt.options.length}): `);
      const option = prompt.options[Number.parseInt(answer, 10) - 1];
      if (!option) throw new Error("Invalid selection");
      return option.id;
    }
    if (prompt.type === "secret") return readSecret(`${prompt.message}${prompt.placeholder ? ` (${prompt.placeholder})` : ""}`);
    return rl.question(`${prompt.message}${prompt.placeholder ? ` (${prompt.placeholder})` : ""}: `);
  },
  notify: (event) => {
    if (event.type === "auth_url") console.log(`\nOpen this URL in your browser:\n${event.url}${event.instructions ? `\n${event.instructions}` : ""}`);
    else if (event.type === "device_code") console.log(`\nOpen ${event.verificationUri}\nEnter code: ${event.userCode}`);
    else if (event.type === "info" || event.type === "progress") console.log(event.message);
  },
};
try {
  const selected = (requestedType as AuthType | undefined) ?? (methods.length === 1 ? methods[0] : undefined);
  const method = selected ?? (await interaction.prompt({
    type: "select",
    message: `Choose an authentication method for ${provider.name}`,
    options: methods.map((id) => ({ id, label: id === "api_key" ? "API key" : "OAuth" })),
  })) as AuthType;
  await models.login(providerId, method, interaction);
  console.log(`${provider.name} credentials saved privately in ${credentialPath}`);
} finally {
  rl.close();
  credentials.close();
}
