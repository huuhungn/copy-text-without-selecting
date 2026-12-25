const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const core = require("../src/shared/core.js");

const ROOT = path.join(__dirname, "..");
const read = function (name) { return fs.readFileSync(path.join(ROOT, name), "utf8"); };

for (const page of ["popup", "options"]) {
  test(`the English texts in the ${page} code match the English locale file`, function () {
    const messages = JSON.parse(read("_locales/en/messages.json"));
    const texts = Array.from(read(`src/${page}/ui.js`).matchAll(/(?:setText|setLabel|t)\("([a-z_]+)", "((?:[^"\\]|\\.)*)"/g));
    assert.ok(texts.length > 10);
    assert.deepEqual(texts.filter(function (match) { return messages[match[1]] && messages[match[1]].message !== match[2]; }).map(function (match) { return match[1]; }), []);
  });

  test(`every ${page} label exists on the page and has a Vietnamese text`, function () {
    const html = read(`${page}.html`);
    const ids = Array.from(read(`src/${page}/ui.js`).matchAll(/set(?:Text|Label)\("([a-z_]+)"/g), function (match) { return match[1]; });
    assert.ok(ids.length > 10);
    assert.deepEqual(ids.filter(function (id) { return !html.includes(`id="${id}"`); }), []);
    assert.deepEqual(ids.filter(function (id) { return !core.UI_MESSAGES[id]; }), []);
  });
}

test("relative times are translated", function () {
  const english = function (key, fallback) { return core.translate("en", key, fallback); };
  const vietnamese = function (key, fallback) { return core.translate("vi", key, fallback); };
  const minutesAgo = function (count) { return Date.now() - count * 60000; };

  assert.equal(core.formatRelativeTime(english, minutesAgo(2)), "2m ago");
  assert.equal(core.formatRelativeTime(english, minutesAgo(180)), "3h ago");
  assert.equal(core.formatRelativeTime(vietnamese, minutesAgo(2)), "2 phút trước");
  assert.equal(core.formatRelativeTime(vietnamese, minutesAgo(180)), "3 giờ trước");
  assert.equal(core.formatRelativeTime(vietnamese, minutesAgo(2880)), "2 ngày trước");
  assert.equal(core.formatRelativeTime(vietnamese, Date.now()), "Vừa xong");
});

test("a destructive button acts only on a separate second click while its question is shown", function (t) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 10000 });
  const listeners = {};
  const button = {
    textContent: "Clear",
    addEventListener: function (type, listener) { listeners[type] = listener; },
  };
  let runs = 0;
  core.addConfirmedClick(button, function () { return "Sure?"; }, function () { runs += 1; });

  listeners.click();
  assert.equal(button.textContent, "Sure?");
  for (let repeat = 0; repeat < 30; repeat += 1) {
    t.mock.timers.tick(30);
    listeners.click();
  }
  assert.equal(runs, 0, "held Enter key");

  button.textContent = "Clear";
  t.mock.timers.tick(600);
  listeners.click();
  assert.deepEqual([runs, button.textContent], [0, "Sure?"], "asks again after the page rewrote the label");
  t.mock.timers.tick(600);
  listeners.click();
  assert.deepEqual([runs, button.textContent], [1, "Clear"]);

  t.mock.timers.tick(600);
  listeners.click();
  t.mock.timers.tick(4000);
  assert.equal(button.textContent, "Clear");
  listeners.click();
  listeners.blur();
  assert.deepEqual([runs, button.textContent], [1, "Clear"]);
});
