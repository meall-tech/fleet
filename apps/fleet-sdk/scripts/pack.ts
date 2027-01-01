import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DpiClient } from "../src/client.js";
import { tryLoadNetworkConfig, syncConfigToRegistry, type NetworkConfig } from "../src/node/config.js";
import { NetworkRegistry } from "../src/node/registry.js";
import { resolveLocalProviderDevice } from "./device.js";
import type { PackProposal } from "../src/pack-workflow.js";

const usage = "fleet core pack install|list|activate|deactivate|uninstall|requests|review|approve|decline TARGET [FILE|ID] [--json]";
const hashPattern = /^[a-f0-9]{64}$/i;

function reviewLines(proposal: PackProposal) {
  const validation = proposal.validation;
  return [
    `${proposal.manifest.title} · v${proposal.manifest.version}`,
    `  Request    ${proposal.id}`,
    `  Status     ${proposal.status}`,
    `  Target     session ${proposal.sessionId} · agent ${proposal.agentId}`,
    `  SHA-256    ${proposal.sha256}`,
    `  Archive    ${proposal.size.toLocaleString("en-US")} bytes`,
    `  Activation ${proposal.activate ? "activate after installation" : "install inactive"}`,
    `  Extensions ${proposal.extensions.length ? proposal.extensions.join(", ") : "none selected"}`,
    `  Validation static ${validation.static.status} · runtime ${validation.runtime.status}`,
    ...((proposal.manifest.access ?? []).map((access) => `  Access     ${access.kind}: ${access.description}${access.targets?.length ? ` (${access.targets.join(", ")})` : ""}`)),
    ...(proposal.note ? [`  Note       ${proposal.note}`] : []),
    ...(proposal.error ? [`  Error      ${proposal.error}`] : []),
  ];
}

export function resolveAuthenticatedPackTarget(config: NetworkConfig | undefined, registry: NetworkRegistry, target: string) {
  const local = config ? resolveLocalProviderDevice(config, target) : undefined;
  const locals = !config && target === "local" ? registry.list().filter(device => device.kind === "local") : [];
  if (!config && target === "local" && locals.length !== 1)
    throw Error(locals.length ? "Multiple local cores are registered; use an explicit device ID" : "No local core is registered");
  const id = local?.id ?? locals[0]?.id ?? target;
  const record = registry.get(id);
  if (!record?.token) throw new Error(`No authenticated device "${target}" in ${config?.file ?? "the local device registry"}`);
  return { ...record, token: record.token };
}

