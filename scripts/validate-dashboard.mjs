#!/usr/bin/env node
/**
 * Strict allowlist & security validator for the PocketFun Acceptance Dashboard.
 *
 * Enforces:
 * - Valid registry & module JSON schemas
 * - No disallowed/secret/log fields
 * - Safe relative media paths (no path traversal, no symlinks)
 * - Valid PNG or WebP magic headers and bounded file sizes
 * - Finite bounded numeric metrics
 *
 * Usage:
 *   node scripts/validate-dashboard.mjs --site <assembled-site-dir> [--check-voltwing]
 */

import { ARENA_ACTION_MANIFEST, ARENA_SCENE_COMPARISON, arenaActions, arenaSceneComparison } from "../dashboard/shared/arena-actions.js";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { assertPngStageNotBlank } from "./png-stage-check.mjs";

const ALLOWED_STATUSES = new Set([
  "accepted", "ready_for_qa", "in_progress", "blocked", "not_started",
  "ready", "passed", "failed", "pending",
]);
const ALLOWED_CATEGORIES = new Set(["game", "app-tab", "feature", "workspace", "infra"]);
const SAFE_ID_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
const SAFE_MEDIA_RE = /^media\/[a-z0-9-]+\/[A-Za-z0-9._-]+\.(png|webp)$/;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_METRIC_VALUE = 1_000_000;

const ALLOWED_METRIC_KEYS = new Set([
  "host", "fps", "frameMsP50", "frameMsP95", "firstFrameMs",
  "drawCalls", "triangles", "samples", "gpuFrameMs",
  "renderWidth", "renderHeight", "skinMs", "rasterMs", "uploadMs",
  "peakMemoryMb", "inputToDrawP95Ms", "severeJankRatio", "stageMs",
]);
const FORBIDDEN_KEY_RE = /(token|secret|password|cookie|authorization|private_key|stack|consolelog|rawlog)/i;
const ALLOWED_INVENTORY_CATEGORIES = new Set(["app-tab", "feature", "workspace", "game"]);
const ALLOWED_PARITY_STATUSES = new Set(["wireframe", "partial", "aligned"]);
const ALLOWED_PAGE_KINDS = new Set([
  "root_tab", "secondary_page", "sub_tab", "modal_sheet", "game_screen", "game_overlay",
]);
const ALLOWED_STATE_PRIORITIES = new Set(["p0", "p1"]);
const ALLOWED_READINESS_GRADES = new Set(["A", "B", "C", "D"]);
const ALLOWED_SCENE_AUDIT_KEYS = new Set([
  "painted",
  "dirtyCount",
  "nodeCount",
  "passed",
  "issueCount",
  "edgeBleedDetected",
  "narrowViewportSafe",
]);
const ALLOWED_QA_SUMMARY_KEYS = new Set([
  "totalScenes",
  "passedScenes",
  "failedScenes",
  "edgeBleedCount",
  "dirtyTextCount",
  "narrowOverflowCount",
  "qaPassRate",
]);
const ALLOWED_MISSING_P0_ITEM_KEYS = new Set([
  "moduleId",
  "moduleName",
  "pageId",
  "pageName",
  "stateKey",
  "label",
]);
const ALLOWED_COMPACT_QA_GATE_KEYS = new Set([
  "stateCoveragePct",
  "p0CoveragePct",
  "pageAlignmentPct",
  "visualQaPassRate",
  "readinessGrade",
  "p0RequiredCount",
  "p0CapturedCount",
  "missingP0Count",
  "auditedScenes",
  "passedScenes",
  "failedScenes",
  "edgeBleedCount",
  "dirtyTextCount",
  "narrowOverflowCount",
  "errorCount",
]);
const ALLOWED_MODULE_QA_GATE_KEYS = new Set([...ALLOWED_COMPACT_QA_GATE_KEYS, "missingP0Report"]);
const ALLOWED_OVERVIEW_QA_GATE_KEYS = new Set([...ALLOWED_MODULE_QA_GATE_KEYS, "gradeBreakdown"]);
const SAFE_INVENTORY_KEY_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const SAFE_SCENE_AUDIT_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const FORBIDDEN_LEAK_VALUE_RE = /(?:\/Users\/|\/Volumes\/|\/home\/|\/var\/|[A-Za-z]:\\|file:\/\/|ghp_[A-Za-z0-9]+|github_pat_[A-Za-z0-9_]+|AKIA[0-9A-Z]{16}|BEGIN [A-Z ]*PRIVATE KEY|Bearer\s+[A-Za-z0-9._-]{8,}|https?:\/\/(?:localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+)|\.internal\b|\.corp\b)/i;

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

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

function scanForForbiddenKeys(obj, path = "") {
  if (!obj || typeof obj !== "object") return;
  if (Array.isArray(obj)) {
    obj.forEach((v, idx) => scanForForbiddenKeys(v, `${path}[${idx}]`));
    return;
  }
  for (const [k, v] of Object.entries(obj)) {
    assert(!FORBIDDEN_KEY_RE.test(k), `Forbidden key "${k}" at ${path || "root"}`);
    scanForForbiddenKeys(v, path ? `${path}.${k}` : k);
  }
}

function validateImageFile(siteRoot, relPath) {
  assert(typeof relPath === "string" && SAFE_MEDIA_RE.test(relPath), `Unsafe media path: ${relPath}`);
  const full = resolve(siteRoot, relPath);
  assert(existsSync(full), `Missing referenced image: ${relPath}`);
  const lst = lstatSync(full);
  assert(lst.isFile() && !lst.isSymbolicLink(), `Image must be a regular non-symlink file: ${relPath}`);
  const realRoot = realpathSync(siteRoot);
  const realFile = realpathSync(full);
  assert(realFile.startsWith(realRoot + sep + "media" + sep), `Image path escapes media/: ${relPath}`);
  const st = statSync(full);
  assert(st.size > 16 && st.size <= MAX_IMAGE_BYTES, `Image size out of bounds (${st.size} bytes): ${relPath}`);
  const hdr = readFileSync(full).subarray(0, 12);
  const isPng =
    hdr[0] === 0x89 && hdr[1] === 0x50 && hdr[2] === 0x4e && hdr[3] === 0x47 &&
    hdr[4] === 0x0d && hdr[5] === 0x0a && hdr[6] === 0x1a && hdr[7] === 0x0a;
  const isWebp =
    hdr.subarray(0, 4).toString("ascii") === "RIFF" &&
    hdr.subarray(8, 12).toString("ascii") === "WEBP";
  assert(isPng || isWebp, `Invalid PNG/WebP header: ${relPath}`);
}

