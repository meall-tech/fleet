#!/usr/bin/env node
// Run Fleet TUI through tsx without a build step.
import { register } from "tsx/esm/api";
register();
await import("../src/main.ts");
