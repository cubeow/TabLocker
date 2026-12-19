// Content script for youtube.com. During a focus session with the YouTube
// filter on:
//   - only videos from allowlisted channels play
//   - search is the only other page you can use (channels, Shorts, feeds,
//     playlists, etc. are blocked)
//   - the left sidebar, watch-page recommendations, home feed, Shorts shelves
//     and end screens are hidden

(() => {
  const { classifyPage, extractChannel, isChannelAllowed } = globalThis.TabLockerYT;

  const OVERLAY_ID = "tablocker-yt-overlay";
  const STYLE_ID = "tablocker-yt-style";

  const HIDE_CSS = `
    /* left sidebar + its toggle */
    tp-yt-app-drawer#guide, ytd-mini-guide-renderer, #guide-button,
    /* recommendations next to / after the video */
    ytd-watch-flexy #secondary, #related, .ytp-endscreen-content, .ytp-ce-element,
    .ytp-autonav-endscreen-countdown-overlay,
    /* home feed and Shorts shelves */
    ytd-browse[page-subtype="home"], ytd-reel-shelf-renderer, grid-shelf-view-model,
    ytd-rich-shelf-renderer[is-shorts] { display: none !important; }
    /* reclaim the space the mini sidebar used */
    ytd-app ytd-page-manager#page-manager { margin-left: 0 !important; }
  `;

  let filter = null; // { channels: [] } while active, else null
  const cache = new Map(); // videoId -> { allowed, channel }
  let checkToken = 0;
  let blocked = false;

  // ---------- settings ----------

  function readFilter(state) {
    const on = state?.active && state.endsAt > Date.now() && state.youtube?.enabled;
    return on ? { channels: state.youtube.channels || [] } : null;
  }

  chrome.storage.local.get("state").then(({ state }) => {
    filter = readFilter(state);
    check();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes.state) return;
    filter = readFilter(changes.state.newValue);
    cache.clear();
    check();
  });

  // ---------- page checks ----------

  async function lookupVideo(id) {
    if (cache.has(id)) return cache.get(id);
    const res = await fetch(`/watch?v=${encodeURIComponent(id)}`, { credentials: "include" });
    const channel = extractChannel(await res.text());
    const result = { allowed: isChannelAllowed(channel, filter.channels), channel };
    cache.set(id, result);
    return result;
  }

  async function check() {
    const token = ++checkToken;
    applyHideStyle(!!filter);
    if (!filter) return unblock();

    const page = classifyPage(location.href);
    if (page.kind === "search") return unblock();
    if (page.kind === "blocked") {
      return block({
        heading: "Only search is open right now",
        reason: "Channel pages, Shorts, feeds and the rest of YouTube are off during your focus session.",
        button: "Go to search",
        onClick: () => location.assign("/"),
      });
    }

    // A video: hold it while we look up who uploaded it.
    pauseVideos();
    let result;
    try {
      result = await lookupVideo(page.id);
    } catch {
      result = { allowed: false, channel: null };
    }
    if (token !== checkToken) return; // navigated away in the meantime
    if (result.allowed) return unblock();

    const who = result.channel?.name || (result.channel?.handle && "@" + result.channel.handle);
    block({
      heading: "Not one of your YouTubers",
      title: result.channel?.title,
      reason: who
        ? `${who} isn't on your allowed list for this session.`
        : "Couldn't tell who uploaded this video.",
      button: "Go back",
      onClick: () => (history.length > 1 ? history.back() : location.assign("/")),
    });
  }

  // ---------- UI ----------

  function applyHideStyle(on) {
    let style = document.getElementById(STYLE_ID);
    if (on && !style) {
      style = document.createElement("style");
      style.id = STYLE_ID;
      style.textContent = HIDE_CSS;
      (document.head || document.documentElement).appendChild(style);
    } else if (!on && style) {
      style.remove();
    }
  }

  function pauseVideos() {
    document.querySelectorAll("video").forEach((v) => {
      if (!v.paused) v.pause();
    });
  }

  // Keep videos paused while blocked, even if YouTube autoplays them.
  document.addEventListener(
    "play",
    (e) => {
      if (blocked && e.target instanceof HTMLVideoElement) e.target.pause();
    },
    true
  );

  let onButton = null;

  function block({ heading, title, reason, button, onClick }) {
    blocked = true;
    pauseVideos();
    let overlay = document.getElementById(OVERLAY_ID);
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.id = OVERLAY_ID;
      overlay.innerHTML = `
        <div class="tl-card">
          <div class="tl-emoji">🔒</div>
          <h1></h1>
          <p class="tl-title"></p>
          <p class="tl-reason"></p>
          <button type="button"></button>
        </div>`;
      Object.assign(overlay.style, {
        position: "fixed", inset: "0", zIndex: "2147483647", display: "grid", placeItems: "center",
        background: "rgba(238, 242, 255, 0.98)", fontFamily: "system-ui, -apple-system, sans-serif",
      });
      const style = document.createElement("style");
      style.textContent = `
        #${OVERLAY_ID} .tl-card { max-width: 480px; text-align: center; padding: 24px; color: #1f2937; }
        #${OVERLAY_ID} .tl-emoji { font-size: 48px; }
        #${OVERLAY_ID} h1 { font-size: 26px; margin: 8px 0; }
        #${OVERLAY_ID} p { font-size: 15px; color: #4b5563; margin: 8px 0; }
        #${OVERLAY_ID} .tl-title { font-weight: 600; color: #1f2937; }
        #${OVERLAY_ID} .tl-title:empty { display: none; }
        #${OVERLAY_ID} button { margin-top: 12px; padding: 10px 18px; font-size: 15px; font-weight: 600;
          color: #fff; background: #4f46e5; border: 0; border-radius: 8px; cursor: pointer; }`;
      overlay.appendChild(style);
      overlay.querySelector("button").addEventListener("click", () => onButton?.());
      document.documentElement.appendChild(overlay);
    }
    overlay.querySelector("h1").textContent = heading;
    overlay.querySelector(".tl-title").textContent = title || "";
    overlay.querySelector(".tl-reason").textContent = reason;
    overlay.querySelector("button").textContent = button;
    onButton = onClick;
  }

  function unblock() {
    blocked = false;
    document.getElementById(OVERLAY_ID)?.remove();
  }

  // ---------- SPA navigation ----------

  // YouTube changes pages without reloading, so re-check whenever the URL changes.
  let lastUrl = location.href;
  const onMaybeNavigated = () => {
    if (location.href === lastUrl) return;
    lastUrl = location.href;
    check();
  };
  document.addEventListener("yt-navigate-finish", onMaybeNavigated);
  setInterval(onMaybeNavigated, 400);
})();
