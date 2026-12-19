// Shared helpers for turning user input into lockable sites.

export const MIN_SITES = 3;
export const MAX_SITES = 7;

// Turns "github.com", "https://www.github.com/foo" etc. into
// { url: "https://github.com/foo", host: "github.com" }. Returns null if invalid.
export function parseSite(input) {
  let text = (input || "").trim();
  if (!text) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = "https://" + text;
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (!url.hostname.includes(".") && url.hostname !== "localhost") return null;
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  return { url: url.href, host };
}

// Identifies a page regardless of "www.", a trailing slash or a #fragment, so
// the same site can be listed more than once with different pages.
export function pageKey(urlString) {
  try {
    const url = new URL(urlString);
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    return host + (url.pathname.replace(/\/+$/, "") || "") + url.search;
  } catch {
    return "";
  }
}

// Short name for a site: "github.com", or "github.com/pulls" for a page.
export function siteLabel(site) {
  try {
    const url = new URL(site.url);
    const path = url.pathname.replace(/\/+$/, "") + url.search;
    return site.host + path;
  } catch {
    return site.host;
  }
}

export function isYouTubeHost(host) {
  return host === "youtube.com" || host.endsWith(".youtube.com");
}

// True if `urlString` belongs to `host` (the host itself or any subdomain).
export function urlMatchesHost(urlString, host) {
  let url;
  try {
    url = new URL(urlString);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  const h = url.hostname.toLowerCase().replace(/^www\./, "");
  return h === host || h.endsWith("." + host);
}
