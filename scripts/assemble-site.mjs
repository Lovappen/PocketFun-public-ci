#!/usr/bin/env node
/**
 * Deterministic static site assembler for the PocketFun Acceptance Dashboard.
 *
 * Combines:
 * - `dashboard/` frontend shell & shared ES modules (from `main`)
 * - `data/registry.json` + `data/modules/*.json` base manifests (from `main`)
 * - Optional `--pages-data <dir>` (from `pages-data` orphan branch: dynamic CI
 *   module snapshots, media/<moduleId>/* screenshots, and demos/voltwing/*)
 * - Legacy `arena-compare/images/*.png` fallback (copied into media/arena-3d/)
 *
 * Outputs a self-contained static site directory ready for `actions/upload-pages-artifact`,
 * including auto-generated per-module HTML pages and aggregated `data/overview.json`.
 */

import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

import { ARENA_ACTION_MANIFEST, ARENA_SCENE_COMPARISON, arenaActions, arenaSceneComparison } from "../dashboard/shared/arena-actions.js";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = resolve(SCRIPT_DIR, "..");
const SAFE_MEDIA_RE = /^media\/[a-z0-9-]+\/[A-Za-z0-9._-]+\.(png|webp)$/;
const VOLTWING_FILES = [
  "app.pak",
  "app.qjbc",
  "assets/audio/cutin-freya-freeze.mp3",
  "assets/audio/cutin-freya-hole.mp3",
  "assets/audio/cutin-freya-skill.mp3",
  "assets/audio/cutin-meta-freeze.mp3",
  "assets/audio/cutin-meta-hole.mp3",
  "assets/audio/cutin-meta-skill.mp3",
  "engine/pocketjs.wasm",
  "index.html",
  "pocket-render-worker.js",
  "pocket-web.js",
  "pocket.config.json",
];

