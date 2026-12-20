// `status` subcommand of the single binary (#175): same hub request and
// user-facing output as `./fleet status` (FLEET_HUB_HOST/FLEET_HUB_PORT
// respected, default 127.0.0.1:14781), without node on PATH.
export interface NetworkStatusDevice {
  id: string;
  name?: string;
  status?: string;
  url?: string;
  error?: string;
  info?: { models?: string[] };
  tree?: { sessions?: { busy?: boolean; agents?: unknown[] }[] };
}

export interface NetworkStatus {
  devices?: NetworkStatusDevice[];
}

export function formatNetworkStatus(network: NetworkStatus): string {
  const devices = network.devices ?? [];
  const lines: string[] = [];
  lines.push(`MeAll Fleet · ${devices.length} device${devices.length === 1 ? "" : "s"}`);
  if (!devices.length) {
    lines.push("  No devices configured.");
    return lines.join("\n");
  }
  const width = Math.max(6, ...devices.map((d) => d.id.length));
  for (const d of devices) {
    const sessions = d.tree?.sessions ?? [];
    const agents = sessions.flatMap((x) => x.agents ?? []);
    const busy = sessions.filter((x) => x.busy).length;
    lines.push(
      `  ${d.status === "online" ? "●" : "○"} ${d.id.padEnd(width)}  ${(d.status ?? "unknown").padEnd(12)} ${d.name ?? ""}`,
    );
    lines.push(
      `    ${d.url} · ${sessions.length} sessions · ${agents.length} agents · ${busy} busy · ${d.info?.models?.length || 0} models`,
    );
    if (d.error) lines.push(`    ${d.error}`);
  }
  return lines.join("\n");
}

/** Friendly message for a hub that cannot be reached at all (fetch threw). */
export function hubUnreachableMessage(host: string, port: string): string {
  return (
    `Hub not reachable at http://${host}:${port} — it is probably not running.\n` +
    "Start it with `fleet ui` (Web UI + hub), or check the core with `fleet service core status`."
  );
}

export async function statusCommand(argv: string[]): Promise<void> {
  if (argv.length > 1 || (argv[0] && argv[0] !== "--json")) {
    console.error("Usage: fleet status [--json]");
    process.exit(2);
  }
  const host = process.env.FLEET_HUB_HOST ?? "127.0.0.1";
  const port = process.env.FLEET_HUB_PORT ?? "14781";
  let response: Response;
  try {
    response = await fetch(`http://${host}:${port}/api/network`);
  } catch {
    // No hub listening: report it plainly instead of a raw fetch stack trace.
    console.error(hubUnreachableMessage(host, port));
    process.exit(1);
  }
  if (!response.ok) {
    console.error(`Hub at http://${host}:${port} answered ${response.status}.`);
    process.exit(1);
  }
  const network = (await response.json()) as NetworkStatus;
  if (argv[0] === "--json") {
    console.log(JSON.stringify(network));
    return;
  }
  console.log(formatNetworkStatus(network));
}
