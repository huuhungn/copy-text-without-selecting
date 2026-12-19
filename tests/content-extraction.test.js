const test = require("node:test");
const assert = require("node:assert/strict");
const { createContentExtraction } = require("../src/content/extraction.js");

function createContainer(whiteSpace, textContent) {
  return {
    whiteSpace: whiteSpace,
    cloneNode: function () {
      return { textContent: textContent, querySelectorAll: function () { return []; } };
    },
  };
}

function extractCodeText(container) {
  const previousWindow = globalThis.window;
  globalThis.window = { getComputedStyle: function (element) { return { whiteSpace: element.whiteSpace }; } };
  try {
    return createContentExtraction({}, {}).extractCodeText(container);
  } finally {
    if (previousWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = previousWindow;
    }
  }
}

test("code blocks keep line breaks and indentation", function () {
  const source = "const a = 1;\n  if (a) {\n    run();\n  }";
  assert.equal(extractCodeText(createContainer("pre", source)), source);
  assert.equal(extractCodeText(createContainer("pre-wrap", source)), source);
});

test("code blocks drop surrounding blank lines and invisible characters only", function () {
  const container = createContainer("pre", "\n  indented\u200B\u00a0line\n\n");
  assert.equal(extractCodeText(container), "  indented line");
});
