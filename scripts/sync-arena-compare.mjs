#!/usr/bin/env node
/**
 * Sync dual-host 3D arena screenshots and whitelisted performance metrics
 * from the private PocketFun draft Release into `arena-compare/manifest.json`.
 *
 * Usage:
 *   node scripts/sync-arena-compare.mjs
 *   node scripts/sync-arena-compare.mjs --run-id <runId>
 *   node scripts/sync-arena-compare.mjs --run-id <runId> --dry-run
 *
 * Pure Node.js ESM (zero external dependencies). Never logs tokens or secrets.
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_TARGET_ROOT = resolve(SCRIPT_DIR, "..");
const DEFAULT_SOURCE_REPO = "Lovappen/PocketFun";
const DEFAULT_CI_REPO = "Lovappen/tryjoy-public-ci";
const DEFAULT_WORKFLOW = "guest-checks.yml";

const MAX_METRICS_BYTES = 4096;
const MAX_METRIC_VALUE = 1_000_000;
const ALLOWED_WEB_KEYS = new Set([
  "fps", "frameMsP50", "frameMsP95", "firstFrameMs",
  "drawCalls", "triangles", "samples",
]);
const ALLOWED_NATIVE_KEYS = new Set([
  "fps", "frameMsP50", "frameMsP95", "firstFrameMs",
  "drawCalls", "triangles", "renderWidth", "renderHeight",
  "skinMs", "rasterMs", "uploadMs", "stageMs", "peakMemoryMb", "samples",
]);
const ALLOWED_STAGE_KEYS = new Set(["skinning", "raster", "upload"]);

function parseArgs(argv) {
  const opts = {
    runId: null,
    sourceRepo: DEFAULT_SOURCE_REPO,
    ciRepo: DEFAULT_CI_REPO,
    workflow: DEFAULT_WORKFLOW,
    draftId: null,
    targetRoot: DEFAULT_TARGET_ROOT,
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--run-id" && argv[i + 1]) opts.runId = argv[++i];
    else if (arg === "--source-repo" && argv[i + 1]) opts.sourceRepo = argv[++i];
    else if (arg === "--ci-repo" && argv[i + 1]) opts.ciRepo = argv[++i];
    else if (arg === "--draft-id" && argv[i + 1]) opts.draftId = argv[++i];
    else if (arg === "--target" && argv[i + 1]) opts.targetRoot = resolve(argv[++i]);
    else if (arg === "--dry-run") opts.dryRun = true;
    else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: node scripts/sync-arena-compare.mjs [--run-id <id>] [--source-repo owner/repo] [--ci-repo owner/repo] [--draft-id <id>] [--target <dir>] [--dry-run]",
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

function resolveGhBin() {
  for (const candidate of ["/opt/homebrew/bin/gh", "/usr/local/bin/gh", "gh"]) {
    if (candidate === "gh" || existsSync(candidate)) return candidate;
  }
  return "gh";
}

function ghEnv() {
  const env = { ...process.env };
  if (!env.SSL_CERT_FILE && existsSync("/etc/ssl/cert.pem")) {
    env.SSL_CERT_FILE = "/etc/ssl/cert.pem";
  }
  if (!env.GH_CONFIG_DIR) {
    const candidates = [
      join("/Users", userInfo().username, ".config", "gh"),
      join(homedir(), ".config", "gh"),
    ];
    const found = candidates.find(dir => existsSync(join(dir, "hosts.yml")));
    if (found) env.GH_CONFIG_DIR = found;
  }
  return env;
}

function ghApiJson(endpoint) {
  const out = execFileSync(resolveGhBin(), ["api", endpoint], {
    env: ghEnv(),
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  return JSON.parse(out);
}

function ghDownloadAsset(sourceRepo, assetId) {
  return execFileSync(
    resolveGhBin(),
    ["api", "-H", "Accept: application/octet-stream", `repos/${sourceRepo}/releases/assets/${assetId}`],
    {
      env: ghEnv(),
      maxBuffer: 16 * 1024 * 1024,
    },
  );
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function validateNumericMetrics(rawBuffer, expectedHost) {
  if (rawBuffer.byteLength > MAX_METRICS_BYTES) {
    throw new Error(`Metrics payload for ${expectedHost} exceeds ${MAX_METRICS_BYTES} bytes`);
  }
  const parsed = JSON.parse(rawBuffer.toString("utf8"));
  if (!isPlainObject(parsed) || parsed.host !== expectedHost) {
    throw new Error(`Metrics host mismatch: expected ${expectedHost}`);
  }
  const allowed = expectedHost === "web-chromium-swiftshader" ? ALLOWED_WEB_KEYS : ALLOWED_NATIVE_KEYS;
  const clean = { host: expectedHost };
  for (const [key, value] of Object.entries(parsed)) {
    if (key === "host") continue;
    if (!allowed.has(key)) {
      throw new Error(`Disallowed metric field "${key}" for ${expectedHost}`);
    }
    if (key === "stageMs") {
      if (!isPlainObject(value)) {
        throw new Error("stageMs must be a plain object");
      }
      const stage = {};
      for (const [sk, sv] of Object.entries(value)) {
        if (!ALLOWED_STAGE_KEYS.has(sk)) {
          throw new Error(`Disallowed stageMs field "${sk}"`);
        }
        if (typeof sv !== "number" || !Number.isFinite(sv) || sv < 0 || sv > MAX_METRIC_VALUE) {
          throw new Error(`Invalid stageMs.${sk} value`);
        }
        stage[sk] = sv;
      }
      clean.stageMs = stage;
      continue;
    }
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > MAX_METRIC_VALUE) {
      throw new Error(`Invalid metric "${key}" value for ${expectedHost}`);
    }
    clean[key] = value;
  }
  if (
    typeof clean.frameMsP50 === "number" &&
    typeof clean.frameMsP95 === "number" &&
    clean.frameMsP95 < clean.frameMsP50
  ) {
    throw new Error(`Inconsistent percentiles for ${expectedHost}: frameMsP95 < frameMsP50`);
  }
  return clean;
}

function findDraftRelease(sourceRepo, draftId) {
  if (draftId) {
    const release = ghApiJson(`repos/${sourceRepo}/releases/${draftId}`);
    if (!release?.draft) {
      throw new Error(`Release ${draftId} in ${sourceRepo} is not a draft release`);
    }
    return release;
  }
  const releases = ghApiJson(`repos/${sourceRepo}/releases?per_page=20`);
  const draft = releases.find(
    r => r.draft && String(r.tag_name ?? "").includes("arena-visual-review"),
  ) ?? releases.find(r => r.draft);
  if (!draft) {
    throw new Error(`No private draft release found in ${sourceRepo}`);
  }
  return draft;
}

function groupAssetsByRun(assets) {
  const groups = new Map();
  const pattern = /^([a-f0-9]{12})-(\d+)-(\d+)-(ios-1\.png|ios-2\.png|web-1\.png|web-2\.png|web-metrics\.json|native-metrics\.json|ios-metrics\.json)$/;
  for (const asset of assets ?? []) {
    const match = pattern.exec(asset.name ?? "");
    if (!match) continue;
    const [, sha12, runId, attempt, kind] = match;
    const key = `${runId}-${attempt}`;
    if (!groups.has(key)) {
      groups.set(key, {
        sha12,
        runId,
        attempt: Number(attempt),
        createdAt: asset.created_at ?? new Date().toISOString(),
        files: new Map(),
      });
    }
    const group = groups.get(key);
    group.files.set(kind, asset);
    if ((asset.created_at ?? "") > group.createdAt) {
      group.createdAt = asset.created_at;
    }
  }
  return groups;
}

function findTargetGroup(groups, ciRepo, workflow, requestedRunId) {
  if (requestedRunId) {
    const candidates = [...groups.values()]
      .filter(g => g.runId === String(requestedRunId))
      .sort((a, b) => b.attempt - a.attempt);
    if (!candidates.length) {
      throw new Error(`No draft release assets found for run ID ${requestedRunId}`);
    }
    return candidates[0];
  }

  const runsPayload = ghApiJson(
    `repos/${ciRepo}/actions/workflows/${workflow}/runs?status=completed&per_page=30`,
  );
  const greenRunIds = (runsPayload.workflow_runs ?? [])
    .filter(r => r.conclusion === "success")
    .map(r => String(r.id));

  for (const runId of greenRunIds) {
    const matches = [...groups.values()]
      .filter(g => g.runId === runId)
      .filter(g =>
        ["ios-1.png", "ios-2.png", "web-1.png", "web-2.png"].every(f => g.files.has(f)),
      )
      .sort((a, b) => b.attempt - a.attempt);
    if (matches.length) return matches[0];
  }
  throw new Error(`No all-green paired_hosts run with all 4 PNGs found in ${ciRepo}`);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const release = findDraftRelease(opts.sourceRepo, opts.draftId);
  const groups = groupAssetsByRun(release.assets);
  const target = findTargetGroup(groups, opts.ciRepo, opts.workflow, opts.runId);

  const requiredPngs = ["ios-1.png", "ios-2.png", "web-1.png", "web-2.png"];
  const missing = requiredPngs.filter(name => !target.files.has(name));
  if (missing.length > 0) {
    throw new Error(`Run ${target.runId} is missing required PNG assets: ${missing.join(", ")}`);
  }

  const manifestPath = join(opts.targetRoot, "arena-compare", "manifest.json");
  const imagesDir = join(opts.targetRoot, "arena-compare", "images");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));

  let webMetrics = null;
  if (target.files.has("web-metrics.json")) {
    const buf = ghDownloadAsset(opts.sourceRepo, target.files.get("web-metrics.json").id);
    webMetrics = validateNumericMetrics(buf, "web-chromium-swiftshader");
  }

  let nativeMetrics = null;
  const nativeFile = target.files.get("native-metrics.json") ?? target.files.get("ios-metrics.json");
  if (nativeFile) {
    const buf = ghDownloadAsset(opts.sourceRepo, nativeFile.id);
    nativeMetrics = validateNumericMetrics(buf, "ios-simulator-threert");
  }

  const sha8 = target.sha12.slice(0, 8);
  const iosId = `ios-sim-${sha8}`;
  const webId = `web-${sha8}`;

  const iosSnapshot = {
    id: iosId,
    label: `iOS 模拟器原生 ThreeRT（${sha8} · Run ${target.runId}）`,
    commit: target.sha12,
    runId: target.runId,
    host: "iOS Simulator · Native ThreeRT (390×780)",
    capturedAt: target.createdAt,
    summary: `同提交（${sha8}）iOS Simulator 原生 ThreeRT 双帧实图${nativeMetrics ? "与白名单性能指标" : ""}，用于与 Web 宿主对照。`,
    ...(nativeMetrics ? { metrics: nativeMetrics } : {}),
    frames: {
      scene1: `images/${target.files.get("ios-1.png").name}`,
      scene2: `images/${target.files.get("ios-2.png").name}`,
    },
  };

  const webSnapshot = {
    id: webId,
    label: `Web 优化版 + FPS 采集（${sha8} · Run ${target.runId}）`,
    commit: target.sha12,
    runId: target.runId,
    host: "Web · Chromium SwiftShader (390×780)",
    capturedAt: target.createdAt,
    summary: `同提交（${sha8}）Web Chromium SwiftShader 双帧实图${webMetrics ? "与白名单性能指标" : ""}（软件光栅，非真机）。`,
    ...(webMetrics ? { metrics: webMetrics } : {}),
    frames: {
      scene1: `images/${target.files.get("web-1.png").name}`,
      scene2: `images/${target.files.get("web-2.png").name}`,
    },
  };

  if (opts.dryRun) {
    console.log(JSON.stringify({ dryRun: true, runId: target.runId, commit: target.sha12, iosId, webId, hasWebMetrics: Boolean(webMetrics), hasNativeMetrics: Boolean(nativeMetrics) }, null, 2));
    return;
  }

  mkdirSync(imagesDir, { recursive: true });
  for (const name of requiredPngs) {
    const asset = target.files.get(name);
    const dest = join(imagesDir, asset.name);
    if (!existsSync(dest)) {
      const data = ghDownloadAsset(opts.sourceRepo, asset.id);
      writeFileSync(dest, data);
    }
  }

  const remaining = (manifest.snapshots ?? []).filter(
    s => s.id !== iosId && s.id !== webId,
  );
  manifest.updatedAt = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  manifest.banner = `最新双宿主实图（${sha8} · Run ${target.runId}），默认对比同提交 Web（Chromium SwiftShader）vs iOS 模拟器（原生 ThreeRT）${nativeMetrics && webMetrics ? "并附带双端白名单性能指标" : ""}。`;
  manifest.defaultLeft = webId;
  manifest.defaultRight = iosId;
  manifest.snapshots = [iosSnapshot, webSnapshot, ...remaining];

  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
  console.log(`Synced run ${target.runId} (${sha8}): web=${Boolean(webMetrics)}, native=${Boolean(nativeMetrics)}`);
}

main();
