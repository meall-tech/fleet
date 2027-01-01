/** Local pack authoring commands; remote decisions remain in the SDK CLI. */
export async function localPackCommand(args: string[]): Promise<boolean> {
  const [action, ...rest] = args;
  if (action === "build") {
    let directory: string | undefined, output: string | undefined, json = false;
    for (let n = 0; n < rest.length; n++) {
      if (rest[n] === "--json") json = true;
      else if (rest[n] === "--out" && rest[n + 1] && !rest[n + 1].startsWith("--")) output = rest[++n];
      else if (!rest[n].startsWith("-") && !directory) directory = rest[n];
      else throw Error("Usage: fleet pack build DIR [--out ZIP] [--json]");
    }
    if (!directory) throw Error("Usage: fleet pack build DIR [--out ZIP] [--json]");
    const { buildPack } = await import("../../scripts/build-pack.js");
    const result = await buildPack(directory, output);
    console.log(json ? JSON.stringify(result) : `Built ${result.path}\nSHA256 ${result.validation.sha256}\nRuntime: not-run (use fleet pack validate ZIP --runtime)`);
  } else if (action === "validate") {
    const { validatePackCommand } = await import("../../scripts/validate-pack.js");
    await validatePackCommand(rest);
  } else if (action === "validator") {
    const { buildPackValidatorCommand } = await import("../../scripts/build-pack-validator.js");
    await buildPackValidatorCommand(rest);
  } else if (action === "bundle-install") {
    const { bundleInstallCommand } = await import("../../scripts/bundle-install.js");
    await bundleInstallCommand(rest);
  } else return false;
  return true;
}
