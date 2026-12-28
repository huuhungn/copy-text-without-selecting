// Per-site "unlock copy": undoes the usual ways a page blocks selecting, right-click and copy.
const BLOCKED_EVENTS = ["contextmenu", "selectstart", "copy", "cut", "keydown"];

function isCopyKeystroke(event) {
  const key = String(event.key || "").toLowerCase();
  return !!(event.ctrlKey || event.metaKey) && (key === "c" || key === "x" || key === "a");
}

// Editors and form fields run their own copy, cut and select-all logic, so they are left alone.
function isInsideEditor(event) {
  const path = typeof event.composedPath === "function" ? event.composedPath() : [event.target];
  return path.some(function (node) {
    return !!node && (node.isContentEditable || node.editContext || node.nodeName === "INPUT" || node.nodeName === "TEXTAREA");
  });
}

function createCopyUnlock(options) {
  let active = false;
  // Kept here, not looked up by id: after an extension update the old script removes its own style on this page.
  let style = null;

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
    if (!active) {
      style.remove();
      return;
    }
    style = document.createElement("style");
    style.textContent = "*, *::before, *::after { -webkit-user-select: text !important; user-select: text !important; }";
    (document.head || document.documentElement).appendChild(style);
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
