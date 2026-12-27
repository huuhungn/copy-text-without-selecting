const test = require("node:test");
const assert = require("node:assert/strict");
const core = require("../src/shared/core.js");
const {
  LEGACY_OUTBOX_DB_NAME,
  LEGACY_OUTBOX_KEY,
  cleanupLegacyCompanionState,
  createLocalHistoryController,
  trimHistoryToStorageBudget,
} = require("../src/background/local-history.js");

const EXTENSION_ROOT = "chrome-extension://test/";

globalThis.chrome = { runtime: { getURL: function (path) { return EXTENSION_ROOT + path; } } };

function sendRuntimeMessage(controller, message, senderUrl) {
  return new Promise(function (resolve) {
    controller.handleRuntimeMessage(message, { url: senderUrl || EXTENSION_ROOT + "options.html" }, resolve);
  });
}

function createStorage(initial, options) {
  let state = Object.assign({ copyHistory: [] }, structuredClone(initial || {}));
  const config = options || {};
  return {
    utils: Object.assign({}, core, {
      safeStorageGet: async function (area, defaults) {
        if (config.delay) {
          await new Promise(function (resolve) { setTimeout(resolve, config.delay); });
        }
        if (area === "local") {
          return Object.assign({}, defaults, structuredClone(state));
        }
        if (area === "sync") {
          if (config.syncThrows) {
            throw new Error("sync storage unavailable");
          }
          return Object.assign({}, core.DEFAULT_SETTINGS, config.sync || {});
        }
        throw new Error("Unexpected storage area: " + area);
      },
      safeStorageSet: async function (area, value) {
        assert.equal(area, "local");
        if (config.delay) {
          await new Promise(function (resolve) { setTimeout(resolve, config.delay); });
        }
        if (config.writeFails) {
          return false;
        }
        state = Object.assign({}, state, structuredClone(value));
        return true;
      },
    }),
    read: function () {
      return structuredClone(state);
    },
  };
}

test("local history stays disabled when the configured limit is zero", async function () {
  const storage = createStorage({}, { sync: { copyHistoryLimit: 0 } });
  const controller = createLocalHistoryController(storage.utils);
  const response = await sendRuntimeMessage(controller, {
    type: "COPY_TEXT_LOCAL_HISTORY_ADD",
    payload: {
      entry: { text: "not stored", createdAt: 1 },
    },
  });

  assert.equal(response.ok, true);
  assert.deepEqual(response.payload.local, {
    ok: true,
    stored: false,
    reason: "local-history-disabled",
  });
  assert.deepEqual(storage.read().copyHistory, []);
});

test("local history serializes concurrent writes", async function () {
  const storage = createStorage({}, { delay: 5 });
  const controller = createLocalHistoryController(storage.utils);

  await Promise.all([
    sendRuntimeMessage(controller, {
      type: "COPY_TEXT_LOCAL_HISTORY_ADD",
      payload: { entry: { text: "first", createdAt: 1 } },
    }),
    sendRuntimeMessage(controller, {
      type: "COPY_TEXT_LOCAL_HISTORY_ADD",
      payload: { entry: { text: "second", createdAt: 2 } },
    }),
  ]);

  assert.deepEqual(storage.read().copyHistory.map(function (entry) {
    return entry.text;
  }), ["second", "first"]);
});

test("history list filters and limits local entries", async function () {
  const storage = createStorage({
    copyHistory: [
      { id: "a", text: "Alpha JSON", createdAt: 3, hostname: "example.com" },
      { id: "b", text: "Beta SQL", createdAt: 2, hostname: "example.net" },
      { id: "c", text: "Gamma JSON", createdAt: 1, hostname: "example.org" },
    ],
  });
  const controller = createLocalHistoryController(storage.utils);
  const response = await sendRuntimeMessage(controller, {
    type: "COPY_TEXT_LOCAL_HISTORY_LIST",
    payload: { query: "json", limit: 1 },
  });

  assert.equal(response.ok, true);
  assert.equal(response.payload.mode, "local");
  assert.equal(response.payload.pending, 0);
  assert.deepEqual(response.payload.history.map(function (entry) {
    return entry.text;
  }), ["Alpha JSON"]);
});

