import type { JobInputSpec, JobPhaseSpec } from "./jobs.js";
export interface PackComponent {
  id: string;
  title: string;
  description: string;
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
}

export interface AgentPackState {
  id: string;
  version: string;
  active: boolean;
  partial: boolean;
}
