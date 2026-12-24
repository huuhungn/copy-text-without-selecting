const test = require("node:test");
const assert = require("node:assert/strict");

const { createContentOverlay } = require("../src/content/overlay.js");

function createOverlay(scopeLevel, linkCopyFormat) {
  const context = {
    state: {
      hoverState: { scopeLevel: scopeLevel || 0 },
      settings: { toastDurationMs: 1400, linkCopyFormat: linkCopyFormat || "markdown" },
    },
    utils: {
      normalizeLinkCopyFormat: function (value) {
        return ["markdown", "text", "url"].includes(value) ? value : "markdown";
      },
    },
    t: function (key, fallback) {
      return fallback;
    },
  };
  const targeting = {
    SCOPE_PART: -1,
    SCOPE_SENTENCE: 1,
    SCOPE_PARAGRAPH: 2,
    SCOPE_CONTAINER: 3,
  };
  return createContentOverlay(context, targeting, {});
}

test("target badge identifies hidden accessible action labels", function () {
  const overlay = createOverlay(0);
  assert.equal(overlay.getTargetBadgeText({
    kind: "action",
    label: "About this result",
    labelSource: "aria-label",
  }), "Action · About this result");
  assert.equal(overlay.getTargetBadgeText({
    kind: "action",
    label: "Visible action",
    labelSource: "text",
  }), "");
});

test("target badge describes expanded scope and bounds long labels", function () {
  const overlay = createOverlay(1);
  assert.equal(overlay.getTargetBadgeText({ kind: "text" }), "Text · Sentence");

  const exactOverlay = createOverlay(0);
  const badge = exactOverlay.getTargetBadgeText({
    kind: "action",
    label: "A".repeat(100),
    labelSource: "title",
  });
  assert.equal(badge.length, "Action · ".length + 64);
  assert.ok(badge.endsWith("…"));
});

test("target badge shows the effective link copy format", function () {
  assert.equal(createOverlay(0, "markdown").getTargetBadgeText({ kind: "link" }), "Link · Markdown");
  assert.equal(createOverlay(0, "text").getTargetBadgeText({ kind: "link" }), "Link · Text");
  assert.equal(createOverlay(0, "url").getTargetBadgeText({ kind: "link" }), "Link · URL");
});

test("copy toast detail describes what landed on the clipboard", function () {
  const overlay = createOverlay(0, "url");
  assert.equal(overlay.getCopyToastDetail({ target: { kind: "table" }, text: "a\tb\nc\td\ne\tf\n" }), "Table · 3 rows");
  assert.equal(overlay.getCopyToastDetail({ target: { kind: "list" }, text: "one" }), "List · 1 item");
  assert.equal(overlay.getCopyToastDetail({ target: { kind: "code" }, text: "a\n\nb\n" }), "Code · 3 lines");
  assert.equal(overlay.getCopyToastDetail({ target: { kind: "text" }, text: "这是一段没有空格的较长中文文本用于测试字数统计是否误导" }), "");
  assert.equal(overlay.getCopyToastDetail({ target: { kind: "link" }, text: "https://x.test" }), "Link · URL");
  assert.equal(overlay.getCopyToastDetail({ target: { kind: "image" }, text: "a.png" }), "Image");
  assert.equal(overlay.getCopyToastDetail({ target: { kind: "text" }, text: "  hello   wide world " }), "3 words");
  assert.equal(overlay.getCopyToastDetail({ target: { kind: "selection" }, text: "single" }), "1 word");
  assert.equal(overlay.getCopyToastDetail({ target: { kind: "text" }, text: "   " }), "");
  assert.equal(overlay.getCopyToastDetail(undefined), "");
});

test("target badge names a single cell or list item", function () {
  const overlay = createOverlay(-1);
  assert.equal(overlay.getTargetBadgeText({ kind: "scope", scopeLevel: -1, node: { nodeName: "TD" } }), "Cell");
  assert.equal(overlay.getTargetBadgeText({ kind: "scope", scopeLevel: -1, node: { nodeName: "LI" } }), "List item");
  // Over a caption there is no cell to narrow to, so the whole table stays the target.
  assert.equal(overlay.getTargetBadgeText({ kind: "table", node: { nodeName: "TABLE" } }), "");
});
