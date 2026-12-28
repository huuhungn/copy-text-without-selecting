const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const os = require("node:os");
const { test, expect, chromium } = require("@playwright/test");

const FIXTURE_ROOT = path.join(__dirname, "..", "..", "fixtures");
const EXTENSION_ROOT = path.join(__dirname, "..", "..", "dist", "chrome");
const HOST = "127.0.0.1";

let server;
let baseUrl;
let context;
let extensionId;
let userDataDir;

function contentTypeFor(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  switch (extension) {
    case ".html": return "text/html; charset=utf-8";
    case ".css": return "text/css; charset=utf-8";
    case ".js": return "text/javascript; charset=utf-8";
    case ".json": return "application/json; charset=utf-8";
    case ".png": return "image/png";
    case ".jpg":
    case ".jpeg": return "image/jpeg";
    default: return "text/plain; charset=utf-8";
  }
}

async function startFixtureServer() {
  server = http.createServer(function (request, response) {
    const requestPath = new URL(request.url, baseUrl).pathname;
    const relativePath = decodeURIComponent(requestPath.replace(/^\/+/, ""));
    const absolutePath = path.join(path.dirname(FIXTURE_ROOT), relativePath);

    if (!absolutePath.startsWith(path.dirname(FIXTURE_ROOT)) || !fs.existsSync(absolutePath)) {
      response.statusCode = 404;
      response.end("Not found");
      return;
    }

    const stat = fs.statSync(absolutePath);
    if (stat.isDirectory()) {
      response.statusCode = 403;
      response.end("Forbidden");
      return;
    }

    response.statusCode = 200;
    response.setHeader("Content-Type", contentTypeFor(absolutePath));
    if (request.url.includes("no-clipboard-api")) {
      response.setHeader("Permissions-Policy", "clipboard-write=()");
    }
    response.end(fs.readFileSync(absolutePath));
  });

  await new Promise(function (resolve, reject) {
    function handleError(error) {
      reject(error);
    }
    server.once("error", handleError);
    server.listen(0, HOST, function () {
      server.off("error", handleError);
      resolve();
    });
  });
  const address = server.address();
  baseUrl = `http://${HOST}:${address.port}`;
}

async function stopFixtureServer() {
  if (!server) {
    return;
  }

  if (server.listening) {
    await new Promise(function (resolve) {
      server.close(resolve);
    });
  }
  server = null;
  baseUrl = null;
}

async function launchExtensionContext() {
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "copy-text-extension-"));
  context = await chromium.launchPersistentContext(userDataDir, {
    executablePath: chromium.executablePath(),
    headless: true,
    args: [
      `--disable-extensions-except=${EXTENSION_ROOT}`,
      `--load-extension=${EXTENSION_ROOT}`,
    ],
  });

  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: baseUrl });

  let serviceWorker = context.serviceWorkers()[0];
  if (!serviceWorker) {
    serviceWorker = await context.waitForEvent("serviceworker");
  }

  extensionId = new URL(serviceWorker.url()).host;
  // A fresh install opens the options page and may take over an empty tab, so let that happen first.
  await expect.poll(function () {
    return context.pages().some(function (page) { return page.url() === `chrome-extension://${extensionId}/options.html`; });
  }, { message: "the options page opens after installing", timeout: 15000 }).toBe(true);
  // Calls into a fresh service worker can hang until a page exists, so initialize through an extension page.
  const extensionPage = await openExtensionPage("popup.html");
  await extensionPage.evaluate(function () {
    return chrome.storage.sync.set({ copyTextE2EInitialize: Date.now() });
  });
  await expect.poll(function () {
    return extensionPage.evaluate(async function () {
      const scripts = await chrome.scripting.getRegisteredContentScripts({
        ids: ["copy-text-with-alt-click-content"],
      });
      return scripts.length;
    });
  }, { timeout: 15000 }).toBe(1);
  await extensionPage.close();
}

async function closeExtensionContext() {
  try {
    if (context) {
      await context.close();
    }
  } finally {
    context = null;
    if (userDataDir) {
      fs.rmSync(userDataDir, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 100,
      });
      userDataDir = null;
    }
  }
}

async function openPage(relativePath) {
  const page = await context.newPage();
  const consoleMessages = [];
  page.on("console", function (message) {
    consoleMessages.push(message.text());
  });
  await page.goto(`${baseUrl}/${relativePath}`);
  return { page, consoleMessages };
}

