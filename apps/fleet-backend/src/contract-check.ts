// Compile-time proof that the backend's current snapshot producer fits Fleet's v1 wire contract.
import type { AgentSnapshot } from "./streams.js";
import type { WireSnapshotEvent } from "../../fleet-sdk/src/api.js";

export const snapshotFits = (event: AgentSnapshot): WireSnapshotEvent => event;
