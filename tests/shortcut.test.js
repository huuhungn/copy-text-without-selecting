const test = require("node:test");
const assert = require("node:assert/strict");

const {
  triggerShortcutCopy,
  toggleCollectMode,
  isShortcutCopySuccess,
} = require("../src/background/shortcut.js");

function createFrame(frameId, rank, pointerTime) {
  return { frameId: frameId, result: rank === null ? null : { rank: rank, pointerTime: pointerTime || 0 } };
}

function createShortcutUtils(overrides) {
  const config = Object.assign({
    keyboardShortcutEnabled: true,
    activeTab: { id: 7, url: "https://example.com/article" },
    excluded: false,
    // What each look at the frames of the tab returns.
    frames: [[createFrame(0, 3)]],
  }, overrides || {});

  return {
    DEFAULT_SETTINGS: {},
    mergeSettings: function () {
      return {
        keyboardShortcutEnabled: config.keyboardShortcutEnabled,
        excludedDomains: [],
      };
    },
    safeStorageGet: async function () {
      return {};
    },
    safeTabsQuery: async function () {
      return config.activeTab ? [config.activeTab] : [];
    },
    safeExecuteScript: async function (details) {
      if (details.func) {
        return config.frames.shift() || [];
      }
      config.events.push({ type: "executeScript", details: details });
      return [];
    },
    getHostnameFromUrl: function (url) {
      return new URL(url).hostname;
    },
    isExcludedHost: function () {
      return config.excluded;
    },
    isExtensionContextInvalidatedError: function () {
      return false;
    },
    events: config.events,
  };
}

test("isShortcutCopySuccess requires an explicit copied ack", function () {
  assert.equal(isShortcutCopySuccess({ ok: true, copied: true }), true);
  assert.equal(isShortcutCopySuccess({ ok: true, copied: false }), false);
  assert.equal(isShortcutCopySuccess(undefined), false);
});

test("shortcut copy completes after content confirms copy", async function () {
  const originalChrome = global.chrome;
  const events = [];
  global.chrome = {
    tabs: {
      sendMessage: async function (tabId, message) {
        events.push({ type: "sendMessage", tabId: tabId, message: message });
        return { ok: true, copied: true };
      },
    },
  };

  try {
    const result = await triggerShortcutCopy(createShortcutUtils({ events: events }), async function () {});

    assert.deepEqual(events.map(function (event) { return event.type; }), ["sendMessage"]);
    assert.equal(result.copied, true);
    assert.equal(result.reason, "copied");
  } finally {
    global.chrome = originalChrome;
  }
});

test("shortcut copy reports when content does not copy", async function () {
  const originalChrome = global.chrome;
  const events = [];
  global.chrome = {
    tabs: {
      sendMessage: async function () {
        events.push({ type: "sendMessage" });
        return { ok: false, copied: false, reason: "no-target" };
      },
    },
  };

  try {
    const result = await triggerShortcutCopy(createShortcutUtils({ events: events }), async function () {});

    assert.deepEqual(events.map(function (event) { return event.type; }), ["sendMessage"]);
    assert.equal(result.copied, false);
    assert.equal(result.reason, "no-target");
  } finally {
    global.chrome = originalChrome;
  }
});

test("shortcut copy injects the content script before retrying", async function () {
  const originalChrome = global.chrome;
  const events = [];
  global.chrome = {
    tabs: {
      sendMessage: async function () {
        events.push({ type: "sendMessage" });
        return { ok: true, copied: true };
      },
    },
  };

  try {
    const frames = [[createFrame(0, null)], [createFrame(0, 3)]];
    const result = await triggerShortcutCopy(createShortcutUtils({ events: events, frames: frames }), async function () {});

    assert.deepEqual(events.map(function (event) { return event.type; }), [
      "executeScript",
      "sendMessage",
    ]);
    assert.equal(result.copied, true);
    assert.equal(result.reason, "copied");
  } finally {
    global.chrome = originalChrome;
  }
});

test("the shortcut goes to the one frame with the best candidate", async function () {
  const originalChrome = global.chrome;
  let sentTo = [];
  global.chrome = {
    tabs: {
      sendMessage: async function (tabId, message, options) {
        sentTo.push(options.frameId);
        return { ok: true, copied: true };
      },
    },
  };

  try {
    for (const [frames, expected] of [
      [[createFrame(0, 3), createFrame(4, 2)], 0],
      [[createFrame(0, 3), createFrame(4, 5)], 4],
      [[createFrame(0, 3, 10), createFrame(4, 3, 20)], 4],
      [[createFrame(4, 0, 20), createFrame(0, 0)], 0],
      [[createFrame(4, null), createFrame(0, 1)], 0],
    ]) {
      sentTo = [];
      await triggerShortcutCopy(createShortcutUtils({ frames: [frames] }), async function () {});
      assert.deepEqual(sentTo, [expected]);
    }
  } finally {
    global.chrome = originalChrome;
  }
});

test("a frame that never answers does not block the shortcut", async function () {
  const originalChrome = global.chrome;
  const sentTo = [];
  global.chrome = { tabs: { sendMessage: async function (tabId, message, options) {
    sentTo.push(options.frameId);
    return { ok: true, copied: true };
  } } };
  try {
    const utils = createShortcutUtils({});
    utils.safeExecuteScript = function () { return new Promise(function () {}); };
    assert.equal((await triggerShortcutCopy(utils, async function () {})).copied, true);
    assert.deepEqual(sentTo, [0]);
  } finally {
    global.chrome = originalChrome;
  }
});

test("collect mode toggle goes to the top frame of the active tab only", async function () {
  const originalChrome = global.chrome;
  const sent = [];
  global.chrome = {
    tabs: {
      sendMessage: async function (tabId, message, options) {
        sent.push({ tabId: tabId, message: message, options: options });
      },
    },
  };
  try {
    assert.equal(await toggleCollectMode(createShortcutUtils({ events: [] })), true);
    assert.deepEqual(sent, [{
      tabId: 7,
      message: { type: "COPY_TEXT_WITHOUT_SELECTING_COLLECT_TOGGLE" },
      options: { frameId: 0 },
    }]);
    assert.equal(await toggleCollectMode(createShortcutUtils({ events: [], activeTab: null })), false);
    global.chrome.tabs.sendMessage = async function () { throw new Error("Receiving end does not exist."); };
    assert.equal(await toggleCollectMode(createShortcutUtils({ events: [] })), false);
  } finally {
    global.chrome = originalChrome;
  }
});

test("the shortcut on an excluded site is counted, but not in an Incognito window", async function () {
  for (const [incognito, expected] of [[false, 1], [true, 0]]) {
    let saved = 0;
    const utils = createShortcutUtils({ excluded: true, activeTab: { id: 7, url: "https://example.com/", incognito: incognito } });
    const result = await triggerShortcutCopy(utils, async function () { saved += 1; });
    assert.equal(result.reason, "excluded-host");
    assert.equal(saved, expected);
  }
});