function parseArgs(argv) {
  const opts = {
    repoRoot: DEFAULT_REPO_ROOT,
    pagesData: null,
    outDir: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--repo-root" && argv[i + 1]) opts.repoRoot = resolve(argv[++i]);
    else if (a === "--pages-data" && argv[i + 1]) opts.pagesData = resolve(argv[++i]);
    else if (a === "--out" && argv[i + 1]) opts.outDir = resolve(argv[++i]);
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!opts.outDir) throw new Error("Pass --out <dir>");
  return opts;
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function isExploreSnapshot(snap) {
  return typeof snap?.id === "string" && snap.id.startsWith("web-explore-");
}

function mergePlatforms(basePlatforms = [], dynPlatforms = [], snapById = new Map(), dynIsNewer = true) {
  if (!dynPlatforms.length) return basePlatforms;
  const map = new Map();
  for (const p of basePlatforms) map.set(p.platform, { ...p });
  for (const p of dynPlatforms) {
    const prev = map.get(p.platform);
    if (!prev) {
      map.set(p.platform, { ...p });
      continue;
    }
    const prevSnap = prev.latestSnapshotId ? snapById.get(prev.latestSnapshotId) : null;
    const nextSnap = p.latestSnapshotId ? snapById.get(p.latestSnapshotId) : null;
    // Preserve curated metric-bearing platform records against unmeasured web-explore overlays
    if (prevSnap && !isExploreSnapshot(prevSnap) && prevSnap.metrics && nextSnap && isExploreSnapshot(nextSnap) && !nextSnap.metrics) {
      map.set(p.platform, { ...p, ...prev });
      continue;
    }
    if (prevSnap && nextSnap) {
      const prevTime = String(prevSnap.capturedAt || "");
      const nextTime = String(nextSnap.capturedAt || "");
      if (prevTime > nextTime) {
        map.set(p.platform, { ...p, ...prev });
      } else if (nextTime > prevTime) {
        map.set(p.platform, { ...prev, ...p });
      } else {
        map.set(p.platform, dynIsNewer ? { ...prev, ...p } : { ...p, ...prev });
      }
    } else if (prevSnap && !nextSnap) {
      map.set(p.platform, { ...p, ...prev });
    } else if (!prevSnap && nextSnap) {
      map.set(p.platform, { ...prev, ...p });
    } else {
      map.set(p.platform, dynIsNewer ? { ...prev, ...p } : { ...p, ...prev });
    }
  }
  return [...map.values()];
}

function mergeSnapshots(baseSnaps = [], dynSnaps = []) {
  if (!dynSnaps.length) return baseSnaps;
  const byId = new Map();
  // Dynamic (newer CI) snapshots take precedence on identical IDs
  for (const s of dynSnaps) byId.set(s.id, s);
  for (const s of baseSnaps) {
    if (!byId.has(s.id)) byId.set(s.id, s);
  }
  return [...byId.values()].sort((a, b) => String(b.capturedAt || "").localeCompare(String(a.capturedAt || "")));
}

function mergeModuleData(baseMod, dynMod) {
  const merged = { ...baseMod };
  if (baseMod.id === "arena-3d" && (!merged.summary || !String(merged.summary).trim()) && baseMod.description) {
    merged.summary = baseMod.description;
  }
  if (!dynMod) return merged;

  const dynIsNewer = !baseMod.updatedAt || String(dynMod.updatedAt || "") >= String(baseMod.updatedAt);

  // Merge snapshots & platforms dynamically produced by CI, preferring newer capturedAt per platform
  merged.snapshots = mergeSnapshots(baseMod.snapshots || [], dynMod.snapshots || []);
  const snapById = new Map(merged.snapshots.map(s => [s.id, s]));
  merged.platforms = mergePlatforms(baseMod.platforms || [], dynMod.platforms || [], snapById, dynIsNewer);

  if (dynMod.sceneLabels && typeof dynMod.sceneLabels === "object") {
    merged.sceneLabels = { ...(baseMod.sceneLabels || {}), ...dynMod.sceneLabels };
  }
  if (dynMod.exploration) merged.exploration = dynMod.exploration;
  if (dynMod.defaultLeft && (dynIsNewer || !baseMod.defaultLeft)) merged.defaultLeft = dynMod.defaultLeft;
  if (dynMod.defaultRight && (dynIsNewer || !baseMod.defaultRight)) merged.defaultRight = dynMod.defaultRight;
  if (dynIsNewer) {
    for (const key of ["banner", "latestCommit", "latestRunId"]) {
      if (dynMod[key]) merged[key] = dynMod[key];
    }
    if (baseMod.id === "arena-3d" && typeof dynMod.summary === "string" && dynMod.summary.trim()) {
      merged.summary = dynMod.summary;
    }
  }
  if (dynMod.updatedAt && String(dynMod.updatedAt) > String(baseMod.updatedAt || "")) {
    merged.updatedAt = dynMod.updatedAt;
  }
  if (Array.isArray(dynMod.highlights) && dynMod.highlights.length > 0) {
    merged.highlights = dynMod.highlights;
  }
  if (typeof dynMod.progress === "number" && dynMod.overrideStatus && dynIsNewer) {
    merged.progress = dynMod.progress;
  }
  if (dynMod.status && dynMod.overrideStatus && dynIsNewer) {
    merged.status = dynMod.status;
  }

  return merged;
}

function sameSourceCommit(a, b) {
  if (![a, b].every(sha => typeof sha === "string" && /^[a-f0-9]{8,40}$/.test(sha))) return false;
  return a.startsWith(b) || b.startsWith(a);
}

function reconcileArenaSnapshots(mod) {
  const snapshots = mod.snapshots;
  mod.platforms = (mod.platforms ?? []).map(platform => {
    const allMatches = snapshots.filter(snapshot => snapshot.platform === platform.platform);
    const curatedMatches = allMatches.filter(snapshot => !isExploreSnapshot(snapshot));
    const matches = curatedMatches.length ? curatedMatches : allMatches;
    const pinned = matches.find(item => item.id === platform.latestSnapshotId);
    const newest = matches[0];
    const snapshot =
      pinned && newest && String(newest.capturedAt || "") > String(pinned.capturedAt || "")
        ? newest
        : (pinned ?? newest);
    if (snapshot) {
      return {
        ...platform,
        status: "ready",
        statusLabel: "已采集",
        latestSnapshotId: snapshot.id,
        commit: snapshot.commit ?? null,
        runId: snapshot.runId ?? null,
        renderer: snapshot.renderer ?? null,
        gpuAccelerated: snapshot.gpuAccelerated ?? null,
        environment: snapshot.environment ?? null,
        metrics: snapshot.metrics ?? null,
      };
    }
    return {
      ...platform,
      status: "pending",
      statusLabel: platform.status === "pending" ? platform.statusLabel : "待采集",
      latestSnapshotId: null,
      commit: null,
      runId: null,
      renderer: null,
      gpuAccelerated: null,
      environment: null,
      metrics: null,
    };
  });

  const readyLatest = (mod.platforms ?? [])
    .filter(p => p.status === "ready" && p.latestSnapshotId)
    .map(p => snapshots.find(s => s.id === p.latestSnapshotId))
    .filter(Boolean);

  if (!snapshots.some(snapshot => snapshot.id === mod.defaultLeft)) {
    mod.defaultLeft = (readyLatest.find(s => s.platform === "web") ?? snapshots.find(s => s.platform === "web") ?? snapshots[0])?.id ?? null;
  }
  const leftSnap = snapshots.find(snapshot => snapshot.id === mod.defaultLeft);
  const rightSnap = snapshots.find(snapshot => snapshot.id === mod.defaultRight);
  const samePlatformCollision = Boolean(
    leftSnap && rightSnap && leftSnap.platform === rightSnap.platform &&
    readyLatest.some(s => s.platform !== leftSnap.platform),
  );
  if (!rightSnap || rightSnap.id === mod.defaultLeft || samePlatformCollision) {
    const others = readyLatest.filter(s => s.id !== mod.defaultLeft && s.platform !== leftSnap?.platform);
    const fallbackOthers = snapshots.filter(s => s.id !== mod.defaultLeft);
    mod.defaultRight = (
      others.find(s => s.platform === "ios" && s.gpuAccelerated) ??
      others.find(s => s.platform === "macos" && s.gpuAccelerated) ??
      others.find(s => s.gpuAccelerated) ??
      others[0] ??
      fallbackOthers.find(s => s.platform !== leftSnap?.platform) ??
      fallbackOthers[0]
    )?.id ?? null;
  }
}

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function copyMediaDir(srcDir, dstDir) {
  if (!existsSync(srcDir)) return 0;
  mkdirSync(dstDir, { recursive: true });
  let count = 0;
  for (const name of readdirSync(srcDir)) {
    const src = join(srcDir, name);
    const dst = join(dstDir, name);
    const st = lstatSync(src);
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) {
      count += copyMediaDir(src, dst);
    } else if (st.isFile() && /\.(png|webp)$/i.test(name)) {
      cpSync(src, dst);
      count++;
    }
  }
  return count;
}

function pruneUnreferencedMedia(outDir, referencedRelPaths) {
  const mediaRoot = join(outDir, "media");
  if (!existsSync(mediaRoot)) return;
  const walk = (dir, relPrefix) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      const rel = `${relPrefix}/${name}`;
      const st = lstatSync(full);
      if (st.isSymbolicLink()) {
        rmSync(full, { force: true });
      } else if (st.isDirectory()) {
        walk(full, rel);
      } else if (!referencedRelPaths.has(rel)) {
        rmSync(full, { force: true });
      }
    }
  };
  walk(mediaRoot, "media");
}

