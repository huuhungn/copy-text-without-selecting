function createSettingsForm(context) {
  // The bulk box follows the saved list, but text the user has not applied yet stays as typed.
  function setSettings(settings) {
    const box = document.getElementById("excluded_domains_bulk");
    const previous = context.state.settings.excludedDomains;
    if (box.value === previous.join("\n")) {
      box.value = settings.excludedDomains.join("\n");
    } else {
      // "Apply list" replaces the saved list, so a domain added elsewhere meanwhile must be in the draft too.
      const added = settings.excludedDomains.filter(function (domain) { return !previous.includes(domain); });
      box.value = [box.value].concat(added).join("\n");
    }
    context.state.settings = settings;
  }

  async function restoreOptions() {
    const settings = context.utils.mergeSettings(await context.utils.safeStorageGet("sync", context.utils.DEFAULT_SETTINGS));
    // A refresh must not overwrite a number that is still being typed.
    const durationField = document.getElementById("toast_duration");
    const isTyping = document.activeElement === durationField && durationField.value !== String(context.state.settings.toastDurationMs);
    setSettings(settings);

    document.getElementById("meta_key").value = settings.metaKey;
    document.getElementById("link_copy_format").value = settings.linkCopyFormat;
    document.getElementById("preview_enabled").checked = settings.previewEnabled;
    document.getElementById("avoid_editable").checked = settings.avoidEditable;
    document.getElementById("keyboard_shortcut_enabled").checked = settings.keyboardShortcutEnabled;
    document.getElementById("clean_link_tracking").checked = settings.cleanLinkTracking;
    document.getElementById("ui_language").value = settings.uiLanguage;
    document.getElementById("copy_history_limit").value = String(settings.copyHistoryLimit);
    if (!isTyping) {
      setDurationControls(settings.toastDurationMs);
    }
    document.getElementById("history_sort").value = context.state.historyFilters.sort;
    document.getElementById("history_group").value = context.state.historyFilters.group;
  }

  async function saveOptions() {
    if (!context.isExtensionUsable()) {
      return;
    }

    const stored = await context.utils.safeStorageGet("sync", context.utils.DEFAULT_SETTINGS);
    const limitField = document.getElementById("copy_history_limit");
    if (!limitField.value.trim()) {
      // A blank or invalid field keeps the stored limit; saving it would reset the limit and trim history.
      limitField.value = String(context.utils.mergeSettings(stored).copyHistoryLimit);
    }
    const durationField = document.getElementById("toast_duration");
    if (!durationField.value.trim()) {
      durationField.value = String(context.utils.mergeSettings(stored).toastDurationMs);
    }
    const settings = context.utils.mergeSettings(Object.assign({}, stored, {
      metaKey: document.getElementById("meta_key").value,
      linkCopyFormat: document.getElementById("link_copy_format").value,
      previewEnabled: document.getElementById("preview_enabled").checked,
      avoidEditable: document.getElementById("avoid_editable").checked,
      keyboardShortcutEnabled: document.getElementById("keyboard_shortcut_enabled").checked,
      cleanLinkTracking: document.getElementById("clean_link_tracking").checked,
      toastDurationMs: durationField.value,
      uiLanguage: document.getElementById("ui_language").value,
      copyHistoryLimit: document.getElementById("copy_history_limit").value,
    }));

    setDurationControls(settings.toastDurationMs);
    setSettings(settings);
    await context.utils.safeStorageSet("sync", settings);
    context.ui.showStatus(context.ui.t("save_status_saved", "Saved"));
    await context.domains.renderExcludedDomains();
  }

  function setDurationControls(value) {
    document.getElementById("toast_duration").value = String(value);
    document.getElementById("toast_duration_range").value = String(value);
  }

  // While a number is being typed only the slider follows it; correcting the field itself would change the next digits.
  function syncDurationControls(event) {
    const value = context.utils.normalizeToastDuration(event.target.value);
    const otherId = event.target.id === "toast_duration" ? "toast_duration_range" : "toast_duration";
    document.getElementById(otherId).value = String(value);
  }

  async function handleLanguageChange() {
    await saveOptions();
    context.ui.applyMessages();
    await context.domains.renderExcludedDomains();
    await context.history.renderHistoryAndAnalytics();
  }

  return {
    setSettings,
    restoreOptions,
    saveOptions,
    syncDurationControls,
    handleLanguageChange,
  };
}

module.exports = {
  createSettingsForm,
};
