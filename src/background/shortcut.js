const FRAME_TIMEOUT_MS = 1000;

async function triggerShortcutCopy(utils, saveAnalyticsEvent) {
  const settings = utils.mergeSettings(await utils.safeStorageGet("sync", utils.DEFAULT_SETTINGS));
  if (!settings.keyboardShortcutEnabled) {
    return { copied: false, reason: "disabled" };
  }

  const tabs = await utils.safeTabsQuery({ active: true, lastFocusedWindow: true });
  const activeTab = tabs[0];
  if (!activeTab || !activeTab.id || !activeTab.url) {
    return { copied: false, reason: "no-active-tab" };
  }

  const hostname = utils.getHostnameFromUrl(activeTab.url);
  if (!hostname || utils.isExcludedHost(hostname, settings.excludedDomains)) {
    if (hostname && !activeTab.incognito) {
      await saveAnalyticsEvent({
        type: "blockedExcluded",
        hostname: hostname,
        toastKind: "status",
      });
    }
    return { copied: false, reason: "excluded-host" };
  }

  let response = null;
  try {
    let frameId = await findShortcutFrame(utils, activeTab.id);
    if (frameId === null) {
      // Tabs opened before an extension update have no content script yet.
      await utils.safeExecuteScript({
        target: { tabId: activeTab.id, allFrames: true },
        injectImmediately: true,
        files: ["shared.js", "menu.js"],
      });
      frameId = await findShortcutFrame(utils, activeTab.id);
    }

    response = await chrome.tabs.sendMessage(activeTab.id, {
      type: "COPY_TEXT_WITHOUT_SELECTING_SHORTCUT",
    }, { frameId: frameId || 0 });
  } catch (error) {
    return {
      copied: false,
      reason: utils.isExtensionContextInvalidatedError(error) ? "context-invalidated" : "send-failed",
    };
  }

  if (!isShortcutCopySuccess(response)) {
    return {
      copied: false,
      reason: response && response.reason ? response.reason : "copy-not-confirmed",
    };
  }

  return { copied: true, reason: "copied" };
}

// Selection, focus and mouse can be in different frames; only the frame with the best candidate copies.
// Returns null when the top frame has no content script.
async function findShortcutFrame(utils, tabId) {
  // Chrome answers only after every frame has; a frame that hangs must not hold back the rest of the page.
  let timer = 0;
  const timeout = new Promise(function (resolve) { timer = setTimeout(resolve, FRAME_TIMEOUT_MS, null); });
  const results = await Promise.race([timeout, utils.safeExecuteScript({
    target: { tabId: tabId, allFrames: true },
    injectImmediately: true,
    func: function () {
      const state = globalThis.__copyTextWithAltClickContentScriptState;
      return state && state.getShortcutRank ? state.getShortcutRank() : null;
    },
  })]);
  clearTimeout(timer);
  if (!results) {
    return 0;
  }
  const frames = results.filter(function (frame) { return frame.result; });
  if (!frames.some(function (frame) { return frame.frameId === 0; })) {
    return null;
  }
  frames.sort(function (left, right) {
    return right.result.rank - left.result.rank || right.result.pointerTime - left.result.pointerTime;
  });
  // Without any candidate the top frame tells the user so.
  return frames[0].result.rank ? frames[0].frameId : 0;
}

// shortcut: collect mode lives in the top frame only, so copies made inside iframes are not collected.
async function toggleCollectMode(utils) {
  const tabs = await utils.safeTabsQuery({ active: true, lastFocusedWindow: true });
  const activeTab = tabs[0];
  if (!activeTab || !activeTab.id || !activeTab.url) {
    return false;
  }
  const settings = utils.mergeSettings(await utils.safeStorageGet("sync", utils.DEFAULT_SETTINGS));
  const hostname = utils.getHostnameFromUrl(activeTab.url);
  if (!hostname || utils.isExcludedHost(hostname, settings.excludedDomains)) {
    return false;
  }
  const message = { type: "COPY_TEXT_WITHOUT_SELECTING_COLLECT_TOGGLE" };
  try {
    await chrome.tabs.sendMessage(activeTab.id, message, { frameId: 0 });
    return true;
  } catch (error) {
    // Tabs opened before an extension update have no content script yet: inject it once, like the copy shortcut.
    try {
      await utils.safeExecuteScript({ target: { tabId: activeTab.id }, files: ["shared.js", "menu.js"] });
      await chrome.tabs.sendMessage(activeTab.id, message, { frameId: 0 });
      return true;
    } catch (secondError) {
      return false;
    }
  }
}

// Shows the collected count on the toolbar icon for the tab that is collecting; null clears it.
async function updateCollectBadge(sender, count) {
  const tabId = sender && sender.tab && sender.tab.id;
  if (!tabId || (sender.frameId && sender.frameId !== 0)) {
    return false;
  }
  const collecting = typeof count === "number" && Number.isFinite(count) && count >= 0;
  await chrome.action.setBadgeText({ tabId: tabId, text: collecting ? String(Math.min(count, 999)) : "" });
  if (collecting) {
    await chrome.action.setBadgeBackgroundColor({ tabId: tabId, color: "#0f766e" });
  }
  return true;
}

function isShortcutCopySuccess(response) {
  return !!(response && response.ok && response.copied);
}

module.exports = {
  triggerShortcutCopy,
  toggleCollectMode,
  updateCollectBadge,
  isShortcutCopySuccess,
};