function validateMetrics(metrics, context) {
  assert(metrics && typeof metrics === "object" && !Array.isArray(metrics), `Invalid metrics object in ${context}`);
  for (const [k, v] of Object.entries(metrics)) {
    assert(ALLOWED_METRIC_KEYS.has(k), `Disallowed metric field "${k}" in ${context}`);
    if (k === "host") {
      assert(typeof v === "string" && v.length > 0 && v.length <= 64, `Invalid metrics.host in ${context}`);
      continue;
    }
    if (k === "stageMs") {
      assert(v && typeof v === "object" && !Array.isArray(v), `Invalid stageMs in ${context}`);
      for (const [sk, sv] of Object.entries(v)) {
        assert(["skinning", "raster", "upload"].includes(sk), `Disallowed stageMs key "${sk}" in ${context}`);
        assert(typeof sv === "number" && Number.isFinite(sv) && sv >= 0 && sv <= MAX_METRIC_VALUE, `Invalid stageMs.${sk} in ${context}`);
      }
      continue;
    }
    assert(typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= MAX_METRIC_VALUE, `Invalid metric "${k}" in ${context}`);
  }
}

function validateArenaPlatformLinks(mod) {
  const snapshots = new Map(mod.snapshots.map(snapshot => [snapshot.id, snapshot]));
  assert(snapshots.size === mod.snapshots.length, "Duplicate Arena snapshot ID");
  for (const snapshot of snapshots.values()) {
    const { scene1, scene2 } = snapshot.frames;
    assert(scene1 && scene2 && scene1 !== scene2, "Arena comparisons require two distinct screenshot paths");
  }
  for (const platform of mod.platforms ?? []) {
    if (platform.status !== "ready") {
      assert(platform.latestSnapshotId === null, "Pending Arena platform has a snapshot reference");
      continue;
    }
    const snapshot = snapshots.get(platform.latestSnapshotId);
    assert(snapshot && snapshot.platform === platform.platform &&
      (snapshot.commit ?? null) === platform.commit && (snapshot.runId ?? null) === platform.runId,
    "Arena platform source does not match its snapshot");
  }
  for (const key of ["defaultLeft", "defaultRight"]) {
    assert(mod[key] === null || snapshots.has(mod[key]), "Missing Arena default comparison snapshot");
  }
}

function scanForLeakedStrings(obj, path = "") {
  if (typeof obj === "string") {
    assert(!FORBIDDEN_LEAK_VALUE_RE.test(obj), `Forbidden local path or credential pattern at ${path || "root"}`);
    return;
  }
  if (!obj || typeof obj !== "object") return;
  if (Array.isArray(obj)) {
    obj.forEach((v, idx) => scanForLeakedStrings(v, `${path}[${idx}]`));
    return;
  }
  for (const [k, v] of Object.entries(obj)) {
    scanForLeakedStrings(v, path ? `${path}.${k}` : k);
  }
}

function validatePageStateInventory(siteRoot, registry) {
  const invPath = join(siteRoot, "data/page-state-inventory.json");
  assert(existsSync(invPath), "Missing data/page-state-inventory.json");
  const invStat = lstatSync(invPath);
  assert(invStat.isFile() && !invStat.isSymbolicLink(), "page-state-inventory.json must be a regular non-symlink file");

  const inventory = JSON.parse(readFileSync(invPath, "utf8"));
  scanForForbiddenKeys(inventory, "page-state-inventory.json");
  scanForLeakedStrings(inventory, "page-state-inventory.json");

  assert(inventory.schemaVersion === 1, `Invalid page-state-inventory schemaVersion: ${inventory.schemaVersion}`);
  assert(inventory.generatedFrom && typeof inventory.generatedFrom === "object", "Missing generatedFrom in page-state-inventory.json");
  assert(
    typeof inventory.generatedFrom.pocketFunCommit === "string" &&
      /^[0-9a-f]{7,12}$/.test(inventory.generatedFrom.pocketFunCommit),
    `Invalid generatedFrom.pocketFunCommit: ${inventory.generatedFrom.pocketFunCommit}`,
  );
  assert(
    typeof inventory.generatedFrom.funappAuditDate === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(inventory.generatedFrom.funappAuditDate),
    `Invalid generatedFrom.funappAuditDate: ${inventory.generatedFrom.funappAuditDate}`,
  );

  const uiRegistryEntries = registry.modules.filter((m) => Boolean(m.hasUi));
  const expectedUiMap = new Map(uiRegistryEntries.map((m) => [m.id, m]));
  assert(inventory.modules && typeof inventory.modules === "object" && !Array.isArray(inventory.modules), "Invalid inventory.modules");

  const invModuleIds = Object.keys(inventory.modules);
  for (const id of expectedUiMap.keys()) {
    assert(Object.hasOwn(inventory.modules, id), `page-state-inventory.json missing hasUi module: ${id}`);
  }
  for (const id of invModuleIds) {
    assert(expectedUiMap.has(id), `page-state-inventory.json contains unknown or non-UI module: ${id}`);
  }

  let sumFunAppPages = 0;
  let sumPocketFunPages = 0;
  let sumRequiredStates = 0;
  let sumCapturedStates = 0;

  for (const [modId, regEntry] of expectedUiMap.entries()) {
    const mod = inventory.modules[modId];
    assert(mod && typeof mod === "object" && !Array.isArray(mod), `Invalid inventory entry for ${modId}`);
    assert(ALLOWED_INVENTORY_CATEGORIES.has(mod.category), `Invalid inventory category for ${modId}: ${mod.category}`);
    assert(mod.category === regEntry.category, `Inventory category mismatch for ${modId}: ${mod.category} !== ${regEntry.category}`);
    assert(typeof mod.funappModule === "string" && mod.funappModule.length > 0 && mod.funappModule.length <= 64, `Invalid funappModule for ${modId}`);
    assert(Number.isInteger(mod.funappPageCount) && mod.funappPageCount >= 1, `Invalid funappPageCount for ${modId}`);
    assert(Number.isInteger(mod.pocketfunPageCount) && mod.pocketfunPageCount >= 1, `Invalid pocketfunPageCount for ${modId}`);
    assert(ALLOWED_PARITY_STATUSES.has(mod.uiParityStatus), `Invalid uiParityStatus for ${modId}: ${mod.uiParityStatus}`);
    assert(Array.isArray(mod.parityGaps), `Invalid parityGaps array for ${modId}`);
    for (const gap of mod.parityGaps) {
      assert(typeof gap === "string" && gap.trim().length > 0, `Empty parityGap in ${modId}`);
    }

    assert(Array.isArray(mod.pages) && mod.pages.length >= 1, `Module ${modId} must define at least 1 page`);
    const seenPageIds = new Set();
    const seenStateKeys = new Set();

    for (const page of mod.pages) {
      assert(page && typeof page === "object" && !Array.isArray(page), `Invalid page entry in ${modId}`);
      assert(typeof page.pageId === "string" && SAFE_INVENTORY_KEY_RE.test(page.pageId), `Invalid pageId in ${modId}: ${page.pageId}`);
      assert(!seenPageIds.has(page.pageId), `Duplicate pageId "${page.pageId}" in ${modId}`);
      seenPageIds.add(page.pageId);
      assert(typeof page.title === "string" && page.title.trim().length > 0, `Invalid page title in ${modId}/${page.pageId}`);
      assert(ALLOWED_PAGE_KINDS.has(page.kind), `Invalid page kind in ${modId}/${page.pageId}: ${page.kind}`);
      assert(
        typeof page.funappParityTarget === "string" &&
          page.funappParityTarget.trim().length > 0 &&
          page.funappParityTarget.length <= 96,
        `Invalid funappParityTarget in ${modId}/${page.pageId}`,
      );
      assert(Array.isArray(page.requiredStates) && page.requiredStates.length >= 1, `Page ${modId}/${page.pageId} must define at least 1 requiredState`);

      for (const st of page.requiredStates) {
        assert(st && typeof st === "object" && !Array.isArray(st), `Invalid requiredState in ${modId}/${page.pageId}`);
        assert(typeof st.stateKey === "string" && SAFE_INVENTORY_KEY_RE.test(st.stateKey), `Invalid stateKey in ${modId}/${page.pageId}: ${st.stateKey}`);
        assert(!seenStateKeys.has(st.stateKey), `Duplicate stateKey "${st.stateKey}" in ${modId}`);
        seenStateKeys.add(st.stateKey);
        assert(typeof st.label === "string" && st.label.trim().length > 0, `Invalid state label in ${modId}/${st.stateKey}`);
        assert(ALLOWED_STATE_PRIORITIES.has(st.priority), `Invalid state priority in ${modId}/${st.stateKey}: ${st.priority}`);
        assert(typeof st.currentlyCaptured === "boolean", `currentlyCaptured must be boolean in ${modId}/${st.stateKey}`);
        sumRequiredStates++;
        if (st.currentlyCaptured) sumCapturedStates++;
      }
    }

    assert(seenStateKeys.size >= 1, `Module ${modId} must define at least 1 requiredState`);
    sumFunAppPages += mod.funappPageCount;
    sumPocketFunPages += mod.pocketfunPageCount;
  }

  const summary = inventory.summary;
  assert(summary && typeof summary === "object" && !Array.isArray(summary), "Missing summary in page-state-inventory.json");
  assert(summary.totalUiModules === expectedUiMap.size, `summary.totalUiModules mismatch: ${summary.totalUiModules} !== ${expectedUiMap.size}`);
  assert(summary.totalFunAppPages === sumFunAppPages, `summary.totalFunAppPages mismatch: ${summary.totalFunAppPages} !== ${sumFunAppPages}`);
  assert(summary.totalPocketFunPages === sumPocketFunPages, `summary.totalPocketFunPages mismatch: ${summary.totalPocketFunPages} !== ${sumPocketFunPages}`);
  assert(summary.totalRequiredStates === sumRequiredStates, `summary.totalRequiredStates mismatch: ${summary.totalRequiredStates} !== ${sumRequiredStates}`);
  assert(
    summary.totalCurrentlyCapturedStates === sumCapturedStates,
    `summary.totalCurrentlyCapturedStates mismatch: ${summary.totalCurrentlyCapturedStates} !== ${sumCapturedStates}`,
  );
  assert(sumCapturedStates <= sumRequiredStates, "Captured states cannot exceed required states");

  return summary;
}

