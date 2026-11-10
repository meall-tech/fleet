import { join } from "node:path";
import { loadConfig } from "../src/config.js";
import { SqliteCredentialStore } from "../src/credential-store.js";

const config = loadConfig();
const credentials = new SqliteCredentialStore(join(config.dataDir, "auth", "credentials.sqlite"));
try {
  await credentials.delete("openai-codex");
  console.log("Removed the local OpenAI Codex OAuth credential.");
} finally {
  credentials.close();
}
