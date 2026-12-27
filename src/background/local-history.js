const LEGACY_OUTBOX_KEY = "copyHistorySyncOutbox";
const LEGACY_OUTBOX_DB_NAME = "copyTextHistorySyncOutbox";
const MAX_HISTORY_BYTES = 4 * 1024 * 1024;
// Storing a larger copy would push most of the history out.
const MAX_ENTRY_BYTES = 1024 * 1024;

function createLocalHistoryController(utils) {
  let storageQueue = Promise.resolve();

  function enqueueStorage(work) {
    const next = storageQueue.then(work, work);
    storageQueue = next.catch(function () {});
    return next;
  }

  function handleRuntimeMessage(message, sender, sendResponse) {
    if (!message || typeof message.type !== "string" || !message.type.startsWith("COPY_TEXT_LOCAL_HISTORY_")) {
      return false;
    }

    const payload = message.payload || {};
    let work = null;
    if (message.type === "COPY_TEXT_LOCAL_HISTORY_ADD") {
      work = handleAdd(payload);
    } else if (message.type === "COPY_TEXT_LOCAL_HISTORY_ANALYTICS") {
      work = addAnalyticsEvents(payload.events).then(function () { return { ok: true }; });
    } else if (!isExtensionPage(sender)) {
      // Web pages only add; reading and changing the history is for the popup and the options page.
      work = null;
    } else if (message.type === "COPY_TEXT_LOCAL_HISTORY_LIST") {
      work = handleList(payload);
    } else if (message.type === "COPY_TEXT_LOCAL_HISTORY_DELETE") {
      work = handleDelete(payload);
    } else if (message.type === "COPY_TEXT_LOCAL_HISTORY_CLEAR") {
      work = handleClear();
    } else if (message.type === "COPY_TEXT_LOCAL_HISTORY_PIN") {
      work = handlePin(payload);
    } else if (message.type === "COPY_TEXT_LOCAL_HISTORY_IMPORT") {
      work = handleImport(payload);
    }

    if (!work) {
      sendResponse({
        ok: false,
        error: {
          code: "UNKNOWN_MESSAGE",
          message: "Unknown local history message.",
          recoverable: false,
        },
      });
      return false;
    }

    work.then(sendResponse, function (error) {
      sendResponse({
        ok: false,
        error: {
          code: "HISTORY_OPERATION_FAILED",
          message: error && error.message ? error.message : String(error),
          recoverable: true,
        },
      });
    });
    return true;
  }

  function handleAdd(payload) {
    const entry = payload.entry || {};
    if (getSerializedBytes(entry) > MAX_ENTRY_BYTES) {
      return Promise.resolve({
        ok: true,
        payload: {
          local: { ok: true, stored: false, reason: "entry-too-large" },
        },
      });
    }

    return enqueueStorage(async function () {
      const current = await readHistory();
      // The size comes from the settings: a page that names its own could empty the history.
      const limit = await readCopyHistoryLimit(null, current.length);
      if (!limit) {
        return {
          ok: true,
          payload: {
            local: { ok: true, stored: false, reason: "local-history-disabled" },
          },
        };
      }
      const history = trimHistoryToStorageBudget(utils.pushHistoryEntry(current, entry, limit));
      const stored = await writeHistory(history);
      return mutationResponse(stored, {
        stored: !!stored,
        count: history.length,
      }, "HISTORY_ADD_FAILED", "Failed to store local history.");
    });
  }

  function handleList(payload) {
    return enqueueStorage(async function () {
      let history = await readHistory();
      const query = String(payload.query || "").trim().toLowerCase();
      if (query) {
        history = history.filter(function (entry) {
          return [entry.text, entry.snippet, entry.source, entry.hostname, entry.url]
            .join(" ")
            .toLowerCase()
            .includes(query);
        });
      }

      const limit = Number(payload.limit || 0);
      if (limit > 0 && history.length > limit) {
        history = history.slice(0, limit);
      }
      return {
        ok: true,
        payload: {
          history,
          mode: "local",
          pending: 0,
        },
      };
    });
  }

  function handleDelete(payload) {
    const requestedIds = Array.isArray(payload.ids)
      ? payload.ids.map(String)
      : [String(payload.id || "")];
    const ids = requestedIds.filter(Boolean);
    if (!ids.length) {
      return Promise.resolve(badPayload("history id is required."));
    }

    return enqueueStorage(async function () {
      const history = utils.deleteHistoryEntries(await readHistory(), ids);
      return mutationResponse(
        await writeHistory(history),
        {},
        "HISTORY_DELETE_FAILED",
        "Failed to delete local history."
      );
    });
  }

  function handleClear() {
    return enqueueStorage(async function () {
      return mutationResponse(
        await writeHistory([]),
        {},
        "HISTORY_CLEAR_FAILED",
        "Failed to clear local history."
      );
    });
  }

  function handlePin(payload) {
    const id = String(payload.id || "");
    if (!id) {
      return Promise.resolve(badPayload("history id is required."));
    }

    return enqueueStorage(async function () {
      const current = await readHistory();
      const limit = await readCopyHistoryLimit(payload.limit, current.length);
      const history = utils.updateHistoryEntry(current, id, function (entry) {
        entry.pinned = !!payload.pinned;
        return entry;
      }, limit);
      return mutationResponse(
        await writeHistory(history),
        {},
        "HISTORY_PIN_FAILED",
        "Failed to update local history."
      );
    });
  }

  function handleImport(payload) {
    if (!Array.isArray(payload.entries)) {
      return Promise.resolve(badPayload("history entries are required."));
    }

    return enqueueStorage(async function () {
      const current = await readHistory();
      const limit = await readCopyHistoryLimit(payload.limit, current.length);
      if (!limit) {
        // History is turned off; never let an import wipe what is already stored.
        return { ok: true, payload: { local: { ok: true, added: 0, count: current.length } } };
      }
      const merged = utils.mergeImportedHistory(current, payload.entries.filter(function (entry) {
        // An entry over the whole budget would push out the rest of the backup and then go itself.
        return getSerializedBytes(entry) <= MAX_HISTORY_BYTES;
      }), limit);
      const importedIds = new Set(merged.addedIds);
      const history = trimHistoryToStorageBudget(merged.history, function (entry) { return importedIds.has(entry.id); });
      // Count only imported entries that survived the limit and storage budget.
      const keptIds = new Set(history.map(function (entry) { return entry.id; }));
      const added = merged.addedIds.filter(function (id) { return keptIds.has(id); }).length;
      return mutationResponse(
        await writeHistory(history),
        { added: added, count: history.length },
        "HISTORY_IMPORT_FAILED",
        "Failed to import local history."
      );
    });
  }

  function addAnalyticsEvents(events) {
    return enqueueStorage(async function () {
      const current = await utils.safeStorageGet("local", { copyAnalytics: utils.DEFAULT_ANALYTICS });
      const copyAnalytics = (Array.isArray(events) ? events : []).reduce(function (analytics, event) {
        return utils.recordAnalyticsEvent(analytics, event || {});
      }, current.copyAnalytics);
      return utils.safeStorageSet("local", { copyAnalytics });
    });
  }

  async function readCopyHistoryLimit(value, currentLength) {
    if (value !== undefined && value !== null && value !== "") {
      return utils.normalizeCopyHistoryLimit(value);
    }
    try {
      const settings = await utils.safeStorageGet("sync", utils.DEFAULT_SETTINGS || {});
      const merged = typeof utils.mergeSettings === "function"
        ? utils.mergeSettings(settings)
        : settings;
      return utils.normalizeCopyHistoryLimit(merged && merged.copyHistoryLimit);
    } catch (error) {
      return utils.normalizeCopyHistoryLimit(Math.max(1, currentLength));
    }
  }

  function trimLocalHistory(limit) {
    return enqueueStorage(async function () {
      const normalizedLimit = utils.normalizeCopyHistoryLimit(limit);
      const current = await utils.safeStorageGet("local", { copyHistory: [] });
      const history = trimHistoryToStorageBudget(
        utils.pushHistoryEntry(normalizeHistory(current.copyHistory), null, normalizedLimit)
      );
      // Every settings change trims, so leave a history that already fits alone.
      return serializeHistory(history) === serializeHistory(current.copyHistory) || writeHistory(history);
    });
  }

  async function readHistory() {
    const current = await utils.safeStorageGet("local", { copyHistory: [] });
    return normalizeHistory(current.copyHistory);
  }

  function normalizeHistory(copyHistory) {
    return Array.isArray(copyHistory) ? copyHistory.map(utils.normalizeHistoryEntry).filter(Boolean) : [];
  }

  function writeHistory(copyHistory) {
    return utils.safeStorageSet("local", {
      copyHistory: Array.isArray(copyHistory) ? copyHistory : [],
    });
  }

  return {
    handleRuntimeMessage,
    addAnalyticsEvents,
    trimHistory: trimLocalHistory,
    cleanupLegacyCompanionState: function () {
      return cleanupLegacyCompanionState(utils);
    },
  };
}

