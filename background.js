import { parseSite, urlMatchesHost, isYouTubeHost, pageKey, MIN_SITES, MAX_SITES } from "./sites.js";

const END_ALARM = "tablocker-end";
const TICK_ALARM = "tablocker-tick";
const BLOCKED_PAGE = chrome.runtime.getURL("blocked.html");

// ---------- state ----------
// {
//   active: boolean,
//   endsAt: number (ms epoch),
//   sites: [{ url, host, forced }],  // forced sites reopen if closed
//   lockedTabs: { [tabId]: siteIndex },
//   closed: [siteIndex],   // optional sites the user closed
//   youtube: { enabled, channels: [string] }  // allowed YouTubers, read by youtube.js
// }

const EMPTY_STATE = { active: false, endsAt: 0, sites: [], lockedTabs: {}, closed: [], youtube: { enabled: false, channels: [] } };

async function getState() {
  const { state } = await chrome.storage.local.get("state");
  return { ...EMPTY_STATE, ...(state || {}) };
}

async function setState(state) {
  await chrome.storage.local.set({ state });
}

// All tab bookkeeping runs one-at-a-time so that tabs we create ourselves are
// recorded before the "new tab opened" handler decides whether to close them.
let queue = Promise.resolve();
function serialized(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch((err) => console.error("TabLocker:", err));
  return run;
}

// ---------- session lifecycle ----------

async function startSession(rawSites, minutes, youtube) {
  const current = await getState();
  if (current.active) throw new Error("A focus session is already running.");

  const sites = [];
  for (const entry of rawSites) {
    const raw = typeof entry === "string" ? entry : entry?.value;
    const site = parseSite(raw);
    if (!site) throw new Error(`"${raw}" doesn't look like a website.`);
    site.forced = typeof entry === "string" ? true : entry.forced !== false;
    if (sites.some((s) => pageKey(s.url) === pageKey(site.url))) {
      throw new Error(`${raw} is listed twice.`);
    }
    sites.push(site);
  }
  if (sites.length < MIN_SITES || sites.length > MAX_SITES) {
    throw new Error(`Pick between ${MIN_SITES} and ${MAX_SITES} websites.`);
  }
  // With nothing forced you could close every tab and be left with no window.
  if (!sites.some((s) => s.forced)) throw new Error("Make at least one website forced.");
  minutes = Number(minutes);
  if (!Number.isFinite(minutes) || minutes < 1 || minutes > 24 * 60) {
    throw new Error("Pick a valid session length.");
  }
  youtube = {
    enabled: !!youtube?.enabled && sites.some((s) => isYouTubeHost(s.host)),
    channels: (youtube?.channels || []).map((c) => String(c).trim()).filter(Boolean).slice(0, 100),
  };
  if (youtube.enabled && !youtube.channels.length) {
    throw new Error("Add at least one YouTuber, or turn off the YouTube filter.");
  }

  // Reuse tabs that are already open instead of reopening them. First give
  // each site a tab on its exact page, then any leftover tab on the same site
  // (preferring the active tab). Each tab is used for at most one site.
  const existingTabs = await chrome.tabs.query({ windowType: "normal" });
  const ranked = [...existingTabs].sort((a, b) => Number(b.active) - Number(a.active));
  const tabUrl = (t) => t.url || t.pendingUrl || "";
  const lockedTabs = {};
  const reused = [];
  const claim = (matches) => {
    sites.forEach((site, index) => {
      if (Object.values(lockedTabs).includes(index)) return;
      const tab = ranked.find((t) => !(t.id in lockedTabs) && matches(t, site));
      if (tab) {
        lockedTabs[tab.id] = index;
        reused.push(tab);
      }
    });
  };
  claim((t, site) => pageKey(tabUrl(t)) === pageKey(site.url));
  claim((t, site) => urlMatchesHost(tabUrl(t), site.host));

  // Everything ends up in one window: the one holding the tab you're looking
  // at if it's reused, else any window with a reused tab, else the last one
  // you used, else a new one.
  let focusedId;
  try {
    focusedId = (await chrome.windows.getLastFocused({ windowTypes: ["normal"] })).id;
  } catch {}
  const viewing = reused.find((t) => t.windowId === focusedId && t.active);
  let windowId = (viewing || reused[0])?.windowId ?? focusedId;
  const missing = sites.map((_, i) => i).filter((i) => !Object.values(lockedTabs).includes(i));
  if (windowId === undefined) {
    const win = await chrome.windows.create({ url: sites[missing[0]].url, focused: true, type: "normal" });
    lockedTabs[win.tabs[0].id] = missing.shift();
    windowId = win.id;
  }
  for (const tab of reused) {
    if (tab.windowId !== windowId) await chrome.tabs.move(tab.id, { windowId, index: -1 }).catch(() => {});
  }
  for (const index of missing) {
    const tab = await chrome.tabs.create({ windowId, url: sites[index].url, active: false });
    lockedTabs[tab.id] = index;
  }

  const state = {
    active: true,
    endsAt: Date.now() + minutes * 60 * 1000,
    sites,
    lockedTabs,
    closed: [],
    youtube,
  };
  await setState(state);

  // Close everything else. These aren't reopened when the session ends.
  const toClose = existingTabs.map((t) => t.id).filter((id) => !(id in lockedTabs));
  if (toClose.length) await chrome.tabs.remove(toClose).catch(() => {});

  // Make sure a locked tab is showing.
  const [activeTab] = await chrome.tabs.query({ active: true, windowId });
  if (!activeTab || !(activeTab.id in lockedTabs)) {
    await chrome.tabs.update(Number(Object.keys(lockedTabs)[0]), { active: true }).catch(() => {});
  }
  await chrome.windows.update(windowId, { focused: true }).catch(() => {});

  await chrome.alarms.create(END_ALARM, { when: state.endsAt });
  await chrome.alarms.create(TICK_ALARM, { periodInMinutes: 1 });
  await updateBadge(state);
  return state;
}

