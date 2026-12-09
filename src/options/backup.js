function createOptionsBackup(context) {
  async function exportBackup() {
    const settings = context.utils.mergeSettings(await context.utils.safeStorageGet("sync", context.utils.DEFAULT_SETTINGS));
    const response = await sendHistoryMessage("COPY_TEXT_LOCAL_HISTORY_LIST", { limit: 0 });
    const history = response.payload && Array.isArray(response.payload.history) ? response.payload.history : [];
    const backup = context.utils.buildBackup(settings, history);
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "copy-text-backup-" + backup.exportedAt.slice(0, 10) + ".json";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);
    context.ui.showStatus(context.ui.t("backup_exported", "Backup exported") + " (" + history.length + ")");
  }

  // Real backups are far smaller; refuse anything that could stall the page or the background worker.
  const MAX_BACKUP_BYTES = 20 * 1024 * 1024;

  async function importBackup(file) {
    if (!file) {
      return;
    }
    if (file.size > MAX_BACKUP_BYTES) {
      context.ui.showStatus(context.ui.t("backup_invalid", "This file is not a valid backup."));
      return;
    }

    let backup;
    try {
      backup = context.utils.parseBackup(await file.text());
    } catch (error) {
      context.ui.showStatus(context.ui.t("backup_invalid", "This file is not a valid backup."));
      return;
    }

    const confirmed = window.confirm(context.ui.t(
      "backup_import_confirm",
      "Importing replaces your current settings (history size never shrinks) and adds history items you do not have yet. Continue?"
    ));
    if (!confirmed) {
      return;
    }

    const current = context.utils.mergeSettings(await context.utils.safeStorageGet("sync", context.utils.DEFAULT_SETTINGS));
    // Never shrink history through an import: a smaller or zero limit in the file would trim this profile's entries.
    const historyLimit = backup.settings
      ? Math.max(current.copyHistoryLimit, backup.settings.copyHistoryLimit)
      : current.copyHistoryLimit;
    // History first: writing settings triggers a background trim that must already see the larger limit.
    const response = await sendHistoryMessage("COPY_TEXT_LOCAL_HISTORY_IMPORT", {
      entries: backup.history,
      limit: historyLimit,
    });
    if (backup.settings) {
      await context.utils.safeStorageSet("sync", Object.assign({}, backup.settings, { copyHistoryLimit: historyLimit }));
    }
    await context.settingsForm.restoreOptions();
    context.ui.applyMessages();
    await context.history.renderHistoryAndAnalytics();
    const local = response.payload && response.payload.local;
    const added = local && Number.isFinite(local.added) ? local.added : 0;
    context.ui.showStatus(context.ui.t("backup_imported", "Backup imported") + " (+" + added + ")");
  }

  async function sendHistoryMessage(type, payload) {
    const response = await context.utils.safeChromeAsync(function () {
      return chrome.runtime.sendMessage({ type, payload: payload || {} });
    }, null);
    if (!response || !response.ok) {
      throw new Error(response && response.error && response.error.message ? response.error.message : "History operation failed.");
    }
    return response;
  }

  return {
    exportBackup,
    importBackup,
  };
}

module.exports = {
  createOptionsBackup,
};
