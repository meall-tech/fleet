import test from "node:test";
import { rasterPng } from "../src/raster.ts";
import { assertRasterResult, rasterCases, type RasterResult } from "./raster-cases.ts";

test("portable raster decoding validates pixels, bounds, formats and animation", async (t) => {
  for (const input of await rasterCases()) await t.test(input.name, async () => {
    let result: RasterResult;
    try {
      const bytes = input.bytes ?? Buffer.alloc(input.allocate!);
      // A Buffer slice must not expose adjacent bytes to a WASM codec.
      const padded = Buffer.concat([Buffer.from("pad"), bytes, Buffer.from("tail")]);
      const decoded = await rasterPng(padded.subarray(3, 3 + bytes.length), input.mimeType);
      result = { data: decoded.data.toString("base64"), width: decoded.width, height: decoded.height };
    } catch (error) { result = { error: error instanceof Error ? error.message : String(error) }; }
    await assertRasterResult(input, result);
  });
});