test("pin, bulk delete, and clear mutate local history", async function () {
  const storage = createStorage({
    copyHistory: [
      { id: "a", text: "Alpha", createdAt: 2 },
      { id: "b", text: "Beta", createdAt: 1 },
    ],
  }, {
    sync: { copyHistoryLimit: 9999 },
  });
  const controller = createLocalHistoryController(storage.utils);

  assert.equal((await sendRuntimeMessage(controller, {
    type: "COPY_TEXT_LOCAL_HISTORY_PIN",
    payload: { id: "a", pinned: true },
  })).ok, true);
  assert.equal(storage.read().copyHistory.find(function (entry) {
    return entry.id === "a";
  }).pinned, true);

  assert.equal((await sendRuntimeMessage(controller, {
    type: "COPY_TEXT_LOCAL_HISTORY_DELETE",
    payload: { ids: ["a", "b"] },
  })).ok, true);
  assert.deepEqual(storage.read().copyHistory, []);

  await sendRuntimeMessage(controller, {
    type: "COPY_TEXT_LOCAL_HISTORY_ADD",
    payload: { entry: { text: "new", createdAt: 3 } },
  });
  assert.equal((await sendRuntimeMessage(controller, {
    type: "COPY_TEXT_LOCAL_HISTORY_CLEAR",
  })).ok, true);
  assert.deepEqual(storage.read().copyHistory, []);
});

test("pin keeps the current history length when sync settings are unavailable", async function () {
  const entries = Array.from({ length: 60 }, function (_, index) {
    return { id: String(index), text: "item-" + index, createdAt: 100 - index };
  });
  const storage = createStorage({ copyHistory: entries }, { syncThrows: true });
  const controller = createLocalHistoryController(storage.utils);

  const response = await sendRuntimeMessage(controller, {
    type: "COPY_TEXT_LOCAL_HISTORY_PIN",
    payload: { id: "59", pinned: true },
  });

  assert.equal(response.ok, true);
  assert.equal(storage.read().copyHistory.length, 60);
  assert.equal(storage.read().copyHistory.find(function (entry) {
    return entry.id === "59";
  }).pinned, true);
});

test("local history reports storage write failures", async function () {
  const storage = createStorage({}, { writeFails: true });
  const controller = createLocalHistoryController(storage.utils);
  const response = await sendRuntimeMessage(controller, {
    type: "COPY_TEXT_LOCAL_HISTORY_ADD",
    payload: { entry: { text: "lost", createdAt: 1 } },
  });

  assert.equal(response.ok, false);
  assert.equal(response.error.code, "HISTORY_ADD_FAILED");
  assert.equal(response.payload.local.ok, false);
});

test("local history trims multibyte payloads to its storage budget on add", async function () {
  const storage = createStorage();
  const controller = createLocalHistoryController(storage.utils);
  const largeText = "界".repeat(300000);

  for (const name of ["first", "second", "third", "fourth", "fifth"]) {
    await sendRuntimeMessage(controller, {
      type: "COPY_TEXT_LOCAL_HISTORY_ADD",
      payload: { entry: { text: largeText + name } },
    });
  }

  const history = storage.read().copyHistory;
  assert.equal(history.length, 4);
  assert.match(history[0].text, /fifth$/);
  assert.ok(new TextEncoder().encode(JSON.stringify(history)).length <= 4 * 1024 * 1024);
});

test("a very large copy is not stored instead of pushing out the history", async function () {
  const copyHistory = Array.from({ length: 50 }, function (_, index) { return { id: "e" + index, text: "entry " + index, createdAt: 100 - index }; });
  const storage = createStorage({ copyHistory });
  const response = await sendRuntimeMessage(createLocalHistoryController(storage.utils), {
    type: "COPY_TEXT_LOCAL_HISTORY_ADD",
    payload: { entry: { text: "x".repeat(4.5 * 1024 * 1024) } },
  });
  assert.equal(response.ok, true);
  assert.equal(response.payload.local.stored, false);
  assert.equal(storage.read().copyHistory.length, 50);
});

