const { getPageAddress } = require("./page-address.js");

function createContentEvents(context) {
  const utils = context.utils;
  const hoverState = context.state.hoverState;
  const helpers = context.helpers;
  // How far the mouse may move between press and release and still click, in CSS pixels.
  const CLICK_DISTANCE = 4;
  let pressedControl = null;
  let press = null;
  let copiedOnRelease = false;
  let menuPressStopped = false;

  function handleClick(event) {
    if (!context.isExtensionUsable()) {
      return;
    }

    // Enter or Space on a focused link or button also sends a click, at (0, 0) and with no click count.
    if (event.type === "click" && event.detail === 0) {
      return;
    }

    const copyMode = utils.getCopyMode(context.state.settings.metaKey, event);
    if (!copyMode || context.isCurrentHostExcluded()) {
      if (copyMode && context.isCurrentHostExcluded()) {
        helpers.saveAnalyticsEvent({
          type: "blockedExcluded",
          hostname: getPageAddress().hostname,
        });
      }
      return;
    }

    const composedTarget = event.composedPath ? event.composedPath()[0] : event.target;
    const deepTarget = helpers.getElementNode(helpers.pierceShadowDOM(composedTarget, event.clientX, event.clientY));
    if (helpers.shouldIgnoreElement(deepTarget)) {
      helpers.saveAnalyticsEvent({
        type: "editableSkipped",
        hostname: getPageAddress().hostname,
      });
      return;
    }

    // The page must see the release, or it goes on dragging.
    const isRelease = event.type === "pointerup" || event.type === "mouseup";
    if (!isRelease) {
      claimCopyGesture(event);
    }
    if (copiedOnRelease) {
      return;
    }
    copiedOnRelease = isRelease;
    helpers.syncPointerState(event);
    hoverState.hoveredElement = deepTarget;
    const targetOptions = {
      clientX: event.clientX,
      clientY: event.clientY,
      preferSelection: true,
    };
    // The first click copies the text; the second click of a double-click replaces it with a link to that text.
    const pendingCopy = event.detail >= 2
      ? helpers.copyTextFragmentLink(deepTarget, Object.assign({}, targetOptions, { preferSelection: false }))
      : helpers.copyCommand(deepTarget, "click", targetOptions);
    pendingCopy.catch(function (error) {
      if (context.handleExtensionContextError(error)) {
        return;
      }
      console.error("Copy failed.", error);
      helpers.showStatusToast(context.t("toast_copy_failed", "Copy failed"));
    });
  }

  // Chrome sends no click for a disabled button or field, only pointer events. After a mouse press on a node that
  // the page then redraws (Monaco does) it sends the release but no click; after a tap it still sends the click.
  function handlePressWithoutClick(event) {
    const control = getDisabledControl(event);
    if (event.type === "pointerdown") {
      pressedControl = control;
      press = event.button === 0 ? { node: event.composedPath()[0], clientX: event.clientX, clientY: event.clientY, text: getTargetText(event) } : null;
      copiedOnRelease = false;
    } else if (event.type === "pointerup") {
      if (control && control === pressedControl) {
        handleClick(event);
      }
    } else if (event.button === 0 && press && !press.node.isConnected
      && Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) < CLICK_DISTANCE
      && press.text === getTargetText(event)) {
      handleClick(event);
    }
  }

  // Null without the modifier. The page may have closed what was pressed, and what lies under it was not meant.
  function getTargetText(event) {
    if (!context.isExtensionUsable() || !utils.getCopyMode(context.state.settings.metaKey, event)) {
      return null;
    }
    const element = helpers.getElementNode(helpers.pierceShadowDOM(event.composedPath()[0], event.clientX, event.clientY));
    const target = helpers.resolvePrecisionTarget(element, { clientX: event.clientX, clientY: event.clientY, preferSelection: true });
    return target && target.node ? target.node.textContent : null;
  }

  function getDisabledControl(event) {
    const target = event.composedPath ? event.composedPath()[0] : event.target;
    // The text and links of a disabled fieldset still get clicks.
    return event.button === 0 && target && typeof target.closest === "function"
      ? target.closest(":disabled:not(fieldset)")
      : null;
  }

  // Many menus open on press, before the click that copies. Only menu buttons are kept quiet, so that
  // dragging with the modifier still works in drawing and map pages.
  function handleMenuPress(event) {
    // Decided once per press: a page that saw the press must also see its release, wherever that happens.
    if (event.type === "pointerdown") {
      menuPressStopped = isMenuCopyPress(event);
    }
    if (menuPressStopped) {
      event.stopImmediatePropagation();
    }
    if (event.type === "mouseup") {
      menuPressStopped = false;
    }
  }

  function isMenuCopyPress(event) {
    if (event.button !== 0 || !context.isExtensionUsable() || context.isCurrentHostExcluded() || !utils.getCopyMode(context.state.settings.metaKey, event)) {
      return false;
    }
    const target = event.composedPath ? event.composedPath()[0] : event.target;
    return !!target && typeof target.closest === "function"
      && !!target.closest("[aria-haspopup]:not([aria-haspopup='false'])")
      && !helpers.shouldIgnoreElement(target);
  }

  function endPreview() {
    hoverState.previewModifierActive = false;
    helpers.resetScopeState();
    helpers.hidePreview();
  }

  // The key release goes only to the frame with the focus, so the mouse events have to tell the others.
  function endPreviewAfterMissedRelease(event) {
    if (hoverState.previewModifierActive && !utils.isPrimaryModifierPressed(context.state.settings.metaKey, event)) {
      endPreview();
    }
  }

  // A double-click with the copy modifier is the "link to text" gesture: keep the browser from selecting
  // the word under the pointer and keep the page's own double-click handlers out of it.
  function handleDoubleClickGesture(event) {
    if (!context.isExtensionUsable() || context.isCurrentHostExcluded()) {
      return;
    }
    if (event.type == "mousedown" && event.detail < 2) {
      return;
    }
    if (!utils.getCopyMode(context.state.settings.metaKey, event)) {
      return;
    }
    claimCopyGesture(event);
  }

  function claimCopyGesture(event) {
    if (typeof event.preventDefault === "function" && event.cancelable !== false) {
      event.preventDefault();
    }

    if (typeof event.stopImmediatePropagation === "function") {
      event.stopImmediatePropagation();
      return;
    }

    if (typeof event.stopPropagation === "function") {
      event.stopPropagation();
    }
  }

  function handleMouseMove(event) {
    if (!context.isExtensionUsable()) {
      return;
    }

    helpers.syncPointerState(event);
    endPreviewAfterMissedRelease(event);
    if (!utils.isPrimaryModifierPressed(context.state.settings.metaKey, event)) {
      return;
    }

    const composedTarget = event.composedPath ? event.composedPath()[0] : event.target;
    const nextHoveredElement = helpers.getElementNode(helpers.pierceShadowDOM(composedTarget, event.clientX, event.clientY));
    if (hoverState.scopeLevel !== helpers.SCOPE_EXACT && hoverState.scopeBaseTarget) {
      const nextBaseTarget = helpers.resolvePrecisionTarget(nextHoveredElement, {
        clientX: event.clientX,
        clientY: event.clientY,
        preferSelection: true,
        scopeLevel: helpers.SCOPE_EXACT,
      });
      // The next cell may start with a link or an image; it is still a cell of the same table.
      const isSameWhole = hoverState.scopeLevel === helpers.SCOPE_PART && hoverState.scopeBaseTarget.node.contains(nextHoveredElement);
      if (!isSameWhole && !helpers.isSamePrecisionTarget(hoverState.scopeBaseTarget, nextBaseTarget)) {
        helpers.resetScopeState();
      }
    }
    hoverState.hoveredElement = nextHoveredElement;
    hoverState.previewModifierActive = true;

    if (helpers.shouldShowPreview()) {
      helpers.schedulePreviewUpdate();
    } else {
      helpers.hidePreview();
    }
  }

  function handleMouseOver(event) {
    if (!context.isExtensionUsable()) {
      return;
    }

    helpers.syncPointerState(event);
    hoverState.hoveredElement = helpers.getElementNode(event.target);
    if (utils.isPrimaryModifierPressed(context.state.settings.metaKey, event)) {
      hoverState.previewModifierActive = true;
    }

    if (helpers.shouldShowPreview()) {
      helpers.schedulePreviewUpdate();
    }
  }

  function handleMouseOut(event) {
    if (!context.isExtensionUsable()) {
      return;
    }

    if (!event.relatedTarget) {
      hoverState.hoveredElement = null;
      // The mouse left this frame, so the next key press must not find the old place again.
      hoverState.pointerClientX = null;
      hoverState.pointerClientY = null;
      helpers.resetScopeState();
      helpers.hidePreview();
      return;
    }

    hoverState.hoveredElement = helpers.getElementNode(event.relatedTarget);

    if (helpers.shouldShowPreview()) {
      helpers.schedulePreviewUpdate();
    } else {
      helpers.hidePreview();
    }
  }

  const onNativeCopy = fromUserOnly(handleNativeCopy);

  function handleNativeCopy(event) {
    if (!context.isExtensionUsable()) {
      return;
    }

    if (context.state.suppressNativeCopyTracking || context.isCurrentHostExcluded()) {
      return;
    }

    // An editor's hidden field holds only a part of a long selection. Its own listener sets the whole text, so read
    // that from a listener added after it.
    const input = event.composedPath()[0];
    const isEditor = helpers.isEditorInput(input);
    if (isEditor && event.currentTarget !== input) {
      input.addEventListener("copy", onNativeCopy, { once: true });
      return;
    }

    const copiedText = isEditor && event.defaultPrevented
      ? event.clipboardData.getData("text/plain")
      : helpers.getNativeCopiedText();
    if (!copiedText.trim() || helpers.isSecretField(helpers.getDeepActiveElement(document)) || isSecretFieldValue(copiedText)) {
      return;
    }

    helpers.saveAnalyticsEvent({
      type: "nativeCopy",
      hostname: getPageAddress().hostname,
    });
    helpers.saveHistory(copiedText, "copied", "native");
  }

  // The document and every open shadow root in it.
  function getRootsWithShadow() {
    const roots = [document];
    for (const root of roots) {
      root.querySelectorAll("*").forEach(function (element) {
        if (element.shadowRoot) {
          roots.push(element.shadowRoot);
        }
      });
    }
    return roots;
  }

  // A page's "copy password" button copies through a temporary field that does not look secret.
  function isSecretFieldValue(text) {
    return getRootsWithShadow().some(function (root) {
      return Array.from(root.querySelectorAll("input, textarea")).some(function (field) {
        return helpers.isSecretField(field) && field.value.trim() === text.trim();
      });
    });
  }

  function handleModifierChange(event) {
    if (!context.isExtensionUsable()) {
      return;
    }

    if (!utils.isModifierKeyEvent(event)) {
      return;
    }

    hoverState.previewModifierActive = utils.isPrimaryModifierPressed(context.state.settings.metaKey, event);

    if (!hoverState.previewModifierActive) {
      helpers.resetScopeState();
    }

    if (!hoverState.hoveredElement && hoverState.pointerClientX !== null && hoverState.pointerClientY !== null) {
      const pointElement = document.elementFromPoint(hoverState.pointerClientX, hoverState.pointerClientY);
      hoverState.hoveredElement = helpers.getElementNode(helpers.pierceShadowDOM(pointElement, hoverState.pointerClientX, hoverState.pointerClientY));
    }

    if (helpers.shouldShowPreview()) {
      helpers.schedulePreviewUpdate();
    } else {
      helpers.hidePreview();
    }
  }

  function handleViewportChange() {
    if (!context.isExtensionUsable()) {
      return;
    }

    if (helpers.shouldShowPreview()) {
      helpers.schedulePreviewUpdate();
    }
  }

  function handleVisibilityChange() {
    if (!context.isExtensionUsable()) {
      return;
    }

    if (document.hidden) {
      helpers.hidePreview();
    }
  }

  function handleWheel(event) {
    if (!context.isExtensionUsable()) {
      return;
    }

    endPreviewAfterMissedRelease(event);
    if (!hoverState.previewModifierActive || !helpers.shouldShowPreview()) {
      return;
    }

    // Shift turns the wheel sideways; any other sideways scroll belongs to the page.
    const delta = event.deltaY || (event.shiftKey ? event.deltaX : 0);
    if (!delta) {
      return;
    }
    const direction = delta < 0 ? 1 : -1;
    if (hoverState.scopeLevel + direction < helpers.SCOPE_PART || hoverState.scopeLevel + direction > helpers.SCOPE_CONTAINER) {
      return;
    }
    const anchorClientX = hoverState.scopeAnchorClientX !== null ? hoverState.scopeAnchorClientX : hoverState.pointerClientX;
    const anchorClientY = hoverState.scopeAnchorClientY !== null ? hoverState.scopeAnchorClientY : hoverState.pointerClientY;
    const baseTarget = hoverState.scopeBaseTarget || helpers.resolvePrecisionTarget(hoverState.hoveredElement, {
      clientX: hoverState.pointerClientX,
      clientY: hoverState.pointerClientY,
      preferSelection: true,
      scopeLevel: helpers.SCOPE_EXACT,
    });
    if (!baseTarget) {
      return;
    }

    const currentTarget = hoverState.scopeLevel === helpers.SCOPE_EXACT
      ? baseTarget
      : helpers.resolveScopedTarget(hoverState.hoveredElement, anchorClientX, anchorClientY, hoverState.scopeLevel, baseTarget);
    if (!currentTarget) {
      return;
    }

    let nextLevel = hoverState.scopeLevel + direction;
    let nextTarget = null;
    while (nextLevel >= helpers.SCOPE_PART && nextLevel <= helpers.SCOPE_CONTAINER) {
      const candidate = nextLevel === helpers.SCOPE_EXACT
        ? baseTarget
        : helpers.resolveScopedTarget(hoverState.hoveredElement, anchorClientX, anchorClientY, nextLevel, baseTarget);
      const isPartStep = Math.min(nextLevel, hoverState.scopeLevel) === helpers.SCOPE_PART;
      const containsBase = isPartStep || nextLevel === helpers.SCOPE_EXACT || (candidate && helpers.doesTargetContain(candidate, baseTarget));
      const isMonotonic = isPartStep ? candidate : direction > 0
        ? candidate && helpers.doesTargetContain(candidate, currentTarget)
        : candidate && helpers.doesTargetContain(currentTarget, candidate);
      if (containsBase && isMonotonic) {
        nextTarget = candidate;
        break;
      }
      nextLevel += direction;
    }

    if (!nextTarget) {
      return;
    }

    event.preventDefault();

    if (nextLevel === helpers.SCOPE_EXACT) {
      helpers.resetScopeState();
      helpers.schedulePreviewUpdate();
      return;
    }

    if (hoverState.scopeLevel === helpers.SCOPE_EXACT) {
      hoverState.scopeBaseTarget = baseTarget;
      hoverState.scopeAnchorClientX = hoverState.pointerClientX;
      hoverState.scopeAnchorClientY = hoverState.pointerClientY;
    }
    hoverState.scopeLevel = nextLevel;
    helpers.schedulePreviewUpdate();
  }

  // A page can dispatch its own Alt+click or copy event; only the browser's events come from the user.
  function fromUserOnly(handler) {
    return function (event) {
      if (event && event.isTrusted === false) {
        return;
      }
      handler(event);
    };
  }

  return {
    handleClick: fromUserOnly(handleClick),
    handlePressWithoutClick: fromUserOnly(handlePressWithoutClick),
    handleMenuPress: fromUserOnly(handleMenuPress),
    // Alt+Tab never delivers the keyup, so the outline would stay on the page behind.
    handleWindowBlur: endPreview,
    handleDoubleClickGesture: fromUserOnly(handleDoubleClickGesture),
    handleMouseMove: fromUserOnly(handleMouseMove),
    handleMouseOver: fromUserOnly(handleMouseOver),
    handleMouseOut: fromUserOnly(handleMouseOut),
    handleNativeCopy: onNativeCopy,
    handleModifierChange: fromUserOnly(handleModifierChange),
    handleViewportChange,
    handleVisibilityChange,
    handleWheel: fromUserOnly(handleWheel),
  };
}

module.exports = {
  createContentEvents,
};