function parseArgs(argv) {
  const opts = { site: null, checkVoltwing: false, checkPagesData: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--site" && argv[i + 1]) opts.site = resolve(argv[++i]);
    else if (argv[i] === "--check-voltwing") opts.checkVoltwing = true;
    else if (argv[i] === "--check-pages-data") opts.checkPagesData = true;
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  assert(opts.site, "Pass --site <dir>");
  return opts;
}

export function validateLivePagesDataGate(siteRoot, registry, overview) {
  const duplicateErrors = [];
  const alignmentErrors = [];
  const missingP0Errors = [];
  const latestSnapshotP0Errors = [];
  const latestSnapshotArenaRequiredErrors = [];

  for (const regEntry of registry.modules) {
    if (!regEntry.hasUi) continue;
    const modId = regEntry.id;
    const modFile = join(siteRoot, "data/modules", `${modId}.json`);
    if (!existsSync(modFile)) continue;
    const modData = JSON.parse(readFileSync(modFile, "utf8"));
    const psi = modData.pageStateInventory;
    if (!psi || typeof psi !== "object") continue;

    // 1. Verify every claimed captured state actually has a live image and zero intra-module SHA-256 duplicates
    const hashToStateKey = new Map();
    const latestWebSnapshot =
      modId === "arena-3d" && Array.isArray(modData.snapshots)
        ? modData.snapshots.find((s) => s?.platform === "web" && s?.frames) || null
        : null;
    if (modId === "arena-3d" && !latestWebSnapshot) {
      latestSnapshotArenaRequiredErrors.push("arena-3d: missing latest web snapshot");
    }
    const p0CheckSnapshot = latestWebSnapshot || (Array.isArray(modData.snapshots) ? modData.snapshots[0] : null);
    const p0CheckFrames = p0CheckSnapshot?.frames || null;

    for (const pg of psi.pages || []) {
      for (const st of pg.states || []) {
        const claimedCaptured = Boolean(st.captured ?? st.currentlyCaptured);
        if (claimedCaptured && !st.liveCaptured) {
          alignmentErrors.push(`${modId}:${st.stateKey} (captured=true but liveCaptured=false)`);
        }
        if (st.liveCaptured && typeof st.image === "string" && st.image) {
          const imgPath = join(siteRoot, st.image);
          if (existsSync(imgPath)) {
            const sha = createHash("sha256").update(readFileSync(imgPath)).digest("hex");
            if (hashToStateKey.has(sha)) {
              duplicateErrors.push(
                `${modId}: duplicate image SHA-256 between "${hashToStateKey.get(sha)}" and "${st.stateKey}" (${st.image})`,
              );
            } else {
              hashToStateKey.set(sha, st.stateKey);
            }
          }
        }
        if (
          st.priority === "p0" &&
          p0CheckFrames &&
          !Object.prototype.hasOwnProperty.call(p0CheckFrames, st.stateKey)
        ) {
          latestSnapshotP0Errors.push(`${modId}:${st.stateKey} (missing in latest snapshot ${p0CheckSnapshot.id})`);
        } else if (
          modId === "arena-3d" &&
          latestWebSnapshot?.frames &&
          !Object.prototype.hasOwnProperty.call(latestWebSnapshot.frames, st.stateKey)
        ) {
          latestSnapshotArenaRequiredErrors.push(
            `${modId}:${st.stateKey} (${st.priority || "p1"} missing in latest web snapshot ${latestWebSnapshot.id})`,
          );
        }
      }
    }

    // 2. Verify zero missing P0 states across all UI modules (including arena-3d)
    if (Number(psi.missingP0Count) > 0) {
      missingP0Errors.push(`${modId}: missingP0Count=${psi.missingP0Count} (grade=${psi.readinessGrade})`);
    }
  }

  assert(
    duplicateErrors.length === 0,
    `Intra-module duplicate screenshots detected:\n  - ${duplicateErrors.join("\n  - ")}`,
  );
  assert(
    alignmentErrors.length === 0,
    `Inventory/pages-data alignment mismatch:\n  - ${alignmentErrors.join("\n  - ")}`,
  );
  assert(
    missingP0Errors.length === 0,
    `UI modules missing P0 captures:\n  - ${missingP0Errors.join("\n  - ")}`,
  );
  assert(
    latestSnapshotP0Errors.length === 0,
    `UI modules missing P0 captures in latest snapshot:\n  - ${latestSnapshotP0Errors.join("\n  - ")}`,
  );
  assert(
    latestSnapshotArenaRequiredErrors.length === 0,
    `arena-3d missing required captures in latest web snapshot:\n  - ${latestSnapshotArenaRequiredErrors.join("\n  - ")}`,
  );
  return {
    checkedModules: registry.modules.filter((m) => m.hasUi).length,
    capturedStates: overview?.pageStateSummary?.capturedStates ?? null,
    requiredStates: overview?.pageStateSummary?.requiredStates ?? null,
  };
}

function collectRelativeFiles(rootDir) {
  const out = [];
  const walk = (dir, prefix) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      const rel = prefix ? `${prefix}/${name}` : name;
      const lst = lstatSync(full);
      assert(!lst.isSymbolicLink(), `Symlink forbidden inside published site: ${rel}`);
      if (lst.isDirectory()) walk(full, rel);
      else if (lst.isFile()) out.push(rel);
      else throw new Error(`Unsupported file entry: ${rel}`);
    }
  };
  if (existsSync(rootDir)) walk(rootDir, "");
  return out.sort();
}

