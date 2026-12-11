# CaseTrack

A Chrome / Edge (Manifest V3) browser extension for tracking support cases. Everything is stored locally in your browser with `chrome.storage.local` — nothing is sent anywhere.

## Install (load unpacked)

**Chrome**
1. Open `chrome://extensions`
2. Turn on **Developer mode** (top right)
3. Click **Load unpacked** and select this folder

**Edge**
1. Open `edge://extensions`
2. Turn on **Developer mode** (left)
3. Click **Load unpacked** and select this folder

Pin CaseTrack to the toolbar, then click the icon. CaseTrack opens in its own window (460 × 680, resizable) instead of a small dropdown under the toolbar. Every click opens a new window, so you can keep several open side by side; a save in one window shows up in the others.

If you already had the extension loaded, click **Reload** on its card in `chrome://extensions` / `edge://extensions` after updating the files.

## What it does

Each case stores: **Case Number**, **Status** (Open / In Progress / Resolved), **Issue Description**, **External Article**, **Internal Article**, **Final Resolution**, and **Tags**. Every field can be edited at any time.

- **Instant search** — filters as you type across every field (case number, status, description, both articles, resolution, tags). Press `/` to jump to the search box.
- **Clickable tag filters** — click any tag chip (in the filter bar, on a card, or on a case) to show only cases with that tag. Status pills work the same way. Click again to clear.
- **Similar past cases** — while you type a new issue, matching earlier cases appear right under the description with a match score; the same list appears when you open a case. Click one to read it — your draft stays filled in when you go back.
- **Export / Import** — Export downloads all cases as a JSON file. Import merges a JSON file: cases with a new case number are added, cases whose number already exists are updated.
- If you leave the Case Number blank, one is generated for you (e.g. `CT-1A2B3C`).

## Export / import format

A JSON array of case objects (an object with a `cases` array also works). Only `caseNumber` is required; tags may be an array or a comma-separated string.

```json
[
  {
    "caseNumber": "1001",
    "status": "Resolved",
    "issueDescription": "Customer cannot reset password",
    "externalArticle": "https://example.com/kb/password-reset",
    "internalArticle": "Reset flow runbook",
    "finalResolution": "Sent a manual reset link",
    "tags": ["password", "login"]
  }
]
```

## Files

| File | Purpose |
| --- | --- |
| `manifest.json` | Manifest V3 definition |
| `background.js` | Service worker: opens a new CaseTrack window on every toolbar-icon click |
| `popup.html` | Window markup (list, form, detail views) |
| `styles.css` | Dark theme |
| `popup.js` | Storage, search, filters, similar-case detection, import/export, sync between windows |
| `icons/` | 16 / 48 / 128 px extension icons |
| `tools/make_icons.py` | Regenerates the icons (needs Pillow): `python3 tools/make_icons.py` from the repo root |

## Notes

- Data lives in this browser profile only. Use **Export** for backups or to move cases to another machine.
- Removing the extension deletes its local data, so export first.
