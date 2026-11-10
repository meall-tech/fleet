import { randomUUID } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { dirname, join } from "node:path";
import type { AuthInteraction } from "@earendil-works/pi-ai";
import { createModels } from "@earendil-works/pi-ai/models";
import { openaiCodexProvider } from "@earendil-works/pi-ai/providers/openai-codex";
import { loadConfig } from "../src/config.js";
import { SqliteCredentialStore } from "../src/credential-store.js";

function installationId(path: string) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  try {
    const existing = readFileSync(path, "utf8").trim();
    if (existing) return existing;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const id = randomUUID();
  try {
    writeFileSync(path, `${id}\n`, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    return readFileSync(path, "utf8").trim();
  }
  chmodSync(path, 0o600);
  return id;
}

async function main() {
  const config = loadConfig();
  const authDir = join(config.dataDir, "auth");
  const credentialPath = join(authDir, "credentials.sqlite");
  const credentials = new SqliteCredentialStore(credentialPath);
  const models = createModels({ credentials });
  models.setProvider(openaiCodexProvider());
  const rl = createInterface({ input: stdin, output: stdout });
  const interaction: AuthInteraction = {
    signal: new AbortController().signal,
    prompt: async (prompt) => {
      if (prompt.type === "select") {
        console.log(`\n${prompt.message}`);
        prompt.options.forEach((option, index) => console.log(`  ${index + 1}. ${option.label}`));
        const answer = await rl.question(`Enter number (1-${prompt.options.length}): `);
        const option = prompt.options[Number.parseInt(answer, 10) - 1];
        if (!option) throw new Error("Invalid selection");
        return option.id;
      }
      return rl.question(`${prompt.message}${prompt.placeholder ? ` (${prompt.placeholder})` : ""}: `);
    },
    notify: (event) => {
      switch (event.type) {
        case "auth_url":
          console.log(`\nOpen this URL in your browser:\n${event.url}`);
          if (event.instructions) console.log(event.instructions);
          break;
        case "device_code":
          console.log(`\nOpen this URL in your browser:\n${event.verificationUri}`);
          console.log(`Enter code: ${event.userCode}`);
          break;
        case "info":
        case "progress":
          console.log(event.message);
          break;
      }
    },
  };
  try {
    await models.login("openai-codex", "oauth", interaction, {
      getDeviceId: () => installationId(join(authDir, "device-id")),
    });
    console.log(`\nCodex OAuth credentials saved privately in ${credentialPath}`);
    console.log(`Set FLEET_PROVIDER=openai-codex in ${config.envFile}, then restart the backend.`);
  } finally {
    rl.close();
    credentials.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
