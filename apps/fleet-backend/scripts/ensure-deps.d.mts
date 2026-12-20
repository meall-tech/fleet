// Declarations for scripts/ensure-deps.mjs (plain ESM JavaScript consumed by the
// Bun build path and by tests/issue175.test.ts).
export declare function bundledAppDirs(): string[];
export declare function requiredPackages(appDir: string): string[];
export declare function depsInstalled(
  repoRoot: string,
  appDir: string,
  exists?: (path: string) => boolean,
): boolean;
export declare function ensureBundledDeps(
  repoRoot: string,
  options?: {
    exists?: (path: string) => boolean;
    run?: (cwd: string, args: string[]) => Promise<{ status: number | null; error?: unknown }>;
  },
): Promise<string[]>;
