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
- Only allowlisted metadata, bounded metrics, and sanitized media enter `pages-data` and GitHub Pages. Ordinary snapshots use PNG or WebP. The Arena action gallery also accepts reviewed silent MP4 clips through its dedicated importer.
- Binary screenshots and the VoltWing demo bundle are stored on the single-commit orphan branch `pages-data` so `main` stays lightweight and free of binary history bloat.

### Arena 3D action gallery

The Arena module displays a separate capture set alongside the historical platform comparison. Each of the six characters has six standard actions with a loop and a trigger, for 72 entries. Kitsune, Queena, and Stella each add rear, face-to-face, and upper postures at four levels, with one loop and two triggers per level, for another 108 entries. Each of the 180 entries pairs a 540 × 960 PNG with a silent 360 × 640 H.264 MP4 up to 8.5 seconds. The gallery shows the source SHA and capture run and identifies the capture renderer. Existing manifests omit the renderer field for ThreeRT CPU captures. WGPU captures use Vulkan software rendering and retain the scene background.

On an approved hosted runner, confirm the capture run and attempt succeeded for the designated source SHA. Review the 360 media files for publication and pass only those files to the importer. Each filename is an action ID without a run prefix. The importer writes `data/arena-actions.json` and adds the run prefix to published media paths.

Run `arena-gallery-check.yml` in `Lovappen/tryjoy-public-ci` before publication. Supply the reviewed dashboard SHA, capture source SHA, run ID, attempt and `capture_sha256` as 64 lowercase hexadecimal characters from the reviewed ZIP. The hosted check confirms that the full capture completed and verifies both the asset digest and the downloaded bytes. Publish those same reviewed files. Keep the six platform snapshots paired with their original capture run when importing exploration results.

```sh
node scripts/ingest-arena-actions.mjs --source "$CAPTURES" --pages-data "$PAGES_DATA" \
  --source-sha "$SOURCE_SHA" --run-id "$RUN_ID" --attempt "$RUN_ATTEMPT" --captured-at "$CAPTURED_AT"
node scripts/assemble-site.mjs --pages-data "$PAGES_DATA" --out "$SITE"
node scripts/validate-dashboard.mjs --site "$SITE"
node scripts/smoke-arena-gallery.mjs "$SITE" /absolute/path/to/node_modules/playwright/index.mjs
```

For a reviewed WGPU capture, add `--renderer wgpu` to the importer command. Omit the flag for a CPU capture.

The importer uses `ffprobe` to verify video metadata and `ffmpeg` to decode each complete PNG and every frame of each MP4. A malformed, truncated, or empty file prevents ingestion. Dashboard assembly and validation check the gallery manifest, media references, signatures, PNG dimensions, and byte limits without a decoder dependency. Ordinary exploration continues to use the existing per-module snapshots.

An optional `data/arena-scene-comparison.json` in pages-data adds a paired player to Luna `s4-0`. Set `galleryRunId` and `galleryAttempt` to the current action gallery metadata. Set `threeStartMs` to the start offset in the original ThreeRT gallery MP4 and `durationMs` to the length of the aligned segment. The required `scene` and optional `three` objects each contain `sourceSha`, `runId`, `attempt`, and `startMs`. Use strings for run IDs and attempts, and integer milliseconds for offsets and duration.

Stage each reviewed rendition at `media/arena-3d/<sha12>-<runId>-<attempt>-luna-s4-0-<suffix>.mp4`, using `flutter-scene` for `scene` and `threert-sdk` for `three`. Review the same Luna action and animation interval in all clips, including any playback-speed conversion. Before staging, use the same hosted metadata and full-frame decode checks as gallery ingestion. Each file must contain only one H.264 yuv420p video stream at 360×640, last no more than 8.5 seconds, include the configured interval, and fit within 4 MiB. When replacing the underlying gallery run, remove the old comparison config and its MP4s or stage a newly reviewed alignment.

The smoke check serves the site under its GitHub Pages path on loopback and exercises overview and module navigation, mobile and desktop layouts, deep links, on-demand loading, and H.264 playback. If Playwright Chromium lacks H.264, the smoke verifies the MP4 range response and exits 87. Retry with `ARENA_CHROME_EXECUTABLE` set to the absolute path of the pinned Chrome for Testing binary to verify playback.

#### Refresh the six-platform comparison

Use the existing `pages-data/modules/arena-3d.json` overlay and `pages-data/media/arena-3d/` directory. Confirm the Web, iOS, macOS, Android, Windows, and Linux jobs succeeded in the same Arena matrix run and attempt for the gallery source SHA. Review both PNG frames per platform and include only allowlisted metrics. Preserve the matrix prefix `<sha12>-<runId>-<attempt>-<platform>` on the PNG names. Add six unique snapshot records with their original capture time and source and update each platform's `latestSnapshotId`. Set `defaultLeft` and `defaultRight` to two records from that matrix. Existing overlay records and the baseline comparison history in `data/modules/arena-3d.json` are retained by assembly. Run the same assembly, validation, and smoke checks before publishing.
