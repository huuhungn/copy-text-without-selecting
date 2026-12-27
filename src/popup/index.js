const utils = require("../shared/core.js");
const { createPopupUi } = require("./ui.js");
const { createPopupState } = require("./state.js");
const { createPopupHistoryView } = require("./history-view.js");

(function () {
  let currentHostname = "";
  let settings = utils ? utils.mergeSettings() : null;

  if (!utils) {
    console.error("CopyTextUtils is not available.");
    return;
  }

  const elements = {
    site: document.getElementById("current_site"),
    siteStatus: document.getElementById("current_site_status"),
    toggleSite: document.getElementById("toggle_site"),
    unlockRow: document.getElementById("unlock_copy_row"),
    unlockCopy: document.getElementById("popup_unlock_copy"),
    metaKey: document.getElementById("popup_meta_key"),
    previewEnabled: document.getElementById("popup_preview_enabled"),
    avoidEditable: document.getElementById("popup_avoid_editable"),
    toastDuration: document.getElementById("popup_toast_duration"),
    copyHistoryLimit: document.getElementById("popup_copy_history_limit"),
    historyLimitConfirm: document.getElementById("popup_history_limit_confirm"),
    openOptions: document.getElementById("open_options"),
    clearHistory: document.getElementById("clear_history"),
    viewAllHistory: document.getElementById("view_all_history"),
    historyList: document.getElementById("history_list"),
    status: document.getElementById("popup_status"),
  };

  function isExtensionUsable() {
    return utils.isExtensionContextValid();
  }

  function reportPopupError(message, error) {
    if (utils.isExtensionContextInvalidatedError(error)) {
      return true;
    }

    console.warn(message, error);
    return false;
  }

  const context = {
    utils,
    elements,
    getSettings: function () { return settings; },
    setSettings: function (nextSettings) { settings = nextSettings; },
    get currentHostname() { return currentHostname; },
    set currentHostname(value) { currentHostname = value; },
    isExtensionUsable,
    reportPopupError,
  };

  context.ui = createPopupUi(context);
  context.state = createPopupState(context);
  context.historyView = createPopupHistoryView(context);
  context.historyLimitField = utils.addHistoryLimitField(elements.copyHistoryLimit, elements.historyLimitConfirm, {
    getLimit: function () { return settings.copyHistoryLimit; },
    t: context.ui.t,
    save: function (limit) { return context.state.saveSettings({ copyHistoryLimit: limit }); },
    onError: reportSaveError,
  });

  function saveSettings(changes) {
    context.state.saveSettings(changes).catch(reportSaveError);
  }

  function reportSaveError(error) {
    if (!reportPopupError("Saving popup settings failed.", error)) {
      context.ui.showStatus(context.ui.t("save_status_failed", "Could not save. A very long domain list can exceed Chrome's sync limit."));
    }
  }

  function handleSettingChange() {
    saveSettings();
  }

  document.addEventListener("DOMContentLoaded", initializePopup);

  async function initializePopup() {
    if (!isExtensionUsable()) {
      return;
    }

    try {
      await context.state.restoreSettings();
      context.ui.applyMessages();
      await Promise.all([context.state.detectCurrentSite(), context.historyView.renderHistory()]);
    } catch (error) {
      if (reportPopupError("Initializing popup failed.", error)) {
        return;
      }
    }

    elements.metaKey.addEventListener("change", handleSettingChange);
    elements.previewEnabled.addEventListener("change", handleSettingChange);
    elements.avoidEditable.addEventListener("change", handleSettingChange);
    elements.toastDuration.addEventListener("input", function () {
      // Closing the popup sends no change event, so a number is saved as soon as it needs no correction.
      if (Number(elements.toastDuration.value) === utils.normalizeToastDuration(elements.toastDuration.value)) {
        saveSettings();
      }
    });
    elements.toastDuration.addEventListener("change", handleSettingChange);
    elements.toggleSite.addEventListener("click", function () {
      context.state.toggleCurrentSite().catch(function (error) {
        reportPopupError("Toggling popup site state failed.", error);
        context.ui.showStatus(context.ui.t("save_status_failed", "Could not save. A very long domain list can exceed Chrome's sync limit."));
      });
    });
    elements.unlockCopy.addEventListener("change", function () {
      context.state.toggleUnlockCopy().catch(function (error) {
        reportPopupError("Toggling copy unlock failed.", error);
      });
    });
    utils.addConfirmedClick(elements.clearHistory, function () { return context.ui.t("clear_confirm", "Click again to clear all"); }, function () {
      context.historyView.clearHistory().catch(function (error) {
        reportPopupError("Clearing popup history failed.", error);
      });
    });
    elements.viewAllHistory.addEventListener("click", function () {
      utils.safeChromeAsync(function () {
        return chrome.tabs.create({ url: chrome.runtime.getURL("options.html#history") });
      }, null).catch(function (error) {
        reportPopupError("Opening the history page failed.", error);
      });
    });
    elements.openOptions.addEventListener("click", function () {
      utils.safeOpenOptionsPage().catch(function (error) {
        reportPopupError("Opening the options page failed.", error);
      });
    });
    utils.addListenerSafely(chrome.storage.onChanged, function (changes, areaName) {
      if (!isExtensionUsable()) {
        return;
      }

      if (areaName == "sync") {
        context.state.restoreSettings().then(function () {
          context.ui.applyMessages();
          context.state.refreshSiteState();
          context.historyView.renderHistory();
        }).catch(function (error) {
          reportPopupError("Refreshing popup after settings change failed.", error);
        });
      }

      if (areaName == "local" && changes.copyHistory) {
        context.historyView.renderHistory().catch(function (error) {
          reportPopupError("Refreshing popup history failed.", error);
        });
      }
    });
  }

})();
