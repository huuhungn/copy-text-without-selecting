function createContentClipboard(context, targeting, extraction, overlay, persistence) {
  const hoverState = context.state.hoverState;

  async function copyCommand(clickedElement, source, options) {
    const precisionTarget = targeting.resolvePrecisionTarget(clickedElement, options);
    if (!precisionTarget) {
      return false;
    }
    return executePrecisionCopy(precisionTarget, source);
  }

  async function executePrecisionCopy(precisionTarget, source) {
    const text = extraction.getText(precisionTarget);
    if (!text) {
      return false;
    }

    const copyMetadata = extraction.getCopyMetadata(precisionTarget);
    const result = "copied";
    const collect = context.state.collect;
    const feedback = { target: precisionTarget, text: text };
    if (collect) {
      // Collect mode joins plain text only; mixing several HTML fragments would produce broken markup.
      collect.parts.push(text);
      await copy(collect.parts.join("\n\n"), null);
      feedback.label = context.t("toast_collected", "Collected {n}").replace("{n}", String(collect.parts.length));
    } else {
      await copy(text, extraction.getHtmlContent(precisionTarget));
    }

    targeting.resetScopeState();

    overlay.showCopyFeedback(precisionTarget.rect, result, feedback);
    const analyticsEvents = [{
      type: persistence.getAnalyticsTypeForResult(result, source || "click", precisionTarget.kind == "selection"),
      hostname: window.location.hostname,
      toastKind: persistence.getToastAnalyticsKind(result),
    }];
    if ((source || "click") == "shortcut") {
      analyticsEvents.push({
        type: "shortcut",
        hostname: window.location.hostname,
      });
    }
    persistence.saveAnalyticsEvents(analyticsEvents);
    await persistence.saveHistory(text, result, source || "click", precisionTarget.kind == "selection", copyMetadata);
    return true;
  }

  // Copies a link that opens this page scrolled to the clicked text, with the text highlighted.
  async function copyTextFragmentLink(clickedElement, options) {
    const precisionTarget = targeting.resolvePrecisionTarget(clickedElement, options);
    if (!precisionTarget) {
      return false;
    }
    const usesRenderedText = ["table", "code", "list"].indexOf(precisionTarget.kind) !== -1 && precisionTarget.node;
    const text = usesRenderedText ? precisionTarget.node.innerText : extraction.getText(precisionTarget);
    const pageUrl = context.state.settings.cleanLinkTracking === false
      ? window.location.href
      : context.utils.stripTrackingParams(window.location.href);
    const link = context.utils.buildTextFragmentUrl(pageUrl, text);
    if (!link) {
      return false;
    }

    await copy(link, null);
    targeting.resetScopeState();
    overlay.showCopyFeedback(precisionTarget.rect, "copied", {
      target: precisionTarget,
      text: link,
      label: context.t("toast_fragment_link", "Link to this text"),
    });
    await persistence.saveHistory(link, "copied", "click", false, { targetKind: "link" });
    return true;
  }

  let pendingWrite = Promise.resolve();

  // Writes run one after another, so a slow rich write cannot land after (and overwrite) a later copy.
  function copy(text, htmlContent) {
    const write = pendingWrite.then(function () {
      return writeClipboard(text, htmlContent);
    });
    pendingWrite = write.catch(function () {});
    return write;
  }

  async function writeClipboard(text, htmlContent) {
    if (htmlContent && navigator.clipboard && typeof navigator.clipboard.write === "function" && typeof ClipboardItem !== "undefined") {
      try {
        const textBlob = new Blob([text], { type: "text/plain" });
        const htmlBlob = new Blob([htmlContent], { type: "text/html" });
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/plain": textBlob,
            "text/html": htmlBlob
          })
        ]);
        return;
      } catch (error) {
        console.warn("ClipboardItem write failed, falling back to writeText.", error);
      }
    }

    if (navigator.clipboard && typeof navigator.clipboard.writeText == "function") {
      try {
        await navigator.clipboard.writeText(text);
        return;
      } catch (error) {
        console.warn("Clipboard writeText failed, using fallback copy.", error);
      }
    }

    const container = document.body || document.documentElement;
    const textArea = document.createElement("textarea");
    textArea.style.cssText = "position:absolute;left:-100%;top:0;";

    try {
      container.appendChild(textArea);
      textArea.value = text;
      textArea.select();
      context.state.suppressNativeCopyTracking = true;
      if (!document.execCommand("copy")) {
        throw new Error("Copy failed.");
      }
    } finally {
      context.state.suppressNativeCopyTracking = false;
      textArea.remove();
    }
  }

  return {
    copyCommand,
    executePrecisionCopy,
    copyTextFragmentLink,
    copy,
  };
}

module.exports = {
  createContentClipboard,
};
