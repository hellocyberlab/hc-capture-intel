<div align="center">

<img src="assets/icons/icon-128.png" width="96" alt="HC Capture Intel icon">

# HC Capture Intel

**Highlight threat research anywhere on the web and save it to your intelligence notebook,
already linked to threat actors, malware and MITRE ATT&CK® techniques.**

[![Chrome Web Store](https://img.shields.io/chrome-web-store/v/fjkbipklajncddemcmccmcilifeifcda?label=Chrome%20Web%20Store&logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/hc-capture-intel/fjkbipklajncddemcmccmcilifeifcda)
[![Users](https://img.shields.io/chrome-web-store/users/fjkbipklajncddemcmccmcilifeifcda?label=users)](https://chromewebstore.google.com/detail/hc-capture-intel/fjkbipklajncddemcmccmcilifeifcda)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/manifest-v3-blue)](manifest.json)
[![Check](https://github.com/hellocyberlab/hc-capture-intel/actions/workflows/check.yml/badge.svg)](https://github.com/hellocyberlab/hc-capture-intel/actions/workflows/check.yml)

[Install](#install) · [How it works](#how-it-works) · [Privacy](PRIVACY.md) · [Build from source](#build-from-source) · [HC IntelLab](https://hellocyberlab.io/capture-intel?utm_source=github&utm_medium=readme&utm_campaign=hc-capture-intel)

<img src="docs/screenshots/save-card.png" width="420" alt="Save card: highlighted text, a comment, linked threat actor and malware, tags">

</div>

---

Analysts read dozens of vendor reports, advisories and blog posts a week. The useful
sentence ends up in a browser tab, a screenshot or a text file, with no link to the actor it's
about. HC Capture Intel saves it where it belongs:

- **Capture in two clicks.** Select text, then *Save to notebook*. The page title, URL and
  domain are recorded with it.
- **Link as you save.** Attach threat actors, malware, tools, your own entities and ATT&CK
  techniques. Technique IDs in the text (`T1059.001`) are linked automatically, and known
  actor and technique names are suggested.
- **Add context.** Write a comment, add tags, pick a collection (private or shared with your team).
- **Find it later.** Everything lands in your [HC IntelLab](https://hellocyberlab.io/?utm_source=github&utm_medium=readme&utm_campaign=hc-capture-intel)
  notebook, searchable and connected to the actor, malware and technique pages.

The source is public so you and your security team can check exactly what the extension
reads and sends before you install it.

## Install

| Browser | |
|---|---|
| Chrome, Edge, Brave, Opera, other Chromium browsers | [Chrome Web Store](https://chromewebstore.google.com/detail/hc-capture-intel/fjkbipklajncddemcmccmcilifeifcda) |
| Self-hosted HC IntelLab (on-prem) | Use the extension shipped in your on-prem package; it lets you enter your own server address |
| Any of the above, from source | [Load it unpacked](#build-from-source) |

Then:

1. Create an API key in HC IntelLab under **API Keys** ([app.hellocyberlab.io/api-keys](https://app.hellocyberlab.io/api-keys)).
   Give it a clear name (for example "Work laptop, Chrome") so you can revoke it later.
2. Click the extension icon, paste the key, and choose **Verify Key**.

<img src="docs/screenshots/popup-api-key.png" width="420" alt="Extension popup asking for an API key">

## How it works

### Two capture modes

| Mode | How you start a capture | Permission |
|---|---|---|
| **On demand** (default) | Select text, right-click, **Save to HC Intel Lab** | none beyond the page you are on (`activeTab`) |
| **Automatic** | Select text on any page: a *Save to notebook* bar appears | you grant access to all sites when you turn it on, and it's removed again when you turn it off |

<p>
<img src="docs/screenshots/context-menu.png" width="320" alt="Right-click menu with Save to HC Intel Lab">
&nbsp;
<img src="docs/screenshots/popup-auto-capture.png" width="240" alt="Popup with the automatic capture switch">
</p>

### What is sent, and when

Nothing leaves your browser until you verify your API key or open the save card on a selection.
Then, only to the HC IntelLab API (`https://api.hellocyberlab.io`), authenticated with your API key:

| When | What |
|---|---|
| You verify your API key | the API key |
| You open the save card | the first 500 characters of the selected text (for link suggestions), and a request for your collections |
| You type in *Link objects* | your search text |
| You click **Save highlight** | the selected text, page title, URL and domain, your comment, tags, linked objects and collection |

The extension has no analytics, no tracking and no third-party requests, and it never sends
anything from pages you don't capture from. Details in [PRIVACY.md](PRIVACY.md).

### Permissions

| Permission | Why |
|---|---|
| `activeTab`, `scripting` | add the capture bar to the current page when you use the right-click menu |
| `contextMenus` | the **Save to HC Intel Lab** menu item |
| `storage` | keep your API key and settings (`chrome.storage.sync`) |
| `https://api.hellocyberlab.io/*` | talk to the HC IntelLab API |
| `<all_urls>` (optional) | only if you turn on automatic capture; requested at that moment, removed when you turn it off |

## Project layout

```
manifest.json            Manifest V3
config.js                API endpoint and debug switch (development / production)
background/background.js service worker: context menu, permissions, API calls
content/content.js       capture bar and save card shown on the page
content/content.css
popup/                   API key and capture settings
scripts/release.mjs      production build, checks and store zip
```

No framework, no bundler and no runtime dependencies: what you read here is what runs.

## Build from source

Requirements: Node.js 20+ (only for the release script; the extension itself needs no build).

**Load it unpacked for development**

1. Clone the repository.
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and select the folder.
3. `config.js` is set to `development` and talks to `http://localhost:8000`. To use the real
   service, build the production copy below and load `build/` instead.

**Production build**

```bash
npm run release:check                        # production copy in build/, all checks, no zip
npm run release -- --version 26.12.1 --yes   # same, and zips release/hc-capture-intel-26.12.1.zip
```

The production copy switches `config.js` to `https://api.hellocyberlab.io`, turns debug
logging off and removes the localhost and `http://` host permissions. It refuses to build if
a local address, debug logging or a non-https permission would ship. Versions are `YY.M.N`
(year, month, release in that month).

## Contributing

Bug reports and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).
To report a security issue, read [SECURITY.md](SECURITY.md) and **don't** open a public issue.

## Related

- [attack-groups-enriched](https://github.com/hellocyberlab/attack-groups-enriched): attribution,
  motivations and targeting for every MITRE ATT&CK group (JSON, CSV, STIX 2.1)

## License

[MIT](LICENSE). The HC IntelLab name and logo are trademarks of HC IntelLab and aren't covered
by the license; forks must use their own name and icon. MITRE ATT&CK® is a registered
trademark of The MITRE Corporation.

---

<div align="center">

Part of **[HC IntelLab](https://hellocyberlab.io/?utm_source=github&utm_medium=readme&utm_campaign=hc-capture-intel)**,
the threat-intelligence notebook for analysts. Cloud or
[self-hosted](https://hellocyberlab.io/on-prem?utm_source=github&utm_medium=readme&utm_campaign=hc-capture-intel), free to start.

</div>
