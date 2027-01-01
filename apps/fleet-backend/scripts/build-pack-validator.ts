import { spawn } from "node:child_process";
import { cp, lstat, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isPrivatePackPath } from "../src/pack-validation.js";

export async function buildPackValidatorCommand(args: string[]) {
let image = "fleet-pack-validator:local";
async function includeSource(path: string) {
  if (isPrivatePackPath(basename(path))) return false;
  const info = await lstat(path);
  if (info.isSymbolicLink()) throw Error(`Trusted image sources must not contain links: ${path}`);
  return info.isDirectory() || /\.(?:ts|md)$/.test(path);
}
try {
  if (args.length) {
    if (args.length !== 2 || args[0] !== "--image") throw Error("Usage: build-pack-validator.ts [--image NAME]");
    image = args[1];
  }
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._/@:-]*$/.test(image)) throw Error("Invalid validator image name");
  const backend = process.env.FLEET_DEPLOYMENT_SOURCE_ROOT
    ? join(process.env.FLEET_DEPLOYMENT_SOURCE_ROOT, "apps/fleet-backend")
    : resolve(dirname(fileURLToPath(import.meta.url)), ".."), sdk = resolve(backend, "../fleet-sdk");
  const context = await mkdtemp(join(tmpdir(), "fleet-pack-validator-build-"));
  try {
    // Deliberate allowlist, not the repository root: no .env, auth DB, HOME, source packs or candidate archives.
    for (const [source, target] of [[backend, "fleet-backend"], [sdk, "fleet-sdk"]]) {
      const destination = join(context, target);
      await mkdir(destination);
      for (const name of ["package.json", "package-lock.json"]) await cp(join(source, name), join(destination, name));
      await cp(join(source, "src"), join(destination, "src"), { recursive: true, filter: includeSource });
    }
    await cp(join(backend, "prompts"), join(context, "fleet-backend/prompts"), { recursive: true, filter: includeSource });
    // Backend catalog metadata imports the canonical shipped manifest even when
    // automatic bundle installation is disabled. Ship metadata, not pack code.
    await mkdir(join(context, "packs"));
    await cp(join(backend, "../../packs/bundle.json"), join(context, "packs/bundle.json"));
    await mkdir(join(context, "fleet-backend/scripts"));
    await cp(join(backend, "scripts/pack-validator-runtime.ts"), join(context, "fleet-backend/scripts/pack-validator-runtime.ts"));
    await writeFile(join(context, "Dockerfile"), `FROM node:26.13.1-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends bash git ripgrep ca-certificates && rm -rf /var/lib/apt/lists/*
COPY packs/bundle.json /opt/fleet/packs/bundle.json
COPY fleet-sdk /opt/fleet/apps/fleet-sdk
COPY fleet-backend /opt/fleet/apps/fleet-backend
RUN chmod -R a+rX /opt/fleet/apps
WORKDIR /opt/fleet/apps/fleet-sdk
RUN npm ci --no-audit --no-fund
WORKDIR /opt/fleet/apps/fleet-backend
RUN npm ci --no-audit --no-fund
ENV NODE_ENV=production TSX_DISABLE_CACHE=1
# The trusted reporter alone retains the launch-time capabilities. It drops the backend to UID/GID 1000.
USER 0:0
ENTRYPOINT ["node", "--disable-sigusr1", "--import", "tsx", "scripts/pack-validator-runtime.ts"]
`);
    const { promise, resolve: done, reject } = Promise.withResolvers<number>();
    const child = spawn("docker", ["build", "--tag", image, context], { stdio: "inherit", env: { PATH: process.env.PATH ?? "/usr/bin:/bin", ...(process.env.DOCKER_HOST ? { DOCKER_HOST: process.env.DOCKER_HOST } : {}) } });
    child.once("error", reject); child.once("close", code => done(code ?? 1));
    const code = await promise;
    if (code !== 0) throw Error(`Docker validator image build failed (${code})`);
    console.log(`Built trusted validator image ${image}. Runtime validation uses only this image, a read-only candidate ZIP, and disposable tmpfs state.`);
  } finally { await rm(context, { recursive: true, force: true }); }
} catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }

}
if (process.argv[1] && /[\\/]scripts[\\/]build-pack-validator\.[cm]?[jt]s$/.test(process.argv[1]) && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await buildPackValidatorCommand(process.argv.slice(2));