async function openExtensionPage(relativePath) {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/${relativePath}`);
  return page;
}

async function updateSyncSettings(settings) {
  const extensionPage = await openExtensionPage("popup.html");
  await extensionPage.evaluate(async function (nextSettings) {
    await chrome.storage.sync.set(nextSettings);
  }, settings);
  await extensionPage.close();
}

async function waitForSyncSetting(key, expectedValue) {
  await expect.poll(async function () {
    const extensionPage = await openExtensionPage("popup.html");
    const value = await extensionPage.evaluate(async function (settingKey) {
      const settings = await chrome.storage.sync.get(settingKey);
      return settings[settingKey];
    }, key);
    await extensionPage.close();
    return value;
  }).toEqual(expectedValue);
}

async function readLatestHistoryText() {
  const extensionPage = await openExtensionPage("popup.html");
  const text = await extensionPage.evaluate(async function () {
    const items = await chrome.storage.local.get({ copyHistory: [] });
    return items.copyHistory && items.copyHistory[0] ? items.copyHistory[0].text : "";
  });
  await extensionPage.close();
  return text;
}

async function readHistoryEntries() {
  const extensionPage = await openExtensionPage("popup.html");
  const entries = await extensionPage.evaluate(async function () {
    const items = await chrome.storage.local.get({ copyHistory: [] });
    return Array.isArray(items.copyHistory) ? items.copyHistory : [];
  });
  await extensionPage.close();
  return entries;
}

async function getServiceWorker() {
  return context.serviceWorkers()[0] || context.waitForEvent("serviceworker");
}

// Runs the background's own handler, as Chrome does for the key; the page needs to be the active tab.
async function pressShortcut(pageUrlPart) {
  const serviceWorker = await getServiceWorker();
  return serviceWorker.evaluate(async function (urlPart) {
    const tabs = await chrome.tabs.query({});
    const targetTab = tabs.find(function (tab) {
      return typeof tab.url === "string" && tab.url.includes(urlPart);
    });
    await chrome.windows.update(targetTab.windowId, { focused: true });
    await chrome.tabs.update(targetTab.id, { active: true });
    chrome.commands.onCommand.dispatch("copy-focused-target");
  }, pageUrlPart);
}

async function readStatusToastCount() {
  const serviceWorker = await getServiceWorker();
  return serviceWorker.evaluate(async function () {
    const items = await chrome.storage.local.get({ copyAnalytics: null });
    const counts = items.copyAnalytics && items.copyAnalytics.toastCounts;
    return counts && counts.status ? counts.status : 0;
  });
}

async function readHistoryTexts() {
  const serviceWorker = await getServiceWorker();
  return serviceWorker.evaluate(async function () {
    const items = await chrome.storage.local.get({ copyHistory: [] });
    return (items.copyHistory || []).map(function (entry) {
      return entry.text;
    });
  });
}

async function clearHistory() {
  const serviceWorker = await getServiceWorker();
  await serviceWorker.evaluate(function () {
    return chrome.storage.local.set({ copyHistory: [] });
  });
}

async function withFreshExtensionContext(callback) {
  await closeExtensionContext();
  await launchExtensionContext();
  return callback();
}

async function readClipboard(page) {
  return page.evaluate(async function () {
    return navigator.clipboard.readText();
  });
}

async function clearClipboard(page) {
  await page.evaluate(function () { return navigator.clipboard.writeText(""); });
}

async function readClipboardHtml(page) {
  return page.evaluate(async function readHtml(attempt) {
    try {
      const items = await navigator.clipboard.read();
      const item = items.find(function (candidate) {
        return candidate.types.includes("text/html");
      });
      return item ? await (await item.getType("text/html")).text() : "";
    } catch (error) {
      // The copy under test landed between read() and getType().
      if (error.name === "InvalidStateError" && (attempt || 0) < 3) return readHtml((attempt || 0) + 1);
      throw error;
    }
  });
}

async function altClick(target) {
  await target.click({ modifiers: ["Alt"] });
}

// Clicks where the element is drawn, whatever lies there, as Ace's text takes no pointer events itself.
async function altClickAt(page, selector, offset) {
  const box = await page.locator(selector).first().boundingBox();
  await page.keyboard.down("Alt");
  await page.mouse.click(box.x + (offset ? offset.x : box.width / 2), box.y + box.height / 2);
  await page.keyboard.up("Alt");
}

async function getTextRangePoint(page, selector, phrase) {
  return page.evaluate(function (input) {
    const element = document.querySelector(input.selector);
    const textNode = element && Array.from(element.childNodes).find(function (node) {
      return node.nodeType === Node.TEXT_NODE && String(node.textContent || "").includes(input.phrase);
    });
    if (!textNode) {
      throw new Error("Text node not found for scope fixture.");
    }
    const start = textNode.textContent.indexOf(input.phrase);
    const range = document.createRange();
    range.setStart(textNode, start);
    range.setEnd(textNode, start + input.phrase.length);
    const rect = range.getBoundingClientRect();
    return {
      x: rect.left + (rect.width / 2),
      y: rect.top + (rect.height / 2),
    };
  }, { selector, phrase });
}

async function getLocatorTextRangePoint(locator, phrase) {
  return locator.evaluate(function (element, targetPhrase) {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let textNode = walker.nextNode();
    while (textNode && !String(textNode.textContent || "").includes(targetPhrase)) {
      textNode = walker.nextNode();
    }
    if (!textNode) {
      throw new Error("Text node not found for shadow scope fixture.");
    }
    const start = textNode.textContent.indexOf(targetPhrase);
    const range = document.createRange();
    range.setStart(textNode, start);
    range.setEnd(textNode, start + targetPhrase.length);
    const rect = range.getBoundingClientRect();
    return { x: rect.left + (rect.width / 2), y: rect.top + (rect.height / 2) };
  }, phrase);
}

async function getTextStartPoint(page, selector, phrase) {
  return page.evaluate(function (input) {
    const element = document.querySelector(input.selector);
    const textNode = element && Array.from(element.childNodes).find(function (node) {
      return node.nodeType === Node.TEXT_NODE && String(node.textContent || "").includes(input.phrase);
    });
    if (!textNode) {
      throw new Error("Text node not found for scope fixture.");
    }
    const start = textNode.textContent.indexOf(input.phrase);
    const range = document.createRange();
    range.setStart(textNode, start);
    range.setEnd(textNode, start + 1);
    const rect = range.getBoundingClientRect();
    return {
      x: rect.left + Math.min(1, rect.width / 4),
      y: rect.top + (rect.height / 2),
    };
  }, { selector, phrase });
}

test.beforeAll(async function () {
  try {
    await startFixtureServer();
    await launchExtensionContext();
  } catch (error) {
    await closeExtensionContext();
    await stopFixtureServer();
    throw error;
  }
});

test.afterAll(async function () {
  await closeExtensionContext();
  await stopFixtureServer();
});

test("a fresh install gives every command a key", async function () {
  const page = await openExtensionPage("options.html");
  try {
    const shortcuts = await page.evaluate(async function () {
      const names = Object.keys(chrome.runtime.getManifest().commands);
      const commands = await chrome.commands.getAll();
      return names.map(function (name) { return [name, commands.find(function (command) { return command.name === name; }).shortcut]; });
    });
    expect(shortcuts).toHaveLength(2);
    expect(shortcuts.filter(function (entry) { return !entry[1]; })).toEqual([]);
  } finally {
    await page.close();
  }
});

test("copies basic paragraph text", async function () {
  const { page } = await openPage("fixtures/basic-copy.html");
  await altClick(page.locator("#plain-text"));
  await expect.poll(async function () {
    return readClipboard(page);
  }).toContain("Copying this paragraph should capture");
  await page.close();
});

test("copies preformatted code with its line breaks and indentation", async function () {
  const { page } = await openPage("fixtures/audit-regressions.html");
  await altClick(page.locator("#code-block"));
  await expect.poll(async function () {
    return (await readClipboard(page)).replace(/\r\n/g, "\n");
  }).toBe("const a = 1;\n  if (a) {\n    run();\n  }");
  await page.close();
});

test("copies preformatted code whose lines are separated by line break elements", async function () {
  const { page } = await openPage("fixtures/audit-regressions.html");
  await altClick(page.locator("#code-br-block"));
  await expect.poll(async function () {
    return (await readClipboard(page)).replace(/\r\n/g, "\n");
  }).toBe("pip install foo\npip install bar");
  await page.close();
});

test("copied text keeps the characters, spaces and lines the page shows", async function () {
  const { page } = await openPage("fixtures/text-fidelity.html");
  const cases = [
    ["#persian", "من می\u200Cخواهم بروم"],
    ["#emoji", "Family \u{1F468}\u200D\u{1F469}\u200D\u{1F467} photo"],
    ["#invisible", "Zerowidth and softhyphen"],
    ["#wrapped-source", "Hello wide world of text"],
    ["#chat", "line one\n  line two"],
    ["#inline-list li", "- Use npm ci, then run.\n- 日本語の文 New Sale\n- Hi\u{1F44B}! Logo Acme\n- Size: M"],
    ["#layout-list li", "- Once Hi\n- Menu One\n- npm i npm start\n- GitHub Profile"],
    ["#placed-list li", "- Grade A\n- Row 1 Row 2"],
    ["#inline-code-lines", "npm i\nnpm start"],
    ["#inline-button", "Save"],
    ["#ordered li", "5. five\n6. six\n  - alpha\n    1. deep\n  - beta\n10. ten"],
    ["#reversed li", "2. b\n1. a"],
    ["#odd-list div", "Loose text in a list"],
    ["#code-textarea", "a\n  b"],
    ["#relative-image", `${baseUrl}/icons/icon-48.png`],
    ["#placeholder-image", "Red mug"],
    ["#svg-link", `[Chart link](${baseUrl}/chart)`],
  ];
  for (const [selector, expected] of cases) {
    await clearClipboard(page);
    await altClick(page.locator(selector).first());
    await expect.poll(async function () {
      return (await readClipboard(page)).replace(/\r\n/g, "\n");
    }, { message: selector }).toBe(expected);
  }
  // Leave room in the history for tests that count its entries.
  await clearHistory();
  await page.close();
});

test("a selection that touches a KaTeX formula is copied with its TeX source", async function () {
  const { page } = await openPage("fixtures/formula-selection.html");
  async function copySelection(selector, target) {
    await page.evaluate(function (query) {
      getSelection().selectAllChildren(document.querySelector(query));
    }, selector);
    await altClick(page.locator(target));
  }

  await copySelection("#sentence", "#sentence");
  await expect.poll(async function () { return readClipboard(page); }).toBe("Energy equals $E=m$ for any mass.");
  expect(await readClipboardHtml(page)).toContain("$E=m$");
  expect(await readClipboardHtml(page)).not.toContain("<math");

  await copySelection("#glyphs", "#glyphs");
  await expect.poll(async function () { return readClipboard(page); }).toBe("$E=m$");

  await copySelection("#display", "#display .katex-html");
  await expect.poll(async function () { return readClipboard(page); }).toBe("$$a+b$$");

  await copySelection("#mathjax-sentence", "#mathjax-sentence");
  await expect.poll(async function () { return readClipboard(page); }).toBe("Let $p^2$ be even.");
  await page.close();
});

test("safe mode skips a code editor but not a read-only code viewer", async function () {
  const { page } = await openPage("fixtures/editable-surfaces.html");
  await altClick(page.locator("#code-viewer"));
  await expect.poll(async function () { return readClipboard(page); }).toBe("read only line");
  await clearClipboard(page);
  await altClick(page.locator("#code-editor"));
  await page.waitForTimeout(400);
  expect(await readClipboard(page)).toBe("");
  await page.close();
});

const EDITOR_LINE = '    const text = "a  b";';
const EDITOR_CLICKS = [
  ["#cm5 .CodeMirror-code > div:nth-child(2) pre", EDITOR_LINE],
  ["#cm5 .CodeMirror-code > div:nth-child(2) .CodeMirror-linenumber", EDITOR_LINE],
  // Either row of a wrapped Ace line, and its number, stand for the whole line.
  ["#ace .ace_line_group:nth-child(2) .ace_line:nth-child(2)", EDITOR_LINE],
  ["#ace .ace_gutter-cell:nth-child(2)", EDITOR_LINE],
  ["#monaco .view-line:nth-child(2)", EDITOR_LINE],
  ["#monaco .line-numbers:nth-child(2)", EDITOR_LINE],
  // Monaco's cursor lies over this spot.
  ["#monaco .view-line:nth-child(1)", "function greet(name) {", { x: 8 }],
  ["#monaco-edit-context .view-line", "  return text;"],
];
const BLANK_EDITOR_LINES = [
  "#cm5 .CodeMirror-code > div:nth-child(3) pre",
  "#ace .ace_line_group:nth-child(3)",
  "#monaco .view-line:nth-child(3)",
  // Below the last line, and beside the lines.
  "#monaco .below",
  "#monaco .minimap",
];

test("safe mode copies the line of a read-only CodeMirror 5, Ace or Monaco viewer and skips the editors", async function () {
  const { page } = await openPage("fixtures/code-editors.html");
  for (const [selector, expected] of [["#monaco .widget", "Widget text"], ["#highlighted", "let z = 1;"]]) {
    await clearClipboard(page);
    await altClickAt(page, selector);
    await expect.poll(async function () { return readClipboard(page); }, { message: selector }).toBe(expected);
  }
  // An old page can lay out its editors with a table.
  await page.evaluate(function () {
    const table = document.body.appendChild(document.createElement("table"));
    document.querySelectorAll(".ace_editor, .monaco-editor").forEach(function (editor) { table.insertRow().insertCell().append(editor); });
  });
  for (const [selector, expected, offset] of EDITOR_CLICKS) {
    await clearClipboard(page);
    await altClickAt(page, selector, offset);
    await expect.poll(async function () { return readClipboard(page); }, { message: selector }).toBe(expected);
  }
  await clearClipboard(page);
  for (const selector of BLANK_EDITOR_LINES) {
    await altClickAt(page, selector);
    await page.waitForTimeout(200);
    expect(await readClipboard(page), selector).toBe("");
  }

  await page.evaluate(function () {
    document.querySelectorAll("textarea.ace_text-input, #cm5 textarea").forEach(function (textarea) { textarea.readOnly = false; });
    document.querySelectorAll("[aria-autocomplete]").forEach(function (input) { input.setAttribute("aria-autocomplete", "both"); });
  });
  for (const [selector, , offset] of EDITOR_CLICKS) {
    await altClickAt(page, selector, offset);
    await page.waitForTimeout(200);
    expect(await readClipboard(page), selector).toBe("");
  }

  // CodeMirror 5 with inputStyle "contenteditable" has no textarea; only "nocursor" turns its code read-only.
  await page.evaluate(function () {
    document.querySelector("#cm5 textarea").remove();
    document.querySelector("#cm5 .CodeMirror-code").setAttribute("contenteditable", "true");
  });
  await altClickAt(page, EDITOR_CLICKS[0][0]);
  await page.waitForTimeout(200);
  expect(await readClipboard(page)).toBe("");
  await page.locator("#cm5 .CodeMirror-code").evaluate(function (code) { code.setAttribute("contenteditable", "false"); });
  await altClickAt(page, EDITOR_CLICKS[0][0]);
  await expect.poll(async function () { return readClipboard(page); }).toBe(EDITOR_LINE);
  await page.close();
});

test("a wrapped line of a Monaco viewer is outlined and copied whole", async function () {
  const { page } = await openPage("fixtures/code-editors.html");
  const expectLine = async function (selector, firstSelector, height, expected) {
    const target = await page.locator(selector).boundingBox();
    const first = await page.locator(firstSelector).boundingBox();
    await clearClipboard(page);
    await page.mouse.move(target.x + 40, target.y + 9);
    await page.keyboard.down("Alt");
    await page.mouse.move(target.x + 41, target.y + 10);
    await expect.poll(async function () {
      const box = await readOverlayBox(page, "preview");
      return !!box && box.visible && Math.abs(box.y + 2 - first.y) < 2 && Math.abs(box.height - 4 - height) < 2;
    }, { message: selector }).toBe(true);
    await page.mouse.down();
    await page.mouse.up();
    await page.keyboard.up("Alt");
    await expect.poll(async function () { return readClipboard(page); }, { message: selector }).toBe(expected);
  };
  for (const row of ["#wrapped-start", "#wrapped-middle", "#wrapped-end"]) {
    await expectLine(row, "#wrapped-start", 60, EDITOR_LINE);
  }
  await expectLine("#unwrapped", "#unwrapped", 20, "function greet(name) {");
  await expectLine("#deleted-third", "#deleted-third", 20, "old three");

  // Without line numbers nothing tells a row from a line.
  await page.evaluate(function () {
    document.querySelectorAll("#monaco-wrapped .line-numbers").forEach(function (number) { number.remove(); });
  });
  await expectLine("#wrapped-start", "#wrapped-start", 20, "    const");
  await page.close();
});

test("the text of a block between two lines of a Monaco viewer is outlined and copied", async function () {
  const { page } = await openPage("fixtures/code-editors.html");
  for (const [selector, expected] of [["#zone-message", "Zone message"], ["#zone-link", "[Zone link](https://example.com/zone)"]]) {
    const target = await page.locator(selector).boundingBox();
    await clearClipboard(page);
    await page.mouse.move(target.x + 9, target.y + 9);
    await page.keyboard.down("Alt");
    await page.mouse.move(target.x + 10, target.y + 10);
    await expect.poll(async function () {
      const box = await readOverlayBox(page, "preview");
      return !!box && box.visible && Math.abs(box.y + 2 - target.y) < 2 && Math.abs(box.width - 4 - target.width) < 2;
    }, { message: selector }).toBe(true);
    await page.mouse.down();
    await page.mouse.up();
    await page.keyboard.up("Alt");
    await expect.poll(async function () { return readClipboard(page); }, { message: selector }).toBe(expected);
  }
  await clearClipboard(page);
  await altClickAt(page, "#zone-blank");
  await page.waitForTimeout(200);
  expect(await readClipboard(page)).toBe("");
  await page.close();
});

test("the shortcut copies the whole selection of an Ace or Monaco viewer, not the part in its hidden field", async function () {
  const { page } = await openPage("fixtures/code-editors.html");
  async function pressWithSelection(selector, part, whole, metadata) {
    await clearHistory();
    await clearClipboard(page);
    await page.locator(selector).evaluate(function (field, input) {
      field.tabIndex = 0;
      field.focus();
      if (field.nodeName === "TEXTAREA") {
        field.value = input.part;
        field.setSelectionRange(0, input.metadata ? 0 : input.part.length);
      }
      // The editors answer a copy themselves.
      field.oncopy = function (event) {
        if (input.whole) {
          event.clipboardData.setData("text/plain", input.whole);
          event.clipboardData.setData("vscode-editor-data", input.metadata || "");
          event.preventDefault();
        }
      };
    }, { part, whole, metadata });
    await pressShortcut("/fixtures/code-editors.html");
  }
  async function expectCopy(expected, message) {
    await expect.poll(async function () { return (await readClipboard(page)).replace(/\r\n/g, "\n"); }, { message }).toBe(expected);
    await expect.poll(readHistoryTexts, { message }).toEqual([expected]);
  }
  async function expectNoCopy(message) {
    await page.waitForTimeout(300);
    expect(await readClipboard(page), message).toBe("");
    expect(await readHistoryTexts(), message).toEqual([]);
  }
  await page.evaluate(function () {
    window.pageCopies = 0;
    document.addEventListener("copy", function () { window.pageCopies += 1; });
  });
  const whole = Array.from({ length: 60 }, function (_, index) { return "row" + (index + 1); }).join("\n");
  for (const selector of ["#ace textarea", "#monaco textarea"]) {
    for (const [part, expected] of [["row1\n\u2026row60", whole], ["row", "row"]]) {
      await pressWithSelection(selector, part, expected);
      await expectCopy(expected, selector);
    }
    await pressWithSelection(selector, "row1\n\u2026row60", "");
    await expectNoCopy(selector);
  }
  // The selection goes before the line under the mouse.
  const line = await page.locator("#monaco-edit-context .view-line").boundingBox();
  await page.mouse.move(line.x + 20, line.y + 10);
  await pressWithSelection("#monaco-edit-context .native-edit-context", "", whole);
  await expectCopy(whole, "EditContext");
  expect(await page.evaluate(function () { return window.pageCopies; })).toBe(0);

  // The page keeps the copy from the editor.
  await page.evaluate(function () {
    window.addEventListener("copy", window.stopCopy = function (event) { event.stopImmediatePropagation(); }, true);
  });
  for (const selector of ["#ace textarea", "#monaco textarea"]) {
    await pressWithSelection(selector, "row1\n\u2026row60", whole);
    await expectNoCopy(selector);
  }
  await page.evaluate(function () { window.removeEventListener("copy", window.stopCopy, true); });

  await page.locator("#ace textarea").evaluate(function (textarea) { textarea.readOnly = false; });
  await pressWithSelection("#ace textarea", "row1", whole);
  await expectNoCopy("editable");

  // Without a selection the line under the mouse is meant, and on the empty page the line of the caret.
  await page.locator("#ace textarea").evaluate(function (textarea) { textarea.readOnly = true; });
  const caret = '{"version":1,"isFromEmptySelection":true}';
  await pressWithSelection("#monaco-edit-context .native-edit-context", "", "caret line\n", caret);
  await expectCopy("  return text;", "line under the mouse");
  await page.mouse.move(1000, 600);
  await pressWithSelection("#monaco-edit-context .native-edit-context", "", "caret line\n", caret);
  await expectCopy("caret line", "EditContext");
  await pressWithSelection("#ace textarea", "caret line", "", caret);
  await expectCopy("caret line", "Ace");
  await pressWithSelection("#monaco textarea", "row1\nrow2", "", caret);
  await expectNoCopy("Monaco");
  // Leave room in the history for tests that count its entries.
  await clearHistory();
  await page.close();
});

test("a line pinned to the top of a Monaco viewer is copied whole", async function () {
  const { page } = await openPage("fixtures/code-editors.html");
  await page.locator("#monaco .overflow-guard").evaluate(function (editor) {
    editor.insertAdjacentHTML("beforeend", '<div class="overlayWidgets"><div class="sticky-widget" style="position: absolute; top: 0; width: 400px; height: 40px; background: #fff">'
      + '<div style="position: absolute"><span class="sticky-line-number" style="display: block; height: 20px">7</span><span class="sticky-line-number" style="display: block; height: 20px">8</span></div>'
      + '<div style="margin-left: 30px"><span class="sticky-line-content" style="display: block; height: 20px"><span><span>function</span><span>&nbsp;outer()&nbsp;{</span></span></span>'
      + '<span class="sticky-line-content" style="display: block; height: 20px"><span><span>&nbsp;&nbsp;if</span><span>&nbsp;(a)&nbsp;{</span></span></span></div></div></div>');
  });
  for (const [selector, expected] of [
    [".sticky-line-content:nth-child(1) span span", "function outer() {"],
    [".sticky-line-content:nth-child(2) span span:nth-child(2)", "  if (a) {"],
    [".sticky-line-number:nth-child(2)", "  if (a) {"],
  ]) {
    await clearClipboard(page);
    await altClickAt(page, selector);
    await expect.poll(async function () { return readClipboard(page); }, { message: selector }).toBe(expected);
  }
  await page.close();
});

test("the marks of invisible characters in Ace and the drawn tabs of CodeMirror 5 are copied as the characters", async function () {
  const { page } = await openPage("fixtures/code-editors.html");
  await page.evaluate(function () {
    document.querySelector("#ace .ace_line").innerHTML = '<span class="ace_indent-guide ace_invisible ace_invisible_tab">\u2014\u2014\u2014\u2014</span>let'
      + '<span class="ace_invisible ace_invisible_space">\u00B7\u00B7</span>a<span class="ace_invisible ace_invisible_space">\u30FB</span>= "\u00B7";<span class="ace_invisible ace_invisible_eol">\u00AC</span>';
    document.querySelector("#cm5 pre").innerHTML = '<span><span class="cm-tab" role="presentation" cm-text="\t">    </span><span>let</span> b;</span>';
    document.querySelector("#highlighted").innerHTML = 'Open the <span class="cm-tab">Settings</span> tab';
  });
  for (const [selector, expected] of [["#ace .ace_line", "\tlet  a\u3000= \"\u00B7\";"], ["#cm5 pre", "\tlet b;"], ["#highlighted", "Open the Settings tab"]]) {
    await clearClipboard(page);
    await altClickAt(page, selector);
    await expect.poll(async function () { return readClipboard(page); }, { message: selector }).toBe(expected);
  }
  await page.close();
});

test("a native copy in an Ace or Monaco editor is stored whole, as the editor copies it", async function () {
  const { page } = await openPage("fixtures/code-editors.html");
  async function pressCopy(selector, whole) {
    await clearHistory();
    await page.locator(selector).evaluate(function (input, text) {
      if (input.nodeName === "TEXTAREA") {
        input.value = "row1";
        input.select();
      }
      input.tabIndex = 0;
      input.focus();
      input.oncopy = function (event) {
        if (text) {
          event.clipboardData.setData("text/plain", text);
          event.preventDefault();
        }
      };
    }, whole);
    await page.keyboard.press("Control+c");
  }
  const whole = Array.from({ length: 60 }, function (_, index) { return "row" + (index + 1); }).join("\n");
  for (const selector of ["#ace textarea", "#monaco textarea", "#monaco-edit-context .native-edit-context"]) {
    await pressCopy(selector, whole);
    await expect.poll(readHistoryTexts, { message: selector }).toEqual([whole]);
    expect((await readClipboard(page)).replace(/\r\n/g, "\n"), selector).toBe(whole);
  }
  // The editor leaves this copy to the browser.
  await pressCopy("#ace textarea", "");
  await expect.poll(readHistoryTexts).toEqual(["row1"]);

  await page.evaluate(function () {
    const field = document.body.appendChild(document.createElement("input"));
    field.type = "password";
    field.value = "s3cret value";
  });
  await pressCopy("#ace textarea", "s3cret value");
  await page.waitForTimeout(300);
  expect(await readClipboard(page)).toBe("s3cret value");
  expect(await readHistoryTexts()).toEqual([]);
  await page.close();
});

test("with safe mode off, one line of an editable Ace editor is copied", async function () {
  await updateSyncSettings({ avoidEditable: false });
  const { page } = await openPage("fixtures/code-editors.html");
  try {
    await page.locator("#ace textarea").evaluate(function (textarea) { textarea.readOnly = false; });
    await altClickAt(page, "#ace .ace_line_group:nth-child(2) .ace_line");
    await expect.poll(async function () { return readClipboard(page); }).toBe(EDITOR_LINE);
    expect(await readClipboardHtml(page)).toContain("<pre><code>");
  } finally {
    await page.close();
    await updateSyncSettings({ avoidEditable: true });
  }
});

test("a KaTeX or MathJax formula is copied as TeX from under its root sign, in a link and without a drawing", async function () {
  const { page } = await openPage("fixtures/formula-selection.html");
  for (const [selector, expected] of [
    ["#radical", "$\\sqrt{y}$"],
    ["#theorem", "[Theorem\\_1 $\\frac{a_1}{b}$](https://example.com/theorem)"],
    ["#mathml-only", "$z+w$"],
    ["#mathjax-svg", "$p^2$"],
    ["#mathjax-html", "$$q+r$$"],
    ["#mathjax-wikipedia", "$e^{i \\pi}$"],
  ]) {
    await clearClipboard(page);
    await altClick(page.locator(selector));
    await expect.poll(async function () { return readClipboard(page); }, { message: selector }).toBe(expected);
  }

  // Wikipedia hides a copy for screen readers in front of the drawing.
  await page.evaluate(function () { getSelection().selectAllChildren(document.querySelector("#wikipedia-sentence")); });
  await page.locator("#wikipedia-sentence").click({ modifiers: ["Alt"], position: { x: 5, y: 8 } });
  await expect.poll(async function () { return readClipboard(page); }).toBe("Named $e^{i \\pi}$ here.");
  expect(await readClipboardHtml(page)).not.toContain("<math");

  // The page holds the glyphs, not the TeX, so no link can point at it.
  await page.locator("#mathml-only").dblclick({ modifiers: ["Alt"] });
  await page.waitForTimeout(700);
  expect(await readClipboard(page)).toBe("$z+w$");
  await page.close();
});

test("a MathJax 3 or native MathML formula without TeX is written out on one line", async function () {
  const { page } = await openPage("fixtures/mathml-formulas.html");
  async function expectCopy(expected, copy) {
    await clearClipboard(page);
    await copy();
    await expect.poll(async function () { return (await readClipboard(page)).replace(/\r/g, ""); }).toBe(expected);
  }
  const sentence = "Here E=mc^2 and \u221A(x^2+1) do.";
  await expectCopy("E=mc^2", function () { return altClick(page.locator("#mathjax3-html")); });
  await expectCopy("\u221A(x^2+1)", function () { return altClick(page.locator("#mathjax3-svg")); });

  await expectCopy("(a^2)/2", function () { return altClick(page.locator("#native mfrac")); });
  expect(await readClipboardHtml(page)).toContain("(a^2)/2");
  await expectCopy("$\\frac{p}{q}$", function () { return altClick(page.locator("#native-tex mfrac")); });
  await expectCopy("{}_6^14 C", function () { return altClick(page.locator("#isotope mi").first()); });
  await page.evaluate(function () { getSelection().selectAllChildren(document.querySelector("#isotope")); });
  await expectCopy("Carbon {}_6^14 C and {}_2^4 He^(2+) decay.", function () { return altClick(page.locator("#isotope")); });
  await page.evaluate(function () { getSelection().removeAllRanges(); });
  await expectCopy("[Lemma\\_1 a\\_b](https://example.com/lemma)", function () { return altClick(page.locator("#link a")); });
  await expectCopy("a=b\nc=d", function () { return altClick(page.locator("#aligned mtr").first()); });
  expect(await readClipboardHtml(page)).toMatch(/a=b<br>c=d/);
  await expectCopy("(A+B)^\u203E=ln(a/b)", function () { return altClick(page.locator("#grouped mfrac")); });
  await expectCopy("x+if y is prime", function () { return altClick(page.locator("#action mi")); });
  await expectCopy("x+y=2\nx-y=0", function () { return altClick(page.locator("#system mtr").first()); });
  await expectCopy("$\\sqrt[3]{x}$", function () { return altClick(page.locator("#wikipedia-mathml mroot")); });
  // The TeX of the hidden copy stands for the image.
  await expectCopy("$u+v$", function () { return altClick(page.locator("#old-wikipedia img")); });
  await page.evaluate(function () { getSelection().selectAllChildren(document.querySelector("#old-wikipedia")); });
  await expectCopy("Then $u+v$ ends.", function () { return altClick(page.locator("#old-wikipedia")); });
  expect(await readClipboardHtml(page)).toMatch(/Then <span>.*<span>\$u\+v\$<\/span><\/span> ends\./);
  await page.evaluate(function () { getSelection().removeAllRanges(); });

  // The wheel widens the text under the mouse to its sentence, then to its paragraph.
  for (const [selector, phrase, steps, expected] of [
    ["#mathjax3", "do.", 1, sentence],
    ["#mathjax3", "do.", 2, "Both hold. " + sentence],
    ["#native", "here.", 2, "Half of a^2 is (a^2)/2 here."],
  ]) {
    const point = await getTextRangePoint(page, selector, phrase);
    await clearClipboard(page);
    await page.mouse.move(point.x - 1, point.y);
    await page.keyboard.down("Alt");
    await page.mouse.move(point.x, point.y);
    for (let step = 0; step < steps; step += 1) {
      await page.mouse.wheel(0, -120);
      await page.waitForTimeout(400);
    }
    await page.mouse.down();
    await page.mouse.up();
    await page.keyboard.up("Alt");
    await expect.poll(async function () { return readClipboard(page); }).toBe(expected);
  }

  await page.evaluate(function () { getSelection().selectAllChildren(document.querySelector("#mathjax3")); });
  await expectCopy("Both hold. " + sentence, function () { return altClick(page.locator("#mathjax3")); });
  expect(await readClipboardHtml(page)).not.toContain("<math");
  await page.evaluate(function () { getSelection().selectAllChildren(document.querySelector("#native")); });
  await expectCopy("Half of a^2 is (a^2)/2 here.", function () { return altClick(page.locator("#native")); });
  expect(await readClipboardHtml(page)).toContain("Half of <span>a^2</span> is <span>(a^2)/2</span> here.");
  await page.evaluate(function () { getSelection().selectAllChildren(document.querySelector("#twin")); });
  await expectCopy("n k", function () { return altClick(page.locator("#twin math").first()); });
  await page.evaluate(function () { getSelection().removeAllRanges(); });

  await page.close();
});

test("the image of a formula that is hidden from screen readers is copied once in a list, a table and a link", async function () {
  const { page } = await openPage("fixtures/mathml-formulas.html");
  await page.evaluate(function () {
    const formula = document.querySelector("#old-wikipedia > span").outerHTML;
    const withoutTex = formula.replace(/<annotation.*<\/annotation>/, "");
    document.body.innerHTML = `<ul><li>Item ${formula} here</li></ul><table><tr><td>Cell ${formula} here</td></tr></table>`
      + `<a href="https://example.com/">Link ${formula} here</a><ol><li>Bare ${withoutTex} here</li></ol>`;
  });
  for (const [selector, expected] of [
    ["ul li", "- Item $u+v$ here"],
    ["td", "Cell $u+v$ here"],
    ["a", "[Link $u+v$ here](https://example.com/)"],
    ["ol li", "1. Bare u here"],
  ]) {
    await clearClipboard(page);
    await page.locator(selector).click({ modifiers: ["Alt"], position: { x: 5, y: 8 } });
    await expect.poll(async function () { return readClipboard(page); }, { message: selector }).toBe(expected);
    if (selector !== "ol li") {
      expect((await readClipboardHtml(page)).split("$u+v$").length, selector).toBe(2);
    }
  }
  // Leave room in the history for tests that count its entries.
  await clearHistory();
  await page.close();
});

test("a selection with a formula keeps its cells, blank lines and visible text", async function () {
  const { page } = await openPage("fixtures/formula-selection.html");
  await page.evaluate(function () { getSelection().selectAllChildren(document.querySelector("#mixed")); });
  await altClick(page.locator("#mixed pre"));
  await expect.poll(async function () { return (await readClipboard(page)).replace(/\r\n/g, "\n"); })
    .toBe("Given $n$\n\na\t\tc\n\t$k$\tf\none\n\n\ntwo\n\nSeen");
  await page.close();
});

test("a selection with a formula handles empty cells, unselectable wrappers and unpaired brackets", async function () {
  const { page } = await openPage("fixtures/formula-selection.html");
  function formula(tex) {
    return '<span class="katex"><math><semantics><mrow><mi>n</mi></mrow><annotation encoding="application/x-tex">'
      + tex + "</annotation></semantics></math></span>";
  }
  const first = "<p>" + formula("n") + "</p>";
  for (const [html, expected] of [
    [first + "<table><tr><td>a</td><td></td></tr></table>after", "$n$\n\na\nafter"],
    [first + '<table><tr><td>a</td><td style="visibility: hidden">b</td></tr></table><div>after</div>', "$n$\n\na\nafter"],
    [first + '<table><tr><td>a</td><td style="visibility: hidden">b</td><td>c</td></tr></table>', "$n$\n\na\t\tc"],
    [first + '<table><tr><td>a</td><td style="user-select: none">b</td><td>c</td></tr></table>', "$n$\n\na\tc"],
    [first + '<table><tr><td style="user-select: none">1</td><td>a</td><td>b</td></tr><tr><td style="user-select: none">2</td><td></td><td>c</td></tr></table>', "$n$\n\na\tb\n\tc"],
    [first + '<table><tr><td style="user-select: none">1</td><td>a</td></tr><tr><td style="user-select: none">2</td><td><br></td></tr><tr><td style="user-select: none">3</td><td>b</td></tr></table>', "$n$\n\na\n\nb"],
    [first + '<table><tr><td>a</td></tr><tr><td></td></tr><tr><td style="white-space: pre">\n</td></tr><tr><td>b</td></tr></table>', "$n$\n\na\n\nb"],
    [first + '<table style="white-space: pre-wrap">\n <tr>\n <td>a</td>\n <td>b</td>\n </tr>\n <tr><td>c</td></tr>\n</table>', "$n$\n\na\tb\nc"],
    [first + "<table><tr><td>a</td><td>b</td></tr><tr><td><p></p><br></td><td>c</td></tr></table>", "$n$\n\na\tb\n\tc"],
    [first + '<table><tr><td>a</td><td style="visibility: hidden">b<i style="visibility: visible">V</i></td><td>c</td></tr></table>', "$n$\n\na\tV\tc"],
    [first + 'See this<span style="user-select: none; display: inline-block">[1]</span>, and<span style="user-select: none">x<br>y</span>', "$n$\n\nSee this, and"],
    ["<p>Let " + formula("n") + '<span style="position: absolute; visibility: hidden">tip</span>, then <span style="position: absolute; user-select: none">tip</span>go.</p>', "Let $n$, then go."],
    ['<div style="user-select: none">no <p style="user-select: text">yes ' + formula("n") + "</p></div>", "yes $n$"],
  ]) {
    await page.evaluate(function (value) {
      const box = document.createElement("div");
      box.innerHTML = value;
      document.body.replaceChildren(box);
      getSelection().selectAllChildren(box);
    }, html);
    await clearClipboard(page);
    await altClick(page.locator("mi").first());
    await expect.poll(async function () { return (await readClipboard(page)).replace(/\r\n/g, "\n"); }, { message: html }).toBe(expected);
  }

  await page.evaluate(function (value) {
    getSelection().removeAllRanges();
    document.body.innerHTML = value;
  }, '<a href="https://example.com/x">' + formula("]0,1[") + "</a>");
  await altClick(page.locator("mi"));
  await expect.poll(async function () { return readClipboard(page); }).toBe("[$\\]0,1\\[$](https://example.com/x)");
  // Leave room in the history for tests that count its entries.
  await clearHistory();
  await page.close();
});

test("cells stay apart when a table is copied with the text around it", async function () {
  const { page } = await openPage("fixtures/scope-preview.html");
  for (const [html, expected] of [
    ['<div style="white-space: pre-wrap"><p>Prices.</p><table>\n<tr>\n<td>Name</td>\n<td>Price</td>\n</tr>\n<tr>\n<td>Tea</td>\n<td>10</td>\n</tr>\n</table></div>',
      "Prices.\n\nName Price\nTea 10"],
    ['<div><p>Prices.</p><table><tr style="display: block">\n<td style="display: inline">Tea:</td>\n<td style="display: inline">10</td>\n</tr></table></div>',
      "Prices.\n\nTea: 10"],
  ]) {
    await page.evaluate(function (value) { document.body.innerHTML = value; }, html);
    await clearClipboard(page);
    const box = await page.locator("p").boundingBox();
    await page.keyboard.down("Alt");
    await page.mouse.move(box.x + 10, box.y + box.height / 2);
    for (let step = 0; step < 3; step += 1) {
      await page.mouse.wheel(0, -100);
    }
    await page.mouse.click(box.x + 10, box.y + box.height / 2);
    await page.keyboard.up("Alt");
    await expect.poll(async function () { return (await readClipboard(page)).replace(/\r\n/g, "\n"); }, { message: html }).toBe(expected);
    await page.mouse.move(1, 1);
  }
  // Leave room in the history for tests that count its entries.
  await clearHistory();
  await page.close();
});

test("the wheel widens a formula without a drawing to its sentence and paragraph", async function () {
  const { page } = await openPage("fixtures/formula-selection.html");
  await page.evaluate(function () {
    const paragraph = document.querySelector("#mathml-only").closest("p");
    paragraph.prepend("Before it. The sum ");
    paragraph.append(" is known.");
  });
  const box = await page.locator("#mathml-only").boundingBox();
  for (const [steps, expected] of [[1, "The sum $z+w$ is known."], [2, "Before it. The sum $z+w$ is known."]]) {
    await clearClipboard(page);
    await page.keyboard.down("Alt");
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (let step = 0; step < steps; step += 1) {
      await page.mouse.wheel(0, -100);
    }
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.keyboard.up("Alt");
    await expect.poll(async function () { return readClipboard(page); }).toBe(expected);
    await page.mouse.move(1, 1);
  }
  // Leave room in the history for tests that count its entries.
  await clearHistory();
  await page.close();
});

test("the wheel widens a drawn MathJax formula to its own sentence", async function () {
  const { page } = await openPage("fixtures/formula-selection.html");
  for (const [selector, expected] of [["#drawn-first", "$$k$$\nHolds for all."], ["#drawn-middle", "Let $m$ be odd."], ["#drawn-last", "Then use $n$"]]) {
    await clearClipboard(page);
    const box = await page.locator(selector).boundingBox();
    await page.keyboard.down("Alt");
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -100);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.keyboard.up("Alt");
    await expect.poll(async function () { return (await readClipboard(page)).replace(/\r\n/g, "\n"); }, { message: selector }).toBe(expected);
    await page.mouse.move(1, 1);
  }
  await clearHistory();
  await page.close();
});

test("the HTML of a table keeps a blank cell for an invisible one", async function () {
  const { page } = await openPage("fixtures/formula-selection.html");
  await altClick(page.locator("#blank-cell td").first());
  await expect.poll(async function () { return readClipboard(page); }).toBe("a\t\tc");
  expect((await readClipboardHtml(page)).replace(/\s/g, "")).toContain("<td>a</td><td></td><td>c</td>");
  await page.close();
});

test("holding the modifier over a large selection of formulas stays quick and runs no page code", async function () {
  const { page } = await openPage("fixtures/formula-selection.html");
  await page.evaluate(function () {
    window.constructed = 0;
    customElements.define("count-me", class extends HTMLElement { constructor() { super(); window.constructed += 1; } });
    const sentence = document.querySelector("#sentence").outerHTML;
    const box = document.createElement("div");
    box.innerHTML = "<count-me>x</count-me>" + sentence.repeat(3000);
    document.body.replaceChildren(box);
    getSelection().selectAllChildren(box);
    window.constructed = 0;
  });
  const longest = page.evaluate(function () {
    return new Promise(function (resolve) {
      let longestTask = 0;
      new PerformanceObserver(function (list) {
        list.getEntries().forEach(function (entry) { longestTask = Math.max(longestTask, entry.duration); });
      }).observe({ type: "longtask" });
      window.finishMeasuring = function () { setTimeout(function () { resolve(longestTask); }, 300); };
    });
  });
  await page.keyboard.down("Alt");
  for (let step = 0; step < 4; step += 1) {
    await page.mouse.move(120 + step * 10, 120);
    await page.waitForTimeout(50);
  }
  await page.keyboard.up("Alt");
  await page.evaluate(function () { window.finishMeasuring(); });
  // Quadratic work took over three seconds here; reading each formula once takes a few hundred milliseconds.
  expect(await longest).toBeLessThan(1500);
  expect(await page.evaluate(function () { return window.constructed; })).toBe(0);
  await page.close();
});

test("rich clipboard content matches the outlined text", async function () {
  const { page } = await openPage("fixtures/text-fidelity.html");
  await page.locator("#partial").scrollIntoViewIfNeeded();
  const start = await getTextRangePoint(page, "#partial", "Plain start");
  await page.keyboard.down("Alt");
  await page.mouse.click(start.x, start.y);
  await page.keyboard.up("Alt");
  await expect.poll(async function () { return readClipboard(page); }).toBe("Plain start");
  expect(await readClipboardHtml(page)).toBe("Plain start");

  await altClick(page.locator("#ordered li").first());
  await expect.poll(async function () { return readClipboardHtml(page); }).toContain("alpha");
  expect(await readClipboardHtml(page)).not.toMatch(/secret|hidden item/);

  await altClick(page.locator("#chat"));
  await expect.poll(async function () { return readClipboardHtml(page); }).toBe("line one<br>  line two");
  await page.close();
});

test("wider scopes keep the line breaks between paragraphs", async function () {
  const { page } = await openPage("fixtures/text-fidelity.html");
  await page.locator("#article-first").scrollIntoViewIfNeeded();
  const point = await getTextRangePoint(page, "#article-first", "First paragraph");
  await page.keyboard.down("Alt");
  await page.mouse.move(point.x, point.y);
  await page.mouse.wheel(0, -100);
  await page.mouse.wheel(0, -100);
  await page.mouse.wheel(0, -100);
  await page.mouse.click(point.x, point.y);
  await page.keyboard.up("Alt");
  await expect.poll(async function () {
    return (await readClipboard(page)).replace(/\r\n/g, "\n");
  }).toBe("First paragraph,\nsecond line.\n\nNext paragraph.");
  expect(await readClipboardHtml(page)).toBe("First paragraph,<br>second line.<br><br>Next paragraph.");
  await page.close();
});

test("copies a list item that contains a text node directly under a shadow root", async function () {
  const { page } = await openPage("fixtures/audit-regressions.html");
  await altClick(page.locator("#shadow-text-item"));
  await expect.poll(async function () {
    return readClipboard(page);
  }).toContain("from shadow");
  await page.close();
});

test("copies text inside a same-origin iframe and records one history entry", async function () {
  const historyBefore = (await readHistoryEntries()).length;
  const { page } = await openPage("fixtures/iframe-copy.html");
  const frame = page.frameLocator("#inner-frame");
  await altClick(frame.locator("#frame-text"));
  await expect.poll(async function () {
    return readClipboard(page);
  }).toContain("Embedded frame paragraph");
  await expect.poll(async function () {
    return (await readHistoryEntries()).length;
  }).toBe(historyBefore + 1);
  await page.waitForTimeout(500);
  expect((await readHistoryEntries()).length).toBe(historyBefore + 1);
  await page.close();
});

test("copies text inside a cross-origin iframe", async function () {
  const crossOrigin = baseUrl.replace(HOST, "localhost");
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: crossOrigin });
  const { page } = await openPage("fixtures/iframe-copy.html");
  await page.evaluate(function (src) {
    document.getElementById("inner-frame").src = src;
  }, `${crossOrigin}/fixtures/iframe-inner.html`);
  const frame = page.frameLocator("#inner-frame");
  await expect(frame.locator("#frame-text")).toBeVisible();
  await altClick(frame.locator("#frame-text"));
  await expect.poll(async function () {
    return readClipboard(page);
  }).toContain("Embedded frame paragraph");
  await page.close();
});

test("copies text inside frames that have no address of their own", async function () {
  const { page } = await openPage("fixtures/frames-and-dialogs.html");
  for (const [frame, expected] of [["#srcdoc-frame", "Srcdoc words"], ["#blank-frame", "Blank words"], ["#blob-frame", "Blob words"], ["#written-frame", "Written words"]]) {
    await clearClipboard(page);
    await altClick(page.frameLocator(frame).locator("p"));
    await expect.poll(async function () { return readClipboard(page); }, { message: frame }).toBe(expected);
    await expect.poll(async function () {
      const latest = (await readHistoryEntries())[0];
      return latest && [latest.text, latest.hostname];
    }).toEqual([expected, HOST]);
  }
  await page.close();
});

test("excluded domains also cover srcdoc frames", async function () {
  await updateSyncSettings({ excludedDomains: [HOST] });
  const { page } = await openPage("fixtures/frames-and-dialogs.html");
  try {
    await clearClipboard(page);
    await altClick(page.frameLocator("#srcdoc-frame").locator("p"));
    await page.waitForTimeout(400);
    expect(await readClipboard(page)).toBe("");
  } finally {
    await updateSyncSettings({ excludedDomains: [] });
    await page.close();
  }
});

test("password and one-time-code values are copied but never stored in the history", async function () {
  const { page } = await openPage("fixtures/frames-and-dialogs.html");
  await clearHistory();
  for (const [selector, value] of [["#password", "hunter2"], ["#one-time-code", "889900"]]) {
    await altClick(page.locator(selector));
    await expect.poll(async function () { return readClipboard(page); }).toBe(value);
  }
  await page.locator("#one-time-code").focus();
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+c");
  await page.locator("#disabled-field").click({ modifiers: ["Alt"], force: true });
  await expect.poll(readHistoryTexts).toEqual(["ID-99"]);
  await page.close();
});

test("events dispatched by the page do not copy, and its copy-password button is not recorded", async function () {
  const { page } = await openPage("fixtures/frames-and-dialogs.html?reset_token=abc#access_token=def");
  await clearHistory();
  await clearClipboard(page);
  await page.evaluate(function () {
    const target = document.querySelector("#disabled-button");
    for (const type of ["pointerdown", "pointerup", "mousedown", "click", "dblclick"]) {
      const Type = type.startsWith("pointer") ? PointerEvent : MouseEvent;
      for (const element of [target, document.querySelector("h1, p, label")]) {
        element.dispatchEvent(new Type(type, { altKey: true, bubbles: true, cancelable: true, composed: true, detail: 1 }));
      }
    }
    getSelection().selectAllChildren(document.body);
    document.dispatchEvent(new Event("copy", { bubbles: true }));
    getSelection().removeAllRanges();

    document.querySelector("#password").value = "hunter2";
    const button = document.createElement("button");
    button.id = "copy-password";
    button.textContent = "Copy password";
    button.onclick = function () {
      const field = document.createElement("textarea");
      field.value = document.querySelector("#password").value;
      document.body.append(field);
      field.select();
      document.execCommand("copy");
      field.remove();
    };
    document.body.prepend(button);
  });
  expect(await readClipboard(page)).toBe("");

  await page.locator("#copy-password").click();
  await expect.poll(async function () { return readClipboard(page); }).toBe("hunter2");
  await page.locator("#disabled-field").click({ modifiers: ["Alt"], force: true });
  await expect.poll(readHistoryTexts).toEqual(["ID-99"]);
  expect((await readHistoryEntries())[0].url).toBe(`${baseUrl}/fixtures/frames-and-dialogs.html`);
  await page.close();
});

test("a password copied by a web component's own button is not recorded", async function () {
  const { page } = await openPage("fixtures/frames-and-dialogs.html");
  await clearHistory();
  await page.evaluate(function () {
    const host = document.createElement("div");
    document.body.prepend(host);
    host.attachShadow({ mode: "open" }).innerHTML = '<input type="password" value="shadow-pass"><button id="copy-shadow">Copy</button>';
    host.shadowRoot.querySelector("button").onclick = function () {
      const field = document.createElement("textarea");
      field.value = host.shadowRoot.querySelector("input").value;
      document.body.append(field);
      field.select();
      document.execCommand("copy");
      field.remove();
    };
  });
  await page.locator("#copy-shadow").click();
  await expect.poll(async function () { return readClipboard(page); }).toBe("shadow-pass");
  await page.locator("#disabled-field").click({ modifiers: ["Alt"], force: true });
  await expect.poll(readHistoryTexts).toEqual(["ID-99"]);
  await page.close();
});

test("the script in web pages cannot read the history", async function () {
  const { page } = await openPage("fixtures/basic-copy.html?storage-access");
  const extensionPage = await openExtensionPage("popup.html");
  const result = await extensionPage.evaluate(async function () {
    const [tab] = (await chrome.tabs.query({})).filter(function (item) { return (item.url || "").includes("?storage-access"); });
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: async function () {
        const listed = await chrome.runtime.sendMessage({ type: "COPY_TEXT_LOCAL_HISTORY_LIST", payload: {} });
        return [listed.ok, await chrome.storage.local.get("copyHistory").then(function () { return "readable"; }, function () { return "refused"; })];
      },
    });
    return injection.result;
  });
  expect(result).toEqual([false, "refused"]);
  await extensionPage.close();
  await page.close();
});

test("copies disabled controls and the label of a checkbox", async function () {
  const { page } = await openPage("fixtures/frames-and-dialogs.html");
  for (const [selector, expected] of [["#disabled-button", "Pay now"], ["#disabled-field", "ID-99"], ["#checkbox", "Accept terms"]]) {
    await clearClipboard(page);
    await page.locator(selector).click({ modifiers: ["Alt"], force: true });
    await expect.poll(async function () { return readClipboard(page); }, { message: selector }).toBe(expected);
  }

  // Ending a drag on a disabled button is not a click on it.
  await clearClipboard(page);
  const button = await page.locator("#disabled-button").boundingBox();
  await page.locator("#plain").hover();
  await page.keyboard.down("Alt");
  await page.mouse.down();
  await page.mouse.move(button.x + 5, button.y + 5, { steps: 3 });
  await page.mouse.up();
  await page.keyboard.up("Alt");
  await page.waitForTimeout(300);
  expect(await readClipboard(page)).not.toBe("Pay now");
  await page.close();
});

test("copies once when the page redraws the pressed text before the release", async function () {
  const { page } = await openPage("fixtures/frames-and-dialogs.html");
  await page.bringToFront();
  await page.evaluate(function () {
    window.releases = 0;
    window.addEventListener("mouseup", function () { window.releases += 1; });
    window.addEventListener("pointerdown", function () {
      const plain = document.querySelector("#plain");
      plain.replaceWith(plain.cloneNode(true));
    });
  });
  const box = await page.locator("#plain").boundingBox();
  const [x, y] = [box.x + 10, box.y + box.height / 2];
  async function press(options) {
    await page.mouse.move(x, y);
    if (options.alt) await page.keyboard.down("Alt");
    await page.mouse.down({ button: options.button });
    await page.mouse.move(x + (options.drag || 0), y);
    await page.mouse.up({ button: options.button });
    await page.keyboard.up("Alt");
  }

  for (const options of [{ alt: true, drag: 30 }, { alt: true, button: "middle" }, { alt: false }]) {
    await clearClipboard(page);
    await press(options);
    await page.waitForTimeout(300);
    expect(await readClipboard(page), JSON.stringify(options)).toBe("");
  }

  // Collecting would show a second copy of the same text.
  await toggleCollect("/fixtures/frames-and-dialogs.html");
  await page.evaluate(function () { window.releases = 0; });
  await press({ alt: true });
  await expect.poll(async function () { return readClipboard(page); }).toBe("Plain words");
  expect(await page.evaluate(function () { return window.releases; })).toBe(1);
  await toggleCollect("/fixtures/frames-and-dialogs.html");

  // After a tap Chrome still sends the click.
  await toggleCollect("/fixtures/frames-and-dialogs.html");
  await clearClipboard(page);
  const session = await page.context().newCDPSession(page);
  await session.send("Input.dispatchTouchEvent", { type: "touchStart", modifiers: 1, touchPoints: [{ x, y }] });
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", modifiers: 1, touchPoints: [] });
  await expect.poll(async function () { return readClipboard(page); }).toBe("Plain words");
  await page.waitForTimeout(400);
  expect(await readClipboard(page)).toBe("Plain words");
  await toggleCollect("/fixtures/frames-and-dialogs.html");
  await page.close();
});

test("a menu that closes on the press does not copy the text behind it", async function () {
  const { page } = await openPage("fixtures/frames-and-dialogs.html");
  await page.bringToFront();
  const box = await page.locator("#plain").boundingBox();
  for (const type of ["pointerdown", "mousedown", "pointerup"]) {
    await page.evaluate(function (options) {
      const menu = document.createElement("div");
      menu.textContent = "Banana";
      Object.assign(menu.style, { position: "fixed", background: "white", left: options.box.x + "px", top: options.box.y + "px", width: "200px", height: options.box.height + "px" });
      menu.addEventListener(options.type, function () { menu.remove(); });
      document.body.append(menu);
    }, { type, box });
    await clearClipboard(page);
    await page.keyboard.down("Alt");
    await page.mouse.move(box.x + 10, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.up();
    await page.keyboard.up("Alt");
    await page.waitForTimeout(300);
    expect(await readClipboard(page), type).toBe("");
  }
  await page.close();
});

test("one click inside a disabled fieldset copies once", async function () {
  const { page } = await openPage("fixtures/frames-and-dialogs.html");
  await page.bringToFront();
  await toggleCollect("/fixtures/frames-and-dialogs.html");
  await page.locator("#legend").click({ modifiers: ["Alt"], force: true });
  await expect.poll(async function () { return readClipboard(page); }).toBe("Address");
  await page.waitForTimeout(400);
  expect(await readClipboard(page)).toBe("Address");
  await page.close();
});

test("copies on a page that stops every click at window capture", async function () {
  const { page } = await openPage("fixtures/frames-and-dialogs.html?greedy");
  await altClick(page.locator("#plain"));
  await expect.poll(async function () { return readClipboard(page); }).toBe("Plain words");
  await page.close();
});

test("without the Clipboard API a copy keeps rich text and focus, also inside a modal dialog", async function () {
  const { page, consoleMessages } = await openPage("fixtures/frames-and-dialogs.html?no-clipboard-api");
  const reader = (await openPage("fixtures/basic-copy.html")).page;
  await page.bringToFront();
  await page.locator("#disabled-field").scrollIntoViewIfNeeded();
  await page.locator("#one-time-code").focus();
  await altClick(page.locator("#link"));
  await expect.poll(async function () { return readLatestHistoryText(); }).toBe("[Docs](https://example.com/docs)");
  expect(await page.evaluate(function () { return document.activeElement.id; })).not.toBe("");
  await reader.bringToFront();
  expect(await readClipboard(reader)).toBe("[Docs](https://example.com/docs)");
  expect(await readClipboardHtml(reader)).toBe('<a href="https://example.com/docs">Docs</a>');

  await page.bringToFront();
  await page.evaluate(function () { document.getElementById("dialog").showModal(); });
  await altClick(page.locator("#dialog-text"));
  await expect.poll(async function () { return readLatestHistoryText(); }).toBe("Dialog words");
  await reader.bringToFront();
  expect(await readClipboard(reader)).toBe("Dialog words");
  expect(consoleMessages.filter(function (message) { return /clipboard/i.test(message); })).toEqual([]);
  await reader.close();
  await page.close();
});

test("the hover outline is raised above modal dialogs, popovers and fullscreen elements", async function () {
  const { page } = await openPage("fixtures/frames-and-dialogs.html");
  const overlay = page.locator("[data-copy-text-overlay-root]");
  const isRaised = function () {
    return overlay.evaluate(function (element) { return element.matches(":popover-open"); });
  };
  const hover = async function (selector) {
    await page.keyboard.down("Alt");
    await page.locator(selector).hover();
    await expect(overlay).toHaveCount(1);
  };

  await hover("#plain");
  expect(await isRaised()).toBe(false);
  await page.keyboard.up("Alt");

  await page.evaluate(function () { document.getElementById("popover").showPopover(); });
  await hover("#popover-text");
  await expect.poll(isRaised).toBe(true);
  await page.keyboard.up("Alt");
  // The overlay leaves no open popover behind, and the page's own one stays open.
  await expect.poll(isRaised).toBe(false);
  expect(await page.evaluate(function () { return document.getElementById("popover").matches(":popover-open"); })).toBe(true);

  // A dialog that opens later covers the raised overlay until it is raised again.
  await page.evaluate(function () {
    window.overlayToggles = 0;
    document.querySelector("[data-copy-text-overlay-root]").addEventListener("beforetoggle", function (event) {
      window.overlayToggles += event.newState === "open" ? 1 : 0;
    });
    document.getElementById("dialog").showModal();
  });
  await hover("#dialog-text");
  await expect.poll(function () { return page.evaluate(function () { return window.overlayToggles; }); }).toBe(1);
  await page.keyboard.up("Alt");
  await page.close();
});

// The text of the live regions that a screen reader can reach: inert ones are left out.
async function readLiveRegions(page) {
  const session = await page.context().newCDPSession(page);
  try {
    const { nodes } = await session.send("Accessibility.getFullAXTree");
    const byId = new Map(nodes.map(function (node) { return [node.nodeId, node]; }));
    const getText = function (node) {
      return node.role && node.role.value === "StaticText" ? node.name.value : (node.childIds || []).map(function (id) {
        return byId.has(id) ? getText(byId.get(id)) : "";
      }).join("");
    };
    return nodes.filter(function (node) { return !node.ignored && node.role && node.role.value === "status"; }).map(getText);
  } finally {
    await session.detach();
  }
}

// Runs code beside the content script, whose changes to the built-in objects the page does not see.
async function openContentWorld(page) {
  const session = await page.context().newCDPSession(page);
  const contexts = [];
  session.on("Runtime.executionContextCreated", function (event) { contexts.push(event.context); });
  await session.send("Runtime.enable");
  const { frameTree } = await session.send("Page.getFrameTree");
  const contextId = contexts.find(function (item) {
    return item.origin === `chrome-extension://${extensionId}` && item.auxData.frameId === frameTree.frame.id;
  }).id;
  return {
    evaluate: async function (expression) {
      return (await session.send("Runtime.evaluate", { contextId, expression, returnByValue: true })).result.value;
    },
    close: function () { return session.detach(); },
  };
}

