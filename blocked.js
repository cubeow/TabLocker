const params = new URLSearchParams(location.search);
const site = params.get("site");
const host = params.get("host");

if (host) document.getElementById("host").textContent = host;

const back = document.getElementById("back");
const isSafe = site && /^https?:\/\//.test(site);
if (isSafe) back.href = site;

let remaining = 5;
const count = document.getElementById("count");
const timer = setInterval(() => {
  remaining -= 1;
  count.textContent = remaining;
  if (remaining <= 0) {
    clearInterval(timer);
    if (isSafe) location.replace(site);
  }
}, 1000);
