const test = require("node:test");
const assert = require("node:assert/strict");
const { createContentTargeting } = require("../src/content/targeting.js");

function createTargeting() {
  return createContentTargeting({
    utils: {},
    state: { settings: {}, hoverState: {} },
  }, {
    getExtraction: function () { return {}; },
  });
}

test("sentence segmentation preserves abbreviations, decimals, and URLs", function () {
  const text = "Dr. Smith wrote this sentence. Version 2.5 is stable. Visit example.com/docs.";
  const segments = createTargeting().getSentenceSegments(text).map(function (segment) {
    return text.slice(segment.start, segment.end).trim();
  });

  assert.deepEqual(segments, [
    "Dr. Smith wrote this sentence.",
    "Version 2.5 is stable.",
    "Visit example.com/docs.",
  ]);
});

test("fallback sentence segmentation handles closing punctuation", function () {
  const text = '"First sentence." Next sentence. [Third sentence!] Last sentence?';
  const segments = createTargeting().getSentenceSegments(text, true).map(function (segment) {
    return text.slice(segment.start, segment.end).trim();
  });

  assert.deepEqual(segments, [
    '"First sentence."',
    "Next sentence.",
    "[Third sentence!]",
    "Last sentence?",
  ]);
});

test("cross-root containment compares explicit text slice offsets before synthetic ranges", function () {
  const targeting = createTargeting();
  const lightNode = { textContent: "First sentence. Target" };
  const shadowNode = { textContent: " continues." };
  const partialSentence = {
    textSlices: [
      { node: lightNode, startOffset: 16, endOffset: 22 },
      { node: shadowNode, startOffset: 0, endOffset: 11 },
    ],
  };
  const exactTarget = {
    textSlices: [{ node: lightNode, startOffset: 0, endOffset: 22 }],
  };
  const fullParagraph = {
    textSlices: [
      { node: lightNode, startOffset: 0, endOffset: 22 },
      { node: shadowNode, startOffset: 0, endOffset: 11 },
    ],
  };

  assert.equal(targeting.doesTargetContain(partialSentence, exactTarget), false);
  assert.equal(targeting.doesTargetContain(fullParagraph, exactTarget), true);
  assert.equal(targeting.doesTargetContain(fullParagraph, partialSentence), true);
});

test("the rows of a wrapped Monaco line are found by the numbers beside them", function () {
  // Each row is its top, its number and whether folded code follows it; the DOM holds them in another order.
  const getRows = function (rows, top) {
    const numbers = rows.filter(function (row) { return row[1]; }).map(function (row) {
      return {
        textContent: row[1].replace("*", ""),
        parentElement: { offsetTop: row[0] },
        querySelector: function () { return row[1].endsWith("*") ? {} : null; },
      };
    });
    const parent = {};
    parent.children = rows.slice().reverse().map(function (row) {
      return { offsetTop: row[0], parentElement: parent, querySelector: function () { return row[2] ? {} : null; } };
    });
    const line = parent.children.find(function (row) { return row.offsetTop === top; });
    return createTargeting().getWrappedRows({ querySelectorAll: function () { return numbers; } }, line)
      .map(function (row) { return row.offsetTop; });
  };
  assert.deepEqual(getRows([[0, "1"], [20, "2"], [40], [60], [80, "3"]], 40), [20, 40, 60]);
  assert.deepEqual(getRows([[0, "1"], [20, "2"], [40], [60], [80, "3"]], 0), [0]);
  assert.deepEqual(getRows([[0], [20], [40, "8"], [60, "9"], [80]], 20), [0, 20]);
  assert.deepEqual(getRows([[0], [20], [40, "8"], [60, "9"], [80]], 80), [60, 80]);
  // Folded code, and numbers that count from the line of the cursor (marked with *).
  assert.deepEqual(getRows([[0, "1", true], [20, "7"], [40]], 40), [20, 40]);
  assert.deepEqual(getRows([[0, "2"], [20], [40, "1"], [60, "57*"], [80], [100, "1"]], 80), [60, 80]);
  // No numbers, or numbers on some lines only, do not tell a row from a line.
  assert.deepEqual(getRows([[0], [20]], 20), [20]);
  assert.deepEqual(getRows([[0, "1"], [20], [40, "10"], [60]], 20), [20]);
  assert.deepEqual(getRows([[0], [20, "10"], [40]], 40), [40]);
  assert.deepEqual(getRows([[0, "1"], [20], [40]], 20), [20]);
});

test("getElementNode maps a text node under a shadow root to its host", function () {
  const hadNode = "Node" in globalThis;
  const previousNode = globalThis.Node;
  globalThis.Node = { ELEMENT_NODE: 1, TEXT_NODE: 3 };
  try {
    const targeting = createTargeting();
    const host = { nodeType: 1 };
    const shadowRoot = { nodeType: 11, host: host };
    const lightParent = { nodeType: 1 };

    assert.equal(targeting.getElementNode({ nodeType: 3, parentElement: null, parentNode: shadowRoot }), host);
    assert.equal(targeting.getElementNode({ nodeType: 3, parentElement: lightParent, parentNode: lightParent }), lightParent);
    assert.equal(targeting.getElementNode({ nodeType: 3, parentElement: null, parentNode: null }), null);
  } finally {
    if (hadNode) {
      globalThis.Node = previousNode;
    } else {
      delete globalThis.Node;
    }
  }
});
