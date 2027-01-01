// #175: fleet's binary version is its own release train — the repo's latest
// GitHub release — with the checked-in package.json value as offline fallback.
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("syncReleaseVersion adopts the repo's latest release version (#175)", async () => {
  const { syncReleaseVersion, checkedInVersion } = await import("../scripts/fleet-release-version.mjs");
  const dir = await mkdtemp(join(tmpdir(), "fleet-release-version-"));
  const manifest = join(dir, "package.json");
  await writeFile(manifest, JSON.stringify({ name: "fleet-backend", version: "1.0.0" }), "utf8");
  const fetchImpl = async () => ({ ok: true, json: async () => ({ tag_name: "v1.2.3" }) });
  assert.equal(await syncReleaseVersion(dir, { fetchImpl, refName: "" }), "1.2.3");
  assert.equal(JSON.parse(await readFile(manifest, "utf8")).version, "1.2.3");
  assert.equal(checkedInVersion(dir), "1.2.3");
});

test("syncReleaseVersion falls back to the checked-in version when offline (#175)", async () => {
  const { syncReleaseVersion } = await import("../scripts/fleet-release-version.mjs");
  const dir = await mkdtemp(join(tmpdir(), "fleet-release-version-"));
  const manifest = join(dir, "package.json");
  await writeFile(manifest, JSON.stringify({ name: "fleet-backend", version: "1.1.0" }), "utf8");
  const fetchImpl = async () => { throw Error("offline"); }; void fetchImpl;
  assert.equal(await syncReleaseVersion(dir, { fetchImpl, refName: "" }), "1.1.0");
  assert.equal(JSON.parse(await readFile(manifest, "utf8")).version, "1.1.0");
});

test("syncReleaseVersion ignores malformed release tags (#175)", async () => {
  const { syncReleaseVersion } = await import("../scripts/fleet-release-version.mjs");
  const dir = await mkdtemp(join(tmpdir(), "fleet-release-version-"));
  await writeFile(join(dir, "package.json"), JSON.stringify({ version: "0.0.1" }), "utf8");
  const fetchImpl = async () => ({ ok: true, json: async () => ({ tag_name: "garbage" }) }); void fetchImpl;
  assert.equal(await syncReleaseVersion(dir, { fetchImpl, refName: "" }), "0.0.1");
});

for (const [current, published] of [["1.3.1", "1.3.0"], ["1.10.0", "1.9.9"]]) {
  test(`release preparation ${current} is not downgraded to published ${published}`, async () => {
    const { syncReleaseVersion } = await import("../scripts/fleet-release-version.mjs");
    const dir = await mkdtemp(join(tmpdir(), "fleet-release-version-"));
    const manifest = join(dir, "package.json");
    await writeFile(manifest, JSON.stringify({ version: current }), "utf8");
    const fetchImpl = async () => ({ ok: true, json: async () => ({ tag_name: `v${published}` }) });
    assert.equal(await syncReleaseVersion(dir, { fetchImpl, refName: "" }), current);
    assert.equal(JSON.parse(await readFile(manifest, "utf8")).version, current);
  });
}

for (const tag of ["v1.3.1", "v1.2.5"]) {
  test(`tagged build embeds exactly ${tag} without looking up latest`, async () => {
    const { syncReleaseVersion } = await import("../scripts/fleet-release-version.mjs");
    const dir = await mkdtemp(join(tmpdir(), "fleet-release-version-"));
    const manifest = join(dir, "package.json");
    await writeFile(manifest, JSON.stringify({ version: "1.3.0" }), "utf8");
    const fetchImpl = async () => { throw assert.fail("Tagged builds must not fetch latest"); };
    assert.equal(await syncReleaseVersion(dir, { fetchImpl, refName: tag }), tag.slice(1));
    assert.equal(JSON.parse(await readFile(manifest, "utf8")).version, tag.slice(1));
  });
}
