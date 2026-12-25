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

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = resolve(SCRIPT_DIR, "..");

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

function mergePlatforms(basePlatforms = [], dynPlatforms = []) {
  if (!dynPlatforms.length) return basePlatforms;
  const map = new Map();
  for (const p of basePlatforms) map.set(p.platform, { ...p });
  for (const p of dynPlatforms) {
    const prev = map.get(p.platform) || {};
    map.set(p.platform, { ...prev, ...p });
  }
  return [...map.values()];
}

function mergeSnapshots(baseSnaps = [], dynSnaps = []) {
  if (!dynSnaps.length) return baseSnaps;
  const byId = new Map();
  // Dynamic (newer CI) snapshots take precedence
  for (const s of dynSnaps) byId.set(s.id, s);
  for (const s of baseSnaps) {
    if (!byId.has(s.id)) byId.set(s.id, s);
  }
  return [...byId.values()].sort((a, b) => String(b.capturedAt || "").localeCompare(String(a.capturedAt || "")));
}

function mergeModuleData(baseMod, dynMod) {
  if (!dynMod) return baseMod;
  const merged = { ...baseMod };

  // Merge snapshots & platforms dynamically produced by CI
  merged.snapshots = mergeSnapshots(baseMod.snapshots || [], dynMod.snapshots || []);
  merged.platforms = mergePlatforms(baseMod.platforms || [], dynMod.platforms || []);

  if (dynMod.sceneLabels && typeof dynMod.sceneLabels === "object") {
    merged.sceneLabels = { ...(baseMod.sceneLabels || {}), ...dynMod.sceneLabels };
  }
  if (dynMod.exploration) merged.exploration = dynMod.exploration;
  if (dynMod.defaultLeft) merged.defaultLeft = dynMod.defaultLeft;
  if (dynMod.defaultRight) merged.defaultRight = dynMod.defaultRight;
  if (dynMod.banner && (!baseMod.updatedAt || String(dynMod.updatedAt || "") >= String(baseMod.updatedAt))) {
    merged.banner = dynMod.banner;
  }
  if (dynMod.latestCommit && (!baseMod.updatedAt || String(dynMod.updatedAt || "") >= String(baseMod.updatedAt))) {
    merged.latestCommit = dynMod.latestCommit;
  }
  if (dynMod.latestRunId && (!baseMod.updatedAt || String(dynMod.updatedAt || "") >= String(baseMod.updatedAt))) {
    merged.latestRunId = dynMod.latestRunId;
  }
  if (dynMod.updatedAt && String(dynMod.updatedAt) > String(baseMod.updatedAt || "")) {
    merged.updatedAt = dynMod.updatedAt;
  }
  if (Array.isArray(dynMod.highlights) && dynMod.highlights.length > 0) {
    merged.highlights = dynMod.highlights;
  }
  if (typeof dynMod.progress === "number" && dynMod.overrideStatus) {
    merged.progress = dynMod.progress;
  }
  if (dynMod.status && dynMod.overrideStatus) {
    merged.status = dynMod.status;
  }

  return merged;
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
    const st = statSync(src);
    if (st.isDirectory()) {
      count += copyMediaDir(src, dst);
    } else if (st.isFile() && /\.(png|webp)$/i.test(name)) {
      cpSync(src, dst);
      count++;
    }
  }
  return count;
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

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const { repoRoot, pagesData, outDir } = opts;

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  // 1. Copy shared frontend shell
  cpSync(join(repoRoot, "dashboard/shared"), join(outDir, "shared"), { recursive: true });
  cpSync(join(repoRoot, "dashboard/index.html"), join(outDir, "index.html"));
  if (existsSync(join(repoRoot, "dashboard/arena-compare/index.html"))) {
    mkdirSync(join(outDir, "arena-compare"), { recursive: true });
    cpSync(join(repoRoot, "dashboard/arena-compare/index.html"), join(outDir, "arena-compare/index.html"));
  }

  // 2. Copy legacy arena-compare/images -> media/arena-3d/ first, then overlay pages-data/media/
  let mediaCount = 0;
  const legacyArenaImgs = join(repoRoot, "arena-compare/images");
  if (existsSync(legacyArenaImgs)) {
    mediaCount += copyMediaDir(legacyArenaImgs, join(outDir, "media/arena-3d"));
  }
  if (pagesData && existsSync(join(pagesData, "media"))) {
    mediaCount += copyMediaDir(join(pagesData, "media"), join(outDir, "media"));
  }

  // 3. Copy VoltWing demo sandbox if available in pages-data
  let hasVoltwingDemo = false;
  if (pagesData && existsSync(join(pagesData, "demos/voltwing/index.html"))) {
    mkdirSync(join(outDir, "demos"), { recursive: true });
    cpSync(join(pagesData, "demos/voltwing"), join(outDir, "demos/voltwing"), { recursive: true });
    hasVoltwingDemo = true;
  }

  // 4. Load registry, merge module manifests, generate dedicated subpages & overview.json
  const registry = readJson(join(repoRoot, "data/registry.json"));
  const templateHtml = readFileSync(join(repoRoot, "dashboard/module-template.html"), "utf8");
  mkdirSync(join(outDir, "data/modules"), { recursive: true });
  writeFileSync(join(outDir, "data/registry.json"), JSON.stringify(registry, null, 2) + "\n", "utf8");

  const overviewModules = [];
  let totalProgress = 0;
  let acceptedCount = 0;
  let readyForQaCount = 0;
  let inProgressCount = 0;
  let uiModuleCount = 0;
  let uiModulesWithShots = 0;
  let totalScreenshots = 0;
  let checklistPassed = 0;
  let checklistTotal = 0;
  let blockerCount = 0;
  let gameCount = 0;
  let businessCount = 0;
  let latestExploration = null;

  for (const regEntry of registry.modules) {
    const baseModPath = join(repoRoot, "data/modules", `${regEntry.id}.json`);
    const baseMod = readJson(baseModPath);
    const dynModPath = pagesData ? join(pagesData, "modules", `${regEntry.id}.json`) : null;
    const dynMod = dynModPath && existsSync(dynModPath) ? readJson(dynModPath) : null;
    const merged = mergeModuleData(baseMod, dynMod);

    // Filter out any snapshot whose images are missing on disk (defensive)
    merged.snapshots = (merged.snapshots || []).filter((snap) => {
      const frames = snap.frames || {};
      const rels = Object.values(frames);
      return rels.length > 0 && rels.every((rel) => existsSync(join(outDir, rel)));
    });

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

    if (regEntry.category === "game") gameCount++;
    else businessCount++;

    if (merged.hasUi) {
      uiModuleCount++;
      if (merged.snapshots.length > 0) uiModulesWithShots++;
    }
    totalScreenshots += shotsCount;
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

    const latestSnapCommit = merged.snapshots[0]?.commit || null;
    const screenshotStale = Boolean(
      merged.hasUi &&
      merged.snapshots.length > 0 &&
      merged.latestCommit &&
      latestSnapCommit &&
      !String(merged.latestCommit).startsWith(String(latestSnapCommit).slice(0, 8)) &&
      !String(latestSnapCommit).startsWith(String(merged.latestCommit).slice(0, 8)),
    );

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
      previewImage: pickPreviewImage(merged),
      snapshotCount: merged.snapshots.length,
      screenshotStale,
      checklistPassed: clPassed,
      checklistTotal: cl.length,
      blockerCount: blockers.length,
      blockers,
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

  const overview = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    hasVoltwingDemo,
    latestExploration,
    summary: {
      overallProgress: overviewModules.length ? Math.round(totalProgress / overviewModules.length) : 0,
      moduleCount: overviewModules.length,
      gameCount,
      businessCount,
      acceptedCount,
      readyForQaCount,
      inProgressCount,
      uiModuleCount,
      uiModulesWithShots,
      totalScreenshots,
      checklistPassed,
      checklistTotal,
      blockerCount,
    },
    modules: overviewModules,
  };
  writeFileSync(join(outDir, "data/overview.json"), JSON.stringify(overview, null, 2) + "\n", "utf8");

  console.log(
    `Assembled dashboard site at ${outDir}: ${overviewModules.length} modules, ${mediaCount} media files copied, voltwingDemo=${hasVoltwingDemo}.`,
  );
}

main();
