// YouTube rules for focus sessions: which pages are reachable, and whether a
// video's channel is on the user's allowlist.
// Loaded as a classic content script (defines globalThis.TabLockerYT) and
// also usable from Node for tests.

(() => {
  // Turns what the user typed ("@mkbhd", "Khan Academy",
  // "https://www.youtube.com/@khanacademy", ".../channel/UC...") into a
  // lowercase key: a handle without "@", a channel id, or a display name.
  function normalizeChannel(entry) {
    let text = (entry || "").trim();
    if (!text) return "";
    const url = text.match(/youtube\.com\/(?:(@[^/?#\s]+)|channel\/([\w-]+)|c\/([^/?#\s]+)|user\/([^/?#\s]+))/i);
    if (url) text = url[1] || url[2] || url[3] || url[4];
    try {
      text = decodeURIComponent(text);
    } catch {}
    return text.replace(/^@/, "").replace(/\s+/g, " ").toLowerCase();
  }

  function parseChannelList(input) {
    return (input || "")
      .split(/[,\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
  }

  // channel: { id, name, handle }
  function isChannelAllowed(channel, allowList) {
    const keys = new Set(
      [channel.id, channel.name, channel.handle].map(normalizeChannel).filter(Boolean)
    );
    return allowList.some((entry) => keys.has(normalizeChannel(entry)));
  }

  // What kind of YouTube page a URL is.
  //   { kind: "video", id }  -> allowed only if the channel is allowlisted
  //   { kind: "search" }     -> always allowed (search results, and the home
  //                             page, which is just a search bar once its feed
  //                             is hidden)
  //   { kind: "blocked" }    -> channels, Shorts, feeds, playlists, ...
  function classifyPage(href) {
    const url = new URL(href);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    if (path === "/watch") {
      const id = url.searchParams.get("v");
      return id ? { kind: "video", id } : { kind: "blocked" };
    }
    const live = path.match(/^\/live\/([\w-]{6,})$/);
    if (live) return { kind: "video", id: live[1] };
    if (path === "/results" || path === "/") return { kind: "search" };
    return { kind: "blocked" };
  }

  // Pulls the uploader out of a YouTube watch page's HTML.
  function extractChannel(html) {
    const read = (re) => {
      const m = re.exec(html);
      if (!m) return "";
      try {
        return JSON.parse(m[1]);
      } catch {
        return "";
      }
    };
    const str = (key) => new RegExp(`"${key}":("(?:[^"\\\\]|\\\\.)*")`);
    const profile = read(str("ownerProfileUrl"));
    const handle = (profile.match(/\/@([^/?#]+)/) || [])[1] || "";
    return {
      id: read(str("externalChannelId")) || read(str("channelId")),
      name: read(str("ownerChannelName")) || read(str("author")),
      handle,
      title: read(/"videoDetails":\{[^}]*?"title":("(?:[^"\\]|\\.)*")/),
    };
  }

  const api = { normalizeChannel, parseChannelList, isChannelAllowed, classifyPage, extractChannel };
  globalThis.TabLockerYT = api;
  if (typeof module !== "undefined") module.exports = api;
})();
