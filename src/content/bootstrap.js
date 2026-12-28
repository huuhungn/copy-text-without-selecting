(function () {
  const { createContentHelpers } = require("./helpers.js");
  const { createContentEvents } = require("./events.js");
  const { createCopyUnlock } = require("./unlock.js");
  const { getPageAddress } = require("./page-address.js");

  const previousState = globalThis.__copyTextWithAltClickContentScriptState;
  if (previousState && typeof previousState.dispose === "function") {
    previousState.dispose();
  }

  const utils = globalThis.CopyTextUtils;
  if (!utils) {
    console.error("CopyTextUtils is not available.");
    return;
  }

  const state = {
    settings: utils.mergeSettings(),
    overlayState: null,
    hoverState: {
      hoveredElement: null,
      previewModifierActive: false,
      previewAnimationFrame: 0,
      pointerClientX: null,
      pointerClientY: null,
      pointerTime: 0,
      scopeLevel: 0,
      scopeAnchorClientX: null,
      scopeAnchorClientY: null,
      scopeBaseTarget: null,
      lastRenderedTarget: null,
    },
    suppressNativeCopyTracking: false,
    // A re-injected script (after a settings change) keeps collecting where the old one stopped.
    collect: previousState && typeof previousState.getCollect === "function" ? previousState.getCollect() : null,
    extensionContextInvalidated: !utils.isExtensionContextValid(),
    disposed: false,
    scriptState: null,
  };

  function isExtensionUsable() {
    return !state.disposed && !state.extensionContextInvalidated && utils.isExtensionContextValid();
  }

  function isCurrentHostExcluded() {
    return utils.isExcludedHost(getPageAddress().hostname, state.settings.excludedDomains);
  }

  function t(key, fallback) {
    return utils.translate(state.settings, key, fallback, chrome.i18n && chrome.i18n.getUILanguage ? chrome.i18n.getUILanguage() : "");
  }

  const context = {
    utils,
    state,
    isExtensionUsable,
    isCurrentHostExcluded,
    t,
    handleExtensionContextError,
  };

  const helpers = createContentHelpers(context);
  context.helpers = helpers;
  const events = createContentEvents(context);
  const copyUnlock = createCopyUnlock({
    onNativeCopy: events.handleNativeCopy,
    isUsable: isExtensionUsable,
    isOwnCopy: function () { return state.suppressNativeCopyTracking; },
  });
  state.scriptState = {
    dispose: dispose,
    getCollect: function () { return state.collect; },
    getShortcutRank: function () {
      // A frame that would refuse the shortcut must not take it from the others.
      return isExtensionUsable() && !isCurrentHostExcluded() ? helpers.getShortcutRank() : { rank: 0, pointerTime: 0 };
    },
  };
  if (state.collect) {
    state.collect.onChange = reportCollectBadge;
  }
  globalThis.__copyTextWithAltClickContentScriptState = state.scriptState;

  updateSettings();
  attachExtensionListeners();
  attachDomListeners();
  // document.open() drops every listener of a page; adding one that is still there changes nothing.
  const rewriteObserver = new MutationObserver(attachDomListeners);
  rewriteObserver.observe(document, { childList: true });

  function onStorageChanged(changes, areaName) {
    if (!isExtensionUsable()) {
      return;
    }

    if (areaName == "sync") {
      updateSettings();
    }
  }

  function onRuntimeMessage(message, sender, sendResponse) {
    if (!isExtensionUsable()) {
      return false;
    }

    if (message && message.type == "COPY_TEXT_WITHOUT_SELECTING_COLLECT_TOGGLE") {
      toggleCollectMode();
      return false;
    }

    if (!message || message.type != "COPY_TEXT_WITHOUT_SELECTING_SHORTCUT") {
      return false;
    }

    if (isCurrentHostExcluded() || !state.settings.keyboardShortcutEnabled) {
      if (isCurrentHostExcluded()) {
        helpers.saveAnalyticsEvent({
          type: "blockedExcluded",
          hostname: getPageAddress().hostname,
          toastKind: "status",
        });
      }
      sendResponse({ ok: false, copied: false, reason: "disabled-or-excluded" });
      return false;
    }

    const shortcutTarget = helpers.resolveShortcutTarget();
    if (!shortcutTarget) {
      helpers.saveAnalyticsEvent({
        toastKind: "status",
        hostname: getPageAddress().hostname,
      });
      helpers.showStatusToast(t("shortcut_unavailable", "No hovered or focused target to copy."));
      sendResponse({ ok: false, copied: false, reason: "no-target" });
      return false;
    }

    if (helpers.shouldIgnoreElement(shortcutTarget)) {
      helpers.saveAnalyticsEvent({
        type: "editableSkipped",
        hostname: getPageAddress().hostname,
        toastKind: "status",
      });
      helpers.showStatusToast(t("unsupported_surface_status", "Editing surface skipped"));
      sendResponse({ ok: false, copied: false, reason: "ignored-target" });
      return false;
    }

    helpers.copyCommand(shortcutTarget, "shortcut", {
      preferSelection: true,
      ignoreSelectionPointer: true,
    }).then(function (copied) {
      sendResponse({ ok: !!copied, copied: !!copied });
    }).catch(function (error) {
      if (handleExtensionContextError(error)) {
        sendResponse({ ok: false, copied: false, reason: "context-invalidated" });
        return;
      }
      console.error("Shortcut copy failed.", error);
      helpers.showStatusToast(t("toast_copy_failed", "Copy failed"));
      sendResponse({ ok: false, copied: false, reason: "copy-failed" });
    });
    return true;
  }

  // The toolbar badge shows how many copies are collected in this tab; it is cleared when collecting stops or the page goes away.
  function sendCollectBadge(count) {
    if (!isExtensionUsable()) {
      return;
    }
    try {
      chrome.runtime.sendMessage({ type: "COPY_TEXT_WITHOUT_SELECTING_COLLECT_BADGE", count: count }).catch(function () {});
    } catch (error) {
      handleExtensionContextError(error);
    }
  }

  function reportCollectBadge() {
    sendCollectBadge(state.collect ? state.collect.parts.length : null);
  }

  function onPageHide() {
    if (state.collect) {
      sendCollectBadge(null);
    }
  }

  function onPageShow(event) {
    if (event.persisted && state.collect) {
      reportCollectBadge();
    }
  }

  function toggleCollectMode() {
    if (state.collect) {
      const count = state.collect.parts.length;
      state.collect = null;
      const items = count === 1 ? t("toast_count_item", "1 item") : t("toast_count_items", "{n} items").replace("{n}", String(count));
      helpers.showStatusToast(t("collect_mode_off", "Collect mode off ({n})").replace("{n}", items));
      reportCollectBadge();
      return;
    }
    state.collect = { parts: [], onChange: reportCollectBadge };
    reportCollectBadge();
    helpers.showStatusToast(t("collect_mode_on", "Collect mode on: copies are joined together"));
  }

  function attachExtensionListeners() {
    if (state.extensionContextInvalidated) {
      return;
    }

    try {
      utils.addListenerSafely(chrome.storage.onChanged, onStorageChanged);
    } catch (error) {
      handleExtensionContextError(error);
    }

    try {
      utils.addListenerSafely(chrome.runtime.onMessage, onRuntimeMessage);
    } catch (error) {
      handleExtensionContextError(error);
    }
  }

  function removeExtensionListeners() {
    try {
      utils.removeListenerSafely(chrome.storage.onChanged, onStorageChanged);
    } catch (error) {
      // Ignore invalidated contexts during teardown.
    }

    try {
      utils.removeListenerSafely(chrome.runtime.onMessage, onRuntimeMessage);
    } catch (error) {
      // Ignore invalidated contexts during teardown.
    }
  }

  function attachDomListeners() {
    // On window, ahead of pages that stop clicks at window capture.
    window.addEventListener("click", events.handleClick, true);
    window.addEventListener("pointerdown", events.handlePressWithoutClick, true);
    window.addEventListener("pointerup", events.handlePressWithoutClick, true);
    window.addEventListener("mouseup", events.handlePressWithoutClick, true);
    window.addEventListener("mousedown", events.handleDoubleClickGesture, true);
    window.addEventListener("dblclick", events.handleDoubleClickGesture, true);
    // After the handlers above, because it stops the event.
    ["pointerdown", "mousedown", "pointerup", "mouseup"].forEach(function (type) {
      window.addEventListener(type, events.handleMenuPress, true);
    });
    window.addEventListener("blur", events.handleWindowBlur);
    document.addEventListener("mousemove", events.handleMouseMove, true);
    document.addEventListener("mouseover", events.handleMouseOver, true);
    document.addEventListener("mouseout", events.handleMouseOut, true);
    document.addEventListener("copy", events.handleNativeCopy, true);
    document.addEventListener("keydown", events.handleModifierChange, true);
    document.addEventListener("keyup", events.handleModifierChange, true);
    document.addEventListener("wheel", events.handleWheel, { capture: true, passive: false });
    document.addEventListener("scroll", events.handleViewportChange, true);
    document.addEventListener("visibilitychange", events.handleVisibilityChange, true);
    window.addEventListener("resize", events.handleViewportChange);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
  }

  function removeDomListeners() {
    window.removeEventListener("click", events.handleClick, true);
    window.removeEventListener("pointerdown", events.handlePressWithoutClick, true);
    window.removeEventListener("pointerup", events.handlePressWithoutClick, true);
    window.removeEventListener("mouseup", events.handlePressWithoutClick, true);
    window.removeEventListener("mousedown", events.handleDoubleClickGesture, true);
    window.removeEventListener("dblclick", events.handleDoubleClickGesture, true);
    ["pointerdown", "mousedown", "pointerup", "mouseup"].forEach(function (type) {
      window.removeEventListener(type, events.handleMenuPress, true);
    });
    window.removeEventListener("blur", events.handleWindowBlur);
    document.removeEventListener("mousemove", events.handleMouseMove, true);
    document.removeEventListener("mouseover", events.handleMouseOver, true);
    document.removeEventListener("mouseout", events.handleMouseOut, true);
    document.removeEventListener("copy", events.handleNativeCopy, true);
    document.removeEventListener("keydown", events.handleModifierChange, true);
    document.removeEventListener("keyup", events.handleModifierChange, true);
    document.removeEventListener("wheel", events.handleWheel, true);
    document.removeEventListener("scroll", events.handleViewportChange, true);
    document.removeEventListener("visibilitychange", events.handleVisibilityChange, true);
    window.removeEventListener("resize", events.handleViewportChange);
    window.removeEventListener("pagehide", onPageHide);
    window.removeEventListener("pageshow", onPageShow);
  }

  function handleExtensionContextError(error) {
    if (!utils.isExtensionContextInvalidatedError(error)) {
      return false;
    }

    dispose();
    return true;
  }

  function dispose() {
    if (state.disposed) {
      return;
    }

    state.disposed = true;
    state.extensionContextInvalidated = true;

    if (state.hoverState.previewAnimationFrame) {
      cancelAnimationFrame(state.hoverState.previewAnimationFrame);
      state.hoverState.previewAnimationFrame = 0;
    }

    removeExtensionListeners();
    rewriteObserver.disconnect();
    removeDomListeners();
    copyUnlock.setActive(false);
    helpers.hidePreview();

    if (globalThis.__copyTextWithAltClickContentScriptState === state.scriptState) {
      delete globalThis.__copyTextWithAltClickContentScriptState;
    }
  }

  function updateSettings() {
    if (!isExtensionUsable()) {
      return;
    }

    utils.safeStorageGet("sync", utils.DEFAULT_SETTINGS).then(function (items) {
      if (!isExtensionUsable()) {
        return;
      }

      state.settings = utils.mergeSettings(items);
      copyUnlock.setActive(utils.isExcludedHost(getPageAddress().hostname, state.settings.unlockCopyDomains));

      if (isCurrentHostExcluded() || !state.hoverState.previewModifierActive) {
        helpers.hidePreview();
      } else if (helpers.shouldShowPreview()) {
        helpers.schedulePreviewUpdate();
      }
    }).catch(function (error) {
      if (handleExtensionContextError(error)) {
        return;
      }

      console.warn("Updating settings failed.", error);
    });
  }
})();
