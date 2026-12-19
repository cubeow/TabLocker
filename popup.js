import { parseSite, isYouTubeHost, pageKey, siteLabel, MIN_SITES, MAX_SITES } from "./sites.js";

const UNLOCK_PHRASE = "I choose to stop focusing";

const $ = (id) => document.getElementById(id);

function send(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (res) => {
      if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
      if (!res?.ok) return reject(new Error(res?.error || "Something went wrong"));
      resolve(res.result);
    });
  });
}

// ---------- setup view ----------

function buildInputs() {
  const container = $("site-inputs");
  for (let i = 0; i < MAX_SITES; i++) {
    const input = document.createElement("input");
    input.type = "text";
    input.placeholder = i < MIN_SITES ? `Website ${i + 1} (e.g. docs.google.com)` : `Website ${i + 1} (if you want)`;
    input.spellcheck = false;
    input.autocomplete = "off";

    const mode = document.createElement("button");
    mode.type = "button";
    mode.className = "mode";
    mode.addEventListener("click", () => {
      setForced(mode, mode.dataset.forced !== "true");
      savePrefs();
    });
    setForced(mode, true);

    const row = document.createElement("div");
    row.className = "site-row";
    row.append(input, mode);
    container.appendChild(row);
  }
}

function setForced(button, forced) {
  button.dataset.forced = String(forced);
  button.textContent = forced ? "🔒 Forced" : "Optional";
  button.title = forced
    ? "Forced: closing this tab reopens it."
    : "Optional: you can close this tab. Reopen it from this popup.";
}

function siteInputs() {
  return [...$("site-inputs").querySelectorAll("input")];
}

function modeButtons() {
  return [...$("site-inputs").querySelectorAll(".mode")];
}

async function addCurrentTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const site = tab?.url && parseSite(tab.url);
  if (!site || !/^https?:/.test(tab.url)) return showError("The current tab isn't a regular website.");
  const inputs = siteInputs();
  // Just the site if it isn't listed yet, otherwise this exact page.
  const listed = inputs.map((i) => parseSite(i.value)).filter(Boolean);
  if (listed.some((s) => pageKey(s.url) === pageKey(site.url))) return showError("This page is already listed.");
  const value = listed.some((s) => s.host === site.host) ? siteLabel(site) : site.host;
  const empty = inputs.find((i) => !i.value.trim());
  if (!empty) return showError(`You can pick at most ${MAX_SITES} websites.`);
  empty.value = value;
  savePrefs();
  showError("");
}

function showError(message) {
  const el = $("setup-error");
  el.textContent = message;
  el.hidden = !message;
}

async function onStart(event) {
  event.preventDefault();
  const modes = modeButtons();
  const entries = siteInputs()
    .map((input, i) => ({ value: input.value.trim(), forced: modes[i].dataset.forced === "true" }))
    .filter((e) => e.value);
  const values = entries.map((e) => e.value);

  for (const value of values) {
    if (!parseSite(value)) return showError(`"${value}" doesn't look like a website.`);
  }
  const hosts = values.map((v) => parseSite(v).host);
  const pages = values.map((v) => pageKey(parseSite(v).url));
  if (new Set(pages).size !== pages.length) return showError("The same page is listed twice. Use a different page for each tab.");
  if (values.length < MIN_SITES) return showError(`Add at least ${MIN_SITES} websites.`);
  if (!entries.some((e) => e.forced)) return showError("Make at least one website forced.");

  // The YouTube filter only matters when YouTube is one of the sites.
  const youtube = {
    enabled: $("yt-enabled").checked && hosts.some(isYouTubeHost),
    channels: $("yt-channels").value.split(/[,\n]/).map((c) => c.trim()).filter(Boolean),
  };
  if (youtube.enabled && !youtube.channels.length) {
    return showError("Add at least one YouTuber, or turn off the YouTube filter.");
  }
  await savePrefs();

  $("start").disabled = true;
  try {
    // The popup usually closes as soon as the focus window opens.
    const state = await send({ type: "start", sites: entries, minutes: $("minutes").value, youtube });
    render(state);
  } catch (err) {
    showError(err.message);
    $("start").disabled = false;
  }
}

