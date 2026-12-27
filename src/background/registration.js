let initializationQueue = Promise.resolve();

async function ensureSettings(utils) {
  const current = await utils.safeStorageGet("sync", utils.DEFAULT_SETTINGS);
  const merged = utils.mergeSettings(current);
  const changed = Object.keys(merged).some(function (key) {
    return JSON.stringify(current[key]) !== JSON.stringify(merged[key]);
  });
  if (changed) {
    await utils.safeStorageSet("sync", merged);
  }
  return merged;
}

async function syncContentScriptRegistration(utils, settings, contentScriptId) {
  if (!utils.isExtensionContextValid()) {
    return;
  }

  const definition = {
    id: contentScriptId,
    matches: ["http://*/*", "https://*/*"],
    excludeMatches: utils.buildExcludeMatches(settings.excludedDomains),
    js: ["shared.js", "menu.js"],
    runAt: "document_start",
    allFrames: true,
    // Also about:blank, srcdoc and blob: frames that belong to a matching page.
    matchOriginAsFallback: true,
    persistAcrossSessions: true,
  };
  const registered = await utils.safeChromeAsync(function () {
    return chrome.scripting.getRegisteredContentScripts({ ids: [contentScriptId] });
  }, []);
  // Pages that open while Chrome replaces the registration can miss the script, so only replace it for a real change.
  if (registered && registered.length && isSameDefinition(registered[0], definition)) {
    return;
  }

  await utils.safeChromeAsync(function () {
    return registered && registered.length
      ? chrome.scripting.updateContentScripts([definition])
      : chrome.scripting.registerContentScripts([definition]);
  }, false);
}

function isSameDefinition(registered, definition) {
  return Object.keys(definition).every(function (key) {
    const [current, next] = [registered[key], definition[key]].map(function (value) {
      // Chrome returns match patterns in its own order; the order of the files matters.
      return Array.isArray(value) && key !== "js" ? value.slice().sort() : value;
    });
    return JSON.stringify(current || []) === JSON.stringify(next || []);
  });
}

async function injectContentScriptsIntoOpenTabs(utils, settings) {
  const tabs = await utils.safeTabsQuery({});

  await Promise.all(tabs.map(async function (tab) {
    if (!tab.id || !tab.url) {
      return;
    }

    const hostname = utils.getHostnameFromUrl(tab.url);
    if (!hostname || utils.isExcludedHost(hostname, settings.excludedDomains)) {
      return;
    }

    try {
      await utils.safeExecuteScript({
        target: { tabId: tab.id, allFrames: true },
        files: ["shared.js", "menu.js"],
      });
    } catch (error) {
      reportBackgroundError(utils, "Injecting content scripts into an open tab failed.", error);
    }
  }));
}

function initializeExtension(utils, contentScriptId, trimHistory) {
  const next = initializationQueue.then(async function () {
    if (!utils.isExtensionContextValid()) {
      return;
    }

    const settings = await ensureSettings(utils);
    await syncContentScriptRegistration(utils, settings, contentScriptId);
    // Not awaited: a tab that never finishes loading would hold back every later settings change.
    injectContentScriptsIntoOpenTabs(utils, settings).catch(function (error) {
      reportBackgroundError(utils, "Injecting content scripts into open tabs failed.", error);
    });
    await trimHistory(settings.copyHistoryLimit);
  });
  initializationQueue = next.catch(function () {});
  return next;
}

function reportBackgroundError(utils, message, error) {
  if (utils.isExtensionContextInvalidatedError(error)) {
    return;
  }

  console.warn(message, error);
}

module.exports = {
  ensureSettings,
  syncContentScriptRegistration,
  injectContentScriptsIntoOpenTabs,
  initializeExtension,
  reportBackgroundError,
};
