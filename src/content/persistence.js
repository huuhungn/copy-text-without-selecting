const { getPageAddress } = require("./page-address.js");

function createContentPersistence(context) {
  const utils = context.utils;

  function settings() {
    return context.state.settings;
  }

  // With "Allow in Incognito" on, storage is shared with the normal profile.
  function isIncognito() {
    return !!(chrome.extension && chrome.extension.inIncognitoContext);
  }

  async function saveHistory(text, result, source, isSelectionBased, metadata) {
    if (isIncognito()) {
      return;
    }
    const address = getPageAddress();
    const entry = {
      text: text,
      snippet: utils.getTextSnippet(text),
      source: source,
      mode: "copy",
      url: address.url,
      hostname: address.hostname,
      pinned: false,
      replayCount: 0,
      lastReplayedAt: isSelectionBased ? Date.now() : 0,
    };
    if (metadata && metadata.targetKind) {
      entry.targetKind = metadata.targetKind;
    }
    if (metadata && metadata.copyFormat) {
      entry.copyFormat = metadata.copyFormat;
    }
    const failure = await sendToBackground("COPY_TEXT_LOCAL_HISTORY_ADD", {
      entry: entry,
      limit: settings().copyHistoryLimit,
    });
    if (failure && utils.isExtensionContextValid()) {
      console.warn("Saving copy history through the background service worker failed:", failure);
    }
  }

  // Returns "" on success, otherwise the failure reason.
  async function sendToBackground(type, payload) {
    if (!utils.isExtensionContextValid() || !chrome.runtime || typeof chrome.runtime.sendMessage !== "function") {
      return "extension-context-unavailable";
    }

    let lastError = null;
    // A waking or restarting service worker can drop the first message, so retry once.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const response = await chrome.runtime.sendMessage({ type: type, payload: payload });
        if (response && response.ok) {
          return "";
        }
        return (response && response.error && response.error.message) || "no-response";
      } catch (error) {
        if (utils.isExtensionContextInvalidatedError(error)) {
          return "extension-context-invalidated";
        }
        lastError = error;
      }
    }
    return (lastError && lastError.message) || String(lastError);
  }

  async function saveAnalyticsEvent(event) {
    return saveAnalyticsEvents([event]);
  }

  async function saveAnalyticsEvents(events) {
    if (isIncognito()) {
      return;
    }
    const failure = await sendToBackground("COPY_TEXT_LOCAL_HISTORY_ANALYTICS", { events: events });
    if (failure && utils.isExtensionContextValid()) {
      console.warn("Saving copy analytics failed:", failure);
    }
  }

  function getAnalyticsTypeForResult(result, source, isSelectionBased) {
    if (source == "history") {
      return "historyReplayCopy";
    }

    if (isSelectionBased) {
      return "selectionCopy";
    }

    return "copy";
  }

  function getToastAnalyticsKind(result) {
    return "copied";
  }

  return {
    saveHistory,
    saveAnalyticsEvent,
    saveAnalyticsEvents,
    getAnalyticsTypeForResult,
    getToastAnalyticsKind,
  };
}

module.exports = {
  createContentPersistence,
};
