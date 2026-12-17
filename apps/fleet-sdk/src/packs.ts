import type { JobInputSpec, JobPhaseSpec } from "./jobs.js";

/** Bounded default for draining live work before an upgrade replaces an installed pack (#166). */
export const DEFAULT_PACK_UPGRADE_DRAIN_TIMEOUT_MS = 600_000;
/** Operator-overridable drain window (see docs/packs.md, "Upgrading an installed pack"). */
export const readPackUpgradeDrainTimeoutMs = (): number => {
  const raw = Number(process.env.FLEET_PACK_UPGRADE_DRAIN_TIMEOUT_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_PACK_UPGRADE_DRAIN_TIMEOUT_MS;
};
export interface PackComponent {
  id: string;
  title: string;
  description: string;
  /** Optional sidebar tab icon descriptor (kebab-case lucide name, e.g. "globe"); see docs/pack-development.md. Absent or unknown values render the default puzzle glyph. Applies to components.ui panels; applies on the next pack-version bump. */
  icon?: string;
  /** Custom-element tag registered by runtime.uiEntry; optional when its panels export maps this ID. */
  element?: string;
  entryKinds?: string[];
  transcriptOnly?: boolean;
}

export interface PackJobComponent extends PackComponent {
  version: number;
  phases: JobPhaseSpec[];
  inputs: JobInputSpec[];
  approval: boolean;
}

/**
 * Browser-side exports of runtime.uiEntry (normally ui/index.js).
 * The module defines its custom elements with customElements.define().
 * These exports are loaded from the core by the Web UI, not returned from backend register(host).
 * Fleet TUI does not execute browser modules or custom elements.
 * Default to Fleet styling unless the user requests otherwise: inherit font/color and use
 * --surface, --line, --secondary, --accent and --font-title. App CSS classes do not cross Shadow DOM.
 */
export interface PackUiModule {
  /** components.ui IDs mapped to registered custom-element tags. */
  panels?: Record<string, string>;
  /** Conversation entry kinds mapped to registered custom-element tags. */
  transcriptRenderers?: Record<string, string>;
}

export interface FleetPackManifest {
  schemaVersion?: 1;
  compatibility?: { sdk: 1; fleetApi: { min: number; max: number }; piDurable: string; packVersions?: Record<string, string> };
  access?: { kind: "network" | "filesystem" | "credentials" | "process" | "browser"; description: string; targets?: string[] }[];
  id: string;
  version: string;
  title: string;
  description: string;
  /** Required core-scoped pack IDs, installed before this pack can activate. */
  requires?: string[];
  activation: "agent" | "core";
  runtime?: { backendEntry?: string; uiEntry?: string };
  installed: true;
  components: {
    extensions: PackComponent[];
    tools: PackComponent[];
    jobs: PackJobComponent[];
    ui: PackComponent[];
    triggers: PackComponent[];
  };
}

export interface InstalledPack extends FleetPackManifest {
  /** Core activation state. Agent-scope packs report per-agent state through AgentPackState. */
  active?: boolean;
  builtIn: boolean;
  lifecycle?: "active" | "draining" | "inactive";
  compatibilityDiagnostics?: string[];
  archiveSha256?: string;
  /** Shipped with the core pack bundle (#154); installed inactive until enabled. */
  bundled?: boolean;
  /** Isolated activation failure (#166): the pack is inactive due to this error; recovery continues for everyone else. */
  error?: string;
  /** Set together with `error`: the pack did not activate and stays inactive. */
  activationState?: "inactive due to error";
}

export interface AgentPackState {
  id: string;
  version: string;
  active: boolean;
  partial: boolean;
}
