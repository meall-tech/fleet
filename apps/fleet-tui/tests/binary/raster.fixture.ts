// Compiled by raster.test.ts; no native decoder or fixture generator belongs in
// this executable. Exercise both conversion and the production pi-tui preview.
import { getCapabilities, setCapabilities } from "@earendil-works/pi-tui";
import { rasterPreview } from "../../src/artifacts.ts";
import { rasterPng } from "../../src/raster.ts";

const chunks: Buffer[] = [];
for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
const inputs: { data?: string; allocate?: number; mimeType: string }[] = JSON.parse(Buffer.concat(chunks).toString());
setCapabilities({ ...getCapabilities(), images: "kitty" });
const results = [];
for (const input of inputs) {
  try {
    const bytes = input.data === undefined ? Buffer.alloc(input.allocate!) : Buffer.from(input.data, "base64");
    const padded = Buffer.concat([Buffer.from("pad"), bytes, Buffer.from("tail")]);
    const view = padded.subarray(3, 3 + bytes.length);
    const decoded = await rasterPng(view, input.mimeType);
    const preview = await rasterPreview(view, input.mimeType);
    results.push({ data: decoded.data.toString("base64"), width: decoded.width, height: decoded.height, rendered: preview.image.render(80).some((line) => line.includes("\u001b_G")) });
  } catch (error) { results.push({ error: error instanceof Error ? error.message : String(error) }); }
}
process.stdout.write(JSON.stringify(results));
