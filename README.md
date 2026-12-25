# PocketFun Public CI & Acceptance Dashboard

Public GitHub Actions orchestration and unified Acceptance Dashboard for `Lovappen/PocketFun`.

Live Dashboard: **https://lovappen.github.io/PocketFun-public-ci/**

## Acceptance Dashboard Structure

The GitHub Pages site serves a multi-page, data-driven acceptance portal split by game and business domain:

| Route | Scope |
| --- | --- |
| `/` | Project-wide Acceptance Overview (KPIs, Batch 0–3 progress, category & stage filters, UI freshness, blockers) |
| `/games/*/` | Dedicated per-game acceptance pages (14 total: 4 active `arena-3d`, `arena-2d`, `warofcyberspace`, `voltwing` + 10 roadmap placeholders `metaroom`, `scepter-garden`, `supply-depot`, `game-jump`, `game-parkour`, `toyc-rhythm`, `pose-gacha`, `foreplay-wheel`, `ncj-control`, `interactive-story`; legacy `/arena-compare/` redirects to `/games/arena-3d/`) |
| `/modules/app-shell/`, `/modules/tab-*/` | PocketFun SystemUI shell & five-tab navigation (`tab-devices`, `tab-square`, `tab-universe`, `tab-activity`, `tab-profile`) |
| `/modules/<feature>/` | Dedicated core business feature pages (12 total: `universal-controller`, `wave-square`, `meta-fire-spark`, `remote-interaction`, `ai-chat`, `cosmetic-mall`, `character-summon`, `meta-archive`, `power-rank`, `intelligence-agency`, `message-center`, `commerce-wallet`) |
| `/modules/syncdo/` | Desktop SyncDo workspace (macOS / Windows native Flutter host) |
| `/modules/foundation/`, `/modules/ota-auth/` | Non-UI engineering core: Guest Foundation SDK (107 modules), Flutter plugins, OHOS packages, signed OTA & shared auth |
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