function assertFinitePct(value, label) {
  assert(typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100, `Invalid percentage ${label}: ${value}`);
}

function assertNonNegInt(value, label) {
  assert(Number.isInteger(value) && value >= 0 && value <= MAX_METRIC_VALUE, `Invalid non-negative integer ${label}: ${value}`);
}

function validateSceneAudits(sceneAudits, context) {
  assert(sceneAudits && typeof sceneAudits === "object" && !Array.isArray(sceneAudits), `Invalid sceneAudits in ${context}`);
  scanForForbiddenKeys(sceneAudits, `${context}.sceneAudits`);
  scanForLeakedStrings(sceneAudits, `${context}.sceneAudits`);
  for (const [stateKey, audit] of Object.entries(sceneAudits)) {
    assert(SAFE_SCENE_AUDIT_KEY_RE.test(stateKey), `Invalid sceneAudits key "${stateKey}" in ${context}`);
    assert(audit && typeof audit === "object" && !Array.isArray(audit), `Invalid sceneAudit entry "${stateKey}" in ${context}`);
    for (const k of Object.keys(audit)) {
      assert(ALLOWED_SCENE_AUDIT_KEYS.has(k), `Disallowed sceneAudit key "${k}" in ${context}/${stateKey}`);
    }
    assert(typeof audit.passed === "boolean", `sceneAudit.passed must be boolean in ${context}/${stateKey}`);
    assertNonNegInt(audit.issueCount, `${context}/${stateKey}.issueCount`);
    if (audit.painted !== undefined) assert(typeof audit.painted === "boolean", `sceneAudit.painted must be boolean in ${context}/${stateKey}`);
    if (audit.dirtyCount !== undefined) assertNonNegInt(audit.dirtyCount, `${context}/${stateKey}.dirtyCount`);
    if (audit.nodeCount !== undefined) assertNonNegInt(audit.nodeCount, `${context}/${stateKey}.nodeCount`);
    if (audit.edgeBleedDetected !== undefined) {
      assert(typeof audit.edgeBleedDetected === "boolean", `sceneAudit.edgeBleedDetected must be boolean in ${context}/${stateKey}`);
    }
    if (audit.narrowViewportSafe !== undefined) {
      assert(typeof audit.narrowViewportSafe === "boolean", `sceneAudit.narrowViewportSafe must be boolean in ${context}/${stateKey}`);
    }
  }
}

function validateQaSummary(qaSummary, context) {
  assert(qaSummary && typeof qaSummary === "object" && !Array.isArray(qaSummary), `Invalid qaSummary in ${context}`);
  scanForForbiddenKeys(qaSummary, context);
  scanForLeakedStrings(qaSummary, context);
  for (const k of Object.keys(qaSummary)) {
    assert(ALLOWED_QA_SUMMARY_KEYS.has(k), `Disallowed qaSummary key "${k}" in ${context}`);
  }
  assertNonNegInt(qaSummary.totalScenes, `${context}.totalScenes`);
  assertNonNegInt(qaSummary.passedScenes, `${context}.passedScenes`);
  assertNonNegInt(qaSummary.failedScenes, `${context}.failedScenes`);
  assertNonNegInt(qaSummary.edgeBleedCount, `${context}.edgeBleedCount`);
  assertNonNegInt(qaSummary.dirtyTextCount, `${context}.dirtyTextCount`);
  assertNonNegInt(qaSummary.narrowOverflowCount, `${context}.narrowOverflowCount`);
  assertFinitePct(qaSummary.qaPassRate, `${context}.qaPassRate`);
  assert(qaSummary.passedScenes + qaSummary.failedScenes === qaSummary.totalScenes, `qaSummary passed+failed mismatch in ${context}`);
  assert(qaSummary.edgeBleedCount <= qaSummary.totalScenes, `qaSummary edgeBleedCount exceeds totalScenes in ${context}`);
  assert(qaSummary.narrowOverflowCount <= qaSummary.totalScenes, `qaSummary narrowOverflowCount exceeds totalScenes in ${context}`);
}

