// Per-site "unlock copy": undoes the usual ways a page blocks selecting, right-click and copy.
const BLOCKED_EVENTS = ["contextmenu", "selectstart", "copy", "cut", "keydown"];
const STYLE_ID = "copy-text-with-alt-click-unlock";

function isCopyKeystroke(event) {
  const key = String(event.key || "").toLowerCase();
  return !!(event.ctrlKey || event.metaKey) && (key === "c" || key === "x" || key === "a");
}

// Editors and form fields run their own copy, cut and select-all logic, so they are left alone.
function isInsideEditor(event) {
  const path = typeof event.composedPath === "function" ? event.composedPath() : [event.target];
  return path.some(function (node) {
    return !!node && (node.isContentEditable || node.nodeName === "INPUT" || node.nodeName === "TEXTAREA");
  });
}

function createCopyUnlock(options) {
  let active = false;

  // Runs at window capture, so it beats page listeners on document and elements. It cannot beat page listeners
  // added to window capture before settings loaded, inline !important styles, or styles inside shadow roots.
  function shieldEvent(event) {
    if (!options.isUsable()) {
      setActive(false);
      return;
    }
    if (!active || (typeof options.isOwnCopy === "function" && options.isOwnCopy()) || (event.type === "keydown" && !isCopyKeystroke(event)) || isInsideEditor(event)) {
      return;
    }
    if (event.type === "copy" && typeof options.onNativeCopy === "function") {
      // Stopping propagation also hides the event from the extension's own copy listener.
      options.onNativeCopy(event);
    }
    event.stopImmediatePropagation();
  }

  function setActive(enabled) {
    if (enabled === active) {
      return;
    }
    active = enabled;
    BLOCKED_EVENTS.forEach(function (type) {
      if (active) {
        window.addEventListener(type, shieldEvent, true);
      } else {
        window.removeEventListener(type, shieldEvent, true);
      }
    });
    const existing = document.getElementById(STYLE_ID);
    if (!active) {
      if (existing) {
        existing.remove();
      }
      return;
    }
    if (!existing) {
      const style = document.createElement("style");
      style.id = STYLE_ID;
      style.textContent = "*, *::before, *::after { -webkit-user-select: text !important; user-select: text !important; }";
      (document.head || document.documentElement).appendChild(style);
    }
  }

  return {
    setActive,
    isActive: function () { return active; },
  };
}

module.exports = {
  createCopyUnlock,
  isCopyKeystroke,
  isInsideEditor,
};
