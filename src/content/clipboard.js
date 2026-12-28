const { getPageAddress } = require("./page-address.js");

function createContentClipboard(context, targeting, extraction, overlay, persistence) {
  const hoverState = context.state.hoverState;

  async function copyCommand(clickedElement, source, options) {
    const precisionTarget = targeting.resolvePrecisionTarget(clickedElement, options);
    const copied = !!precisionTarget && await executePrecisionCopy(precisionTarget, source);
    if (!copied) {
      persistence.saveAnalyticsEvent({ toastKind: "status", hostname: getPageAddress().hostname });
      overlay.showStatusToast(context.t("toast_nothing_to_copy", "Nothing to copy here"));
    }
    return copied;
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
        await copy(context.utils.joinCopiedTexts(collect.parts), null);
      } catch (error) {
        collect.parts.splice(collect.parts.lastIndexOf(text), 1);
        throw error;
      }
      notifyCollectChange(collect);
      feedback.label = context.t("toast_collected", "Collected {n}").replace("{n}", String(collect.parts.length));
    } else {
      await copy(text, extraction.getHtmlContent(precisionTarget));
    }

    const isSecret = targeting.isSecretField(precisionTarget.element || precisionTarget.node);
    if (isSecret && !feedback.label) {
      feedback.label = context.t("toast_not_saved", "Not saved to history");
    }
    targeting.resetScopeState();

    overlay.showCopyFeedback(precisionTarget.rect, result, feedback);
    const analyticsEvents = [{
      type: persistence.getAnalyticsTypeForResult(result, source || "click", precisionTarget.kind == "selection"),
      hostname: getPageAddress().hostname,
      toastKind: persistence.getToastAnalyticsKind(result),
    }];
    if ((source || "click") == "shortcut") {
      analyticsEvents.push({
        type: "shortcut",
        hostname: getPageAddress().hostname,
      });
    }
    persistence.saveAnalyticsEvents(analyticsEvents);
    if (!isSecret) {
      await persistence.saveHistory(text, result, source || "click", precisionTarget.kind == "selection", copyMetadata);
    }
    return true;
  }

  // Copies a link that opens this page scrolled to the clicked text, with the text highlighted.
  async function copyTextFragmentLink(clickedElement, options) {
    const precisionTarget = targeting.resolvePrecisionTarget(clickedElement, options);
    if (!precisionTarget) {
      return false;
    }
    // A text target is one run of text inside a block; other targets may span blocks (cells, items, paragraphs).
    // The page draws a formula as glyphs, so its TeX source cannot be found there.
    const blocks = precisionTarget.kind == "text"
      ? [extraction.getText(precisionTarget)].filter(function () { return !extraction.getEnclosingFormula(precisionTarget.node); })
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
      await copy(context.utils.joinCopiedTexts(collect.parts), null);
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

  // Matches what Chrome counts as visible text when it searches a text fragment (visibility:hidden is skipped).
  function isVisibleTextParent(element) {
    if (typeof element.checkVisibility === "function") {
      return element.checkVisibility({ visibilityProperty: true });
    }
    return element.getClientRects().length > 0 && getComputedStyle(element).visibility === "visible";
  }

  // Visible text in document order, one entry per block-level ancestor and per line inside it: [{ text, element }].
  // A <br> starts a new entry because Chrome does not match a fragment term across a line break.
  function getVisibleTextBlocks(root) {
    if (!root) {
      return [];
    }
    if (root.nodeType == Node.TEXT_NODE) {
      return [{ text: root.textContent, element: getBlockElement(root, document.body) }];
    }
    const blocks = [];
    let lineBreak = false;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeType == Node.ELEMENT_NODE) {
        lineBreak = lineBreak || node.tagName == "BR";
        continue;
      }
      const parent = node.parentElement;
      // The content of a text area is not text of the page, and it can be a secret.
      if (!parent || /^textarea$/i.test(parent.nodeName) || !isVisibleTextParent(parent)) {
        continue;
      }
      const block = getBlockElement(node, root);
      const last = blocks[blocks.length - 1];
      const sameLine = last && last.element === block && !lineBreak;
      if (!String(node.textContent).trim()) {
        // Whitespace between inline elements still separates their words.
        if (sameLine) {
          last.text += " ";
        }
        continue;
      }
      if (!sameLine) {
        blocks.push({ text: "", element: block });
      }
      lineBreak = false;
      blocks[blocks.length - 1].text += node.textContent;
    }
    return blocks.filter(function (block) { return block.text.trim(); });
  }

  function collapseText(text) {
    // Copied text has no invisible characters, so the page text it is compared with must not either.
    return String(text || "").replace(/[\u00AD\u200B\uFEFF]/g, "").replace(/\s+/g, " ").trim();
  }

  // When a short target text also appears earlier on the page, the neighbouring blocks' text picks the clicked copy.
  // Chrome matches fragments case-insensitively, so the search here is case-insensitive too.
  function getDisambiguatingContext(precisionTarget, blocks) {
    const term = blocks.length === 1 ? collapseText(blocks[0]).toLowerCase() : "";
    if (!term || term.length > 80 || !document.body || !precisionTarget.node) {
      return null;
    }
    // Cheap check first, so a unique text never walks the whole page.
    const pageText = collapseText(document.body.textContent).toLowerCase();
    const first = pageText.indexOf(term);
    if (first === -1 || pageText.indexOf(term, first + 1) === -1) {
      return null;
    }
    const pageBlocks = getVisibleTextBlocks(document.body);
    const element = getBlockElement(precisionTarget.node, document.body);
    // Only a whole line can borrow its neighbours as context: text inside a line has other words right before it.
    const index = pageBlocks.findIndex(function (block) {
      return block.element === element && collapseText(block.text).toLowerCase() === term;
    });
    const firstMatch = pageBlocks.findIndex(function (block) {
      return collapseText(block.text).toLowerCase().indexOf(term) !== -1;
    });
    // The first match opens without help; context could only make that link miss.
    if (index === -1 || index === firstMatch) {
      return null;
    }
    const before = pageBlocks[index - 1];
    const after = pageBlocks[index + 1];
    return {
      prefix: before && before.element !== element ? before.text : "",
      suffix: after && after.element !== element ? after.text : "",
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
    // Chrome logs an error for every call that the policy of the page blocks.
    const isBlocked = !!document.featurePolicy && !document.featurePolicy.allowsFeature("clipboard-write");
    if (!isBlocked && htmlContent && navigator.clipboard && typeof navigator.clipboard.write === "function" && typeof ClipboardItem !== "undefined") {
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

    if (!isBlocked && navigator.clipboard && typeof navigator.clipboard.writeText == "function") {
      try {
        await navigator.clipboard.writeText(text);
        return;
      } catch (error) {
        console.warn("Clipboard writeText failed, using fallback copy.", error);
      }
    }

    if (writeThroughCopyEvent(text, htmlContent)) {
      return;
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

  // For pages without the Clipboard API (plain http, or blocked by policy). Unlike the text area below it keeps the
  // rich text and the page's focus and selection, and it works while a modal dialog makes the page inert.
  function writeThroughCopyEvent(text, htmlContent) {
    let written = false;
    function fillClipboard(event) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.type === "copy") {
        event.clipboardData.setData("text/plain", text);
        if (htmlContent) {
          event.clipboardData.setData("text/html", htmlContent);
        }
        written = true;
      }
    }

    // Canceling beforecopy enables the command without a selection.
    window.addEventListener("beforecopy", fillClipboard, true);
    window.addEventListener("copy", fillClipboard, true);
    context.state.suppressNativeCopyTracking = true;
    try {
      return document.execCommand("copy") && written;
    } finally {
      context.state.suppressNativeCopyTracking = false;
      window.removeEventListener("beforecopy", fillClipboard, true);
      window.removeEventListener("copy", fillClipboard, true);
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
