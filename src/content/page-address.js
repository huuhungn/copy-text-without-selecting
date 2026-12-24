// The site a frame belongs to. about:blank, srcdoc and blob: frames have no host of their own, so they count as
// the page that made them; a sandboxed one has an opaque origin and counts as the nearest page around it.
function getPageAddress() {
  if (window.location.hostname) {
    return { hostname: window.location.hostname, url: window.location.href };
  }
  const origin = [window.origin].concat(Array.from(window.location.ancestorOrigins || [])).find(function (candidate) {
    return /^https?:/.test(String(candidate || ""));
  });
  if (!origin) {
    return { hostname: "", url: window.location.href };
  }
  const base = String(document.baseURI || "");
  return { hostname: new URL(origin).hostname, url: base.startsWith(origin + "/") ? base : origin + "/" };
}

module.exports = { getPageAddress };
