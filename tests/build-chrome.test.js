const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const esbuild = require("esbuild");

// esbuild's exports are read-only getters, so the module is replaced before the script loads it.
let bundleFails = true;
require.cache[require.resolve("esbuild")].exports = {
  build: async function (options) {
    if (bundleFails) {
      throw new Error("bundle failed");
    }
    return esbuild.build(options);
  },
};
const { buildChrome } = require("../scripts/build-chrome.cjs");

test("a failed build keeps the previous output, a good build replaces it", async function (t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "copy-text-build-"));
  t.after(function () {
    fs.rmSync(root, { recursive: true, force: true });
  });
  const outputDir = path.join(root, "chrome");
  fs.mkdirSync(outputDir);
  fs.writeFileSync(path.join(outputDir, "previous.js"), "previous");

  await assert.rejects(buildChrome(outputDir), /bundle failed/);
  assert.deepEqual(fs.readdirSync(root), ["chrome"]);
  assert.deepEqual(fs.readdirSync(outputDir), ["previous.js"]);

  bundleFails = false;
  const renameSync = fs.renameSync;
  const rename = t.mock.method(fs, "renameSync", function (from, to) {
    if (from.endsWith(".tmp")) {
      throw new Error("folder is locked");
    }
    renameSync(from, to);
  });
  await assert.rejects(buildChrome(outputDir), /folder is locked/);
  assert.deepEqual(fs.readdirSync(root), ["chrome"]);
  assert.deepEqual(fs.readdirSync(outputDir), ["previous.js"]);

  rename.mock.restore();
  // A build stopped between the two renames leaves only the .old folder.
  fs.renameSync(outputDir, `${outputDir}.old`);
  bundleFails = true;
  await assert.rejects(buildChrome(outputDir), /bundle failed/);
  assert.deepEqual(fs.readdirSync(outputDir), ["previous.js"]);

  bundleFails = false;
  const { files } = await buildChrome(outputDir);
  assert.ok(files.includes("menu.js"));
  assert.ok(fs.existsSync(path.join(outputDir, "menu.js")));
  assert.equal(fs.existsSync(path.join(outputDir, "previous.js")), false);
  assert.deepEqual(fs.readdirSync(root), ["chrome"]);
});
