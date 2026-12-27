function normalizeSourceClass(source) {
  if (source == "click") return "extension";
  if (source == "shortcut") return "shortcut";
  if (source == "history") return "history";
  if (source == "native") return "native";
  return "unknown";
}

function formatAbsoluteTime(value) {
  const timestamp = Number(value || 0);
  if (!Number.isFinite(timestamp) || !timestamp) {
    return "";
  }

  try {
    return new Intl.DateTimeFormat(undefined, {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(timestamp));
  } catch (error) {
    return new Date(timestamp).toLocaleString();
  }
}

function createHistoryChip(label, extraClass) {
  const chip = document.createElement("span");
  chip.className = "history-chip" + (extraClass ? " " + extraClass : "");
  chip.textContent = label;
  return chip;
}

function createPopupUi(context) {
  function t(key, fallback) {
    // chrome.i18n follows the browser, so it would undo a manual switch to English.
    const text = context.getSettings().uiLanguage === "en" ? fallback : chrome.i18n.getMessage(key) || fallback;
    return context.utils.translate(context.getSettings(), key, text, chrome.i18n.getUILanguage());
  }

  function setText(id, fallback) {
    const element = document.getElementById(id);
    if (element) {
      element.textContent = t(id, fallback);
    }
  }

  function setSiteStatus(status) {
    context.elements.siteStatus.className = "badge " + status;

    switch (status) {
      case "active":
        context.elements.siteStatus.textContent = t("popup_site_active", "Active");
        break;
      case "excluded":
        context.elements.siteStatus.textContent = t("popup_site_excluded", "Excluded");
        break;
      default:
        context.elements.siteStatus.textContent = t("popup_site_unsupported", "Unsupported");
        break;
    }
  }

  function setLabel(id, fallback) {
    const element = document.getElementById(id);
    if (element) {
      const label = t(id, fallback);
      element.setAttribute("aria-label", label);
      element.title = label;
    }
  }

  function applyMessages() {
    document.documentElement.lang = context.utils.getLanguage(context.getSettings(), chrome.i18n.getUILanguage()) === "vi" ? "vi" : "en";
    setText("popup_title", "Copy text with Alt-Click");
    document.getElementById("version_link").textContent = t("version_link", "Version {version} · See the latest version").replace("{version}", chrome.runtime.getManifest().version);
    setText("popup_site_label", "Current site");
    setText("popup_modifier_label", "Copy modifier");
    setText("popup_preview_label", "Hover preview");
    setText("popup_preview_hint", "Hold the copy modifier to preview; scroll to change scope.");
    setText("popup_safe_label", "Skip editable apps");
    setText("popup_safe_hint", "Avoid copying inside contenteditable editors and rich text surfaces.");
    setText("popup_duration_label", "Feedback duration");
    setText("copy_history_limit_label", "Saved history items");
    setText("popup_more_label", "More settings");
    setText("popup_unlock_label", "Unlock copy on this site");
    setText("popup_unlock_hint", "Allow selecting, right-click and Ctrl+C where the site blocks them.");
    setText("popup_history_title", "Recent copies");
    setText("clear_history", "Clear history");
    setLabel("open_options", "Open full settings");
  }

  function showStatus(message) {
    const status = context.elements.status;
    clearTimeout(showStatus.timerId);
    // Clear first so a repeated message is announced again by screen readers.
    status.textContent = "";
    requestAnimationFrame(function () {
      status.textContent = message;
      status.classList.add("visible");
    });
    showStatus.timerId = setTimeout(function () {
      status.classList.remove("visible");
      status.textContent = "";
    }, 1600);
  }

  return {
    t,
    setText,
    setSiteStatus,
    applyMessages,
    showStatus,
    createHistoryChip,
    formatAbsoluteTime,
    normalizeSourceClass,
  };
}

module.exports = {
  createPopupUi,
};