test("a copy inside a modal dialog is announced through ariaNotify without touching the dialog", async function () {
  const { page } = await openPage("fixtures/frames-and-dialogs.html");
  const world = await openContentWorld(page);
  try {
    await world.evaluate(`globalThis.announced = [];
      Element.prototype.ariaNotify = function (text) { announced.push(this.id + ": " + text); };`);
    await page.evaluate(function () {
      const dialog = document.getElementById("dialog");
      dialog.showModal();
      window.dialogChanges = 0;
      new MutationObserver(function () { window.dialogChanges += 1; }).observe(dialog, { childList: true, subtree: true, attributes: true });
    });
    await altClick(page.locator("#dialog-text"));
    await expect.poll(function () { return world.evaluate("announced"); }).toEqual(["dialog: Copied! 2 words"]);
    await page.waitForTimeout(300);
    expect(await page.evaluate(function () { return window.dialogChanges; })).toBe(0);
  } finally {
    await world.close();
    await page.close();
  }
});

test("without ariaNotify a copy inside a modal dialog is announced and leaves nothing behind in the dialog", async function () {
  const { page } = await openPage("fixtures/frames-and-dialogs.html");
  const world = await openContentWorld(page);
  await world.evaluate("delete Element.prototype.ariaNotify");
  await world.close();
  const dialog = page.locator("#dialog");
  const readDialog = function () {
    return dialog.evaluate(function (element) {
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height, scrollHeight: element.scrollHeight, text: element.textContent, children: element.children.length };
    });
  };
  try {
    await dialog.evaluate(function (element) {
      element.style.cssText = "display: grid; gap: 20px;";
      element.showModal();
    });
    const before = await readDialog();
    for (let copy = 0; copy < 2; copy += 1) {
      await altClick(page.locator("#dialog-text"));
      await expect.poll(function () { return readLiveRegions(page); }).toEqual(["Copied! 2 words"]);
      expect(await readOverlayBox(page, "cursor-toast")).not.toBeNull();
      expect(await readDialog()).toEqual(Object.assign({}, before, { children: before.children + 1 }));
      await expect.poll(readDialog).toEqual(before);
    }

    // The page removes the overlay while its live region is in the dialog.
    const overlay = page.locator("[data-copy-text-overlay-root]");
    await pressShortcut("/fixtures/frames-and-dialogs.html");
    await expect.poll(readDialog).toMatchObject({ children: before.children + 1 });
    await overlay.evaluate(function (element) { element.remove(); });
    await pressShortcut("/fixtures/frames-and-dialogs.html");
    await expect(overlay).toHaveCount(1);
    expect(await overlay.evaluate(function (element) { return element.matches(":popover-open"); })).toBe(true);
    expect(await readDialog()).toMatchObject({ children: before.children + 1 });
    await expect.poll(readDialog).toEqual(before);

    await dialog.evaluate(function (element) { element.close(); });
    await altClick(page.locator("#plain"));
    await expect.poll(function () { return readLiveRegions(page); }).toEqual(["Copied! 2 words"]);
    expect(await readDialog()).toMatchObject({ children: before.children });
  } finally {
    await page.close();
  }
});

test("the first copy without a preview changes a live region that was there before, empty", async function () {
  const { page } = await openPage("fixtures/basic-copy.html");
  const world = await openContentWorld(page);
  const evaluate = world.evaluate;
  try {
    // The shadow roots are closed, so note them where the content script creates them, and read them on every frame.
    await evaluate(`{
      const attachShadow = Element.prototype.attachShadow;
      globalThis.announced = [];
      Element.prototype.attachShadow = function (options) {
        const root = attachShadow.call(this, options);
        const read = function () {
          const region = root.querySelector("[role=status]");
          if (region && this.isConnected && announced.at(-1) !== region.textContent) announced.push(region.textContent);
          requestAnimationFrame(read);
        }.bind(this);
        requestAnimationFrame(read);
        return root;
      };
    }`);
    await expect(page.locator("[data-copy-text-overlay-root]")).toHaveCount(0);
    await page.locator("#plain-text").hover();
    await pressShortcut("/fixtures/basic-copy.html");
    await expect.poll(async function () { return (await evaluate("announced")).length; }).toBeGreaterThan(1);
    const announced = await evaluate("announced");
    expect(announced[0]).toBe("");
    expect(announced[1]).toMatch(/^Copied! \d+ words$/);
  } finally {
    await world.close();
    await page.close();
  }
});

test("copies rich targets from the basic fixture", async function () {
  await updateSyncSettings({ avoidEditable: false });
  const { page } = await openPage("fixtures/basic-copy.html");
  try {
    await altClick(page.locator("a[href='https://example.com/docs/guide']"));
    await expect.poll(async function () {
      return readClipboard(page);
    }).toBe("[documentation link](https://example.com/docs/guide)");

    await altClick(page.locator("input[type='text']"));
    await expect.poll(async function () {
      return readClipboard(page);
    }).toBe("Input field text");

    await altClick(page.locator("textarea"));
    await expect.poll(async function () {
      return readClipboard(page);
    }).toContain("Textarea content line 1");

    await altClick(page.locator("select"));
    await expect.poll(async function () {
      return readClipboard(page);
    }).toBe("Beta");
  } finally {
    await page.close();
    await updateSyncSettings({ avoidEditable: true });
  }
});

test("sanitizes active HTML before writing rich clipboard content", async function () {
  const { page } = await openPage("fixtures/basic-copy.html");
  await page.locator("#rich-sanitizer-target").evaluate(function (element) {
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });

  await altClick(page.locator("#rich-sanitizer-target strong"));
  await expect.poll(async function () {
    return readClipboardHtml(page);
  }).toContain("<strong>Safe rich text</strong>");
  const html = await readClipboardHtml(page);
  expect(html).toContain("<strong>Safe rich text</strong>");
  expect(html).toContain('<a href="https://example.com/safe">safe link</a>');
  expect(html).toContain("<span>kept text</span>");
  expect(html).not.toMatch(/iframe|object|srcdoc|onclick|style|data-track|javascript:/i);
  await page.close();
});

test("captures form button copy before page click handlers", async function () {
  const { page } = await openPage("fixtures/google-like-buttons.html");

  await altClick(page.locator("#google_search_button"));
  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("Google Search");
  await expect(page.locator("body")).toBeVisible();
  expect(await page.evaluate(function () {
    return {
      submitCount: window.fixtureSubmitCount,
      searchButtonClickCount: window.fixtureSearchButtonClickCount,
    };
  })).toEqual({
    submitCount: 0,
    searchButtonClickCount: 0,
  });

  await altClick(page.locator("#lucky_button"));
  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("I'm Feeling Lucky");

  await page.close();
});

test("copies icon-only semantic actions without leaking ancestor text", async function () {
  const { page } = await openPage("fixtures/semantic-actions.html");

  await altClick(page.locator("#result-menu svg"));
  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("About this result");
  expect(await readClipboardHtml(page)).toBe("About this result");
  expect(await page.evaluate(function () {
    return window.fixtureActionClickCount;
  })).toBe(0);

  await altClick(page.locator("#shadow-text-action-host span"));
  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("Slotted Action");

  await altClick(page.locator("#shadow-image-action-host img"));
  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("Slotted image action");

  await altClick(page.locator("#shadow-scoped-label-host").locator("#shadow-scoped-label-button"));
  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("Shadow scoped label");

  await altClick(page.locator("#shadow-scoped-label-host").locator("#shadow-out-of-scope-button"));
  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("Shadow title fallback");

  await altClick(page.locator("#labelled-action svg"));
  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("Referenced action label");

  await altClick(page.locator("#role-button-action svg"));
  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("Role button action");

  await altClick(page.locator("#role-menuitem-action svg"));
  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("Role menu item action");

  await altClick(page.locator("#image-alt-action img"));
  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("Download report");

  await altClick(page.locator("#image-alt-link img"));
  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("[Documentation image](https://example.com/image-docs)");

  await altClick(page.locator("#image-input-action"));
  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("Submit image action");

  await altClick(page.locator("#shadow-slotted-icon svg"));
  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("Shadow slot action");
  expect(await page.evaluate(function () {
    return window.fixtureActionClickCount;
  })).toBe(0);

  await altClick(page.locator("#nested-action-link"));
  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("[Nested documentation](https://example.com/nested-docs)");

  await altClick(page.locator("#result-link"));
  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("[Example search result](https://example.com/search-result)");

  await expect.poll(async function () {
    const entries = await readHistoryEntries();
    return entries.some(function (entry) {
      return entry.text === "[Example search result](https://example.com/search-result)";
    });
  }).toBe(true);

  const historyBeforeUnlabelledAction = await readHistoryEntries();
  await page.evaluate(async function () {
    await navigator.clipboard.writeText("unchanged");
  });
  await altClick(page.locator("#unlabelled-action svg"));
  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("unchanged");
  expect((await readHistoryEntries()).length).toBe(historyBeforeUnlabelledAction.length);

  await page.evaluate(async function () {
    await navigator.clipboard.writeText("safe-mode-seed");
  });
  await altClick(page.locator("#shadow-editor-host").locator("#shadow-editor"));
  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("safe-mode-seed");

  await altClick(page.locator("#hidden-descendant-action svg"));
  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("safe-mode-seed");

  await altClick(page.locator("#shadow-unassigned-image-action-host").locator("svg"));
  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("safe-mode-seed");
  expect((await readHistoryEntries()).length).toBe(historyBeforeUnlabelledAction.length);

  await page.close();
});

