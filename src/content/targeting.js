function createContentTargeting(context, dependencies) {
  const utils = context.utils;
  const hoverState = context.state.hoverState;

  // One cell of a table or one item of a list, which are otherwise copied whole.
  const SCOPE_PART = -1;
  const SCOPE_EXACT = 0;
  const SCOPE_SENTENCE = 1;
  const SCOPE_PARAGRAPH = 2;
  const SCOPE_CONTAINER = 3;
  const BLANK_SPACE_TOLERANCE = 48;
  const VIEW_ZONE_SELECTOR = ".monaco-editor .view-zones > *";
  const EDITOR_INPUT_SELECTOR = "textarea.ace_text-input, .monaco-editor textarea.inputarea, .monaco-editor .native-edit-context";
  const NEVER_SHOWN = /^(style|script|defs|metadata)$/i;
  const TEXT_ENTRY_SELECTOR = "input:not([type='button'], [type='submit'], [type='reset'], [type='checkbox'], [type='radio'], [type='range'], [type='color'], [type='file'], [type='image']), textarea, [contenteditable], [role='textbox']";

  function settings() {
    return context.state.settings;
  }

  function extraction() {
    return dependencies.getExtraction();
  }

  function pierceShadowDOM(element, x, y) {
    if (!element) {
      return element;
    }
    const covered = getCoveredElement(element, x, y);
    if (covered) {
      return pierceShadowDOM(covered, x, y);
    }
    const root = element.shadowRoot;
    if (!root) {
      return element;
    }
    const deeper = root.elementFromPoint(x, y);
    if (!deeper || deeper === element) {
      return element;
    }
    return pierceShadowDOM(deeper, x, y);
  }

  // Drop-downs and upload areas lay an empty transparent field over the text they show.
  function getCoveredElement(element, x, y) {
    if (element.nodeName != "INPUT" || element.value || /^(checkbox|radio)$/.test(element.type)) {
      return null;
    }
    const style = window.getComputedStyle(element);
    const isClear = !element.placeholder && /^(absolute|fixed)$/.test(style.position) && isTransparent(style.backgroundColor)
      && (style.borderTopStyle === "none" || !parseFloat(style.borderTopWidth));
    if (style.opacity !== "0" && !isClear) {
      return null;
    }
    const stack = element.getRootNode().elementsFromPoint(x, y);
    const covered = stack[stack.indexOf(element) + 1];
    // A field that would show its value must lie on a box of its own size, or a click on it would copy the text around it.
    return covered && (style.opacity === "0" || (covered.offsetHeight <= element.offsetHeight * 2 && extraction().hasVisibleText(covered)))
      ? covered
      : null;
  }

  function isTransparent(color) {
    return /^(transparent|rgba\(.*, 0\)|.*\/ 0\))$/.test(color);
  }

  function getElementAtPoint(clientX, clientY) {
    const element = pierceShadowDOM(document.elementFromPoint(clientX, clientY), clientX, clientY);
    // Monaco's lines lie over its view zones, the blocks it opens between two lines, and take the mouse from them.
    const covered = element && element.matches(".monaco-editor .view-lines") && element.getRootNode().elementsFromPoint(clientX, clientY);
    return covered && covered.find(function (candidate) { return candidate.matches(VIEW_ZONE_SELECTOR + ", " + VIEW_ZONE_SELECTOR + " *"); }) || element;
  }

  function syncPointerState(event) {
    hoverState.pointerClientX = event.clientX;
    hoverState.pointerClientY = event.clientY;
    hoverState.pointerTime = Date.now();
  }

  function resolveScopedTarget(sourceNode, clientX, clientY, level, baseTarget) {
    if (level === SCOPE_PART) {
      const selector = { table: "td, th", list: "li" }[baseTarget && baseTarget.kind];
      const part = selector && extraction().getClosestMatchingElement(getElementNode(hoverState.hoveredElement || sourceNode), selector);
      return part && baseTarget.node.contains(part) ? createScopeElementTarget(part, SCOPE_PART) : null;
    }
    if (level === SCOPE_EXACT) {
      return null;
    }

    const caretRange = baseTarget ? null : getCaretRangeAtPoint(clientX, clientY, sourceNode);
    let textNode = caretRange && caretRange.startContainer;
    let caretOffset = baseTarget && Number.isFinite(baseTarget.caretOffset) ? baseTarget.caretOffset : caretRange && caretRange.startOffset;
    if (baseTarget && baseTarget.kind === "text") {
      textNode = baseTarget.node;
      if (textNode.nodeType === Node.ELEMENT_NODE) {
        // The target of a formula is its element.
        const anchor = getFormulaAnchor(textNode);
        textNode = anchor && anchor.node;
        caretOffset = anchor && anchor.offset;
      }
    }
    if (!textNode || textNode.nodeType !== Node.TEXT_NODE) {
      return null;
    }

    if (level === SCOPE_SENTENCE) {
      const sentenceTarget = expandToSentence(textNode, caretOffset);
      if (sentenceTarget) {
        return {
          kind: "scope",
          node: textNode,
          range: sentenceTarget.range,
          rect: sentenceTarget.rect,
          text: sentenceTarget.text,
          textNodes: sentenceTarget.textNodes,
          textSlices: sentenceTarget.textSlices,
          scopeLevel: SCOPE_SENTENCE,
        };
      }
    }

    const paragraphElement = findScopeParagraphElement(textNode);
    if (level === SCOPE_PARAGRAPH) {
      if (paragraphElement && paragraphElement !== document.body) {
        return createScopeElementTarget(paragraphElement, SCOPE_PARAGRAPH);
      }
    }

    if (level === SCOPE_CONTAINER) {
      const container = paragraphElement && extraction().getComposedParentElement(paragraphElement);
      if (container && container !== document.body && container !== document.documentElement) {
        return createScopeElementTarget(container, SCOPE_CONTAINER);
      }
    }

    return null;
  }

  // The place in the text where a formula stands: in its own text, or, when it is only a drawing, in the text that
  // follows it or else comes before it in the same paragraph.
  function getFormulaAnchor(formula) {
    const ownText = getVisibleTextNodes(formula)[0];
    if (ownText) {
      return { node: ownText, offset: 0 };
    }
    // A displayed formula is a block of its own, so look for the paragraph from its parent.
    const textNodes = getVisibleTextNodes(findScopeParagraphElement(extraction().getComposedParentElement(formula))).filter(hasMeaningfulText);
    const next = textNodes.find(function (node) {
      return formula.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING;
    });
    if (next) {
      // The space after a formula can still belong to the sentence before it.
      return { node: next, offset: next.textContent.search(/\S/) };
    }
    const previous = textNodes[textNodes.length - 1];
    return previous ? { node: previous, offset: previous.textContent.length } : null;
  }

  function expandToSentence(textNode, offset) {
    const paragraphElement = findScopeParagraphElement(textNode) || getElementNode(textNode);
    const textNodes = getVisibleTextNodes(paragraphElement);
    const targetNodeIndex = textNodes.indexOf(textNode);
    if (targetNodeIndex < 0) {
      return null;
    }

    const text = textNodes.map(function (node) { return node.textContent || ""; }).join("");
    if (!text.trim()) {
      return null;
    }

    const localOffset = Number.isFinite(offset) ? offset : 0;
    const absoluteOffset = textNodes.slice(0, targetNodeIndex).reduce(function (total, node) {
      return total + String(node.textContent || "").length;
    }, 0) + Math.min(Math.max(0, localOffset), String(textNode.textContent || "").length);

    const sentences = getSentenceSegments(text);

    let target = sentences[0];
    for (let index = 0; index < sentences.length; index += 1) {
      const sentence = sentences[index];
      const includesOffset = absoluteOffset >= sentence.start
        && (absoluteOffset < sentence.end || (index === sentences.length - 1 && absoluteOffset === sentence.end));
      if (includesOffset) {
        target = sentences[index];
        break;
      }
    }

    const startBoundary = getTextBoundary(textNodes, target.start, false);
    const endBoundary = getTextBoundary(textNodes, Math.min(target.end, text.length), true);
    if (!startBoundary || !endBoundary) {
      return null;
    }

    const sentenceTextNodes = getTextNodesInSlice(textNodes, target.start, target.end);
    const sentenceTextSlices = getTextSlicesInRange(textNodes, target.start, target.end);
    const range = createRangeAcrossBoundaries(startBoundary, endBoundary);
    return {
      range: range,
      rect: getVisibleSentenceRect(textNodes, target.start, target.end),
      text: extraction().collectVisibleLines(paragraphElement, { slices: sentenceTextSlices }).trim(),
      textNodes: sentenceTextNodes,
      textSlices: sentenceTextSlices,
    };
  }

  function getTextNodesInSlice(textNodes, start, end) {
    let consumed = 0;
    return textNodes.filter(function (node) {
      const length = String(node.textContent || "").length;
      const overlaps = end > consumed && start < consumed + length;
      consumed += length;
      return overlaps;
    });
  }

  function getTextSlicesInRange(textNodes, start, end) {
    let consumed = 0;
    const slices = [];
    textNodes.forEach(function (node) {
      const length = String(node.textContent || "").length;
      const startOffset = Math.max(0, start - consumed);
      const endOffset = Math.min(length, end - consumed);
      consumed += length;
      if (endOffset > startOffset) {
        slices.push({ node: node, startOffset: startOffset, endOffset: endOffset });
      }
    });
    return slices;
  }

  function createRangeAcrossBoundaries(startBoundary, endBoundary) {
    if (!startBoundary || !endBoundary || startBoundary.node.getRootNode() !== endBoundary.node.getRootNode()) {
      return null;
    }
    const range = document.createRange();
    try {
      range.setStart(startBoundary.node, startBoundary.offset);
      range.setEnd(endBoundary.node, endBoundary.offset);
      return range;
    } catch (error) {
      return null;
    }
  }

  function getVisibleSentenceRect(textNodes, start, end) {
    let consumed = 0;
    let rect = null;
    textNodes.forEach(function (node) {
      const length = String(node.textContent || "").length;
      const nodeStart = Math.max(0, start - consumed);
      const nodeEnd = Math.min(length, end - consumed);
      consumed += length;
      if (nodeEnd <= nodeStart) {
        return;
      }
      const sliceRange = document.createRange();
      sliceRange.setStart(node, nodeStart);
      sliceRange.setEnd(node, nodeEnd);
      rect = unionRects(rect, getRangeBoundingRect(sliceRange));
    });
    return rect;
  }

  function unionRects(left, right) {
    if (!left) return right;
    if (!right) return left;
    const result = {
      left: Math.min(left.left, right.left),
      top: Math.min(left.top, right.top),
      right: Math.max(left.right, right.right),
      bottom: Math.max(left.bottom, right.bottom),
    };
    result.width = result.right - result.left;
    result.height = result.bottom - result.top;
    return result;
  }

  function getSentenceSegments(text, forceFallback) {
    let sentences = [];
    if (!forceFallback && typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
      const segmenter = new Intl.Segmenter(undefined, { granularity: "sentence" });
      sentences = Array.from(segmenter.segment(text)).map(function (segment) {
        return { start: segment.index, end: segment.index + segment.segment.length };
      });
    } else {
      const sentenceBreaks = /[.!?\u3002\uff01\uff1f]+["'\u201d\u2019)\]]*(?:\s+|$)/g;
      let lastEnd = 0;
      let match;
      while ((match = sentenceBreaks.exec(text)) !== null) {
        sentences.push({ start: lastEnd, end: match.index + match[0].length });
        lastEnd = match.index + match[0].length;
      }
      if (lastEnd < text.length) {
        sentences.push({ start: lastEnd, end: text.length });
      }
    }

    if (!sentences.length) {
      sentences.push({ start: 0, end: text.length });
    }

    return mergeAbbreviationSegments(text, sentences);
  }

  function mergeAbbreviationSegments(text, sentences) {
    return sentences.reduce(function (merged, sentence) {
      const previous = merged[merged.length - 1];
      if (previous && endsWithNonTerminalAbbreviation(text.slice(previous.start, previous.end))) {
        previous.end = sentence.end;
        return merged;
      }
      merged.push({ start: sentence.start, end: sentence.end });
      return merged;
    }, []);
  }

  function endsWithNonTerminalAbbreviation(value) {
    const trimmed = String(value || "").trim();
    return /(?:\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|Mt|No)\.|\b(?:e\.g|i\.e)\.|(?:\b[A-Z]\.){2,})$/i.test(trimmed);
  }

  function findScopeParagraphElement(node) {
    let element = extraction().getEnclosingFormula(node) || getElementNode(node);
    while (element && element !== document.body && element !== document.documentElement) {
      const display = window.getComputedStyle ? window.getComputedStyle(element).display : "";
      if (/^(P|LI|TD|TH)$/.test(element.nodeName) || display === "block" || display === "list-item" || display === "flex" || display === "grid") {
        return element;
      }
      element = extraction().getComposedParentElement(element);
    }
    return null;
  }

  function getVisibleTextNodes(root) {
    if (!root || !isNodeVisible(root)) {
      return [];
    }
    const nodes = [];
    collectComposedTextNodes(root, nodes);
    return nodes;
  }

  // The caller has checked that the node's ancestors are visible.
  function collectComposedTextNodes(node, nodes) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (String(node.textContent || "").length) {
        nodes.push(node);
      }
      return;
    }
    if (node.nodeType === Node.ELEMENT_NODE && isElementShown(node, window.getComputedStyle(node))) {
      extraction().getComposedChildren(node).forEach(function (child) {
        collectComposedTextNodes(child, nodes);
      });
    }
  }

  function getTextBoundary(textNodes, absoluteOffset, isEnd) {
    let consumed = 0;
    for (let index = 0; index < textNodes.length; index += 1) {
      const node = textNodes[index];
      const length = String(node.textContent || "").length;
      const next = consumed + length;
      if (absoluteOffset < next || (isEnd && absoluteOffset <= next) || index === textNodes.length - 1) {
        return { node: node, offset: Math.min(length, Math.max(0, absoluteOffset - consumed)) };
      }
      consumed = next;
    }
    return null;
  }

  function createScopeElementTarget(element, level) {
    const textNodes = getVisibleTextNodes(element);
    return {
      kind: "scope",
      node: element,
      rect: element.getBoundingClientRect ? element.getBoundingClientRect() : null,
      text: extraction().trimBlankLines(extraction().collectVisibleLines(element, {
        skip: function (child) { return child !== element && extraction().isCodeExtra(child); },
      })),
      textNodes: textNodes,
      textSlices: textNodes.map(createWholeTextSlice),
      scopeLevel: level,
    };
  }

  function resolvePrecisionTarget(sourceNode, options) {
    const localContext = options || {};
    const sourceElement = getElementNode(sourceNode);
    if (localContext.ignoreSelectionPointer && isEditorInput(sourceElement)) {
      const text = readEditorSelection(sourceElement).text;
      if (text.trim()) {
        return { kind: "selection", rect: sourceElement.getBoundingClientRect(), text: text, node: sourceElement };
      }
      // Without a selection the field of Ace holds the line of the caret, but that of Monaco lines that nobody chose.
      if (!sourceElement.matches("textarea.ace_text-input") || sourceElement.selectionEnd > sourceElement.selectionStart) {
        return null;
      }
    }
    // The shortcut may mean the focused button, link or field; then the place of the mouse says nothing.
    const isFocusTarget = localContext.ignoreSelectionPointer && sourceElement !== hoverState.hoveredElement && isFocusStop(sourceElement);
    const pointerClientX = isFocusTarget ? null : hoverState.pointerClientX;
    const pointerClientY = isFocusTarget ? null : hoverState.pointerClientY;
    const clientX = Number.isFinite(localContext.clientX) ? localContext.clientX : pointerClientX;
    const clientY = Number.isFinite(localContext.clientY) ? localContext.clientY : pointerClientY;

    if (localContext.preferSelection !== false) {
      const selectionTarget = getSelectionTarget(
        sourceElement,
        localContext.ignoreSelectionPointer ? null : clientX,
        localContext.ignoreSelectionPointer ? null : clientY
      );
      if (selectionTarget) {
        return selectionTarget;
      }
    }

    const requestedScopeLevel = isFocusTarget ? SCOPE_EXACT
      : Number.isFinite(localContext.scopeLevel) ? localContext.scopeLevel : hoverState.scopeLevel;
    const scopeClientX = hoverState.scopeAnchorClientX !== null ? hoverState.scopeAnchorClientX : clientX;
    const scopeClientY = hoverState.scopeAnchorClientY !== null ? hoverState.scopeAnchorClientY : clientY;
    if (requestedScopeLevel !== SCOPE_EXACT) {
      const scopedTarget = resolveScopedTarget(sourceElement, scopeClientX, scopeClientY, requestedScopeLevel, hoverState.scopeBaseTarget);
      if (scopedTarget) {
        return scopedTarget;
      }
    }

    const editorRows = getEditorLine(clientX, clientY);
    if (editorRows) {
      const rect = editorRows.map(function (row) { return row.getBoundingClientRect(); }).reduce(unionRects);
      return { kind: "code", container: editorRows[0], rows: editorRows, rect: rect, node: editorRows[0] };
    }
    if (editorRows === null) {
      return null;
    }

    const fallbackElement = getDeepElementTarget(sourceElement, clientX, clientY);
    let semanticElement = extraction().getClosestSemanticElement(fallbackElement);
    let deepTextTarget = semanticElement ? null : getDeepTextTarget(clientX, clientY, fallbackElement);
    // The caret snaps to the nearest text, however far, and the page itself would be copied as a whole.
    if (Number.isFinite(clientX) && Number.isFinite(clientY) && isPageRoot(fallbackElement)
      && !(deepTextTarget && isPointNearRect(deepTextTarget.rect, clientX, clientY, BLANK_SPACE_TOLERANCE))) {
      // A shortcut may still mean the focused button, link or field, but never a focused container such as <main>.
      semanticElement = localContext.ignoreSelectionPointer ? extraction().getClosestSemanticElement(sourceElement) : null;
      if (!semanticElement) {
        return null;
      }
      deepTextTarget = null;
    }
    const preliminaryTarget = deepTextTarget || createElementTarget(semanticElement || fallbackElement);
    if (!preliminaryTarget) {
      return null;
    }

    const extractionContext = extraction().resolveExtractionContext(preliminaryTarget);
    if (!extractionContext) {
      return preliminaryTarget;
    }

    switch (extractionContext.kind) {
      case "selection":
      case "scope":
        return extractionContext;
      case "table":
        return { kind: "table", table: extractionContext.table, rect: extractionContext.table.getBoundingClientRect(), node: extractionContext.table };
      case "code":
        return { kind: "code", container: extractionContext.container, rect: extractionContext.container.getBoundingClientRect(), node: extractionContext.container };
      case "list":
        return { kind: "list", container: extractionContext.container, rect: extractionContext.container.getBoundingClientRect(), node: extractionContext.container };
      case "link":
        return { kind: "link", anchor: extractionContext.anchor, rect: extractionContext.anchor.getBoundingClientRect(), node: extractionContext.anchor };
      case "action":
        if (!extractionContext.label) {
          return null;
        }
        return {
          kind: "action",
          element: extractionContext.element,
          label: extractionContext.label,
          labelSource: extractionContext.labelSource,
          rect: extractionContext.element.getBoundingClientRect(),
          node: extractionContext.element,
        };
      case "image":
        return { kind: "image", element: extractionContext.element, rect: extractionContext.element.getBoundingClientRect(), node: extractionContext.element };
      case "control":
        return { kind: "control", element: extractionContext.element, rect: extractionContext.element.getBoundingClientRect(), node: extractionContext.element };
      case "text": {
        let rect = null;
        if (extractionContext.node && extractionContext.node.nodeType === Node.TEXT_NODE) {
          rect = getTextRunRect(extractionContext.node);
        } else if (extractionContext.node && extractionContext.node.getBoundingClientRect) {
          rect = extractionContext.node.getBoundingClientRect();
        }
        return {
          kind: "text",
          node: extractionContext.node,
          caretOffset: extractionContext.node === preliminaryTarget.node ? preliminaryTarget.caretOffset : undefined,
          rect: rect || preliminaryTarget.rect,
        };
      }
      default:
        return preliminaryTarget;
    }
  }

  function getSelectionTarget(sourceElement, clientX, clientY) {
    const selection = window.getSelection ? window.getSelection() : null;
    if (selection && selection.rangeCount && !selection.isCollapsed) {
      const selectionText = String(selection.toString() || "").trim();
      if (selectionText) {
        const range = selection.getRangeAt(0).cloneRange();
        const rect = getRangeBoundingRect(range);
        const commonNode = selection.anchorNode || range.commonAncestorContainer;
        if ((!Number.isFinite(clientX) || !Number.isFinite(clientY)) || isPointInsideRect(rect, clientX, clientY) || (sourceElement && commonNode && sourceElement.contains(getElementNode(commonNode)))) {
          return {
            kind: "selection",
            range: range,
            rect: rect,
            text: selectionText,
            node: commonNode,
          };
        }
      }
    }

    const activeElement = getDeepActiveElement(document);
    if (activeElement && (activeElement.nodeName == "INPUT" || activeElement.nodeName == "TEXTAREA") && !isEditorInput(activeElement)) {
      const start = typeof activeElement.selectionStart == "number" ? activeElement.selectionStart : 0;
      const end = typeof activeElement.selectionEnd == "number" ? activeElement.selectionEnd : 0;
      if (end > start) {
        const selectedText = String(activeElement.value || "").slice(start, end).trim();
        if (selectedText && (!sourceElement || sourceElement === activeElement || activeElement.contains(sourceElement))) {
          return {
            kind: "selection",
            rect: activeElement.getBoundingClientRect(),
            text: selectedText,
            node: activeElement,
          };
        }
      }
    }

    return null;
  }

  function isEditorInput(element) {
    return !!element && !!element.matches && element.matches(EDITOR_INPUT_SELECTOR);
  }

  // The hidden field of an editor holds only a part of a long selection, or none of it; the editor itself answers a copy
  // with all of it. An event of our own asks for it, so nothing the page does to the event can reach the clipboard.
  function readEditorSelection(input) {
    const event = new ClipboardEvent("copy", { clipboardData: new DataTransfer(), cancelable: true });
    context.state.suppressNativeCopyTracking = true;
    input.dispatchEvent(event);
    context.state.suppressNativeCopyTracking = false;
    return {
      text: event.defaultPrevented ? event.clipboardData.getData("text/plain") : "",
      // Without a selection Monaco gives the line of the caret, and says so.
      isCaretLine: event.clipboardData.getData("vscode-editor-data").includes('"isFromEmptySelection":true'),
    };
  }

  function isPageRoot(element) {
    return element === document.body || element === document.documentElement;
  }

  function isPointNearRect(rect, clientX, clientY, distance) {
    return !!rect && clientX >= rect.left - distance && clientX <= rect.right + distance
      && clientY >= rect.top - distance && clientY <= rect.bottom + distance;
  }

  function getDeepTextTarget(clientX, clientY, sourceNode) {
    // The caret would land in the lines that lie over a view zone.
    if (!Number.isFinite(clientX) || !Number.isFinite(clientY) || extraction().getClosestMatchingElement(sourceNode, VIEW_ZONE_SELECTOR)) {
      return null;
    }

    const range = getCaretRangeAtPoint(clientX, clientY, sourceNode);
    if (!range) {
      return null;
    }

    const node = range.startContainer;
    if (node && node.nodeType == Node.TEXT_NODE && String(node.textContent || "").trim() && isNodeVisible(node)
      && !extraction().isIconName(node)) {
      return {
        kind: "text",
        node: node,
        caretOffset: range.startOffset,
        rect: getTextRunRect(node),
      };
    }

    return null;
  }

  // Frameworks split one text into neighbouring nodes, often with a comment between them.
  function getTextRun(node) {
    const run = [node];
    ["previousSibling", "nextSibling"].forEach(function (side) {
      for (let sibling = node[side]; sibling && /^(3|8)$/.test(sibling.nodeType); sibling = sibling[side]) {
        if (sibling.nodeType === Node.TEXT_NODE) {
          run[side === "nextSibling" ? "push" : "unshift"](sibling);
        }
      }
    });
    return run;
  }

  function getTextRunRect(node) {
    const run = getTextRun(node);
    const range = document.createRange();
    range.setStartBefore(run[0]);
    range.setEndAfter(run[run.length - 1]);
    return getRangeBoundingRect(range);
  }

  // The line of a code editor at the height of the mouse, as the elements it is drawn in. The element under the mouse is not enough: Ace's text takes no
  // pointer events, Monaco's cursor can cover a line, and a blank line holds no text to stop at.
  // Null stands for a part of an editor without a line, such as its minimap; undefined leaves the point to the page.
  function getEditorLine(clientX, clientY) {
    if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) {
      return undefined;
    }
    const element = getElementAtPoint(clientX, clientY);
    const pinnedLines = extraction().getClosestMatchingElement(element, ".monaco-editor .sticky-widget");
    if (pinnedLines) {
      const pinnedLine = findLineAt(pinnedLines.querySelectorAll(".sticky-line-content"), clientY);
      return pinnedLine ? [pinnedLine] : null;
    }
    const editor = extraction().getClosestMatchingElement(element, ".CodeMirror, .ace_editor, .monaco-editor");
    // Highlighted code without an editor can use the same class. A widget has a text of its own.
    if (!editor || !editor.querySelector(".CodeMirror-lines, .ace_text-layer, .view-lines")
      || extraction().getClosestMatchingElement(element, ".contentWidgets, .overlayWidgets, .overflowingContentWidgets, .overflowingOverlayWidgets, "
        + ".CodeMirror-linewidget, .CodeMirror-dialog, .ace_lineWidgetContainer, .ace_search")) {
      return undefined;
    }
    if (!extraction().getClosestMatchingElement(element, ".CodeMirror-lines, .CodeMirror-gutters, .ace_content, .ace_gutter, "
      + ".monaco-editor .lines-content, .monaco-editor .margin")) {
      return null;
    }
    const line = findLineAt(editor.querySelectorAll("pre.CodeMirror-line, .ace_text-layer > *, .view-lines > .view-line"), clientY);
    if (line) {
      // The deleted lines of an inline diff lie in a view zone, which has places of its own and no numbers.
      return extraction().getClosestMatchingElement(line, VIEW_ZONE_SELECTOR) ? [line] : getWrappedRows(editor, line);
    }
    return hasMeaningfulText(extraction().getClosestMatchingElement(element, VIEW_ZONE_SELECTOR)) ? undefined : null;
  }

  function findLineAt(lines, clientY) {
    return Array.from(lines).find(function (line) {
      const rect = line.getBoundingClientRect();
      return clientY >= rect.top && clientY < rect.bottom;
    });
  }

  // Monaco draws each row of a wrapped line as a line of its own, in no order; only the first has a number in the margin.
  function getWrappedRows(editor, line) {
    const numbers = new Map(Array.from(editor.querySelectorAll(".margin-view-overlays .line-numbers"), function (number) {
      return [number.parentElement.offsetTop, number];
    }));
    const lines = [];
    Array.from(numbers.size ? line.parentElement.children : []).sort(function (left, right) {
      return left.offsetTop - right.offsetTop;
    }).forEach(function (row) {
      const number = numbers.get(row.offsetTop);
      if (number || !lines.length) {
        lines.push({ number: number, rows: [] });
      }
      lines[lines.length - 1].rows.push(row);
    });
    // An editor can also number only some of its lines, such as every tenth. Then a single number proves nothing, not even
    // the first, and several jump without folded code or a relative count to explain it.
    const isEveryLineNumbered = lines.every(function (current, index) {
      const previous = lines[index - 1];
      return previous && previous.number
        ? current.number.textContent - previous.number.textContent <= 1
          || !!current.number.querySelector(".relative-current-line-number")
          || previous.rows.some(function (row) { return !!row.querySelector(".inline-folded"); })
        : lines.length > index + 1;
    });
    return isEveryLineNumbered && lines.length ? lines.find(function (candidate) { return candidate.rows.includes(line); }).rows : [line];
  }

  function getDeepElementTarget(sourceElement, clientX, clientY) {
    const element = Number.isFinite(clientX) && Number.isFinite(clientY)
      ? getElementAtPoint(clientX, clientY)
      : sourceElement;
    return getClosestMeaningfulElement(element || sourceElement);
  }

  function getCaretRangeAtPoint(clientX, clientY, sourceNode) {
    if (document.caretPositionFromPoint) {
      const shadowRoots = getOpenShadowRootChain(sourceNode);
      let position;
      try {
        position = document.caretPositionFromPoint(
          clientX,
          clientY,
          shadowRoots.length ? { shadowRoots: shadowRoots } : undefined
        );
      } catch (error) {
        position = document.caretPositionFromPoint(clientX, clientY);
      }
      if (position && position.offsetNode) {
        if (position.offsetNode.nodeType !== Node.TEXT_NODE && position.offset > position.offsetNode.childNodes.length) {
          return null;
        }

        const range = document.createRange();
        try {
          range.setStart(position.offsetNode, position.offset);
          range.setEnd(position.offsetNode, position.offset);
          return range;
        } catch (error) {
          return null;
        }
      }
    }

    if (document.caretRangeFromPoint) {
      return document.caretRangeFromPoint(clientX, clientY);
    }

    return null;
  }

  function getOpenShadowRootChain(node) {
    const roots = [];
    let current = getElementNode(node);
    while (current && typeof current.getRootNode === "function") {
      const root = current.getRootNode();
      if (!root || !root.host) {
        break;
      }
      roots.push(root);
      current = root.host;
    }
    return roots;
  }

  function getClosestMeaningfulElement(element) {
    const initialElement = getElementNode(element);
    const semanticElement = extraction().getClosestSemanticElement(initialElement);
    if (semanticElement) {
      return semanticElement;
    }

    // KaTeX draws a root sign as an SVG over the formula; MathJax can draw a whole formula as one.
    const formula = extraction().getEnclosingFormula(initialElement);
    if (isGraphicOnlyTarget(initialElement) && !formula) {
      return null;
    }

    let current = initialElement;
    while (current) {
      const tagName = current.nodeName.toUpperCase();
      if (hasMeaningfulText(current) || current === formula || tagName == "IMG" || tagName == "INPUT" || tagName == "TEXTAREA" || tagName == "SELECT") {
        return current;
      }
      current = extraction().getComposedParentElement(current);
    }
    return null;
  }

  function isGraphicOnlyTarget(element) {
    let current = element;
    while (current) {
      const tagName = current.nodeName.toUpperCase();
      if (["SVG", "PATH", "CIRCLE", "ELLIPSE", "G", "LINE", "POLYGON", "POLYLINE", "RECT", "USE"].includes(tagName)) {
        return true;
      }
      if (String(current.textContent || "").trim()) {
        return false;
      }
      current = current.parentElement;
    }
    return false;
  }

  function createElementTarget(element) {
    if (!element) {
      return null;
    }

    return {
      kind: "element",
      node: element,
      rect: element.getBoundingClientRect ? element.getBoundingClientRect() : null,
    };
  }

  function hasMeaningfulText(node) {
    if (!node) {
      return false;
    }
    if (node.nodeType == Node.TEXT_NODE) {
      return String(node.textContent || "").trim().length > 0;
    }
    if (node.nodeType != Node.ELEMENT_NODE) {
      return false;
    }
    const semanticElement = extraction().getClosestSemanticElement(node);
    if (semanticElement === node && extraction().resolveExtractionContext(createElementTarget(node)).kind == "action") {
      return !!extraction().getAccessibleActionLabel(node).text;
    }
    if (node.nodeName.toUpperCase() == "IMG") {
      return !!extraction().getImageText(node);
    }
    // An element with a text for screen readers alone, such as the label of a field, does not stand for the box around it.
    return extraction().hasVisibleText(node, true);
  }

  function isNodeVisible(node) {
    let current = getElementNode(node);
    if (!current) {
      return false;
    }

    while (current) {
      if (!isElementShown(current, window.getComputedStyle ? window.getComputedStyle(current) : null)) {
        return false;
      }
      current = extraction().getComposedParentElement(current);
    }
    return true;
  }

  // Looks at the element alone; isNodeVisible also checks its ancestors. Text that only screen readers get counts
  // as shown when withSpoken is set.
  function isElementShown(element, style, withSpoken) {
    if (element.hidden || isFolded(element) || NEVER_SHOWN.test(element.nodeName)
      || (style && (style.display == "none" || style.visibility == "hidden" || style.contentVisibility == "hidden" || isBlurred(style)))) {
      return false;
    }
    if (isAriaHidden(element)) {
      return isSeenThoughAriaHidden(element, style);
    }
    // A formula out of sight, or a text whose drawing is split into pieces, is read in place of the drawing.
    return withSpoken || !isOutOfSight(element, style) || holdsMath(element) || getSiblings(element).some(function (sibling) {
      return isAriaHidden(sibling) && haveSameWords(sibling, element);
    });
  }

  function isAriaHidden(element) {
    return element.getAttribute("aria-hidden") == "true";
  }

  function isFolded(element) {
    const parent = element.parentElement;
    return !!parent && isClosed(parent) && element !== parent.querySelector(":scope > summary");
  }

  // A page can show the content of a <details> without opening it, as an accordion does on a wide screen.
  function isClosed(element) {
    return element.nodeName == "DETAILS" && !element.open
      && !(CSS.supports("selector(::details-content)") && window.getComputedStyle(element, "::details-content").contentVisibility === "visible");
  }

  // Such text can be guessed at but not read: a masked key or a spoiler.
  function isBlurred(style) {
    const blur = /blur\(([\d.]+)/.exec(style.filter);
    return !!blur && blur[1] > 1;
  }

  // aria-hidden speaks to screen readers only. Its text is on the page, unless it is a mere sign, such as the # of a
  // heading, or draws what an element for screen readers beside it says better.
  function isSeenThoughAriaHidden(element, style) {
    if (element.nodeName == "IMG") {
      return !!extraction().getTexSource(element);
    }
    const siblings = getSiblings(element);
    return (style.display === "contents" || element.checkVisibility({ checkOpacity: true })) && !isFaint(element, style)
      && !isClippedAway(style) && !isOutOfSight(element, style)
      && (findWord(element) || siblings.some(function (sibling) { return isAriaHidden(sibling) && findWord(sibling); }))
      && !siblings.some(function (sibling) {
        return holdsMath(sibling) || (isOutOfSight(sibling, window.getComputedStyle(sibling)) && haveSameWords(element, sibling));
      })
      && !isCutOff(element);
  }

  // The ways to hide text from the eye but not from screen readers.
  function isOutOfSight(element, style) {
    if (!style || !/^(absolute|fixed)$/.test(style.position)) {
      return false;
    }
    const clip = style.clip === "auto" ? [] : String(style.clip).match(/-?[\d.]+|auto/g) || [];
    return clip[1] - clip[3] <= 1 || clip[2] - clip[0] <= 1
      || isClippedAway(style)
      || ((parseFloat(style.left) <= -999 || parseFloat(style.top) <= -999) && isFarAway(element))
      || (/hidden|clip/.test(style.overflowX) && parseFloat(style.width) <= 1)
      || (/hidden|clip/.test(style.overflowY) && parseFloat(style.height) <= 1);
  }

  function isClippedAway(style) {
    return /^(inset\((50%|(?:[^r)]* )?100%)|circle\(0(px|%)|polygon\(0px 0px, 0px 0px, 0px 0px)/.test(style.clipPath);
  }

  function isFaint(element, style) {
    // A gradient or an outline draws the letters of a text without a color; the gradient can lie on a box around it.
    let box = isTransparent(style.webkitTextFillColor) && !parseFloat(style.webkitTextStrokeWidth) ? element : null;
    const isColorless = !!box;
    while (box && !/text/.test(window.getComputedStyle(box).backgroundClip)) {
      box = box.parentElement;
    }
    return style.opacity < 0.1 || (isColorless && !box);
  }

  // The track of a slider or a panned canvas has such a place too, but its content, which can stick out of it, reaches
  // into the window or the box it is placed in.
  function isFarAway(element) {
    const rect = element.getBoundingClientRect();
    const holder = element.offsetParent;
    return ![{ left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight }, holder && holder.getBoundingClientRect()].some(function (frame) {
      return !!frame && rect.left < frame.right && rect.top < frame.bottom
        && rect.left + Math.max(rect.width, element.scrollWidth) > frame.left && rect.top + Math.max(rect.height, element.scrollHeight) > frame.top;
    });
  }

  // Closed panels and the other slides of a carousel are often aria-hidden, and only cut off by a box around them.
  // shortcut: looks at the two nearest boxes, look further when a slider nests its slides deeper.
  function isCutOff(element) {
    const rect = element.getBoundingClientRect();
    // Scaled down to nothing or turned on its edge.
    if ((element.offsetWidth && !Math.round(rect.width)) || (element.offsetHeight && !Math.round(rect.height))) {
      return true;
    }
    const boxes = [element];
    if (rect.width && rect.height) {
      if (isOffPage(element, rect)) {
        return true;
      }
      const parent = element.parentElement;
      boxes.push(parent, parent && parent.parentElement);
    } else {
      // What sticks out of an element without a size of its own can still be cut off by a box inside it.
      const word = findWord(element);
      for (let box = word && word.parentElement; box && box !== element; box = box.parentElement) {
        boxes.push(box);
      }
    }
    return boxes.some(function (box) {
      const style = box && window.getComputedStyle(box);
      if (!style || !/hidden|clip/.test(style.overflow)) {
        return false;
      }
      const frame = box.getBoundingClientRect();
      // A box that scrolls one way can be hidden the other way.
      return (/hidden|clip/.test(style.overflowX) && Math.min(rect.right, frame.right) - Math.max(rect.left, frame.left) <= 1)
        || (/hidden|clip/.test(style.overflowY) && Math.min(rect.bottom, frame.bottom) - Math.max(rect.top, frame.top) <= 1);
    });
  }

  // No scrolling reaches what lies before the start of the page, or beside the window in a fixed box that does not scroll.
  function isOffPage(element, rect) {
    if (isInWindow(rect)) {
      return false;
    }
    let right = rect.right;
    let bottom = rect.bottom;
    for (let box = element.parentElement; box; box = box.parentElement) {
      right += box.scrollLeft;
      bottom += box.scrollTop;
    }
    if (right <= 0 || bottom <= 0) {
      return true;
    }
    let box = element;
    while (box.offsetParent) {
      box = box.offsetParent;
    }
    if (window.getComputedStyle(box).position !== "fixed") {
      return false;
    }
    let scroller = element.parentElement;
    while (scroller && !/auto|scroll/.test(window.getComputedStyle(scroller).overflow)) {
      scroller = scroller === box ? null : scroller.parentElement;
    }
    return !scroller || !isInWindow(scroller.getBoundingClientRect());
  }

  function isInWindow(rect) {
    return rect.left < window.innerWidth && rect.top < window.innerHeight && rect.right > 0 && rect.bottom > 0;
  }

  function getSiblings(element) {
    return [element.previousElementSibling, element.nextElementSibling].filter(Boolean);
  }

  function holdsMath(element) {
    return [element, element.firstElementChild].some(function (node) { return !!node && node.nodeName == "math"; });
  }

  // Stops at the first word, since a page can be aria-hidden as a whole while a dialog is open.
  function findWord(element) {
    if (element.nodeName == "svg" && !element.querySelector("text")) {
      return null;
    }
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      if (/[\p{L}\p{N}]/u.test(walker.currentNode.data)) {
        return walker.currentNode;
      }
    }
    return null;
  }

  // Reads the first element only until it differs, since that can be the whole page.
  function haveSameWords(element, other) {
    let rest = getWords(other);
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const words = getWords(walker.currentNode);
      if (!rest.startsWith(words)) {
        return false;
      }
      rest = rest.slice(words.length);
    }
    return !rest;
  }

  function getWords(node) {
    return node.textContent.replace(/[^\p{L}\p{N}]+/gu, "");
  }

  // A label that rolls over or a row that never ends shows its text twice; the copy is aria-hidden.
  function isRepeat(node) {
    return node.nodeType == Node.ELEMENT_NODE && isAriaHidden(node) && ["previousElementSibling", "nextElementSibling"].some(function (side) {
      let sibling = node[side];
      // shortcut: ten copies in a row, raise it when a page repeats a text more often.
      for (let count = 0; count < 10 && sibling && isAriaHidden(sibling) && haveSameWords(sibling, node); count += 1) {
        sibling = sibling[side];
      }
      return !!sibling && !isAriaHidden(sibling) && haveSameWords(sibling, node) && isElementShown(sibling, window.getComputedStyle(sibling));
    });
  }

  function getRangeBoundingRect(range) {
    if (!range) {
      return null;
    }

    const rects = Array.from(range.getClientRects ? range.getClientRects() : []).filter(function (rect) {
      return rect.width > 0 && rect.height > 0;
    });
    if (!rects.length) {
      const fallback = range.getBoundingClientRect ? range.getBoundingClientRect() : null;
      return fallback && fallback.width > 0 && fallback.height > 0 ? fallback : null;
    }

    return rects.reduce(function (acc, current) {
      if (!acc) {
        return {
          left: current.left,
          top: current.top,
          right: current.right,
          bottom: current.bottom,
          width: current.width,
          height: current.height,
        };
      }

      const left = Math.min(acc.left, current.left);
      const top = Math.min(acc.top, current.top);
      const right = Math.max(acc.right, current.right);
      const bottom = Math.max(acc.bottom, current.bottom);
      return {
        left: left,
        top: top,
        right: right,
        bottom: bottom,
        width: right - left,
        height: bottom - top,
      };
    }, null);
  }

  function isPointInsideRect(rect, clientX, clientY) {
    if (!rect || !Number.isFinite(clientX) || !Number.isFinite(clientY)) {
      return false;
    }
    return clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;
  }

  function shouldIgnoreElement(node) {
    if (!settings().avoidEditable) {
      return false;
    }
    let element = getElementNode(node);
    let isNewTree = true;
    while (element) {
      // The check covers every ancestor in the same tree, except for a form field, which it leaves out itself.
      if (isNewTree && utils.isEditableSurface(element)) {
        return true;
      }
      const parent = extraction().getComposedParentElement(element);
      isNewTree = parent !== element.parentElement || /^(INPUT|TEXTAREA|SELECT)$/i.test(element.nodeName);
      element = parent;
    }
    return false;
  }

  function getPrecisionTargetIdentity(target) {
    if (!target) {
      return null;
    }
    return target.node || target.element || target.anchor || target.table || target.container || null;
  }

  function isSamePrecisionTarget(left, right) {
    if (!left || !right || left.kind !== right.kind) {
      return false;
    }
    if (left.kind === "text" && left.node && right.node && left.node.nodeType === Node.TEXT_NODE && right.node.nodeType === Node.TEXT_NODE) {
      const leftSentence = expandToSentence(left.node, left.caretOffset);
      const rightSentence = expandToSentence(right.node, right.caretOffset);
      if (leftSentence && rightSentence) {
        return areTextSlicesEqual(leftSentence.textSlices, rightSentence.textSlices);
      }
    }
    return getPrecisionTargetIdentity(left) === getPrecisionTargetIdentity(right);
  }

  function doesTargetContain(containerTarget, innerTarget) {
    if (Array.isArray(containerTarget && containerTarget.textSlices) || Array.isArray(innerTarget && innerTarget.textSlices)) {
      return doTextSlicesContain(getTargetTextSlices(containerTarget), getTargetTextSlices(innerTarget));
    }

    const containerRange = getTargetRange(containerTarget);
    const innerRange = getTargetRange(innerTarget);
    if (containerRange && innerRange && rangesShareRoot(containerRange, innerRange)) {
      try {
        return containerRange.compareBoundaryPoints(Range.START_TO_START, innerRange) <= 0
          && containerRange.compareBoundaryPoints(Range.END_TO_END, innerRange) >= 0;
      } catch (error) {
        // Fall back to composed text-node containment below.
      }
    }

    return doTextSlicesContain(getTargetTextSlices(containerTarget), getTargetTextSlices(innerTarget));
  }

  function doTextSlicesContain(containerTextSlices, innerTextSlices) {
    return innerTextSlices.length > 0 && innerTextSlices.every(function (innerSlice) {
      return containerTextSlices.some(function (containerSlice) {
        return containerSlice.node === innerSlice.node
          && containerSlice.startOffset <= innerSlice.startOffset
          && containerSlice.endOffset >= innerSlice.endOffset;
      });
    });
  }

  function rangesShareRoot(left, right) {
    return left.startContainer.getRootNode() === left.endContainer.getRootNode()
      && left.startContainer.getRootNode() === right.startContainer.getRootNode()
      && right.startContainer.getRootNode() === right.endContainer.getRootNode();
  }

  function getTargetTextSlices(target) {
    if (!target) {
      return [];
    }
    if (Array.isArray(target.textSlices)) {
      return target.textSlices;
    }
    if (Array.isArray(target.textNodes)) {
      return target.textNodes.map(createWholeTextSlice);
    }
    const node = target.node || target.element || target.anchor || target.table || target.container;
    if (!node) {
      return [];
    }
    if (node.nodeType === Node.TEXT_NODE) {
      return getTextRun(node).map(createWholeTextSlice);
    }
    const slices = getVisibleTextNodes(node).map(createWholeTextSlice);
    if (!slices.length && extraction().getEnclosingFormula(node)) {
      // A formula that is only a drawing stands at one place in the text around it.
      const anchor = getFormulaAnchor(node);
      return anchor ? [{ node: anchor.node, startOffset: anchor.offset, endOffset: anchor.offset }] : [];
    }
    return slices;
  }

  function createWholeTextSlice(node) {
    return { node: node, startOffset: 0, endOffset: String(node && node.textContent || "").length };
  }

  function areTextSlicesEqual(left, right) {
    return Array.isArray(left)
      && Array.isArray(right)
      && left.length === right.length
      && left.every(function (slice, index) {
        const other = right[index];
        return other
          && slice.node === other.node
          && slice.startOffset === other.startOffset
          && slice.endOffset === other.endOffset;
      });
  }

  function getTargetRange(target) {
    if (!target) {
      return null;
    }
    if (target.range && typeof target.range.cloneRange === "function") {
      return target.range.cloneRange();
    }

    const node = target.node || target.element || target.anchor || target.table || target.container;
    if (!node) {
      return null;
    }

    const range = document.createRange();
    try {
      range.selectNodeContents(node);
      return range;
    } catch (error) {
      return null;
    }
  }

  function resetScopeState() {
    hoverState.scopeLevel = SCOPE_EXACT;
    hoverState.scopeAnchorClientX = null;
    hoverState.scopeAnchorClientY = null;
    hoverState.scopeBaseTarget = null;
  }

  function resolveShortcutTarget() {
    return resolveShortcut().target;
  }

  // Every frame of a tab has its own candidate; the background gives the shortcut to the frame with the highest rank.
  function getShortcutRank() {
    return { rank: resolveShortcut().rank, pointerTime: hoverState.pointerTime };
  }

  function resolveShortcut() {
    // Selection and focus count only in the frame the user is in: not when a child frame holds
    // focus, and not in a subframe without focus (its selection is stale).
    const activeElement = getDeepActiveElement(document);
    const ownsFocus = (window === window.top || document.hasFocus()) && !isFrameElement(activeElement);

    const selection = window.getSelection ? window.getSelection() : null;
    if (ownsFocus && selection && selection.rangeCount && !selection.isCollapsed && String(selection.toString() || "").trim()) {
      return { rank: 5, target: selection.anchorNode || selection.getRangeAt(0).commonAncestorContainer };
    }

    if (ownsFocus && activeElement && (activeElement.nodeName == "INPUT" || activeElement.nodeName == "TEXTAREA")) {
      const start = typeof activeElement.selectionStart == "number" ? activeElement.selectionStart : 0;
      const end = typeof activeElement.selectionEnd == "number" ? activeElement.selectionEnd : 0;
      if (end > start) {
        return { rank: 5, target: activeElement };
      }
    }
    // Monaco with EditContext shows its selection nowhere on the page, so only the editor can tell.
    if (ownsFocus && activeElement && activeElement.nodeName != "TEXTAREA" && isEditorInput(activeElement)) {
      const selected = readEditorSelection(activeElement);
      if (selected.text.trim() && !selected.isCaretLine) {
        return { rank: 5, target: activeElement };
      }
    }
    const focusedElement = ownsFocus && activeElement && activeElement !== document.body && activeElement !== document.documentElement
      ? activeElement
      : null;
    const isStopFocused = !!focusedElement && isFocusStop(focusedElement);
    // A mouse click leaves the focus behind on a button; only keyboard focus beats the element under the mouse.
    // A text field always looks focused by keyboard, so there the mouse decides.
    if (isStopFocused && focusedElement.matches(":focus-visible:not(" + TEXT_ENTRY_SELECTOR + ")")) {
      return { rank: 4, target: focusedElement };
    }

    const hoveredElement = hoverState.hoveredElement && hoverState.hoveredElement.isConnected ? hoverState.hoveredElement : null;
    if (isFrameElement(hoveredElement)) {
      // What is under the mouse belongs to the frame inside it.
      return { rank: 0, target: null };
    }
    if (hoveredElement && !isPageRoot(hoveredElement)) {
      return { rank: 3, target: hoveredElement };
    }

    if (isStopFocused || (focusedElement && shouldIgnoreElement(focusedElement))) {
      return { rank: 2, target: focusedElement };
    }
    return { rank: hoveredElement ? 1 : 0, target: hoveredElement };
  }

  // A script can focus a container such as <main tabindex="-1">; that does not mean "copy all of it".
  function isFocusStop(element) {
    return !!element && (element.tabIndex >= 0 || !!extraction().getClosestSemanticElement(element));
  }

  function isFrameElement(element) {
    return !!element && (element.nodeName == "IFRAME" || element.nodeName == "FRAME");
  }

  function getDeepActiveElement(root) {
    let activeElement = root && root.activeElement;
    while (activeElement && activeElement.shadowRoot && activeElement.shadowRoot.activeElement) {
      activeElement = activeElement.shadowRoot.activeElement;
    }
    return activeElement || null;
  }

  function getNativeCopiedText() {
    const activeElement = getDeepActiveElement(document);
    if (activeElement && (activeElement.nodeName == "INPUT" || activeElement.nodeName == "TEXTAREA")) {
      const start = typeof activeElement.selectionStart == "number" ? activeElement.selectionStart : 0;
      const end = typeof activeElement.selectionEnd == "number" ? activeElement.selectionEnd : 0;
      const value = String(activeElement.value || "");
      if (end > start) {
        return value.slice(start, end).trim();
      }
    }

    const selection = window.getSelection ? window.getSelection() : null;
    return selection ? String(selection.toString() || "").trim() : "";
  }

  // Fields whose value must never be written to the stored history.
  function isSecretField(element) {
    if (!element || (element.nodeName != "INPUT" && element.nodeName != "TEXTAREA")) {
      return false;
    }
    const hints = [element.getAttribute("autocomplete"), element.name, element.id].join(" ")
      .replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[-_]/g, " ").toLowerCase();
    return element.type == "password"
      || /passw|pass ?(code|phrase)|pwd|mat ?khau|one ?time|security ?code|card ?num|cc (number|csc)|\b(otp|totp|cvv|cvc)|\b(pass|pin|csc|mfa|2fa)\b|(secret|token)\b/.test(hints)
      || /\bcc ?num|(api|private|secret|access|encryption|signing|ssh|recovery|backup) ?key|(verification|auth|authentication|access|sms|factor|recovery|backup) ?code|(seed|recovery) ?phrase|mnemonic/.test(hints);
  }

  function getElementNode(node) {
    if (!node) {
      return null;
    }

    if (node.nodeType == Node.TEXT_NODE) {
      // A text node directly under a shadow root has no parent element; use the shadow host.
      return node.parentElement || (node.parentNode && node.parentNode.host) || null;
    }

    return node.nodeType == Node.ELEMENT_NODE ? node : null;
  }

  return {
    SCOPE_PART,
    SCOPE_EXACT,
    SCOPE_SENTENCE,
    SCOPE_PARAGRAPH,
    SCOPE_CONTAINER,
    pierceShadowDOM,
    syncPointerState,
    resolveScopedTarget,
    expandToSentence,
    getVisibleSentenceRect,
    unionRects,
    getSentenceSegments,
    findScopeParagraphElement,
    getVisibleTextNodes,
    getFormulaAnchor,
    collectComposedTextNodes,
    getTextBoundary,
    createScopeElementTarget,
    resolvePrecisionTarget,
    getSelectionTarget,
    getWrappedRows,
    getDeepTextTarget,
    getDeepElementTarget,
    getCaretRangeAtPoint,
    getOpenShadowRootChain,
    getClosestMeaningfulElement,
    createElementTarget,
    hasMeaningfulText,
    isNodeVisible,
    isElementShown,
    isRepeat,
    isClosed,
    getTextRun,
    getRangeBoundingRect,
    isPointInsideRect,
    shouldIgnoreElement,
    getPrecisionTargetIdentity,
    isSamePrecisionTarget,
    doesTargetContain,
    doTextSlicesContain,
    resetScopeState,
    resolveShortcutTarget,
    getShortcutRank,
    isFrameElement,
    getDeepActiveElement,
    getNativeCopiedText,
    isEditorInput,
    isSecretField,
    getElementNode,
  };
}

module.exports = {
  createContentTargeting,
};