// Chrome hands stored objects back with their keys sorted.
function serializeHistory(history) {
  return JSON.stringify(history, function (key, value) {
    return value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(function (a, b) { return a[0] < b[0] ? -1 : 1; }))
      : value;
  });
}

function isExtensionPage(sender) {
  return !!(sender && sender.url && sender.url.startsWith(chrome.runtime.getURL("")));
}

function getSerializedBytes(value) {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}

// Removes from the end: first the entries isExpendable picks, unpinned before pinned, then the others.
function trimHistoryToStorageBudget(history, isExpendable) {
  const result = Array.isArray(history) ? history.slice() : [];
  // Size each entry once so large imports stay linear; total matches JSON.stringify(result).
  const sizes = result.map(getSerializedBytes);
  const removalOrder = [
    function (entry) { return !entry.pinned; },
    function () { return true; },
  ];
  if (isExpendable) {
    removalOrder.unshift(function (entry) { return !entry.pinned && isExpendable(entry); }, isExpendable);
  }
  let serializedBytes = 2 + sizes.reduce(function (sum, size) { return sum + size; }, 0) + Math.max(0, result.length - 1);
  while (serializedBytes > MAX_HISTORY_BYTES && result.length > 1) {
    let indexToRemove = result.findLastIndex(removalOrder[0]);
    while (indexToRemove === -1) {
      removalOrder.shift();
      indexToRemove = result.findLastIndex(removalOrder[0]);
    }
    serializedBytes -= sizes[indexToRemove] + 1;
    result.splice(indexToRemove, 1);
    sizes.splice(indexToRemove, 1);
  }
  return result;
}

