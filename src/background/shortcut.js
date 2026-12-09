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
    if (hostname && utils.isExcludedHost(hostname, settings.excludedDomains)) {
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
    response = await chrome.tabs.sendMessage(activeTab.id, {
      type: "COPY_TEXT_WITHOUT_SELECTING_SHORTCUT",
    });
  } catch (error) {
    if (utils.isExtensionContextInvalidatedError(error)) {
      return { copied: false, reason: "context-invalidated" };
    }

    try {
      await utils.safeExecuteScript({
        target: { tabId: activeTab.id },
        files: ["shared.js", "menu.js"],
      });

      response = await chrome.tabs.sendMessage(activeTab.id, {
        type: "COPY_TEXT_WITHOUT_SELECTING_SHORTCUT",
      });
    } catch (secondError) {
      if (utils.isExtensionContextInvalidatedError(secondError)) {
        return { copied: false, reason: "context-invalidated" };
      }
      return { copied: false, reason: "send-failed" };
    }
  }

  if (!isShortcutCopySuccess(response)) {
    return {
      copied: false,
      reason: response && response.reason ? response.reason : "copy-not-confirmed",
    };
  }

  return { copied: true, reason: "copied" };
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
