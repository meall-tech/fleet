// Unit tests for the safe Markdown renderer used by the GitHub panel detail
// views (issue #204 follow-up). Browser-free: pure string transforms only.
import test from "node:test";
import assert from "node:assert/strict";
import { renderMarkdown, inlineMarkdown, safeHref } from "./markdown.js";

test("everything is escaped first: no raw HTML or scripts survive", () => {
  const out = renderMarkdown("<img src=x onerror=alert(1)> <script>alert(1)</script>");
  assert.ok(!out.includes("<img"));
  assert.ok(!out.includes("<script"));
  assert.ok(out.includes("&lt;script&gt;"));
});

test("headings, lists, blockquotes and horizontal rules render", () => {
  const out = renderMarkdown("# Title\n\n- one\n- two\n\n1. first\n\n> quoted\n\n---\n");
  assert.match(out, /<h3>Title<\/h3>/);
  assert.match(out, /<ul><li>one<\/li><li>two<\/li><\/ul>/);
  assert.match(out, /<ol><li>first<\/li><\/ol>/);
  assert.match(out, /<blockquote><p>quoted<\/p><\/blockquote>/);
  assert.match(out, /<hr>/);
});

test("fenced code blocks escape content and skip inline transforms", () => {
  const out = renderMarkdown("```\n<b>&amp;\n**not bold**\n```\n");
  assert.match(out, /<pre><code>&lt;b&gt;&amp;amp;\n\*\*not bold\*\*<\/code><\/pre>/);
});

test("inline bold, italic, strikethrough and code spans render", () => {
  const out = inlineMarkdown("**bold** *it* _it2_ ~~gone~~ `code`");
  assert.match(out, /<strong>bold<\/strong>/);
  assert.match(out, /<em>it<\/em>/);
  assert.match(out, /<em>it2<\/em>/);
  assert.match(out, /<del>gone<\/del>/);
  assert.match(out, /<code>code<\/code>/);
});

test("only http(s) links become anchors; other schemes stay text", () => {
  assert.equal(safeHref("https://github.com/a/b"), "https://github.com/a/b");
  assert.equal(safeHref("javascript:alert(1)"), "");
  const out = inlineMarkdown("[x](javascript:alert(1)) [y](https://ok.example/page)");
  assert.ok(!out.includes("<a href=\"javascript"));
  assert.match(out, /<a href="https:\/\/ok\.example\/page"/);
});

test("paragraph lines join with <br> and blank lines separate blocks", () => {
  const out = renderMarkdown("line one\nline two\n\nline three");
  assert.match(out, /line one<br>line two/);
  assert.match(out, /<p>line three<\/p>/);
});
