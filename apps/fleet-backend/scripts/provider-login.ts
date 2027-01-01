import { loginProvider } from "../src/cli/provider-login.js";

await loginProvider(process.argv.slice(2));