async function cleanupLegacyCompanionState(utils) {
  const storageRemoved = await utils.safeChromeAsync(async function () {
    if (!chrome.storage || !chrome.storage.local || typeof chrome.storage.local.remove !== "function") {
      return false;
    }
    await chrome.storage.local.remove(LEGACY_OUTBOX_KEY);
    return true;
  }, false);

  const factory = (utils && utils.indexedDB)
    || (typeof globalThis !== "undefined" && globalThis.indexedDB);
  if (!factory || typeof factory.deleteDatabase !== "function") {
    return { storageRemoved: !!storageRemoved, databaseRemoved: false };
  }

  const databaseRemoved = await new Promise(function (resolve, reject) {
    const request = factory.deleteDatabase(LEGACY_OUTBOX_DB_NAME);
    request.onsuccess = function () { resolve(true); };
    request.onerror = function () {
      reject(request.error || new Error("Could not remove obsolete companion sync data."));
    };
    request.onblocked = function () {
      reject(new Error("Removing obsolete companion sync data was blocked."));
    };
  });
  return { storageRemoved: !!storageRemoved, databaseRemoved };
}

function mutationResponse(stored, payload, code, message) {
  return {
    ok: !!stored,
    payload: {
      local: Object.assign({ ok: !!stored }, payload || {}),
    },
    error: stored ? undefined : {
      code,
      message,
      recoverable: true,
    },
  };
}

function badPayload(message) {
  return {
    ok: false,
    error: {
      code: "BAD_PAYLOAD",
      message,
      recoverable: false,
    },
  };
}

module.exports = {
  LEGACY_OUTBOX_DB_NAME,
  LEGACY_OUTBOX_KEY,
  cleanupLegacyCompanionState,
  createLocalHistoryController,
  trimHistoryToStorageBudget,
};