function pickPreviewImage(mod) {
  const snaps = Array.isArray(mod.snapshots) ? mod.snapshots : [];
  if (!snaps.length) return null;
  const preferred =
    snaps.find((s) => s.id === mod.defaultRight) ||
    snaps.find((s) => s.id === mod.defaultLeft) ||
    snaps[0];
  const frames = preferred?.frames || {};
  const firstFrame = Object.values(frames)[0];
  return typeof firstFrame === "string" ? firstFrame : null;
}

// Keep the viewer on the Pages origin. Verify the public npm release before
// extracting the modules it imports, without installation or lifecycle scripts.
function stageThree(outDir) {
  const version = "0.180.0";
  const sha512 = "o+qycAMZrh+TsE01GqWUxUIKR1AL0S8pq7zDkYOQw8GqfX8b8VoCKYUoHbhiX5j+7hr8XsuHDVU6+gkQJQKg9w==";
  const archive = execFileSync("curl", [
    "--disable", "--fail", "--silent", "--show-error", "--proto", "=https",
    "--retry", "2", "--max-time", "60", "--max-filesize", "16777216",
    `https://registry.npmjs.org/three/-/three-${version}.tgz`,
  ], { maxBuffer: 16777216, timeout: 190000 });
  if (createHash("sha512").update(archive).digest("base64") !== sha512) {
    throw new Error("Unexpected Three.js release digest");
  }
  const target = join(outDir, "shared/three-r180");
  mkdirSync(target, { recursive: true });
  execFileSync("tar", ["-xzf", "-", "--strip-components=1",
    "--no-same-owner", "--no-same-permissions",
    "package/LICENSE", "package/build/three.core.js", "package/build/three.module.js",
    "package/examples/jsm/loaders/GLTFLoader.js", "package/examples/jsm/utils/BufferGeometryUtils.js",
    "package/examples/jsm/controls/OrbitControls.js", "package/examples/jsm/environments/RoomEnvironment.js",
  ], { cwd: target, input: archive, timeout: 20000 });
}

function enrichPageStateInventory(invMod, snapshots = [], { hasPagesData = false } = {}) {
  if (!invMod || typeof invMod !== "object") return null;

  const liveFrameByStateKey = new Map();
  // Prefer curated multi-platform benchmark snapshots over web-explore overlays when
  // both provide the same stateKey (e.g. arena-3d/arena-2d scene1/scene2), while still
  // harvesting additive overlay states (arena3d_*, arena2d_*) from web-explore-*.
  const orderedSnapshots = [
    ...snapshots.filter((s) => !isExploreSnapshot(s)),
    ...snapshots.filter((s) => isExploreSnapshot(s)),
  ];
  for (const snap of orderedSnapshots) {
    const frames = snap?.frames || {};
    for (const [stateKey, relPath] of Object.entries(frames)) {
      if (typeof relPath !== "string" || !relPath) continue;
      if (!liveFrameByStateKey.has(stateKey)) {
        liveFrameByStateKey.set(stateKey, {
          stateKey,
          image: relPath,
          snapshotId: snap.id || null,
          snapshotLabel: snap.label || snap.id || null,
          platform: snap.platform || null,
          capturedAt: snap.capturedAt || null,
          commit: snap.commit || null,
        });
      }
    }
  }

  let requiredStateCount = 0;
  let capturedStateCount = 0;
  let missingP0Count = 0;
  const liveCapturedStates = [];
  const missingStates = [];
  const pages = [];

  for (const page of invMod.pages || []) {
    let pageRequired = 0;
    let pageCaptured = 0;
    let pageMissingP0 = 0;
    const states = [];

    for (const st of page.requiredStates || []) {
      const liveFrame = liveFrameByStateKey.get(st.stateKey) || null;
      const liveCaptured = Boolean(liveFrame);
      const captured = hasPagesData ? liveCaptured : (liveCaptured || Boolean(st.currentlyCaptured));

      requiredStateCount++;
      pageRequired++;
      if (liveCaptured) liveCapturedStates.push(st.stateKey);
      if (captured) {
        capturedStateCount++;
        pageCaptured++;
      } else {
        if (String(st.priority || "").toLowerCase() === "p0") {
          missingP0Count++;
          pageMissingP0++;
        }
        missingStates.push({
          stateKey: st.stateKey,
          label: st.label,
          pageId: page.pageId,
          pageTitle: page.title,
          kind: page.kind,
          priority: st.priority,
        });
      }

      states.push({
        stateKey: st.stateKey,
        label: st.label,
        priority: st.priority,
        currentlyCaptured: Boolean(st.currentlyCaptured),
        captured,
        liveCaptured,
        image: liveFrame ? liveFrame.image : null,
        snapshotId: liveFrame ? liveFrame.snapshotId : null,
        snapshotLabel: liveFrame ? liveFrame.snapshotLabel : null,
        platform: liveFrame ? liveFrame.platform : null,
        capturedAt: liveFrame ? liveFrame.capturedAt : null,
        commit: liveFrame ? liveFrame.commit : null,
      });
    }

    pages.push({
      pageId: page.pageId,
      title: page.title,
      kind: page.kind,
      funappParityTarget: page.funappParityTarget,
      requiredStateCount: pageRequired,
      capturedStateCount: pageCaptured,
      missingP0Count: pageMissingP0,
      states,
    });
  }

  const missingStateCount = requiredStateCount - capturedStateCount;
  const pageAlignmentPct = invMod.funappPageCount > 0
    ? Math.min(100, Math.round((invMod.pocketfunPageCount / invMod.funappPageCount) * 100))
    : 100;
  const stateCoveragePct = requiredStateCount > 0
    ? Math.round((capturedStateCount / requiredStateCount) * 100)
    : 100;

  return {
    funappModule: invMod.funappModule,
    funappPageCount: invMod.funappPageCount,
    pocketfunPageCount: invMod.pocketfunPageCount,
    pageAlignmentPct,
    uiParityStatus: invMod.uiParityStatus,
    parityGaps: Array.isArray(invMod.parityGaps) ? [...invMod.parityGaps] : [],
    requiredStateCount,
    capturedStateCount,
    missingStateCount,
    missingP0Count,
    stateCoveragePct,
    liveCapturedStates,
    missingStates,
    pages,
  };
}