function validateMissingP0Report(report, expectedLength, context, expectedModuleId = null) {
  assert(Array.isArray(report), `missingP0Report must be an array in ${context}`);
  assert(report.length === expectedLength, `missingP0Report length mismatch in ${context}: ${report.length} !== ${expectedLength}`);
  for (let i = 0; i < report.length; i++) {
    const item = report[i];
    const itemCtx = `${context}.missingP0Report[${i}]`;
    assert(item && typeof item === "object" && !Array.isArray(item), `Invalid item in ${itemCtx}`);
    const keys = Object.keys(item);
    assert(keys.length === ALLOWED_MISSING_P0_ITEM_KEYS.size, `Unexpected key count in ${itemCtx}`);
    for (const k of keys) {
      assert(ALLOWED_MISSING_P0_ITEM_KEYS.has(k), `Disallowed key "${k}" in ${itemCtx}`);
    }
    assert(typeof item.moduleId === "string" && SAFE_ID_RE.test(item.moduleId), `Invalid moduleId in ${itemCtx}`);
    if (expectedModuleId) {
      assert(item.moduleId === expectedModuleId, `Mismatched moduleId in ${itemCtx}: ${item.moduleId} !== ${expectedModuleId}`);
    }
    assert(typeof item.moduleName === "string" && item.moduleName.trim().length > 0 && item.moduleName.length <= 120, `Invalid moduleName in ${itemCtx}`);
    assert(typeof item.pageId === "string" && SAFE_INVENTORY_KEY_RE.test(item.pageId), `Invalid pageId in ${itemCtx}`);
    assert(typeof item.pageName === "string" && item.pageName.trim().length > 0 && item.pageName.length <= 120, `Invalid pageName in ${itemCtx}`);
    assert(typeof item.stateKey === "string" && SAFE_INVENTORY_KEY_RE.test(item.stateKey), `Invalid stateKey in ${itemCtx}`);
    assert(typeof item.label === "string" && item.label.trim().length > 0 && item.label.length <= 160, `Invalid label in ${itemCtx}`);
  }
}

function validateQaGateCore(q, allowedKeys, context) {
  assert(q && typeof q === "object" && !Array.isArray(q), `Missing or invalid qaGate in ${context}`);
  scanForForbiddenKeys(q, context);
  scanForLeakedStrings(q, context);
  for (const k of Object.keys(q)) {
    assert(allowedKeys.has(k), `Disallowed qaGate key "${k}" in ${context}`);
  }
  assertFinitePct(q.stateCoveragePct, `${context}.stateCoveragePct`);
  assertFinitePct(q.p0CoveragePct, `${context}.p0CoveragePct`);
  assertFinitePct(q.pageAlignmentPct, `${context}.pageAlignmentPct`);
  assert(q.visualQaPassRate === null || (typeof q.visualQaPassRate === "number" && Number.isFinite(q.visualQaPassRate) && q.visualQaPassRate >= 0 && q.visualQaPassRate <= 100), `Invalid ${context}.visualQaPassRate: ${q.visualQaPassRate}`);
  assert(ALLOWED_READINESS_GRADES.has(q.readinessGrade), `Invalid ${context}.readinessGrade: ${q.readinessGrade}`);
  assertNonNegInt(q.p0RequiredCount, `${context}.p0RequiredCount`);
  assertNonNegInt(q.p0CapturedCount, `${context}.p0CapturedCount`);
  assertNonNegInt(q.missingP0Count, `${context}.missingP0Count`);
  assert(q.p0CapturedCount <= q.p0RequiredCount, `${context}.p0CapturedCount exceeds p0RequiredCount`);
  assert(q.missingP0Count === q.p0RequiredCount - q.p0CapturedCount, `${context}.missingP0Count mismatch`);
  assertNonNegInt(q.auditedScenes, `${context}.auditedScenes`);
  assertNonNegInt(q.passedScenes, `${context}.passedScenes`);
  assertNonNegInt(q.failedScenes, `${context}.failedScenes`);
  assertNonNegInt(q.edgeBleedCount, `${context}.edgeBleedCount`);
  assertNonNegInt(q.dirtyTextCount, `${context}.dirtyTextCount`);
  assertNonNegInt(q.narrowOverflowCount, `${context}.narrowOverflowCount`);
  assertNonNegInt(q.errorCount, `${context}.errorCount`);
  assert(q.passedScenes + q.failedScenes === q.auditedScenes, `${context} passed+failed scenes mismatch`);
  assert(q.edgeBleedCount <= q.auditedScenes, `${context} edgeBleedCount exceeds auditedScenes`);
  assert(q.narrowOverflowCount <= q.auditedScenes, `${context} narrowOverflowCount exceeds auditedScenes`);
  if (q.auditedScenes === 0) {
    assert(q.visualQaPassRate === null, `${context}.visualQaPassRate must be null when auditedScenes === 0`);
  } else {
    assert(q.visualQaPassRate !== null, `${context}.visualQaPassRate must be finite percentage when auditedScenes > 0`);
  }
}

function validateModuleQaGate(mod) {
  const ctx = `modules/${mod.id}.json#qaGate`;
  validateQaGateCore(mod.qaGate, ALLOWED_MODULE_QA_GATE_KEYS, ctx);
  assert(mod.qaGate.missingP0Count === mod.pageStateInventory.missingP0Count, `${ctx}.missingP0Count does not match pageStateInventory`);
  assert(mod.qaGate.stateCoveragePct === mod.pageStateInventory.stateCoveragePct, `${ctx}.stateCoveragePct does not match pageStateInventory`);
  assert(mod.qaGate.pageAlignmentPct === mod.pageStateInventory.pageAlignmentPct, `${ctx}.pageAlignmentPct does not match pageStateInventory`);
  validateMissingP0Report(mod.qaGate.missingP0Report, mod.qaGate.missingP0Count, ctx, mod.id);
}

