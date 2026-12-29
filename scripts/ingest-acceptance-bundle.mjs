#!/usr/bin/env node
/**
 * Ingest an exploration bundle (from `explore-pocketfun-ui.mjs` or `run-full-probe.mjs`)
 * into a `pages-data` directory, updating per-module dynamic JSON overlays and media files
 * while pruning old snapshots beyond the per-platform retention cap so `pages-data` stays compact.
 *
 * Usage:
 *   node scripts/ingest-acceptance-bundle.mjs --bundle <bundle-dir> --pages-data <pages-data-dir> [--max-per-platform 5]
 */

import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, resolve, sep } from "node:path";

const SAFE_ID_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
import { ARENA_ACTION_MANIFEST, ARENA_SCENE_COMPARISON, arenaActions, arenaSceneComparison } from "../dashboard/shared/arena-actions.js";

const SAFE_MEDIA_RE = /^media\/[a-z0-9-]+\/[A-Za-z0-9._-]+\.(png|webp)$/;
const SAFE_STATE_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

function toNonNegInt(v, fallback = 0) {
  return Number.isInteger(v) && v >= 0 ? v : fallback;
}

function sanitizeSceneAudits(rawAudits) {
  if (!rawAudits || typeof rawAudits !== "object" || Array.isArray(rawAudits)) return undefined;
  const out = {};
  for (const [k, a] of Object.entries(rawAudits)) {
    if (!SAFE_STATE_KEY_RE.test(k) || !a || typeof a !== "object" || Array.isArray(a)) continue;
    const entry = {
      passed: Boolean(a.passed),
      issueCount: toNonNegInt(a.issueCount, a.passed ? 0 : 1),
    };
    if (typeof a.painted === "boolean") entry.painted = a.painted;
    if (Number.isInteger(a.dirtyCount) && a.dirtyCount >= 0) entry.dirtyCount = a.dirtyCount;
    if (Number.isInteger(a.nodeCount) && a.nodeCount >= 0) entry.nodeCount = a.nodeCount;
    if (typeof a.edgeBleedDetected === "boolean") entry.edgeBleedDetected = a.edgeBleedDetected;
    if (typeof a.narrowViewportSafe === "boolean") entry.narrowViewportSafe = a.narrowViewportSafe;
    out[k] = entry;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function buildQaSummaryFromAudits(sceneAudits) {
  if (!sceneAudits || typeof sceneAudits !== "object") return null;
  const entries = Object.values(sceneAudits).filter((a) => a && typeof a === "object");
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

function sanitizeQaSummary(rawSummary, fallbackAudits) {
  if (rawSummary && typeof rawSummary === "object" && !Array.isArray(rawSummary)) {
    const totalScenes = toNonNegInt(rawSummary.totalScenes, 0);
    const passedScenes = Math.min(totalScenes, toNonNegInt(rawSummary.passedScenes, 0));
    const failedScenes = totalScenes - passedScenes;
    const edgeBleedCount = Math.min(totalScenes, toNonNegInt(rawSummary.edgeBleedCount, 0));
    const dirtyTextCount = toNonNegInt(rawSummary.dirtyTextCount, 0);
    const narrowOverflowCount = Math.min(totalScenes, toNonNegInt(rawSummary.narrowOverflowCount, 0));
    const qaPassRate = totalScenes > 0 ? Math.round((passedScenes / totalScenes) * 100) : 100;
    return {
      totalScenes,
      passedScenes,
      failedScenes,
      edgeBleedCount,
      dirtyTextCount,
      narrowOverflowCount,
      qaPassRate,
    };
  }
  return buildQaSummaryFromAudits(fallbackAudits);
}

function sanitizeExploration(rawExp, sanitizedAudits) {
  if (!rawExp || typeof rawExp !== "object" || Array.isArray(rawExp)) return undefined;
  const qaSummary = sanitizeQaSummary(rawExp.qaSummary, sanitizedAudits);
  return {
    ...rawExp,
    ...(qaSummary ? { qaSummary } : {}),
  };
}

function parseArgs(argv) {
  const opts = {
    bundleDir: null,
    pagesDataDir: null,
    maxPerPlatform: 5,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--bundle" && argv[i + 1]) opts.bundleDir = resolve(argv[++i]);
    else if (a === "--pages-data" && argv[i + 1]) opts.pagesDataDir = resolve(argv[++i]);
    else if (a === "--max-per-platform" && argv[i + 1]) opts.maxPerPlatform = Math.max(1, Number(argv[++i]) || 5);
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!opts.bundleDir || !opts.pagesDataDir) {
    throw new Error("Usage: node scripts/ingest-acceptance-bundle.mjs --bundle <dir> --pages-data <dir>");
  }
  return opts;
}

function isExploreSnapshotId(id) {
  return typeof id === "string" && id.startsWith("web-explore-");
}

function curatedArenaMatrix(mod) {
  // Identify curated multi-platform Arena 3D snapshots (Web/iOS/macOS/Android/Windows/Linux).
  // Individual platforms may come from separate CI runs or commits (e.g. iOS Metal GPU
  // combined with a 6-platform matrix run), and curated media files may live either in
  // pages-data or in the main repo's arena-compare/images fallback. Pin all valid curated
  // platform snapshots so web-explore overlays remain strictly additive.
  const platforms = ["web", "ios", "macos", "android", "windows", "linux"];
  const snapshots = new Map((mod.snapshots || []).map(snapshot => [snapshot.id, snapshot]));
  const matrix = new Map();
  for (const platform of platforms) {
    const record = mod.platforms?.find(item => item.platform === platform && item.status === "ready");
    const snapshot = snapshots.get(record?.latestSnapshotId);
    const first = snapshot?.frames?.scene1;
    const second = snapshot?.frames?.scene2;
    const match = /^media\/arena-3d\/([a-f0-9]{12})-([1-9][0-9]*)-([1-9][0-9]*)-([a-z]+)-1\.png$/.exec(first);
    if (!match || snapshot.platform !== platform || match[4] !== platform ||
        typeof snapshot.commit !== "string" || snapshot.commit.slice(0, 12) !== match[1] ||
        String(snapshot.runId) !== match[2]) continue;
    const prefix = match.slice(1, 4).join("-");
    if (second !== `media/arena-3d/${prefix}-${platform}-2.png`) continue;
    matrix.set(snapshot.id, snapshot);
  }
  return matrix.size > 0 ? matrix : null;
}

function curatedArena2dSnapshots(mod) {
  // Pin curated (non-web-explore) Arena 2D compare snapshots stored in pages-data
  // so additive web-explore overlays never prune or displace curated platform baselines.
  const pinned = new Map();
  for (const snap of mod.snapshots || []) {
    if (!snap || isExploreSnapshotId(snap.id)) continue;
    if (snap.frames?.scene1 && snap.frames?.scene2) {
      pinned.set(snap.id, snap);
    }
  }
  return pinned.size > 0 ? pinned : null;
}

function pruneSnapshots(snapshots, maxPerPlatform, pinned) {
  const counts = new Map();
  const kept = [];
  for (const snap of snapshots) {
    // Curated screenshots do not consume the independent exploration history budget.
    if (pinned?.has(snap.id)) {
      kept.push(snap);
      continue;
    }
    const p = snap.platform || "web";
    const c = counts.get(p) || 0;
    if (c < maxPerPlatform) {
      kept.push(snap);
      counts.set(p, c + 1);
    }
  }
  return kept;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const bundlePath = join(opts.bundleDir, "bundle.json");
  const bundle = JSON.parse(readFileSync(bundlePath, "utf8"));

  mkdirSync(join(opts.pagesDataDir, "modules"), { recursive: true });
  mkdirSync(join(opts.pagesDataDir, "media"), { recursive: true });

  let updatedModules = 0;
  let copiedImages = 0;

  const realBundleDir = realpathSync(opts.bundleDir);
  for (const item of bundle.modules || []) {
    const modId = item.moduleId;
    if (typeof modId !== "string" || !SAFE_ID_RE.test(modId) || !item.snapshot) continue;

    const modJsonPath = join(opts.pagesDataDir, "modules", `${modId}.json`);
    const existing = existsSync(modJsonPath) ? JSON.parse(readFileSync(modJsonPath, "utf8")) : { id: modId, snapshots: [], platforms: [] };
    const matrix =
      modId === "arena-3d"
        ? curatedArenaMatrix(existing)
        : modId === "arena-2d"
          ? curatedArena2dSnapshots(existing)
          : null;
    const matrixFiles = new Set([...(matrix?.values() ?? [])].flatMap(snapshot => Object.values(snapshot.frames)));
    if (matrix?.has(item.snapshot.id) || Object.values(item.snapshot.frames || {}).some(path => matrixFiles.has(path))) {
      throw new Error("Exploration bundle would replace a curated Arena matrix snapshot");
    }

    // Copy new media files with strict allowlist & symlink/traversal guard
    const targetMediaDir = join(opts.pagesDataDir, "media", modId);
    mkdirSync(targetMediaDir, { recursive: true });
    for (const rel of Object.values(item.snapshot.frames || {})) {
      if (typeof rel !== "string" || !SAFE_MEDIA_RE.test(rel) || !rel.startsWith(`media/${modId}/`)) {
        throw new Error(`Unsafe bundle image path for ${modId}: ${rel}`);
      }
      const src = resolve(realBundleDir, rel);
      if (!existsSync(src)) {
        throw new Error(`Bundle image missing: ${rel}`);
      }
      const lst = lstatSync(src);
      if (!lst.isFile() || lst.isSymbolicLink()) {
        throw new Error(`Bundle image must be a regular non-symlink file: ${rel}`);
      }
      const realSrc = realpathSync(src);
      if (!realSrc.startsWith(realBundleDir + sep)) {
        throw new Error(`Bundle image escapes bundle dir: ${rel}`);
      }
      const dst = join(opts.pagesDataDir, rel);
      mkdirSync(join(dst, ".."), { recursive: true });
      cpSync(src, dst);
      copiedImages++;
    }

    // Sanitize snapshot audits & merge snapshot with retention cap per platform
    const sanitizedAudits = sanitizeSceneAudits(item.snapshot.sceneAudits);
    const incomingSnapshot = {
      ...item.snapshot,
      ...(sanitizedAudits ? { sceneAudits: sanitizedAudits } : {}),
    };
    if (!sanitizedAudits) delete incomingSnapshot.sceneAudits;

    const prevSnaps = (existing.snapshots || []).filter((s) => s.id !== incomingSnapshot.id);
    const mergedSnaps = pruneSnapshots([incomingSnapshot, ...prevSnaps], opts.maxPerPlatform, matrix);

    // Prune unreferenced files inside targetMediaDir
    const referencedFiles = new Set();
    for (const s of mergedSnaps) {
      for (const rel of Object.values(s.frames || {})) {
        referencedFiles.add(basename(rel));
      }
    }
    const galleryFile = join(opts.pagesDataDir, ARENA_ACTION_MANIFEST);
    if (modId === "arena-3d" && existsSync(galleryFile)) {
      const manifest = JSON.parse(readFileSync(galleryFile, "utf8"));
      for (const { image, video } of arenaActions(manifest)) {
        referencedFiles.add(basename(image));
        referencedFiles.add(basename(video));
      }
      const comparisonFile = join(opts.pagesDataDir, ARENA_SCENE_COMPARISON);
      if (existsSync(comparisonFile)) {
        const { videos } = arenaSceneComparison(JSON.parse(readFileSync(comparisonFile, "utf8")), manifest);
        for (const video of videos) referencedFiles.add(basename(video));
      }
    }
    for (const file of readdirSync(targetMediaDir)) {
      if (!referencedFiles.has(file)) {
        rmSync(join(targetMediaDir, file), { force: true });
      }
    }

    // Update platform status entry for this snapshot's platform
    const platKey = item.snapshot.platform || "web";
    const platforms = Array.isArray(existing.platforms) ? [...existing.platforms] : [];
    const idx = platforms.findIndex((p) => p.platform === platKey);
    const updatedPlat = {
      platform: platKey,
      name: platKey === "web" ? "Web" : platKey.toUpperCase(),
      status: "ready",
      statusLabel: "已采集",
      latestSnapshotId: item.snapshot.id,
      commit: item.snapshot.commit,
      runId: item.snapshot.runId,
      renderer: item.snapshot.renderer,
      gpuAccelerated: Boolean(item.snapshot.gpuAccelerated),
      environment: item.snapshot.environment,
    };
    if (idx < 0) {
      platforms.push(updatedPlat);
    } else if (!matrix?.has(platforms[idx].latestSnapshotId)) {
      platforms[idx] = { ...platforms[idx], ...updatedPlat };
    }

    const isExploreOverlay = isExploreSnapshotId(item.snapshot.id);
    const preserveArena3dCurated = modId === "arena-3d" && (Boolean(matrix) || (isExploreOverlay && existing.defaultLeft && existing.defaultRight));
    const keepCuratedDefaults = preserveArena3dCurated || (modId === "arena-2d" && isExploreOverlay);
    const sanitizedExploration = sanitizeExploration(item.exploration, sanitizedAudits);
    const nextMod = {
      ...existing,
      id: modId,
      ...(!preserveArena3dCurated && {
        latestCommit: incomingSnapshot.commit || existing.latestCommit,
        latestRunId: incomingSnapshot.runId || existing.latestRunId,
        updatedAt: incomingSnapshot.capturedAt || bundle.capturedAt,
      }),
      ...(keepCuratedDefaults
        ? {}
        : {
            defaultLeft: mergedSnaps[1]?.id || mergedSnaps[0]?.id,
            defaultRight: mergedSnaps[0]?.id,
          }),
      sceneLabels: preserveArena3dCurated
        ? { ...(item.sceneLabels || {}), ...(existing.sceneLabels || {}) }
        : { ...(existing.sceneLabels || {}), ...(item.sceneLabels || {}) },
      platforms,
      snapshots: mergedSnaps,
      ...(sanitizedExploration ? { exploration: sanitizedExploration } : {}),
    };

    writeFileSync(modJsonPath, JSON.stringify(nextMod, null, 2) + "\n", "utf8");
    updatedModules++;
  }

  console.log(`Ingested bundle into ${opts.pagesDataDir}: ${updatedModules} module(s) updated, ${copiedImages} screenshot(s) copied.`);
}

main();
