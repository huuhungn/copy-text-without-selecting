function createContentExtraction(context, targeting) {
  const ACTION_SELECTOR = "button, [role='button'], [role='menuitem']";
  const CONTROL_SELECTOR = "input, textarea, select";
  const LINK_SELECTOR = "a[href]";
  const FORMULA_SELECTOR = ".katex, mjx-container, math, img[class*='mwe-math']";
  const TEX_SELECTOR = 'annotation[encoding="application/x-tex"]';
  // A line of a Monaco or Ace viewer; a wrapped Ace line is a group of them. CodeMirror 5 draws each line as a <pre>.
  const EDITOR_LINE_SELECTOR = ".monaco-editor .view-line, .monaco-editor .sticky-line-content, .ace_line_group, .ace_text-layer > .ace_line";
  const TEXT_BLOCK_SELECTOR = "p, div, h1, h2, h3, h4, h5, h6, li, dt, dd, blockquote, pre, section, article, header, footer";
  const MAX_ACCESSIBLE_LABEL_LENGTH = 500;
  // Line numbers and copy buttons that highlighters put inside a code block.
  const CODE_EXTRAS_SELECTOR = [
    "button", "[role='button']", ".line-numbers:not(pre, code)", ".line-numbers-rows", ".line-number", ".lineno", ".linenos",
    ".linenumber", ".react-syntax-highlighter-line-number", ".hljs-ln-numbers", ".gutter", ".rouge-gutter", ".blob-num", "[aria-hidden='true']",
  ].join(", ");
  // The combining mark for each accent MathML draws over a letter; a brace adds nothing to the text.
  // Of the accents that share a mark, the first is the one written after a longer part.
  const MATH_ACCENTS = {
    "\u2192": "\u20D7", "\u02C6": "\u0302", "^": "\u0302", "\u00AF": "\u0304", "\u02C9": "\u0304", "\u203E": "\u0305", "\u2015": "\u0305",
    "~": "\u0303", "\u02DC": "\u0303", "\u02D9": "\u0307", "\u00A8": "\u0308", "\u02C7": "\u030C", "\u02D8": "\u0306", "\u02DA": "\u030A",
    "\u00B4": "\u0301", "\u02CA": "\u0301", "\u0060": "\u0300", "\u02CB": "\u0300", "\u23DE": "",
  };
  const MATH_UNDER_ACCENTS = { "\u203E": "\u0332", "\u00AF": "\u0332", "\u2015": "\u0332", "_": "\u0332", "\u23DF": "" };
  // The signs that make an equation: comparisons, set relations and arrows.
  const MATH_RELATION = "<=>\u2190-\u21FF\u2208-\u220D\u221D\u2225\u2226\u223C-\u228B\u228F-\u2292\u22A2-\u22AF\u22D6-\u22ED\u27F5-\u27FF\u2A7D-\u2ACC";
  const MATH_OPERATOR = MATH_RELATION + "+\u2212\u00B1\u2213\u00D7\u00B7\u22C5\u2217*\u00F7/\u2215\\-";
  const HAS_RELATION = new RegExp("[" + MATH_RELATION + "]");
  const HAS_OPERATOR = new RegExp("[" + MATH_OPERATOR + "]");
  const STARTS_WITH_RELATION = new RegExp("^[" + MATH_RELATION + "]");
  // Not a sign that is itself a script, as in 0^+.
  const ENDS_WITH_OPERATOR = new RegExp("(^|[^_^])[" + MATH_OPERATOR + "]$");
  // The text on either side of a box that makes it a factor or a term, so that it needs brackets.
  const TOUCHES_NEXT = new RegExp("[^\\s([{,;" + MATH_RELATION + "]$");
  const TOUCHES_PREVIOUS = new RegExp("^[^\\s)\\]},;." + MATH_RELATION + "]");
  // Private characters that mark where a part of a formula ends, and where a fraction or a name begins or ends.
  const PART_END = "\uE000";
  const PART_EDGE = "\uE001";
  // Ends the rows behind a lone brace, which needs a closing one only when something follows.
  const ROWS_END = "\uE002";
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

  // Only a word tells more than the title of a control; a sign or an icon glyph does not.
  const HAS_WORD = /[\p{L}\p{N}]/u;
  // Such a font draws the name of an icon as the icon. Only the first family counts: "Segoe UI Symbol" is a common fallback.
  // A Nerd font draws words as words.
  const ICON_FONT = /^(?![^,]*nerd)[^,]*(\b(icons?|symbols)\b|material(icons|symbols))/i;
  // Full-width punctuation has its own space.
  const WIDE_SIGN = "\u3001-\u301F\u30FB\uFF01-\uFF0F\uFF1A-\uFF20\uFF3B-\uFF40\uFF5B-\uFF65";
  const ENDS_WITHOUT_GAP = new RegExp("[([{\u00AB\u201C\u2018" + WIDE_SIGN + "]$");
  const STARTS_WITHOUT_GAP = new RegExp("^(?:[\\s,;:!?)\\]}\u00BB\u201D\u2019\u2026" + WIDE_SIGN + "]|\\.(?!\\w))");
  // Chinese and Japanese put no space between words.
  const UNSPACED_SCRIPT = "[\\p{scx=Han}\\p{scx=Hiragana}\\p{scx=Katakana}]";
  const ENDS_UNSPACED = new RegExp(UNSPACED_SCRIPT + "$", "u");
  const STARTS_UNSPACED = new RegExp("^" + UNSPACED_SCRIPT, "u");
  // The markers that a style sheet draws in place of those of the browser: a counter, or a bullet, a check mark or an icon.
  const DRAWN_BULLET = /^"\s*[\p{P}\p{S}\p{Co}]+\s*"/u;

  function getText(target) {
    return trimDirectionMarks(readTarget(target));
  }

  function readTarget(target) {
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
        return finishLines(extractionContext.text || collectVisibleLines(extractionContext.node), true);
      case "table":
        return sanitizeTableText(extractTableAsTsv(extractionContext.table));
      case "code":
        return extractCodeText(extractionContext.container, extractionContext.rows);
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
        return finishLines(collectVisibleLines(extractionContext.node) || collectVisibleLines(extractionContext.node, { withSpoken: true }));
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
    if (table && !getClosestMatchingElement(codeContainer, "pre, " + EDITOR_LINE_SELECTOR)) {
      const codeLine = getCodeLine(codeContainer);
      if (codeLine) {
        return { kind: "code", container: codeLine };
      }
      if (!isLayoutTable(table)) {
        return { kind: "table", table: table };
      }
    }

    if (codeContainer) {
      return { kind: "code", container: codeContainer, rows: target.rows };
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

  // A line of a diff or a file that is laid out as a table, unlike a piece of code inside the text of a cell.
  function getCodeLine(code) {
    const isLine = function (element) {
      const style = getStyle(element);
      return isPreformatted(style) && getTextBoundary(element, style) === "block";
    };
    const lines = code && !isLine(code) ? Array.from(code.children).filter(isLine) : [];
    // GitHub puts the sign of a changed line beside the line itself.
    return lines.length === 1 ? lines[0] : lines.length || (code && isLine(code)) ? code : null;
  }

  // Follows the checks that browsers make before they call a table a table to a screen reader. In doubt it holds data.
  // The cheap checks come first, since this runs on every move over a table that can be large.
  function isLayoutTable(table) {
    const role = String(table.getAttribute("role") || "").trim();
    const rows = table.rows;
    if (/^(presentation|none)$/i.test(role)) {
      // A grid can hide the native roles of its table and give each row or cell a role of its own. A calendar has headers.
      return ![rows[0], rows[rows.length - 1]].some(function (row) {
        return !!row && [row].concat(Array.from(row.cells)).some(function (part) {
          return part.nodeName === "TH" || /^(row|cell|gridcell)$/i.test(part.getAttribute("role"));
        });
      });
    }
    // Browsers also take a table of more rows than this for data.
    const isStrip = rows.length <= 20 && (rows.length === 1 || Array.from(rows).every(function (row) { return row.cells.length < 2; }));
    const isNested = !!table.getElementsByTagName("table")[0];
    if (!rows.length || (!isStrip && (!isNested || holdsNestedRecords(rows))) || /^(table|grid|treegrid)$/i.test(role) || hasDataMarkup(table)) {
      return false;
    }
    const isSingleCell = rows.length === 1 && rows[0].cells.length === 1;
    return (isNested || Array.from(rows).some(function (row) { return Array.from(row.cells).some(hasSeveralBlocks); })
      || (isSingleCell && !!table.querySelector("br + br")))
      // A grid of lines shows a table, but a box around a single cell does not.
      && (isSingleCell || !Array.from(rows[0].cells).some(hasVisibleBorder));
  }

  // A table inside one column, such as the actions of each row. A layout has a table in several places, or nothing beside it.
  function holdsNestedRecords(rows) {
    let column = -1;
    return rows.length > 1 && Array.from(rows).every(function (row) {
      return row.cells.length === rows[0].cells.length && Array.from(row.cells).every(function (cell) {
        const isNesting = !!cell.getElementsByTagName("table")[0];
        column = isNesting && column < 0 ? cell.cellIndex : column;
        return !isNesting || cell.cellIndex === column;
      }) && Array.from(row.cells).some(function (cell) { return cell.cellIndex !== column && cell.textContent.trim(); });
    });
  }

  function hasDataMarkup(table) {
    return !!(table.caption || table.tHead || table.tFoot || String(table.getAttribute("summary") || "").trim())
      || Array.from(table.children).some(function (child) { return /^COL/.test(child.nodeName); })
      || Array.from(table.rows).some(function (row) {
        return Array.from(row.cells).some(function (cell) {
          return cell.nodeName === "TH" || cell.hasAttribute("scope") || cell.hasAttribute("headers");
        });
      });
  }

  function hasSeveralBlocks(cell) {
    // A walker stops at the second block, so a page in one cell stays cheap.
    const walker = document.createTreeWalker(cell, NodeFilter.SHOW_ELEMENT);
    let count = 0;
    while (count < 2 && walker.nextNode()) {
      const block = walker.currentNode;
      count += block.matches(TEXT_BLOCK_SELECTOR) && !block.querySelector(TEXT_BLOCK_SELECTOR) && block.textContent.trim() ? 1 : 0;
    }
    return count > 1;
  }

  function hasVisibleBorder(cell) {
    const style = getStyle(cell);
    return ["Top", "Right", "Bottom", "Left"].some(function (side) {
      return parseFloat(style["border" + side + "Width"]) > 0 && !/^(transparent|rgba\(.*, 0\))$/.test(style["border" + side + "Color"]);
    });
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
    return node.nodeType === Node.ELEMENT_NODE && !/^(textarea|style|script)$/i.test(node.nodeName)
      ? Array.from(node.childNodes).map(getTextOutsideTextAreas).join("")
      : "";
  }

  function getAccessibleElementLabel(element) {
    if (!element) {
      return { text: "", source: "" };
    }

    const seenText = normalizeAccessibleLabel(collectVisibleLines(element, { seenOnly: true }));
    const hasSeenWord = hasWord(seenText);
    // A lone number is a name of its own, but beside a picture it only counts or rates what the picture shows.
    if (hasSeenWord && (/\p{L}/u.test(seenText) || !(element.querySelector("img, svg, i:empty") || /\p{So}/u.test(element.textContent)))) {
      return { text: seenText, source: "text" };
    }
    const seenNumber = hasSeenWord ? seenText.replace(/[\p{So}\p{Sk}\uFE0F\u200D]/gu, "").trim() : "";
    const addSeenNumber = function (label) { return label.includes(seenNumber) ? label : label + " " + seenNumber; };

    const labelledBy = String(element.getAttribute("aria-labelledby") || "").trim();
    if (labelledBy) {
      const labelledText = labelledBy.split(/\s+/).map(function (id) {
        const root = typeof element.getRootNode == "function" ? element.getRootNode() : null;
        const labelledElement = root && typeof root.getElementById == "function" ? root.getElementById(id) : null;
        return labelledElement ? getTextOutsideTextAreas(labelledElement) : "";
      }).join(" ");
      const normalizedLabelledText = normalizeAccessibleLabel(labelledText);
      if (normalizedLabelledText) {
        return { text: addSeenNumber(normalizedLabelledText), source: "aria-labelledby" };
      }
    }

    const ariaLabel = normalizeAccessibleLabel(element.getAttribute("aria-label"));
    if (ariaLabel) {
      return { text: addSeenNumber(ariaLabel), source: "aria-label" };
    }

    // The description of an image, or text for screen readers.
    const spokenText = normalizeAccessibleLabel(collectVisibleLines(element, { withSpoken: true }));
    if (hasWord(spokenText)) {
      return { text: spokenText, source: "text" };
    }

    const title = normalizeAccessibleLabel(element.getAttribute("title"));
    if (title) {
      return { text: title, source: "title" };
    }

    return { text: spokenText, source: spokenText ? "text" : "" };
  }

  // The letter x on its own is drawn as a cross.
  function hasWord(text) {
    return HAS_WORD.test(text) && !/^x$/i.test(text);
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
    getFormulas(anchor).forEach(function (formula) {
      const tex = getTexSource(formula).replace(/\s+/g, " ");
      const index = tex.startsWith("$") ? rest.indexOf(tex) : -1;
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
    return trimDirectionMarks(sanitizeText(value).replace(/\s+/g, " ")).slice(0, MAX_ACCESSIBLE_LABEL_LENGTH).trim();
  }

  function getExtractionNode(node) {
    const element = targeting.getElementNode(node);
    if (!element) {
      return null;
    }
    return element;
  }

  function getImageText(node) {
    const tex = getTexSource(node);
    if (tex) {
      return tex;
    }
    const source = node.currentSrc || node.src || "";
    const alternative = node.getAttribute("alt") || "";
    // An inline data: image is usually a lazy-loading placeholder; its description says more.
    return /^data:/i.test(source) ? alternative || source : source || alternative;
  }

  // Visible text on one line, for cells and list items. One that shows only an icon is read as a screen reader does.
  function collectVisibleText(node, options) {
    const text = collectVisibleLines(node, options).replace(/\s+/g, " ").trim();
    return text || collectVisibleLines(node, Object.assign({ withSpoken: true }, options)).replace(/\s+/g, " ").trim();
  }

  // Visible text the way the page lays it out: blocks and <br> start a new line, inline markup adds nothing.
  // options.skip(element) leaves an element out; options.slices limits the text to parts of some text nodes;
  // options.asSelected reads those slices the way the browser copies a selection; options.withSpoken adds the text that
  // only screen readers get; options.seenOnly leaves out the descriptions of images; options.isShown says that the caller
  // has checked that the node is visible.
  function collectVisibleLines(node, options) {
    if (!node || !((options && (options.asSelected || options.isShown)) || targeting.isNodeVisible(node))) {
      return "";
    }
    const writer = createLineWriter();
    const parentStyle = getStyle(targeting.getElementNode(node));
    const slices = options && options.slices && new Map(options.slices.map(function (slice) { return [slice.node, slice]; }));
    const writeOptions = Object.assign({}, options, { slices: slices });
    (node.nodeType === Node.TEXT_NODE ? targeting.getTextRun(node) : [node]).forEach(function (part) {
      writeComposedText(part, parentStyle, writer, writeOptions);
    });
    return writer.getText();
  }

  // Stops at the first visible word, so pointing at a big container stays cheap.
  function hasVisibleText(node, withSpoken) {
    return targeting.isNodeVisible(node) && hasComposedText(node, withSpoken);
  }

  function hasComposedText(node, withSpoken) {
    if (node.nodeType == Node.TEXT_NODE) {
      return !!cleanText(node.textContent).trim() && !isIconName(node);
    }
    if (node.nodeType != Node.ELEMENT_NODE || !targeting.isElementShown(node, getStyle(node), withSpoken)) {
      return false;
    }
    if (/^(IMG|INPUT|TEXTAREA)$/i.test(node.nodeName)) {
      return !!String(node.getAttribute("alt") || "").trim();
    }
    return getComposedChildren(node).some(function (child) { return hasComposedText(child, withSpoken); });
  }

  function isIconName(textNode, parentStyle) {
    const style = /^\s*[a-z][a-z0-9_]*\s*$/.test(textNode.textContent) && (parentStyle || getStyle(targeting.getElementNode(textNode)));
    return !!style && ICON_FONT.test(style.fontFamily);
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
    let last = null;
    let edges = [];

    function write(value, node) {
      if (!value) {
        return;
      }
      const piece = { value: value, node: node };
      if (text && (breaks || tabs)) {
        text += "\n".repeat(breaks) + "\t".repeat(tabs);
      } else if (text && !endsWithSpace && (space || (edges.length && hasGap(last, piece, edges)))) {
        text += " ";
      }
      last = piece;
      edges = [];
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
      writeCollapsed: function (value, node) {
        const collapsed = value.replace(/\s+/g, " ");
        space = space || collapsed.startsWith(" ");
        write(collapsed.trim(), node);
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
      addEdge: function (edge) { edges.push(edge); },
      getText: function () { return text; },
    };
  }

  // Whether the page shows a gap between two pieces of text that no white space parts. Edges are those of the elements
  // that end or start between them.
  function hasGap(previous, next, edges) {
    // The colon of a clock stands apart from both numbers or from none.
    const isClock = next.value === ":" && /\d$/.test(previous.value);
    if (ENDS_WITHOUT_GAP.test(previous.value) || (STARTS_WITHOUT_GAP.test(next.value) && !isClock)) {
      return false;
    }
    if (edges.some(function (edge) { return edge.isBox; })) {
      return !previous.node || !next.node || areApart(getEdgeRect(previous.node, true), getEdgeRect(next.node, false));
    }
    const sum = function (property) {
      return edges.reduce(function (total, edge) {
        return total + (parseFloat(edge.style[property + (edge.isEnd ? "InlineEnd" : "InlineStart")]) || 0);
      }, 0);
    };
    const margin = sum("margin");
    // The padding of a link, often for an icon, does not part it from the rest of a Chinese or Japanese sentence.
    const space = margin + (ENDS_UNSPACED.test(previous.value) && STARTS_UNSPACED.test(next.value) ? 0 : sum("padding"));
    if (space <= 0) {
      return false;
    }
    const fontSize = parseFloat(edges[0].style.fontSize) || 16;
    // Wikipedia groups the digits of one number with a narrow margin.
    const isNumber = /\d$/.test(previous.value) && /^\d/.test(next.value);
    // The padding of a highlight or a code pill can touch the rest of its word.
    return ((margin >= fontSize * 0.2 && !isNumber) || space >= fontSize * 0.5)
      // A drop cap is part of the word that goes on in lower case.
      && !(/^\p{Ll}/u.test(next.value) && edges.some(function (edge) { return edge.isEnd && isSingleLetter(edge.element); }));
  }

  // The box of the last or the first visible character of a text node.
  function getEdgeRect(node, isLast) {
    const value = node.textContent;
    const offset = isLast ? value.trimEnd().length - 1 : value.search(/\S/);
    const range = document.createRange();
    range.setStart(node, offset);
    range.setEnd(node, offset + 1);
    return range.getBoundingClientRect();
  }

  function areApart(left, right) {
    const height = Math.min(left.height, right.height);
    return !height || Math.min(left.bottom, right.bottom) <= Math.max(left.top, right.top)
      || Math.max(right.left - left.right, left.left - right.right) >= height * 0.15;
  }

  // A PDF viewer places each piece of a line on its own.
  function isOnLineOf(element, style, sibling) {
    const siblingStyle = style.position === "absolute" && getStyle(sibling);
    if (!siblingStyle || siblingStyle.position !== "absolute") {
      return false;
    }
    const first = element.getBoundingClientRect();
    const second = sibling.getBoundingClientRect();
    const height = Math.min(first.height, second.height);
    // Columns of several lines each are not one line.
    return height > 0 && first.height < parseFloat(style.fontSize) * 2 && second.height < parseFloat(siblingStyle.fontSize) * 2
      && Math.min(first.bottom, second.bottom) - Math.max(first.top, second.top) > height * 0.3
      && Math.min(first.right, second.right) - Math.max(first.left, second.left) < Math.min(first.width, second.width) / 2;
  }

  function getTextBoundary(element, style) {
    const display = style ? style.display : "";
    if (/^(title|desc)$/.test(element.nodeName)) {
      // An SVG description (lower-case name) is a label of its own.
      return "space";
    }
    if (display === "inline") {
      return "edge";
    }
    if (!display || /^(contents|ruby|ruby-base|math)$/.test(display)) {
      return "";
    }
    const isFloating = /^(left|right)$/.test(style.float);
    if (!isFloating && !/^(inline-|table-cell$|ruby-text)/.test(display)) {
      return "block";
    }
    // A drop cap, or a heading animated letter by letter, is still one word.
    const isWordPart = (isFloating || /^inline-/.test(display)) && isSingleLetter(element) && (isFloating
      || isSingleLetter(element.previousElementSibling) || isSingleLetter(element.nextElementSibling));
    return isWordPart ? "" : /^inline-/.test(display) ? "box" : "space";
  }

  function isSingleLetter(element) {
    return !!element && /^\s*\p{L}\s*$/u.test(element.textContent);
  }

  function writeBoundary(element, style, writer, options, isEnd) {
    const boundary = getTextBoundary(element, style);
    if (boundary === "block") {
      const sibling = isEnd ? element.nextElementSibling : element.previousElementSibling;
      // The end of an element and the start of the next one ask about the same two boxes.
      const isKnown = !isEnd && !!sibling && writer.lastEnd === sibling;
      const isOnLine = isKnown ? writer.isNextOnLine : isOnLineOf(element, style, sibling);
      writer.lastEnd = isEnd ? element : null;
      writer.isNextOnLine = isOnLine;
      if (isOnLine) {
        writer.addEdge({ isBox: true });
      } else {
        writer.startBlock(element.nodeName.toUpperCase() === "P" ? 2 : 1);
      }
    } else if (boundary && !isPreformatted(style) && !isLeftOut(style, options)) {
      if (boundary === "space") {
        writer.addSpace();
      } else {
        writer.addEdge({ element: element, style: style, isEnd: isEnd, isBox: boundary === "box" });
      }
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
    if (isLeftOut(parentStyle, options) || (!options.asSelected && isIconName(node, parentStyle))) {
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
      writer.writeCollapsed(value, node);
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
        writer.writeCollapsed(line, node);
      } else {
        writer.write(line, node);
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
    const isShown = options.asSelected ? style.display !== "none" : targeting.isElementShown(node, style, options.withSpoken);
    if (!isShown || isFormulaTwin(node) || (options.seenOnly && /^(title|desc)$/.test(node.nodeName)) || (options.skip && options.skip(node))) {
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
          writeBoundary(node, style, writer, options, true);
        }
      }
      return;
    }

    if (!options.slices && node.classList && node.classList.contains("cm-tab") && node.getAttribute("cm-text") === "\t") {
      // CodeMirror 5 draws a tab as spaces.
      writer.write("\t");
      return;
    }

    if (tagName === "BR") {
      if (style.position === "absolute") {
        // A PDF viewer ends each line of placed pieces with one, which adds no line of its own.
        writer.startBlock(1);
      } else if (!isLeftOut(style, options)) {
        writer.newLine();
      }
      return;
    }
    if (tagName === "IMG" || (tagName === "INPUT" && String(node.type || "").toLowerCase() === "image")) {
      const alternative = options.slices ? "" : String(node.getAttribute("alt") || "").trim();
      // An emoji drawn as an image belongs to the word next to it; any other image is a word of its own.
      if (/^[\p{Extended_Pictographic}\p{Regional_Indicator}]/u.test(alternative)) {
        writer.writeCollapsed(alternative);
      } else if (alternative && !options.seenOnly) {
        writer.writeCollapsed(" " + alternative + " ");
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
      if (options.asSelected || !targeting.isRepeat(child)) {
        writeComposedText(child, style, writer, options);
      }
    });
    if (options.keepEmptyLines && writer.isEmptySince(start) && getTextBoundary(node, style) === "block") {
      writer.newLine();
    }
    if (row) {
      writer.endRow(row);
    }
    writeBoundary(node, style, writer, options, true);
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
    if (element.nodeName.toUpperCase() === "IMG") {
      // Older wikis draw a formula as an image, with a hidden copy of it in front.
      const copy = /\bmwe-math/.test(element.className) && element.previousElementSibling;
      const math = copy && copy.querySelector(":scope > math");
      return math && math.querySelector(TEX_SELECTOR) ? getTexSource(math) : "";
    }
    const isMath = element.nodeName === "math";
    const isMathJax = element.nodeName.toUpperCase() === "MJX-CONTAINER";
    if (!isMath && !isMathJax && (!element.classList || !element.classList.contains("katex"))) {
      return "";
    }
    const annotation = element.querySelector(TEX_SELECTOR);
    const tex = annotation ? annotation.textContent.trim() : getMathJaxSource(element);
    if (!tex) {
      // MathJax 3 keeps no TeX in the page, only the MathML it keeps for screen readers.
      const math = isMath ? element : isMathJax && element.querySelector("mjx-assistive-mml > math");
      return math ? mathToText(math) : "";
    }
    const parent = element.parentElement;
    const isDisplay = isMathJax || isMath
      ? /^(true|block)$/.test(element.getAttribute("display"))
      : parent && parent.classList && parent.classList.contains("katex-display");
    const delimiter = isDisplay ? "$$" : "$";
    return delimiter + tex + delimiter;
  }

  function mathToText(math) {
    return spaceMath(linearMath(math)).trim();
  }

  // Turns the marks, and MathML's own invisible operators (U+2061 to U+2064), into the spaces that keep two parts apart:
  // x^n y and 2 1/2, not x^ny and 21/2.
  function spaceMath(text) {
    const closed = text.replace(/\uE002(?=[\uE000-\uE002\u2061-\u2064\s]*[^\uE000-\uE002\u2061-\u2064\s])/g, "}").replace(/\uE002/g, "");
    return closed.replace(/([^\uE000\uE001\u2061-\u2064]?)([\uE000\uE001\u2061-\u2064]+)(?=(.?))/gsu, function (match, before, marks, after, offset) {
      // A bar opens when those in front of it are paired and another one follows.
      const isOpening = /[([{\u27E8\u230A\u2308]/.test(after) || (/[|\u2016\u2223\u2225]/.test(after)
        && closed.slice(0, offset).split(after).length % 2 === 1 && closed.slice(offset + match.length + 1).includes(after));
      const isSpaced = (marks.includes(PART_END) && /[\p{L}\p{N}]/u.test(after))
        || (marks.includes(PART_EDGE) && /[\p{L}\p{N}\p{M})\]]/u.test(before)
          && (isOpening || /[\p{L}\p{N}\u221A\u2202\u2207\u220F-\u2211\u221E\u222B-\u2233]/u.test(after)))
        // U+2061 stands between a function and what it is applied to.
        || (marks.includes("\u2061") && /[^\s()\]},;]/.test(after))
        || (/\p{N}/u.test(before) && /\p{N}/u.test(after));
      return before + (isSpaced && /[^\s([{_^]/.test(before) ? " " : "");
    }).replace(/ {2,}/g, " ");
  }

  // Elements it does not know give the text of their children.
  function linearMath(node) {
    const name = node.localName;
    if (/^(annotation|annotation-xml|mphantom)$/.test(name)) {
      return "";
    }
    if (name === "mspace") {
      // A negative space pulls two symbols together, and a wide one parts two formulas.
      const width = node.getAttribute("width") || "";
      return /^(-|negative)/.test(width) || parseFloat(width) === 0 ? "" : parseFloat(width) >= 1 ? " " : PART_END;
    }
    const children = Array.from(node.children);
    if (name === "mtext" && children.length) {
      return Array.from(node.childNodes, function (child) { return child.localName === "math" ? linearMath(child) : child.textContent; }).join("");
    }
    if (!children.length) {
      let token = name === "mtext" ? node.textContent : node.textContent.trim();
      if (node.getAttribute("mathvariant") === "double-struck") {
        token = token.replace(/[A-Za-z0-9]/g, getDoubleStruck);
      }
      // A name such as sin or mod is a word of its own.
      return name !== "mtext" && /^\p{L}[\p{L}\s]*\p{L}$/u.test(token) ? PART_EDGE + token + PART_END : token;
    }
    if (name === "mtable") {
      const isEquation = isEquationTable(node);
      return children.map(function (row) { return joinCells(row, isEquation); }).join(isEquation ? "\n" : "; ");
    }
    const parts = children.map(linearMath);
    // A part of several characters is bracketed, unless it is a single token or already stands between brackets.
    const group = function (index) {
      const part = parts[index] || "";
      const text = spaceMath(part).trim();
      const isToken = !/[ \u00A0]/.test(text) && children[index] && !unwrapMath(children[index]).children.length
        && !(/[\p{L}\p{N}]/u.test(text) && HAS_OPERATOR.test(text));
      return isToken || /^\p{N}+$/u.test(text) || isFencedMath(text) || Array.from(text.replace(/\p{M}/gu, "")).length < 2 ? part : "(" + part + ")";
    };
    const join = function () {
      return parts.reduce(function (text, part, index) {
        const child = unwrapMath(children[index]);
        const before = text.replace(/[\uE000-\uE002\u2061-\u2064]+$/, "");
        // Dividing by a/b is not dividing by a, and sin(x/2) is not sin(x)/2.
        if (child.localName === "mfrac" && /([\u00F7/\u2215\u2061][\uE000\uE001\s]*|[:\u2236][\uE000\uE001]*)$/.test(text)) {
          return text + "(" + part + ")";
        }
        if (isBoxedMath(child)) {
          const after = parts.slice(index + 1).join("").replace(/^[\uE000-\uE002\u2061-\u2064]+/, "");
          // The invisible times sign keeps two numbers apart.
          return text + "\u2062" + (TOUCHES_NEXT.test(before) || TOUCHES_PREVIOUS.test(after) ? group(index) : part) + "\u2062";
        }
        // Scripts without a base belong to the text in front of them, as in a chemical formula, or else to what follows.
        if (/^msu[bp]/.test(child.localName) && /^[_^]/.test(part) && !/([\p{L}\p{M})\]}\u2032-\u2034]|[_^]\p{N}+)$/u.test(before)) {
          return text + "{}" + part;
        }
        if (child.localName === "mtable" && before.endsWith("{") && !parts.slice(index + 1).join("").includes("}")) {
          return text + part + ROWS_END;
        }
        return text + part;
      }, "");
    };
    const script = function (text) {
      return (parts[0].startsWith(PART_EDGE) ? PART_EDGE : "") + text + PART_END;
    };
    // A prime is written without the caret.
    const superscript = function (index) {
      return /^[\u2032-\u2034\u2057']+$/.test(parts[index]) ? parts[index] : "^" + group(index);
    };
    // Either script can be empty.
    const scriptPair = function (lower, upper) {
      return (spaceMath(parts[lower] || "").trim() && "_" + group(lower)) + (spaceMath(parts[upper] || "").trim() && superscript(upper));
    };
    const withScripts = function (scripts) { return scripts ? script(group(0) + scripts) : parts[0]; };
    // As in TeX, {} stands between two pairs.
    const scriptPairs = function (start, end) {
      const pairs = [];
      for (let index = start; index < end; index += 2) {
        pairs.push(scriptPair(index, index + 1));
      }
      return pairs.filter(Boolean).join("{}");
    };

    switch (name) {
      case "mfrac":
        // A fraction without a line is a binomial coefficient.
        return parseFloat(node.getAttribute("linethickness")) === 0
          ? group(0) + " " + group(1)
          : PART_EDGE + group(0) + "/" + group(1) + PART_END + PART_EDGE;
      case "msqrt": return "\u221A(" + join() + ")";
      case "mroot": return "\u221A[" + parts[1] + "](" + parts[0] + ")";
      case "msub":
      case "msubsup":
      case "munderover": return withScripts(scriptPair(1, 2));
      case "msup": return withScripts(scriptPair(-1, 1));
      case "mmultiscripts": {
        const split = children.findIndex(function (child) { return child.localName === "mprescripts"; });
        const before = split < 0 ? "" : scriptPairs(split + 1, children.length);
        // The {} in front keeps the scripts before a symbol from reading as those of the text in front of it.
        return (before && "{}" + before + PART_END) + script(group(0) + scriptPairs(1, split < 0 ? children.length : split));
      }
      case "munder":
      case "mover": {
        const accents = name === "mover" ? MATH_ACCENTS : MATH_UNDER_ACCENTS;
        const mark = /^\p{M}$/u.test(parts[1]) ? parts[1] : accents[parts[1]];
        const base = spaceMath(parts[0]).trim();
        if (mark === undefined) {
          return withScripts(name === "mover" ? scriptPair(-1, 1) : scriptPair(1, -1));
        }
        if (!mark || !base) {
          return parts[0];
        }
        // Over a number, as in a repeating decimal, a line over each digit reads as one line.
        if (mark === "\u0305" && /^\d+$/.test(base)) {
          return base.replace(/\d/g, "$&" + mark);
        }
        // A line over AB is not a line over A and another over B.
        return Array.from(base.replace(/\p{M}/gu, "")).length === 1
          ? base + mark
          : script((isFencedMath(base) ? parts[0] : "(" + parts[0] + ")") + (name === "mover" ? "^" : "_")
            + (Object.keys(accents).find(function (accent) { return accents[accent] === mark; }) || parts[1]));
      }
      case "maction": return parts[parseInt(node.getAttribute("selection"), 10) - 1] || parts[0];
      case "mfenced": {
        const attribute = function (key, fallback) { return node.hasAttribute(key) ? node.getAttribute(key) : fallback; };
        return attribute("open", "(") + parts.join(attribute("separators", ",").trim().charAt(0)) + attribute("close", ")");
      }
      default: return join();
    }
  }

  function unwrapMath(node) {
    return /^(mrow|mstyle|mpadded)$/.test(node.localName) && node.children.length === 1 && !hasBorder(node) ? unwrapMath(node.children[0]) : node;
  }

  // Whether the first bracket is closed by the last character, unlike in (x-1)(x+1).
  function isFencedMath(text) {
    const inner = text.slice(1, -1);
    if (/^([|\u2016]).*\1$/s.test(text)) {
      return !inner.includes(text[0]);
    }
    let depth = 0;
    return /^[([{\u27E8\u230A\u2308].*[)\]}\u27E9\u230B\u2309]$/s.test(text) && !Array.from(inner).some(function (character) {
      depth += /[([{\u27E8\u230A\u2308]/.test(character) ? 1 : /[)\]}\u27E9\u230B\u2309]/.test(character) ? -1 : 0;
      return depth < 0;
    });
  }

  // Temml draws a box as a border.
  function hasBorder(node) {
    return /\bborder\s*:/.test(node.getAttribute("style") || "");
  }

  // A brace or a box holds its part together, as brackets would.
  function isBoxedMath(node) {
    return node.localName === "menclose" || hasBorder(node)
      || (/^m(over|under)$/.test(node.localName) && !!node.children[1] && /^[\u23DE\u23DF]$/.test(node.children[1].textContent.trim()));
  }

  function getDoubleStruck(character) {
    const letter = { C: "\u2102", H: "\u210D", N: "\u2115", P: "\u2119", Q: "\u211A", R: "\u211D", Z: "\u2124" }[character];
    const start = /\d/.test(character) ? 0x1D7D8 - 48 : /[a-z]/.test(character) ? 0x1D552 - 97 : 0x1D538 - 65;
    return letter || String.fromCodePoint(start + character.charCodeAt(0));
  }

  // Without the number of the equation, which a labelled row starts with, and the empty cells KaTeX and Temml centre it with.
  function getMathCells(row) {
    return Array.from(row.children).slice(row.localName === "mlabeledtr" ? 1 : 0).filter(function (cell) {
      const look = [cell.getAttribute("class"), cell.getAttribute("width"), cell.getAttribute("style")].join(" ");
      return cell.textContent.trim() || !/\b(mtr-glue|mml-eqn-num|50%)/.test(look);
    });
  }

  // The first letter of each cell's alignment, set on the table, on the cell, or by a class of Temml or Wikipedia.
  function getCellAlignments(row) {
    const columns = (row.parentElement.getAttribute("columnalign") || "center").trim().split(/\s+/);
    return getMathCells(row).map(function (cell, index) {
      const className = /(?:^|\s)(?:tml-|mwe-math-columnalign-)([rlc])/.exec(cell.getAttribute("class") || "");
      return (cell.getAttribute("columnalign") || (className ? className[1] : columns[Math.min(index, columns.length - 1)])).charAt(0);
    }).join("");
  }

  // Aligned equations are split in front of their signs, or have the signs in columns of their own.
  function isEquationTable(table) {
    const rows = Array.from(table.children);
    const columns = rows.map(getCellAlignments).reduce(function (longest, row) { return row.length > longest.length ? row : longest; }, "");
    return /^rl/.test(columns) || (/^rc[rl]/.test(columns) && rows.every(function (row) {
      return getMathCells(row).every(function (cell, index) {
        const text = cell.textContent.trim();
        return columns[index] !== "c" || !/[\p{L}\p{N}]/u.test(text) || STARTS_WITH_RELATION.test(text);
      });
    }));
  }

  function joinCells(row, isEquation) {
    const columns = getCellAlignments(row);
    const cells = getMathCells(row).map(linearMath);
    const texts = cells.map(function (cell) { return spaceMath(cell).trim(); });
    return cells.reduce(function (text, cell, index) {
      const before = spaceMath(text).trim();
      const after = texts[index];
      if (!index || (isEquation && !before)) {
        return cell;
      }
      if (!isEquation) {
        return text + (texts[index - 1].endsWith(",") ? " " : ", ") + cell;
      }
      if (!after) {
        return text;
      }
      // An equation goes on after a sign, at a relation, and at a further term while it has no relation yet.
      if (ENDS_WITH_OPERATOR.test(before) || STARTS_WITH_RELATION.test(after)
        || (/^[+\u2212\u00B1\u2213-]/.test(after) && !HAS_RELATION.test(before))) {
        return text + cell;
      }
      const isRightHandSide = texts[index - 1] && /^(rl|c.)$/.test(columns.slice(index - 1, index + 1));
      const isSpaced = /^[\p{L}\p{N}]/u.test(after) && !/\s$/.test(text);
      return text + (!isRightHandSide && !before.endsWith(",") ? ", " : isSpaced ? " " : PART_EDGE) + cell;
    }, "") + (row.localName === "mlabeledtr" ? " " + linearMath(row.children[0]) : "");
  }

  // The formulas in an element, without the MathML that KaTeX and MathJax keep inside theirs.
  function getFormulas(root) {
    return Array.from(root && root.querySelectorAll ? root.querySelectorAll(FORMULA_SELECTOR) : []).filter(function (formula) {
      return !getClosestMatchingElement(formula.parentElement, FORMULA_SELECTOR);
    });
  }

  // Wikipedia puts a copy of the formula for screen readers in front of the drawing, out of sight.
  function isFormulaTwin(element) {
    const next = element.nextElementSibling;
    if (next && next.nodeName.toUpperCase() === "IMG") {
      return !!getTexSource(next);
    }
    // Only a drawing with a TeX source replaces that copy; without one the copy is all the text there is.
    return !!next && next.nodeName.toUpperCase() === "MJX-CONTAINER" && !!element.querySelector(":scope > math")
      && !!(next.querySelector(TEX_SELECTOR) || getMathJaxSource(next));
  }

  // MathJax 4 puts the source on the drawing of the whole formula; Wikipedia keeps it in its own data attribute, also on
  // the MathML that its script has not drawn.
  function getMathJaxSource(element) {
    const drawing = element.nodeName === "math" ? element : element.querySelector("[data-mml-node='math'], mjx-math");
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
    if (!start && !end && !getFormulas(root).some(function (formula) {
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
    const element = targeting.getElementNode(node);
    const formula = getClosestMatchingElement(element, ".katex, mjx-container") || getClosestMatchingElement(element, "math");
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
    return getShownChildNodes(node.shadowRoot || node);
  }

  // The text directly inside a closed <details>; targeting.isElementShown covers its elements.
  function getShownChildNodes(node) {
    return Array.from((targeting.isClosed(node) ? node.children : node.childNodes) || []);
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
        grid[rowIndex][column] = targeting.isElementShown(cell, getStyle(cell)) ? getCellText(cell) : "";
        column += cell.colSpan;
      });
    });
    return grid.map(function (cells) {
      return Array.from(cells, function (cell) { return cell || ""; }).join("\t").replace(/\t+$/, "");
    }).filter(Boolean).join("\n");
  }

  // On one line, with the indentation of code but not that of a page template, whose text starts on a line of its own.
  function getCellText(cell) {
    const lines = collectVisibleLines(cell, { isShown: true }).replace(/\t/g, "    ");
    // The sign of a changed line stands in front of the line, whose indentation counts.
    const isSigned = /^[+-]\n/.test(lines) && !!getCodeLine(cell.querySelector("code"));
    const text = (isSigned ? lines.replace("\n", "") : lines).replace(/\s*\n\s*/g, " ").trimEnd();
    if (!text) {
      return collectVisibleText(cell, { isShown: true });
    }
    const firstNode = /^ {2}/.test(text) && targeting.getVisibleTextNodes(cell).find(function (node) { return node.textContent.trim(); });
    return firstNode && !/^\s*\n/.test(firstNode.textContent) ? text : text.trimStart();
  }

  function extractCodeText(container, lineRows) {
    // An editor line holds exactly its code. It is read as it stands: Monaco writes spaces as no-break spaces in a line
    // that is not preformatted, and a wrapped line is split into rows that must not become lines of their own.
    if (container.matches && container.matches(EDITOR_LINE_SELECTOR)) {
      const rows = container.matches(".ace_line_group") ? Array.from(container.children) : lineRows || [container];
      return cleanText(rows.map(function (row, index) {
        // A continuation row can start with a part that only indents it: a text node in Ace, a span without a class in Monaco.
        const indent = index && (row.querySelector(":scope > span > span[class='']:first-child")
          || (row.firstChild && row.firstChild.nodeType === Node.TEXT_NODE && row.firstChild));
        return readEditorRow(row).slice(indent ? indent.textContent.length : 0);
      }).join("")).replace(/\s+$/, "");
    }
    // Prompts and line numbers are often marked unselectable; that says nothing when all of the code is.
    return readCode(container, isUnselectable) || readCode(container, function () { return false; });
  }

  // Ace can draw marks in place of its spaces and tabs, and at the end of a line.
  function readEditorRow(row) {
    if (!row.querySelector(".ace_invisible")) {
      return row.textContent;
    }
    const copy = row.cloneNode(true);
    copy.querySelectorAll(".ace_invisible").forEach(function (mark) {
      mark.textContent = mark.matches(".ace_invisible_eol") ? ""
        : mark.matches(".ace_invisible_tab") ? "\t"
          // The mark of a full-width space is the only one that is not a middle dot.
          : mark.textContent.replace(/[^\u30FB]/g, " ").replace(/\u30FB/g, "\u3000");
    });
    return copy.textContent;
  }

  function readCode(container, isExtra) {
    const lines = collectVisibleLines(container, {
      keepEmptyLines: true,
      skip: function (element) {
        return element !== container && (element.matches(CODE_EXTRAS_SELECTOR) || isExtra(element));
      },
    });
    return trimBlankLines(cleanText(lines));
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
    const items = targeting.isNodeVisible(container) ? Array.from(container.children).filter(function (child) {
      return child.nodeName.toUpperCase() === "LI" && targeting.isElementShown(child, getStyle(child));
    }) : [];
    const step = container.reversed ? -1 : 1;
    let number = !isOrdered ? 1 : container.reversed && !container.hasAttribute("start") ? items.length : container.start;
    // Separators, unlike markers, start at the second item.
    const drawnStyle = items.length ? window.getComputedStyle(items[0], "::before") : null;
    const drawn = drawnStyle && drawnStyle.display !== "none" ? drawnStyle.content : "";
    const drawnMarker = /counters?\(/.test(drawn) ? "number" : DRAWN_BULLET.test(drawn) ? "bullet" : "";

    return items.map(function (li) {
      if (isOrdered && li.hasAttribute("value")) {
        number = li.value;
      }
      const style = getStyle(li);
      const hasMarker = /list-item/.test(style.display) && (style.listStyleType !== "none" || style.listStyleImage !== "none");
      const marker = !hasMarker ? drawnMarker : isOrdered ? "number" : "bullet";
      const prefix = !marker ? "" : marker === "number" ? number + ". " : "- ";
      number += step;
      const nestedLists = Array.from(li.querySelectorAll("ul, ol"));
      const nestedLines = nestedLists.filter(function (nested) {
        return nested.parentElement.closest("ul, ol") === container && targeting.isNodeVisible(nested);
      }).map(extractListAsText).filter(Boolean).join("\n");
      const mainText = collectVisibleText(li, { isShown: true, skip: function (element) { return nestedLists.includes(element); } });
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

  // Marks and isolates that turn the text around them mean nothing at the ends of a copy; an isolate inside keeps its pair.
  function trimDirectionMarks(text) {
    const inner = text.replace(/^[\u200E\u200F\u2066-\u2069]+|[\u200E\u200F\u2066-\u2069]+$/g, "");
    return /[\u2066-\u2069]/.test(inner) ? text.replace(/^[\u200E\u200F]+|[\u200E\u200F]+$/g, "") : inner;
  }

  function finishLines(text, isIndented) {
    const lines = cleanText(text).replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n");
    return isIndented ? trimBlankLines(lines) : lines.trim();
  }

  // Keeps the indentation of the first line.
  function trimBlankLines(text) {
    return text.replace(/^\s*\n|\s+$/g, "");
  }

  function sanitizeText(text) {
    return cleanText(text)
      .replace(/[ \t]+/g, " ")
      .replace(/(\r?\n){3,}/g, "\n\n")
      .trim();
  }

  function sanitizeTableText(text) {
    return cleanText(text).replace(/^\n+|\s+$/g, "");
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
        const isBlock = getClosestMatchingElement(extractionContext.container, "pre, " + EDITOR_LINE_SELECTOR) || getCodeLine(extractionContext.container);
        return isBlock ? "<pre>" + code + "</pre>" : code;
      }
      if (extractionContext && extractionContext.kind === "link") {
        return getLinkCopyPayload(extractionContext.anchor).html;
      }

      if (target.range) {
        const fragment = (getFormulaRange(target.range) || target.range).cloneContents();
        const wrapper = document.createElement("div");
        wrapper.appendChild(fragment);
        // The source of an image is in its twin.
        const formulas = getFormulas(wrapper).map(function (formula) { return [formula, getTexSource(formula)]; });
        Array.from(wrapper.querySelectorAll ? wrapper.querySelectorAll("*") : []).filter(isFormulaTwin).forEach(function (twin) { twin.remove(); });
        formulas.forEach(function ([formula, tex]) {
          if (tex) {
            formula.replaceWith(writeFormula(document.createElement("span"), tex));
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
        const html = sanitizeHtml(cloneVisible(element, document.implementation.createHTMLDocument("")).outerHTML);
        // The name of a field that only screen readers get is not in the clone.
        const isBlank = extractionContext && extractionContext.kind === "text" && !html.replace(/<[^>]*>/g, "").trim();
        return isBlank ? textToHtml(getText(target)) : html;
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
      // The sanitizer drops MathML and images.
      return writeFormula(/^(math|IMG)$/.test(element.nodeName) ? inertDocument.createElement("span") : clone, tex);
    }
    getShownChildNodes(element).forEach(function (child) {
      if (child.nodeType !== Node.ELEMENT_NODE) {
        if (!isIconName(child)) {
          clone.appendChild(inertDocument.importNode(child, false));
        }
      } else if (isFormulaTwin(child) || targeting.isRepeat(child)) {
        return;
      } else if (targeting.isElementShown(child, getStyle(child)) || isOnlySpoken(child)) {
        clone.appendChild(cloneVisible(child, inertDocument));
      } else if (/^T[DH]$/.test(child.nodeName) && getStyle(child).display !== "none") {
        // An invisible cell still takes up its column.
        clone.appendChild(inertDocument.importNode(child, false));
      }
    });
    return clone;
  }

  // collectVisibleText reads such text too.
  function isOnlySpoken(element) {
    const holder = targeting.isElementShown(element, getStyle(element), true) && element.closest("td, th, li");
    return !!holder && !collectVisibleLines(holder).trim();
  }

  function writeFormula(holder, source) {
    holder.textContent = source;
    if (!source.startsWith("$") && source.includes("\n")) {
      // Aligned equations stand on lines of their own.
      holder.replaceChildren(...source.split("\n").flatMap(function (line, index) {
        return index ? [holder.ownerDocument.createElement("br"), line] : [line];
      }));
    }
    return holder;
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
    getTexSource,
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
    isIconName,
    getComposedChildren,
    extractTableAsTsv,
    extractCodeText,
    extractListAsText,
    sanitizeText,
    sanitizeTableText,
    trimBlankLines,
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