test("copies regular, icon-only, and unlabeled links in every configured format", async function () {
  const { page } = await openPage("fixtures/semantic-actions.html");
  const cases = [
    {
      format: "markdown",
      regular: "[Example search result](https://example.com/search-result)",
      icon: "[Open documentation](https://example.com/icon-docs)",
      unlabeled: "[https://example.com/url-only](https://example.com/url-only)",
      escaped: "[Docs \\[Beta\\] \\*Guide\\* \\_v2\\_ \\`code\\` \\<raw\\>](https://example.com/docs%28v2%29)",
      unsafe: "Danger *link* _under_ `code` <raw>",
    },
    {
      format: "text",
      regular: "Example search result",
      icon: "Open documentation",
      unlabeled: "https://example.com/url-only",
      escaped: "Docs [Beta] *Guide* _v2_ `code` <raw>",
      unsafe: "Danger *link* _under_ `code` <raw>",
    },
    {
      format: "url",
      regular: "https://example.com/search-result",
      icon: "https://example.com/icon-docs",
      unlabeled: "https://example.com/url-only",
      escaped: "https://example.com/docs(v2)",
      unsafe: "Danger *link* _under_ `code` <raw>",
    },
  ];

  try {
    for (const item of cases) {
      await updateSyncSettings({ linkCopyFormat: item.format });
      await waitForSyncSetting("linkCopyFormat", item.format);

      await altClick(page.locator("#result-link"));
      await expect.poll(async function () {
        return readClipboard(page);
      }).toBe(item.regular);
      const regularHtml = await readClipboardHtml(page);
      if (item.format === "markdown") {
        expect(regularHtml).toBe('<a href="https://example.com/search-result">Example search result</a>');
      } else {
        expect(regularHtml).toBe(item.regular);
      }

      await altClick(page.locator("#icon-link svg"));
      await expect.poll(async function () {
        return readClipboard(page);
      }).toBe(item.icon);
      expect(await readClipboardHtml(page)).toBe(item.format === "markdown"
        ? '<a href="https://example.com/icon-docs">Open documentation</a>'
        : item.icon);

      await altClick(page.locator("#url-only-link svg"));
      await expect.poll(async function () {
        return readClipboard(page);
      }).toBe(item.unlabeled);
      expect(await readClipboardHtml(page)).toBe(item.format === "markdown"
        ? '<a href="https://example.com/url-only">https://example.com/url-only</a>'
        : item.unlabeled);

      await altClick(page.locator("#markdown-special-link"));
      await expect.poll(async function () {
        return readClipboard(page);
      }).toBe(item.escaped);

      await altClick(page.locator("#unsafe-script-link"));
      await expect.poll(async function () {
        return readClipboard(page);
      }).toBe(item.unsafe);
      expect(await readClipboardHtml(page)).toBe("Danger *link* _under_ `code` &lt;raw&gt;");
      expect(await page.evaluate(function () { return window.fixtureUnsafeLinkRan; })).toBe(false);

      await altClick(page.locator("#unsafe-data-link"));
      await expect.poll(async function () {
        return readClipboard(page);
      }).toBe("Data link");
      expect(await readClipboardHtml(page)).toBe("Data link");

      const latestEntry = (await readHistoryEntries())[0];
      expect(latestEntry.targetKind).toBe("link");
      expect(latestEntry.copyFormat).toBe(item.format);
    }
  } finally {
    await updateSyncSettings({ linkCopyFormat: "markdown" });
    await page.close();
  }
});

test("removes click-tracking parameters from copied links unless disabled", async function () {
  const { page } = await openPage("fixtures/semantic-actions.html");
  try {
    await altClick(page.locator("#tracked-link"));
    await expect.poll(async function () {
      return readClipboard(page);
    }).toBe("[Tracked article](https://example.com/article?id=7#top)");
    expect(await readClipboardHtml(page)).toBe('<a href="https://example.com/article?id=7#top">Tracked article</a>');

    await updateSyncSettings({ cleanLinkTracking: false });
    await waitForSyncSetting("cleanLinkTracking", false);
    await altClick(page.locator("#tracked-link"));
    await expect.poll(async function () {
      return readClipboard(page);
    }).toBe("[Tracked article](https://example.com/article?id=7&utm_source=news&fbclid=abc#top)");
  } finally {
    await updateSyncSettings({ cleanLinkTracking: true });
    await page.close();
  }
});

// Sends the collect toggle the way the background does: to the top frame only.
async function toggleCollect(pageUrlPart) {
  const serviceWorker = await getServiceWorker();
  return serviceWorker.evaluate(async function (urlPart) {
    const tabs = await chrome.tabs.query({});
    const targetTab = tabs.find(function (tab) {
      return typeof tab.url === "string" && tab.url.includes(urlPart);
    });
    return chrome.tabs.sendMessage(targetTab.id, { type: "COPY_TEXT_WITHOUT_SELECTING_COLLECT_TOGGLE" }, { frameId: 0 });
  }, pageUrlPart);
}

test("collect mode joins several copies until it is turned off", async function () {
  const { page } = await openPage("fixtures/locked-copy.html");
  try {
    await toggleCollect("/fixtures/locked-copy.html");
    await altClick(page.locator("#first"));
    await expect.poll(function () { return readClipboard(page); }).toBe("First collected paragraph about rivers.");
    await altClick(page.locator("#second"));
    // Windows stores clipboard line breaks as CRLF.
    await expect.poll(async function () { return (await readClipboard(page)).replace(/\r\n/g, "\n"); })
      .toBe("First collected paragraph about rivers.\nSecond collected paragraph about mountains.");

    await toggleCollect("/fixtures/locked-copy.html");
    await altClick(page.locator("#first"));
    await expect.poll(function () { return readClipboard(page); }).toBe("First collected paragraph about rivers.");
  } finally {
    await page.close();
  }
});

test("Alt + double-click copies a link that scrolls to the clicked text", async function () {
  const { page } = await openPage("fixtures/locked-copy.html");
  try {
    await page.locator("#second").dblclick({ modifiers: ["Alt"] });
    const expected = `${baseUrl}/fixtures/locked-copy.html#:~:text=Second%20collected%20paragraph%20about%20mountains.`;
    await expect.poll(function () { return readClipboard(page); }).toBe(expected);
    await expect.poll(readHistoryTexts).toContain(expected);
  } finally {
    await page.close();
  }
});

test("Alt + double-click on selectable text links to the whole paragraph, not the selected word", async function () {
  const { page } = await openPage("fixtures/basic-copy.html");
  try {
    await page.locator("#plain-text").dblclick({ modifiers: ["Alt"] });
    await expect.poll(function () { return readClipboard(page); })
      .toBe(`${baseUrl}/fixtures/basic-copy.html#:~:text=Copying%20this%20paragraph%20should%20capture,as%20displayed%20on%20the%20page.`);
    expect(await page.evaluate(function () { return String(window.getSelection()); })).toBe("");
  } finally {
    await page.close();
  }
});

test("Alt + double-click on a table links from its first to its last visible cell", async function () {
  const { page } = await openPage("fixtures/table-copy.html");
  try {
    await page.locator("td", { hasText: "Marco" }).dblclick({ modifiers: ["Alt"] });
    await expect.poll(function () { return readClipboard(page); })
      .toBe(`${baseUrl}/fixtures/table-copy.html#:~:text=Product,Planning`);
  } finally {
    await page.close();
  }
});

test("Alt + double-click while collecting replaces the collected paragraph with its link", async function () {
  const { page } = await openPage("fixtures/locked-copy.html");
  try {
    await toggleCollect("/fixtures/locked-copy.html");
    await altClick(page.locator("#first"));
    await expect.poll(function () { return readClipboard(page); }).toBe("First collected paragraph about rivers.");
    await page.locator("#second").dblclick({ modifiers: ["Alt"] });
    await expect.poll(async function () { return (await readClipboard(page)).replace(/\r\n/g, "\n"); })
      .toBe(`First collected paragraph about rivers.\n${baseUrl}/fixtures/locked-copy.html#:~:text=Second%20collected%20paragraph%20about%20mountains.`);
  } finally {
    await toggleCollect("/fixtures/locked-copy.html");
    await page.close();
  }
});

test("Alt + double-click on repeated text adds context so the link opens the clicked copy", async function () {
  const { page } = await openPage("fixtures/repeated-text.html");
  try {
    await page.locator("#repeat-second").scrollIntoViewIfNeeded();
    await page.locator("#repeat-second").dblclick({ modifiers: ["Alt"] });
    const expected = `${baseUrl}/fixtures/repeated-text.html#:~:text=Section%20Beta-,Read%20the%20full%20report,-Beta%20closing%20note.`;
    await expect.poll(function () { return readClipboard(page); }).toBe(expected);

    // Chrome scrolls to the matched text; the second copy sits far below the first.
    const reader = await context.newPage();
    try {
      await reader.goto(expected);
      await expect.poll(function () { return reader.evaluate(function () { return window.scrollY; }); }).toBeGreaterThan(1000);
    } finally {
      await reader.close();
    }

    // The first copy needs no context.
    await page.locator("#repeat-first").scrollIntoViewIfNeeded();
    await page.locator("#repeat-first").dblclick({ modifiers: ["Alt"] });
    await expect.poll(function () { return readClipboard(page); }).toBe(`${baseUrl}/fixtures/repeated-text.html#:~:text=Read%20the%20full%20report`);
  } finally {
    await page.close();
  }
});

test("links to repeated text open the clicked copy next to spans, line breaks, hidden text and other letter case", async function () {
  const { page } = await openPage("fixtures/repeated-text.html");
  try {
    for (const id of ["repeat-spans", "repeat-br", "repeat-hidden", "repeat-cased"]) {
      await page.locator(`#${id}`).scrollIntoViewIfNeeded();
      await clearClipboard(page);
      await page.locator(`#${id}`).dblclick({ modifiers: ["Alt"] });
      await expect.poll(function () { return readClipboard(page); }).toContain("#:~:text=");
      const link = await readClipboard(page);
      expect(link, id).toContain("-,");

      const reader = await context.newPage();
      try {
        await reader.goto(link);
        await expect.poll(function () {
          return reader.evaluate(function (targetId) {
            const top = document.getElementById(targetId).getBoundingClientRect().top;
            return top >= 0 && top < window.innerHeight;
          }, id);
        }, { message: `${id}: ${link}` }).toBe(true);
      } finally {
        await reader.close();
      }
    }
  } finally {
    await page.close();
  }
});

test("collect mode shows the collected count on the toolbar badge", async function () {
  const { page } = await openPage("fixtures/locked-copy.html");
  const serviceWorker = await getServiceWorker();
  async function readBadge() {
    return serviceWorker.evaluate(async function (urlPart) {
      const tabs = await chrome.tabs.query({});
      const tab = tabs.find(function (candidate) { return typeof candidate.url === "string" && candidate.url.includes(urlPart); });
      return chrome.action.getBadgeText({ tabId: tab.id });
    }, "/fixtures/locked-copy.html");
  }
  try {
    await toggleCollect("/fixtures/locked-copy.html");
    await expect.poll(readBadge).toBe("0");
    await altClick(page.locator("#first"));
    await altClick(page.locator("#second"));
    await expect.poll(readBadge).toBe("2");
    await toggleCollect("/fixtures/locked-copy.html");
    await expect.poll(readBadge).toBe("");

    await toggleCollect("/fixtures/locked-copy.html");
    await altClick(page.locator("#first"));
    await expect.poll(readBadge).toBe("1");
    // A settings change re-injects the content script; collecting carries on.
    await updateSyncSettings({ toastDurationMs: 2100 });
    await page.waitForTimeout(500);
    await altClick(page.locator("#second"));
    await expect.poll(readBadge).toBe("2");
    await expect.poll(async function () { return (await readClipboard(page)).replace(/\r\n/g, "\n"); })
      .toBe("First collected paragraph about rivers.\nSecond collected paragraph about mountains.");
    await page.reload();
    await expect.poll(readBadge).toBe("");
  } finally {
    await page.close();
  }
});

async function openHtml(body, css) {
  const { page } = await openPage("fixtures/basic-copy.html");
  await page.evaluate(function (parts) {
    document.body.innerHTML = parts.body;
    const style = document.createElement("style");
    style.textContent = parts.css;
    document.head.appendChild(style);
  }, { body: body, css: css || "" });
  return page;
}

// The overlay sits in a closed shadow root, which only the debugger protocol can read.
async function readOverlayBox(page, className) {
  const session = await page.context().newCDPSession(page);
  try {
    const { root } = await session.send("DOM.getDocument", { depth: -1, pierce: true });
    const pending = [root];
    while (pending.length) {
      const node = pending.pop();
      const classIndex = (node.attributes || []).indexOf("class");
      if (classIndex !== -1 && node.attributes[classIndex + 1].split(" ").includes(className)) {
        const { object } = await session.send("DOM.resolveNode", { nodeId: node.nodeId });
        const { result } = await session.send("Runtime.callFunctionOn", {
          objectId: object.objectId,
          returnByValue: true,
          functionDeclaration: "function () { const r = this.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, visible: this.classList.contains('visible') }; }",
        });
        return result.value;
      }
      pending.push(...(node.children || []), ...(node.shadowRoots || []), ...(node.contentDocument ? [node.contentDocument] : []));
    }
    return null;
  } finally {
    await session.detach();
  }
}

test("pressing a focused link, box or field with the copy key leaves the keys to the page", async function () {
  await updateSyncSettings({ metaKey: "Shift" });
  const page = await openHtml("<div>TOP LEFT TEXT</div><form><input id='field' value='abc'></form><input id='box' type='checkbox'>");
  try {
    await page.evaluate(function () {
      window.submitted = 0;
      document.querySelector("form").addEventListener("submit", function (event) { event.preventDefault(); window.submitted += 1; });
      document.querySelector("form").insertAdjacentHTML("beforeend", "<button>Send</button>");
    });
    await clearClipboard(page);
    await page.locator("#field").press("Shift+Enter");
    expect(await page.evaluate(function () { return window.submitted; })).toBe(1);
    await page.locator("#box").press("Shift+Space");
    await expect(page.locator("#box")).toBeChecked();
    expect(await readClipboard(page)).toBe("");
  } finally {
    await page.close();
    await updateSyncSettings({ metaKey: "Alt" });
  }
});

test("the outline stays on its text when the page moves, zooms or scales the root element", async function () {
  for (const css of ["", "html { position: relative; max-width: 600px; margin: 40px auto; }", "html { zoom: 1.5; }", "html { transform: scale(.9); }"]) {
    const page = await openHtml("<p id='text' style='margin:120px 0 0 90px;width:200px'>Outlined text</p><div style='height:3000px'></div>", css);
    try {
      await page.evaluate(function () { window.scrollTo(0, 60); });
      await page.locator("#text").hover();
      await page.keyboard.down("Alt");
      const text = await page.locator("#text").evaluate(function (node) {
        const range = document.createRange();
        range.selectNodeContents(node);
        const rect = range.getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width };
      });
      await expect.poll(async function () {
        const box = await readOverlayBox(page, "preview");
        return !!box && box.visible && Math.abs(box.x + 2 - text.x) < 3 && Math.abs(box.y + 2 - text.y) < 3 && Math.abs(box.width - 4 - text.width) < 4;
      }, { message: css || "plain page" }).toBe(true);
      await page.keyboard.up("Alt");
    } finally {
      await page.close();
    }
  }
});

test("the outline stays on its text far down a page at other browser zooms", async function () {
  const page = await openHtml("<div style='height:9000px'></div><p id='text' style='font-size:60px'>" + "Outlined text ".repeat(40) + "</p><div style='height:3000px'></div>");
  const setZoom = async function (factor) {
    await (await getServiceWorker()).evaluate(async function (value) {
      const tab = (await chrome.tabs.query({})).find(function (item) { return !!item.url && item.url.includes("basic-copy.html"); });
      await chrome.tabs.setZoom(tab.id, value);
    }, factor);
  };
  try {
    for (const zoom of [0.9, 1.1]) {
      await setZoom(zoom);
      await expect.poll(function () { return page.evaluate(function () { return window.devicePixelRatio; }); }).toBeCloseTo(zoom);
      await page.locator("#text").evaluate(function (node) { node.scrollIntoView({ block: "center" }); });
      await page.keyboard.down("Alt");
      const middle = await page.evaluate(function () { return { x: window.innerWidth / 2, y: window.innerHeight / 2 }; });
      await page.mouse.move(middle.x * zoom, middle.y * zoom);
      const text = await page.locator("#text").evaluate(function (node) {
        const range = document.createRange();
        range.selectNodeContents(node);
        return { x: range.getBoundingClientRect().x, y: range.getBoundingClientRect().y };
      });
      await expect.poll(async function () {
        const box = await readOverlayBox(page, "preview");
        return !!box && box.visible && Math.abs(box.x + 2 - text.x) < 3 && Math.abs(box.y + 2 - text.y) < 3;
      }).toBe(true);
      await page.keyboard.up("Alt");
    }
  } finally {
    await setZoom(1);
    await page.close();
  }
});

test("copying a menu button does not open its menu, and other elements still get the press", async function () {
  const page = await openHtml("<button id='menu' aria-haspopup='menu'>Sort by date</button><div id='shape'>Shape</div>");
  try {
    await page.evaluate(function () {
      window.presses = [];
      ["pointerdown", "mousedown", "pointerup", "mouseup"].forEach(function (type) {
        document.addEventListener(type, function (event) { window.presses.push(event.target.id + " " + type); });
      });
    });
    await altClick(page.locator("#menu"));
    await expect.poll(function () { return readClipboard(page); }).toBe("Sort by date");
    expect(await page.evaluate(function () { return window.presses; })).toEqual([]);
    // A drag that ends over the menu button must still end for the page.
    await page.keyboard.down("Alt");
    await page.locator("#shape").hover();
    await page.mouse.down();
    await page.locator("#menu").hover();
    await page.mouse.up();
    await page.keyboard.up("Alt");
    expect(await page.evaluate(function () { return window.presses.splice(0); })).toEqual(["shape pointerdown", "shape mousedown", "menu pointerup", "menu mouseup"]);
    await page.locator("#menu").click();
    expect(await page.evaluate(function () { return window.presses.length; })).toBe(4);
  } finally {
    await page.close();
  }
});

test("moving into a frame removes the outline of the outer page", async function () {
  const page = await openHtml("<p id='outer'>Outer text</p><div>Label <iframe srcdoc='<p>Inner text</p>' width='300' height='100'></iframe></div>");
  try {
    await page.locator("#outer").hover();
    await page.keyboard.down("Alt");
    await expect.poll(async function () { return ((await readOverlayBox(page, "preview")) || {}).visible; }).toBe(true);
    await page.locator("iframe").hover();
    await expect.poll(async function () { return ((await readOverlayBox(page, "preview")) || {}).visible; }).toBe(false);
    await page.keyboard.up("Alt");
  } finally {
    await page.close();
  }
});

test("releasing the modifier while another frame has the focus ends the outline and gives the wheel back", async function () {
  const page = await openHtml("<button id='focus'>Focus</button><iframe style='display: block' width='600' height='300'"
    + " srcdoc='<div style=height:400px>Above</div><p id=text>One sentence here. Another sentence here.</p><p>Next</p><div style=height:2000px>Below</div>'></iframe>");
  const text = page.frameLocator("iframe").locator("#text");
  const readScroll = function () { return text.evaluate(function () { return window.scrollY; }); };
  const isOutlined = async function () { return ((await readOverlayBox(page, "preview")) || {}).visible; };
  const holdAndRelease = async function () {
    const box = await text.boundingBox();
    await page.keyboard.down("Alt");
    await page.mouse.move(box.x + 40, box.y + 8);
    await page.mouse.move(box.x + 50, box.y + 8);
    await expect.poll(isOutlined).toBe(true);
    await page.keyboard.up("Alt");
    return box;
  };
  try {
    await page.locator("#focus").focus();
    await text.evaluate(function () { window.scrollTo(0, 300); });

    const box = await holdAndRelease();
    await page.mouse.move(box.x + 60, box.y + 8);
    await expect.poll(isOutlined).toBe(false);

    await holdAndRelease();
    await page.mouse.wheel(0, -100);
    await expect.poll(readScroll).toBe(200);
    expect(await isOutlined()).toBe(false);
  } finally {
    await page.close();
  }
});

test("the shortcut copies the focused button while the pointer rests on the empty page", async function () {
  const page = await openHtml("<button id='go'>Focused button</button><main id='main' tabindex='-1'>Other text</main>");
  try {
    await clearClipboard(page);
    await page.mouse.move(900, 500);
    await page.locator("#go").focus();
    await pressShortcut("/fixtures/basic-copy.html");
    await expect.poll(function () { return readClipboard(page); }).toBe("Focused button");
    await clearClipboard(page);
    await page.locator("#main").focus();
    await pressShortcut("/fixtures/basic-copy.html");
    expect(await readClipboard(page)).toBe("");
  } finally {
    await page.close();
  }
});

test("a click on the empty page copies nothing, a click beside a line copies the line", async function () {
  const page = await openHtml("<p id='last' style='width:300px'>Last line of the article.</p>", "body { margin: 20px; }");
  try {
    await clearClipboard(page);
    await page.keyboard.down("Alt");
    await page.mouse.click(900, 500);
    await page.waitForTimeout(300);
    expect(await readClipboard(page)).toBe("");
    const box = await page.locator("#last").boundingBox();
    await page.mouse.click(box.x - 10, box.y + box.height / 2);
    await page.keyboard.up("Alt");
    await expect.poll(function () { return readClipboard(page); }).toBe("Last line of the article.");
  } finally {
    await page.close();
  }
});

test("options page lists unlocked sites and removes one", async function () {
  await updateSyncSettings({ unlockCopyDomains: ["example.com", "news.test"] });
  const optionsPage = await openExtensionPage("options.html#sites");
  try {
    await expect(optionsPage.locator("#unlocked_domains_list .domain-name")).toHaveText(["example.com", "news.test"]);
    await optionsPage.locator("#unlocked_domains_list .domain-item", { hasText: "example.com" }).getByRole("button").click();
    await waitForSyncSetting("unlockCopyDomains", ["news.test"]);
    await expect(optionsPage.locator("#unlocked_domains_list .domain-name")).toHaveText(["news.test"]);
  } finally {
    await updateSyncSettings({ unlockCopyDomains: [] });
    await optionsPage.close();
  }
});

test("a feedback duration can be typed digit by digit", async function () {
  for (const [page, field] of [["popup.html", "#popup_toast_duration"], ["options.html#feedback", "#toast_duration"]]) {
    await updateSyncSettings({ toastDurationMs: 900 });
    const settingsPage = await openExtensionPage(page);
    try {
      if (page === "popup.html") {
        await settingsPage.locator("details").evaluateAll(function (nodes) { nodes.forEach(function (node) { node.open = true; }); });
      }
      await settingsPage.locator(field).fill("");
      await settingsPage.locator(field).pressSequentially("2500", { delay: 80 });
      await expect(settingsPage.locator(field)).toHaveValue("2500");
      await settingsPage.locator(field).press("Tab");
      await waitForSyncSetting("toastDurationMs", 2500);
      if (page !== "popup.html") {
        await settingsPage.locator(field).focus();
        await updateSyncSettings({ toastDurationMs: 5000 });
        await expect(settingsPage.locator(field)).toHaveValue("5000");
      }
      await settingsPage.locator(field).fill("99999");
      await settingsPage.locator(field).press("Tab");
      await expect(settingsPage.locator(field)).toHaveValue("8000");
    } finally {
      await settingsPage.close();
      await updateSyncSettings({ toastDurationMs: 900 });
    }
  }
});

test("popup allows a site that a parent domain excludes", async function () {
  await updateSyncSettings({ excludedDomains: ["example.com", "other.org"] });
  const popup = await openExtensionPage("popup.html");
  try {
    // The popup asks for the active tab; here that is the popup itself, so the site is faked.
    await popup.addInitScript(function () {
      chrome.tabs.query = async function () { return [{ url: "https://docs.example.com/page" }]; };
    });
    await popup.reload();
    await expect(popup.locator("#current_site_status")).toHaveText("Excluded");
    await popup.locator("#toggle_site").click();
    await expect(popup.locator("#current_site_status")).toHaveText("Active");
    await waitForSyncSetting("excludedDomains", ["other.org"]);
    await popup.locator("#toggle_site").click();
    await waitForSyncSetting("excludedDomains", ["docs.example.com", "other.org"]);
  } finally {
    await popup.close();
    await updateSyncSettings({ excludedDomains: [] });
  }
});

