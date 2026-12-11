# Privacy

This page describes what the HC Capture Intel browser extension does with your data. The
privacy policy of the HC IntelLab service itself is at <https://hellocyberlab.io/privacy>.

## In short

- The extension sends data **only to the HC IntelLab API** (`https://api.hellocyberlab.io`,
  or your own server for the on-prem edition), and **only when you verify your API key or
  open the save card on a selection**.
- No analytics, no telemetry, no advertising, no third-party scripts or requests.
- It reads only the text you select. It doesn't read your browsing history, cookies or passwords.

## What is sent

| Trigger | Data | Purpose |
|---|---|---|
| You verify your API key in the popup | the API key | check that it is valid |
| You open the save card | the first 500 characters of the selected text | suggest threat actors, malware and techniques to link |
| You open the save card | a request for your collections | let you pick where to save |
| You type in *Link objects* | your search text | find actors, software, techniques and entities |
| You click **Save highlight** | selected text, page title, URL and domain, your comment, tags, linked objects, collection | create the notebook entry |

Every request carries your API key in the `apikey` header and goes over HTTPS.

## What is stored in the browser

| Item | Where |
|---|---|
| Your API key | `chrome.storage.sync` (if browser sync is on, your browser syncs it to your other devices) |
| The automatic-capture setting | `chrome.storage.sync` |

**Log out** in the popup deletes the key from storage. To cut access completely, revoke the key
in HC IntelLab under **API Keys**; that works even from another device.

## Page access

- **On-demand mode (default):** the extension runs on a page only after you right-click a
  selection and choose **Save to HC Intel Lab** (`activeTab`).
- **Automatic mode (opt-in):** the browser asks you to grant access to all sites. The
  extension then watches for text selections on every page so it can show the *Save to
  notebook* bar, but it sends nothing unless you open the save card. Turning the mode off
  removes the permission.

## Verify it yourself

Search the code for `fetch(`. All requests are made in two files:

- [`background/background.js`](background/background.js): everything the save card sends.
- [`popup/popup.js`](popup/popup.js): the API key check.

You can also watch them in DevTools: for the save card, `chrome://extensions` → *Inspect views:
service worker* → Network; for the key check, right-click the popup → *Inspect* → Network.
