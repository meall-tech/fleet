export declare const BINARY_BASENAME: string;
export declare const DENO_COMPILE_TARGETS: ReadonlySet<string>;
export declare function binaryOutName(target?: string | null): string;
export declare function targetOutName(base: string, target?: string | null): string;
export declare function embeddedAssetContentType(ext: string): string;
export declare const ESBUILD_BANNER: string;

export declare const DEP_INSTALL_MARKERS: Readonly<Record<"fleet-backend" | "fleet-sdk", readonly string[]>>;

export interface DenoBuildDepState {
  ok: boolean;
  installed: string[];
  missing: string[];
}

export declare function ensureDenoBuildDeps(opts: {
  appRoot: string;
  sdkRoot: string;
  exists: (path: string) => boolean;
  runNpmCi: (appDir: string) => { status: number | null } | undefined | null;
  log?: (message: string) => void;
}): DenoBuildDepState;

export declare function depInstallFailureMessage(missing: string[]): string;