test("the excluded list changes only when the user asks for it", async function () {
  await updateSyncSettings({ excludedDomains: ["bank.com", "example.org"] });
  const optionsPage = await openExtensionPage("options.html#sites");
  const box = optionsPage.locator("#excluded_domains_bulk");
  const status = optionsPage.locator("#save_status");
  try {
    await expect(box).toHaveValue("bank.com\nexample.org");
    await optionsPage.locator("#domain_input").fill("https://bank.com/login");
    await optionsPage.locator("#add_domain_button").click();
    await expect(status).toHaveText("Saved");
    await waitForSyncSetting("excludedDomains", ["bank.com", "example.org"]);

    // A draft in the box is neither saved nor lost when another setting changes.
    await box.fill("draft.test");
    await optionsPage.locator("#clean_link_tracking").evaluate(function (node) { node.click(); });
    await waitForSyncSetting("cleanLinkTracking", false);
    await waitForSyncSetting("excludedDomains", ["bank.com", "example.org"]);
    await expect(box).toHaveValue("draft.test");

    // Applying the draft later must not drop a domain that was added while it was open.
    await optionsPage.locator("#domain_input").fill("added.test");
    await optionsPage.locator("#domain_input").press("Enter");
    await waitForSyncSetting("excludedDomains", ["added.test", "bank.com", "example.org"]);
    await expect(box).toHaveValue("draft.test\nadded.test");
    await optionsPage.locator("#excluded_domains_list .domain-item", { hasText: "added.test" }).getByRole("button").click();
    await waitForSyncSetting("excludedDomains", ["bank.com", "example.org"]);

    await box.fill("ok.com\nexample.net # work");
    await optionsPage.locator("#apply_bulk_button").click();
    await expect(status).toHaveText("Not saved. Not a valid domain: example.net # work");
    await waitForSyncSetting("excludedDomains", ["bank.com", "example.org"]);

    await box.fill(Array.from({ length: 500 }, function (_, index) { return "long-domain-" + index + ".example.com"; }).join("\n"));
    await optionsPage.locator("#apply_bulk_button").click();
    await expect(status).toContainText("Could not save");
    await waitForSyncSetting("excludedDomains", ["bank.com", "example.org"]);

    await box.fill("ok.com, my_app.example.com");
    await optionsPage.locator("#apply_bulk_button").click();
    await waitForSyncSetting("excludedDomains", ["ok.com", "my_app.example.com"]);
    await expect(box).toHaveValue("ok.com\nmy_app.example.com");
    // Chrome takes the underscore in a match pattern, so the script really stays off that host.
    await expect.poll(async function () {
      const worker = await getServiceWorker();
      return worker.evaluate(async function () {
        return (await chrome.scripting.getRegisteredContentScripts())[0].excludeMatches;
      });
    }).toContain("*://my_app.example.com/*");
  } finally {
    await optionsPage.close();
    await updateSyncSettings({ excludedDomains: [], cleanLinkTracking: true });
  }
});

test("unlocking a site lets the page be selected, right-clicked and copied", async function () {
  const { page } = await openPage("fixtures/locked-copy.html");
  const host = new URL(baseUrl).hostname;
  try {
    expect(await page.locator("#locked").evaluate(function (node) { return getComputedStyle(node).userSelect; })).toBe("none");

    await updateSyncSettings({ unlockCopyDomains: [host] });
    await expect.poll(function () {
      return page.locator("#locked").evaluate(function (node) { return getComputedStyle(node).userSelect; });
    }).toBe("text");
    await page.locator("#locked").click({ button: "right" });
    await page.locator("#locked").dblclick();
    expect(await page.evaluate(function () { return window.blockedEvents; })).toEqual([]);

    // The newest Monaco takes its keys through an EditContext instead of a text area.
    expect(await page.evaluate(function () {
      const input = document.createElement("div");
      input.editContext = new EditContext();
      input.tabIndex = 0;
      document.body.append(input);
      let seen = false;
      input.addEventListener("keydown", function () { seen = true; });
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "c", ctrlKey: true, bubbles: true }));
      input.remove();
      return seen;
    })).toBe(true);

    await updateSyncSettings({ unlockCopyDomains: [] });
    await expect.poll(function () {
      return page.locator("#locked").evaluate(function (node) { return getComputedStyle(node).userSelect; });
    }).toBe("none");
    await page.locator("#locked").click({ button: "right" });
    expect(await page.evaluate(function () { return window.blockedEvents; })).toContain("contextmenu");
  } finally {
    await updateSyncSettings({ unlockCopyDomains: [] });
    await page.close();
  }
});

test("popup hides the site switches on a page it cannot run on", async function () {
  const popup = await openExtensionPage("popup.html");
  await popup.bringToFront();
  await popup.reload();
  await expect(popup.locator("#current_site_status")).toHaveText("Unsupported");
  await expect(popup.locator("#unlock_copy_row")).toBeHidden();
  await expect(popup.locator("#toggle_site")).toBeHidden();
  await popup.close();
});

test("clearing the history needs a second click", async function () {
  const popup = await openExtensionPage("popup.html");
  await popup.evaluate(function () {
    return chrome.storage.local.set({ copyHistory: [{ id: "a", text: "Keep me", createdAt: Date.now(), source: "click", mode: "copy", pinned: true }] });
  });
  const button = popup.locator("#clear_history");
  await button.click();
  await expect(button).toHaveText("Click again to clear all");
  expect((await readHistoryEntries()).length).toBeGreaterThan(0);
  await popup.locator("#popup_meta_key").focus();
  await expect(button).toHaveText("Clear history");
  await button.dblclick();
  await expect(button).toHaveText("Click again to clear all");
  expect((await readHistoryEntries()).length).toBeGreaterThan(0);
  await popup.waitForTimeout(600);
  await button.click();
  await expect.poll(async function () { return (await readHistoryEntries()).length; }).toBe(0);
  await expect(button).toHaveText("Clear history");
  await popup.close();
});

test("a click on a button without any label says so and leaves the clipboard alone", async function () {
  const { page } = await openPage("fixtures/frames-and-dialogs.html");
  await altClick(page.locator("#plain"));
  await expect.poll(async function () { return readClipboard(page); }).toBe("Plain words");
  const toastsBefore = await readStatusToastCount();
  await page.evaluate(function () {
    const box = document.createElement("button");
    box.id = "no-text";
    box.style.cssText = "width: 60px; height: 30px";
    document.body.prepend(box);
  });
  await altClick(page.locator("#no-text"));
  await expect.poll(readStatusToastCount).toBe(toastsBefore + 1);
  expect(await readClipboard(page)).toBe("Plain words");
  await page.close();
});

test("popup unlock switch saves the current site", async function () {
  const { page } = await openPage("fixtures/locked-copy.html");
  const host = new URL(baseUrl).hostname;
  const popup = await openExtensionPage("popup.html");
  try {
    // The popup reads the last focused tab, so bring the fixture to front and reload the popup state.
    await page.bringToFront();
    await popup.reload();
    await expect(popup.locator("#unlock_copy_row")).toBeVisible();
    await expect(popup.locator("#popup_unlock_copy")).not.toBeChecked();
    await popup.locator("#popup_unlock_copy").check();
    await waitForSyncSetting("unlockCopyDomains", [host]);
    await popup.locator("#popup_unlock_copy").uncheck();
    await waitForSyncSetting("unlockCopyDomains", []);
  } finally {
    await updateSyncSettings({ unlockCopyDomains: [] });
    await popup.close();
    await page.close();
  }
});

test("exports a backup and imports it back after history and settings are cleared", async function () {
  const resetPage = await openExtensionPage("popup.html");
  await resetPage.evaluate(function () {
    return chrome.runtime.sendMessage({ type: "COPY_TEXT_LOCAL_HISTORY_CLEAR", payload: {} });
  });
  await resetPage.close();
  const { page } = await openPage("fixtures/basic-copy.html");
  const paragraph = page.locator("p").first();
  await altClick(paragraph);
  await expect.poll(async function () {
    return (await readHistoryEntries()).length;
  }).toBe(1);
  await page.close();
  await updateSyncSettings({ metaKey: "Ctrl" });
  await waitForSyncSetting("metaKey", "Ctrl");

  const optionsPage = await openExtensionPage("options.html#history");
  try {
    await expect(optionsPage.locator("#panel_history")).toHaveClass(/active/);
    const downloadPromise = optionsPage.waitForEvent("download");
    await optionsPage.locator("#backup_export_button").click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^copy-text-backup-\d{4}-\d{2}-\d{2}\.json$/);
    const backupPath = await download.path();
    const backup = JSON.parse(fs.readFileSync(backupPath, "utf8"));
    expect(backup.settings.metaKey).toBe("Ctrl");
    expect(backup.history).toHaveLength(1);

    await optionsPage.evaluate(async function () {
      await chrome.runtime.sendMessage({ type: "COPY_TEXT_LOCAL_HISTORY_CLEAR", payload: {} });
      await chrome.storage.sync.set({ metaKey: "Alt" });
    });
    await expect.poll(async function () {
      return (await readHistoryEntries()).length;
    }).toBe(0);

    // The current profile already has its own entry; a backup with history turned off must not wipe it.
    await optionsPage.evaluate(function () {
      return chrome.runtime.sendMessage({
        type: "COPY_TEXT_LOCAL_HISTORY_ADD",
        payload: { limit: 20, entry: { text: "already here", source: "click", mode: "copy" } },
      });
    });
    backup.settings.copyHistoryLimit = 0;
    const editedPath = backupPath + ".limit0.json";
    fs.writeFileSync(editedPath, JSON.stringify(backup));

    optionsPage.once("dialog", function (dialog) {
      dialog.accept();
    });
    await optionsPage.locator("#backup_import_input").setInputFiles(editedPath);
    await expect(optionsPage.locator("#save_status")).toContainText("(+1)");
    await expect.poll(async function () {
      return (await readHistoryEntries()).length;
    }).toBe(2);
    await waitForSyncSetting("copyHistoryLimit", 20);
    await waitForSyncSetting("metaKey", "Ctrl");
    await expect(optionsPage.locator("#meta_key")).toHaveValue("Ctrl");
  } finally {
    await optionsPage.close();
    await updateSyncSettings({ metaKey: "Alt" });
  }
});

