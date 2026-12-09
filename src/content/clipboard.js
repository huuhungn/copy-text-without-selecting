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
      notifyCollectChange(collect);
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
      : getVisibleTextBlocks(precisionTarget.node).map(function (block) { return block.text; });
    const pageUrl = context.state.settings.cleanLinkTracking === false
      ? window.location.href
      : context.utils.stripTrackingParams(window.location.href);
    const link = window === window.top
      ? context.utils.buildTextFragmentUrl(pageUrl, blocks, getDisambiguatingContext(precisionTarget, blocks))
      : "";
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
      notifyCollectChange(collect);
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

  function notifyCollectChange(collect) {
    if (typeof collect.onChange === "function") {
      collect.onChange();
    }
  }

  function getBlockElement(node, root) {
    let block = node.nodeType == Node.TEXT_NODE ? node.parentElement : node;
    while (block && block !== root && block.parentElement && /^inline/.test(getComputedStyle(block).display)) {
      block = block.parentElement;
    }
    return block;
  }

  // Visible text grouped by its nearest block-level ancestor, in document order: [{ text, element }].
  function getVisibleTextBlocks(root) {
    if (!root) {
      return [];
    }
    if (root.nodeType == Node.TEXT_NODE) {
      return [{ text: root.textContent, element: getBlockElement(root, document.body) }];
    }
    const blocks = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (!String(node.textContent).trim() || !parent || !parent.getClientRects().length) {
        continue;
      }
      const block = getBlockElement(node, root);
      if (!blocks.length || blocks[blocks.length - 1].element !== block) {
        blocks.push({ text: "", element: block });
      }
      blocks[blocks.length - 1].text += node.textContent;
    }
    return blocks;
  }

  function collapseText(text) {
    return String(text || "").replace(/\s+/g, " ").trim();
  }

  // When a short target text appears in more than one block, the neighbouring blocks' text picks the right one.
  function getDisambiguatingContext(precisionTarget, blocks) {
    const term = blocks.length === 1 ? collapseText(blocks[0]) : "";
    if (!term || term.length > 80 || !document.body || !precisionTarget.node) {
      return null;
    }
    const pageBlocks = getVisibleTextBlocks(document.body);
    if (pageBlocks.filter(function (block) { return collapseText(block.text).indexOf(term) !== -1; }).length < 2) {
      return null;
    }
    const element = getBlockElement(precisionTarget.node, document.body);
    // Only a whole block can borrow its neighbours as context: text inside a block has other words right before it.
    const index = pageBlocks.findIndex(function (block) {
      return block.element === element && collapseText(block.text) === term;
    });
    if (index === -1) {
      return null;
    }
    return {
      prefix: index > 0 ? pageBlocks[index - 1].text : "",
      suffix: index < pageBlocks.length - 1 ? pageBlocks[index + 1].text : "",
    };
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