// ---------- active view ----------

let timerInterval;

function renderActive(state) {
  const list = $("site-list");
  list.replaceChildren(
    ...state.sites.map((s, index) => {
      const li = document.createElement("li");
      const name = document.createElement("span");
      name.className = "host";
      name.textContent = siteLabel(s);
      const tag = document.createElement("span");
      tag.className = "tag";
      tag.textContent = s.forced === false ? "Optional" : "🔒 Forced";
      li.append(name, tag);
      if ((state.closed || []).includes(index)) {
        li.classList.add("closed");
        const open = document.createElement("button");
        open.type = "button";
        open.className = "link open";
        open.textContent = "Reopen";
        open.addEventListener("click", async () => {
          open.disabled = true;
          try {
            render(await send({ type: "open", index }));
          } catch (err) {
            open.disabled = false;
            alert(err.message);
          }
        });
        li.append(open);
      }
      return li;
    })
  );

  const yt = $("yt-status");
  yt.hidden = !state.youtube?.enabled;
  if (state.youtube?.enabled) {
    const topics = (state.youtube.channels || []).join(", ") || "none";
    yt.textContent = `YouTube: only ${topics}`;
  }

  const tick = () => {
    const ms = Math.max(0, state.endsAt - Date.now());
    const totalSec = Math.ceil(ms / 1000);
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    const pad = (n) => String(n).padStart(2, "0");
    $("timer").textContent = h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
    if (ms <= 0) {
      clearInterval(timerInterval);
      setTimeout(refresh, 1500);
    }
  };
  clearInterval(timerInterval);
  tick();
  timerInterval = setInterval(tick, 1000);
}

async function onEnd() {
  $("end").disabled = true;
  try {
    render(await send({ type: "end" }));
  } catch (err) {
    $("end").disabled = false;
    alert(err.message);
  }
}

// ---------- shared ----------

function render(state) {
  $("setup").hidden = state.active;
  $("active").hidden = !state.active;
  if (state.active) renderActive(state);
  else clearInterval(timerInterval);
}

async function refresh() {
  render(await send({ type: "getState" }));
}

// The popup is destroyed whenever it closes, so the form is saved as you type
// and filled back in next time it opens.
function savePrefs() {
  return chrome.storage.local.set({
    prefs: {
      sites: siteInputs().map((i) => i.value),
      forced: modeButtons().map((b) => b.dataset.forced === "true"),
      minutes: $("minutes").value,
      youtube: { enabled: $("yt-enabled").checked, channels: $("yt-channels").value },
    },
  });
}

async function loadPrefs() {
  const { prefs } = await chrome.storage.local.get("prefs");
  if (!prefs) return;
  siteInputs().forEach((input, i) => (input.value = prefs.sites?.[i] || ""));
  modeButtons().forEach((b, i) => setForced(b, prefs.forced?.[i] !== false));
  if (prefs.minutes) $("minutes").value = prefs.minutes;
  $("yt-enabled").checked = !!prefs.youtube?.enabled;
  $("yt-channels").value = typeof prefs.youtube?.channels === "string" ? prefs.youtube.channels : "";
  $("yt-options").hidden = !$("yt-enabled").checked;
}

buildInputs();
loadPrefs();
$("setup-form").addEventListener("input", savePrefs);
$("setup-form").addEventListener("change", savePrefs);
$("yt-enabled").addEventListener("change", (e) => {
  $("yt-options").hidden = !e.target.checked;
});
$("phrase").textContent = UNLOCK_PHRASE;
$("setup-form").addEventListener("submit", onStart);
$("add-current").addEventListener("click", addCurrentTab);
$("phrase-input").addEventListener("input", (e) => {
  $("end").disabled = e.target.value.trim() !== UNLOCK_PHRASE;
});
$("phrase-input").addEventListener("paste", (e) => e.preventDefault());
$("end").addEventListener("click", onEnd);
refresh();
