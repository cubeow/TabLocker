// Shared helpers for turning user input into lockable sites.

export const MIN_SITES = 3;
export const MAX_SITES = 5;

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
