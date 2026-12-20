// Declarations for scripts/fleet-target-name.mjs (plain ESM JavaScript consumed by
// build-fleet-bun.mjs and by tests/issue175-install.test.ts).
// Accepts both the bare id (`linux-x64`) and the raw bun compile target
// (`bun-linux-x64`); throws on anything else.
export declare function artifactName(target: string): string;
export declare function bunTarget(target: string): string;
