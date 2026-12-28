/**
 * Runtime splitting of the single canonical shipped guide
 * (`prompts/pack-authoring.md`) into named, independently fetchable sections.
 * The guide text is never duplicated in source (#187 invariant): parsing happens
 * on the shipped markdown, so checkout installs and compiled binaries (embedded
 * `fleet-prompts/` asset) produce identical sections.
 *
 * Agent tool output is capped at roughly 10 KB, so every section must stay
 * below GUIDE_OUTPUT_LIMIT. Top-level `##` sections that exceed the limit are
 * split at their `###` headings; any remaining oversized subsection falls back
 * to paragraph-boundary parts.
 */

/** Hard ceiling for any single tool/HTTP section response, below the ~10 KB cap. */
export const GUIDE_OUTPUT_LIMIT = 10_000;

export interface GuideSection {
  /** Stable section id used by pack_authoring_guide(section=...) and ?section=. */
  id: string;
  /** Original markdown heading line, or the document title for the preamble. */
  heading: string;
  /** One-line purpose for the compact index: the section's first prose sentence. */
  purpose: string;
  /** Exact substring of the shipped markdown (heading line through section end). */
  text: string;
}

const slug = (heading: string) =>
  heading
    .replace(/^#+\s*/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "section";

const firstSentence = (text: string) => {
  const prose = text
    .split("\n")
    .filter(line => line.trim() && !line.startsWith("#") && !line.startsWith("```"))
    .join(" ")
    .trim();
  const found = (prose.match(/^[^.!?:]+(?:[.!?:]+|$)/)?.[0] ?? prose).replace(/\s+/g, " ").trim();
  return found.length > 160 ? `${found.slice(0, 157)}...` : found;
};

/** A run of markdown lines owned by one heading (`##`, `###` or the preamble). */
interface Block { heading: string; level: number; body: string[] }

const blocksOf = (markdown: string): Block[] => {
  const blocks: Block[] = [{ heading: "", level: 0, body: [] }];
  for (const line of markdown.split("\n")) {
    const match = line.match(/^(#{2,3})\s/);
    if (match) blocks.push({ heading: line, level: match[1].length, body: [] });
    else blocks[blocks.length - 1].body.push(line);
  }
  return blocks;
};

/** Heading line + body; level-0 blocks carry their title line in the body already. */
const sectionOf = (id: string, block: Block): GuideSection => ({
  id,
  heading: block.heading,
  purpose: firstSentence(block.body.join("\n")),
  text: [...(block.heading ? [block.heading] : []), ...block.body].join("\n").replace(/^\n+/, "").replace(/\n+$/, "") + "\n",
});

const oversize = (block: Block, limit: number) => block.heading.length + 1 + block.body.join("\n").length > limit;

/** Split an oversized block at paragraph boundaries into `-partN` sections. */
const paragraphParts = (block: Block, id: string, limit: number): GuideSection[] => {
  const parts: GuideSection[] = [];
  let body: string[] = [];
  let size = block.heading.length + 1;
  const maxChunk = Math.max(1, limit - block.heading.length - 1);
  for (const line of block.body.flatMap(line => line.length + 1 > maxChunk ? Array.from({ length: Math.ceil(line.length / maxChunk) }, (_, index) => line.slice(index * maxChunk, (index + 1) * maxChunk)) : [line])) {
    const lineSize = line.length + 1;
    if (size + lineSize > limit && body.length) {
      parts.push(sectionOf(`${id}-part${parts.length + 1}`, { ...block, body }));
      body = [];
      size = block.heading.length + 1;
    }
    body.push(line);
    size += lineSize;
  }
  if (body.length) parts.push(sectionOf(parts.length ? `${id}-part${parts.length + 1}` : id, { ...block, body }));
  return parts.length ? parts : [sectionOf(id, block)];
};

/**
 * Split markdown at heading boundaries. Every section's `text` is the exact
 * source substring for its heading through the end of the section, so
 * concatenating all returned section texts reproduces the input markdown.
 */
export function splitGuideSections(markdown: string, limit: number = GUIDE_OUTPUT_LIMIT): GuideSection[] {
  const blocks = blocksOf(markdown);
  const sections: GuideSection[] = [];
  let index = 0;
  while (index < blocks.length) {
    const top = blocks[index];
    // Collect `###` children of this top-level block.
    const children: Block[] = [];
    let cursor = index + 1;
    while (cursor < blocks.length && blocks[cursor].level === 3) children.push(blocks[cursor++]);
    const combinedSize = top.heading.length + 1 + top.body.join("\n").length + children.reduce((total, child) => total + child.heading.length + 1 + child.body.join("\n").length, 0);
    if (top.level === 0) {
      // Preamble (document title + intro) before the first `##` heading.
      sections.push(...(oversize(top, limit) ? paragraphParts(top, "overview", limit) : [sectionOf("overview", top)]));
    } else if (children.length === 0 || combinedSize <= limit) {
      // Small top-level section (heading, intro and any `###` children intact).
      sections.push(sectionOf(slug(top.heading), { ...top, body: [...top.body, ...children.flatMap(child => [child.heading, ...child.body])] }));
    } else {
      // Oversized top-level section: intro part, then one section per `###`.
      sections.push(sectionOf(`${slug(top.heading)}-overview`, top));
      for (const child of children) {
        const id = slug(child.heading);
        sections.push(...(oversize(child, limit) ? paragraphParts(child, id, limit) : [sectionOf(id, child)]));
      }
    }
    index = cursor;
  }
  return sections;
}
