import { parseArgs } from "node:util";
import { startBridge } from "./bridge.js";

const help = `Fleet browser companion — explicitly authorizes full control of one profile

fleet browser bridge --profile /absolute/dedicated-profile --consent-profile
  --token-file /absolute/private/browser.token [--bind 127.0.0.1] [--port 9223]
  [--headless] [--chromium /absolute/chromium]

Remote access additionally requires --allow-network --tls-cert FILE --tls-key FILE.
Use --origin https://browser.example:9223 when binding a wildcard/listen address.
TLS certificates must be trusted by the Fleet server. Never disable TLS verification.
The 0600 token file is created if missing; transfer its contents through a trusted
channel, then pair the endpoint and token in the Browser pack UI. Tokens are never
printed or accepted in URL query strings. Do not use an everyday personal profile.
--no-sandbox is an explicit test/container escape hatch, not the default.
`;
export async function browserCommand(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    profile: { type: "string" }, "consent-profile": { type: "boolean" }, "token-file": { type: "string" },
    bind: { type: "string" }, port: { type: "string" }, "allow-network": { type: "boolean" },
    "tls-cert": { type: "string" }, "tls-key": { type: "string" }, origin: { type: "string" }, chromium: { type: "string" },
    headless: { type: "boolean" }, "no-sandbox": { type: "boolean" }, help: { type: "boolean", short: "h" },
  } });
  if (values.help) { console.log(help); }
  else {
    if (positionals.length > 1 || (positionals[0] && positionals[0] !== "bridge")) throw new Error("Expected the bridge subcommand; use --help");
    if (!values.profile || !values["token-file"]) throw new Error("--profile and --token-file are required; use --help");
    const bridge = await startBridge({ profile: values.profile, consentProfile: values["consent-profile"] === true, tokenFile: values["token-file"], bind: values.bind, port: values.port === undefined ? undefined : Number(values.port), allowNetwork: values["allow-network"], tlsCert: values["tls-cert"], tlsKey: values["tls-key"], advertiseOrigin: values.origin, executable: values.chromium, headless: values.headless, noSandbox: values["no-sandbox"] });
    console.log(`Fleet browser bridge listening at ${bridge.origin}\nPrivate pairing token file: ${bridge.tokenFile}\nFull profile authority was explicitly granted. Keep the token secret.`);
    let stopping = false;
    const stop = () => { if (!stopping) { stopping = true; void bridge.close().then(() => { process.exitCode = 0; }, (error) => { console.error(String(error)); process.exitCode = 1; }); } };
    process.on("SIGINT", stop); process.on("SIGTERM", stop);
  }
}

if (process.argv[1]?.endsWith("fleet-browser-bridge/src/cli.ts")) {
  void browserCommand(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
