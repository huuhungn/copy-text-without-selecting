function createContentOverlay(context, targeting, extraction) {
  const hoverState = context.state.hoverState;

  let measuredText = null;
  let raisedOver = null;
  let announceTimer = 0;

  function settings() {
    return context.state.settings;
  }

  function shouldShowPreview() {
    return settings().previewEnabled
      && hoverState.previewModifierActive
      && !context.isCurrentHostExcluded()
      && !!hoverState.hoveredElement
      && hoverState.hoveredElement.isConnected
      // The script inside the frame draws its own outline.
      && !targeting.isFrameElement(hoverState.hoveredElement)
      && !targeting.shouldIgnoreElement(hoverState.hoveredElement);
  }

  function schedulePreviewUpdate() {
    if (!shouldShowPreview()) {
      hidePreview();
      return;
    }

    if (hoverState.previewAnimationFrame) {
      return;
    }

    hoverState.previewAnimationFrame = window.requestAnimationFrame(function () {
      hoverState.previewAnimationFrame = 0;
      renderPreview();
    });
  }

  function renderPreview() {
    if (!shouldShowPreview()) {
      hidePreview();
      return;
    }

    const precisionTarget = targeting.resolvePrecisionTarget(hoverState.hoveredElement, {
      clientX: hoverState.pointerClientX,
      clientY: hoverState.pointerClientY,
      preferSelection: true,
    });
    if (!precisionTarget || !precisionTarget.rect) {
      hidePreview();
      return;
    }

    const rect = precisionTarget.rect;
    if (!hasRenderableRect(rect)) {
      hidePreview();
      return;
    }

    hoverState.lastRenderedTarget = precisionTarget;

    const overlayState = getOverlayState();
    raiseOverlay(overlayState.host, precisionTarget);
    positionOverlayBox(overlayState.preview, rect, 2);
    overlayState.preview.classList.add("visible");

    const targetBadgeText = getTargetBadgeText(precisionTarget);
    if (targetBadgeText) {
      overlayState.targetBadge.textContent = targetBadgeText;
      overlayState.targetBadge.style.display = "block";
      positionBadge(overlayState.targetBadge, rect, "left");
    } else {
      overlayState.targetBadge.style.display = "none";
    }

    const textLength = getTextLength(precisionTarget);
    if (textLength > 3000) {
      overlayState.warnBadge.textContent = "! " + context.t("badge_long_text", "{n}k characters").replace("{n}", Math.round(textLength / 1000));
      overlayState.warnBadge.style.display = "block";
      positionBadge(overlayState.warnBadge, rect, "right");
    } else {
      overlayState.warnBadge.style.display = "none";
    }
  }

  // Laying out a big table, list or container as text takes seconds, so the badge counts its raw text, and only once while the
  // pointer stays on it.
  function getTextLength(target) {
    // A selection has no single node; its text tells whether it changed.
    const isBig = ["table", "code", "list"].includes(target.kind) || (target.kind === "text" && target.node.nodeType === Node.ELEMENT_NODE);
    const key = target.kind === "selection" ? target.text : isBig ? target.node : null;
    if (!key || !measuredText || measuredText.key !== key) {
      const text = key && key === target.node
        ? (target.rows || [key]).map(function (node) { return node.textContent; }).join("").replace(/\s+/g, " ")
        : extraction.getText(target);
      measuredText = { key: key, length: text.length };
    }
    return measuredText.length;
  }

  function hidePreview() {
    measuredText = null;
    raisedOver = null;
    if (hoverState.previewAnimationFrame) {
      window.cancelAnimationFrame(hoverState.previewAnimationFrame);
      hoverState.previewAnimationFrame = 0;
    }

    if (!context.state.overlayState) {
      hoverState.lastRenderedTarget = null;
      return;
    }

    hoverState.lastRenderedTarget = null;
    context.state.overlayState.preview.classList.remove("visible");
    context.state.overlayState.targetBadge.style.display = "none";
    context.state.overlayState.warnBadge.style.display = "none";
    lowerOverlay();
  }

  function showCopyFeedback(rect, result, details) {
    const overlayState = getOverlayState();
    raiseOverlay(overlayState.host, details && details.target);

    if (hasRenderableRect(rect)) {
      positionOverlayBox(overlayState.feedback, rect, 4);
      overlayState.feedback.style.animationDuration = Math.max(350, settings().toastDurationMs) + "ms";
      restartAnimation(overlayState.feedback, "visible");
    }

    spawnCursorToast(getCopyToastText(result), getToastClientX(rect), getToastClientY(rect), getCopyToastDetail(details));
  }

  function getCopyToastText(result) {
    return context.t("toast_copied", "Copied!");
  }

  function formatCount(count, oneKey, oneFallback, manyKey, manyFallback) {
    return count === 1
      ? context.t(oneKey, oneFallback)
      : context.t(manyKey, manyFallback).replace("{n}", String(count));
  }

  function countLines(text) {
    const trimmed = String(text || "").replace(/\s+$/, "");
    return trimmed ? trimmed.split("\n").length : 0;
  }

  // Tells the user what actually landed on the clipboard, e.g. "Table · 3 rows".
  function getCopyToastDetail(details) {
    if (details && details.label) {
      return details.label;
    }
    if (!details || !details.target) {
      return "";
    }
    const target = details.target;
    const text = String(details.text || "");
    switch (target.kind) {
      case "table":
        return getTargetTypeLabel(target) + " \u00b7 " + formatCount(countLines(text), "toast_count_row", "1 row", "toast_count_rows", "{n} rows");
      case "code":
        return getTargetTypeLabel(target) + " \u00b7 " + formatCount(countLines(text), "toast_count_line", "1 line", "toast_count_lines", "{n} lines");
      case "list":
        return getTargetTypeLabel(target) + " \u00b7 " + formatCount(countLines(text), "toast_count_item", "1 item", "toast_count_items", "{n} items");
      case "link":
        return getTargetTypeLabel(target) + " \u00b7 " + getCopyFormatLabel(context.utils.normalizeLinkCopyFormat(context.state.settings.linkCopyFormat));
      case "image":
      case "control":
      case "action":
        return getTargetTypeLabel(target);
      default: {
        const words = text.trim() ? text.trim().split(/\s+/).length : 0;
        // Scripts without spaces (CJK, Thai) would read as "1 word"; say nothing rather than mislead.
        if (!words || (words === 1 && text.trim().length > 24)) {
          return "";
        }
        return formatCount(words, "toast_count_word", "1 word", "toast_count_words", "{n} words");
      }
    }
  }

  function getToastClientX(rect) {
    if (hoverState.pointerClientX !== null) {
      return hoverState.pointerClientX;
    }

    return rect.left + (rect.width / 2);
  }

  function getToastClientY(rect) {
    if (hoverState.pointerClientY !== null) {
      return hoverState.pointerClientY;
    }

    return rect.top + Math.min(24, rect.height / 2);
  }

  // The overlay sits in <html>, which a page may move, zoom or scale, so places are measured from the overlay itself.
  function getOrigin() {
    const host = context.state.overlayState.host;
    const rect = host.getBoundingClientRect();
    // offsetWidth is a whole number; at 90% browser zoom the width is not, and the error grows with the scroll distance.
    return { left: rect.left, top: rect.top, scale: rect.width / parseFloat(window.getComputedStyle(host).width) || 1 };
  }

  function placeAt(element, clientX, clientY, origin) {
    element.style.left = Math.round((clientX - origin.left) / origin.scale) + "px";
    element.style.top = Math.round((clientY - origin.top) / origin.scale) + "px";
  }

  function spawnCursorToast(label, clientX, clientY, detail) {
    const overlayState = getOverlayState();
    const toast = document.createElement("div");
    toast.className = "cursor-toast";
    toast.textContent = label;
    if (detail) {
      const detailNode = document.createElement("span");
      detailNode.className = "toast-detail";
      detailNode.textContent = detail;
      toast.appendChild(detailNode);
    }
    toast.style.visibility = "hidden";
    overlayState.toasts.replaceChildren(toast);

    const origin = getOrigin();
    const toastW = (toast.offsetWidth || 80) * origin.scale;
    const toastH = (toast.offsetHeight || 28) * origin.scale;
    const margin = 8;

    let adjustedClientX = clientX + 16;
    if (adjustedClientX + toastW + margin > window.innerWidth) {
      adjustedClientX = Math.max(margin, clientX - toastW - 16);
    }

    // Above the pointer, so the clicked line stays readable.
    let adjustedClientY = clientY - toastH - 14;
    if (adjustedClientY < margin) {
      adjustedClientY = Math.min(window.innerHeight - toastH - margin, clientY + 24);
    }

    placeAt(toast, adjustedClientX, adjustedClientY, origin);
    toast.style.animationDuration = settings().toastDurationMs + "ms";
    toast.style.visibility = "";
    toast.addEventListener("animationend", removeToast, { once: true });
    announce(detail ? label + " " + detail : label);
  }

  function removeToast() {
    const { toasts, layer, liveHost, liveRegion } = context.state.overlayState;
    toasts.replaceChildren();
    clearTimeout(announceTimer);
    liveRegion.textContent = "";
    if (liveHost.parentNode !== layer) {
      layer.appendChild(liveHost);
    }
    lowerOverlay();
  }

  // Screen readers report only a change of a region they already know, and none outside an open modal dialog.
  function announce(text) {
    const { layer, liveHost, liveRegion } = context.state.overlayState;
    const modal = getOpenModal();
    if (modal && typeof modal.ariaNotify === "function") {
      modal.ariaNotify(text);
      return;
    }
    const parent = modal || layer;
    if (liveHost.parentNode !== parent) {
      parent.appendChild(liveHost);
    }
    liveRegion.textContent = "";
    clearTimeout(announceTimer);
    announceTimer = setTimeout(function () { liveRegion.textContent = text; }, 150);
  }

  // The focus is always inside the topmost modal dialog, unless a click on plain text left it on the body.
  function getOpenModal() {
    return getAncestor(targeting.getDeepActiveElement(document), ":modal")
      || getAncestor(hoverState.hoveredElement, ":modal")
      || Array.from(document.querySelectorAll(":modal")).pop()
      || null;
  }

  function showStatusToast(label) {
    const overlayState = getOverlayState();
    raiseOverlay(overlayState.host, { node: hoverState.hoveredElement });
    const toast = document.createElement("div");
    toast.className = "cursor-toast";
    toast.textContent = label;
    placeAt(toast, window.innerWidth / 2, Math.min(window.innerHeight * 0.3, 180), getOrigin());
    // Not transform: the animation sets that.
    toast.style.translate = "-50%";
    toast.style.animationDuration = settings().toastDurationMs + "ms";
    overlayState.toasts.replaceChildren(toast);
    toast.addEventListener("animationend", removeToast, { once: true });
    announce(label);
  }

  function positionOverlayBox(element, rect, expansion) {
    const origin = getOrigin();
    const width = (rect.width + (expansion * 2)) / origin.scale;
    const height = (rect.height + (expansion * 2)) / origin.scale;

    placeAt(element, rect.left - expansion, rect.top - expansion, origin);
    element.style.width = Math.max(1, Math.round(width)) + "px";
    element.style.height = Math.max(1, Math.round(height)) + "px";
  }

  function positionBadge(element, rect, alignment) {
    const margin = 8;
    const gap = 6;
    const origin = getOrigin();
    const badgeWidth = element.offsetWidth * origin.scale;
    const badgeHeight = element.offsetHeight * origin.scale;

    let left = alignment === "right" ? rect.right - badgeWidth : rect.left;
    left = Math.max(margin, Math.min(left, window.innerWidth - margin - badgeWidth));

    let top = rect.top - badgeHeight - gap;
    if (top < margin) {
      top = Math.min(rect.bottom + gap, window.innerHeight - margin - badgeHeight);
    }

    placeAt(element, left, Math.max(margin, top), origin);
  }

  function getTargetBadgeText(target) {
    if (target.scopeLevel === targeting.SCOPE_PART) {
      return target.node.nodeName === "LI" ? context.t("scope_item", "List item") : context.t("scope_cell", "Cell");
    }

    const scopeLabel = getScopeLabel(hoverState.scopeLevel);
    if (scopeLabel) {
      return getTargetTypeLabel(target) + " \u00b7 " + scopeLabel;
    }

    if (target.kind === "link") {
      const format = context.utils.normalizeLinkCopyFormat(context.state.settings.linkCopyFormat);
      return getTargetTypeLabel(target) + " \u00b7 " + getCopyFormatLabel(format);
    }

    if (target.kind === "action" && target.labelSource && target.labelSource !== "text") {
      return context.t("target_type_action", "Action") + " \u00b7 " + truncateBadgeText(target.label, 64);
    }

    return "";
  }

  function getCopyFormatLabel(format) {
    switch (format) {
      case "text": return context.t("copy_format_text", "Text");
      case "url": return context.t("copy_format_url", "URL");
      default: return context.t("copy_format_markdown", "Markdown");
    }
  }

  function getTargetTypeLabel(target) {
    switch (target.kind) {
      case "action": return context.t("target_type_action", "Action");
      case "link": return context.t("target_type_link", "Link");
      case "table": return context.t("target_type_table", "Table");
      case "code": return context.t("target_type_code", "Code");
      case "list": return context.t("target_type_list", "List");
      case "image": return context.t("target_type_image", "Image");
      case "control": return context.t("target_type_control", "Control");
      case "selection": return context.t("target_type_selection", "Selection");
      default: return context.t("target_type_text", "Text");
    }
  }

  function getScopeLabel(level) {
    switch (level) {
      case targeting.SCOPE_SENTENCE: return context.t("scope_sentence", "Sentence");
      case targeting.SCOPE_PARAGRAPH: return context.t("scope_paragraph", "Paragraph");
      case targeting.SCOPE_CONTAINER: return context.t("scope_container", "Container");
      default: return "";
    }
  }

  function truncateBadgeText(value, maxLength) {
    const text = String(value || "").replace(/\s+/g, " ").trim();
    return text.length > maxLength ? text.slice(0, maxLength - 1).trimEnd() + "\u2026" : text;
  }

  function hasRenderableRect(rect) {
    return !!rect && rect.width > 0 && rect.height > 0;
  }

  function restartAnimation(element, className) {
    element.classList.remove(className);
    void element.offsetWidth;
    element.classList.add(className);
  }

  // Modal dialogs, popovers and fullscreen elements sit in the browser's top layer, above any z-index.
  // Showing the overlay as a popover puts it on top of them.
  function raiseOverlay(host, target) {
    const topElement = getAncestor(targeting.getElementNode(target && target.node), ":modal, :popover-open, :fullscreen");
    if (!topElement || topElement === raisedOver || typeof host.showPopover !== "function") {
      return;
    }
    host.setAttribute("popover", "manual");
    if (host.matches(":popover-open")) {
      host.hidePopover();
    }
    host.showPopover();
    raisedOver = topElement;
  }

  // Pages look for open popovers of their own, so the overlay is one only while it shows something.
  function lowerOverlay() {
    const { host, toasts, preview } = context.state.overlayState;
    if (host.hasAttribute("popover") && !preview.classList.contains("visible") && !toasts.firstChild) {
      host.removeAttribute("popover");
      raisedOver = null;
    }
  }

  function getAncestor(element, selector) {
    let current = element;
    while (current) {
      if (typeof current.matches === "function" && current.matches(selector)) {
        return current;
      }
      current = extraction.getComposedParentElement(current);
    }
    return null;
  }

  function getOverlayState() {
    if (context.state.overlayState && context.state.overlayState.host.isConnected) {
      return context.state.overlayState;
    }

    // The page removed the last overlay, maybe while its live region was in a dialog.
    if (context.state.overlayState) {
      context.state.overlayState.liveHost.remove();
      raisedOver = null;
    }

    const host = document.createElement("div");
    host.setAttribute("data-copy-text-overlay-root", "");
    Object.assign(host.style, {
      all: "initial",
      position: "absolute",
      top: "0",
      left: "0",
      // Not zero: getOrigin() reads the page's scale from it.
      width: "1px",
      height: "0",
      zIndex: "2147483647",
      pointerEvents: "none",
    });

    const shadowRoot = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = [
      ":host { all: initial; }",
      ":host::backdrop { display: none !important; }",
      ".layer { position: relative; pointer-events: none; }",
      ".preview, .feedback, .cursor-toast, .target-badge, .warn-badge { position: absolute; pointer-events: none; box-sizing: border-box; }",
      ".preview { z-index: 99998; opacity: 0; border: 2px solid #b45309; border-radius: 6px; background: rgba(250, 204, 21, 0.18); transition: opacity 150ms cubic-bezier(0.22, 1, 0.36, 1); }",
      ".preview.visible { opacity: 1; }",
      "@media (prefers-color-scheme: dark) { .preview { border-color: #0284c7; background: rgba(56, 189, 248, 0.14); } }",
      ".target-badge { z-index: 100001; display: none; max-width: min(320px, calc(100vw - 16px)); overflow: hidden; text-overflow: ellipsis; font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; font-size: 11px; font-weight: 650; line-height: 1.2; color: #78350f; background: rgba(254, 243, 199, 0.96); border: 1px solid rgba(245, 158, 11, 0.42); padding: 4px 7px; border-radius: 6px; white-space: nowrap; }",
      "@media (prefers-color-scheme: dark) { .target-badge { color: #e0f2fe; background: rgba(12, 74, 110, 0.94); border-color: rgba(56, 189, 248, 0.4); } }",
      ".warn-badge { z-index: 100001; display: none; font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; font-size: 10px; font-weight: 700; line-height: 1; color: #b91c1c; background: rgba(254, 226, 226, 0.94); border: 1px solid rgba(248, 113, 113, 0.4); padding: 3px 7px; border-radius: 6px; white-space: nowrap; }",
      "@media (prefers-color-scheme: dark) { .warn-badge { color: #fca5a5; background: rgba(127, 29, 29, 0.88); border-color: rgba(248, 113, 113, 0.35); } }",
      ".feedback { z-index: 99999; opacity: 0; border: 2px solid #0d9488; border-radius: 8px; background: linear-gradient(135deg, rgba(45, 212, 191, 0.22), rgba(34, 197, 94, 0.18)); box-shadow: 0 0 0 1px rgba(52, 211, 153, 0.14), 0 0 28px rgba(45, 212, 191, 0.35); }",
      ".feedback.visible { animation: feedbackPulse 1150ms cubic-bezier(0.16, 1, 0.3, 1) forwards; }",
      "@keyframes feedbackPulse { 0% { opacity: 0.96; transform: scale(0.985); } 58% { opacity: 0.7; transform: scale(1); } 100% { opacity: 0; transform: scale(1.02); } }",
      ".cursor-toast { z-index: 100000; font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; font-size: 12px; font-weight: 650; line-height: 1; letter-spacing: 0.01em; color: #ecfeff; white-space: nowrap; padding: 7px 10px; border-radius: 999px; border: 1px solid rgba(125, 211, 252, 0.32); background: linear-gradient(135deg, rgba(15, 23, 42, 0.96), rgba(8, 47, 73, 0.92)); box-shadow: 0 2px 8px rgba(2, 6, 23, 0.3); animation: cursorToastFloat 1250ms cubic-bezier(0.22, 1, 0.36, 1) forwards; }",
      ".toast-detail { margin-left: 7px; padding-left: 7px; border-left: 1px solid rgba(236, 254, 255, 0.28); font-weight: 500; color: rgba(236, 254, 255, 0.78); }",
      "@keyframes cursorToastFloat { 0% { opacity: 0; transform: translateY(4px); } 10%, 80% { opacity: 1; transform: translateY(0); } 100% { opacity: 0; transform: translateY(-8px); } }",
      "@keyframes fadeOut { 0%, 80% { opacity: 1; } 100% { opacity: 0; } }",
      "@media (prefers-reduced-motion: reduce) { .preview { transition: none; } .feedback.visible, .cursor-toast { animation-name: fadeOut; } }",
    ].join("\n");

    const layer = document.createElement("div");
    layer.className = "layer";

    const preview = document.createElement("div");
    preview.className = "preview";

    const feedback = document.createElement("div");
    feedback.className = "feedback";

    const targetBadge = document.createElement("div");
    targetBadge.className = "target-badge";

    const warnBadge = document.createElement("div");
    warnBadge.className = "warn-badge";

    layer.appendChild(preview);
    layer.appendChild(feedback);
    layer.appendChild(targetBadge);
    layer.appendChild(warnBadge);

    // One toast at a time; the live region says the same to screen readers.
    const toasts = document.createElement("div");
    toasts.setAttribute("aria-hidden", "true");
    layer.appendChild(toasts);

    // On its own, because without ariaNotify() it moves into the page while a modal dialog is open.
    const liveHost = document.createElement("div");
    liveHost.setAttribute("data-copy-text-live-region", "");
    Object.assign(liveHost.style, {
      all: "initial",
      position: "absolute",
      top: "0",
      left: "0",
      width: "1px",
      height: "1px",
      overflow: "hidden",
      clipPath: "inset(50%)",
      pointerEvents: "none",
    });
    const liveRegion = document.createElement("div");
    liveRegion.setAttribute("role", "status");
    liveHost.attachShadow({ mode: "closed" }).appendChild(liveRegion);
    layer.appendChild(liveHost);
    shadowRoot.appendChild(style);
    shadowRoot.appendChild(layer);

    (document.documentElement || document.body).appendChild(host);

    context.state.overlayState = {
      host: host,
      layer: layer,
      toasts: toasts,
      liveHost: liveHost,
      liveRegion: liveRegion,
      preview: preview,
      feedback: feedback,
      targetBadge: targetBadge,
      warnBadge: warnBadge,
    };

    return context.state.overlayState;
  }

  return {
    shouldShowPreview,
    schedulePreviewUpdate,
    renderPreview,
    hidePreview,
    showCopyFeedback,
    getCopyToastText,
    getCopyToastDetail,
    getToastClientX,
    getToastClientY,
    spawnCursorToast,
    showStatusToast,
    positionOverlayBox,
    positionBadge,
    getTargetBadgeText,
    getTargetTypeLabel,
    getScopeLabel,
    getCopyFormatLabel,
    truncateBadgeText,
    hasRenderableRect,
    restartAnimation,
    getOverlayState,
  };
}

module.exports = {
  createContentOverlay,
};
