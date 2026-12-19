// The installed @earendil-works/pi-durable version, read from its package manifest (#123).
// #175 (single-binary PoC): the compiled binary bundles dependencies into a Bun standalone
// executable, so `createRequire(import.meta.url)` cannot resolve the manifest from a
// node_modules tree on the user's machine. A static JSON import is inlined by the bundler
// at build time (and behaves like a plain file read under tsx in checkout mode).
import piDurablePackageJson from "@earendil-works/pi-durable/package.json" with { type: "json" };

export const PI_DURABLE_VERSION: string = piDurablePackageJson.version;
