function createPopupState(context) {
  async function restoreSettings() {
    const settings = context.utils.mergeSettings(await context.utils.safeStorageGet("sync", context.utils.DEFAULT_SETTINGS));
    context.setSettings(settings);
    context.elements.metaKey.value = settings.metaKey;
    context.elements.previewEnabled.checked = settings.previewEnabled;
    context.elements.avoidEditable.checked = settings.avoidEditable;
    // This also runs after each save, and must not overwrite a number that is still being typed.
    if (document.activeElement !== context.elements.toastDuration) {
      context.elements.toastDuration.value = String(settings.toastDurationMs);
    }
    if (context.elements.copyHistoryLimit) {
      context.elements.copyHistoryLimit.value = String(settings.copyHistoryLimit);
    }
  }

  async function detectCurrentSite() {
    const tabs = await context.utils.safeTabsQuery({ active: true, lastFocusedWindow: true });
    const activeTab = tabs[0];
    context.currentHostname = activeTab ? context.utils.getHostnameFromUrl(activeTab.url) : "";

    if (!context.currentHostname) {
      context.elements.site.textContent = context.ui.t("popup_site_unknown", "This page is not scriptable");
      context.ui.setSiteStatus("unsupported");
      context.elements.toggleSite.disabled = true;
      context.elements.toggleSite.hidden = true;
      context.elements.unlockRow.hidden = true;
      return;
    }

    context.elements.site.textContent = context.currentHostname;
    context.elements.toggleSite.disabled = false;
    context.elements.toggleSite.hidden = false;
    context.elements.unlockRow.hidden = false;
    await refreshSiteState();
  }

  async function refreshSiteState() {
    if (!context.currentHostname) {
      return;
    }
    const currentSettings = context.utils.mergeSettings(await context.utils.safeStorageGet("sync", context.utils.DEFAULT_SETTINGS));
    const isExcluded = context.utils.isExcludedHost(context.currentHostname, currentSettings.excludedDomains);

    context.ui.setSiteStatus(isExcluded ? "excluded" : "active");
    // Emphasize the recovery action; excluding a site stays a quiet secondary action.
    context.elements.toggleSite.classList.toggle("primary", isExcluded);
    context.elements.toggleSite.classList.toggle("secondary", !isExcluded);
    context.elements.toggleSite.textContent = isExcluded
      ? context.ui.t("popup_toggle_include", "Allow this site")
      : context.ui.t("popup_toggle_exclude", "Exclude this site");
    context.elements.unlockCopy.checked = context.utils.isExcludedHost(context.currentHostname, currentSettings.unlockCopyDomains);
    // The extension does not run on excluded sites, so unlocking there would do nothing.
    context.elements.unlockCopy.disabled = isExcluded;
  }

  async function toggleUnlockCopy() {
    if (!context.currentHostname) {
      return;
    }
    const currentSettings = context.utils.mergeSettings(await context.utils.safeStorageGet("sync", context.utils.DEFAULT_SETTINGS));
    const host = context.currentHostname;
    const listed = context.utils.isExcludedHost(host, currentSettings.unlockCopyDomains);
    if (listed !== context.elements.unlockCopy.checked) {
      // Turning it off also removes a parent domain entry, otherwise the switch could never turn off on a subdomain.
      currentSettings.unlockCopyDomains = listed
        ? context.utils.removeCoveringDomains(currentSettings.unlockCopyDomains, host)
        : context.utils.toggleDomain(currentSettings.unlockCopyDomains, host);
      await context.utils.safeStorageSet("sync", currentSettings);
      context.setSettings(currentSettings);
    }
    await refreshSiteState();
    context.ui.showStatus(context.ui.t("save_status_saved", "Saved"));
  }

  async function saveSettings() {
    if (!context.isExtensionUsable()) {
      return;
    }

    const limitField = context.elements.copyHistoryLimit;
    if (limitField && !limitField.value.trim()) {
      // A blank or invalid field keeps the stored limit; saving it would reset the limit and trim history.
      limitField.value = String(context.getSettings().copyHistoryLimit);
    }

    const durationField = context.elements.toastDuration;
    if (!durationField.value.trim()) {
      durationField.value = String(context.getSettings().toastDurationMs);
    }

    const settings = context.utils.mergeSettings(Object.assign({}, context.getSettings(), {
      metaKey: context.elements.metaKey.value,
      previewEnabled: context.elements.previewEnabled.checked,
      avoidEditable: context.elements.avoidEditable.checked,
      toastDurationMs: durationField.value,
      copyHistoryLimit: context.elements.copyHistoryLimit ? context.elements.copyHistoryLimit.value : context.getSettings().copyHistoryLimit,
    }));

    durationField.value = String(settings.toastDurationMs);
    context.setSettings(settings);
    await context.utils.safeStorageSet("sync", settings);
    context.ui.showStatus(context.ui.t("save_status_saved", "Saved"));
  }

  async function toggleCurrentSite() {
    if (!context.currentHostname) {
      return;
    }

    const currentSettings = context.utils.mergeSettings(await context.utils.safeStorageGet("sync", context.utils.DEFAULT_SETTINGS));
    const host = context.currentHostname;
    // A parent domain entry covers this site too, so allowing the site removes that entry as well.
    currentSettings.excludedDomains = context.utils.isExcludedHost(host, currentSettings.excludedDomains)
      ? context.utils.removeCoveringDomains(currentSettings.excludedDomains, host)
      : context.utils.toggleDomain(currentSettings.excludedDomains, host);

    await context.utils.safeStorageSet("sync", currentSettings);
    await refreshSiteState();
    context.ui.showStatus(context.ui.t("save_status_saved", "Saved"));
  }

  return {
    restoreSettings,
    detectCurrentSite,
    refreshSiteState,
    saveSettings,
    toggleCurrentSite,
    toggleUnlockCopy,
  };
}

module.exports = {
  createPopupState,
};