test("an import never removes stored entries, neither for the limit nor for the storage budget", async function () {
  const own = Array.from({ length: 3 }, function (_, index) { return { id: "own" + index, text: "own " + index, createdAt: index + 1 }; });
  const storage = createStorage({ copyHistory: own }, { sync: { copyHistoryLimit: 20 } });
  const controller = createLocalHistoryController(storage.utils);
  const getOwn = function () {
    return storage.read().copyHistory.filter(function (entry) { return entry.id.startsWith("own"); }).length;
  };

  await sendRuntimeMessage(controller, {
    type: "COPY_TEXT_LOCAL_HISTORY_IMPORT",
    payload: { limit: 4, entries: [{ id: "a", text: "a", createdAt: 90 }, { id: "b", text: "b", createdAt: 91 }] },
  });
  assert.equal(getOwn(), 3);
  assert.deepEqual(storage.read().copyHistory.map(function (entry) { return entry.id; }), ["b", "own2", "own1", "own0"]);

  const response = await sendRuntimeMessage(controller, {
    type: "COPY_TEXT_LOCAL_HISTORY_IMPORT",
    payload: { limit: 20, entries: Array.from({ length: 6 }, function (_, index) {
      return { id: "big" + index, text: index + "y".repeat(1000 * 1024), createdAt: 200 + index, pinned: true };
    }) },
  });
  assert.equal(response.payload.local.added, 4);
  assert.equal(getOwn(), 3);
});

test("an import restores an entry that is larger than a new copy may be", async function () {
  const storage = createStorage({ copyHistory: [] }, { sync: { copyHistoryLimit: 20 } });
  const response = await sendRuntimeMessage(createLocalHistoryController(storage.utils), {
    type: "COPY_TEXT_LOCAL_HISTORY_IMPORT",
    payload: { limit: 20, entries: [{ id: "small", text: "s", createdAt: 1 }, { id: "big", text: "b".repeat(1536 * 1024), createdAt: 2 },
      // Larger than the whole history may be: left out alone.
      { id: "huge", text: "h".repeat(4 * 1024 * 1024), createdAt: 3 }] },
  });
  assert.equal(response.payload.local.added, 2);
  assert.deepEqual(storage.read().copyHistory.map(function (entry) { return entry.id; }), ["big", "small"]);
});

test("a web page can only add to the history and the counters", async function () {
  const storage = createStorage({ copyHistory: [{ id: "a", text: "private", createdAt: 1 }] });
  const controller = createLocalHistoryController(storage.utils);
  const page = "https://example.com/";

  for (const type of ["LIST", "CLEAR", "DELETE", "PIN", "IMPORT"]) {
    const response = await sendRuntimeMessage(controller, {
      type: "COPY_TEXT_LOCAL_HISTORY_" + type,
      payload: { id: "a", limit: 10, entries: [] },
    }, page);
    assert.equal(response.ok, false, type);
  }
  await sendRuntimeMessage(controller, {
    type: "COPY_TEXT_LOCAL_HISTORY_ADD",
    payload: { limit: 1, entry: { text: "new" } },
  }, page);
  assert.deepEqual(storage.read().copyHistory.map(function (entry) { return entry.text; }), ["new", "private"]);
});

test("counters from several tabs at once are all kept", async function () {
  const storage = createStorage({}, { delay: 1 });
  const controller = createLocalHistoryController(storage.utils);
  await Promise.all(Array.from({ length: 10 }, function () {
    return sendRuntimeMessage(controller, {
      type: "COPY_TEXT_LOCAL_HISTORY_ANALYTICS",
      payload: { events: [{ type: "copy", hostname: "example.com" }] },
    }, "https://example.com/");
  }));
  assert.equal(storage.read().copyAnalytics.totals.copied, 10);
});

test("upgrade cleanup removes obsolete companion outbox storage", async function () {
  const originalChrome = global.chrome;
  const removedKeys = [];
  let deletedDatabase = "";
  global.chrome = {
    runtime: { id: "test-extension" },
    storage: {
      local: {
        remove: async function (key) {
          removedKeys.push(key);
        },
      },
    },
  };

  const indexedDB = {
    deleteDatabase: function (name) {
      deletedDatabase = name;
      const request = {};
      setTimeout(function () {
        request.onsuccess();
      }, 0);
      return request;
    },
  };
  const utils = Object.assign({}, core, { indexedDB });

  try {
    const result = await cleanupLegacyCompanionState(utils);
    assert.deepEqual(result, { storageRemoved: true, databaseRemoved: true });
    assert.deepEqual(removedKeys, [LEGACY_OUTBOX_KEY]);
    assert.equal(deletedDatabase, LEGACY_OUTBOX_DB_NAME);
  } finally {
    global.chrome = originalChrome;
  }
});