test("copies a focused icon-only action through the shortcut path", async function () {
  const { page } = await openPage("fixtures/semantic-actions.html");
  await page.locator("#result-menu").focus();

  const popupPage = await openExtensionPage("popup.html");
  await popupPage.evaluate(async function () {
    const tabs = await chrome.tabs.query({ lastFocusedWindow: true });
    const targetTab = tabs.find(function (tab) {
      return typeof tab.url === "string" && tab.url.includes("/fixtures/semantic-actions.html");
    });
    if (!targetTab || !targetTab.id) {
      throw new Error("Fixture tab not found for semantic shortcut test.");
    }
    await chrome.tabs.sendMessage(targetTab.id, {
      type: "COPY_TEXT_WITHOUT_SELECTING_SHORTCUT",
    });
  });
  await popupPage.close();

  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("About this result");

  await page.locator("#shadow-action-host").evaluate(function (host) {
    host.shadowRoot.getElementById("shadow-action-button").focus();
  });
  const shadowPopupPage = await openExtensionPage("popup.html");
  await shadowPopupPage.evaluate(async function () {
    const tabs = await chrome.tabs.query({ lastFocusedWindow: true });
    const targetTab = tabs.find(function (tab) {
      return typeof tab.url === "string" && tab.url.includes("/fixtures/semantic-actions.html");
    });
    if (!targetTab || !targetTab.id) {
      throw new Error("Fixture tab not found for shadow shortcut test.");
    }
    await chrome.tabs.sendMessage(targetTab.id, {
      type: "COPY_TEXT_WITHOUT_SELECTING_SHORTCUT",
    });
  });
  await shadowPopupPage.close();
  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("Shadow slot action");

  await page.locator("#shadow-text-action-host").evaluate(function (host) {
    host.shadowRoot.getElementById("shadow-text-action-button").focus();
  });
  const textActionPopupPage = await openExtensionPage("popup.html");
  await textActionPopupPage.evaluate(async function () {
    const tabs = await chrome.tabs.query({ lastFocusedWindow: true });
    const targetTab = tabs.find(function (tab) {
      return typeof tab.url === "string" && tab.url.includes("/fixtures/semantic-actions.html");
    });
    await chrome.tabs.sendMessage(targetTab.id, { type: "COPY_TEXT_WITHOUT_SELECTING_SHORTCUT" });
  });
  await textActionPopupPage.close();
  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("Slotted Action");

  await page.locator("#shadow-input-host").evaluate(function (host) {
    const input = host.shadowRoot.getElementById("shadow-selection-input");
    input.focus();
    input.setSelectionRange(1, 4);
  });
  const inputPopupPage = await openExtensionPage("popup.html");
  await inputPopupPage.evaluate(async function () {
    const tabs = await chrome.tabs.query({ lastFocusedWindow: true });
    const targetTab = tabs.find(function (tab) {
      return typeof tab.url === "string" && tab.url.includes("/fixtures/semantic-actions.html");
    });
    await chrome.tabs.sendMessage(targetTab.id, { type: "COPY_TEXT_WITHOUT_SELECTING_SHORTCUT" });
  });
  await inputPopupPage.close();
  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("bcd");

  await page.locator("#result-menu").hover();
  await page.locator("#shadow-range-host").evaluate(function (host) {
    const textNode = host.shadowRoot.getElementById("shadow-range-text").firstChild;
    const range = document.createRange();
    range.setStart(textNode, 1);
    range.setEnd(textNode, 4);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  const rangePopupPage = await openExtensionPage("popup.html");
  await rangePopupPage.evaluate(async function () {
    const tabs = await chrome.tabs.query({ lastFocusedWindow: true });
    const targetTab = tabs.find(function (tab) {
      return typeof tab.url === "string" && tab.url.includes("/fixtures/semantic-actions.html");
    });
    await chrome.tabs.sendMessage(targetTab.id, { type: "COPY_TEXT_WITHOUT_SELECTING_SHORTCUT" });
  });
  await rangePopupPage.close();
  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("bcd");
  await page.close();
});

test("one copied list item leaves out the line numbers and buttons of its code", async function () {
  const { page } = await openPage("fixtures/scope-preview.html");
  await page.locator("#code-item").scrollIntoViewIfNeeded();
  await page.keyboard.down("Alt");
  await page.locator("#code-item").hover({ position: { x: 10, y: 8 } });
  await page.mouse.wheel(0, 100);
  await page.locator("#code-item").click({ position: { x: 10, y: 8 } });
  await expect.poll(async function () { return (await readClipboard(page)).replace(/\r\n/g, "\n"); }).toMatch(/^Run this\n+npm ci$/);
  await page.keyboard.up("Alt");
  await page.close();
});

test("scrolling down narrows a table to one cell and a list to one item", async function () {
  const { page } = await openPage("fixtures/scope-preview.html");
  await page.locator("#part-list").scrollIntoViewIfNeeded();
  const scrollBefore = await page.evaluate(function () { return window.scrollY; });
  const clickAndRead = async function (selector) {
    await page.locator(selector).click();
    await page.waitForTimeout(200);
    // Windows stores line breaks as CRLF.
    return (await readClipboard(page)).replace(/\r\n/g, "\n");
  };

  await page.keyboard.down("Alt");
  await page.locator("#part-tea").hover();
  await page.mouse.wheel(0, 100);
  // The narrow scope follows the pointer to the next cell.
  await page.locator("#part-price").hover();
  expect(await clickAndRead("#part-price")).toBe("4.50");
  // A copy ends the narrow scope.
  expect(await clickAndRead("#part-tea")).toBe("Item\tPrice\nGreen tea\t4.50\nCoffee beans\t3.20");

  await page.mouse.wheel(0, 100);
  await page.mouse.wheel(0, -100);
  expect(await clickAndRead("#part-tea")).toBe("Item\tPrice\nGreen tea\t4.50\nCoffee beans\t3.20");

  // Sideways scrolling is left to the page, and a link inside the next cell does not end the narrow scope.
  await page.mouse.wheel(100, 0);
  expect(await clickAndRead("#part-tea")).toContain("Coffee beans");
  await page.mouse.wheel(0, 100);
  await page.locator("#part-link").hover();
  expect(await clickAndRead("#part-link")).toBe("Coffee beans");

  await page.locator("#part-second").hover();
  await page.mouse.wheel(0, 100);
  expect(await clickAndRead("#part-second")).toBe("Second step");
  await page.keyboard.up("Alt");
  expect(await page.evaluate(function () { return window.scrollY; })).toBe(scrollBefore);
  await page.close();
});

test("keeps expanded scope through tiny pointer movement and supports contraction", async function () {
  const { page } = await openPage("fixtures/scope-preview.html");
  const point = await getTextRangePoint(page, "#inline-scope-text strong", "bold target words");

  await page.keyboard.down("Alt");
  await page.mouse.move(point.x, point.y);
  await page.mouse.wheel(0, -100);
  await page.mouse.move(point.x + 1, point.y);
  await page.mouse.click(point.x + 1, point.y);
  await page.keyboard.up("Alt");
  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("First bold target words ending here.");

  await page.keyboard.down("Alt");
  await page.mouse.move(point.x, point.y);
  await page.mouse.wheel(0, -100);
  await page.mouse.wheel(0, 100);
  await page.mouse.click(point.x, point.y);
  await page.keyboard.up("Alt");
  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("bold target words");

  await page.close();
});

test("selects the following sentence at its first-character boundary", async function () {
  const { page } = await openPage("fixtures/scope-preview.html");
  const point = await getTextStartPoint(page, "#sentence-edge-target", "Second target sentence");

  await page.keyboard.down("Alt");
  await page.mouse.move(point.x, point.y);
  await page.mouse.wheel(0, -100);
  await page.mouse.click(point.x, point.y);
  await page.keyboard.up("Alt");

  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("Second target sentence.");
  await page.close();
});

test("keeps abbreviations, decimals, and URLs inside their sentences", async function () {
  const { page } = await openPage("fixtures/scope-preview.html");
  const point = await getTextRangePoint(page, "#abbreviation-target", "Smith wrote this sentence");

  await page.keyboard.down("Alt");
  await page.mouse.move(point.x, point.y);
  await page.mouse.wheel(0, -100);
  await page.mouse.click(point.x, point.y);
  await page.keyboard.up("Alt");

  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("Dr. Smith wrote this sentence.");
  await page.close();
});

test("sentence scope excludes hidden descendants from plain and rich clipboard", async function () {
  const { page } = await openPage("fixtures/scope-preview.html");
  const point = await getTextRangePoint(page, "#hidden-sentence-text strong", "sentence target");

  await page.keyboard.down("Alt");
  await page.mouse.move(point.x, point.y);
  await page.mouse.wheel(0, -100);
  await page.mouse.click(point.x, point.y);
  await page.keyboard.up("Alt");

  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("Visible sentence target.");
  expect(await readClipboardHtml(page)).toBe("Visible sentence target.");
  await page.close();
});

test("sentence scope follows the composed tree and excludes unassigned light DOM", async function () {
  const { page } = await openPage("fixtures/scope-preview.html");
  const point = await getTextRangePoint(page, "#shadow-scope-target", "Visible target");

  await page.keyboard.down("Alt");
  await page.mouse.move(point.x, point.y);
  await page.mouse.wheel(0, -100);
  await page.mouse.click(point.x, point.y);
  await page.keyboard.up("Alt");

  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("Visible target sentence.");
  expect(await readClipboardHtml(page)).toBe("Visible target sentence.");
  await page.close();
});

test("resets sentence scope when moving to another sentence in the same paragraph", async function () {
  const { page } = await openPage("fixtures/scope-preview.html");
  const firstPoint = await getTextRangePoint(page, "#same-sentence-first", "First scoped sentence");
  const secondPoint = await getTextRangePoint(page, "#same-sentence-second", "Second scoped sentence");

  await page.keyboard.down("Alt");
  await page.mouse.move(firstPoint.x, firstPoint.y);
  await page.mouse.wheel(0, -100);
  await page.mouse.move(secondPoint.x, secondPoint.y);
  await page.mouse.click(secondPoint.x, secondPoint.y);
  await page.keyboard.up("Alt");

  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("Second scoped sentence.");
  await page.close();
});

test("cross-root scope never drops text from the exact target", async function () {
  const { page } = await openPage("fixtures/scope-preview.html");
  const point = await getTextRangePoint(page, "#shadow-partial-scope-target", "Target");

  await page.keyboard.down("Alt");
  await page.mouse.move(point.x, point.y);
  await page.mouse.wheel(0, -100);
  await page.mouse.click(point.x, point.y);
  await page.keyboard.up("Alt");

  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("First sentence. Target continues.");
  await page.close();
});

test("expands sentence scope for text created directly inside an open shadow root", async function () {
  const { page } = await openPage("fixtures/scope-preview.html");
  const target = page.locator("#shadow-direct-scope-host").locator("#shadow-direct-scope-target");
  const point = await getLocatorTextRangePoint(target, "Second direct target");

  await page.keyboard.down("Alt");
  await page.mouse.move(point.x, point.y);
  await page.mouse.wheel(0, -100);
  await page.mouse.click(point.x, point.y);
  await page.keyboard.up("Alt");

  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("Second direct target sentence.");
  await page.close();
});

test("never shrinks a whole-text exact target when expanding scope", async function () {
  const { page } = await openPage("fixtures/scope-preview.html");
  const point = await getTextRangePoint(page, "#scope-text", "Second target sentence");

  await page.keyboard.down("Alt");
  await page.mouse.move(point.x, point.y);
  await page.mouse.wheel(0, -100);
  await page.mouse.click(point.x, point.y);
  await page.keyboard.up("Alt");

  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("First sentence. Second target sentence. Third sentence.");
  await page.close();
});

test("resets expanded scope when the pointer moves to a different base target", async function () {
  const { page } = await openPage("fixtures/scope-preview.html");
  const firstPoint = await getTextRangePoint(page, "#scope-text", "Second target sentence");
  const secondPoint = await getTextRangePoint(page, "#other-scope-text", "Different target second sentence");

  await page.keyboard.down("Alt");
  await page.mouse.move(firstPoint.x, firstPoint.y);
  await page.mouse.wheel(0, -100);
  await page.mouse.move(secondPoint.x, secondPoint.y);
  await page.mouse.click(secondPoint.x, secondPoint.y);
  await page.keyboard.up("Alt");

  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("Different target first sentence. Different target second sentence.");
  await page.close();
});

test("expands scope across inline markup without shrinking paragraph or container", async function () {
  const { page } = await openPage("fixtures/scope-preview.html");
  const inlinePoint = await getTextRangePoint(page, "#inline-scope-text strong", "bold target words");
  const trailingPoint = await getTextRangePoint(page, "#inline-scope-text", "ending here");

  await page.keyboard.down("Alt");
  await page.mouse.move(inlinePoint.x, inlinePoint.y);
  await page.mouse.wheel(0, -100);
  await page.mouse.move(trailingPoint.x, trailingPoint.y);
  await page.mouse.click(trailingPoint.x, trailingPoint.y);
  await page.keyboard.up("Alt");
  await expect.poll(async function () {
    return (await readClipboard(page)).replace(/\r\n/g, "\n");
  }).toBe("First bold target words ending here.");

  await page.keyboard.down("Alt");
  await page.mouse.move(inlinePoint.x, inlinePoint.y);
  await page.mouse.wheel(0, -100);
  await page.mouse.wheel(0, -100);
  await page.mouse.click(inlinePoint.x, inlinePoint.y);
  await page.keyboard.up("Alt");
  await expect.poll(async function () {
    return (await readClipboard(page)).replace(/\r\n/g, "\n");
  }).toBe("First bold target words ending here. Next sentence.");

  await page.keyboard.down("Alt");
  await page.mouse.move(inlinePoint.x, inlinePoint.y);
  await page.mouse.wheel(0, -100);
  await page.mouse.wheel(0, -100);
  await page.mouse.wheel(0, -100);
  await page.mouse.click(inlinePoint.x, inlinePoint.y);
  await page.keyboard.up("Alt");
  await expect.poll(async function () {
    return (await readClipboard(page)).replace(/\r\n/g, "\n");
  }).toBe("First bold target words ending here. Next sentence.\n\nContainer sibling.");

  await page.keyboard.down("Alt");
  await page.mouse.move(inlinePoint.x, inlinePoint.y);
  await page.mouse.wheel(0, -100);
  await page.keyboard.up("Alt");
  await page.keyboard.down("Alt");
  await page.mouse.click(inlinePoint.x, inlinePoint.y);
  await page.keyboard.up("Alt");
  await expect.poll(async function () {
    return (await readClipboard(page)).replace(/\r\n/g, "\n");
  }).toBe("bold target words");

  await page.close();
});

test("copies tables as TSV without hidden cells", async function () {
  const { page } = await openPage("fixtures/table-copy.html");
  await altClick(page.locator("td", { hasText: "Analytics Hub" }));

  await expect.poll(async function () {
    return readLatestHistoryText();
  }).toBe([
    "Product\tOwner\tStatus",
    "Editor Suite\tAna\tBeta",
    "Analytics Hub\tMarco\tLive",
    "Docs Cloud\tTrang SEA Region\tPlanning",
  ].join("\n"));

  await page.close();
});

test("copies tables with aligned columns and code blocks without their extras", async function () {
  const { page } = await openPage("fixtures/tables-and-code.html");
  const cases = [
    ["#blank-corner th", "\tQ1\tQ2\nRevenue\t10\t12, up"],
    ["#merged th", "Name\t\tAge\nGroup\tAna\t31\n\tMarco\t42\nTotal: 2"],
    ["#inline-code-table code", "Run npm ci\tfirst"],
    ["#numbered-code .source", "if a:\n    b()"],
    ["#code-table .source", "if a:\n    b()"],
    ["#code-divs div", "a = 1\n\n  b = 2"],
    ["#code-grid .line", "a = 1\n  b = 2"],
    ["#code-blank .line", "a(name)\n\nb"],
    ["#code-prose code", "npm ci"],
    ["#code-lines-locked code", "one\ntwo"],
    ["#invisible-corner th", "\tQ1\nRev\t10"],
    ["#code-many code", "first()\n  second()"],
    ["#code-numbers .source", "a = 1\nb = 2"],
    ["#code-prompt .source", "npm ci"],
    ["#code-locked", "npm run locked"],
  ];
  for (const [selector, expected] of cases) {
    await clearClipboard(page);
    await altClick(page.locator(selector).first());
    await expect.poll(async function () {
      return (await readClipboard(page)).replace(/\r\n/g, "\n");
    }, { message: selector }).toBe(expected);
  }
  expect(await readClipboardHtml(page)).toBe("<pre><code>npm run locked</code></pre>");
  // Leave room in the history for tests that count its entries.
  await clearHistory();
  await page.close();
});

// Holds the copy key over the text, turns the wheel up that many steps, and clicks.
async function altClickText(page, text, steps, options) {
  const point = await getLocatorTextRangePoint(page.locator("body"), text);
  await page.mouse.move(1, 1);
  await page.keyboard.down("Alt");
  await page.mouse.move(point.x, point.y);
  for (let step = 0; step < (steps || 0); step += 1) {
    await page.mouse.wheel(0, -100);
  }
  await page.mouse.click(point.x, point.y, options);
  await page.keyboard.up("Alt");
}

async function expectCopies(page, cases) {
  for (const [html, text, steps, expected] of cases) {
    await page.evaluate(function (value) { document.body.innerHTML = value; }, html);
    await clearClipboard(page);
    await altClickText(page, text, steps);
    await expect.poll(async function () { return (await readClipboard(page)).replace(/\r\n/g, "\n"); }, { message: html + " " + steps }).toBe(expected);
  }
  // Leave room in the history for tests that count its entries.
  await clearHistory();
}

test("a table that only lays out the page is read as the text in it, and a table of data as a table", async function () {
  const comment = '<div>BrandonM on April 5</div><br><div><div class="text">I have a few qualms:<p>First point.<p>Second point.</div></div>';
  const inner = "<table><tr><td></td><td>^</td><td>" + comment + "</td></tr></table>";
  const page = await openHtml("");
  try {
    await expectCopies(page, [
      ["<table><tr><td><table><tr><td>" + inner + "</td></tr><tr><td>" + inner + "</td></tr></table></td></tr></table>", "First", 0, "First point."],
      [inner, "First", 1, "First point."],
      [inner, "First", 3, "I have a few qualms:\n\nFirst point.\n\nSecond point."],
      ['<table role="presentation"><tr><td>Hello there. Bye now.</td><td>Side</td></tr></table>', "Hello", 0, "Hello there. Bye now."],
      ['<table role="presentation"><tr><td>Hello there. Bye now.</td><td>Side</td></tr></table>', "Hello", 3, "Hello there. Bye now. Side"],
      ["<table><tr><td>October<br><br>Collect lists.<br><br>The end.</td></tr></table>", "Collect", 0, "Collect lists."],
      ["<table><tr><td>" + inner + '</td></tr><tr><td><table id="data"><tr><th>Name</th></tr><tr><td>Ana</td></tr></table></td></tr></table>', "Ana", 0, "Name\nAna"],
      // Data without a header: rows of plain cells, one row, one column, and a grid of lines with a table in it.
      ["<table><tr><td>Ana</td><td>31</td></tr><tr><td><p>Bo</p><p>B.</p></td><td>42</td></tr></table>", "Ana", 0, "Ana\t31\nBo B.\t42"],
      ["<table><tr><td><p>Ana</p></td><td><p>31</p></td></tr></table>", "Ana", 0, "Ana\t31"],
      ["<table><tr><td>Ana</td></tr><tr><td>Bo</td></tr></table>", "Ana", 0, "Ana\nBo"],
      ["<table border><tr><td>Ana</td><td><table><tr><td>in</td></tr></table></td></tr><tr><td>Bo</td><td>x</td></tr></table>", "Ana", 0, "Ana\tin\nBo\tx"],
      // An infobox, and a grid that hides the native roles.
      ["<table><tr><th colspan=2>Hanoi</th></tr><tr><td colspan=2><table><tr><td>Map</td></tr></table></td></tr><tr><th>Area</th><td>3,359 km</td></tr></table>", "3,359", 0, "Hanoi\nMap\nArea\t3,359 km"],
      ['<div role="grid"><table role="none"><tr role="row"><td role="gridcell">Ana</td><td role="gridcell">31</td></tr></table></div>', "Ana", 0, "Ana\t31"],
    ]);

    await page.evaluate(function (value) { document.body.innerHTML = value; }, inner);
    await altClickText(page, "First", 0, { clickCount: 2 });
    await expect.poll(function () { return readClipboard(page); }).toMatch(/#:~:text=First%20point\.$/);
    await clearHistory();
  } finally {
    await page.close();
  }
});

test("a line of a diff laid out as a table is copied alone, and its table keeps the indentation", async function () {
  const line = function (number, code) {
    return "<tr><td><code>" + number + '</code></td><td><code style="white-space: pre"><span>+</span><div>' + code + "</div></code></td></tr>";
  };
  const diff = "<table><thead><tr><th>Line</th><th>Change</th></tr></thead>" + line(10, "      fail-<b>fast</b>: false") + line(11, "\tmatrix:  1") + "</table>";
  const page = await openHtml("");
  try {
    await expectCopies(page, [
      [diff, "fast", 0, "      fail-fast: false"],
      ['<table><tr><td>1</td><td style="white-space: pre">if a:</td></tr><tr><td>2</td><td style="white-space: pre">    b(1,  2)</td></tr></table>', "if a", 0, "1\tif a:\n2\t    b(1,  2)"],
      ['<table style="white-space: pre-wrap"><tr><td>\n    42\n  </td><td> 43 </td></tr><tr><td>a</td><td>b</td></tr></table>', "42", 0, "42\t43\na\tb"],
      // GitHub gives every piece of code in a README preformatted white space.
      ['<table style="white-space: pre-wrap"><tr><th>Flag</th><th>Use</th></tr><tr><td><code>--flag</code></td><td>does x</td></tr></table>', "--flag", 0, "Flag\tUse\n--flag\tdoes x"],
    ]);
    await page.evaluate(function (value) { document.body.innerHTML = value; }, diff);
    await altClickText(page, "fast");
    await expect.poll(function () { return readClipboardHtml(page); }).toBe("<pre><code>      fail-fast: false</code></pre>");

    // The wheel narrows the table to a cell, which follows the mouse to the code.
    const number = await getLocatorTextRangePoint(page.locator("body"), "10");
    const code = await getLocatorTextRangePoint(page.locator("body"), "matrix");
    await page.keyboard.down("Alt");
    await page.mouse.move(number.x, number.y);
    await page.mouse.wheel(0, 100);
    await page.mouse.move(code.x, code.y);
    await page.mouse.click(code.x, code.y);
    await page.keyboard.up("Alt");
    await expect.poll(async function () { return (await readClipboard(page)).replace(/\r\n/g, "\n"); }).toBe("+\n\tmatrix:  1");
    await clearHistory();
  } finally {
    await page.close();
  }
});

test("text is parted where the page shows a gap", async function () {
  const page = await openHtml("");
  try {
    await expectCopies(page, [
      ['<p>memory [<a href="#b" style="display: inline-block">13</a>, <a href="#c" style="display: inline-block">2</a>], and more.</p>', "memory", 2, "memory [13, 2], and more."],
      ['<p>Sizes: <span style="display: inline-block; width: 60px">Small</span><span style="display: inline-block">Large</span><span style="display: inline-block">r</span></p>', "Sizes", 2, "Sizes: Small Larger"],
      ['<p><span style="margin-right: 12px">Hanoi</span>Many schools, <span style="background: gold; padding: 0 2px">high</span>light</p>', "Many", 2, "Hanoi Many schools, highlight"],
    ]);
  } finally {
    await page.close();
  }
});

test("the placed pieces of a line in a PDF viewer stay on that line", async function () {
  const placed = function (left, top, size, text) {
    return '<span style="position: absolute; white-space: pre; line-height: 1; left: ' + left + "ch; top: " + top + "px; font: " + size + 'px monospace">' + text + "</span>";
  };
  const page = await openHtml("");
  try {
    await expectCopies(page, [
      ['<div style="position: relative; height: 90px">' + placed(0, 20, 16, "Gal") + placed(4.8, 16, 10, "*+") + placed(4.25, 20, 16, ", Eich") + '<br style="position: absolute">' + placed(0, 40, 16, "Mozilla") + "</div>",
        "Mozilla", 3, "Gal*+, Eich\nMozilla"],
    ]);
  } finally {
    await page.close();
  }
});

test("a list is copied with the markers the page shows", async function () {
  const page = await openHtml("");
  try {
    await expectCopies(page, [
      ['<ol style="list-style: none"><li>Guides</li><li>Reference<ol style="list-style: decimal"><li>API</li></ol></li></ol>', "Guides", 0, "Guides\nReference\n  1. API"],
      ['<ul><li style="list-style-type: none">Home</li><li>About</li></ul>', "Home", 0, "Home\n- About"],
    ]);
  } finally {
    await page.close();
  }
});

test("the hover outline reads a big table once, not on every pointer move", async function () {
  const { page } = await openPage("fixtures/tables-and-code.html");
  const cell = page.locator("#big td").first();
  await cell.scrollIntoViewIfNeeded();
  const box = await cell.boundingBox();
  await page.evaluate(function () {
    window.longTasks = [];
    new PerformanceObserver(function (list) {
      list.getEntries().forEach(function (entry) { window.longTasks.push(entry.duration); });
    }).observe({ entryTypes: ["longtask"] });
  });
  await page.keyboard.down("Alt");
  for (let step = 0; step < 12; step += 1) {
    await page.mouse.move(box.x + 5 + step, box.y + 5);
    await page.evaluate(function () { return new Promise(requestAnimationFrame); });
  }
  await page.keyboard.up("Alt");
  // One read of the table may be long; before the length was remembered every move was.
  expect((await page.evaluate(function () { return window.longTasks; })).length).toBeLessThan(6);
  await page.close();
});

test("prefers the selected text over the whole element", async function () {
  const { page } = await openPage("fixtures/selection-copy.html");
  await page.evaluate(function () {
    const paragraph = document.querySelectorAll(".card p")[0];
    const textNode = paragraph.firstChild;
    const range = document.createRange();
    const text = textNode.textContent;
    const start = text.indexOf("few words");
    range.setStart(textNode, start);
    range.setEnd(textNode, start + "few words".length);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  const popupPage = await openExtensionPage("popup.html");
  await popupPage.evaluate(async function () {
    const tabs = await chrome.tabs.query({ lastFocusedWindow: true });
    const targetTab = tabs.find(function (tab) {
      return typeof tab.url === "string" && tab.url.includes("/fixtures/selection-copy.html");
    });
    if (!targetTab || !targetTab.id) {
      throw new Error("Fixture tab not found for selection test.");
    }
    await chrome.tabs.sendMessage(targetTab.id, {
      type: "COPY_TEXT_WITHOUT_SELECTING_SHORTCUT",
    });
  });
  await popupPage.close();
  await expect.poll(async function () {
    return readClipboard(page);
  }).toBe("few words");
  await page.close();
});

test("copies hovered paragraph through the shortcut message path", async function () {
  const { page } = await openPage("fixtures/keyboard-shortcut.html");
  await page.locator("section.card >> text=Hover this paragraph").hover();
  const popupPage = await openExtensionPage("popup.html");
  await popupPage.evaluate(async function () {
    const tabs = await chrome.tabs.query({ lastFocusedWindow: true });
    const targetTab = tabs.find(function (tab) {
      return typeof tab.url === "string" && tab.url.includes("/fixtures/keyboard-shortcut.html");
    });
    if (!targetTab || !targetTab.id) {
      throw new Error("Fixture tab not found for shortcut test.");
    }
    await chrome.tabs.sendMessage(targetTab.id, {
      type: "COPY_TEXT_WITHOUT_SELECTING_SHORTCUT",
    });
  });
  await popupPage.close();
  await expect.poll(async function () {
    return readClipboard(page);
  }).toContain("Hover this paragraph");
  await page.close();
});

const FRAME_TEXT = "Embedded frame paragraph that only exists inside the iframe fixture.";
const OUTER_TEXT = "Outer page paragraph that is not inside the frame.";

test("shortcut in a top-only page copies the hovered paragraph once", async function () {
  const { page } = await openPage("fixtures/basic-copy.html");
  await clearHistory();
  await page.locator("#plain-text").hover();
  await pressShortcut("/fixtures/basic-copy.html");
  await expect.poll(readHistoryTexts).toHaveLength(1);
  await page.waitForTimeout(500);
  const texts = await readHistoryTexts();
  expect(texts).toHaveLength(1);
  expect(texts[0]).toContain("Copying this paragraph should capture");
  expect(await readClipboard(page)).toContain("Copying this paragraph should capture");
  await page.close();
});

test("shortcut with focus inside an iframe copies the iframe text once, not the iframe element", async function () {
  const { page } = await openPage("fixtures/iframe-copy.html");
  await clearHistory();
  await page.frameLocator("#inner-frame").locator("#frame-text").click();
  await pressShortcut("/fixtures/iframe-copy.html");
  await page.waitForTimeout(500);
  expect(await readHistoryTexts()).toEqual([FRAME_TEXT]);
  expect(await readClipboard(page)).toBe(FRAME_TEXT);
  await page.close();
});

test("shortcut with the pointer over an iframe and focus in the top frame copies the iframe text once", async function () {
  const { page } = await openPage("fixtures/iframe-copy.html");
  await clearHistory();
  await page.frameLocator("#inner-frame").locator("#frame-text").hover();
  await pressShortcut("/fixtures/iframe-copy.html");
  await page.waitForTimeout(500);
  expect(await readHistoryTexts()).toEqual([FRAME_TEXT]);
  expect(await readClipboard(page)).toBe(FRAME_TEXT);
  await page.close();
});

test("shortcut ignores a stale selection left in an iframe while the user works in the top frame", async function () {
  const { page } = await openPage("fixtures/iframe-copy.html");
  await clearHistory();
  await page.frameLocator("#inner-frame").locator("#frame-text").evaluate(function (element) {
    window.getSelection().selectAllChildren(element);
  });
  await page.locator("h1").click();
  await page.locator("#outer-text").hover();
  await pressShortcut("/fixtures/iframe-copy.html");
  await page.waitForTimeout(500);
  expect(await readHistoryTexts()).toEqual([OUTER_TEXT]);
  expect(await readClipboard(page)).toBe(OUTER_TEXT);
  await page.close();
});

test("shortcut copies the top paragraph after focus was in an iframe and the pointer moved out of it", async function () {
  const { page } = await openPage("fixtures/iframe-copy.html");
  await clearHistory();
  await page.frameLocator("#inner-frame").locator("#frame-text").click();
  await page.locator("#outer-text").hover();
  await pressShortcut("/fixtures/iframe-copy.html");
  await page.waitForTimeout(500);
  expect(await readHistoryTexts()).toEqual([OUTER_TEXT]);
  expect(await readClipboard(page)).toBe(OUTER_TEXT);
  await page.close();
});

test("shortcut with focus inside a cross-origin iframe copies the iframe text once", async function () {
  const crossOrigin = baseUrl.replace(HOST, "localhost");
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: crossOrigin });
  const { page } = await openPage("fixtures/iframe-copy.html");
  await page.evaluate(function (src) {
    document.getElementById("inner-frame").src = src;
  }, `${crossOrigin}/fixtures/iframe-inner.html`);
  // Wait until the cross-origin document has loaded so its content script can receive the shortcut.
  await expect.poll(function () {
    return page.frames().some(function (frame) { return frame.url().startsWith(crossOrigin); });
  }).toBe(true);
  await page.frames().find(function (frame) { return frame.url().startsWith(crossOrigin); }).waitForLoadState("load");
  await clearHistory();
  const toastsBefore = await readStatusToastCount();
  await page.frameLocator("#inner-frame").locator("#frame-text").click();
  await pressShortcut("/fixtures/iframe-copy.html");
  await expect.poll(readHistoryTexts).toEqual([FRAME_TEXT]);
  // Give a duplicate copy from another frame time to show up before asserting "once".
  await page.waitForTimeout(500);
  expect(await readHistoryTexts()).toEqual([FRAME_TEXT]);
  expect(await readClipboard(page)).toBe(FRAME_TEXT);
  expect(await readStatusToastCount()).toBe(toastsBefore);
  await page.close();
});

test("shortcut ignores a stale selection in the top frame while focus is inside an iframe", async function () {
  const { page } = await openPage("fixtures/iframe-copy.html");
  await clearHistory();
  await page.locator("#outer-text").evaluate(function (element) {
    window.getSelection().selectAllChildren(element);
  });
  await page.frameLocator("#inner-frame").locator("#frame-text").click();
  await pressShortcut("/fixtures/iframe-copy.html");
  await page.waitForTimeout(500);
  expect(await readHistoryTexts()).toEqual([FRAME_TEXT]);
  expect(await readClipboard(page)).toBe(FRAME_TEXT);
  await page.close();
});

test("shortcut shows the no-target toast once when no frame has a target", async function () {
  const { page } = await openPage("fixtures/iframe-copy.html");
  await clearHistory();
  const toastsBefore = await readStatusToastCount();
  await pressShortcut("/fixtures/iframe-copy.html");
  await expect.poll(readStatusToastCount).toBe(toastsBefore + 1);
  await page.waitForTimeout(500);
  expect(await readStatusToastCount()).toBe(toastsBefore + 1);
  expect(await readHistoryTexts()).toEqual([]);
  await page.close();
});

test("the shortcut copies once when focus or selection and the mouse are in different frames", async function () {
  const { page } = await openPage("fixtures/iframe-copy.html");
  const outer = page.locator("#outer-text");
  const inner = page.frameLocator("#inner-frame").locator("#frame-text");
  const innerButton = page.frameLocator("#inner-frame").locator("#frame-button");
  async function expectOneCopy(text) {
    await pressShortcut("/fixtures/iframe-copy.html");
    await expect.poll(readHistoryTexts).toEqual([text]);
    // Give a duplicate copy from another frame time to show up.
    await page.waitForTimeout(500);
    expect(await readHistoryTexts()).toEqual([text]);
    expect(await readClipboard(page)).toBe(text);
    await clearHistory();
  }
  try {
    await clearHistory();
    await inner.evaluate(function (element) {
      const button = document.createElement("button");
      button.id = "frame-button";
      button.textContent = "Frame button";
      element.after(button);
    });

    // A button clicked inside the frame does not beat the text under the mouse outside it.
    await innerButton.click();
    await outer.hover();
    await expectOneCopy(OUTER_TEXT);

    // Holding the modifier does not bring back the place where the mouse left the frame.
    await inner.click();
    await outer.hover();
    await page.keyboard.down("Alt");
    await expectOneCopy(OUTER_TEXT);
    await page.keyboard.up("Alt");

    // Keyboard focus and a selection inside the frame win over the mouse outside it.
    await inner.click();
    await page.keyboard.press("Tab");
    await outer.hover();
    await expectOneCopy("Frame button");
    await inner.dblclick({ position: { x: 5, y: 5 } });
    await outer.hover();
    await expectOneCopy("Embedded");

    // The same the other way round: a selection outside the frame, the mouse inside it.
    await outer.dblclick({ position: { x: 5, y: 5 } });
    await inner.hover();
    await expectOneCopy("Outer");
  } finally {
    await page.close();
  }
});

test("a field inside an editor is skipped like the editor", async function () {
  const page = await openHtml('<div contenteditable="true">Draft <input id="field" value="Inside"></div><p id="after">After</p>');
  try {
    await clearHistory();
    await altClick(page.locator("#field"));
    await altClick(page.locator("#after"));
    await expect.poll(readHistoryTexts).toEqual(["After"]);
  } finally {
    await page.close();
  }
});

test("a text area next to copied text adds nothing to it", async function () {
  const page = await openHtml('<table><tr><td id="label">Private key</td><td><textarea name="private_key">SECRET-VALUE</textarea></td></tr></table>');
  try {
    await clearHistory();
    await altClick(page.locator("#label"));
    await expect.poll(readHistoryTexts).toEqual(["Private key"]);
    expect(await readClipboard(page)).toBe("Private key");

    await page.locator("#label").dblclick({ modifiers: ["Alt"] });
    await expect.poll(function () { return readClipboard(page); }).toContain("#:~:text=");
    expect(await readClipboard(page)).not.toContain("SECRET");

    // A label can refer to an element that holds a text area or a comment.
    await page.evaluate(function () {
      document.body.innerHTML = '<div id="row">Rename<!-- HIDDEN --><textarea>SECRET</textarea></div><button aria-labelledby="row"></button>';
    });
    await clearHistory();
    await altClick(page.locator("button"));
    await expect.poll(readHistoryTexts).toEqual(["Rename"]);
  } finally {
    await page.close();
  }
});

test("holding the copy key over a big table does not freeze the page", async function () {
  const page = await openHtml('<p id="start">Start</p><table></table>');
  try {
    await page.evaluate(function () {
      document.querySelector("table").innerHTML = "<tr><td>Cell text</td><td>Cell text</td><td>Cell text</td></tr>".repeat(30000);
      new PerformanceObserver(function (list) {
        list.getEntries().forEach(function (entry) { window.longest = Math.max(window.longest, entry.duration); });
      }).observe({ type: "longtask" });
    });
    await page.locator("#start").hover();
    await page.waitForTimeout(500);
    await page.evaluate(function () { window.longest = 0; });
    await page.keyboard.down("Alt");
    await page.locator("td").first().hover();
    await page.waitForTimeout(500);
    expect(await page.evaluate(function () { return window.longest; })).toBeLessThan(1000);
  } finally {
    await page.keyboard.up("Alt");
    await page.close();
  }
});

test("the outline reads the whole of a page laid out as a table once, not on every pointer move", async function () {
  const page = await openHtml('<table width="100%"><tr><td id="page"></td></tr></table>');
  try {
    await page.evaluate(function () {
      document.querySelector("#page").innerHTML = '<table><tr><td>^</td><td><p>First words.</p><p>Second words.</p></td></tr></table>'.repeat(4000);
      window.longTasks = [];
      new PerformanceObserver(function (list) {
        list.getEntries().forEach(function (entry) { window.longTasks.push(entry.duration); });
      }).observe({ entryTypes: ["longtask"] });
    });
    const box = await page.locator("#page").boundingBox();
    await page.keyboard.down("Alt");
    for (let step = 0; step < 12; step += 1) {
      await page.mouse.move(box.x + box.width - 20 - step, box.y + 60);
      await page.evaluate(function () { return new Promise(requestAnimationFrame); });
    }
    expect((await page.evaluate(function () { return window.longTasks; })).length).toBeLessThan(6);
  } finally {
    await page.keyboard.up("Alt");
    await page.close();
  }
});

test("copies with a combined Alt+Ctrl modifier but not with Alt alone", async function () {
  await updateSyncSettings({ metaKey: "AltCtrl" });
  await waitForSyncSetting("metaKey", "AltCtrl");
  try {
    const { page } = await openPage("fixtures/basic-copy.html");
    await page.evaluate(function () {
      return navigator.clipboard.writeText("sentinel");
    });
    await page.locator("#plain-text").click({ modifiers: ["Alt"] });
    await page.waitForTimeout(500);
    expect(await readClipboard(page)).toBe("sentinel");
    await page.locator("#plain-text").click({ modifiers: ["Alt", "Control"] });
    await expect.poll(async function () {
      return readClipboard(page);
    }).toContain("Copying this paragraph should capture");
    await page.close();
  } finally {
    await updateSyncSettings({ metaKey: "Alt" });
    await waitForSyncSetting("metaKey", "Alt");
  }
});

test("popup shows three recent copies, links to the full history and keeps transforms open", async function () {
  const seedPage = await openExtensionPage("popup.html");
  await seedPage.evaluate(async function () {
    const now = Date.now();
    const copyHistory = [];
    for (let index = 0; index < 7; index += 1) {
      copyHistory.push({
        id: "seed-" + index,
        text: index === 0 ? '{"seed":true}' : "Seeded entry " + index,
        source: "click",
        mode: "copy",
        createdAt: now - index * 1000,
      });
    }
    await chrome.storage.sync.set({ copyHistoryLimit: 20 });
    await chrome.storage.local.set({ copyHistory });
  });
  await seedPage.close();

  const popupPage = await openExtensionPage("popup.html");
  try {
    await expect(popupPage.locator("#history_list .history-item")).toHaveCount(3);
    await expect(popupPage.getByRole("main").getByRole("list", { name: "Recent copies" }).getByRole("listitem")).toHaveCount(3);
    await expect(popupPage.locator("#view_all_history")).toBeVisible();
    await expect(popupPage.locator("#view_all_history")).toContainText("(7)");

    const firstItem = popupPage.locator("#history_list .history-item").first();
    const transform = firstItem.locator('button[aria-controls^="smart-actions-"]');
    await expect(firstItem.locator(".history-smart-actions")).toBeHidden();
    await transform.click();
    await expect(transform).toHaveAttribute("aria-expanded", "true");
    await expect(firstItem.locator(".history-smart-actions")).toBeVisible();

    await popupPage.evaluate(async function () {
      const items = await chrome.storage.local.get({ copyHistory: [] });
      await chrome.storage.local.set({ copyHistory: items.copyHistory.concat([]) });
      await chrome.storage.sync.set({ previewEnabled: true, copyTextE2ERerender: Date.now() });
    });
    await expect(popupPage.locator("#history_list .history-item").first().locator(".history-smart-actions")).toBeVisible();

    const optionsPagePromise = context.waitForEvent("page");
    await popupPage.locator("#view_all_history").click();
    const optionsPage = await optionsPagePromise;
    await expect(optionsPage).toHaveURL(/options\.html#history$/);
    await expect(optionsPage.locator("#panel_history")).toHaveClass(/active/);
    await optionsPage.close();
  } finally {
    await popupPage.close();
    const cleanupPage = await openExtensionPage("popup.html");
    await cleanupPage.evaluate(function () {
      return chrome.storage.local.set({ copyHistory: [] });
    });
    await cleanupPage.close();
  }
});

async function seedHistory(texts) {
  const page = await openExtensionPage("popup.html");
  await page.evaluate(function (items) {
    return chrome.storage.local.set({
      copyHistory: items.map(function (text, index) { return { id: "seed-" + index, text, source: "click", createdAt: Date.now() - index * 1000 }; }),
    });
  }, texts);
  await page.close();
}

test("the popup has one scroller, shows history on open and ends a long address with an ellipsis", async function () {
  await seedHistory(["https://example.com/" + "a".repeat(200), "Second", "Third", "Fourth"]);
  const popupPage = await openExtensionPage("popup.html");
  try {
    await popupPage.setViewportSize({ width: 370, height: 600 });
    const items = popupPage.locator(".history-item");
    await expect(items).toHaveCount(3);
    await expect(items.first()).toBeInViewport({ ratio: 1 });
    expect(await popupPage.evaluate(function () {
      return Array.from(document.body.querySelectorAll("*")).filter(function (element) {
        return /auto|scroll/.test(getComputedStyle(element).overflowY) && element.scrollHeight > element.clientHeight;
      }).length;
    })).toBe(0);
    await popupPage.setViewportSize({ width: 420, height: 600 });
    for (const path of ["popup.html", "options.html#history"]) {
      await popupPage.goto(`chrome-extension://${extensionId}/${path}`);
      const snippet = popupPage.locator(".history-snippet").first();
      await expect(snippet).toHaveText(/\.\.\.$/);
      expect(await snippet.evaluate(function (element) {
        return element.scrollWidth <= element.clientWidth && element.scrollHeight <= element.clientHeight;
      })).toBe(true);
    }
  } finally {
    await popupPage.close();
    await clearHistory();
  }
});

test("the keyboard focus stays in the history list after copying again and deleting", async function () {
  for (const path of ["popup.html", "options.html#history"]) {
    await seedHistory(["Entry one", "Entry two", "Entry three"]);
    const page = await openExtensionPage(path);
    const button = function (name) { return page.getByRole("button", { name, exact: true }); };
    const items = page.locator(".history-item");
    try {
      await page.evaluate(function () { navigator.clipboard.writeText = async function () {}; });
      await expect(items).toHaveCount(3);

      await button("Copy again: Entry two").focus();
      await page.keyboard.press("Enter");
      await expect(items.first()).toContainText("Entry two");
      await expect(button("Copy again: Entry two")).toBeFocused();

      // The order is now two, one, three. A held key must not go on deleting.
      await button("Delete: Entry one").focus();
      await page.keyboard.down("Enter");
      await expect(items).toHaveCount(2);
      await expect(button("Delete: Entry three")).toBeFocused();
      await page.keyboard.down("Enter");
      await page.waitForTimeout(300);
      await page.keyboard.up("Enter");
      await expect(items).toHaveCount(2);

      await page.keyboard.press("Enter");
      await expect(items).toHaveCount(1);
      await expect(button("Delete: Entry two")).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(items).toHaveCount(0);
      await expect(page.locator(".history-list")).toBeFocused();
    } finally {
      await page.close();
      await clearHistory();
    }
  }
});

test("Space after deleting an entry with the mouse does not delete the next one", async function () {
  for (const path of ["popup.html", "options.html#history"]) {
    await seedHistory(["Entry one", "Entry two", "Entry three"]);
    const page = await openExtensionPage(path);
    try {
      const items = page.locator(".history-item");
      await expect(items).toHaveCount(3);
      await page.getByRole("button", { name: "Delete: Entry two", exact: true }).click();
      await expect(items).toHaveCount(2);
      await page.keyboard.press("Space");
      await page.waitForTimeout(300);
      await expect(items).toHaveCount(2);
    } finally {
      await page.close();
      await clearHistory();
    }
  }
});

test("the keyboard focus stays on its history entry when another copy arrives", async function () {
  const addCopy = async function (text) {
    const serviceWorker = await getServiceWorker();
    await serviceWorker.evaluate(async function (newText) {
      const { copyHistory } = await chrome.storage.local.get("copyHistory");
      await chrome.storage.local.set({ copyHistory: [{ id: "new-" + newText, text: newText, source: "click", createdAt: Date.now() }].concat(copyHistory) });
    }, text);
  };
  await seedHistory(["Entry one", "Entry two", "Entry three"]);
  let page = await openExtensionPage("options.html#history");
  const button = function (name) { return page.getByRole("button", { name, exact: true }); };
  const items = page.locator(".history-item");
  try {
    await page.evaluate(function () { navigator.clipboard.writeText = async function () {}; });
    await page.locator("#history_bulk_toggle_button").click();
    const checkbox = page.getByRole("checkbox", { name: "Entry two" });
    await checkbox.focus();
    await addCopy("Entry four");
    await expect(items).toHaveCount(4);
    await expect(checkbox).toBeFocused();

    await button("Transform: Entry two").focus();
    await page.keyboard.press("Enter");
    await button("UPPER: Entry two").focus();
    // The result is a new entry at the top.
    await page.keyboard.press("Enter");
    await expect(items).toHaveCount(5);
    await expect(button("UPPER: Entry two")).toBeFocused();
    await page.close();

    // The popup shows three entries, so a new copy pushes out the last one.
    await seedHistory(["Entry one", "Entry two", "Entry three"]);
    page = await openExtensionPage("popup.html");
    await button("Delete: Entry three").focus();
    await addCopy("Entry four");
    await expect(button("Delete: Entry three")).toHaveCount(0);
    await expect(button("Copy again: Entry two")).toBeFocused();
  } finally {
    await page.close();
    await clearHistory();
  }
});

test("every button of a history entry names its entry, briefly", async function () {
  await seedHistory(["First entry " + "with many words ".repeat(20), "Second entry"]);
  for (const path of ["popup.html", "options.html#history"]) {
    const page = await openExtensionPage(path);
    try {
      await expect(page.locator(".history-item")).toHaveCount(2);
      const names = await page.locator(".history-item button").evaluateAll(function (buttons) {
        return buttons.map(function (button) { return button.getAttribute("aria-label"); });
      });
      expect(new Set(names).size).toBe(names.length);
      expect(names).toContain("Delete: Second entry");
      expect(names).toContain("Copy again: First entry with many words with many...");
    } finally {
      await page.close();
    }
  }
  await clearHistory();
});

test("saves popup and link format settings with excluded domains roundtrip", async function () {
  await updateSyncSettings({ linkCopyFormat: "url" });
  const popupPage = await openExtensionPage("popup.html");
  await expect(popupPage.locator("#open_companion")).toHaveCount(0);
  await popupPage.selectOption("#popup_meta_key", "Ctrl");
  await popupPage.locator("#popup_more_label").click();
  await popupPage.locator("#popup_copy_history_limit").fill("7");
  await popupPage.locator("#popup_preview_enabled").uncheck();
  await expect(popupPage.locator("#popup_status")).toHaveText("Saved");
  await expect(popupPage.locator("#popup_status")).toHaveClass(/visible/);
  await popupPage.close();
  await waitForSyncSetting("metaKey", "Ctrl");
  await waitForSyncSetting("copyHistoryLimit", 7);
  await waitForSyncSetting("previewEnabled", false);
  await waitForSyncSetting("linkCopyFormat", "url");

  let optionsPage = await openExtensionPage("options.html");
  await expect(optionsPage.locator("#meta_key")).toHaveValue("Ctrl");
  await expect(optionsPage.locator("#copy_history_limit")).toHaveValue("7");
  await expect(optionsPage.locator("#preview_enabled")).not.toBeChecked();
  await expect(optionsPage.locator("#link_copy_format")).toHaveValue("url");

  await optionsPage.selectOption("#link_copy_format", "text");
  await expect(optionsPage.locator("#save_status")).toHaveText("Saved");
  await optionsPage.close();

  optionsPage = await openExtensionPage("options.html");
  await expect(optionsPage.locator("#link_copy_format")).toHaveValue("text");
  await optionsPage.selectOption("#link_copy_format", "markdown");
  await expect(optionsPage.locator("#save_status")).toHaveText("Saved");

  await optionsPage.locator("#tab_sites").click();
  await optionsPage.locator("#domain_input").fill(HOST);
  await optionsPage.locator("#add_domain_button").click();
  await expect(optionsPage.locator("#excluded_domains_list")).toContainText(HOST);
  await optionsPage.close();
  // The next tests copy on this host.
  await updateSyncSettings({ excludedDomains: [] });
});

test("typing a history size in the popup never trims history to an intermediate value", async function () {
  const seedPage = await openExtensionPage("popup.html");
  await seedPage.evaluate(async function () {
    const copyHistory = [];
    for (let index = 0; index < 25; index += 1) {
      copyHistory.push({ id: "seed-" + index, text: "Seeded entry " + index, source: "click", mode: "copy", createdAt: Date.now() - index * 1000 });
    }
    await chrome.storage.sync.set({ copyHistoryLimit: 30 });
    await chrome.storage.local.set({ copyHistory });
  });
  await seedPage.close();

  const popupPage = await openExtensionPage("popup.html");
  try {
    await popupPage.locator("#popup_more_label").click();
    const field = popupPage.locator("#popup_copy_history_limit");
    // Emptying the field and typing "1" first must not be saved: a limit of 0 or 1 would delete entries.
    await field.fill("");
    await field.pressSequentially("28", { delay: 100 });
    await field.blur();
    await waitForSyncSetting("copyHistoryLimit", 28);
    const entries = await readHistoryEntries();
    expect(entries.length).toBe(25);

    // A blank field keeps the stored limit instead of resetting it to the default, which would trim to 20.
    await field.fill("");
    await field.blur();
    await expect(field).toHaveValue("28");
    await waitForSyncSetting("copyHistoryLimit", 28);
    expect((await readHistoryEntries()).length).toBe(25);
  } finally {
    await popupPage.close();
    await updateSyncSettings({ copyHistoryLimit: 20 });
    const cleanupPage = await openExtensionPage("popup.html");
    await cleanupPage.evaluate(function () {
      return chrome.storage.local.set({ copyHistory: [] });
    });
    await cleanupPage.close();
  }
});

test("the options page explains the gestures with the current keys and links to the latest version", async function () {
  await updateSyncSettings({ metaKey: "CtrlShift", uiLanguage: "en", previewEnabled: true, keyboardShortcutEnabled: true });
  const page = await openExtensionPage("options.html");
  const popupPage = await openExtensionPage("popup.html");
  try {
    const items = page.locator("#how_to_list li");
    await expect(items).toHaveCount(5);
    await expect(items.nth(0)).toContainText("Ctrl + Shift + click");
    await expect(items.nth(3)).toHaveText(/^Alt\+Shift\+Y copies /);
    await expect(items.nth(4)).toHaveText(/^Alt\+Shift\+G turns /);

    // Another extension or the user can take the keys away.
    await page.evaluate(function () {
      chrome.commands.getAll = async function () { return [{ name: "copy-focused-target", shortcut: "" }, { name: "toggle-collect-mode", shortcut: "" }]; };
    });
    for (const [uiLanguage, unset] of [["vi", /^Chưa đặt phím tắt .*chrome:\/\/extensions\/shortcuts\.$/], ["en", /^No shortcut is set .*chrome:\/\/extensions\/shortcuts\.$/]]) {
      await page.evaluate(function (language) { return chrome.storage.sync.set({ uiLanguage: language }); }, uiLanguage);
      await expect(items.nth(3)).toHaveText(unset);
      await expect(items.nth(4)).toHaveText(unset);
    }

    await page.evaluate(function () {
      chrome.commands.getAll = async function () { return [{ name: "toggle-collect-mode", shortcut: "Alt+Shift+G" }]; };
      return chrome.storage.sync.set({ keyboardShortcutEnabled: false });
    });
    await expect(items).toHaveCount(4);
    await expect(items.nth(3)).toContainText("Alt+Shift+G");
    const { version } = JSON.parse(fs.readFileSync(path.join(EXTENSION_ROOT, "manifest.json"), "utf8"));
    for (const target of [page, popupPage]) {
      await expect(target.locator("#version_link")).toContainText(version);
      await expect(target.locator("#version_link")).toHaveAttribute("href", /\/releases\/latest$/);
    }
  } finally {
    await popupPage.close();
    await page.close();
    await updateSyncSettings({ metaKey: "Alt", uiLanguage: "auto", keyboardShortcutEnabled: true });
  }
});

test("the shortcut prefers the element under the mouse over a button that was clicked before", async function () {
  const page = await openHtml('<button id="clicked">Clicked before</button><details><summary>Reached with Tab</summary></details><input id="field" value="Typed"><p id="hovered">Under the mouse</p>');
  try {
    await page.locator("#clicked").click();
    await page.locator("#hovered").hover();
    await pressShortcut("/fixtures/basic-copy.html");
    await expect.poll(function () { return readClipboard(page); }).toBe("Under the mouse");

    // Focus moved with the keyboard still wins.
    await page.keyboard.press("Tab");
    await pressShortcut("/fixtures/basic-copy.html");
    await expect.poll(function () { return readClipboard(page); }).toBe("Reached with Tab");

    // So does a checkbox, which is no text field.
    await page.evaluate(function () {
      document.querySelector("details").insertAdjacentHTML("afterend", '<input type="checkbox" aria-label="Accept terms">');
    });
    await page.locator("#hovered").hover();
    await page.keyboard.press("Tab");
    await pressShortcut("/fixtures/basic-copy.html");
    await expect.poll(function () { return readClipboard(page); }).toBe("Accept terms");

    // Focus on a container does not copy all of it.
    await page.evaluate(function () {
      const main = document.body.appendChild(document.createElement("main"));
      main.tabIndex = -1;
      main.textContent = "Whole page";
      main.focus();
    });
    await pressShortcut("/fixtures/basic-copy.html");
    await expect.poll(function () { return readClipboard(page); }).toBe("Under the mouse");

    await clearClipboard(page);
    await page.locator("#field").click();
    await page.locator("#hovered").hover();
    await pressShortcut("/fixtures/basic-copy.html");
    await expect.poll(function () { return readClipboard(page); }).toBe("Under the mouse");
  } finally {
    await page.close();
  }
});

test("copying selected history items keeps the order on the page, one line each", async function () {
  const page = await openExtensionPage("options.html#history");
  try {
    await page.evaluate(function () {
      return chrome.storage.local.set({
        copyHistory: ["third", "second", "first"].map(function (text, index) {
          return { id: text, text: text, createdAt: 3000 - index * 1000, hostname: text === "second" ? "b.example" : "a.example" };
        }),
      });
    });
    await expect(page.locator(".history-item")).toHaveCount(3);
    await page.selectOption("#history_sort", "oldest");
    await page.selectOption("#history_group", "domain");
    await page.locator("#history_bulk_toggle_button").click();
    for (let index = 0; index < 3; index += 1) {
      await page.locator('.history-item input[type="checkbox"]').nth(index).check();
    }
    await page.evaluate(function () {
      navigator.clipboard.writeText = async function (text) { window.copiedText = text; };
    });
    await page.locator("#history_bulk_copy_button").click();
    await expect.poll(function () { return page.evaluate(function () { return window.copiedText; }); }).toBe("first\nthird\nsecond");
  } finally {
    await page.close();
    await clearHistory();
  }
});

test("a smaller history size deletes entries only after confirming", async function () {
  for (const [path, fieldId, buttonId] of [
    ["popup.html", "#popup_copy_history_limit", "#popup_history_limit_confirm"],
    ["options.html#history", "#copy_history_limit", "#history_limit_confirm"],
  ]) {
    const page = await openExtensionPage(path);
    try {
      await page.evaluate(async function () {
        await chrome.storage.sync.set({ copyHistoryLimit: 30 });
        await chrome.storage.local.set({
          copyHistory: Array.from({ length: 25 }, function (_, index) {
            return { id: "seed-" + index, text: "Seeded entry " + index, createdAt: Date.now() - index * 1000, pinned: index === 24 };
          }),
        });
      });
      await page.reload();
      if (path === "popup.html") {
        await page.locator("#popup_more_label").click();
      }
      const field = page.locator(fieldId);
      const button = page.locator(buttonId);
      await expect(field).toHaveValue("30");

      await field.fill("5");
      await field.blur();
      await expect(button).toContainText("19");
      await expect(field).toHaveValue("5");
      await waitForSyncSetting("copyHistoryLimit", 30);
      expect((await readHistoryEntries()).length).toBe(25);

      // Another number typed right before the click is not what the button asked about.
      await field.fill("2");
      await button.evaluate(function (element) { element.click(); });
      await waitForSyncSetting("copyHistoryLimit", 30);

      await field.fill("26");
      await field.blur();
      await expect(button).toBeHidden();
      await waitForSyncSetting("copyHistoryLimit", 26);

      await field.fill("10");
      await field.blur();
      await expect(button).toContainText("14");
      // Entries that arrived after the question are not part of the answer.
      await page.evaluate(async function () {
        const { copyHistory } = await chrome.storage.local.get("copyHistory");
        await chrome.storage.local.set({ copyHistory: copyHistory.concat({ id: "late", text: "Late entry", createdAt: 1 }) });
      });
      await button.click();
      await expect(button).toContainText("15");
      await waitForSyncSetting("copyHistoryLimit", 26);
      await button.click();
      await expect(button).toBeHidden();
      await expect(field).toBeFocused();
      await waitForSyncSetting("copyHistoryLimit", 10);
      await expect.poll(async function () { return (await readHistoryEntries()).length; }).toBe(11);
    } finally {
      await page.close();
    }
  }
  await updateSyncSettings({ copyHistoryLimit: 20 });
  await clearHistory();
});

test("importing into a full history keeps both and raises the history size", async function () {
  const page = await openExtensionPage("options.html#history");
  try {
    await page.evaluate(async function () {
      await chrome.storage.sync.set({ copyHistoryLimit: 20 });
      await chrome.storage.local.set({
        copyHistory: Array.from({ length: 20 }, function (_, index) { return { id: "own-" + index, text: "own " + index, createdAt: index + 1 }; }),
      });
    });
    const backup = {
      format: "copy-text-without-selecting-backup",
      version: 1,
      history: Array.from({ length: 20 }, function (_, index) { return { id: "new-" + index, text: "new " + index, createdAt: 1000 + index }; }),
    };
    for (const added of ["(+20)", "(+0)"]) {
      page.once("dialog", function (dialog) { dialog.accept(); });
      await page.locator("#backup_import_input").setInputFiles({ name: "backup.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(backup)) });
      await expect(page.locator("#save_status")).toContainText(added);
      expect((await readHistoryEntries()).length).toBe(40);
      await waitForSyncSetting("copyHistoryLimit", 40);
    }
  } finally {
    await page.close();
    await updateSyncSettings({ copyHistoryLimit: 20 });
    await clearHistory();
  }
});

test("blocks copy on excluded domain", async function () {
  const currentSettingsPage = await openExtensionPage("popup.html");
  const previousDomains = await currentSettingsPage.evaluate(async function () {
    const settings = await chrome.storage.sync.get({ excludedDomains: [] });
    return settings.excludedDomains;
  });
  await currentSettingsPage.close();
  await updateSyncSettings({ excludedDomains: [HOST] });
  const { page } = await openPage("fixtures/basic-copy.html");
  try {
    await page.evaluate(async function () {
      await navigator.clipboard.writeText("unchanged");
    });
    await altClick(page.locator("#plain-text"));
    await expect.poll(async function () {
      return readClipboard(page);
    }).toBe("unchanged");
  } finally {
    await page.close();
    await updateSyncSettings({ excludedDomains: previousDomains });
  }
});

test("extension reload plus page refresh does not break copy or spam invalidation errors", async function () {
  await withFreshExtensionContext(async function () {
    const { page, consoleMessages } = await openPage("fixtures/basic-copy.html");
    await page.reload();
    await altClick(page.locator("#plain-text"));
    await expect.poll(async function () {
      return readClipboard(page);
    }).toContain("Copying this paragraph should capture");

    expect(consoleMessages.filter(function (message) {
      return /Extension context invalidated/i.test(message);
    })).toEqual([]);

    await page.close();
  });
});

test("options lists and the duration slider have names and items for screen readers", async function () {
  const optionsPage = await openExtensionPage("options.html");
  try {
    await optionsPage.evaluate(async function () {
      const createdAt = Date.now();
      await chrome.storage.sync.set({ excludedDomains: ["example.com"], unlockCopyDomains: [] });
      await chrome.storage.local.set({
        copyHistory: ["one.example", "two.example"].map(function (host, index) {
          return { id: host, text: `Text ${index}`, url: `https://${host}/`, source: "click", mode: "copy", createdAt };
        }),
      });
    });
    await optionsPage.reload();

    await optionsPage.getByRole("tab", { name: "Sites" }).click();
    await expect(optionsPage.getByRole("listitem").filter({ hasText: "example.com" })).toHaveCount(1);
    await expect(optionsPage.getByRole("list", { name: "Unlocked sites" }).getByRole("listitem")).toHaveCount(1);

    await optionsPage.getByRole("tab", { name: "Feedback" }).click();
    await expect(optionsPage.getByRole("slider", { name: "Feedback duration" })).toBeVisible();

    await optionsPage.getByRole("tab", { name: "History" }).click();
    const history = optionsPage.getByRole("list", { name: "Copy history" });
    await expect(history.getByRole("listitem")).toHaveCount(2);
    await optionsPage.locator("#history_group").selectOption("domain");
    await expect(history.getByRole("list", { name: "one.example" }).getByRole("listitem")).toHaveCount(1);
  } finally {
    await optionsPage.close();
  }
});

const SCREEN_READER_CSS = ".sr { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; }";

// Clicks #t in each piece of HTML and compares what is copied.
async function expectHtmlCopies(cases, css) {
  const page = await openHtml("", SCREEN_READER_CSS + " body { font: 16px sans-serif; } " + (css || ""));
  try {
    for (const [html, expected] of cases) {
      await page.evaluate(function (value) { document.body.innerHTML = value; }, html);
      await clearClipboard(page);
      await altClickAt(page, "#t");
      await expect.poll(async function () { return (await readClipboard(page)).replace(/\r\n/g, "\n"); }, { message: html }).toBe(expected);
    }
  } finally {
    await page.close();
  }
}

test("text that is only hidden from screen readers is copied, but no sign or second copy of a text", async function () {
  await expectHtmlCopies([
    ["<div><p>Pivot Mode</p><p><span id='t' aria-hidden='true'>avg(Rating)</span></p></div>", "avg(Rating)"],
    ["<div aria-hidden='true'><p>Behind a dialog</p><p id='t'>Second line</p></div>", "Second line"],
    ["<ul><li><span id='t'>Sum</span> <span aria-hidden='true'>of Sales</span></li></ul>", "- Sum of Sales"],
    ["<h2><span id='t'>Setup</span> <a aria-hidden='true' href='#setup'>#</a></h2><p>Text</p>", "Setup"],
    ["<ul><li><span id='t'>Name</span><span aria-hidden='true'>*</span></li><li>Home <span aria-hidden='true'>/</span> Docs</li></ul>", "- Name\n- Home Docs"],
    // A title split into words keeps its signs.
    ["<ul><li><b id='t'>New:</b> <span aria-hidden='true'>Terms</span> <span aria-hidden='true'>&amp;</span> <span aria-hidden='true'>Rules</span></li></ul>", "- New: Terms & Rules"],
    // Roll-over labels and endless rows.
    ["<ul><li><span id='t'>Contact</span><span aria-hidden='true'>Contact</span><span aria-hidden='true'>Contact</span></li></ul>", "- Contact"],
    ["<ul><li><span aria-hidden='true'>Contact</span><span id='t'>Contact</span></li></ul>", "- Contact"],
    ["<div><span>Contact</span> <span id='t' aria-hidden='true'>Contact</span></div>", "Contact"],
    // The drawing of a price or of an animated title, next to its text.
    ["<div><span class='sr'>$19.99</span><span aria-hidden='true'>$<b id='t'>19</b><sup>99</sup></span></div>", "$19.99"],
    ["<ul><li id='t'>Now <span class='sr'>Hello world</span><span aria-hidden='true'><i>Hel</i><u style='display: inline-block'>lo</u> world</span></li></ul>", "- Now Hello world"],
    ["<ul><li id='t'><span class='sr'>September 5</span><span aria-hidden='true'>Sep 5</span></li></ul>", "- Sep 5"],
    // MathJax 2 keeps the MathML after the drawing.
    ["<ul><li id='t'>Let <span><nobr aria-hidden='true'>x1</nobr><span class='sr'><math><msub><mi>x</mi><mn>1</mn></msub></math></span></span></li></ul>", "- Let x_1"],
    // Out of sight although it has a size.
    ["<ul><li><b id='t'>Question</b><div style='height: 0; overflow: hidden'><p aria-hidden='true'>Closed answer</p></div></li></ul>", "- Question"],
    ["<ul><li><b id='t'>Slides</b><div style='width: 100px; overflow: hidden'><div style='display: flex; width: 200px'><p style='width: 100px; margin: 0'>One</p><p aria-hidden='true' style='width: 100px; margin: 0'>Two</p></div></div></li></ul>", "- Slides One"],
    ["<ul style='overflow: hidden'><li><b id='t'>Total</b> <span aria-hidden='true' style='display: contents'>of all</span></li></ul>", "- Total of all"],
    ["<ul><li><b id='t'>Menu</b> <span aria-hidden='true' style='opacity: 0'>Faded</span></li></ul>", "- Menu"],
    ["<pre id='t'><span aria-hidden='true'>1</span>let a;\n<span aria-hidden='true'>2</span>let b;</pre>", "let a;\nlet b;"],
    ["<button id='t' aria-label='Close'><span aria-hidden='true'>\u00d7</span></button>", "Close"],
  ]);
});

test("the content of a closed or skipped part of the page is not copied", async function () {
  await expectHtmlCopies([
    ["<ul><li><b id='t'>Valid file</b><details><summary>More</summary>Loose <p>Closed text</p><ul><li>Closed item</li></ul></details></li></ul>", "- Valid file More"],
    ["<ul><li><b id='t'>Valid file</b><details open><summary>More</summary><p>Open text</p></details></li></ul>", "- Valid file More Open text"],
    ["<ul><li><b id='t'>Shown</b><div style='content-visibility: hidden'>Skipped <p>text</p></div></li></ul>", "- Shown"],
    ["<ul><li><b id='t'>Shown</b><div hidden='until-found'>Found text</div></li></ul>", "- Shown"],
    ["<ul><li><b id='t'>Shown</b><div style='content-visibility: auto'>Later</div></li></ul>", "- Shown Later"],
    // A style sheet can show the content without opening it.
    ["<ul><li><b id='t'>Valid file</b><details class='wide'><summary>More</summary>Loose <p>text</p></details></li></ul>", "- Valid file More Loose text"],
  ], ".wide::details-content { content-visibility: visible; }");
  const page = await openHtml("<ul><li><b>Shown</b><details><summary>More</summary>Loose <p>Closed text</p></details></li></ul>");
  try {
    await altClick(page.locator("b"));
    await expect.poll(function () { return readClipboard(page); }).toBe("- Shown More");
    expect(await readClipboardHtml(page)).not.toMatch(/Loose|Closed/);
  } finally {
    await page.close();
  }
});

test("text for screen readers is left out unless a cell, a link or a button has no other", async function () {
  const hidden = function (style) { return "<ul><li><b id='t'>Calories</b><span style='position: absolute; " + style + "'>sorted ascending</span></li></ul>"; };
  await expectHtmlCopies([
    [hidden("width: 1px; height: 1px; overflow: hidden"), "- Calories"],
    [hidden("clip: rect(1px, 1px, 1px, 1px)"), "- Calories"],
    [hidden("clip: rect(0, 200px, auto, 0)"), "- Calories sorted ascending"],
    [hidden("clip-path: inset(50%)"), "- Calories"],
    [hidden("left: -9999px"), "- Calories"],
    [hidden("top: -999em"), "- Calories"],
    // A small or empty box shows what sticks out of it.
    [hidden("width: 1px; height: 1px; white-space: nowrap"), "- Calories sorted ascending"],
    [hidden("width: 0; height: 0"), "- Calories sorted ascending"],
    ["<ul><li><b id='t'>Total</b><div style='height: 0'><span style='float: left'>of all</span></div></li></ul>", "- Total of all"],
    ["<ul><li><b id='t'>Total</b> <div style='display: contents'>of all</div></li></ul>", "- Total of all"],
    ["<table><thead class='sr'><tr><th>Line</th><th>Text</th></tr></thead><tr><th>Name<span class='sr'>sorted</span></th><th><span class='sr'>Actions</span></th></tr><tr><td id='t'>Tea</td><td><svg width='9' height='9'></svg><span class='sr'>In stock</span></td></tr></table>",
      "Name\tActions\nTea\tIn stock"],
    ["<a id='t' href='https://example.com/a'><span class='sr'>Jump up to:</span> a</a>", "[a](https://example.com/a)"],
    ["<a id='t' href='https://example.com/a'><svg width='20' height='20'></svg><span class='sr'>Share</span></a>", "[Share](https://example.com/a)"],
    ["<button id='t'><svg width='20' height='20' aria-hidden='true'></svg><span class='sr'>Search</span></button>", "Search"],
  ]);
  const page = await openHtml("<table><tr><td>Tea<i class='sr'>note</i></td><td><i class='sr'>In stock</i></td></tr></table>", SCREEN_READER_CSS);
  try {
    await altClick(page.locator("td").first());
    await expect.poll(function () { return readClipboard(page); }).toBe("Tea\tIn stock");
    expect(await readClipboardHtml(page)).toBe("<table><tbody><tr><td>Tea</td><td><i>In stock</i></td></tr></tbody></table>");
  } finally {
    await page.close();
  }
});

test("a link or button is named by the text it shows, then by its label or the description of its image", async function () {
  const link = function (attributes, content) { return "<a id='t' href='https://example.com/a' " + attributes + ">" + content + "</a>"; };
  const image = "<img width='20' height='20' src='/icons/icon-48.png' alt='Watches'>";
  await expectHtmlCopies([
    [link("aria-label='.editorconfig, (File)'", ".editorconfig"), "[.editorconfig](https://example.com/a)"],
    [link("", image + "<span>Watches</span>"), "[Watches](https://example.com/a)"],
    [link("", image), "[Watches](https://example.com/a)"],
    [link("aria-label='Shop'", image), "[Shop](https://example.com/a)"],
    [link("", "<svg width='20' height='20'><title>Shop icon</title></svg>Shop"), "[Shop](https://example.com/a)"],
    [link("", "Hi <img width='20' height='20' src='/icons/icon-48.png' alt='\u{1F44B}'>"), "[Hi \u{1F44B}](https://example.com/a)"],
    ["<button id='t' aria-label='Select size 10'>10</button>", "10"],
    ["<b hidden id='name'>Named elsewhere</b><button id='t' aria-labelledby='name'>Save</button>", "Save"],
    ["<button id='t' title='Settings'>\ue8b8</button>", "Settings"],
    ["<button id='t' title='Next page'>\u203a</button>", "Next page"],
    ["<button id='t'>\u203a</button>", "\u203a"],
    // Outside a name the description of an image is part of the text, as before.
    ["<ul><li id='t'>" + image + " and straps</li></ul>", "- Watches and straps"],
  ]);
});

test("the name of an icon in an icon font is not copied", async function () {
  await expectHtmlCopies([
    ["<ul><li><i class='icons'>folder</i> <span id='t'>Title</span></li></ul>", "- Title"],
    ["<ul><li><i id='t' class='icons'>folder</i> <span>Title</span></li></ul>", "- Title"],
    ["<button id='t' aria-label='Search'><i class='icons'>search</i></button>", "Search"],
    ["<button id='t'><i class='icons'>arrow_back</i> Back</button>", "Back"],
    ["<ul><li><i style='font-family: system-ui, &quot;Segoe UI Symbol&quot;' id='t'>folder</i></li></ul>", "- folder"],
    ["<ul><li><i style='font-family: MaterialIcons-Regular'>folder</i> <span id='t'>Title</span></li></ul>", "- Title"],
    ["<pre id='t' style='font-family: &quot;Symbols Nerd Font&quot;'><span>const</span> <span>foo</span> = 1;</pre>", "const foo = 1;"],
  ], ".icons { font: 24px 'Material Symbols Outlined'; }");
  const page = await openHtml("<ul><li><i style='font-family: &quot;Material Icons&quot;'>folder</i><!-- icon --><b>Title</b></li></ul>");
  try {
    await altClick(page.locator("b"));
    await expect.poll(function () { return readClipboard(page); }).toBe("- Title");
    expect(await readClipboardHtml(page)).toBe("<ul><li><i></i><b>Title</b></li></ul>");
  } finally {
    await page.close();
  }
});

test("a click on an empty transparent field copies the text it covers", async function () {
  const select = function (style, value) {
    return "<div style='position: relative; width: 120px; height: 24px'>Lucy<input id='t' role='combobox' value='" + value + "' style='position: absolute; inset: 0; width: 100%; border: 0; " + style + "'></div>";
  };
  await expectHtmlCopies([
    [select("opacity: 0", ""), "Lucy"],
    [select("opacity: 0", "typed"), "typed"],
    [select("", ""), ""],
    // Ant Design hides neither the field nor its caret, only its box.
    [select("background: transparent", ""), "Lucy"],
    [select("background: transparent; border: 1px solid", ""), ""],
    ["<div>Lucy <input id='t' style='border: 0; background: transparent'></div>", ""],
    ["<div style='position: relative; height: 90px'>Around<input id='t' style='position: absolute; top: 60px; left: 0; height: 20px; border: 0; background: transparent'></div>", ""],
    // Two of them on top of each other.
    [select("opacity: 0", "").replace("Lucy", "Lucy<input style='position: absolute; inset: 0; width: 100%; opacity: 0'>"), "Lucy"],
  ]);
});

test("direction marks at the ends of a copied text are left out", async function () {
  await expectHtmlCopies([
    ["<a id='t' href='https://example.com/a'><code>\u200e.github/main.yml\u200e</code></a>", "[.github/main.yml](https://example.com/a)"],
    ["<p id='t'>\u2068Lucy\u2069</p>", "Lucy"],
    ["<p id='t'>\u200eBy \u2068Lucy\u2069</p>", "By \u2068Lucy\u2069"],
    ["<p id='t'>C\u200e and D</p>", "C\u200e and D"],
  ]);
});

test("a box that starts far outside the window is copied when its content reaches into view", async function () {
  const slides = function (width) {
    return "<div style='position: relative; width: 400px; overflow: hidden; height: 60px'><ul style='position: absolute; left: -1200px; margin: 0; padding: 0; display: flex; width: " + width + "'>"
      + ["One", "Two", "Three", "Four"].map(function (name, index) { return "<li style='flex: 0 0 400px; list-style: none'" + (index === 3 ? " id='t'" : "") + ">" + name + "</li>"; }).join("") + "</ul></div>";
  };
  await expectHtmlCopies([
    [slides("2000px"), "One\nTwo\nThree\nFour"],
    // The slides stick out of a track as wide as one of them.
    [slides("400px"), "One\nTwo\nThree\nFour"],
    ["<div style='position: relative; width: 600px; height: 60px; overflow: hidden'><div style='position: absolute; left: -1500px; width: 1900px; text-align: right'><span id='t'>Build phase</span></div></div>", "Build phase"],
    // Below the window it still lies in its own box.
    ["<ul><li><b id='t'>Head</b><div style='padding-top: 3000px'>" + slides("2000px").replace("id='t'", "") + "</div></li></ul>", "- Head\n  One\n  Two\n  Three\n  Four"],
    ["<ul><li><b id='t'>Now</b><div style='position: absolute; left: -2000px; width: 300px'>Parked</div></li></ul>", "- Now"],
  ]);
});

test("aria-hidden text that nobody can see or read is not copied", async function () {
  const item = function (content) { return "<ul><li><b id='t'>Menu</b> " + content + "</li></ul>"; };
  const hidden = function (style) { return item("<div aria-hidden='true' style='" + style + "'><p>Secret</p></div>"); };
  const styles = [
    "position: absolute; transform: scale(0)",
    "position: absolute; transform: scaleY(0)",
    "position: absolute; transform: rotateX(90deg)",
    "position: fixed; top: 0; right: 0; width: 300px; transform: translateX(100%)",
    "position: fixed; top: 0; left: -300px; width: 300px",
    "position: fixed; left: 0; bottom: 0; transform: translateY(100%)",
    "opacity: 0.01",
    "clip-path: circle(0)",
    "clip-path: inset(0 0 100% 0)",
    "color: transparent",
    "filter: blur(5px)",
  ];
  await expectHtmlCopies(styles.map(function (style) { return [hidden(style), "- Menu"]; }).concat([
    [item("<div style='opacity: 0'><div aria-hidden='true'>Secret</div></div>"), "- Menu"],
    [item("<div style='position: fixed; top: 0; right: 0; width: 300px; transform: translateX(100%)'><p aria-hidden='true'>Secret</p></div>"), "- Menu"],
    [item("<div aria-hidden='true' style='display: grid; grid-template-rows: 0fr'><div style='overflow: hidden'><p>Secret</p></div></div>"), "- Menu"],
    // A masked key cannot be read without the attribute either.
    [item("<span style='filter: blur(4px)'>Secret</span>"), "- Menu"],
    [hidden("opacity: 0.5"), "- Menu Secret"],
    [hidden("filter: blur(0px)"), "- Menu Secret"],
    [hidden("clip-path: inset(0 round 100%)"), "- Menu Secret"],
    [hidden("color: transparent; -webkit-text-stroke: 1px black"), "- Menu Secret"],
    [item("<span style='background: linear-gradient(red, blue); -webkit-background-clip: text; color: transparent'><span aria-hidden='true'>Gradient</span></span>"), "- Menu Gradient"],
    [item("<div style='height: 3000px'></div><p aria-hidden='true'>Below the window</p>"), "- Menu Below the window"],
    // A box that scrolls down is only cut off at its sides.
    ["<ul style='height: 40px; overflow: hidden auto'><li id='t'>One <i aria-hidden='true'>1</i></li><li>Two <i aria-hidden='true'>2</i></li><li>Three <i aria-hidden='true'>3</i></li><li>Four <i aria-hidden='true'>4</i></li></ul>",
      "- One 1\n- Two 2\n- Three 3\n- Four 4"],
    // Scrolled above the start of the page, but only in its own box.
    ["<ul style='height: 20px; overflow: hidden auto; scroll-snap-type: y mandatory'><li>One <i aria-hidden='true'>1</i></li><li>Two</li><li>Three</li><li>Four</li><li id='t' style='scroll-snap-align: start'>Five</li></ul>", "- One 1\n- Two\n- Three\n- Four\n- Five"],
  ]));
});

test("a preformatted cell keeps the indentation of its code and may hold only an image", async function () {
  await expectHtmlCopies([
    ["<table><tr><th>City</th><th>Flag</th></tr><tr><td id='t'>Hue</td><td style='white-space: pre'>  <img alt='Red' width='20' height='20'></td></tr></table>", "City\tFlag\nHue\tRed"],
    // GitHub puts the sign of a changed line beside the line itself.
    ["<table><tr><td><code id='t'>7</code></td><td><code style='white-space: pre'><span>-</span><div>    old</div></code></td></tr><tr><td><code>7</code></td><td><code style='white-space: pre'><span>+</span><div>    new</div></code></td></tr></table>",
      "7\t-    old\n7\t+    new"],
  ]);
});

test("a list keeps the markers that its style sheet draws", async function () {
  await expectHtmlCopies([
    ["<ol class='steps'><li id='t'>Install</li><li>Run</li></ol>", "1. Install\n2. Run"],
    ["<ul class='checks'><li id='t'>Fast</li><li>Small</li></ul>", "- Fast\n- Small"],
    ["<ul class='icons'><li id='t'>Fast</li></ul>", "- Fast"],
    ["<ul class='path'><li id='t'>Home</li><li>Shop</li></ul>", "Home\nShop"],
    ["<ul class='plain'><li id='t'>Fast</li></ul>", "Fast"],
  ], "ol, ul { list-style: none; counter-reset: s; } .steps li { counter-increment: s; } .steps li::before { content: counter(s) '. '; } .checks li::before { content: '\\2713  '; }"
    + " .icons li::before { content: '\\f00c'; } .path li + li::before { content: '/'; } .plain li::before { content: ''; }");
});

test("a table with a table in one column, or with header cells, holds data whatever its role says", async function () {
  const row = function (first, total) { return "<tr><td>" + first + "</td><td>" + total + "</td><td><table><tr><td>Edit</td><td>Delete</td></tr></table></td></tr>"; };
  const story = function (first, text) { return "<tr><td>" + first + "</td><td><table><tr><td>" + text + "</td></tr></table></td></tr>"; };
  await expectHtmlCopies([
    ["<table>" + row("<span id='t'>1001</span>", "$5") + row("1002", "$9") + "</table>", "1001\t$5\tEdit Delete\n1002\t$9\tEdit Delete"],
    ["<table role='presentation'><tr><th>Mo</th><th>Tu</th></tr><tr><td id='t'>1</td><td>2</td></tr></table>", "Mo\tTu\n1\t2"],
    ["<table>" + story("<img width='9' height='9'>", "<b id='t'>Story one</b>") + story("<img width='9' height='9'>", "Story two") + "</table>", "Story one"],
    ["<table>" + story("Logo", "<b id='t'>News</b>") + story("<p>Home</p><p>About</p>", "Story") + "</table>", "News"],
  ]);
});

test("the style sheet and the definitions inside an SVG are never copied", async function () {
  const logo = "<svg width='90' height='30'><style>.a { fill: red }</style><defs><text>Unused</text></defs><metadata>Editor</metadata><title>Acme</title><path class='a' d='M0 0h90v30H0z'/></svg>";
  await expectHtmlCopies([
    ["<a id='t' href='https://example.com/a' aria-label='Home'>" + logo + "</a>", "[Home](https://example.com/a)"],
    ["<a id='t' href='https://example.com/a'>" + logo + "</a>", "[Acme](https://example.com/a)"],
    ["<b hidden id='name'>Named<style>.a { fill: red }</style></b><button id='t' aria-labelledby='name'></button>", "Named"],
    ["<ul><li id='t'>Tea<style style='display: block'>.a { fill: red }</style></li></ul>", "- Tea"],
  ]);
});

test("a number beside a picture and a drawn cross are named by their label or image", async function () {
  const link = function (attributes, content) { return "<a id='t' href='https://example.com/a' " + attributes + ">" + content + "</a>"; };
  const image = "<img width='20' height='20' src='/icons/icon-48.png' alt='Launch film'>";
  const icon = "<svg width='20' height='20'></svg>";
  await expectHtmlCopies([
    [link("", image + "<span>10:14</span>"), "[Launch film 10:14](https://example.com/a)"],
    [link("aria-label='1 comment'", icon + "1"), "[1 comment](https://example.com/a)"],
    [link("aria-label='Comments'", icon + "12"), "[Comments 12](https://example.com/a)"],
    [link("aria-label='Rated 4.5 out of 5, 1,024 reviews'", "<span aria-hidden='true'>\u2605\u2605</span> 1,024"), "[Rated 4.5 out of 5, 1,024 reviews](https://example.com/a)"],
    [link("aria-label='Page 1'", "1"), "[1](https://example.com/a)"],
    ["<button id='t' aria-label='Go to page 2'>2<span></span></button>", "2"],
    ["<button id='t' aria-label='Close dialog'>x</button>", "Close dialog"],
    ["<button id='t' title='Close'> X </button>", "Close"],
    ["<button id='t'>X</button>", "X"],
  ]);
});

test("no space is put beside full-width punctuation or after the padding of a Chinese or Japanese word", async function () {
  const cell = function (content) { return "<table><tr><th>Text</th></tr><tr><td id='t'>" + content + "</td></tr></table>"; };
  const padded = function (text) { return "<a style='padding-right: 13px'>" + text + "</a>"; };
  await expectHtmlCopies([
    [cell("\u300C" + padded("\u6771\u4EAC") + "\u300D"), "Text\n\u300C\u6771\u4EAC\u300D"],
    [cell(padded("Tokyo") + "\u3001" + padded("110") + "\u3002\u6B21"), "Text\nTokyo\u3001110\u3002\u6B21"],
    [cell(padded("\u6771\u4EAC") + "\u306B\u884C\u304F"), "Text\n\u6771\u4EAC\u306B\u884C\u304F"],
    [cell("\u6982\u8AAC<a style='margin-left: 1em'>\u7DE8\u96C6</a>"), "Text\n\u6982\u8AAC \u7DE8\u96C6"],
    [cell(padded("\u6771\u4EAC") + "Tokyo"), "Text\n\u6771\u4EAC Tokyo"],
    [cell(padded("\uC11C\uC6B8") + "\uBD80\uC0B0"), "Text\n\uC11C\uC6B8 \uBD80\uC0B0"],
    [cell("<b style='display: inline-block; padding: 4px'>02</b><span>:</span><b style='display: inline-block; padding: 4px'>15</b>"), "Text\n02 : 15"],
  ]);
});

test("a text that a framework split with comments is copied as one", async function () {
  await expectHtmlCopies([
    ["<div><span id='t'>+<!-- -->259</span> <span>-<!-- -->254</span></div>", "+259"],
    ["<p><span id='t'>Hello <!-- -->Ann<!-- -->, you have</span> <b>3</b> new</p>", "Hello Ann, you have"],
    ["<p id='t' style='padding-bottom: 20px'>One<br>Two<!-- -->three</p>", "Twothree"],
  ]);
});

test("a click beside a field that only screen readers can name copies that name, not the box around it", async function () {
  const page = await openHtml("<aside><div style='padding: 30px'><label class='sr' for='q'>Filter sidebar</label><i id='t' style='display: block; height: 10px'></i><input id='q'></div><ul><li>Guides</li><li>Reference</li></ul></aside>", SCREEN_READER_CSS);
  try {
    await altClickAt(page, "#t");
    await expect.poll(function () { return readClipboard(page); }).toBe("Filter sidebar");
    expect(await readClipboardHtml(page)).toBe("Filter sidebar");
  } finally {
    await page.close();
  }
});

test("text in a trimmed box, a scrolling drawer or a table of records is not lost", async function () {
  const records = ["Ana", "Ben"].map(function (name, index) {
    return "<tr><td" + (index ? "" : " id='t'") + ">" + name + "</td><td><div>" + name + "@x</div><div>+84</div></td><td><table><tr><td>Edit</td></tr></table></td></tr>";
  }).join("");
  const rows = Array.from({ length: 40 }, function (_, index) {
    return "<li" + (index ? "" : " id='t'") + ">Tea <span class='sr'>costs " + index + " dollars</span><b aria-hidden='true'>$" + index + "</b></li>";
  }).join("");
  await expectHtmlCopies([
    ["<header style='position: fixed; top: 0; clip-path: inset(0 0 -100% 0)'><p id='t'>Site headline</p></header>", "Site headline"],
    ["<div style='position: absolute; clip-path: inset(0 -100% -100% -100%)'><p id='t'>Account settings</p></div>", "Account settings"],
    ["<p id='t'>Shown <span style='position: absolute; clip-path: inset(0 0 100% 0)'>not shown</span></p>", "Shown"],
    ["<div style='position: absolute; height: 0; overflow-x: clip'><p id='t'>Sticks out</p></div>", "Sticks out"],
    ["<table>" + records + "</table>", "Ana\tAna@x +84\tEdit\nBen\tBen@x +84\tEdit"],
    ["<button id='t' aria-label='Thumbs up, 3 people'><span>\u{1F44D}</span><span>3</span></button>", "Thumbs up, 3 people"],
    ["<ul style='position: fixed; inset: 0 0 0 auto; width: 200px; overflow-y: auto'>" + rows + "</ul>",
      Array.from({ length: 40 }, function (_, index) { return "- Tea $" + index; }).join("\n")],
  ]);
});
