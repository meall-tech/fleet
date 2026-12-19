// #175 single-binary entry: dispatches on the first argv word (see src/cli.ts).
import { runCli } from "./cli.js";

void Promise.resolve(runCli()).catch((error) => {
  console.error(error);
  process.exit(1);
});