test("history import merges new entries and never wipes history when the limit is zero", async function () {
  const storage = createStorage({ copyHistory: [{ id: "a", text: "kept", createdAt: 10 }] });
  const controller = createLocalHistoryController(storage.utils);

  const disabled = await sendRuntimeMessage(controller, {
    type: "COPY_TEXT_LOCAL_HISTORY_IMPORT",
    payload: { limit: 0, entries: [{ id: "b", text: "imported", createdAt: 20 }] },
  });
  assert.equal(disabled.ok, true);
  assert.equal(disabled.payload.local.added, 0);
  assert.deepEqual(storage.read().copyHistory.map(function (entry) { return entry.text; }), ["kept"]);

  const imported = await sendRuntimeMessage(controller, {
    type: "COPY_TEXT_LOCAL_HISTORY_IMPORT",
    payload: { limit: 10, entries: [{ id: "b", text: "imported", createdAt: 20 }, { id: "c", text: "kept", createdAt: 30 }] },
  });
  assert.equal(imported.ok, true);
  assert.equal(imported.payload.local.added, 1);
  assert.deepEqual(storage.read().copyHistory.map(function (entry) { return entry.text; }), ["imported", "kept"]);

  const crowded = createStorage({
    copyHistory: [
      { id: "n1", text: "newest", createdAt: 300 },
      { id: "n2", text: "newer", createdAt: 200 },
    ],
  });
  const crowdedController = createLocalHistoryController(crowded.utils);
  const trimmed = await sendRuntimeMessage(crowdedController, {
    type: "COPY_TEXT_LOCAL_HISTORY_IMPORT",
    payload: { limit: 2, entries: [{ id: "old", text: "too old to keep", createdAt: 1 }] },
  });
  assert.equal(trimmed.payload.local.added, 0);
  assert.deepEqual(crowded.read().copyHistory.map(function (entry) { return entry.text; }), ["newest", "newer"]);

  const invalid = await sendRuntimeMessage(controller, {
    type: "COPY_TEXT_LOCAL_HISTORY_IMPORT",
    payload: { limit: 10 },
  });
  assert.equal(invalid.ok, false);
});

test("storage budget trim stays fast and within budget for large histories", function () {
  const history = [];
  for (let index = 0; index < 9999; index += 1) {
    history.push({ id: "e" + index, text: "x".repeat(700) + index, createdAt: index, pinned: index === 9998 });
  }
  const started = Date.now();
  const trimmed = trimHistoryToStorageBudget(history);
  assert.ok(Date.now() - started < 3000, "trim took too long");
  assert.ok(new TextEncoder().encode(JSON.stringify(trimmed)).length <= 4 * 1024 * 1024);
  assert.ok(trimmed.some(function (entry) { return entry.pinned; }));
  assert.equal(trimmed[0].id, "e0");
});

test("trimming to a zero limit keeps pinned entries", async function () {
  const storage = createStorage({
    copyHistory: [
      { id: "p", text: "pinned", createdAt: 1, pinned: true },
      { id: "u", text: "unpinned", createdAt: 2 },
    ],
  });
  const controller = createLocalHistoryController(storage.utils);
  await controller.trimHistory(0);
  assert.deepEqual(storage.read().copyHistory.map(function (entry) { return entry.id; }), ["p"]);
});

test("trimming with a blank limit keeps the history instead of clearing it", async function () {
  const storage = createStorage({
    copyHistory: [{ id: "u", text: "unpinned", createdAt: 2 }],
  });
  const controller = createLocalHistoryController(storage.utils);
  await controller.trimHistory("");
  assert.equal(storage.read().copyHistory.length, 1);
});

test("trimming writes only when it changes the stored history", async function () {
  const entries = [1, 2, 3].map(function (id) {
    return { id: "h" + id, text: "Entry " + id, url: "https://a.example/x?token=" + id, createdAt: id };
  });
  const storage = createStorage({ copyHistory: entries });
  const write = storage.utils.safeStorageSet;
  let writes = 0;
  storage.utils.safeStorageSet = function (area, value) {
    writes += 1;
    // Like Chrome, which hands stored objects back with their keys sorted.
    return write(area, { copyHistory: value.copyHistory.map(function (entry) { return Object.fromEntries(Object.entries(entry).sort()); }) });
  };
  const controller = createLocalHistoryController(storage.utils);

  // The first pass still brings entries of an older version up to date.
  assert.equal(await controller.trimHistory(20), true);
  assert.equal(writes, 1);
  assert.equal(storage.read().copyHistory[0].url, "https://a.example/x");
  assert.equal(await controller.trimHistory(20), true);
  assert.equal(writes, 1);

  await controller.trimHistory(2);
  assert.equal(writes, 2);
  assert.equal(storage.read().copyHistory.length, 2);
});
