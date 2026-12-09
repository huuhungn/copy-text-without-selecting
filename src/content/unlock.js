// Per-site "unlock copy": undoes the usual ways a page blocks selecting, right-click and copy.
const BLOCKED_EVENTS = ["contextmenu", "selectstart", "copy", "cut", "keydown"];
const STYLE_ID = "copy-text-with-alt-click-unlock";

function isCopyKeystroke(event) {
  const key = String(event.key || "").toLowerCase();
  return (event.ctrlKey || event.metaKey) && (key === "c" || key === "x" || key === "a");
}

function createCopyUnlock(options) {
  let active = false;

  // Runs at window capture, before page listeners on document and elements, so their preventDefault never happens.
  function shieldEvent(event) {
    if (!active || (event.type === "keydown" && !isCopyKeystroke(event))) {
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
};
