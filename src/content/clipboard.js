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
      // Book the part before the async write so a double-click's link step sees it; undo it if the write fails.
      collect.parts.push(text);
      collect.lastAddedAt = Date.now();
      try {
        await copy(collect.parts.join("\n\n"), null);
      } catch (error) {
        collect.parts.splice(collect.parts.lastIndexOf(text), 1);
        throw error;
      }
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
    // A text target is one run of text inside a block; other targets may span blocks (cells, items, paragraphs).
    const blocks = precisionTarget.kind == "text"
      ? [extraction.getText(precisionTarget)]
      : getVisibleTextBlocks(precisionTarget.node);
    const pageUrl = context.state.settings.cleanLinkTracking === false
      ? window.location.href
      : context.utils.stripTrackingParams(window.location.href);
    const link = window === window.top ? context.utils.buildTextFragmentUrl(pageUrl, blocks) : "";
    if (!link) {
      // Images and form fields have no page text to point at; a link inside an iframe would open the bare frame.
      overlay.showStatusToast(context.t("toast_fragment_unavailable", "No visible text to link to"));
      return false;
    }

    const collect = context.state.collect;
    if (collect && collect.lastAddedAt && Date.now() - collect.lastAddedAt < 800) {
      // The first click of this double-click already collected the plain text; the link replaces it.
      collect.parts.pop();
      collect.lastAddedAt = 0;
    }
    if (collect) {
      collect.parts.push(link);
      await copy(collect.parts.join("\n\n"), null);
    } else {
      await copy(link, null);
    }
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

  // Visible text grouped by its nearest block-level ancestor, in document order.
  function getVisibleTextBlocks(root) {
    if (!root) {
      return [];
    }
    if (root.nodeType == Node.TEXT_NODE) {
      return [root.textContent];
    }
    const blocks = [];
    let currentBlock = null;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (!String(node.textContent).trim() || !parent || !parent.getClientRects().length) {
        continue;
      }
      let block = parent;
      while (block !== root && block.parentElement && /^inline/.test(getComputedStyle(block).display)) {
        block = block.parentElement;
      }
      if (block !== currentBlock) {
        blocks.push("");
        currentBlock = block;
      }
      blocks[blocks.length - 1] += node.textContent;
    }
    return blocks;
  }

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
