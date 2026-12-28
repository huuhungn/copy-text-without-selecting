const test = require("node:test");
const assert = require("node:assert/strict");
const { createContentExtraction } = require("../src/content/extraction.js");

const NODE = { ELEMENT_NODE: 1, TEXT_NODE: 3 };

// The box is where the page draws every character of the text.
function text(value, box) {
  return { nodeType: NODE.TEXT_NODE, nodeName: "#text", textContent: value, box: box };
}

function createRange() {
  let node = null;
  return {
    setStart: function (start) { node = start; },
    setEnd: function () {},
    getBoundingClientRect: function () { return node.box || { width: 0, height: 0 }; },
  };
}

function element(nodeName, style, children) {
  const childNodes = children || [];
  const node = {
    nodeType: NODE.ELEMENT_NODE,
    nodeName: nodeName,
    style: Object.assign({ display: "block", whiteSpace: "normal" }, style),
    childNodes: childNodes,
    getAttribute: function () { return null; },
    querySelector: function () { return null; },
    querySelectorAll: function () { return []; },
    cloneNode: function () { return node; },
    getBoundingClientRect: function () { return { width: 0, height: 0 }; },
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
  const previous = { window: globalThis.window, document: globalThis.document, Node: globalThis.Node };
  globalThis.Node = NODE;
  globalThis.document = Object.assign({ createRange: createRange }, previous.document);
  globalThis.window = { getComputedStyle: function (node) { return node.style; } };
  try {
    return callback(createContentExtraction({}, {
      isNodeVisible: function () { return true; },
      isElementShown: function (node) { return node.style.display !== "none"; },
      isRepeat: function () { return false; },
      isClosed: function () { return false; },
      getTextRun: function (node) { return [node]; },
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

test("an editor line is read as it stands, and a wrapped Ace or Monaco line as one", function () {
  const read = function (className, children, rows) {
    const line = element("DIV", {}, children);
    line.matches = function (selector) { return selector.includes(className); };
    line.children = children;
    return withExtraction(function (extraction) { return extraction.extractCodeText(line, rows); });
  };
  assert.equal(read(".view-line", [text("\u00a0\u00a0a\u00a0\u00a0b\u00a0")]), "  a  b");
  const row = function (indent, code) {
    return Object.assign(element("DIV", {}, [text(indent), text(code)]), { firstChild: text(indent) });
  };
  assert.equal(read(".ace_line_group", [row("  ", "const a = "), row("\u00a0\u00a0", "1;")]), "  const a = 1;");
  assert.equal(read(".view-line", [text("one")], [
    element("DIV", {}, [text("\u00a0\u00a0const\u00a0a\u00a0=\u00a0")]),
    Object.assign(element("DIV", {}, [text("\u00a0\u00a01;")]), { querySelector: function () { return text("\u00a0\u00a0"); } }),
  ]), "  const a = 1;");
});

// A MathML element: its local name, then its attributes and its children, a string standing for a token's text.
function mathml(name, attributes, children) {
  const isToken = typeof children === "string";
  const node = element(name, { display: name === "math" ? "math" : "block math" }, isToken ? [text(children)] : children);
  node.localName = name;
  node.children = isToken ? [] : children;
  node.firstElementChild = node.children[0] || null;
  node.lastElementChild = node.children[node.children.length - 1] || null;
  node.getAttribute = function (key) { return key in attributes ? attributes[key] : null; };
  node.hasAttribute = function (key) { return key in attributes; };
  return node;
}

test("MathML without TeX is written out on one line", function () {
  const mi = function (value) { return mathml("mi", {}, value); };
  const mn = function (value) { return mathml("mn", {}, value); };
  const mo = function (value) { return mathml("mo", {}, value); };
  const space = function (width) { return mathml("mspace", { width: width }, ""); };
  const row = function () { return mathml("mrow", {}, Array.from(arguments)); };
  const of = function (name) { return mathml(name, {}, Array.from(arguments).slice(1)); };
  const over = function (base, accent) { return of("mover", base, mo(accent)); };
  const cell = function (attributes) { return mathml("mtd", attributes, Array.from(arguments).slice(1)); };
  const mtext = function () {
    const childNodes = Array.from(arguments);
    return Object.assign(mathml("mtext", {}, childNodes), { children: childNodes.filter(isElement) });
  };
  const table = function (attributes, rows) {
    return mathml("mtable", attributes, rows.map(function (cells) {
      return mathml("mtr", {}, cells.map(function (cell) { return mathml("mtd", {}, [cell]); }));
    }));
  };
  [
    [of("mfrac", row(mi("a"), mo("+"), mi("b")), mn("12")), "(a+b)/12"],
    [mathml("mfrac", { linethickness: "0" }, [mi("n"), mi("k")]), "n k"],
    [mathml("mfrac", { linethickness: "0pt" }, [mi("n"), row(mi("k"), mo("+"), mn("1"))]), "n (k+1)"],
    [of("mfrac", mn("1"), row(mo("("), mi("x"), mo(")"), mo("("), mi("y"), mo(")"))), "1/((x)(y))"],
    [of("mfrac", row(mo("|"), mi("a"), mo("|"), mo("+"), mo("|"), mi("b"), mo("|")), mn("2")), "(|a|+|b|)/2"],
    [of("mfrac", row(mo("|"), mi("a"), mo("|")), row(mn("12"))), "|a|/12"],
    [of("msup", mi("x"), row(mo("("), mi("a"), mo(")"), mo("+"), mo("("), mi("b"), mo(")"))), "x^((a)+(b))"],
    [of("msup", mathml("mfenced", { open: "", close: "" }, [row(mi("a"), mo("+"), mi("b"))]), mn("2")), "(a+b)^2"],
    [row(of("mrow", of("msup", mi("x"), mi("n"))), mi("y")), "x^n y"],
    [row(mo("\u222B"), of("msup", mi("x"), mn("2")), space("0.167em"), mi("d"), mi("x")), "\u222Bx^2 dx"],
    [row(of("mstyle", of("mfrac", mi("a"), mi("b"))), mo("\u2062"), mi("c")), "a/b c"],
    [row(of("mfrac", mn("1"), row(mi("a"), mi("b"))), mo("("), mi("c"), mo(")")), "1/(ab) (c)"],
    [row(mn("2"), of("mfrac", mn("1"), mn("2"))), "2 1/2"],
    [row(mi("a"), mo("\u00F7"), of("mfrac", mi("b"), mi("c"))), "a\u00F7(b/c)"],
    [row(mo("("), of("mfrac", mi("a"), mi("b")), mo(")"), mo("="), mi("c")), "(a/b)=c"],
    [row(mi("a"), mi("sin"), mo("\u2061"), mo("("), mi("x"), mo(")")), "a sin(x)"],
    [row(mi("a"), of("msup", mi("sin"), mn("2")), mo("\u2061"), mi("x")), "a sin^2 x"],
    [row(mi("a"), mo("mod"), space("0.222em"), mi("b")), "a mod b"],
    [row(mi("a"), space("2em"), mi("b"), space("-0.167em"), mi("c")), "a bc"],
    [row(of("msubsup", mi("x"), mi("i"), mn("2")), mi("y")), "x_i^2 y"],
    [of("mmultiscripts", mi("C"), of("mprescripts"), mn("6"), mn("14")), "{}_6^14 C"],
    [row(mi("x"), of("mmultiscripts", mi("He"), of("none"), row(mn("2"), mo("+")), of("mprescripts"), mn("2"), mn("4")), mi("y")), "x{}_2^4 He^(2+) y"],
    [row(mn("2"), of("mmultiscripts", mi("H"), mn("2"), of("none"), of("mprescripts"), of("none"), mn("1")), mi("O")), "2{}^1 H_2 O"],
    [of("mmultiscripts", mi("R"), mi("a"), mi("b")), "R_a^b"],
    [of("mmultiscripts", mi("R"), mi("a"), of("none"), of("none"), mi("b"), mi("c"), of("mrow")), "R_a{}^b{}_c"],
    [of("mmultiscripts", mi("X"), of("mprescripts"), mi("a"), mi("b"), row(mi("c"), mi("d")), of("none")), "{}_a^b{}_(cd) X"],
    [of("mmultiscripts", mi("f"), of("none"), mo("\u2032")), "f\u2032"],
    [of("mmultiscripts", mi("X"), mi("a"), of("mprescripts"), mi("b")), "{}_b X_a"],
    [of("msup", of("mmultiscripts", mi("C"), of("mprescripts"), of("none"), mn("14")), mn("2")), "({}^14 C)^2"],
    [of("msup", row(mo("("), mi("a"), mo(")")), mn("2")), "(a)^2"],
    [of("msup", row(mi("a"), mo("+"), mi("b")), mn("2")), "(a+b)^2"],
    [of("msup", mi("f"), mo("\u2032")), "f\u2032"],
    [row(of("msub", mi("a"), mn("1")), of("msqrt", mi("x")), of("mroot", mi("y"), mn("3"))), "a_1\u221A(x)\u221A[3](y)"],
    [row(of("mover", mi("x"), mo("\u2192")), of("mover", mi("y"), mo("^")), of("mover", row(mi("A"), mi("B")), mo("\u2015"))), "x\u20D7y\u0302(AB)^\u203E"],
    [of("munder", mi("a"), mo("\u2015")), "a\u0332"],
    [of("munder", mi("a"), mo("~")), "a_~"],
    [row(of("munderover", mo("\u2211"), row(mi("i"), mo("="), mn("1")), mi("n")), mi("i")), "\u2211_(i=1)^n i"],
    [row(of("munder", mo("lim"), row(mi("x"), mo("\u2192"), mn("0"))), mi("x")), "lim_(x\u21920) x"],
    [row(mi("sin"), mo("\u2061"), mi("x"), mo("\u2062"), mi("y")), "sin xy"],
    [mathml("mfenced", { open: "[" }, [mn("1"), mn("2")]), "[1,2)"],
    [table({}, [[mn("1"), mn("2")], [mn("3"), mn("4")]]), "1, 2; 3, 4"],
    [table({ columnalign: "right left" }, [[mi("a"), row(mo("="), mi("b"))], [mi("c"), row(mo("="), mi("d"))]]), "a=b\nc=d"],
    [table({ columnalign: "right left right left" }, [[mi("a"), row(mo("="), mi("b")), mi("c"), row(mo("="), mi("d"))]]), "a=b, c=d"],
    [table({ columnalign: "right left" }, [[mn("1"), mn("2")]]), "1 2"],
    [table({ columnalign: "right center left" }, [[mi("a"), mo("="), mi("b")], [mi("c"), mo("="), mi("d")]]), "a=b\nc=d"],
    // An accent over a group is not an accent over each letter.
    [row(over(row(mi("A"), mo("+"), mi("B")), "\u2015"), mo("="), over(mi("A"), "\u2015"), over(mi("B"), "\u2015")), "(A+B)^\u203E=A\u0305B\u0305"],
    [over(row(mi("f"), mi("g")), "^"), "(fg)^\u02C6"],
    [row(mn("0."), over(mn("12"), "\u203E")), "0.1\u03052\u0305"],
    [row(mn("0."), over(row(mn("1"), mn("2")), "\u2015")), "0.1\u03052\u0305"],
    [row(over(mn("12"), "\u00AF"), over(mn("12"), "^"), over(mn("1.2"), "\u203E")), "(12)^\u00AF(12)^\u02C6(1.2)^\u203E"],
    [of("munder", mn("12"), mo("\u203E")), "(12)_\u203E"],
    [of("msup", over(mn("12"), "\u203E"), mn("2")), "(1\u03052\u0305)^2"],
    [over(row(mo("("), mi("a"), mi("b"), mo(")")), "\u20D7"), "(ab)^\u2192"],
    [of("munder", row(mi("a"), mi("b")), mo("_")), "(ab)_\u203E"],
    [over(over(over(mi("x"), "\u00AF"), "\u00AF"), "^"), "x\u0304\u0304\u0302"],
    [row(over(mi("x"), "\u02C7"), over(mi("x"), "\u0302"), over(mi("x"), "\u02C9")), "x\u030Cx\u0302x\u0304"],
    // A brace or a box keeps its part together.
    [row(mn("2"), over(row(mi("a"), mo("+"), mi("b")), "\u23DE")), "2(a+b)"],
    [row(over(row(mi("a"), mo("+"), mi("b")), "\u23DE"), mi("c")), "(a+b)c"],
    [over(row(mi("a"), mo("+"), mi("b")), "\u23DE"), "a+b"],
    [row(mn("2"), of("menclose", mi("x"), mo("+"), mn("1"))), "2(x+1)"],
    [row(mi("y"), mo("="), of("menclose", mi("x"), mo("+"), mn("1"))), "y=x+1"],
    [row(mn("2"), of("menclose", mn("3"))), "2 3"],
    [row(mn("2"), mathml("mrow", { style: "padding:3pt;border:1px solid;" }, [row(mi("x"), mo("+"), mn("1"))])), "2(x+1)"],
    // A function and a ratio take the whole fraction.
    [row(mi("ln"), mo("\u2061"), of("mfrac", mi("a"), mi("b")), mo("="), mi("c")), "ln(a/b)=c"],
    [row(mi("sin"), mo("\u2061"), space("0.1667em"), of("mfrac", mi("x"), mn("2"))), "sin(x/2)"],
    [row(mi("a"), mo(":"), of("mfrac", mi("b"), mi("c"))), "a:(b/c)"],
    [row(mathml("mtext", {}, "So: "), of("mfrac", mi("b"), mi("c"))), "So: b/c"],
    // Equations split into aligned columns.
    [table({ columnalign: "right left right left" }, [[row(mn("10"), mi("x")), mo("+"), row(mn("3"), mi("y")), row(mo("="), mn("2"))]]), "10x+3y=2"],
    [table({ columnalign: "right left right left" }, [[mi("x"), row(mo("+"), mi("y")), row(mo("+"), mi("z")), row(mo("="), mn("2"))]]), "x+y+z=2"],
    [table({ columnalign: "right left right left" }, [[mi("a"), row(mo("="), mi("b")), of("mrow"), mathml("mtext", {}, "so")]]), "a=b, so"],
    [table({ columnalign: "right left right left" }, [[mi("a"), row(mo("="), mi("b")), of("mrow"), row(mo("="), mi("c"))]]), "a=b=c"],
    [table({ columnalign: "right center right center right" }, [[mi("x"), mo("+"), row(mn("2"), mi("y")), mo("="), mn("5")]]), "x+2y=5"],
    [table({ columnalign: "right center right" }, [[mn("1"), mn("-1"), mn("2")]]), "1, -1, 2"],
    [table({ columnalign: "right center left" }, [[mi("A"), over(mo("\u2192"), "f"), mi("B")]]), "A\u2192^f B"],
    [table({ columnalign: "right right" }, [[mn("1"), mn("2")], [mn("3"), mn("4")]]), "1, 2; 3, 4"],
    [of("mtable", of("mtr", cell({ columnalign: "right" }, mi("a")), cell({ columnalign: "left" }, mo("="), mi("b")))), "a=b"],
    [of("mtable", of("mtr", cell({ class: "tml-right", style: "padding:0;width:50%;" }), cell({ class: "tml-right" }, mi("a")),
      cell({ class: "tml-left" }, mo("="), mi("b")))), "a=b"],
    [of("mtable", of("mtr", cell({ class: "mwe-math-columnalign-r" }, mi("a")), cell({ class: "mwe-math-columnalign-l" }, mo("="), mi("b")))), "a=b"],
    [of("mtable", of("mlabeledtr", cell({}, mathml("mtext", {}, "(1)")), cell({}, mi("a")))), "a (1)"],
    [table({}, [[row(mi("x"), mo(",")), row(mi("x"), mo(">"), mn("0"))], [of("mrow"), mn("1")]]), "x, x>0; , 1"],
    // What follows a lone brace is not part of its last row.
    [row(row(mo("{"), table({}, [[mi("x")], [mi("y")]]), mo("")), mo("+"), mn("1")), "{x; y}+1"],
    [row(mo("{"), table({}, [[mi("x")], [mi("y")]])), "{x; y"],
    [row(mo("{"), table({}, [[mi("x")], [mi("y")]]), mo("}"), mi("z")), "{x; y}z"],
    // A fraction stays apart from what opens after it.
    [row(of("mfrac", mn("1"), mi("n")), mo("\u2225"), mi("x"), mo("\u2225")), "1/n \u2225x\u2225"],
    [row(mo("|"), of("mfrac", mn("1"), mi("n")), mo("|")), "|1/n|"],
    [row(mi("P"), mo("("), of("mfrac", mn("1"), mi("n")), mo("|"), mi("x"), mo(")")), "P(1/n|x)"],
    [row(of("mfrac", mn("1"), mi("n")), mo("\u27E8"), mi("x"), mo("\u27E9")), "1/n \u27E8x\u27E9"],
    [row(of("mfrac", mn("1"), mi("n")), mo("\u2207"), mi("f")), "1/n \u2207f"],
    // Empty scripts, and scripts without a base.
    [of("msubsup", mi("x"), of("mrow"), mn("2")), "x^2"],
    [row(of("msubsup", mi("x"), of("mrow"), of("mrow")), mi("y")), "xy"],
    [row(mn("2"), of("msubsup", of("mrow"), mn("90"), row(of("mphantom", mn("2")), mn("227"))), mi("Th"), of("msup", of("mrow"), mo("+"))), "2{}_90^227 Th^+"],
    [row(mi("H"), of("msub", of("mrow"), mn("2")), mi("O")), "H_2 O"],
    [of("msubsup", mi("f"), mn("1"), mo("\u2032")), "f_1\u2032"],
    // Only the part of an action that is shown.
    [mathml("maction", { actiontype: "tooltip" }, [mi("x"), mathml("mtext", {}, "a tip")]), "x"],
    [mathml("maction", { actiontype: "toggle", selection: "2" }, [mi("a"), mi("b")]), "b"],
    [mtext(text("if "), mathml("b", {}, "x"), text(" is "), mathml("math", {}, [of("msup", mi("y"), mn("2"))])), "if x is y^2"],
    // A token with an operator in it is not one block.
    [of("mfrac", mathml("mtext", {}, "a+b"), mi("c")), "(a+b)/c"],
    [of("mfrac", mi("speed"), mathml("mtext", {}, "km/h")), "speed/(km/h)"],
    [row(mathml("mi", { mathvariant: "double-struck" }, "R"), mo("\u2192"), mi("R"), mathml("mi", { mathvariant: "double-struck" }, "k")), "\u211D\u2192R\u{1D55C}"],
    [of("semantics", row(mi("z")), mathml("annotation", {}, "TeX")), "z"],
    [table({ columnalign: "right left right left" }, [[mi("a"), row(mo("="), mi("b")), row(mo("\u2212"), mi("c")), row(mo("="), mi("d"))]]), "a=b, \u2212c=d"],
    [table({ columnalign: "right left right left" }, [[mi("a"), row(mo("="), of("msup", mi("b"), mo("+"))), mi("c"), row(mo("="), mi("d"))]]), "a=b^+, c=d"],
    [row(mn("2"), of("mfrac", mathml("mtext", {}, "a\u00A0b"), mi("c"))), "2 (a\u00A0b)/c"],
    [row(of("msub", mi("H"), mn("2")), of("msup", of("mrow"), mo("+"))), "H_2^+"],
    [of("msup", mi("x"), row(of("mfrac", mn("1"), mn("2")))), "x^(1/2)"],
    [of("munknown", mi("p"), mi("q")), "pq"],
  ].forEach(function ([formula, expected]) {
    assert.equal(visibleLines(element("P", {}, [mathml("math", {}, [formula])])), expected);
  });
});

test("only a drawing with a TeX source replaces the MathML in front of it", function () {
  const read = function (drawing) {
    const copy = element("SPAN", { display: "inline" }, [mathml("math", {}, [mathml("mi", {}, "a")])]);
    copy.querySelector = function () { return copy.childNodes[0]; };
    const container = element("MJX-CONTAINER", { display: "inline" }, []);
    container.querySelector = function (selector) {
      if (selector.startsWith("mjx-assistive-mml")) return mathml("math", {}, [mathml("mi", {}, "b")]);
      return selector.includes("data-mml-node") ? drawing : null;
    };
    return visibleLines(element("P", {}, [copy, text(" "), container]));
  };
  assert.equal(read(null), "a b");
  assert.equal(read({ getAttribute: function (key) { return key === "data-latex" ? "b" : null; } }), "$b$");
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

test("elements without white space between them are parted only where the page shows a gap", function () {
  const box = function (left, right, top) { return { left: left, right: right, top: top || 0, bottom: (top || 0) + 18, width: right - left, height: 18 }; };
  const piece = function (style, value, place) { return element("SPAN", Object.assign({ display: "inline" }, style), [text(value, place)]); };
  const block = { display: "inline-block" };
  const padded = { paddingInlineStart: "5px", paddingInlineEnd: "5px" };
  [
    ["memory [13], [2]", [text("memory [", box(0, 60)), piece(block, "13", box(60, 76)), text("], [", box(76, 90)), piece(block, "2", box(90, 98)), text("]", box(98, 103))]],
    ["foobar", [piece(block, "foo", box(0, 20)), piece(block, "bar", box(20, 40))]],
    ["New Sale", [piece(block, "New", box(6, 40)), piece(block, "Sale", box(52, 90))]],
    // Right to left, and on the next line.
    ["New Sale", [piece(block, "New", box(52, 90)), piece(block, "Sale", box(6, 40))]],
    ["Label Value", [piece(block, "Label", box(0, 40)), piece(block, "Value", box(0, 40, 22))]],
    ["Hanoi Many", [piece({ marginInlineEnd: "12px" }, "Hanoi"), text("Many")]],
    ["By Ana", [text("By"), piece({ marginInlineStart: "4px" }, "Ana")]],
    ["Home About", [piece({ paddingInlineEnd: "8px" }, "Home"), piece({ paddingInlineStart: "8px" }, "About")]],
    // A code pill, a highlight, a group of digits and a drop cap belong to the text they touch.
    ["(foo), bars", [text("("), piece(padded, "foo"), text("), "), piece(padded, "bar"), text("s")]],
    ["syllable", [text("syl"), piece({ marginInlineStart: "1px", paddingInlineStart: "2px", paddingInlineEnd: "2px" }, "la"), text("ble")]],
    ["299792", [text("299"), piece({ marginInlineStart: "4px" }, "792")]],
    ["Once", [piece({ fontSize: "40px", marginInlineEnd: "9px" }, "O"), text("nce")]],
  ].forEach(function ([expected, children]) {
    assert.equal(visibleLines(element("P", {}, children)), expected);
  });
});

test("placed pieces of one line stay on that line, unlike rows and columns", function () {
  const place = function (value, left, top, width, height, fontSize) {
    const box = { left: left, top: top, right: left + width, bottom: top + height, width: width, height: height };
    return Object.assign(element("SPAN", { position: "absolute", whiteSpace: "pre", fontSize: (fontSize || height) + "px" }, [text(value, box)]), {
      getBoundingClientRect: function () { return box; },
    });
  };
  const lineEnd = element("BR", { position: "absolute" });
  assert.equal(visibleLines(element("DIV", {}, [
    place("Andreas Gal", 0, 20, 84, 16), place("\u2217+", 84, 14, 12, 11), place(", Brendan Eich", 97, 20, 100, 16), place("Mike Shaver", 220, 20, 90, 16),
    lineEnd, place("Mozilla", 0, 38, 60, 16),
  ])), "Andreas Gal\u2217+, Brendan Eich Mike Shaver\nMozilla");
  assert.equal(visibleLines(element("DIV", {}, [place("One\ntwo", 0, 0, 90, 40, 16), place("Three\nfour", 200, 0, 90, 40, 16)])), "One\ntwo\nThree\nfour");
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
