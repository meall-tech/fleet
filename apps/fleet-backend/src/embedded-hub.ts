// Embedded web UI hook (#174).
//
// In checkout mode (tsx/node via ./fleet) the fleet backend never serves the web
// UI hub: `./fleet ui` runs the hub as today and this hook is a no-op stub.
// The deno build (scripts/build-backend-deno.mjs) swaps this module at bundle
// time via `--alias:./embedded-hub.js=<generated entry>` for a real
// implementation that bundles apps/fleet-web/apps/fleet-web-hub/src/hub.ts and a
// prebuilt frontend manifest, so the compiled binary serves the hub on
// FLEET_HUB_HOST/FLEET_HUB_PORT exactly like the checkout hub does.
export interface EmbeddedHubOptions {
  /** Directories searched in order for fleet-network.yaml. */
  configDirs: string[];
  /** Management/config file used when no fleet-network.yaml is found. */
  managementFileFallback: string;
}

export const EMBEDDED_UI_AVAILABLE = false;

export async function startEmbeddedHub(_options: EmbeddedHubOptions): Promise<void> {
  throw new Error("The embedded web UI is only available in the deno-compiled fleet-backend binary.");
}
