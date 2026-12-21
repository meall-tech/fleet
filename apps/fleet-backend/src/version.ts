// #193: the single runtime source of the Fleet version. The release-train
// version lives in apps/fleet-backend/package.json, written only by
// scripts/fleet-release-version.mjs (syncReleaseVersion, called from the bun
// build scripts; offline fallback keeps the checked-in value). Everything that
// reports a Fleet version — `fleet --version`, GET /healthz, the device info
// payload — reads this constant, so the surfaces can never disagree.
// Keep this module side-effect free: both the CLI entry and the backend server
// import it.
import fleetPackageJson from "../package.json" with { type: "json" };

export const FLEET_VERSION: string = (fleetPackageJson as unknown as { version: string }).version;