export async function packCommand(argv: string[]) {
  const [operation, target, ...raw] = argv;
  const allowed = ["install", "list", "activate", "deactivate", "uninstall", "requests", "review", "approve", "decline"];
  if (!operation || !allowed.includes(operation) || !target) throw new Error(`Usage: ${usage}`);
  let json = false;
  let sha256: string | undefined;
  let note: string | undefined;
  const values: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const arg = raw[i]!;
    if (arg === "--json") json = true;
    else if (arg === "--sha256" || arg === "--note") {
      const value = raw[++i];
      if (!value || value.startsWith("--")) throw new Error(`${arg} needs a value`);
      if (arg === "--sha256") sha256 = value;
      else note = value;
    } else if (arg.startsWith("--")) throw new Error(`Unknown option: ${arg}`);
    else values.push(arg);
  }
  const list = operation === "list" || operation === "requests";
  if (values.length !== (list ? 0 : 1)) throw new Error(`Usage: ${usage}`);
  const deciding = operation === "approve" || operation === "decline";
  if (!deciding && (sha256 || note)) throw new Error("--sha256 and --note are decision options");
  if (operation === "approve" && !sha256) throw new Error("Approval requires --sha256 HASH. Inspect the exact archive first with: fleet core pack review TARGET REQUEST_ID");
  if (sha256 && !hashPattern.test(sha256)) throw new Error("--sha256 must be a complete SHA-256 digest (64 hexadecimal characters)");

  const config = tryLoadNetworkConfig(process.env.FLEET_INVOKE_DIR ?? process.cwd());
  const registry = new NetworkRegistry();
  try {
  if (config) syncConfigToRegistry(config, registry);
  const record = resolveAuthenticatedPackTarget(config, registry, target);
  const client = new DpiClient(record.url, record.token);
  const value = values[0]!;
  const print = (result: unknown) => console.log(JSON.stringify(result, null, 2));
  if (operation === "install") {
    const pack = await client.installPack(new Uint8Array(readFileSync(resolve(process.env.FLEET_INVOKE_DIR ?? process.cwd(), value))));
    if (json) return print(pack);
    console.log(`Installed · inactive\n  ${pack.title} (${pack.id}) v${pack.version}\n  ${pack.description}\n  Review backend and UI code before activation; both run with Fleet privileges.`);
  } else if (operation === "list") {
    const packs = await client.packs();
    if (json) return print(packs);
    console.log(`MeAll Fleet · Packs on ${target} (${packs.length})`);
    for (const pack of packs) {
      const state = pack.error ? "error" : pack.activation === "agent" ? "per-agent" : pack.lifecycle ?? (pack.active ? "active" : "inactive");
      console.log(`  ${state.padEnd(10)} ${pack.id}  v${pack.version}  ${pack.title}${pack.builtIn ? " · built in" : ""}`);
      for (const error of pack.compatibilityDiagnostics ?? []) console.log(`    Incompatible: ${error}`);
      if (pack.error) console.log(`    Inactive due to error: ${pack.error}`);
    }
  } else if (operation === "requests") {
    const proposals = await client.request<PackProposal[]>("GET", "/v1/packs/proposals");
    if (json) return print(proposals);
    console.log(`MeAll Fleet · Pack requests on ${target} (${proposals.length})`);
    if (!proposals.length) console.log("  No pack requests.");
    for (const proposal of proposals) console.log(`  ${proposal.status.padEnd(10)} ${proposal.id}\n    ${proposal.manifest.title} v${proposal.manifest.version} · agent ${proposal.agentId} · SHA-256 ${proposal.sha256.slice(0, 12)}…`);
    if (proposals.length) console.log("\nInspect: fleet core pack review TARGET REQUEST_ID");
  } else if (operation === "review") {
    const proposal = await client.request<PackProposal>("GET", `/v1/packs/proposals/${encodeURIComponent(value)}`);
    if (json) return print(proposal);
    console.log(`MeAll Fleet · Pack review on ${target}\n${reviewLines(proposal).join("\n")}`);
    if (proposal.status === "pending") console.log(`\nApprove exact archive:\n  fleet core pack approve ${target} ${proposal.id} --sha256 ${proposal.sha256}\nDecline:\n  fleet core pack decline ${target} ${proposal.id}`);
  } else if (deciding) {
    const proposal = await client.request<PackProposal>("POST", `/v1/packs/proposals/${encodeURIComponent(value)}/decision`, {
      approved: operation === "approve", ...(sha256 ? { sha256: sha256.toLowerCase() } : {}), ...(note ? { note } : {}),
    });
    if (json) return print(proposal);
    console.log(`MeAll Fleet · Pack decision on ${target}\n${reviewLines(proposal).join("\n")}`);
  } else {
    const result = operation === "activate" ? await client.activatePack(value)
      : operation === "deactivate" ? await client.deactivatePack(value)
      : await client.uninstallPack(value);
    if (json) return print(result);
    console.log(operation === "activate" ? `Activated ${value}. Agent selection and device-wide activation are separate.`
      : operation === "deactivate" ? `Deactivation requested for ${value}; live work retains its recovery definitions while draining.`
      : `Uninstalled ${value}; persistent data retained.`);
  }
  } finally { registry.close(); }
}