const QA_CATEGORY_PRIORITY = {
  "app-tab": 0,
  feature: 1,
  workspace: 2,
  game: 3,
};

function computeQaSummaryFromAudits(sceneAudits) {
  if (!sceneAudits || typeof sceneAudits !== "object" || Array.isArray(sceneAudits)) {
    return null;
  }
  const entries = Object.values(sceneAudits).filter((a) => a && typeof a === "object" && !Array.isArray(a));
  const totalScenes = entries.length;
  if (totalScenes === 0) return null;
  let passedScenes = 0;
  let edgeBleedCount = 0;
  let dirtyTextCount = 0;
  let narrowOverflowCount = 0;
  for (const a of entries) {
    if (a.passed === true) passedScenes++;
    if (a.edgeBleedDetected === true) edgeBleedCount++;
    if (Number.isInteger(a.dirtyCount) && a.dirtyCount > 0) dirtyTextCount += a.dirtyCount;
    if (a.narrowViewportSafe === false) narrowOverflowCount++;
  }
  const failedScenes = totalScenes - passedScenes;
  return {
    totalScenes,
    passedScenes,
    failedScenes,
    edgeBleedCount,
    dirtyTextCount,
    narrowOverflowCount,
    qaPassRate: Math.round((passedScenes / totalScenes) * 100),
  };
}

function resolveModuleQaSummary(mod) {
  const raw = mod?.exploration?.qaSummary;
  if (raw && typeof raw === "object" && !Array.isArray(raw) && Number.isInteger(raw.totalScenes) && raw.totalScenes > 0) {
    const totalScenes = raw.totalScenes;
    const passedScenes = Math.min(totalScenes, Number.isInteger(raw.passedScenes) && raw.passedScenes >= 0 ? raw.passedScenes : 0);
    const failedScenes = totalScenes - passedScenes;
    const edgeBleedCount = Math.min(totalScenes, Number.isInteger(raw.edgeBleedCount) && raw.edgeBleedCount >= 0 ? raw.edgeBleedCount : 0);
    const dirtyTextCount = Number.isInteger(raw.dirtyTextCount) && raw.dirtyTextCount >= 0 ? raw.dirtyTextCount : 0;
    const narrowOverflowCount = Math.min(totalScenes, Number.isInteger(raw.narrowOverflowCount) && raw.narrowOverflowCount >= 0 ? raw.narrowOverflowCount : 0);
    return {
      totalScenes,
      passedScenes,
      failedScenes,
      edgeBleedCount,
      dirtyTextCount,
      narrowOverflowCount,
      qaPassRate: Math.round((passedScenes / totalScenes) * 100),
    };
  }
  for (const snap of mod?.snapshots || []) {
    const computed = computeQaSummaryFromAudits(snap?.sceneAudits);
    if (computed) return computed;
  }
  return null;
}

function computeReadinessGrade({
  p0CoveragePct,
  stateCoveragePct,
  pageAlignmentPct,
  visualQaPassRate = null,
  uiParityStatus = null,
  errorCount = 0,
}) {
  const hasVisual = typeof visualQaPassRate === "number" && Number.isFinite(visualQaPassRate);
  const visualOk = (!hasVisual || visualQaPassRate >= 95) && errorCount === 0;
  const visualAcceptable = !hasVisual || visualQaPassRate >= 80;
  const visualNotBroken = !hasVisual || visualQaPassRate >= 50;

  if (
    p0CoveragePct >= 95 &&
    stateCoveragePct >= 85 &&
    pageAlignmentPct >= 90 &&
    visualOk &&
    (uiParityStatus === null || uiParityStatus === "aligned")
  ) {
    return "A";
  }
  if (
    p0CoveragePct >= 80 &&
    stateCoveragePct >= 60 &&
    pageAlignmentPct >= 70 &&
    visualAcceptable &&
    (uiParityStatus === null || uiParityStatus !== "wireframe")
  ) {
    return "B";
  }
  if ((p0CoveragePct >= 40 || stateCoveragePct >= 40) && visualNotBroken) {
    return "C";
  }
  return "D";
}