async function endSession() {
  const state = await getState();
  if (!state.active) return;
  await setState({ ...EMPTY_STATE });
  await chrome.alarms.clear(END_ALARM);
  await chrome.alarms.clear(TICK_ALARM);
  await updateBadge(EMPTY_STATE);
}

// Makes the browser match the session: closes stray tabs and reopens any locked
// site whose tab is gone (closed by the user, lost on browser restart, ...).
async function reconcile() {
  const state = await getState();
  if (!state.active) return;
  if (Date.now() >= state.endsAt) return endSession();

  const allTabs = await chrome.tabs.query({});
  const liveIds = new Set(allTabs.map((t) => t.id));

  const lockedTabs = {};
  for (const [id, index] of Object.entries(state.lockedTabs)) {
    if (liveIds.has(Number(id))) lockedTabs[id] = index;
  }

  const strays = allTabs.filter((t) => !(t.id in lockedTabs)).map((t) => t.id);

  const covered = new Set(Object.values(lockedTabs));
  const closed = new Set(state.closed);
  const missing = state.sites.map((_, i) => i).filter((i) => !covered.has(i) && !closed.has(i));

  if (missing.length) {
    let windowId;
    const anyLocked = allTabs.find((t) => t.id in lockedTabs);
    if (anyLocked) {
      windowId = anyLocked.windowId;
    } else {
      const win = await chrome.windows.create({ url: state.sites[missing[0]].url, focused: true });
      lockedTabs[win.tabs[0].id] = missing.shift();
      windowId = win.id;
    }
    for (const index of missing) {
      const tab = await chrome.tabs.create({ url: state.sites[index].url, windowId, active: false });
      lockedTabs[tab.id] = index;
    }
  }

  await setState({ ...state, lockedTabs });
  if (strays.length) await chrome.tabs.remove(strays).catch(() => {});
}

// ---------- enforcement ----------

function isAllowedInTab(state, tabId, url) {
  const index = state.lockedTabs[tabId];
  if (index === undefined) return true; // not ours; tab rules handle strays
  if (!url || url.startsWith(BLOCKED_PAGE)) return true;
  return urlMatchesHost(url, state.sites[index].host);
}

