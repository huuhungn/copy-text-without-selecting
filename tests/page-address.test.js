const test = require("node:test");
const assert = require("node:assert/strict");
const { getPageAddress } = require("../src/content/page-address.js");

function addressOf(location, origin, baseURI) {
  const previous = { window: globalThis.window, document: globalThis.document };
  globalThis.window = { location: location, origin: origin };
  globalThis.document = { baseURI: baseURI };
  try {
    return getPageAddress();
  } finally {
    globalThis.window = previous.window;
    globalThis.document = previous.document;
  }
}

test("a frame without its own host belongs to the page that made it", function () {
  assert.deepEqual(addressOf({ hostname: "shop.example", href: "https://shop.example/a" }, "https://shop.example", ""),
    { hostname: "shop.example", url: "https://shop.example/a" });
  assert.deepEqual(addressOf({ hostname: "", href: "about:srcdoc" }, "https://shop.example", "https://shop.example/a"),
    { hostname: "shop.example", url: "https://shop.example/a" });
});

test("a page cannot choose another host with a base element or a sandbox", function () {
  assert.deepEqual(addressOf({ hostname: "", href: "about:srcdoc" }, "https://shop.example", "https://other.example/a"),
    { hostname: "shop.example", url: "https://shop.example/" });
  assert.deepEqual(addressOf({ hostname: "", href: "about:srcdoc", ancestorOrigins: ["https://shop.example"] }, "null", "https://shop.example/a"),
    { hostname: "shop.example", url: "https://shop.example/a" });
  assert.equal(addressOf({ hostname: "", href: "about:srcdoc", ancestorOrigins: ["null", "https://shop.example"] }, "null", "about:srcdoc").hostname, "shop.example");
  assert.deepEqual(addressOf({ hostname: "", href: "about:blank" }, "null", "about:blank"), { hostname: "", url: "about:blank" });
});
