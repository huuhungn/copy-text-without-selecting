function createContentExtraction(context, targeting) {
  const ACTION_SELECTOR = "button, [role='button'], [role='menuitem']";
  const CONTROL_SELECTOR = "input, textarea, select";
  const LINK_SELECTOR = "a[href]";
  const FORMULA_SELECTOR = ".katex, mjx-container";
  // A line of a Monaco or Ace viewer; a wrapped Ace line is a group of them. CodeMirror 5 draws each line as a <pre>.
  const EDITOR_LINE_SELECTOR = ".monaco-editor .view-line, .ace_line_group, .ace_text-layer > .ace_line";
  const MAX_ACCESSIBLE_LABEL_LENGTH = 500;
  // Line numbers and copy buttons that highlighters put inside a code block.
  const CODE_EXTRAS_SELECTOR = [
    "button", "[role='button']", ".line-numbers:not(pre, code)", ".line-numbers-rows", ".line-number", ".lineno", ".linenos",
    ".linenumber", ".react-syntax-highlighter-line-number", ".hljs-ln-numbers", ".gutter", ".rouge-gutter", ".blob-num",
  ].join(", ");
  // The combining mark for each accent MathML draws over a letter; a brace adds nothing to the text.
  const MATH_ACCENTS = {
    "\u2192": "\u20D7", "^": "\u0302", "\u02C6": "\u0302", "\u00AF": "\u0304", "\u2015": "\u0305", "\u203E": "\u0305",
    "~": "\u0303", "\u02DC": "\u0303", "\u02D9": "\u0307", "\u00A8": "\u0308", "\u23DE": "", "\u23DF": "",
  };
  const SAFE_HTML_TAGS = new Set([
    "A", "B", "BLOCKQUOTE", "BR", "CODE", "DEL", "EM", "H1", "H2", "H3", "H4", "H5", "H6",
    "I", "LI", "OL", "P", "PRE", "S", "SPAN", "STRONG", "SUB", "SUP", "TABLE", "TBODY", "TD",
    "TFOOT", "TH", "THEAD", "TR", "U", "UL",
  ]);
  const DROP_HTML_TAGS = new Set([
    "BASE", "BUTTON", "EMBED", "FORM", "FRAME", "FRAMESET", "IFRAME", "INPUT", "LINK", "MATH", "META",
    "OBJECT", "SCRIPT", "SELECT", "STYLE", "SVG", "TEMPLATE", "TEXTAREA",
  ]);
  const SAFE_GLOBAL_HTML_ATTRIBUTES = new Set(["dir", "lang", "title"]);
  const SAFE_TAG_HTML_ATTRIBUTES = {
    A: new Set(["href"]),
    LI: new Set(["value"]),
    OL: new Set(["start"]),
    TD: new Set(["colspan", "rowspan"]),
    TH: new Set(["colspan", "rowspan"]),
  };

  function getText(target) {
    const extractionContext = resolveExtractionContext(target);
    if (!extractionContext) {
      return "";
    }

    let raw;
    switch (extractionContext.kind) {
      case "selection": {
        const formulaRange = getFormulaRange(extractionContext.range);
        return formulaRange ? getRangeLines(formulaRange) : cleanText(extractionContext.text).trim();
      }
      case "scope":
        return finishLines(extractionContext.text || collectVisibleLines(extractionContext.node));
      case "table":
        return sanitizeTableText(extractTableAsTsv(extractionContext.table));
      case "code":
        return extractCodeText(extractionContext.container);
      case "list":
        return cleanText(extractListAsText(extractionContext.container) || collectVisibleLines(extractionContext.container)).trim();
      case "image":
        raw = getImageText(extractionContext.element);
        break;
      case "link":
        raw = getLinkCopyPayload(extractionContext.anchor).text;
        break;
      case "action":
        raw = extractionContext.label || "";
        break;
      case "control":
        return getPlainText(extractionContext.element).trim();
      default:
        return finishLines(collectVisibleLines(extractionContext.node));
    }

    return sanitizeText(raw);
  }

  function resolveExtractionContext(target) {
    if (!target) {
      return null;
    }

    if (target.kind == "selection" || target.kind == "scope") {
      return target;
    }

    const node = target.node || target.element || targeting.getElementNode(target);
    const element = targeting.getElementNode(node);
    if (!element) {
      return null;
    }

    const semanticElement = getClosestSemanticElement(element);
    if (semanticElement && semanticElement.matches(ACTION_SELECTOR)) {
      const accessibleLabel = getAccessibleActionLabel(semanticElement);
      return {
        kind: "action",
        element: semanticElement,
        label: accessibleLabel.text,
        labelSource: accessibleLabel.source,
      };
    }

    if (semanticElement && semanticElement.matches(CONTROL_SELECTOR)) {
      return { kind: "control", element: semanticElement };
    }

    if (semanticElement && semanticElement.matches(LINK_SELECTOR)) {
      return { kind: "link", anchor: semanticElement };
    }

    if (element.nodeName.toUpperCase() == "IMG") {
      return { kind: "image", element: element };
    }

    const codeContainer = getClosestCodeContainer(element);
    const table = getClosestMatchingElement(element, "table");
    // Highlighters lay out line numbers with a table around or inside the code block.
    if (table && !getClosestMatchingElement(codeContainer, "pre")) {
      return { kind: "table", table: table };
    }

    if (codeContainer) {
      return { kind: "code", container: codeContainer };
    }

    const listContainer = getClosestMatchingElement(element, "ul, ol");
    if (listContainer) {
      return { kind: "list", container: listContainer };
    }

    return { kind: "text", node: getEnclosingFormula(element) || node };
  }

  function getClosestSemanticElement(node) {
    const element = targeting.getElementNode(node);
    return getClosestMatchingElement(element, ACTION_SELECTOR + ", " + CONTROL_SELECTOR + ", " + LINK_SELECTOR);
  }

  function getClosestMatchingElement(element, selector) {
    let current = element;
    while (current) {
      if (typeof current.matches == "function" && current.matches(selector)) {
        return current;
      }
      current = getComposedParentElement(current);
    }
    return null;
  }

  function getClosestCodeContainer(element) {
    const container = getClosestMatchingElement(element, "pre, code, " + EDITOR_LINE_SELECTOR);
    const block = getClosestMatchingElement(container, "pre");
    // Some highlighters wrap every line of the block in its own <code>.
    const isSplit = block && block.querySelectorAll("code").length > 1 && Array.from(block.childNodes).every(function (child) {
      return child.nodeType !== Node.TEXT_NODE || !child.textContent.trim();
    });
    return isSplit ? block : container;
  }

  function getComposedParentElement(element) {
    if (!element) {
      return null;
    }
    if (element.assignedSlot) {
      return element.assignedSlot;
    }
    if (element.parentElement) {
      return element.parentElement;
    }
    const root = typeof element.getRootNode == "function" ? element.getRootNode() : null;
    return root && root.host && root.host.nodeType == Node.ELEMENT_NODE ? root.host : null;
  }

  function getAccessibleActionLabel(element) {
    return getAccessibleElementLabel(element);
  }

  // Labels can be hidden on purpose, so this reads hidden text too.
  function getTextOutsideTextAreas(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      return node.textContent;
    }
    return node.nodeType === Node.ELEMENT_NODE && !/^textarea$/i.test(node.nodeName)
      ? Array.from(node.childNodes).map(getTextOutsideTextAreas).join("")
      : "";
  }

  function getAccessibleElementLabel(element) {
    if (!element) {
      return { text: "", source: "" };
    }

    const labelledBy = String(element.getAttribute("aria-labelledby") || "").trim();
    if (labelledBy) {
      const labelledText = labelledBy.split(/\s+/).map(function (id) {
        const root = typeof element.getRootNode == "function" ? element.getRootNode() : null;
        const labelledElement = root && typeof root.getElementById == "function" ? root.getElementById(id) : null;
        return labelledElement ? getTextOutsideTextAreas(labelledElement) : "";
      }).join(" ");
      const normalizedLabelledText = normalizeAccessibleLabel(labelledText);
      if (normalizedLabelledText) {
        return { text: normalizedLabelledText, source: "aria-labelledby" };
      }
    }

    const ariaLabel = normalizeAccessibleLabel(element.getAttribute("aria-label"));
    if (ariaLabel) {
      return { text: ariaLabel, source: "aria-label" };
    }

    const visibleText = normalizeAccessibleLabel(collectVisibleText(element));
    if (visibleText) {
      return { text: visibleText, source: "text" };
    }

    const title = normalizeAccessibleLabel(element.getAttribute("title"));
    if (title) {
      return { text: title, source: "title" };
    }

    return { text: "", source: "" };
  }

  function getAccessibleLinkLabel(anchor) {
    return getAccessibleElementLabel(anchor);
  }

  function getEffectiveLinkCopyFormat() {
    return context.utils.normalizeLinkCopyFormat(context.state.settings.linkCopyFormat);
  }

  function formatLinkText(anchor) {
    return getLinkCopyPayload(anchor).text;
  }

  function getLinkCopyPayload(anchor) {
    const rawHref = getLinkHref(anchor);
    const href = context.state.settings.cleanLinkTracking === false ? rawHref : context.utils.stripTrackingParams(rawHref);
    const accessibleLabel = getAccessibleLinkLabel(anchor).text;
    if (!isSafeLinkHref(href)) {
      return {
        text: accessibleLabel,
        html: escapeHtmlText(accessibleLabel),
      };
    }

    const label = accessibleLabel || href;
    switch (getEffectiveLinkCopyFormat()) {
      case "text":
        return { text: label, html: escapeHtmlText(label) };
      case "url":
        return { text: href, html: escapeHtmlText(href) };
      default:
        return {
          text: "[" + escapeLinkLabel(anchor, label) + "](" + escapeMarkdownDestination(href) + ")",
          html: '<a href="' + escapeHtmlAttribute(href) + '">' + escapeHtmlText(label) + "</a>",
        };
    }
  }

  function getLinkHref(anchor) {
    const href = anchor && anchor.href;
    // An SVG link exposes an SVGAnimatedString instead of a resolved URL.
    if (href && typeof href === "object") {
      try {
        return new URL(href.baseVal, document.baseURI).href;
      } catch (error) {
        return "";
      }
    }
    return String(href || "");
  }

  function isSafeLinkHref(href) {
    try {
      return ["http:", "https:", "mailto:", "tel:"].includes(new URL(href, document.baseURI).protocol.toLowerCase());
    } catch (error) {
      return false;
    }
  }

  // A backslash or an underscore inside a formula is TeX, not Markdown.
  function escapeLinkLabel(anchor, label) {
    let rest = label;
    let escaped = "";
    Array.from(anchor.querySelectorAll ? anchor.querySelectorAll(FORMULA_SELECTOR) : []).forEach(function (formula) {
      const tex = getTexSource(formula).replace(/\s+/g, " ");
      const index = tex ? rest.indexOf(tex) : -1;
      // An unpaired bracket would end the label early.
      if (index >= 0 && hasPairedBrackets(tex)) {
        escaped += escapeMarkdownLabel(rest.slice(0, index)) + tex;
        rest = rest.slice(index + tex.length);
      }
    });
    return escaped + escapeMarkdownLabel(rest);
  }

  function hasPairedBrackets(value) {
    let depth = 0;
    for (const character of value) {
      depth += character === "[" ? 1 : character === "]" ? -1 : 0;
      if (depth < 0) {
        return false;
      }
    }
    return depth === 0;
  }

  function escapeMarkdownLabel(value) {
    return String(value || "").replace(/([\\`*_[\]<>])/g, "\\$1");
  }

  // Percent-encoding, unlike a backslash, also keeps the URL valid when it is cut out of the Markdown.
  function escapeMarkdownDestination(value) {
    return String(value || "").replace(/\\/g, "%5C").replace(/\(/g, "%28").replace(/\)/g, "%29");
  }

  function getCopyMetadata(target) {
    if (!target || !target.kind) {
      return {};
    }

    const metadata = { targetKind: target.kind };
    if (target.kind === "link") {
      metadata.copyFormat = getEffectiveLinkCopyFormat();
    }
    return metadata;
  }
  function normalizeAccessibleLabel(value) {
    return sanitizeText(value).replace(/\s+/g, " ").slice(0, MAX_ACCESSIBLE_LABEL_LENGTH).trim();
  }

  function getExtractionNode(node) {
    const element = targeting.getElementNode(node);
    if (!element) {
      return null;
    }
    return element;
  }

  function getImageText(node) {
    const source = node.currentSrc || node.src || "";
    const alternative = node.getAttribute("alt") || "";
    // An inline data: image is usually a lazy-loading placeholder; its description says more.
    return /^data:/i.test(source) ? alternative || source : source || alternative;
  }

  // Visible text on one line, for labels, cells and list items.
  function collectVisibleText(node, options) {
    return collectVisibleLines(node, options).replace(/\s+/g, " ").trim();
  }

  // Visible text the way the page lays it out: blocks and <br> start a new line, inline markup adds nothing.
  // options.skip(element) leaves an element out; options.slices limits the text to parts of some text nodes;
  // options.asSelected reads those slices the way the browser copies a selection.
  function collectVisibleLines(node, options) {
    if (!node || !((options && options.asSelected) || targeting.isNodeVisible(node))) {
      return "";
    }
    const writer = createLineWriter();
    const parentStyle = getStyle(targeting.getElementNode(node));
    const slices = options && options.slices && new Map(options.slices.map(function (slice) { return [slice.node, slice]; }));
    writeComposedText(node, parentStyle, writer, Object.assign({}, options, { slices: slices }));
    return writer.getText();
  }

  // Stops at the first visible word, so pointing at a big container stays cheap.
  function hasVisibleText(node) {
    return targeting.isNodeVisible(node) && hasComposedText(node);
  }

  function hasComposedText(node) {
    if (node.nodeType == Node.TEXT_NODE) {
      return !!cleanText(node.textContent).trim();
    }
    if (node.nodeType != Node.ELEMENT_NODE || !targeting.isElementShown(node, getStyle(node))) {
      return false;
    }
    if (/^(IMG|INPUT|TEXTAREA)$/i.test(node.nodeName)) {
      return !!String(node.getAttribute("alt") || "").trim();
    }
    return getComposedChildren(node).some(hasComposedText);
  }

  function getStyle(element) {
    return element && window.getComputedStyle ? window.getComputedStyle(element) : null;
  }

  function createLineWriter() {
    let text = "";
    let endsWithSpace = false;
    let breaks = 0;
    let tabs = 0;
    let space = false;
    let lineBreaks = 0;

    function write(value) {
      if (!value) {
        return;
      }
      if (text && (breaks || tabs)) {
        text += "\n".repeat(breaks) + "\t".repeat(tabs);
      } else if (text && space && !endsWithSpace) {
        text += " ";
      }
      breaks = 0;
      tabs = 0;
      space = false;
      text += value;
      endsWithSpace = /\s/.test(value[value.length - 1]);
    }

    return {
      isEmptySince: function (mark) { return mark === text.length + ":" + breaks; },
      mark: function () { return text.length + ":" + breaks; },
      write: write,
      writeCollapsed: function (value) {
        const collapsed = value.replace(/\s+/g, " ");
        space = space || collapsed.startsWith(" ");
        write(collapsed.trim());
        space = space || collapsed.endsWith(" ");
      },
      newLine: function () { breaks += 1; lineBreaks += 1; },
      // A block at the start of a table cell stays on the line of the cell.
      startBlock: function (count) { breaks = tabs ? breaks : Math.max(breaks, count); },
      startRow: function () {
        tabs = 0;
        breaks = Math.max(breaks, 1);
        return { length: text.length, breaks: breaks, lineBreaks: lineBreaks };
      },
      // An empty last cell must not pull the next text into the table, and a blank code line keeps its line.
      endRow: function (row) {
        const isBlankLine = text.length === row.length && lineBreaks > row.lineBreaks;
        tabs = 0;
        breaks = isBlankLine ? row.breaks + 1 : Math.max(breaks, 1);
      },
      startCell: function () { return { length: text.length, breaks: breaks, tabs: tabs }; },
      endCell: function (cell, hasNext) {
        const isEmpty = text.length === cell.length;
        breaks = isEmpty ? cell.breaks : 0;
        tabs = (isEmpty ? cell.tabs : 0) + (hasNext ? 1 : 0);
      },
      addSpace: function () { space = true; },
      getText: function () { return text; },
    };
  }

  function getTextBoundary(element, style) {
    const display = style ? style.display : "";
    if (/^(title|desc)$/.test(element.nodeName)) {
      // An SVG description (lower-case name) is a label of its own.
      return "space";
    }
    if (!display || /^(inline|contents|ruby|ruby-base|math)$/.test(display)) {
      return "";
    }
    const isFloating = /^(left|right)$/.test(style.float);
    if (!isFloating && !/^(inline-|table-cell$|ruby-text)/.test(display)) {
      return "block";
    }
    // A drop cap, or a heading animated letter by letter, is still one word.
    const isWordPart = isSingleLetter(element) && (isFloating || (/^inline-/.test(display)
      && (isSingleLetter(element.previousElementSibling) || isSingleLetter(element.nextElementSibling))));
    return isWordPart ? "" : "space";
  }

  function isSingleLetter(element) {
    return !!element && /^\s*\p{L}\s*$/u.test(element.textContent);
  }

  function writeBoundary(element, style, writer, options) {
    const boundary = getTextBoundary(element, style);
    if (boundary === "block") {
      writer.startBlock(element.nodeName.toUpperCase() === "P" ? 2 : 1);
    } else if (boundary && !isPreformatted(style) && !isLeftOut(style, options)) {
      writer.addSpace();
    }
  }

  function isPreformatted(style) {
    return !!style && /^(pre|pre-wrap|pre-line|break-spaces)$/.test(style.whiteSpace);
  }

  // The browser leaves such text out of a selection, but its children can be visible or selectable again.
  function isLeftOut(style, options) {
    return !!options.asSelected && (style.userSelect === "none" || style.visibility !== "visible");
  }

  function writeTextNode(node, parentStyle, writer, options) {
    let value = String(node.textContent || "");
    if (isLeftOut(parentStyle, options)) {
      return;
    }
    if (options.slices) {
      const slice = options.slices.get(node);
      value = slice ? value.slice(slice.startOffset, slice.endOffset) : "";
    }
    value = cleanText(value);
    if (!value.trim() && node.parentNode && /^(TABLE|THEAD|TBODY|TFOOT|TR)$/i.test(node.parentNode.nodeName)) {
      // The page never shows the source whitespace between rows and cells, but cells stay apart.
      writer.addSpace();
      return;
    }
    if (!isPreformatted(parentStyle)) {
      writer.writeCollapsed(value);
      return;
    }
    if (!value.trim() && isBetweenBlocks(node)) {
      // The source line break between two block-level lines would double the break they already make.
      return;
    }
    value.split(/\r?\n/).forEach(function (line, index) {
      if (index) {
        writer.newLine();
      }
      if (parentStyle.whiteSpace === "pre-line") {
        writer.writeCollapsed(line);
      } else {
        writer.write(line);
      }
    });
  }

  function isBetweenBlocks(node) {
    const siblings = [node.previousElementSibling, node.nextElementSibling].filter(Boolean);
    return siblings.length > 0 && siblings.every(function (sibling) {
      return getTextBoundary(sibling, getStyle(sibling)) === "block";
    });
  }

  // The caller has checked that the node's ancestors are visible.
  function writeComposedText(node, parentStyle, writer, options) {
    if (node.nodeType == Node.TEXT_NODE) {
      writeTextNode(node, parentStyle, writer, options);
      return;
    }
    if (node.nodeType != Node.ELEMENT_NODE) {
      return;
    }
    const style = getStyle(node);
    const tagName = node.nodeName.toUpperCase();
    const cell = options.asSelected && /^T[DH]$/.test(tagName) && style.display !== "none" ? writer.startCell() : null;
    const isShown = options.asSelected ? style.display !== "none" : targeting.isElementShown(node, style);
    if (!isShown || isFormulaTwin(node) || (options.skip && options.skip(node))) {
      return;
    }

    const tex = getTexSource(node);
    if (tex) {
      // A sentence takes the whole formula when it holds any of its text.
      if (!options.slices || (isFormulaTaken(node, options) && !isLeftOut(style, options))) {
        // KaTeX wraps a displayed formula in a block; for MathJax the formula itself is the block.
        const isBlock = getTextBoundary(node, style) === "block";
        if (isBlock) {
          writeBoundary(node, style, writer, options);
        }
        writer.write(tex);
        if (isBlock) {
          writeBoundary(node, style, writer, options);
        }
      }
      return;
    }

    if (tagName === "BR") {
      if (!isLeftOut(style, options)) {
        writer.newLine();
      }
      return;
    }
    if (tagName === "IMG" || (tagName === "INPUT" && String(node.type || "").toLowerCase() === "image")) {
      const alternative = options.slices ? "" : String(node.getAttribute("alt") || "").trim();
      if (alternative) {
        // An emoji drawn as an image belongs to the word next to it; any other image is a word of its own.
        writer.writeCollapsed(/^[\p{Extended_Pictographic}\p{Regional_Indicator}]/u.test(alternative) ? alternative : " " + alternative + " ");
      }
      return;
    }
    if (tagName === "SELECT") {
      if (!options.slices) {
        writer.writeCollapsed(" " + getPlainText(node) + " ");
      }
      return;
    }

    const row = options.asSelected && tagName === "TR" ? writer.startRow() : null;
    // A hidden tooltip floats over the line, so it must not break it.
    const aside = isLeftOut(style, options) && /^(absolute|fixed)$/.test(style.position) ? writer.startCell() : null;
    writeBoundary(node, style, writer, options);
    const start = writer.mark();
    // Like other fields, a text area adds nothing to the text around it: it can hold a secret, or an old value.
    (tagName === "TEXTAREA" ? [] : getComposedChildren(node)).forEach(function (child) {
      writeComposedText(child, style, writer, options);
    });
    if (options.keepEmptyLines && writer.isEmptySince(start) && getTextBoundary(node, style) === "block") {
      writer.newLine();
    }
    if (row) {
      writer.endRow(row);
    }
    writeBoundary(node, style, writer, options);
    if (aside && writer.getText().length === aside.length) {
      writer.endCell(aside, false);
    }
    if (cell) {
      // Like the browser, give an unselectable column, such as line numbers, no place of its own.
      const isDropped = style.userSelect === "none" && writer.getText().length === cell.length;
      writer.endCell(cell, !isDropped && !!node.nextElementSibling);
    }
  }

  function isFormulaTaken(formula, options) {
    if (hasSlice(formula, options.slices)) {
      return true;
    }
    // A formula that is only a drawing has no text of its own to be part of a slice.
    if (options.range) {
      return !formula.textContent.trim() && options.range.intersectsNode(formula);
    }
    if (targeting.getVisibleTextNodes(formula).length) {
      return false;
    }
    const anchor = targeting.getFormulaAnchor(formula);
    const slice = anchor && options.slices.get(anchor.node);
    return !!slice && slice.startOffset <= anchor.offset && anchor.offset <= slice.endOffset;
  }

  function hasSlice(node, slices) {
    return slices.has(node) || Array.from(node.childNodes || []).some(function (child) { return hasSlice(child, slices); });
  }

  // KaTeX and MathJax draw a formula as glyphs or paths; only the TeX source they keep beside it holds the meaning.
  // MathML that comes without TeX is written out on one line instead.
  function getTexSource(element) {
    if (element.nodeName === "math") {
      return mathToText(element);
    }
    const isMathJax = element.nodeName.toUpperCase() === "MJX-CONTAINER";
    if (!isMathJax && (!element.classList || !element.classList.contains("katex"))) {
      return "";
    }
    const annotation = element.querySelector('annotation[encoding="application/x-tex"]');
    const tex = annotation ? annotation.textContent.trim() : isMathJax ? getMathJaxSource(element) : "";
    if (!tex) {
      // MathJax 3 keeps no TeX in the page, only the MathML it keeps for screen readers.
      const math = isMathJax && element.querySelector("mjx-assistive-mml > math");
      return math ? mathToText(math) : "";
    }
    const parent = element.parentElement;
    const isDisplay = isMathJax
      ? element.getAttribute("display") === "true"
      : parent && parent.classList && parent.classList.contains("katex-display");
    const delimiter = isDisplay ? "$$" : "$";
    return delimiter + tex + delimiter;
  }

  // U+2061 to U+2064 are invisible operators; the first one stands between a function and what it is applied to.
  function mathToText(math) {
    return linearMath(math).replace(/\u2061(?=\()|[\u2062-\u2064]/g, "").replace(/\u2061/g, " ").trim();
  }

  // Elements it does not know give the text of their children.
  function linearMath(node) {
    const name = node.localName;
    if (/^(annotation|annotation-xml|mphantom)$/.test(name)) {
      return "";
    }
    const children = Array.from(node.children);
    if (!children.length) {
      return name === "mtext" ? node.textContent : node.textContent.trim();
    }
    const parts = children.map(linearMath);
    // A part of several characters is bracketed, unless it is a single token or already stands between brackets.
    const group = function (index) {
      const part = parts[index] || "";
      return part.length > 1 && children[index].children.length && !isFencedMath(children[index]) ? "(" + part + ")" : part;
    };
    // A letter or digit after a script or a fraction is kept out of it: x^n y, not x^ny. An accent is no script.
    const join = function () {
      return parts.reduce(function (text, part, index) {
        const isAfterScript = index && /^(mfrac|msub|msup|msubsup|munder|mover|munderover)$/.test(children[index - 1].localName);
        return text + (isAfterScript && !/\p{M}$/u.test(text) && /^[\p{L}\p{N}]/u.test(part) ? " " : "") + part;
      }, "");
    };
    // In a table of aligned equations the cells are halves of one equation.
    const isAligned = function (table) { return /^right left/.test(table.getAttribute("columnalign") || ""); };

    switch (name) {
      // A fraction without a line is a binomial coefficient.
      case "mfrac": return node.getAttribute("linethickness") === "0" ? parts.join(" ") : group(0) + "/" + group(1);
      case "msqrt": return "\u221A(" + join() + ")";
      case "mroot": return "\u221A[" + parts[1] + "](" + parts[0] + ")";
      case "msub": return group(0) + "_" + group(1);
      // A prime is written without the caret.
      case "msup": return group(0) + (/^[\u2032-\u2034\u2057']+$/.test(parts[1]) ? parts[1] : "^" + group(1));
      case "msubsup":
      case "munderover": return group(0) + "_" + group(1) + "^" + group(2);
      case "munder":
      case "mover": {
        const mark = MATH_ACCENTS[parts[1]];
        if (mark === undefined) {
          return group(0) + (name === "mover" ? "^" : "_") + group(1);
        }
        // The same line under a letter underlines it.
        const combining = name === "munder" && mark === "\u0305" ? "\u0332" : mark;
        return Array.from(parts[0], function (character) { return character + combining; }).join("");
      }
      case "mfenced": {
        const attribute = function (key, fallback) { return node.hasAttribute(key) ? node.getAttribute(key) : fallback; };
        return attribute("open", "(") + parts.join(attribute("separators", ",").trim().charAt(0)) + attribute("close", ")");
      }
      case "mtable": return parts.join(isAligned(node) ? "\n" : "; ");
      case "mtr": return parts.join(isAligned(node.parentElement) ? "" : ", ");
      // The first cell is the number of the equation.
      case "mlabeledtr": return parts.slice(1).join(isAligned(node.parentElement) ? "" : ", ") + " " + parts[0];
      default: return join();
    }
  }

  function isFencedMath(node) {
    const first = node.firstElementChild;
    const last = node.lastElementChild;
    return node.localName === "mfenced" || (!!first && first.localName === "mo" && last.localName === "mo"
      && /^[([{\u27E8|\u2016]$/.test(first.textContent) && /^[)\]}\u27E9|\u2016]$/.test(last.textContent));
  }

  // Wikipedia puts a copy of the formula for screen readers in front of the drawing, out of sight.
  function isFormulaTwin(element) {
    const next = element.nextElementSibling;
    // Only a drawing with a TeX source replaces that copy; without one the copy is all the text there is.
    return !!next && next.nodeName.toUpperCase() === "MJX-CONTAINER" && !!element.querySelector(":scope > math")
      && !!(next.querySelector('annotation[encoding="application/x-tex"]') || getMathJaxSource(next));
  }

  // MathJax 4 puts the source on the drawing of the whole formula; Wikipedia keeps it in its own data attribute.
  function getMathJaxSource(element) {
    const drawing = element.querySelector("[data-mml-node='math'], mjx-math");
    if (!drawing) {
      return "";
    }
    try {
      return (drawing.getAttribute("data-latex") || JSON.parse(drawing.getAttribute("data-mw")).body.extsrc).trim();
    } catch (error) {
      return "";
    }
  }

  // A selection that touches a KaTeX formula takes the whole formula, so its TeX source can replace the glyphs.
  // Returns null for any other selection, which is then copied as the browser reads it.
  function getFormulaRange(range) {
    if (!range || !range.commonAncestorContainer) {
      return null;
    }
    const start = getEnclosingFormula(range.startContainer);
    const end = getEnclosingFormula(range.endContainer);
    const root = targeting.getElementNode(range.commonAncestorContainer);
    if (!start && !end && !Array.from(root ? root.querySelectorAll(FORMULA_SELECTOR) : []).some(function (formula) {
      return range.intersectsNode(formula) && getTexSource(formula);
    })) {
      return null;
    }
    const whole = range.cloneRange();
    if (start) {
      whole.setStartBefore(start);
    }
    if (end) {
      whole.setEndAfter(end);
    }
    return whole;
  }

  function getEnclosingFormula(node) {
    const formula = getClosestMatchingElement(targeting.getElementNode(node), FORMULA_SELECTOR);
    return formula && getTexSource(formula) ? getClosestMatchingElement(formula, ".katex-display") || formula : null;
  }

  function getRangeLines(range) {
    const root = targeting.getElementNode(range.commonAncestorContainer);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const slices = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (range.intersectsNode(node)) {
        slices.push({
          node: node,
          startOffset: node === range.startContainer ? range.startOffset : 0,
          endOffset: node === range.endContainer ? range.endOffset : node.textContent.length,
        });
      }
    }
    return cleanText(collectVisibleLines(root, { slices: slices, range: range, asSelected: true })).trim();
  }

  function getComposedChildren(node) {
    if (node.nodeName.toUpperCase() === "SLOT" && typeof node.assignedNodes == "function") {
      const assignedNodes = node.assignedNodes({ flatten: true });
      if (assignedNodes.length) {
        return assignedNodes;
      }
    }
    return Array.from((node.shadowRoot || node).childNodes || []);
  }

  function extractTableAsTsv(table) {
    const rows = Array.from(table.rows || []).filter(targeting.isNodeVisible);
    const grid = rows.map(function () { return []; });
    rows.forEach(function (row, rowIndex) {
      let column = 0;
      Array.from(row.cells || []).filter(function (cell) {
        // An invisible cell still takes up its column; it is copied as a blank one.
        return getStyle(cell).display !== "none";
      }).forEach(function (cell) {
        while (grid[rowIndex][column] !== undefined) {
          column += 1;
        }
        // A merged cell keeps its text in its first position and leaves the others blank, so columns stay aligned.
        // rowspan="0" means "to the end of the section".
        for (let down = 0; down < (cell.rowSpan || rows.length); down += 1) {
          const spannedRow = rows[rowIndex + down];
          if (!spannedRow || spannedRow.parentNode !== row.parentNode) {
            break;
          }
          for (let across = 0; across < cell.colSpan; across += 1) {
            grid[rowIndex + down][column + across] = "";
          }
        }
        grid[rowIndex][column] = collectVisibleText(cell);
        column += cell.colSpan;
      });
    });
    return grid.map(function (cells) {
      return Array.from(cells, function (cell) { return cell || ""; }).join("\t").replace(/\t+$/, "");
    }).filter(Boolean).join("\n");
  }

  function extractCodeText(container) {
    // An editor line holds exactly its code. It is read as it stands: Monaco writes spaces as no-break spaces in a line
    // that is not preformatted, and Ace splits a wrapped line into rows that must not become lines of their own.
    if (container.matches && container.matches(EDITOR_LINE_SELECTOR)) {
      const rows = container.matches(".ace_line_group") ? Array.from(container.children) : [container];
      return cleanText(rows.map(function (row, index) {
        // Each continuation row starts with a text node of its own that only indents it.
        const indent = index && row.firstChild && row.firstChild.nodeType === Node.TEXT_NODE ? row.firstChild.textContent.length : 0;
        return row.textContent.slice(indent);
      }).join("")).replace(/\s+$/, "");
    }
    // Prompts and line numbers are often marked unselectable; that says nothing when all of the code is.
    return readCode(container, isUnselectable) || readCode(container, function () { return false; });
  }

  function readCode(container, isExtra) {
    const lines = collectVisibleLines(container, {
      keepEmptyLines: true,
      skip: function (element) {
        return element !== container && (element.matches(CODE_EXTRAS_SELECTOR) || isExtra(element));
      },
    });
    // Keep the indentation of the first line.
    return cleanText(lines).replace(/^(\r?\n)+|\s+$/g, "");
  }

  function isCodeExtra(element) {
    return element.matches(CODE_EXTRAS_SELECTOR) && !!element.closest("pre");
  }

  function isUnselectable(element) {
    const style = getStyle(element);
    return !!style && style.userSelect === "none";
  }

  function extractListAsText(container) {
    const isOrdered = container.nodeName.toUpperCase() === "OL";
    const items = Array.from(container.children).filter(function (child) {
      return child.nodeName.toUpperCase() === "LI" && targeting.isNodeVisible(child);
    });
    const step = container.reversed ? -1 : 1;
    let number = container.reversed && !container.hasAttribute("start") ? items.length : container.start;

    return items.map(function (li) {
      if (isOrdered && li.hasAttribute("value")) {
        number = li.value;
      }
      const prefix = isOrdered ? number + ". " : "- ";
      number += step;
      const nestedLists = Array.from(li.querySelectorAll("ul, ol"));
      const nestedLines = nestedLists.filter(function (nested) {
        return nested.parentElement.closest("ul, ol") === container && targeting.isNodeVisible(nested);
      }).map(extractListAsText).filter(Boolean).join("\n");
      const mainText = collectVisibleText(li, { skip: function (element) { return nestedLists.includes(element); } });
      if (!mainText && !nestedLines) {
        return "";
      }
      return prefix + mainText + (nestedLines ? "\n" + nestedLines.replace(/^/gm, "  ") : "");
    }).filter(Boolean).join("\n");
  }

  // Drops invisible characters but keeps the zero-width joiners: Persian, Indic scripts and joined emoji need them.
  function cleanText(text) {
    return String(text || "").replace(/[\u00AD\u200B\uFEFF]/g, "").replace(/\u00A0/g, " ");
  }

  function finishLines(text) {
    return cleanText(text).replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
  }

  function sanitizeText(text) {
    return cleanText(text)
      .replace(/[ \t]+/g, " ")
      .replace(/(\r?\n){3,}/g, "\n\n")
      .trim();
  }

  function sanitizeTableText(text) {
    return cleanText(text)
      .replace(/[ ]+\t/g, "\t")
      .replace(/\t[ ]+/g, "\t")
      .replace(/^\n+|\s+$/g, "");
  }

  function getPlainText(node) {
    if (!node) {
      return "";
    }

    switch (node.nodeName.toUpperCase()) {
      case "INPUT":
        if (String(node.type || "").toLowerCase() === "image") {
          return node.getAttribute("alt") || node.value || node.getAttribute("title") || "";
        }
        if (/^(checkbox|radio)$/i.test(node.type)) {
          // Their value is usually just "on"; the label is what the page shows.
          return Array.from(node.labels || []).map(function (label) { return collectVisibleText(label); }).join(" ").trim()
            || getAccessibleElementLabel(node).text || node.value || "";
        }
      case "TEXTAREA":
        return node.value || "";
      case "SELECT":
        return Array.from(node.selectedOptions).map(function (option) {
          return option.innerText;
        }).join("\n");
      case "IMG":
        return getImageText(node);
      default:
        return collectVisibleText(node);
    }
  }

  function getHtmlContent(target) {
    if (!target) {
      return "";
    }

    try {
      const extractionContext = resolveExtractionContext(target);
      if (extractionContext && extractionContext.kind === "action") {
        return escapeHtmlText(extractionContext.label || "");
      }
      if (extractionContext && extractionContext.kind === "scope") {
        return textToHtml(getText(target));
      }
      if (extractionContext && extractionContext.kind === "code") {
        const code = "<code>" + escapeHtmlText(getText(target)) + "</code>";
        return getClosestMatchingElement(extractionContext.container, "pre, " + EDITOR_LINE_SELECTOR) ? "<pre>" + code + "</pre>" : code;
      }
      if (extractionContext && extractionContext.kind === "link") {
        return getLinkCopyPayload(extractionContext.anchor).html;
      }

      if (target.range) {
        const fragment = (getFormulaRange(target.range) || target.range).cloneContents();
        const wrapper = document.createElement("div");
        wrapper.appendChild(fragment);
        Array.from(wrapper.querySelectorAll ? wrapper.querySelectorAll(FORMULA_SELECTOR) : []).forEach(function (formula) {
          const tex = getTexSource(formula);
          if (tex) {
            const previous = formula.previousElementSibling;
            if (previous && isFormulaTwin(previous)) {
              previous.remove();
            }
            formula.textContent = tex;
          }
        });
        return sanitizeHtml(serializeNodeChildrenToHtml(wrapper));
      }

      const node = target.node;
      const element = targeting.getElementNode(node);
      if (node && node.nodeType === Node.TEXT_NODE) {
        // Only this run of text is outlined and copied, not the rest of its paragraph. HTML also needs explicit
        // breaks for lines that come from white-space: pre-wrap.
        const text = getText(target);
        if (text.includes("\n") || collectVisibleText(node) !== collectVisibleText(element)) {
          return textToHtml(text);
        }
      }
      if (element && element.outerHTML) {
        // An inert document neither loads the copied images nor runs custom element code.
        return sanitizeHtml(cloneVisible(element, document.implementation.createHTMLDocument("")).outerHTML);
      }
    } catch (error) {
      // Fall back to plain text when DOM serialization is unavailable.
    }

    return "";
  }

  function textToHtml(text) {
    return escapeHtmlText(text).replace(/\n/g, "<br>");
  }

  function cloneVisible(element, inertDocument) {
    const clone = inertDocument.importNode(element, false);
    const tex = getTexSource(element);
    if (tex) {
      clone.textContent = tex;
      return clone;
    }
    Array.from(element.childNodes).forEach(function (child) {
      if (child.nodeType !== Node.ELEMENT_NODE) {
        clone.appendChild(inertDocument.importNode(child, false));
      } else if (isFormulaTwin(child)) {
        return;
      } else if (targeting.isElementShown(child, getStyle(child))) {
        clone.appendChild(cloneVisible(child, inertDocument));
      } else if (/^T[DH]$/.test(child.nodeName) && getStyle(child).display !== "none") {
        // An invisible cell still takes up its column.
        clone.appendChild(inertDocument.importNode(child, false));
      }
    });
    return clone;
  }

  function serializeNodeChildrenToHtml(node) {
    return Array.from(node.childNodes).map(serializeNodeToHtml).join("");
  }

  function serializeNodeToHtml(node) {
    if (node.nodeType == Node.TEXT_NODE) {
      return escapeHtmlText(node.textContent || "");
    }

    if (node.nodeType == Node.ELEMENT_NODE && node.outerHTML) {
      return node.outerHTML;
    }

    return new XMLSerializer().serializeToString(node);
  }

  function escapeHtmlText(text) {
    return String(text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  function escapeHtmlAttribute(text) {
    return escapeHtmlText(text).replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function sanitizeHtml(html) {
    if (!html) {
      return "";
    }

    if (typeof document === "undefined" || typeof document.createElement !== "function") {
      return escapeHtmlText(html);
    }

    const template = document.createElement("template");
    template.innerHTML = String(html);
    sanitizeHtmlChildren(template.content);
    return template.innerHTML;
  }

  function sanitizeHtmlChildren(parent) {
    Array.from(parent.childNodes || []).forEach(function (node) {
      if (node.nodeType === Node.COMMENT_NODE) {
        node.remove();
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) {
        return;
      }

      const tagName = node.nodeName.toUpperCase();
      if (DROP_HTML_TAGS.has(tagName)) {
        node.remove();
        return;
      }

      sanitizeHtmlChildren(node);
      if (!SAFE_HTML_TAGS.has(tagName)) {
        node.replaceWith(...Array.from(node.childNodes));
        return;
      }

      sanitizeHtmlAttributes(node, tagName);
    });
  }

  function sanitizeHtmlAttributes(element, tagName) {
    const tagAttributes = SAFE_TAG_HTML_ATTRIBUTES[tagName] || new Set();
    Array.from(element.attributes || []).forEach(function (attribute) {
      const name = attribute.name.toLowerCase();
      const allowed = SAFE_GLOBAL_HTML_ATTRIBUTES.has(name) || tagAttributes.has(name);
      if (!allowed || (tagName === "A" && name === "href" && !isSafeHtmlHref(attribute.value))) {
        element.removeAttribute(attribute.name);
      }
    });
  }

  function isSafeHtmlHref(value) {
    const href = String(value || "").trim();
    if (!href) {
      return false;
    }
    try {
      const baseUrl = document.baseURI || "https://invalid.local/";
      const protocol = new URL(href, baseUrl).protocol.toLowerCase();
      return ["http:", "https:", "mailto:", "tel:"].includes(protocol);
    } catch (error) {
      return false;
    }
  }

  return {
    getText,
    resolveExtractionContext,
    getClosestSemanticElement,
    getEnclosingFormula,
    isCodeExtra,
    getAccessibleActionLabel,
    getAccessibleElementLabel,
    getClosestMatchingElement,
    getComposedParentElement,
    getAccessibleLinkLabel,
    getEffectiveLinkCopyFormat,
    formatLinkText,
    getLinkCopyPayload,
    isSafeLinkHref,
    escapeMarkdownLabel,
    escapeMarkdownDestination,
    getCopyMetadata,
    normalizeAccessibleLabel,
    getExtractionNode,
    getImageText,
    collectVisibleText,
    collectVisibleLines,
    hasVisibleText,
    getComposedChildren,
    extractTableAsTsv,
    extractCodeText,
    extractListAsText,
    sanitizeText,
    sanitizeTableText,
    getPlainText,
    getHtmlContent,
    serializeNodeChildrenToHtml,
    serializeNodeToHtml,
    escapeHtmlText,
    escapeHtmlAttribute,
    sanitizeHtml,
    sanitizeHtmlChildren,
    sanitizeHtmlAttributes,
    isSafeHtmlHref,
  };
}

module.exports = {
  createContentExtraction,
};