function buildModuleQaGate(mod, pageStateInventory, { moduleName } = {}) {
  if (!pageStateInventory || typeof pageStateInventory !== "object") return null;

  let p0RequiredCount = 0;
  let p0CapturedCount = 0;
  const missingP0Report = [];
  const resolvedModuleName = String(moduleName || mod.shortTitle || mod.title || mod.id);

  for (const page of pageStateInventory.pages || []) {
    for (const st of page.states || []) {
      const isP0 = String(st.priority || "").toLowerCase() === "p0";
      if (!isP0) continue;
      p0RequiredCount++;
      if (st.captured) {
        p0CapturedCount++;
      } else {
        missingP0Report.push({
          moduleId: mod.id,
          moduleName: resolvedModuleName,
          pageId: page.pageId,
          pageName: page.title || page.name || page.pageId,
          stateKey: st.stateKey,
          label: st.label || st.stateKey,
        });
      }
    }
  }

  const missingP0Count = p0RequiredCount - p0CapturedCount;
  const p0CoveragePct = p0RequiredCount > 0 ? Math.round((p0CapturedCount / p0RequiredCount) * 100) : 100;
  const stateCoveragePct = pageStateInventory.stateCoveragePct;
  const pageAlignmentPct = pageStateInventory.pageAlignmentPct;

  const qaSum = resolveModuleQaSummary(mod);
  const auditedScenes = qaSum ? qaSum.totalScenes : 0;
  const passedScenes = qaSum ? qaSum.passedScenes : 0;
  const failedScenes = qaSum ? qaSum.failedScenes : 0;
  const edgeBleedCount = qaSum ? qaSum.edgeBleedCount : 0;
  const dirtyTextCount = qaSum ? qaSum.dirtyTextCount : 0;
  const narrowOverflowCount = qaSum ? qaSum.narrowOverflowCount : 0;
  const visualQaPassRate = auditedScenes > 0 ? Math.round((passedScenes / auditedScenes) * 100) : null;
  const errorCount =
    Number.isInteger(mod?.exploration?.errorCount) && mod.exploration.errorCount >= 0
      ? mod.exploration.errorCount
      : failedScenes;

  const readinessGrade = computeReadinessGrade({
    p0CoveragePct,
    stateCoveragePct,
    pageAlignmentPct,
    visualQaPassRate,
    uiParityStatus: pageStateInventory.uiParityStatus || null,
    errorCount,
  });

  return {
    stateCoveragePct,
    p0CoveragePct,
    pageAlignmentPct,
    visualQaPassRate,
    readinessGrade,
    p0RequiredCount,
    p0CapturedCount,
    missingP0Count,
    auditedScenes,
    passedScenes,
    failedScenes,
    edgeBleedCount,
    dirtyTextCount,
    narrowOverflowCount,
    errorCount,
    missingP0Report,
  };
}