function validateOverviewQaGate(overview) {
  const ctx = "overview.json#qaGate";
  const q = overview.qaGate;
  validateQaGateCore(q, ALLOWED_OVERVIEW_QA_GATE_KEYS, ctx);
  assert(q.gradeBreakdown && typeof q.gradeBreakdown === "object" && !Array.isArray(q.gradeBreakdown), `Missing gradeBreakdown in ${ctx}`);
  for (const k of Object.keys(q.gradeBreakdown)) {
    assert(ALLOWED_READINESS_GRADES.has(k), `Disallowed gradeBreakdown key "${k}" in ${ctx}`);
    assertNonNegInt(q.gradeBreakdown[k], `${ctx}.gradeBreakdown.${k}`);
  }
  const gradeSum = (q.gradeBreakdown.A ?? 0) + (q.gradeBreakdown.B ?? 0) + (q.gradeBreakdown.C ?? 0) + (q.gradeBreakdown.D ?? 0);
  assert(gradeSum === overview.summary.uiModuleCount, `${ctx}.gradeBreakdown sum (${gradeSum}) !== uiModuleCount (${overview.summary.uiModuleCount})`);
  assert(q.missingP0Count === overview.summary.totalMissingP0States, `${ctx}.missingP0Count !== overview.summary.totalMissingP0States`);
  validateMissingP0Report(q.missingP0Report, q.missingP0Count, ctx);

  let sumP0Req = 0;
  let sumP0Cap = 0;
  let sumAudited = 0;
  let sumPassed = 0;
  let sumBleed = 0;
  let sumDirty = 0;
  let sumOverflow = 0;
  const modGrades = { A: 0, B: 0, C: 0, D: 0 };
  for (const m of overview.modules) {
    if (!m.hasUi) continue;
    validateQaGateCore(m.qaGate, ALLOWED_COMPACT_QA_GATE_KEYS, `overview.modules.${m.id}.qaGate`);
    sumP0Req += m.qaGate.p0RequiredCount;
    sumP0Cap += m.qaGate.p0CapturedCount;
    sumAudited += m.qaGate.auditedScenes;
    sumPassed += m.qaGate.passedScenes;
    sumBleed += m.qaGate.edgeBleedCount;
    sumDirty += m.qaGate.dirtyTextCount;
    sumOverflow += m.qaGate.narrowOverflowCount;
    modGrades[m.qaGate.readinessGrade]++;
  }
  assert(sumP0Req === q.p0RequiredCount, `${ctx}.p0RequiredCount sum mismatch`);
  assert(sumP0Cap === q.p0CapturedCount, `${ctx}.p0CapturedCount sum mismatch`);
  assert(sumAudited === q.auditedScenes, `${ctx}.auditedScenes sum mismatch`);
  assert(sumPassed === q.passedScenes, `${ctx}.passedScenes sum mismatch`);
  assert(sumBleed === q.edgeBleedCount, `${ctx}.edgeBleedCount sum mismatch`);
  assert(sumDirty === q.dirtyTextCount, `${ctx}.dirtyTextCount sum mismatch`);
  assert(sumOverflow === q.narrowOverflowCount, `${ctx}.narrowOverflowCount sum mismatch`);
  for (const g of ["A", "B", "C", "D"]) {
    assert(modGrades[g] === q.gradeBreakdown[g], `${ctx}.gradeBreakdown.${g} mismatch`);
  }
}

function validateModulePageStateInventory(siteRoot, mod, checkedImages) {
  const psi = mod.pageStateInventory;
  assert(psi && typeof psi === "object" && !Array.isArray(psi), `Missing enriched pageStateInventory in ${mod.id}.json`);
  scanForLeakedStrings(psi, `modules/${mod.id}.json#pageStateInventory`);

  assert(typeof psi.funappModule === "string" && psi.funappModule.length > 0 && psi.funappModule.length <= 64, `Invalid psi.funappModule in ${mod.id}`);
  assert(Number.isInteger(psi.funappPageCount) && psi.funappPageCount >= 1, `Invalid psi.funappPageCount in ${mod.id}`);
  assert(Number.isInteger(psi.pocketfunPageCount) && psi.pocketfunPageCount >= 1, `Invalid psi.pocketfunPageCount in ${mod.id}`);
  assertFinitePct(psi.pageAlignmentPct, `${mod.id}.pageAlignmentPct`);
  assert(ALLOWED_PARITY_STATUSES.has(psi.uiParityStatus), `Invalid psi.uiParityStatus in ${mod.id}: ${psi.uiParityStatus}`);
  assert(Array.isArray(psi.parityGaps), `Invalid psi.parityGaps in ${mod.id}`);
  assert(Number.isInteger(psi.requiredStateCount) && psi.requiredStateCount >= 1, `Invalid psi.requiredStateCount in ${mod.id}`);
  assert(Number.isInteger(psi.capturedStateCount) && psi.capturedStateCount >= 0 && psi.capturedStateCount <= psi.requiredStateCount, `Invalid psi.capturedStateCount in ${mod.id}`);
  assert(psi.missingStateCount === psi.requiredStateCount - psi.capturedStateCount, `psi.missingStateCount mismatch in ${mod.id}`);
  assert(Number.isInteger(psi.missingP0Count) && psi.missingP0Count >= 0 && psi.missingP0Count <= psi.missingStateCount, `Invalid psi.missingP0Count in ${mod.id}`);
  assertFinitePct(psi.stateCoveragePct, `${mod.id}.stateCoveragePct`);
  assert(Array.isArray(psi.liveCapturedStates), `Invalid psi.liveCapturedStates in ${mod.id}`);
  assert(Array.isArray(psi.missingStates) && psi.missingStates.length === psi.missingStateCount, `psi.missingStates length mismatch in ${mod.id}`);
  assert(Array.isArray(psi.pages) && psi.pages.length >= 1, `Invalid psi.pages in ${mod.id}`);

  let sumReq = 0;
  let sumCap = 0;
  for (const page of psi.pages) {
    assert(typeof page.pageId === "string" && SAFE_INVENTORY_KEY_RE.test(page.pageId), `Invalid psi pageId in ${mod.id}`);
    assert(ALLOWED_PAGE_KINDS.has(page.kind), `Invalid psi page kind in ${mod.id}/${page.pageId}`);
    assert(Array.isArray(page.states) && page.states.length >= 1, `Empty psi page.states in ${mod.id}/${page.pageId}`);
    assert(page.capturedStateCount <= page.requiredStateCount, `Page capturedStateCount exceeds requiredStateCount in ${mod.id}/${page.pageId}`);
    for (const st of page.states) {
      assert(typeof st.stateKey === "string" && SAFE_INVENTORY_KEY_RE.test(st.stateKey), `Invalid psi stateKey in ${mod.id}/${page.pageId}`);
      assert(ALLOWED_STATE_PRIORITIES.has(st.priority), `Invalid psi state priority in ${mod.id}/${st.stateKey}`);
      assert(typeof st.captured === "boolean" && typeof st.liveCaptured === "boolean", `Invalid psi captured flags in ${mod.id}/${st.stateKey}`);
      if (st.image !== null) {
        validateImageFile(siteRoot, st.image);
        checkedImages.add(st.image);
      }
      sumReq++;
      if (st.captured) sumCap++;
    }
  }
  assert(sumReq === psi.requiredStateCount && sumCap === psi.capturedStateCount, `psi page totals mismatch in ${mod.id}`);
}

