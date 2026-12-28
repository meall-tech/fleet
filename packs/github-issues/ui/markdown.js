// Minimal, safe Markdown renderer for GitHub issue/PR bodies and comments
// (issue #204 follow-up). Everything is HTML-escaped FIRST, so no untrusted
// markup can survive; the transforms below only ever emit the tags generated
// here. Supported: fenced code blocks, headings, blockquotes, unordered and
// ordered lists, horizontal rules, paragraphs and line breaks, plus inline
// bold, italic, strikethrough, inline code and links. Link URLs must be
// http(s); anything else renders as plain text. No raw HTML ever passes
// through, no scripts, no event handler attributes.

import { escapeHtml } from "./format.js";

/** Only http(s) URLs may become <a href>; anything else renders as text. */
export function safeHref(url) {
  const value = String(url ?? "").trim();
  return /^https?:\/\/[^\s"'<>]+$/i.test(value) ? value : "";
}

/** Inline transforms on an already-escaped string. */
export function inlineMarkdown(text) {
  let out = String(text ?? "");
  // Inline code first, so other transforms never touch code spans.
  const codes = [];
  out = out.replace(/`([^`\n]+)`/g, (_, code) => {
    codes.push(`<code>${code}</code>`);
    return `\u0000${codes.length - 1}\u0000`;
  });
  // Links [text](url): escape placeholders keep the inner text inert.
  out = out.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (_, label, url) => {
    const href = safeHref(url);
    return href ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${label}</a>` : `${label} (${url})`;
  });
  // Bare https URLs become links too.
  out = out.replace(/(^|[\s(])(https:\/\/[^\s<>()]+[^\s<>().,;:!?)])/g, (_, lead, url) =>
    `${lead}<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${url}</a>`);
  out = out
    .replace(/\*\*\*([^*\n]+)\*\*\*/g, "<strong><em>$1</em></strong>")
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, "$1<em>$2</em>")
    .replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,!?:;]|$)/g, "$1<em>$2</em>")
    .replace(/~~([^~\n]+)~~/g, "<del>$1</del>");
  return out.replace(/\u0000(\d+)\u0000/g, (_, index) => codes[Number(index)] ?? "");
}

/** Split an escaped line into inline-transformed HTML. */
function inlineLine(line) {
  return inlineMarkdown(escapeHtml(line));
}

/**
 * Render untrusted Markdown text to sanitized HTML. Block-level structure
 * first, then inline transforms per text line. Fenced code blocks render as
 * one escaped <pre><code> with no inline transforms applied inside.
 */
export function renderMarkdown(source) {
  const lines = String(source ?? "").replace(/\r\n?/g, "\n").split("\n");
  const blocks = [];
  let paragraph = [];
  let list = null; // { ordered: boolean, items: string[][] }
  let quote = null;
  let fence = null; // string[] of raw code lines

  const flushParagraph = () => {
    if (paragraph.length) { blocks.push(`<p>${paragraph.map(inlineLine).join("<br>")}</p>`); paragraph = []; }
  };
  const flushList = () => {
    if (list) {
      const tag = list.ordered ? "ol" : "ul";
      blocks.push(`<${tag}>${list.items.map((item) => `<li>${item.map(inlineLine).join("<br>")}</li>`).join("")}</${tag}>`);
      list = null;
    }
  };
  const flushQuote = () => {
    if (quote) { blocks.push(`<blockquote><p>${quote.map(inlineLine).join("<br>")}</p></blockquote>`); quote = null; }
  };
  const flushAll = () => { flushParagraph(); flushList(); flushQuote(); };

  for (const raw of lines) {
    const line = raw.trimEnd();
    const fenceMatch = line.match(/^```\s*([A-Za-z0-9_-]*)\s*$/);
    if (fenceMatch && !fence) {
      flushAll();
      fence = [];
      continue;
    }
    if (fence) {
      if (fenceMatch) {
        blocks.push(`<pre><code>${escapeHtml(fence.join("\n"))}</code></pre>`);
        fence = null;
      } else fence.push(raw);
      continue;
    }
    if (!line.trim()) { flushAll(); continue; }
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      flushAll();
      const level = Math.min(6, heading[1].length + 2); // h3..h6 inside a card
      blocks.push(`<h${level}>${inlineLine(heading[2])}</h${level}>`);
      continue;
    }
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(line.trim())) { flushAll(); blocks.push("<hr>"); continue; }
    const quoteMatch = line.match(/^>(?:\s(.*))?$/);
    if (quoteMatch) {
      flushParagraph(); flushList();
      quote ??= [];
      quote.push(quoteMatch[1] ?? "");
      continue;
    }
    const bullet = line.match(/^\s*[-*+]\s+(.*)$/);
    if (bullet) {
      flushParagraph(); flushQuote();
      if (!list || list.ordered) { flushList(); list = { ordered: false, items: [] }; }
      list.items.push([bullet[1]]);
      continue;
    }
    const ordered = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (ordered) {
      flushParagraph(); flushQuote();
      if (!list || !list.ordered) { flushList(); list = { ordered: true, items: [] }; }
      list.items.push([ordered[1]]);
      continue;
    }
    // Continuation lines join the open block.
    if (quote) { quote.push(line); continue; }
    if (list) { list.items[list.items.length - 1].push(line.trim()); continue; }
    paragraph.push(line);
  }
  if (fence) blocks.push(`<pre><code>${escapeHtml(fence.join("\n"))}</code></pre>`);
  flushAll();
  return blocks.join("\n") || "";
}