function buildOverviewQaGate(uiModuleEntries = []) {
  let totalFunAppPages = 0;
  let totalPocketFunPages = 0;
  let totalRequiredStates = 0;
  let totalCapturedStates = 0;
  let p0RequiredCount = 0;
  let p0CapturedCount = 0;
  let auditedScenes = 0;
  let passedScenes = 0;
  let failedScenes = 0;
  let edgeBleedCount = 0;
  let dirtyTextCount = 0;
  let narrowOverflowCount = 0;
  let errorCount = 0;
  const gradeBreakdown = { A: 0, B: 0, C: 0, D: 0 };

  const gapBuckets = [];
  for (const entry of uiModuleEntries) {
    const psi = entry?.pageStateInventory;
    const qg = entry?.qaGate;
    if (!psi || !qg) continue;
    totalFunAppPages += psi.funappPageCount;
    totalPocketFunPages += psi.pocketfunPageCount;
    totalRequiredStates += psi.requiredStateCount;
    totalCapturedStates += psi.capturedStateCount;
    p0RequiredCount += qg.p0RequiredCount;
    p0CapturedCount += qg.p0CapturedCount;
    auditedScenes += qg.auditedScenes;
    passedScenes += qg.passedScenes;
    failedScenes += qg.failedScenes;
    edgeBleedCount += qg.edgeBleedCount;
    dirtyTextCount += qg.dirtyTextCount;
    narrowOverflowCount += qg.narrowOverflowCount;
    errorCount += qg.errorCount;
    if (Object.hasOwn(gradeBreakdown, qg.readinessGrade)) {
      gradeBreakdown[qg.readinessGrade]++;
    }
    if (Array.isArray(qg.missingP0Report) && qg.missingP0Report.length > 0) {
      gapBuckets.push({
        id: entry.id,
        categoryRank: QA_CATEGORY_PRIORITY[entry.category] ?? 99,
        missingP0Count: qg.missingP0Count,
        items: qg.missingP0Report,
      });
    }
  }

  gapBuckets.sort((a, b) => {
    if (a.categoryRank !== b.categoryRank) return a.categoryRank - b.categoryRank;
    if (b.missingP0Count !== a.missingP0Count) return b.missingP0Count - a.missingP0Count;
    return String(a.id).localeCompare(String(b.id));
  });

  const missingP0Report = gapBuckets.flatMap((b) => b.items);
  const missingP0Count = p0RequiredCount - p0CapturedCount;
  const stateCoveragePct = totalRequiredStates > 0 ? Math.round((totalCapturedStates / totalRequiredStates) * 100) : 100;
  const p0CoveragePct = p0RequiredCount > 0 ? Math.round((p0CapturedCount / p0RequiredCount) * 100) : 100;
  const pageAlignmentPct = totalFunAppPages > 0 ? Math.min(100, Math.round((totalPocketFunPages / totalFunAppPages) * 100)) : 100;
  const visualQaPassRate = auditedScenes > 0 ? Math.round((passedScenes / auditedScenes) * 100) : null;
  const readinessGrade = computeReadinessGrade({
    p0CoveragePct,
    stateCoveragePct,
    pageAlignmentPct,
    visualQaPassRate,
    uiParityStatus: null,
    errorCount,
  });

  return {
    stateCoveragePct,
    p0CoveragePct,
    pageAlignmentPct,
    visualQaPassRate,
    readinessGrade,
    p0RequiredCount,
    p0CapturedCount,
    missingP0Count,
    auditedScenes,
    passedScenes,
    failedScenes,
    edgeBleedCount,
    dirtyTextCount,
    narrowOverflowCount,
    errorCount,
    gradeBreakdown,
    missingP0Report,
  };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const { repoRoot, pagesData, outDir } = opts;

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  // 1. Copy shared frontend shell
  cpSync(join(repoRoot, "dashboard/shared"), join(outDir, "shared"), { recursive: true });
  stageThree(outDir);
  cpSync(join(repoRoot, "dashboard/index.html"), join(outDir, "index.html"));
  if (existsSync(join(repoRoot, "dashboard/arena-compare/index.html"))) {
    mkdirSync(join(outDir, "arena-compare"), { recursive: true });
    cpSync(join(repoRoot, "dashboard/arena-compare/index.html"), join(outDir, "arena-compare/index.html"));
  }

  // 2. Copy legacy arena-compare/images -> media/arena-3d/ and arena2d-compare/images -> media/arena-2d/, then overlay pages-data/media/
  let mediaCount = 0;
  const legacyArenaImgs = join(repoRoot, "arena-compare/images");
  if (existsSync(legacyArenaImgs)) {
    mediaCount += copyMediaDir(legacyArenaImgs, join(outDir, "media/arena-3d"));
  }
  const arena2dImgs = join(repoRoot, "arena2d-compare/images");
  if (existsSync(arena2dImgs)) {
    mediaCount += copyMediaDir(arena2dImgs, join(outDir, "media/arena-2d"));
  }
  if (pagesData && existsSync(join(pagesData, "media"))) {
    mediaCount += copyMediaDir(join(pagesData, "media"), join(outDir, "media"));
  }

  // 3. Copy ONLY the exact 13 allowlisted VoltWing files (rejecting symlinks & extras)
  let hasVoltwingDemo = false;
  if (pagesData && existsSync(join(pagesData, "demos/voltwing/index.html"))) {
    const srcVw = join(pagesData, "demos/voltwing");
    const dstVw = join(outDir, "demos/voltwing");
    let allValid = true;
    for (const rel of VOLTWING_FILES) {
      const s = join(srcVw, rel);
      if (!existsSync(s)) { allValid = false; break; }
      const st = lstatSync(s);
      if (!st.isFile() || st.isSymbolicLink() || st.size <= 0) { allValid = false; break; }
    }
    if (allValid) {
      for (const rel of VOLTWING_FILES) {
        const dst = join(dstVw, rel);
        mkdirSync(dirname(dst), { recursive: true });
        cpSync(join(srcVw, rel), dst);
      }
      hasVoltwingDemo = true;
    }
  }

  // 4. Load registry, merge module manifests, generate dedicated subpages & overview.json
  const registry = readJson(join(repoRoot, "data/registry.json"));
  const templateHtml = readFileSync(join(repoRoot, "dashboard/module-template.html"), "utf8");
  mkdirSync(join(outDir, "data/modules"), { recursive: true });
  writeFileSync(join(outDir, "data/registry.json"), JSON.stringify(registry, null, 2) + "\n", "utf8");
  const inventorySrc = join(repoRoot, "data/page-state-inventory.json");
  let inventory = null;
  if (existsSync(inventorySrc)) {
    inventory = readJson(inventorySrc);
    writeFileSync(join(outDir, "data/page-state-inventory.json"), JSON.stringify(inventory, null, 2) + "\n", "utf8");
  }

  const overviewModules = [];
  const uiQaEntries = [];
  let totalProgress = 0;
  let acceptedCount = 0;
  let readyForQaCount = 0;
  let inProgressCount = 0;
  let notStartedCount = 0;
  let uiModuleCount = 0;
  let uiModulesWithShots = 0;
  let totalScreenshots = 0;
  let checklistPassed = 0;
  let checklistTotal = 0;
  let blockerCount = 0;
  let gameCount = 0;
  let businessCount = 0;
  let latestExploration = null;
  let totalFunAppPages = 0;
  let totalPocketFunPages = 0;
  let totalRequiredStates = 0;
  let totalCapturedStates = 0;
  let totalMissingP0States = 0;
  const parityBreakdown = { aligned: 0, partial: 0, wireframe: 0 };

  const referencedMedia = new Set();
  let actionGallery;
  const galleryFile = pagesData && join(pagesData, ARENA_ACTION_MANIFEST);
  const comparisonFile = pagesData && join(pagesData, ARENA_SCENE_COMPARISON);
  if (comparisonFile && existsSync(comparisonFile) && !existsSync(galleryFile)) {
    throw new Error("Arena Scene comparison requires its matching gallery");
  }
  if (galleryFile && existsSync(galleryFile)) {
    for (const directory of ["data", "media", "media/arena-3d"]) {
      if (!lstatSync(join(pagesData, directory)).isDirectory()) throw new Error(`Invalid gallery directory: ${directory}`);
    }
    if (!lstatSync(galleryFile).isFile()) throw new Error("Gallery manifest must be a regular file");
    const manifest = readJson(galleryFile);
    const entries = arenaActions(manifest);
    actionGallery = {
      ...manifest,
      imageCount: entries.filter(entry => entry.image).length,
      videoCount: entries.filter(entry => entry.video).length,
      previewImage: entries.find(entry => entry.id === "luna-s2-0").image,
    };
    mkdirSync(join(outDir, "media/arena-3d"), { recursive: true });
    for (const { image, video } of entries) {
      for (const rel of [image, video]) {
        const source = join(pagesData, rel);
        if (!lstatSync(source).isFile()) throw new Error(`Gallery media must be a regular file: ${rel}`);
        cpSync(source, join(outDir, rel));
        referencedMedia.add(rel);
      }
    }
    writeFileSync(join(outDir, ARENA_ACTION_MANIFEST), JSON.stringify(manifest) + "\n");
    if (comparisonFile && existsSync(comparisonFile)) {
      if (!lstatSync(comparisonFile).isFile()) throw new Error("Arena Scene comparison manifest must be a regular file");
      const config = readJson(comparisonFile);
      const { videos } = arenaSceneComparison(config, manifest);
      for (const video of videos) {
        if (!lstatSync(join(pagesData, video)).isFile()) throw new Error("Arena Scene comparison video must be a regular file");
        cpSync(join(pagesData, video), join(outDir, video));
        referencedMedia.add(video);
      }
      writeFileSync(join(outDir, ARENA_SCENE_COMPARISON), JSON.stringify(config) + "\n");
    }
  }

  const hasPagesData = Boolean(pagesData);

  for (const regEntry of registry.modules) {
    const baseModPath = join(repoRoot, "data/modules", `${regEntry.id}.json`);
    const baseMod = readJson(baseModPath);
    const dynModPath = pagesData ? join(pagesData, "modules", `${regEntry.id}.json`) : null;
    const dynMod = dynModPath && existsSync(dynModPath) ? readJson(dynModPath) : null;
    const merged = mergeModuleData(baseMod, dynMod);
    const arena = regEntry.id === "arena-3d";
    const gallery = arena ? actionGallery : undefined;
    delete merged.actionGallery;
    if (gallery) merged.actionGallery = gallery;

    // Filter out any snapshot with unsafe paths or missing images on disk
    merged.snapshots = (merged.snapshots || []).filter((snap) => {
      const frames = snap.frames || {};
      const rels = Object.values(frames);
      if (arena && (!frames.scene1 || !frames.scene2 || frames.scene1 === frames.scene2)) return false;
      return rels.length > 0 && rels.every((rel) => typeof rel === "string" && SAFE_MEDIA_RE.test(rel) && existsSync(join(outDir, rel)));
    });
    if (arena) {
      const readyIds = new Set(merged.snapshots.map(snapshot => snapshot.id));
      if (dynMod?.platforms?.some(platform => platform.status === "ready" && !readyIds.has(platform.latestSnapshotId))) {
        if (dynMod.summary === merged.summary) merged.summary = baseMod.description || baseMod.summary;
        if (dynMod.banner === merged.banner) delete merged.banner;
      }
      reconcileArenaSnapshots(merged);
    }
    for (const snap of merged.snapshots) {
      for (const rel of Object.values(snap.frames || {})) {
        referencedMedia.add(rel);
      }
    }

    const latestSnapCommit = merged.snapshots[0]?.commit || null;
    const screenshotStale = arena
      ? Boolean(merged.hasUi && merged.latestCommit && merged.snapshots.some(snapshot => snapshot.commit) &&
        !merged.snapshots.some(snapshot => sameSourceCommit(snapshot.commit, merged.latestCommit)))
      : Boolean(
        merged.hasUi &&
        merged.snapshots.length > 0 &&
        merged.latestCommit &&
        latestSnapCommit &&
        !String(merged.latestCommit).startsWith(String(latestSnapCommit).slice(0, 8)) &&
        !String(latestSnapCommit).startsWith(String(merged.latestCommit).slice(0, 8)),
      );
    merged.screenshotStale = screenshotStale;

    const invMod = inventory?.modules?.[regEntry.id] || null;
    const pageStateInventory = invMod ? enrichPageStateInventory(invMod, merged.snapshots, { hasPagesData }) : null;
    if (pageStateInventory) {
      merged.pageStateInventory = pageStateInventory;
    } else {
      delete merged.pageStateInventory;
    }

    const modQaGate = pageStateInventory
      ? buildModuleQaGate(merged, pageStateInventory, { moduleName: regEntry.shortTitle || merged.title })
      : null;
    if (modQaGate) {
      merged.qaGate = modQaGate;
      uiQaEntries.push({
        id: regEntry.id,
        category: regEntry.category,
        pageStateInventory,
        qaGate: modQaGate,
      });
    } else {
      delete merged.qaGate;
    }

    writeFileSync(join(outDir, "data/modules", `${regEntry.id}.json`), JSON.stringify(merged, null, 2) + "\n", "utf8");

    // Generate clean dedicated page HTML for this module's route
    const depth = regEntry.route.replace(/^\/+|\/+$/g, "").split("/").length;
    const rootPrefix = "../".repeat(depth);
    const pageHtml = templateHtml
      .replaceAll("__ROOT_PREFIX__", rootPrefix)
      .replaceAll("__MODULE_ID__", escapeHtml(regEntry.id))
      .replaceAll("__MODULE_TITLE__", escapeHtml(regEntry.title));
    const pageDir = join(outDir, regEntry.route);
    mkdirSync(pageDir, { recursive: true });
    writeFileSync(join(pageDir, "index.html"), pageHtml, "utf8");

    // Compute aggregate metrics for overview.json
    const cl = Array.isArray(merged.checklist) ? merged.checklist : [];
    const clPassed = cl.filter((c) => c.status === "accepted" || c.status === "passed").length;
    const progress = typeof merged.progress === "number" ? merged.progress : (cl.length ? Math.round((clPassed / cl.length) * 100) : 0);
    const shotsCount = merged.snapshots.reduce((acc, s) => acc + Object.keys(s.frames || {}).length, 0);

    totalProgress += progress;
    if (merged.status === "accepted") acceptedCount++;
    else if (merged.status === "ready_for_qa") readyForQaCount++;
    else if (merged.status === "in_progress") inProgressCount++;
    else if (merged.status === "not_started") notStartedCount++;

    if (regEntry.category === "game") gameCount++;
    else businessCount++;

    if (merged.hasUi) {
      uiModuleCount++;
      if (merged.snapshots.length > 0 || gallery) uiModulesWithShots++;
    }
    if (pageStateInventory) {
      totalFunAppPages += pageStateInventory.funappPageCount;
      totalPocketFunPages += pageStateInventory.pocketfunPageCount;
      totalRequiredStates += pageStateInventory.requiredStateCount;
      totalCapturedStates += pageStateInventory.capturedStateCount;
      totalMissingP0States += pageStateInventory.missingP0Count;
      if (Object.hasOwn(parityBreakdown, pageStateInventory.uiParityStatus)) {
        parityBreakdown[pageStateInventory.uiParityStatus]++;
      }
    }
    totalScreenshots += shotsCount + (gallery?.imageCount ?? 0);
    checklistPassed += clPassed;
    checklistTotal += cl.length;
    const blockers = Array.isArray(merged.blockers) ? merged.blockers : [];
    blockerCount += blockers.length;

    if (merged.exploration?.exploredAt) {
      if (!latestExploration || String(merged.exploration.exploredAt) > String(latestExploration.exploredAt)) {
        latestExploration = {
          exploredAt: merged.exploration.exploredAt,
          commit: merged.exploration.commit || merged.latestCommit,
          runId: merged.exploration.runId || merged.latestRunId,
          captureCount: merged.exploration.totalBundleCaptures || merged.exploration.captureCount || 0,
        };
      }
    }

    overviewModules.push({
      id: regEntry.id,
      title: merged.title,
      shortTitle: regEntry.shortTitle || merged.title,
      category: regEntry.category,
      batch: regEntry.batch,
      route: regEntry.route,
      packageId: merged.packageId || regEntry.packageId || null,
      hasUi: Boolean(merged.hasUi),
      status: merged.status,
      progress,
      summary: merged.summary,
      headlineMetric: merged.headlineMetric || null,
      previewImage: gallery?.previewImage ?? pickPreviewImage(merged),
      ...(gallery && { actionGallery: gallery }),
      snapshotCount: merged.snapshots.length,
      screenshotStale,
      checklistPassed: clPassed,
      checklistTotal: cl.length,
      blockerCount: blockers.length,
      blockers,
      ...(pageStateInventory && {
        funappPageCount: pageStateInventory.funappPageCount,
        pocketfunPageCount: pageStateInventory.pocketfunPageCount,
        pageAlignmentPct: pageStateInventory.pageAlignmentPct,
        requiredStateCount: pageStateInventory.requiredStateCount,
        capturedStateCount: pageStateInventory.capturedStateCount,
        missingStateCount: pageStateInventory.missingStateCount,
        missingP0Count: pageStateInventory.missingP0Count,
        stateCoveragePct: pageStateInventory.stateCoveragePct,
        uiParityStatus: pageStateInventory.uiParityStatus,
      }),
      ...(modQaGate && {
        qaGate: {
          stateCoveragePct: modQaGate.stateCoveragePct,
          p0CoveragePct: modQaGate.p0CoveragePct,
          pageAlignmentPct: modQaGate.pageAlignmentPct,
          visualQaPassRate: modQaGate.visualQaPassRate,
          readinessGrade: modQaGate.readinessGrade,
          p0RequiredCount: modQaGate.p0RequiredCount,
          p0CapturedCount: modQaGate.p0CapturedCount,
          missingP0Count: modQaGate.missingP0Count,
          auditedScenes: modQaGate.auditedScenes,
          passedScenes: modQaGate.passedScenes,
          failedScenes: modQaGate.failedScenes,
          edgeBleedCount: modQaGate.edgeBleedCount,
          dirtyTextCount: modQaGate.dirtyTextCount,
          narrowOverflowCount: modQaGate.narrowOverflowCount,
          errorCount: modQaGate.errorCount,
        },
      }),
      platforms: (merged.platforms || []).map((p) => ({
        platform: p.platform,
        name: p.name || p.platform,
        status: p.status || "pending",
      })),
      latestCommit: merged.latestCommit || null,
      latestRunId: merged.latestRunId || null,
      updatedAt: merged.updatedAt || null,
    });
  }

  pruneUnreferencedMedia(outDir, referencedMedia);

  const totalMissingStates = totalRequiredStates - totalCapturedStates;
  const pageAlignmentPct = totalFunAppPages > 0
    ? Math.min(100, Math.round((totalPocketFunPages / totalFunAppPages) * 100))
    : 100;
  const stateCoveragePct = totalRequiredStates > 0
    ? Math.round((totalCapturedStates / totalRequiredStates) * 100)
    : 100;

  const overviewQaGate = buildOverviewQaGate(uiQaEntries);

  const overview = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    hasVoltwingDemo,
    latestExploration,
    qaGate: overviewQaGate,
    summary: {
      overallProgress: overviewModules.length ? Math.round(totalProgress / overviewModules.length) : 0,
      moduleCount: overviewModules.length,
      gameCount,
      businessCount,
      acceptedCount,
      readyForQaCount,
      inProgressCount,
      notStartedCount,
      uiModuleCount,
      uiModulesWithShots,
      totalScreenshots,
      checklistPassed,
      checklistTotal,
      blockerCount,
      totalFunAppPages,
      totalPocketFunPages,
      pageAlignmentPct,
      totalRequiredStates,
      totalCapturedStates,
      totalMissingStates,
      totalMissingP0States,
      stateCoveragePct,
      parityBreakdown,
    },
    modules: overviewModules,
  };
  writeFileSync(join(outDir, "data/overview.json"), JSON.stringify(overview, null, 2) + "\n", "utf8");

  console.log(
    `Assembled dashboard site at ${outDir}: ${overviewModules.length} modules, ${mediaCount} media files copied, voltwingDemo=${hasVoltwingDemo}.`,
  );
}

export {
  buildModuleQaGate,
  buildOverviewQaGate,
  computeQaSummaryFromAudits,
  computeReadinessGrade,
  enrichPageStateInventory,
  mergeModuleData,
  mergePlatforms,
  mergeSnapshots,
  reconcileArenaSnapshots,
};

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
