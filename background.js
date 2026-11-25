import { parseSite, urlMatchesHost, MIN_SITES, MAX_SITES } from "./sites.js";

const END_ALARM = "tablocker-end";
const TICK_ALARM = "tablocker-tick";
const BLOCKED_PAGE = chrome.runtime.getURL("blocked.html");

// ---------- state ----------
// {
//   active: boolean,
//   endsAt: number (ms epoch),
//   sites: [{ url, host }],
//   lockedTabs: { [tabId]: siteIndex },
//   savedTabs: [url]       // tabs closed at start, reopened at the end
// }

const EMPTY_STATE = { active: false, endsAt: 0, sites: [], lockedTabs: {}, savedTabs: [] };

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

async function startSession(rawSites, minutes) {
  const current = await getState();
  if (current.active) throw new Error("A focus session is already running.");

  const sites = [];
  for (const raw of rawSites) {
    const site = parseSite(raw);
    if (!site) throw new Error(`"${raw}" doesn't look like a website.`);
    if (sites.some((s) => s.host === site.host)) {
      throw new Error(`${site.host} is listed twice.`);
    }
    sites.push(site);
  }
  if (sites.length < MIN_SITES || sites.length > MAX_SITES) {
    throw new Error(`Pick between ${MIN_SITES} and ${MAX_SITES} websites.`);
  }
  minutes = Number(minutes);
  if (!Number.isFinite(minutes) || minutes < 1 || minutes > 24 * 60) {
    throw new Error("Pick a valid session length.");
  }

  // Remember what was open so we can bring it back afterwards.
  const existingTabs = await chrome.tabs.query({ windowType: "normal" });
  const savedTabs = existingTabs
    .map((t) => t.url || t.pendingUrl || "")
    .filter((u) => /^(https?|file):/.test(u));

  // Open the focus window with one tab per site.
  const win = await chrome.windows.create({
    url: sites.map((s) => s.url),
    focused: true,
    type: "normal",
  });
  const lockedTabs = {};
  win.tabs.forEach((tab, i) => {
    lockedTabs[tab.id] = i;
  });

  const state = {
    active: true,
    endsAt: Date.now() + minutes * 60 * 1000,
    sites,
    lockedTabs,
    savedTabs,
  };
  await setState(state);

  // Close everything else.
  const toClose = existingTabs.map((t) => t.id).filter((id) => !(id in lockedTabs));
  if (toClose.length) await chrome.tabs.remove(toClose).catch(() => {});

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

  if (state.savedTabs.length) {
    const lockedIds = Object.keys(state.lockedTabs).map(Number);
    let windowId;
    for (const id of lockedIds) {
      try {
        windowId = (await chrome.tabs.get(id)).windowId;
        break;
      } catch {}
    }
    for (const url of state.savedTabs) {
      await chrome.tabs.create({ url, active: false, windowId }).catch(() => {});
    }
  }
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
  const missing = state.sites.map((_, i) => i).filter((i) => !covered.has(i));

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

// Closing a locked tab just brings it back.
chrome.tabs.onRemoved.addListener((tabId) => {
  serialized(async () => {
    const state = await getState();
    if (!state.active || !(tabId in state.lockedTabs)) return;
    await reconcile();
  });
});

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
        return serialized(() => startSession(msg.sites, msg.minutes));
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
