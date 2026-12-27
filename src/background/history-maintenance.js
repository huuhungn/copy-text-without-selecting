const HISTORY_CLEANUP_ALARM = "copy-text-history-cleanup";

async function initializeHistoryCleanup(utils, trimHistoryImpl) {
  const settings = utils.mergeSettings(await utils.safeStorageGet("sync", utils.DEFAULT_SETTINGS));
  await trimHistoryImpl(settings.copyHistoryLimit);
}

module.exports = {
  HISTORY_CLEANUP_ALARM,
  initializeHistoryCleanup,
};
