import { parseSite, MIN_SITES, MAX_SITES } from "./sites.js";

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
    input.placeholder = i < MIN_SITES ? `Website ${i + 1} (e.g. docs.google.com)` : `Website ${i + 1} (optional)`;
    input.spellcheck = false;
    input.autocomplete = "off";
    container.appendChild(input);
  }
}

function siteInputs() {
  return [...$("site-inputs").querySelectorAll("input")];
}

async function addCurrentTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const site = tab?.url && parseSite(tab.url);
  if (!site || !/^https?:/.test(tab.url)) return showError("The current tab isn't a regular website.");
  const inputs = siteInputs();
  if (inputs.some((i) => parseSite(i.value)?.host === site.host)) return showError(`${site.host} is already listed.`);
  const empty = inputs.find((i) => !i.value.trim());
  if (!empty) return showError(`You can pick at most ${MAX_SITES} websites.`);
  empty.value = site.host;
  showError("");
}

function showError(message) {
  const el = $("setup-error");
  el.textContent = message;
  el.hidden = !message;
}

async function onStart(event) {
  event.preventDefault();
  const values = siteInputs().map((i) => i.value.trim()).filter(Boolean);

  for (const value of values) {
    if (!parseSite(value)) return showError(`"${value}" doesn't look like a website.`);
  }
  const hosts = values.map((v) => parseSite(v).host);
  if (new Set(hosts).size !== hosts.length) return showError("Each website can only be listed once.");
  if (values.length < MIN_SITES) return showError(`Add at least ${MIN_SITES} websites.`);

  $("start").disabled = true;
  try {
    // The popup usually closes as soon as the focus window opens.
    const state = await send({ type: "start", sites: values, minutes: $("minutes").value });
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
    ...state.sites.map((s) => {
      const li = document.createElement("li");
      li.textContent = s.host;
      return li;
    })
  );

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

buildInputs();
$("phrase").textContent = UNLOCK_PHRASE;
$("setup-form").addEventListener("submit", onStart);
$("add-current").addEventListener("click", addCurrentTab);
$("phrase-input").addEventListener("input", (e) => {
  $("end").disabled = e.target.value.trim() !== UNLOCK_PHRASE;
});
$("phrase-input").addEventListener("paste", (e) => e.preventDefault());
$("end").addEventListener("click", onEnd);
refresh();
