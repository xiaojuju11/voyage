<div align="center">

# Travel Planner (行记)

**A WeChat Mini Program & zero-dependency Node.js travel planning system**

<p>
  <img src="https://img.shields.io/badge/WeChat_MiniProgram-v3.17.5-07C160?style=flat-square&logo=wechat&logoColor=white" alt="WeChat MiniProgram v3.17.5" />
  <img src="https://img.shields.io/badge/Node.js-%3E%3D22.5.0-339933?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js >= 22.5.0" />
  <img src="https://img.shields.io/badge/Dependencies-Zero_npm-566B3E?style=flat-square" alt="Zero npm dependencies" />
  <img src="https://img.shields.io/badge/Storage-node%3Asqlite-2F4E30?style=flat-square" alt="node:sqlite" />
  <img src="https://img.shields.io/badge/APIs-55_HTTP_Endpoints-3B6E52?style=flat-square" alt="55 HTTP Endpoints" />
  <img src="https://img.shields.io/badge/Unit_Tests-99_Passed-2EA043?style=flat-square" alt="99 Unit Tests Passed" />
</p>

<p>
  <a href="../README.md">简体中文</a> | <strong>English</strong>
</p>

</div>

---

## Features

| Module | Pages | Capabilities |
| :--- | :--- | :--- |
| **Trips & Timeline** | `index` / `trips` / `trip-detail` / `trip-edit` / `calendar` | Multi-trip management, daily itinerary timeline, stays, calendar view, and coordinate validation |
| **AI Planning & Assistant** | `ai-plan` / `assistant` | Structured multi-day plan drafts & trip Q&A with automatic fallback to curated city guides and rules |
| **Routes & Spots** | `route` / `favorites` / `spot-detail` | Amap proxy for driving/walking routes, geocoding, weather forecasts, and spot favorites |
| **Budget & Splitting** | `budget` / `expense-edit` / `settlement` | Budget overview, categorized expenses, equal/share/custom splits, payers, and debt settlement |
| **Checklists, Notes & Share** | `checklist` / `notes` / `share` / `share-poster` | One-tap packing templates, day-indexed notes, sanitized read-only share links, and pure-JS QR posters |

---

## Requirements

- **Node.js**: `>= 22.5.0` (uses built-in `node:sqlite`; **zero third-party npm dependencies** on the server)
- **WeChat DevTools**: Base library `3.17.5` recommended (preconfigured in [project.config.json](../project.config.json))

---

## Quick Start

### 1. Start the Backend Server

```powershell
cd server
node --no-warnings server.js
# or via npm script:
npm start
```

- Listens on `http://localhost:3000` by default (configurable via `PORT` in `server/.env`).
- Automatically initializes the SQLite database (`server/data/voyage.db`) on first boot and seeds public attraction spots. Personal trips start empty—create 1–2 sample trips in the Mini Program before a live demo.
- To reset the database inside `server/`, run `npm run init-db` (`node --no-warnings db.js --reset`).
- Verify server status:
  - Health check: `GET http://localhost:3000/api/health`
  - Readiness check: `GET http://localhost:3000/api/ready`

### 2. Environment Variables (Optional)

The backend runs out of the box with zero external configuration:

| Variable | Fallback Behavior When Unset |
| :--- | :--- |
| `WX_APPID` / `WX_APPSECRET` | Uses development mock login (`mock-dev-user`) |
| `AMAP_KEY` | Returns structured `503`/`502` errors so frontend widgets degrade gracefully |
| `LLM_API_KEY` | Falls back to built-in city guides and deterministic assistant rules |

To enable real WeChat login, Amap services, or an external LLM, copy [server/.env.example](../server/.env.example):

```powershell
Copy-Item server\.env.example server\.env
```

> `server/.env` is excluded by `.gitignore` and will not be committed.

### 3. Open in WeChat DevTools

1. Open **WeChat DevTools** -> **Import Project** and select the repository root (containing [project.config.json](../project.config.json)).
2. Under **Details -> Local Settings**, ensure **Does not verify valid domain names, web-view (business domain names), TLS versions and HTTPS certificates** is checked (`urlCheck: false` is preconfigured).
3. Ensure `USE_LOCAL = true` in [utils/api.js](../utils/api.js) (enabled by default). The simulator prioritizes `http://localhost:3000` / `http://127.0.0.1:3000`.

### 4. Real Device Preview (Same LAN)

1. Connect your phone and computer to the same Wi-Fi/LAN and allow port `3000` through your firewall.
2. Find your computer's local IPv4 address via `ipconfig`.
3. Create `utils/dev-host.local.js` (gitignored so personal LAN IPs are never committed):
   ```js
   module.exports = 'http://YOUR_LAN_IP:3000';
   ```
4. Click **Preview** in WeChat DevTools, scan the QR code on your phone, and enable Debug Mode from the top-right capsule menu.

---

## Project Structure

```text
travel-planner/
├── app.js / app.json / app.wxss   # Mini Program entry, 19 page routes, global theme styles
├── project.config.json            # DevTools settings & bundle ignore rules
├── custom-tab-bar/                # Custom 4-tab bottom navigation bar
├── components/                    # Shared components (empty, loading, page-head)
├── pages/                         # Main package: 4 Tab pages
├── subpages/                      # Subpackage: 15 secondary pages (preloaded)
├── styles/                        # Shared base styles & unified SVG icons
├── utils/                         # Request wrapper & host fallback (api.js), auth, nav guard, cache
├── server/                        # Zero-dep Node.js HTTP + node:sqlite backend & tests
└── docs/
    ├── README.en.md               # English documentation
    └── api.md                     # HTTP API reference (53 business + 2 system endpoints)
```

---

## Testing

### Run All Backend Unit Tests (99 assertions)

```powershell
Get-ChildItem server\*.test.js | Sort-Object Name | ForEach-Object { node --no-warnings $_.FullName }
```

### Run End-to-End Smoke Tests

Spawns an isolated server on port `3311` with a temporary SQLite database without touching development data:

```powershell
node --no-warnings server\run-smoke.js
```

> Note: When `AMAP_KEY` is configured, the live POI test in section `[12]` requires outbound access to Amap. In offline environments, Amap and LLM calls degrade via `502` / local rules while the live POI check reports the network failure.
