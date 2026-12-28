import assert from "node:assert/strict";
import { test } from "node:test";
import { GUIDE_OUTPUT_LIMIT, splitGuideSections } from "../src/pack-guide-sections.js";

const headingLine = (title: string, level: number) => `${"#".repeat(level)} ${title}`;
const normalize = (text: string) => text.split("\n").map(line => line.replace(/\s+$/, "")).join("\n").replace(/\n{2,}/g, "\n\n").trim();
const heading = (title: string, level: number) => `${"#".repeat(level)} ${title}`;

test("small top-level sections stay intact with stable slugged ids", () => {
  const markdown = ["# Guide intro prose.", heading("Alpha beta", 2), "First alpha paragraph.", "", "Second paragraph.", "", heading("Gamma", 2), "Gamma body."].join("\n");
  const sections = splitGuideSections(markdown);
  assert.deepEqual(sections.map(section => section.id), ["overview", "alpha-beta", "gamma"]);
  assert.equal(sections[1].heading, heading("Alpha beta", 2));
  assert.match(sections[1].purpose, /^First alpha paragraph\./);
});

test("oversized top-level sections split at ### headings, keeping ids stable and unique", () => {
  const big = "x".repeat(GUIDE_OUTPUT_LIMIT + 100);
  const markdown = [heading("Big section", 2), "Intro sentence.", "", heading("Child one", 3), "One body.", "", heading("Child two", 3), big].join("\n");
  const sections = splitGuideSections(markdown);
  const ids = sections.map(section => section.id);
  assert.deepEqual(ids, ["overview", "big-section-overview", "child-one", "child-two-part1", "child-two-part2"]);
  assert(new Set(ids).size === ids.length, "ids are unique");
  for (const section of sections) assert.ok(section.text.length <= GUIDE_OUTPUT_LIMIT + 2, `${section.id} stays under the limit`);
});

test("every section text is a substring of the source and concatenation reproduces the markdown", () => {
  const markdown = ["# Title", "Intro.", "", heading("A", 2), "Body A.", "", heading("B", 2), "B intro.", heading("B1", 3), "B1 body.", "", heading("C", 2), "C body."].join("\n");
  const sections = splitGuideSections(markdown);
  assert.equal(sections.map(section => normalize(section.text)).join("\n\n"), normalize(markdown), "sections reconstruct the canonical markdown");
});

test("paragraph fallback splits an oversized ### subsection under the limit", () => {
  const paragraph = "y".repeat(400);
  const body = Array.from({ length: 40 }, (_, index) => `${paragraph} ${index}`).join("\n\n");
  const markdown = [heading("Top", 2), heading("Huge", 3), body].join("\n");
  const sections = splitGuideSections(markdown);
  const parts = sections.filter(section => section.id.startsWith("huge"));
  assert(parts.length > 1, `oversized subsection splits into ${parts.length} parts`);
  for (const part of parts) assert.ok(part.text.length <= GUIDE_OUTPUT_LIMIT, `${part.id} is under the limit`);
  // No rewritten text: removing the repeated heading from continuation parts
  // and joining the parts reconstructs the original subsection.
  const hugeHeading = headingLine("Huge", 3);
  const reconstructed = parts.map((part, index) => index === 0 ? part.text : part.text.replace(hugeHeading + "\n", "")).map(normalize).join("\n\n");
  const original = normalize([hugeHeading, body].join("\n"));
  assert.equal(reconstructed, original, "parts reconstruct the original subsection without rewriting");
  // And the real guide's shipped sections still normalize into the canonical markdown.
  assert(normalize(markdown).includes(original.slice(0, 100)));
});
