const utils = require("../shared/core.js");
const {
  HISTORY_CLEANUP_ALARM,
  initializeHistoryCleanup,
} = require("./history-maintenance.js");
const {
  initializeExtension,
  reportBackgroundError,
} = require("./registration.js");
const { createLocalHistoryController } = require("./local-history.js");
const { triggerShortcutCopy, toggleCollectMode, updateCollectBadge } = require("./shortcut.js");

const CONTENT_SCRIPT_ID = "copy-text-with-alt-click-content";

if (!utils) {
  console.error("CopyTextUtils is not available.");
} else {
  const localHistory = createLocalHistoryController(utils);
  localHistory.cleanupLegacyCompanionState().catch(function (error) {
    reportBackgroundError(utils, "Removing obsolete companion sync data failed.", error);
  });

  // The content script runs next to web pages and does not need to read what was copied elsewhere.
  utils.safeChromeAsync(function () {
    return chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
  }).catch(function (error) {
    reportBackgroundError(utils, "Restricting the local storage to extension pages failed.", error);
  });

  utils.addListenerSafely(chrome.runtime.onInstalled, function (details) {
    if (details.reason === "install") {
      // Shows how to use the extension once; updates and Reload do not open it.
      utils.safeOpenOptionsPage().catch(function (error) {
        reportBackgroundError(utils, "Opening the options page on install failed.", error);
      });
    }
    initializeExtension(utils, CONTENT_SCRIPT_ID, function (limit) {
      return localHistory.trimHistory(limit);
    }).catch(function (error) {
      reportBackgroundError(utils, "Initializing extension on install failed.", error);
    });
  });

  utils.addListenerSafely(chrome.runtime.onStartup, function () {
    initializeExtension(utils, CONTENT_SCRIPT_ID, function (limit) {
      return localHistory.trimHistory(limit);
    }).catch(function (error) {
      reportBackgroundError(utils, "Initializing extension on startup failed.", error);
    });
  });

  utils.addListenerSafely(chrome.storage.onChanged, function (changes, areaName) {
    if (!utils.isExtensionContextValid() || areaName != "sync") {
      return;
    }

    initializeExtension(utils, CONTENT_SCRIPT_ID, function (limit) {
      return localHistory.trimHistory(limit);
    }).catch(function (error) {
      reportBackgroundError(utils, "Re-initializing extension after settings change failed.", error);
    });
  });

  utils.addListenerSafely(chrome.commands.onCommand, function (command) {
    if (command == "toggle-collect-mode") {
      toggleCollectMode(utils).catch(function (error) {
        reportBackgroundError(utils, "Toggling collect mode failed.", error);
      });
      return;
    }
    if (command != "copy-focused-target") {
      return;
    }

    triggerShortcutCopy(utils, function (event) {
      return localHistory.addAnalyticsEvents([event]);
    }).catch(function (error) {
      reportBackgroundError(utils, "Handling shortcut command failed.", error);
    });
  });

  utils.addListenerSafely(chrome.runtime.onMessage, function (message, sender, sendResponse) {
    if (message && message.type == "COPY_TEXT_WITHOUT_SELECTING_COLLECT_BADGE") {
      // A closing tab rejects the call; Chrome drops that tab's badge by itself.
      updateCollectBadge(sender, message.count).catch(function () {});
      return false;
    }
    return localHistory.handleRuntimeMessage(message, sender, sendResponse);
  });

  try {
    chrome.alarms.create(HISTORY_CLEANUP_ALARM, { periodInMinutes: 360 });
    utils.addListenerSafely(chrome.alarms.onAlarm, function (alarm) {
      if (!alarm || alarm.name != HISTORY_CLEANUP_ALARM) {
        return;
      }

      initializeHistoryCleanup(utils, function (limit) {
        return localHistory.trimHistory(limit);
      }).catch(function (error) {
        reportBackgroundError(utils, "Running history cleanup failed.", error);
      });
    });
  } catch (error) {
    reportBackgroundError(utils, "Scheduling history cleanup failed.", error);
  }
}