function validateOverviewInventoryMetrics(overview) {
  const s = overview.summary;
  assert(s && typeof s === "object", "Missing overview.summary");
  assert(Number.isInteger(s.totalFunAppPages) && s.totalFunAppPages >= 0, "Invalid overview.summary.totalFunAppPages");
  assert(Number.isInteger(s.totalPocketFunPages) && s.totalPocketFunPages >= 0, "Invalid overview.summary.totalPocketFunPages");
  assertFinitePct(s.pageAlignmentPct, "overview.summary.pageAlignmentPct");
  assert(Number.isInteger(s.totalRequiredStates) && s.totalRequiredStates >= 0, "Invalid overview.summary.totalRequiredStates");
  assert(Number.isInteger(s.totalCapturedStates) && s.totalCapturedStates >= 0 && s.totalCapturedStates <= s.totalRequiredStates, "Invalid overview.summary.totalCapturedStates");
  assert(s.totalMissingStates === s.totalRequiredStates - s.totalCapturedStates, "overview.summary.totalMissingStates mismatch");
  assert(Number.isInteger(s.totalMissingP0States) && s.totalMissingP0States >= 0 && s.totalMissingP0States <= s.totalMissingStates, "Invalid overview.summary.totalMissingP0States");
  assertFinitePct(s.stateCoveragePct, "overview.summary.stateCoveragePct");
  assert(s.parityBreakdown && typeof s.parityBreakdown === "object", "Missing overview.summary.parityBreakdown");
  const pbSum = (s.parityBreakdown.aligned ?? -1) + (s.parityBreakdown.partial ?? -1) + (s.parityBreakdown.wireframe ?? -1);
  assert(
    Number.isInteger(s.parityBreakdown.aligned) && s.parityBreakdown.aligned >= 0 &&
      Number.isInteger(s.parityBreakdown.partial) && s.parityBreakdown.partial >= 0 &&
      Number.isInteger(s.parityBreakdown.wireframe) && s.parityBreakdown.wireframe >= 0 &&
      pbSum === s.uiModuleCount,
    "overview.summary.parityBreakdown does not sum to uiModuleCount",
  );

  let sumFun = 0;
  let sumPf = 0;
  let sumReq = 0;
  let sumCap = 0;
  let sumMissP0 = 0;
  for (const m of overview.modules) {
    if (!m.hasUi) continue;
    assert(Number.isInteger(m.funappPageCount) && m.funappPageCount >= 1, `Invalid overview funappPageCount for ${m.id}`);
    assert(Number.isInteger(m.pocketfunPageCount) && m.pocketfunPageCount >= 1, `Invalid overview pocketfunPageCount for ${m.id}`);
    assertFinitePct(m.pageAlignmentPct, `overview.${m.id}.pageAlignmentPct`);
    assert(Number.isInteger(m.requiredStateCount) && m.requiredStateCount >= 1, `Invalid overview requiredStateCount for ${m.id}`);
    assert(Number.isInteger(m.capturedStateCount) && m.capturedStateCount >= 0 && m.capturedStateCount <= m.requiredStateCount, `Invalid overview capturedStateCount for ${m.id}`);
    assert(m.missingStateCount === m.requiredStateCount - m.capturedStateCount, `overview missingStateCount mismatch for ${m.id}`);
    assert(Number.isInteger(m.missingP0Count) && m.missingP0Count >= 0 && m.missingP0Count <= m.missingStateCount, `Invalid overview missingP0Count for ${m.id}`);
    assertFinitePct(m.stateCoveragePct, `overview.${m.id}.stateCoveragePct`);
    assert(ALLOWED_PARITY_STATUSES.has(m.uiParityStatus), `Invalid overview uiParityStatus for ${m.id}: ${m.uiParityStatus}`);
    sumFun += m.funappPageCount;
    sumPf += m.pocketfunPageCount;
    sumReq += m.requiredStateCount;
    sumCap += m.capturedStateCount;
    sumMissP0 += m.missingP0Count;
  }
  assert(sumFun === s.totalFunAppPages, `overview totalFunAppPages mismatch: ${sumFun} !== ${s.totalFunAppPages}`);
  assert(sumPf === s.totalPocketFunPages, `overview totalPocketFunPages mismatch: ${sumPf} !== ${s.totalPocketFunPages}`);
  assert(sumReq === s.totalRequiredStates, `overview totalRequiredStates mismatch: ${sumReq} !== ${s.totalRequiredStates}`);
  assert(sumCap === s.totalCapturedStates, `overview totalCapturedStates mismatch: ${sumCap} !== ${s.totalCapturedStates}`);
  assert(sumMissP0 === s.totalMissingP0States, `overview totalMissingP0States mismatch: ${sumMissP0} !== ${s.totalMissingP0States}`);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const siteRoot = opts.site;

  assert(existsSync(join(siteRoot, "index.html")), "Missing root index.html");
  assert(existsSync(join(siteRoot, "data/registry.json")), "Missing data/registry.json");
  assert(existsSync(join(siteRoot, "data/overview.json")), "Missing data/overview.json");

  const registry = JSON.parse(readFileSync(join(siteRoot, "data/registry.json"), "utf8"));
  scanForForbiddenKeys(registry, "registry.json");
  assert(Array.isArray(registry.modules) && registry.modules.length > 0, "registry.modules must be non-empty");

  const seenIds = new Set();
  const checkedImages = new Set();
  let arenaModule;

  for (const entry of registry.modules) {
    assert(SAFE_ID_RE.test(entry.id), `Invalid module id: ${entry.id}`);
    assert(!seenIds.has(entry.id), `Duplicate module id: ${entry.id}`);
    seenIds.add(entry.id);
    assert(ALLOWED_CATEGORIES.has(entry.category), `Invalid category for ${entry.id}: ${entry.category}`);
    assert(typeof entry.route === "string" && /^(games|modules)\/[a-z0-9-]+\/$/.test(entry.route), `Unsafe route for ${entry.id}: ${entry.route}`);
    assert(existsSync(join(siteRoot, entry.route, "index.html")), `Missing generated HTML page for ${entry.id}: ${entry.route}index.html`);

    const modPath = join(siteRoot, "data/modules", `${entry.id}.json`);
    assert(existsSync(modPath), `Missing module JSON: data/modules/${entry.id}.json`);
    const mod = JSON.parse(readFileSync(modPath, "utf8"));
    scanForForbiddenKeys(mod, `modules/${entry.id}.json`);
    assert(mod.id === entry.id, `Module id mismatch in ${entry.id}.json`);
    assert(ALLOWED_STATUSES.has(mod.status), `Invalid status "${mod.status}" in ${entry.id}.json`);
    if (entry.id === "arena-3d") arenaModule = mod;

    if (Array.isArray(mod.checklist)) {
      for (const item of mod.checklist) {
        assert(typeof item.title === "string" && item.title.length > 0, `Invalid checklist title in ${entry.id}`);
        assert(ALLOWED_STATUSES.has(item.status), `Invalid checklist status "${item.status}" in ${entry.id}`);
      }
    }

    if (Array.isArray(mod.snapshots)) {
      for (const snap of mod.snapshots) {
        assert(snap && typeof snap === "object", `Invalid snapshot in ${entry.id}`);
        assert(typeof snap.id === "string" && snap.id.length > 0, `Missing snapshot id in ${entry.id}`);
        assert(snap.frames && typeof snap.frames === "object", `Missing snapshot frames in ${entry.id}/${snap.id}`);
        for (const [frameKey, rel] of Object.entries(snap.frames)) {
          validateImageFile(siteRoot, rel);
          if (entry.id === "arena-3d" && rel.endsWith(".png")) {
            assertPngStageNotBlank(
              readFileSync(resolve(siteRoot, rel)),
              `${entry.id}/${snap.id}:${frameKey} (${rel})`,
            );
          }
          checkedImages.add(rel);
        }
        if (snap.metrics) {
          validateMetrics(snap.metrics, `${entry.id}/${snap.id}`);
        }
        if (snap.sceneAudits) {
          validateSceneAudits(snap.sceneAudits, `${entry.id}/${snap.id}`);
        }
      }
    }

    if (mod.exploration?.qaSummary) {
      validateQaSummary(mod.exploration.qaSummary, `modules/${entry.id}.json#exploration.qaSummary`);
    }

    if (entry.hasUi) {
      validateModulePageStateInventory(siteRoot, mod, checkedImages);
      validateModuleQaGate(mod);
    }
  }

  if (arenaModule) validateArenaPlatformLinks(arenaModule);

  const overview = JSON.parse(readFileSync(join(siteRoot, "data/overview.json"), "utf8"));
  scanForForbiddenKeys(overview, "overview.json");
  assert(Array.isArray(overview.modules) && overview.modules.length === registry.modules.length, "overview.modules length mismatch");
  for (const m of overview.modules) {
    if (m.previewImage) validateImageFile(siteRoot, m.previewImage);
  }
  validateOverviewInventoryMetrics(overview);
  validateOverviewQaGate(overview);

  const galleryFile = join(siteRoot, ARENA_ACTION_MANIFEST);
  const comparisonFile = join(siteRoot, ARENA_SCENE_COMPARISON);
  const checkedVideos = new Set();
  const gallerySummary = overview.modules.find(module => module.id === "arena-3d")?.actionGallery;
  if (existsSync(galleryFile)) {
    assert(lstatSync(galleryFile).isFile(), "Gallery manifest must be a regular file");
    let galleryBytes = 0;
    const manifest = JSON.parse(readFileSync(galleryFile, "utf8"));
    const entries = arenaActions(manifest);
    const previewImage = entries.find(entry => entry.id === "luna-s2-0").image;
    for (const metadata of [arenaModule?.actionGallery, gallerySummary]) {
      assert(metadata && Object.keys(manifest).every(key => metadata[key] === manifest[key]) &&
        metadata.imageCount === entries.length && metadata.videoCount === entries.length &&
        metadata.previewImage === previewImage, "Arena gallery metadata must match the media manifest");
    }
    for (const { image, video } of entries) {
      validateImageFile(siteRoot, image);
      const png = readFileSync(join(siteRoot, image));
      assert(png.length <= 2 * 1024 * 1024 && png.length >= 24 && png[0] === 0x89 && png.toString("ascii", 12, 16) === "IHDR" &&
        png.readUInt32BE(16) === 540 && png.readUInt32BE(20) === 960, `Invalid gallery PNG dimensions: ${image}`);
      checkedImages.add(image);
      const file = join(siteRoot, video);
      const size = lstatSync(file);
      assert(size.isFile() && size.size > 16 && size.size <= 4 * 1024 * 1024 &&
        realpathSync(file).startsWith(realpathSync(siteRoot) + sep + "media" + sep + "arena-3d" + sep),
      `Invalid gallery video file: ${video}`);
      const header = readFileSync(file).toString("ascii", 4, 8);
      assert(header === "ftyp", `Invalid MP4 header: ${video}`);
      checkedVideos.add(video);
      galleryBytes += png.length + size.size;
    }
    if (existsSync(comparisonFile)) {
      assert(lstatSync(comparisonFile).isFile() && lstatSync(comparisonFile).size <= 1280, "Invalid Arena Scene comparison manifest");
      const { videos } = arenaSceneComparison(JSON.parse(readFileSync(comparisonFile, "utf8")), manifest);
      for (const video of videos) {
        const file = join(siteRoot, video);
        const size = lstatSync(file);
        assert(size.isFile() && size.size > 16 && size.size <= 4 * 1024 * 1024 &&
          realpathSync(file).startsWith(realpathSync(siteRoot) + sep + "media" + sep + "arena-3d" + sep) &&
          readFileSync(file).toString("ascii", 4, 8) === "ftyp", "Invalid Arena Scene MP4");
        checkedVideos.add(video);
        galleryBytes += size.size;
      }
    }
    assert(galleryBytes <= 256 * 1024 * 1024, "Arena gallery exceeds 256 MiB");
  } else {
    assert(!existsSync(comparisonFile), "Arena Scene comparison requires its matching gallery");
    assert(!arenaModule?.actionGallery && !gallerySummary, "Arena gallery metadata has no media manifest");
  }

  // Walk media/ to ensure zero unreferenced or unvalidated extra files can leak
  const mediaFiles = collectRelativeFiles(join(siteRoot, "media")).map((rel) => `media/${rel}`);
  for (const rel of mediaFiles) {
    assert(checkedImages.has(rel) || checkedVideos.has(rel), `Unreferenced extra file inside media/: ${rel}`);
  }

  if (opts.checkVoltwing) {
    const vwRoot = join(siteRoot, "demos/voltwing");
    const actualVwFiles = collectRelativeFiles(vwRoot);
    const expectedVwFiles = [...VOLTWING_FILES].sort();
    assert(
      actualVwFiles.length === expectedVwFiles.length &&
      actualVwFiles.every((f, idx) => f === expectedVwFiles[idx]),
      `VoltWing sandbox file set does not match exact 13-file allowlist (found ${actualVwFiles.length} files)`,
    );
    for (const rel of VOLTWING_FILES) {
      const f = join(vwRoot, rel);
      assert(statSync(f).size > 0, `Empty VoltWing demo file: demos/voltwing/${rel}`);
    }
  }

  const invSummary = validatePageStateInventory(siteRoot, registry);

  if (opts.checkPagesData) {
    validateLivePagesDataGate(siteRoot, registry, overview);
  }

  console.log(
    `Dashboard validation passed: ${registry.modules.length} module page(s), ${checkedImages.size} verified screenshot(s), inventory ${invSummary.totalUiModules} UI modules (${invSummary.totalCurrentlyCapturedStates}/${invSummary.totalRequiredStates} states)${opts.checkVoltwing ? ", VoltWing 13-file sandbox verified" : ""}${opts.checkPagesData ? ", live pages-data anti-duplicate & P0 gate verified" : ""}.`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
