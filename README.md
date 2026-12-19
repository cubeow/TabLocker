# TabLocker
Pick a couple websites, lock the user in these tabs.

TabLocker is a Chrome extension for focus sessions. Click the icon, choose 3–7 websites and a session length, and hit **Lock in**. Until the timer runs out:

- **No new tabs or windows.** Any new tab is closed as soon as it opens (the badge flashes "no").
- **Each tab stays on its site.** Navigating a locked tab to a different site (typed URL, link, search) shows a "Stay focused" page and sends you back. Moving around *within* the site, including its subdomains, is fine.
- **Forced or optional, per site.** Each site has a toggle in the popup. A **forced** tab comes back if you close it. An **optional** tab can be closed, and you can reopen it from the popup's **Reopen** button. At least one site has to be forced. After a Chrome restart, every site you haven't closed reopens.
- **Open tabs are reused.** If a site is already open, that tab becomes its locked tab, and only the missing sites open as new tabs, all in your current window. Every other tab is closed and isn't reopened when the session ends.
- **One site, several tabs.** List the same site more than once with different pages (e.g. `github.com` and `github.com/pulls`) to get a tab for each. Already-open tabs on those exact pages are kept first.

### YouTube filter

YouTube is optional. If you add `youtube.com` as one of your sites, you can tick **Only allow videos from these YouTubers** and list the channels you want, one per line. You can use a handle (`@khanacademy`), a channel link, or the channel's name (`Khan Academy`). During the session:

- **Videos** only play if they're from a channel on your list. Anything else is paused behind a "Not one of your YouTubers" screen. If TabLocker can't tell who uploaded a video, it's blocked.
- **Search** is the only other page that works. The home page stays reachable too, but with its feed hidden it's just a search bar.
- **Everything else is blocked**: channel pages (including your allowed YouTubers' pages), Shorts, subscriptions and other feeds, playlists, history, and so on.
- **Hidden**: the left sidebar, the recommended videos beside and after a video, the home feed, and Shorts shelves in search results.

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
| `youtube-channels.js` | Allowed-page rules, channel matching, watch-page parsing |
| `youtube.js` | YouTube content script: blocks pages and videos, hides sidebars |
| `icons/` | Toolbar icons |
