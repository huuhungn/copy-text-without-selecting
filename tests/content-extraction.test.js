const test = require("node:test");
const assert = require("node:assert/strict");
const { createContentExtraction } = require("../src/content/extraction.js");

const NODE = { ELEMENT_NODE: 1, TEXT_NODE: 3 };

function text(value) {
  return { nodeType: NODE.TEXT_NODE, nodeName: "#text", textContent: value };
}

function element(nodeName, style, children) {
  const childNodes = children || [];
  const node = {
    nodeType: NODE.ELEMENT_NODE,
    nodeName: nodeName,
    style: Object.assign({ display: "block", whiteSpace: "normal" }, style),
    childNodes: childNodes,
    getAttribute: function () { return null; },
    querySelectorAll: function () { return []; },
    cloneNode: function () { return node; },
    get textContent() { return childNodes.map(function (child) { return child.textContent; }).join(""); },
  };
  let previous = null;
  childNodes.forEach(function (child) {
    child.parentElement = node;
    child.previousElementSibling = previous;
    previous = isElement(child) ? child : previous;
  });
  let next = null;
  childNodes.slice().reverse().forEach(function (child) {
    child.nextElementSibling = next;
    next = isElement(child) ? child : next;
  });
  return node;
}

function isElement(node) {
  return node.nodeType === NODE.ELEMENT_NODE;
}

function withExtraction(callback) {
  const previous = { window: globalThis.window, Node: globalThis.Node };
  globalThis.Node = NODE;
  globalThis.window = { getComputedStyle: function (node) { return node.style; } };
  try {
    return callback(createContentExtraction({}, {
      isNodeVisible: function () { return true; },
      isElementShown: function (node) { return node.style.display !== "none"; },
      getElementNode: function (node) { return isElement(node) ? node : node.parentElement; },
    }));
  } finally {
    Object.keys(previous).forEach(function (key) {
      if (previous[key] === undefined) {
        delete globalThis[key];
      } else {
        globalThis[key] = previous[key];
      }
    });
  }
}

function extractCodeText(whiteSpace, source) {
  return withExtraction(function (extraction) {
    return extraction.extractCodeText(element("PRE", { whiteSpace: whiteSpace }, [text(source)]));
  });
}

function visibleLines(node) {
  return withExtraction(function (extraction) { return extraction.collectVisibleLines(node); });
}

test("code blocks keep line breaks and indentation", function () {
  const source = "const a = 1;\n  if (a) {\n    run();\n  }";
  assert.equal(extractCodeText("pre", source), source);
  assert.equal(extractCodeText("pre-wrap", source), source);
});

test("code blocks drop surrounding blank lines and invisible characters only", function () {
  assert.equal(extractCodeText("pre", "\n  indented\u200B\u00a0line\n\n"), "  indented line");
  assert.equal(extractCodeText("pre", "x = '\u{1F468}\u200D\u{1F469}'"), "x = '\u{1F468}\u200D\u{1F469}'");
});

test("visible lines break at blocks and line breaks, not at inline markup", function () {
  const inline = { display: "inline" };
  assert.equal(visibleLines(element("DIV", {}, [
    text("\n  See "), element("B", inline, [text("this")]), text(", or H"), element("SUB", inline, [text("2")]), text("O.\n"),
    element("BR", inline),
    text("Next line"),
    element("DIV", { display: "none" }, [text("hidden")]),
    element("P", {}, [text("Paragraph")]),
    element("DIV", {}, [text("After")]),
  ])), "See this, or H2O.\nNext line\n\nParagraph\n\nAfter");
});

test("reading a long paragraph of inline pieces stays fast", function () {
  const pieces = [];
  for (let index = 0; index < 20000; index += 1) {
    pieces.push(element("A", { display: "inline" }, [text("link")]), text(" and "));
  }
  const started = Date.now();
  const lines = visibleLines(element("P", {}, pieces));
  assert.ok(lines.startsWith("link and link and"));
  assert.ok(Date.now() - started < 1500, "took " + (Date.now() - started) + " ms");
});

test("positioned rows stay on their own lines and floated letters stay in their word", function () {
  const row = function (value) { return element("DIV", { position: "absolute" }, [text(value)]); };
  assert.equal(visibleLines(element("DIV", {}, [row("Row 1"), row("Row 2")])), "Row 1\nRow 2");
  assert.equal(visibleLines(element("DIV", {}, [element("SPAN", { float: "left" }, [text("O")]), text("nce")])), "Once");
  assert.equal(visibleLines(element("DIV", {}, [text("Grade"), element("SPAN", { display: "inline-block" }, [text("A")])])), "Grade A");
});

test("preformatted lines keep blank lines without doubling the source line breaks", function () {
  const pre = { whiteSpace: "pre" };
  const line = function (value) { return element("DIV", pre, [text(value)]); };
  assert.equal(visibleLines(element("PRE", pre, [line("a"), text("\n"), line("  b")])), "a\n  b");
  assert.equal(visibleLines(element("PRE", pre, [line("a\n"), line("\n"), line("  b\n")])), "a\n\n  b");
});
