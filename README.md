# TabLocker
Pick a couple websites, lock the user in these tabs.

TabLocker is a Chrome extension for focus sessions. Click the icon, choose 3–5 websites and a session length, and hit **Lock in**. Until the timer runs out:

- **No new tabs or windows.** Any new tab is closed as soon as it opens (the badge flashes "no").
- **Each tab stays on its site.** Navigating a locked tab to a different site (typed URL, link, search) shows a "Stay focused" page and sends you back. Moving around *within* the site, including its subdomains, is fine.
- **Closed tabs come back.** Closing a locked tab reopens it. So does restarting Chrome.
- **Your other tabs are saved.** Tabs that were open when the session started get closed, then reopened when it ends.

The badge on the icon shows the minutes left. To quit early, open the popup and type the unlock phrase (pasting is turned off).

## Install (developer mode)

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and select this folder.
4. Pin TabLocker to the toolbar so the icon is easy to reach.

To block incognito windows too, open TabLocker's **Details** on `chrome://extensions` and turn on **Allow in Incognito**.

## Notes

- Sites that sign you in through another domain (e.g. `accounts.google.com`) need that domain added as one of your sites, or sign in before starting.
- Anyone can still turn the extension off on `chrome://extensions`. TabLocker adds friction; it isn't parental control.

## Files

| File | Purpose |
| --- | --- |
| `manifest.json` | Extension manifest (MV3) |
| `background.js` | Service worker: session state, tab and navigation locking, timer |
| `popup.html/css/js` | Setup form and running-session view |
| `blocked.html/js` | Page shown when a locked tab tries to leave its site |
| `sites.js` | Shared URL parsing and matching |
| `icons/` | Toolbar icons |
