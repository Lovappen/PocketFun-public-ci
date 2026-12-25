# PocketFun Public CI & Acceptance Dashboard

Public GitHub Actions orchestration and unified Acceptance Dashboard for `Lovappen/PocketFun`.

Live Dashboard: **https://lovappen.github.io/PocketFun-public-ci/**

## Acceptance Dashboard Structure

The GitHub Pages site serves a multi-page, data-driven acceptance portal split by game and business domain:

| Route | Scope |
| --- | --- |
| `/` | Project-wide Acceptance Overview (KPIs, Batch 0–3 progress, module cards, UI freshness, blockers) |
| `/games/arena-3d/` | 3D Arena — All-platform showcase wall, Side-by-Side / Curtain Slider / Pixel Diff comparator & performance matrix (legacy `/arena-compare/` redirects here) |
| `/games/arena-2d/` | 2D Arena acceptance progress & cross-platform visual gallery |
| `/games/warofcyberspace/` | War of Cyberspace — UI captures, Ludus replay & chapter checklist |
| `/games/voltwing/` | VoltWing — acceptance status, UI captures & link to live sandbox |
| `/modules/app-shell/` | PocketFun SystemUI shell & five-tab navigation overview |
| `/modules/tab-devices/` | Devices Tab & 6-platform BLE conformance |
| `/modules/tab-square/` | Square Tab & Wave Square parity |
| `/modules/tab-universe/` | Universe Tab & multi-game catalog |
| `/modules/tab-activity/` | Activity Tab & H5 MessagePack bridge |
| `/modules/tab-profile/` | Profile Tab, account isolation & OTA UI |
| `/modules/syncdo/` | Desktop SyncDo workspace (macOS / Windows native Flutter host) |
| `/modules/foundation/` | Guest Foundation SDK (107 modules), Flutter plugins & OHOS packages (non-UI) |
| `/modules/ota-auth/` | Signed OTA updates & shared auth / dual-host SSO (non-UI) |
| `/demos/voltwing/` | Isolated 13-file VoltWing Web WASM playable sandbox (`?perf` diagnostics supported) |

## Workflows

| Workflow | Purpose |
| --- | --- |
| **Deploy Acceptance Dashboard** (`.github/workflows/deploy-dashboard.yml`) | Single unified GitHub Pages publisher (`concurrency: github-pages`). Combines `main` templates/manifests + orphan `pages-data` branch (CI screenshots, dynamic module overlays, VoltWing 13-file sandbox), runs strict allowlist validation (`scripts/validate-dashboard.mjs`), and deploys atomically with post-deploy integrity checks. |
| **Explore App UI & Publish Dashboard** (`.github/workflows/explore-and-publish.yml`) | Runs on GitHub-hosted `ubuntu-24.04` (manual dispatch or daily 02:00 UTC). Builds PocketFun Web bundles from an approved `main` commit, runs Playwright auto-exploration across all 5 SystemUI tabs and catalog games (plus native `run-full-probe.mjs` when present), validates sanitized screenshots, updates `pages-data`, and calls `deploy-dashboard.yml`. |
| **Sync Module Progress** (`.github/workflows/sync-module.yml`) | Updates any module's status, progress %, commit SHA, CI run ID, or banner on `pages-data` and triggers `deploy-dashboard.yml`. |
| **Deploy VoltWing Web demo** (`.github/workflows/pages.yml`) | Builds & verifies the 13-file VoltWing Web package (with optional WASM/host/Guest/flagship A/B benchmarks). On deploy, writes the verified 13-file bundle into `pages-data/demos/voltwing/` and invokes `deploy-dashboard.yml` without overwriting any other Dashboard page. |
| **PocketFun repository checks** (`.github/workflows/ci.yml`) | Parallel macOS, Windows, and Ubuntu repository checks for approved PocketFun `main` commits. |

## Security & Zero-Leak Boundaries

- Private source code, credentials, raw browser logs, and intermediate build artifacts stay strictly inside ephemeral GitHub-hosted runners and are never committed or uploaded as public artifacts/cache.
- Only allowlisted JSON metadata, bounded numeric metrics, and sanitized synthetic-account UI screenshots (verified PNG/WebP headers) enter `pages-data` and GitHub Pages.
- Binary screenshots and the VoltWing demo bundle are stored on the single-commit orphan branch `pages-data` so `main` stays lightweight and free of binary history bloat.
