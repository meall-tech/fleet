/**
 * PWA asset generation (#89): maskable + any PNG icons rasterized from the
 * per-theme green mark SVG at build time. Uses rsvg-convert when available;
 * ImageMagick `magick` is the fallback. Outputs into the Vite dist directory.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync, readFileSync, unlinkSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const feDir = resolve(here, "..");
const svgPath = resolve(feDir, "public/icons/fleet-network-green.svg");

// Maskable safe zone: the mark occupies 60% of the canvas on the dark chrome color.
function maskableSvg(size: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${size}" height="${size}">
  <rect width="64" height="64" fill="#101613"/>
  <g transform="translate(12.8 12.8) scale(0.6)">
    ${readFileSync(svgPath, "utf8").replace(/<\?xml[^>]*\?>/, "").replace(/<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "")}
  </g>
</svg>`;
}

function plainSvg(size: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${size}" height="${size}">
  <rect width="64" height="64" fill="#101613"/>
  <g transform="translate(4.48 4.48) scale(0.86)">
    ${readFileSync(svgPath, "utf8").replace(/<\?xml[^>]*\?>/, "").replace(/<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "")}
  </g>
</svg>`;
}

export function rasterizer(): string | null {
  for (const tool of ["rsvg-convert", "magick"]) {
    try {
      execFileSync(tool, ["--version"], { stdio: "ignore" });
      return tool;
    } catch {
      /* try the next */
    }
  }
  return null;
}

export function generateIcons(distDir: string): { output: string[]; tool: string } {
  const tool = rasterizer();
  if (!tool) throw new Error("No SVG rasterizer available (need rsvg-convert or magick).");
  const outDir = resolve(distDir, "pwa");
  mkdirSync(outDir, { recursive: true });
  const outputs: string[] = [];
  const sizeOf = (file: string) => Number(file.match(/(\d+)/)?.[1] ?? 512);
  const render = (svg: string, file: string) => {
    const target = resolve(outDir, file);
    if (tool === "rsvg-convert") {
      const temp = resolve(outDir, `${file}.tmp.svg`);
      writeFileSync(temp, svg);
      execFileSync("rsvg-convert", ["-w", String(sizeOf(file)), temp, "-o", target], { stdio: "ignore" });
      try {
        unlinkSync(temp);
      } catch {
        /* temp cleanup is best-effort */
      }
    } else {
      execFileSync("magick", ["svg:-", "-resize", `${file.match(/(\d+)/)?.[1]}x${file.match(/(\d+)/)?.[1]}`, target], {
        input: svg,
        stdio: ["pipe", "ignore", "ignore"],
      });
    }
    outputs.push(`pwa/${file}`);
  };
  if (existsSync(svgPath)) {
    render(maskableSvg(512), "fleet-icon-maskable-512.png");
    render(maskableSvg(192), "fleet-icon-maskable-192.png");
    render(plainSvg(512), "fleet-icon-512.png");
    render(plainSvg(192), "fleet-icon-192.png");
  }
  return { output: outputs, tool };
}

// Allow running as a script for local verification.
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const distDir = process.argv[2] ?? resolve(feDir, "dist");
  console.log(JSON.stringify(generateIcons(distDir)));
}