async function enforceNavigation(tabId, url) {
  const state = await getState();
  if (!state.active || isAllowedInTab(state, tabId, url)) return;
  const site = state.sites[state.lockedTabs[tabId]];
  const blocked = `${BLOCKED_PAGE}?site=${encodeURIComponent(site.url)}&host=${encodeURIComponent(site.host)}`;
  await chrome.tabs.update(tabId, { url: blocked }).catch(() => {});
}

// Any new tab (or window) during a session gets closed.
chrome.tabs.onCreated.addListener((tab) => {
  serialized(async () => {
    const state = await getState();
    if (!state.active || tab.id in state.lockedTabs) return;
    await chrome.tabs.remove(tab.id).catch(() => {});
    flashBadge();
  });
});

// Closing a forced tab brings it back. Closing an optional one is allowed; it
// can be reopened from the popup.
chrome.tabs.onRemoved.addListener((tabId) => {
  serialized(async () => {
    const state = await getState();
    if (!state.active || !(tabId in state.lockedTabs)) return;
    const index = state.lockedTabs[tabId];
    if (state.sites[index].forced) return reconcile();
    delete state.lockedTabs[tabId];
    if (!state.closed.includes(index)) state.closed.push(index);
    await setState(state);
  });
});

async function reopenSite(index) {
  const state = await getState();
  if (!state.active || !state.sites[index]) return state;
  await setState({ ...state, closed: state.closed.filter((i) => i !== index) });
  await reconcile();
  const updated = await getState();
  const tabId = Object.keys(updated.lockedTabs).find((id) => updated.lockedTabs[id] === index);
  if (tabId) {
    const tab = await chrome.tabs.update(Number(tabId), { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
  }
  return updated;
}

// Keep the bookkeeping right if Chrome swaps a tab's id (prerendering etc.).
chrome.tabs.onReplaced.addListener((addedTabId, removedTabId) => {
  serialized(async () => {
    const state = await getState();
    if (!state.active || !(removedTabId in state.lockedTabs)) return;
    state.lockedTabs[addedTabId] = state.lockedTabs[removedTabId];
    delete state.lockedTabs[removedTabId];
    await setState(state);
  });
});

chrome.webNavigation.onBeforeNavigate.addListener((details) => {
  if (details.frameId !== 0) return;
  enforceNavigation(details.tabId, details.url);
});

// Backup for navigations webNavigation doesn't report (e.g. chrome:// pages).
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.url) enforceNavigation(tabId, changeInfo.url);
});

// ---------- timer + badge ----------

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === END_ALARM) serialized(endSession);
  if (alarm.name === TICK_ALARM) getState().then(updateBadge);
});

async function updateBadge(state) {
  if (!state.active) {
    await chrome.action.setBadgeText({ text: "" });
    return;
  }
  const mins = Math.max(0, Math.ceil((state.endsAt - Date.now()) / 60000));
  const text = mins >= 60 ? `${Math.floor(mins / 60)}h` : `${mins}m`;
  await chrome.action.setBadgeBackgroundColor({ color: "#4f46e5" });
  await chrome.action.setBadgeText({ text });
}

let flashTimer;
function flashBadge() {
  chrome.action.setBadgeBackgroundColor({ color: "#dc2626" });
  chrome.action.setBadgeText({ text: "no" });
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => getState().then(updateBadge), 1500);
}

// ---------- startup ----------

chrome.runtime.onStartup.addListener(() => serialized(reconcile));
chrome.runtime.onInstalled.addListener(() => serialized(reconcile));

// ---------- popup messages ----------

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const handle = async () => {
    switch (msg.type) {
      case "getState":
        return getState();
      case "start":
        return serialized(() => startSession(msg.sites, msg.minutes, msg.youtube));
      case "open":
        return serialized(() => reopenSite(msg.index));
      case "end":
        await serialized(endSession);
        return getState();
      default:
        throw new Error("Unknown message");
    }
  };
  handle().then(
    (result) => sendResponse({ ok: true, result }),
    (err) => sendResponse({ ok: false, error: err.message })
  );
  return true; // async response
});
