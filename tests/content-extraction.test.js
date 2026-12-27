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
      getVisibleTextNodes: function (node) { return node.textContent.trim() ? [node] : []; },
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

test("an editor line is read as it stands, and a wrapped Ace line as one", function () {
  const read = function (className, children) {
    const line = element("DIV", {}, children);
    line.matches = function (selector) { return selector.includes(className); };
    line.children = children;
    return withExtraction(function (extraction) { return extraction.extractCodeText(line); });
  };
  assert.equal(read(".view-line", [text("\u00a0\u00a0a\u00a0\u00a0b\u00a0")]), "  a  b");
  const row = function (indent, code) {
    return Object.assign(element("DIV", {}, [text(indent), text(code)]), { firstChild: text(indent) });
  };
  assert.equal(read(".ace_line_group", [row("  ", "const a = "), row("\u00a0\u00a0", "1;")]), "  const a = 1;");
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

// The markup of katex.renderToString: MathML with the TeX source, then an aria-hidden drawing of the same formula.
function katex(tex, glyphs) {
  const inline = { display: "inline" };
  const annotation = element("ANNOTATION", { display: "none" }, [text(tex || "")]);
  const math = element("MATH", inline, [element("SEMANTICS", inline, [
    element("MROW", inline, [text(glyphs)]),
  ].concat(tex ? [annotation] : []))]);
  // display none stands in for aria-hidden: the fake visibility check above only reads styles.
  const drawing = element("SPAN", { display: "none" }, [text(glyphs)]);
  const node = element("SPAN", inline, [element("SPAN", inline, [math]), drawing]);
  node.classList = { contains: function (name) { return name === "katex"; } };
  node.querySelector = function (selector) {
    return tex && selector === 'annotation[encoding="application/x-tex"]' ? annotation : null;
  };
  node.contains = function contains(other) {
    for (let current = other; current; current = current.parentElement) {
      if (current === node) { return true; }
    }
    return false;
  };
  return node;
}

function katexDisplay(tex, glyphs) {
  const node = element("SPAN", { display: "block" }, [katex(tex, glyphs)]);
  node.classList = { contains: function (name) { return name === "katex-display"; } };
  return node;
}

test("a KaTeX formula is copied once, as its TeX source", function () {
  const paragraph = element("P", {}, [
    text("Energy "), katex("E = mc^2", "E=mc2"), text(" holds."),
    katexDisplay("\\frac{a}{b}", "ab"),
  ]);
  assert.equal(visibleLines(paragraph), "Energy $E = mc^2$ holds.\n$$\\frac{a}{b}$$");
});

test("MathML without a TeX annotation is copied as before", function () {
  assert.equal(visibleLines(element("P", {}, [text("Let "), katex("", "x+1")])), "Let x+1");
});

test("a sentence holds the formulas its text slices reach", function () {
  const before = text("One ");
  const inside = katex("a_1", "a1");
  const after = katex("b_2", "b2");
  const paragraph = element("P", {}, [before, inside, text(". Two "), after]);
  const glyphs = inside.childNodes[0].childNodes[0].childNodes[0].childNodes[0].childNodes[0];
  const slices = [before, glyphs].map(function (node) {
    return { node: node, startOffset: 0, endOffset: node.textContent.length };
  });
  assert.equal(withExtraction(function (extraction) {
    return extraction.collectVisibleLines(paragraph, { slices: slices });
  }), "One $a_1$");
});

test("the HTML copy of a formula carries the same TeX source", function () {
  const paragraph = element("P", {}, [text("Energy "), katex("E = mc^2", "E=mc2")]);
  paragraph.outerHTML = "<p>";
  const inertDocument = {
    importNode: function (node) {
      let children = [];
      return {
        appendChild: function (child) { children.push(child); },
        set textContent(value) { children = [{ outerHTML: value }]; },
        get outerHTML() {
          return isElement(node) ? children.map(function (child) { return child.outerHTML; }).join("") : node.textContent;
        },
      };
    },
  };
  const previous = globalThis.document;
  globalThis.document = { implementation: { createHTMLDocument: function () { return inertDocument; } } };
  try {
    assert.equal(withExtraction(function (extraction) {
      return extraction.getHtmlContent({ kind: "element", node: paragraph });
    }), "Energy $E = mc^2$");
  } finally {
    globalThis.document = previous;
  }
});
