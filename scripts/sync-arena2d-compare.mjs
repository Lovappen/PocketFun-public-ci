#!/usr/bin/env node
/**
 * Sync multi-platform 2D arena screenshots and whitelisted performance metrics
 * from the private PocketFun draft Release (`arena2d-visual-review-20261225`)
 * into `arena2d-compare/images/` and `data/modules/arena-2d.json`.
 *
 * Usage:
 *   node scripts/sync-arena2d-compare.mjs
 *   node scripts/sync-arena2d-compare.mjs --platform all --workflow arena2d-platform-matrix.yml
 *   node scripts/sync-arena2d-compare.mjs --run-id <runId>
 *   node scripts/sync-arena2d-compare.mjs --run-id <runId> --dry-run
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
const DEFAULT_WORKFLOW = "arena2d-platform-matrix.yml";
const DEFAULT_DRAFT_TAG = "arena2d-visual-review-20261225";

const ALL_PLATFORMS = ["web", "ios", "macos", "android", "windows", "linux", "ohos"];
const SUPPORTED_WORKFLOWS = new Set(["auto", "arena2d-platform-matrix.yml"]);

const MAX_METRICS_BYTES = 4096;
const MAX_PNG_BYTES = 8 * 1024 * 1024;
const MAX_METRIC_VALUE = 1_000_000;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const ALLOWED_NUMERIC_KEYS = new Set([
  "fps",
  "frameMsP50",
  "frameMsP95",
  "firstFrameMs",
  "drawCalls",
  "triangles",
  "samples",
  "gpuFrameMs",
  "renderWidth",
  "renderHeight",
  "skinMs",
  "rasterMs",
  "uploadMs",
  "peakMemoryMb",
]);
const ALLOWED_STAGE_KEYS = new Set(["skinning", "raster", "upload"]);

const PLATFORM_SPECS = {
  web: {
    name: "Web",
    defaultStatusLabel: "待采集",
    defaultRenderer: "Spine 4.2 · WebGL2/Canvas",
    defaultGpuAccelerated: false,
    defaultEnvironment: "GitHub ubuntu-24.04 · Chromium SwiftShader",
    defaultHostDisplay: "Web · Chromium Spine2D (390×780)",
    allowedHosts: new Set([
      "web-chromium-spine2d",
      "web-chromium-swiftshader",
      "web-chromium-webgl2",
      "web-webgl2",
    ]),
  },
  ios: {
    name: "iOS",
    defaultStatusLabel: "待采集",
    defaultRenderer: "Pocket Flutter · Spine 4.2",
    defaultGpuAccelerated: true,
    defaultEnvironment: "GitHub macos-15 · iOS Simulator",
    defaultHostDisplay: "iOS Simulator · Spine2D",
    allowedHosts: new Set([
      "ios-simulator-spine2d",
      "ios-simulator-metal",
      "ios-simulator-threert",
    ]),
  },
  macos: {
    name: "macOS",
    defaultStatusLabel: "待采集",
    defaultRenderer: "Pocket Flutter · Spine 4.2",
    defaultGpuAccelerated: true,
    defaultEnvironment: "GitHub macos-15 · macOS Desktop",
    defaultHostDisplay: "macOS Desktop · Spine2D",
    allowedHosts: new Set(["macos-spine2d", "macos-metal", "macos-threert"]),
  },
  android: {
    name: "Android",
    defaultStatusLabel: "待采集",
    defaultRenderer: "Pocket Flutter · Spine 4.2",
    defaultGpuAccelerated: true,
    defaultEnvironment: "GitHub ubuntu-24.04 · Android Emulator (KVM)",
    defaultHostDisplay: "Android Emulator · Spine2D",
    allowedHosts: new Set([
      "android-emulator-spine2d",
      "android-emulator-vulkan",
      "android-emulator-gles",
      "android-emulator-opengl",
      "android-emulator-threert",
    ]),
  },
  windows: {
    name: "Windows",
    defaultStatusLabel: "待采集",
    defaultRenderer: "Pocket Flutter · Spine 4.2",
    defaultGpuAccelerated: true,
    defaultEnvironment: "GitHub windows-2022 · Windows Desktop",
    defaultHostDisplay: "Windows Desktop · Spine2D",
    allowedHosts: new Set([
      "windows-spine2d",
      "windows-dx12",
      "windows-d3d11",
      "windows-opengl",
      "windows-gl",
      "windows-threert",
    ]),
  },
  linux: {
    name: "Linux",
    defaultStatusLabel: "待采集",
    defaultRenderer: "Pocket Flutter · Spine 4.2",
    defaultGpuAccelerated: false,
    defaultEnvironment: "GitHub ubuntu-24.04 · Linux Desktop (Xvfb)",
    defaultHostDisplay: "Linux Desktop · Spine2D",
    allowedHosts: new Set([
      "linux-spine2d",
      "linux-vulkan",
      "linux-gl",
      "linux-egl",
      "linux-opengl",
      "linux-threert",
    ]),
  },
  ohos: {
    name: "OHOS",
    defaultStatusLabel: "待接入",
    defaultRenderer: "Pocket Flutter · Spine 4.2",
    defaultGpuAccelerated: true,
    defaultEnvironment: "HarmonyOS NEXT · 真机 / GPU",
    defaultHostDisplay: "HarmonyOS NEXT · Spine2D",
    allowedHosts: new Set(["ohos-spine2d", "ohos-gpu", "ohos-vulkan", "ohos-gles", "ohos-threert"]),
  },
};

const HOST_PROFILES = {
  "web-chromium-spine2d": {
    platform: "web",
    renderer: "Spine 4.2 · WebGL2/Canvas",
    gpuAccelerated: false,
    environment: "GitHub ubuntu-24.04 · Chromium SwiftShader",
    hostDisplay: "Web · Chromium Spine2D",
    labelPrefix: "Web Chromium Spine 4.2",
  },
  "web-chromium-swiftshader": {
    platform: "web",
    renderer: "WebGL2",
    gpuAccelerated: false,
    environment: "GitHub ubuntu-24.04 · Chromium SwiftShader",
    hostDisplay: "Web · Chromium SwiftShader",
    labelPrefix: "Web Chromium SwiftShader",
  },
  "web-chromium-webgl2": {
    platform: "web",
    renderer: "WebGL2",
    gpuAccelerated: true,
    environment: "Chromium WebGL2 · 硬件 GPU",
    hostDisplay: "Web · Chromium WebGL2 GPU",
    labelPrefix: "Web Chromium WebGL2 GPU",
  },
  "web-webgl2": {
    platform: "web",
    renderer: "WebGL2",
    gpuAccelerated: true,
    environment: "WebGL2 · 硬件 GPU",
    hostDisplay: "Web · WebGL2 GPU",
    labelPrefix: "Web WebGL2 GPU",
  },
  "ios-simulator-spine2d": {
    platform: "ios",
    renderer: "Pocket Flutter · Spine 4.2",
    gpuAccelerated: true,
    environment: "GitHub macos-15 · iOS Simulator",
    hostDisplay: "iOS Simulator · Spine2D",
    labelPrefix: "iOS 模拟器 Spine 4.2",
  },
  "ios-simulator-metal": {
    platform: "ios",
    renderer: "Metal GPU",
    gpuAccelerated: true,
    environment: "GitHub macos-15 · iOS Simulator (AppleParavirtGPU)",
    hostDisplay: "iOS Simulator · Metal GPU",
    labelPrefix: "iOS 模拟器 Metal GPU",
  },
  "macos-spine2d": {
    platform: "macos",
    renderer: "Pocket Flutter · Spine 4.2",
    gpuAccelerated: true,
    environment: "GitHub macos-15 · macOS Desktop",
    hostDisplay: "macOS Desktop · Spine2D",
    labelPrefix: "macOS 桌面端 Spine 4.2",
  },
  "macos-metal": {
    platform: "macos",
    renderer: "Metal GPU",
    gpuAccelerated: true,
    environment: "GitHub macos-15 · AppleParavirtGPU",
    hostDisplay: "macOS Desktop · Metal GPU",
    labelPrefix: "macOS 桌面端 Metal GPU",
  },
  "android-emulator-spine2d": {
    platform: "android",
    renderer: "Pocket Flutter · Spine 4.2",
    gpuAccelerated: true,
    environment: "GitHub Actions · Android Emulator",
    hostDisplay: "Android Emulator · Spine2D",
    labelPrefix: "Android 模拟器 Spine 4.2",
  },
  "windows-spine2d": {
    platform: "windows",
    renderer: "Pocket Flutter · Spine 4.2",
    gpuAccelerated: true,
    environment: "GitHub windows-2022 · Windows Desktop",
    hostDisplay: "Windows Desktop · Spine2D",
    labelPrefix: "Windows 桌面端 Spine 4.2",
  },
  "linux-spine2d": {
    platform: "linux",
    renderer: "Pocket Flutter · Spine 4.2",
    gpuAccelerated: false,
    environment: "GitHub ubuntu-24.04 · Linux Desktop (Xvfb)",
    hostDisplay: "Linux Desktop · Spine2D",
    labelPrefix: "Linux 桌面端 Spine 4.2",
  },
  "ohos-spine2d": {
    platform: "ohos",
    renderer: "Pocket Flutter · Spine 4.2",
    gpuAccelerated: true,
    environment: "HarmonyOS NEXT · 真机 / GPU",
    hostDisplay: "HarmonyOS NEXT · Spine2D",
    labelPrefix: "HarmonyOS NEXT Spine 4.2",
  },
};

function parsePlatformsArg(raw) {
  const text = String(raw ?? "all").trim().toLowerCase();
  if (!text || text === "all") return [...ALL_PLATFORMS];
  const list = text.split(",").map((s) => s.trim()).filter(Boolean);
  if (!list.length) {
    throw new Error("Expected at least one platform in --platform");
  }
  const seen = new Set();
  for (const p of list) {
    if (!PLATFORM_SPECS[p]) {
      throw new Error(`Unsupported platform "${p}". Expected all or subset of: ${ALL_PLATFORMS.join(",")}`);
    }
    seen.add(p);
  }
  return ALL_PLATFORMS.filter((p) => seen.has(p));
}

function parseArgs(argv) {
  const opts = {
    runId: null,
    commit: null,
    platforms: [...ALL_PLATFORMS],
    sourceRepo: DEFAULT_SOURCE_REPO,
    ciRepo: DEFAULT_CI_REPO,
    workflow: DEFAULT_WORKFLOW,
    draftTag: DEFAULT_DRAFT_TAG,
    draftId: null,
    targetRoot: DEFAULT_TARGET_ROOT,
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--run-id" && argv[i + 1]) opts.runId = argv[++i];
    else if (arg === "--commit" && argv[i + 1]) opts.commit = argv[++i].toLowerCase();
    else if ((arg === "--platform" || arg === "--platforms") && argv[i + 1]) {
      opts.platforms = parsePlatformsArg(argv[++i]);
    } else if (arg === "--workflow" && argv[i + 1]) {
      const wf = argv[++i];
      if (!SUPPORTED_WORKFLOWS.has(wf)) {
        throw new Error(`Unsupported --workflow "${wf}". Expected arena2d-platform-matrix.yml or auto.`);
      }
      opts.workflow = wf;
    } else if (arg === "--source-repo" && argv[i + 1]) opts.sourceRepo = argv[++i];
    else if (arg === "--ci-repo" && argv[i + 1]) opts.ciRepo = argv[++i];
    else if (arg === "--draft-tag" && argv[i + 1]) opts.draftTag = argv[++i];
    else if (arg === "--draft-id" && argv[i + 1]) opts.draftId = argv[++i];
    else if (arg === "--target" && argv[i + 1]) opts.targetRoot = resolve(argv[++i]);
    else if (arg === "--dry-run") opts.dryRun = true;
    else if (arg === "--help" || arg === "-h") {
      console.log(
        [
          "Usage: node scripts/sync-arena2d-compare.mjs [options]",
          "  --platform <all|web,ios,macos,android,windows,linux,ohos>",
          "  --workflow <arena2d-platform-matrix.yml|auto>",
          "  --run-id <runId>",
          "  --commit <sha8..40>",
          "  --source-repo <owner/repo>",
          "  --ci-repo <owner/repo>",
          "  --draft-tag <tagName>",
          "  --draft-id <releaseId>",
          "  --target <dir>",
          "  --dry-run",
        ].join("\n"),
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
  if (!env.SSL_CERT_FILE) {
    for (const cert of ["/opt/homebrew/etc/openssl@3/cert.pem", "/etc/ssl/cert.pem"]) {
      if (existsSync(cert)) {
        env.SSL_CERT_FILE = cert;
        break;
      }
    }
  }
  if (!env.GH_CONFIG_DIR) {
    const candidates = [
      join("/Users", userInfo().username, ".config", "gh"),
      join(homedir(), ".config", "gh"),
    ];
    const found = candidates.find((dir) => existsSync(join(dir, "hosts.yml")));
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

function validatePngBuffer(buf, label) {
  if (!Buffer.isBuffer(buf) || buf.byteLength < 64 || buf.byteLength >= MAX_PNG_BYTES) {
    throw new Error(`Invalid PNG byte length for ${label}`);
  }
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error(`Invalid PNG signature for ${label}`);
  }
  if (buf.toString("ascii", 12, 16) !== "IHDR") {
    throw new Error(`Missing PNG IHDR chunk for ${label}`);
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width < 1 || width > 8192 || height < 1 || height > 8192) {
    throw new Error(`Out-of-bounds PNG dimensions (${width}x${height}) for ${label}`);
  }
  return { width, height };
}

function validateNumericMetrics(rawBuffer, platform) {
  if (rawBuffer.byteLength > MAX_METRICS_BYTES) {
    throw new Error(`Metrics payload for ${platform} exceeds ${MAX_METRICS_BYTES} bytes`);
  }
  const spec = PLATFORM_SPECS[platform];
  if (!spec) {
    throw new Error(`Unknown platform "${platform}"`);
  }
  const parsed = JSON.parse(rawBuffer.toString("utf8"));
  if (!isPlainObject(parsed) || typeof parsed.host !== "string" || !spec.allowedHosts.has(parsed.host)) {
    throw new Error(
      `Metrics host mismatch for ${platform}: expected one of [${[...spec.allowedHosts].join(", ")}]`,
    );
  }
  const clean = { host: parsed.host };
  for (const key of Object.keys(parsed).sort()) {
    if (key === "host") continue;
    const value = parsed[key];
    if (!ALLOWED_NUMERIC_KEYS.has(key) && key !== "stageMs") {
      throw new Error(`Disallowed metric field "${key}" for ${parsed.host}`);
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
        stage[sk] = Object.is(sv, -0) ? 0 : sv;
      }
      clean.stageMs = stage;
      continue;
    }
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > MAX_METRIC_VALUE) {
      throw new Error(`Invalid metric "${key}" value for ${parsed.host}`);
    }
    clean[key] = Object.is(value, -0) ? 0 : value;
  }
  if (
    typeof clean.frameMsP50 === "number" &&
    typeof clean.frameMsP95 === "number" &&
    clean.frameMsP95 < clean.frameMsP50
  ) {
    throw new Error(`Inconsistent percentiles for ${parsed.host}: frameMsP95 < frameMsP50`);
  }
  return clean;
}

function findDraftRelease(sourceRepo, draftTag, draftId) {
  if (draftId) {
    const release = ghApiJson(`repos/${sourceRepo}/releases/${draftId}`);
    if (!release?.draft) {
      throw new Error(`Release ${draftId} in ${sourceRepo} is not a draft release`);
    }
    return release;
  }
  const releases = ghApiJson(`repos/${sourceRepo}/releases?per_page=30`);
  const exact = releases.find((r) => r.draft && r.tag_name === draftTag);
  const draft =
    exact ??
    releases.find((r) => r.draft && String(r.tag_name ?? "").includes("arena2d-visual-review"));
  if (!draft) {
    throw new Error(`No private draft release (${draftTag}) found in ${sourceRepo}`);
  }
  return draft;
}

function groupAssetsByRun(assets) {
  const groups = new Map();
  const pattern =
    /^([a-f0-9]{12})-(\d+)-(\d+)-(web|ios|macos|android|windows|linux|ohos)-(1\.png|2\.png|metrics\.json)$/;
  for (const asset of assets ?? []) {
    const match = pattern.exec(asset.name ?? "");
    if (!match) continue;
    const [, sha12, runId, attemptRaw, plat, suffix] = match;
    const attempt = Number(attemptRaw);
    const kind = `${plat}-${suffix}`;
    if (!groups.has(runId)) {
      groups.set(runId, {
        sha12,
        runId,
        maxAttempt: attempt,
        createdAt: asset.created_at ?? new Date().toISOString(),
        files: new Map(),
        attempts: new Map(),
      });
    }
    const group = groups.get(runId);
    if (attempt > group.maxAttempt) group.maxAttempt = attempt;
    const prevAttempt = group.attempts.get(kind) ?? -1;
    if (attempt >= prevAttempt) {
      group.files.set(kind, asset);
      group.attempts.set(kind, attempt);
    }
    if ((asset.created_at ?? "") > group.createdAt) {
      group.createdAt = asset.created_at;
    }
  }
  return groups;
}

function getCompletePlatformsInGroup(group, requestedPlatforms) {
  return requestedPlatforms.filter(
    (p) => group.files.has(`${p}-1.png`) && group.files.has(`${p}-2.png`),
  );
}

function listCandidateGreenRuns(ciRepo, workflowOpt) {
  const workflows =
    workflowOpt === "auto"
      ? ["arena2d-platform-matrix.yml"]
      : [workflowOpt];
  const runs = [];
  for (const wf of workflows) {
    const payload = ghApiJson(
      `repos/${ciRepo}/actions/workflows/${wf}/runs?status=completed&per_page=30`,
    );
    for (const r of payload.workflow_runs ?? []) {
      if (r.conclusion === "success") {
        runs.push({
          id: String(r.id),
          workflow: wf,
          updatedAt: r.updated_at ?? r.created_at ?? "",
        });
      }
    }
  }
  runs.sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || "") || Number(b.id) - Number(a.id));
  return runs;
}

function findTargetGroup(groups, opts) {
  if (opts.runId) {
    const group = groups.get(String(opts.runId));
    if (!group) {
      throw new Error(`No draft release assets found for run ID ${opts.runId}`);
    }
    return { group, workflow: opts.workflow };
  }

  if (opts.commit) {
    const matches = [...groups.values()]
      .filter((g) => g.sha12.startsWith(opts.commit))
      .filter((g) => getCompletePlatformsInGroup(g, opts.platforms).length > 0)
      .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
    if (!matches.length) {
      throw new Error(`No draft release assets found matching commit ${opts.commit}`);
    }
    return { group: matches[0], workflow: opts.workflow };
  }

  const greenRuns = listCandidateGreenRuns(opts.ciRepo, opts.workflow);
  for (const run of greenRuns) {
    const group = groups.get(run.id);
    if (!group) continue;
    const ready = getCompletePlatformsInGroup(group, opts.platforms);
    if (ready.length > 0) {
      return { group, workflow: run.workflow };
    }
  }

  throw new Error(
    `No completed green workflow run in ${opts.ciRepo} (${opts.workflow}) has dual-frame PNG assets for [${opts.platforms.join(", ")}]`,
  );
}

function inferSnapshotPlatform(snap) {
  if (snap.platform && PLATFORM_SPECS[snap.platform]) return snap.platform;
  const hostId = snap.metrics?.host;
  if (hostId && HOST_PROFILES[hostId]) return HOST_PROFILES[hostId].platform;
  const id = String(snap.id ?? "").toLowerCase();
  for (const p of ALL_PLATFORMS) {
    if (id.startsWith(`${p}-`)) return p;
  }
  return "web";
}

function inferStructuredFields(snap) {
  const platform = inferSnapshotPlatform(snap);
  const spec = PLATFORM_SPECS[platform];
  const hostId = snap.metrics?.host;
  const profile = hostId ? HOST_PROFILES[hostId] : null;
  if (profile) {
    return {
      platform,
      renderer: snap.renderer ?? profile.renderer,
      gpuAccelerated: typeof snap.gpuAccelerated === "boolean" ? snap.gpuAccelerated : profile.gpuAccelerated,
      environment: snap.environment ?? profile.environment,
    };
  }
  return {
    platform,
    renderer: snap.renderer ?? spec.defaultRenderer,
    gpuAccelerated:
      typeof snap.gpuAccelerated === "boolean" ? snap.gpuAccelerated : spec.defaultGpuAccelerated,
    environment: snap.environment ?? spec.defaultEnvironment,
  };
}

function buildSnapshotForPlatform({ platform, target, metrics, dims, png1Asset, png2Asset }) {
  const sha8 = target.sha12.slice(0, 8);
  const spec = PLATFORM_SPECS[platform];
  const profile = (metrics?.host && HOST_PROFILES[metrics.host]) || {
    platform,
    renderer: spec.defaultRenderer,
    gpuAccelerated: spec.defaultGpuAccelerated,
    environment: spec.defaultEnvironment,
    hostDisplay: spec.defaultHostDisplay,
    labelPrefix: `${spec.name} Spine 4.2`,
  };

  const resWidth = metrics?.renderWidth ?? dims?.width;
  const resHeight = metrics?.renderHeight ?? dims?.height;
  const resSuffix = resWidth && resHeight ? ` (${Math.round(resWidth)}×${Math.round(resHeight)})` : "";
  const id = `${platform}-${sha8}`;

  return {
    id,
    platform,
    renderer: profile.renderer,
    gpuAccelerated: profile.gpuAccelerated,
    environment: profile.environment,
    label: `${profile.labelPrefix}（${sha8} · Run ${target.runId}）`,
    commit: target.sha12,
    runId: target.runId,
    host: `${profile.hostDisplay}${resSuffix}`,
    capturedAt: target.createdAt,
    summary: `同提交（${sha8}）${spec.name} 端（${profile.renderer}）2D 互动场双帧实图${metrics ? "与白名单性能指标" : ""}。`,
    ...(metrics ? { metrics } : {}),
    frames: {
      scene1: `media/arena-2d/${png1Asset.name}`,
      scene2: `media/arena-2d/${png2Asset.name}`,
    },
  };
}

function buildPlatformsCatalog(snapshots) {
  return ALL_PLATFORMS.map((platform) => {
    const spec = PLATFORM_SPECS[platform];
    const latest = snapshots.find((s) => inferSnapshotPlatform(s) === platform) ?? null;
    if (latest) {
      const meta = inferStructuredFields(latest);
      return {
        platform,
        name: spec.name,
        status: "ready",
        statusLabel: "已采集",
        latestSnapshotId: latest.id,
        commit: latest.commit,
        runId: latest.runId,
        renderer: meta.renderer,
        gpuAccelerated: meta.gpuAccelerated,
        environment: meta.environment,
      };
    }
    return {
      platform,
      name: spec.name,
      status: "pending",
      statusLabel: spec.defaultStatusLabel,
      latestSnapshotId: null,
      commit: null,
      runId: null,
      renderer: spec.defaultRenderer,
      gpuAccelerated: spec.defaultGpuAccelerated,
      environment: spec.defaultEnvironment,
    };
  });
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const release = findDraftRelease(opts.sourceRepo, opts.draftTag, opts.draftId);
  const groups = groupAssetsByRun(release.assets);
  const { group: target, workflow: resolvedWorkflow } = findTargetGroup(groups, opts);

  const readyPlatforms = getCompletePlatformsInGroup(target, opts.platforms);
  const pendingPlatforms = ALL_PLATFORMS.filter((p) => !readyPlatforms.includes(p));
  if (readyPlatforms.length === 0) {
    throw new Error(
      `Run ${target.runId} has no complete <platform>-{1,2}.png pairs for [${opts.platforms.join(", ")}]`,
    );
  }

  const manifestPath = join(opts.targetRoot, "data", "modules", "arena-2d.json");
  const imagesDir = join(opts.targetRoot, "arena2d-compare", "images");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));

  const stagedDownloads = [];
  const newSnapshots = [];

  for (const platform of readyPlatforms) {
    const png1Asset = target.files.get(`${platform}-1.png`);
    const png2Asset = target.files.get(`${platform}-2.png`);
    const png1Buf = ghDownloadAsset(opts.sourceRepo, png1Asset.id);
    const png2Buf = ghDownloadAsset(opts.sourceRepo, png2Asset.id);
    const dims = validatePngBuffer(png1Buf, png1Asset.name);
    validatePngBuffer(png2Buf, png2Asset.name);

    let metrics = null;
    const metricsAsset = target.files.get(`${platform}-metrics.json`);
    if (metricsAsset) {
      const mBuf = ghDownloadAsset(opts.sourceRepo, metricsAsset.id);
      metrics = validateNumericMetrics(mBuf, platform);
    }

    const snapshot = buildSnapshotForPlatform({
      platform,
      target,
      metrics,
      dims,
      png1Asset,
      png2Asset,
    });
    newSnapshots.push(snapshot);
    stagedDownloads.push(
      { name: png1Asset.name, data: png1Buf },
      { name: png2Asset.name, data: png2Buf },
    );
  }

  if (opts.dryRun) {
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          workflow: resolvedWorkflow,
          runId: target.runId,
          commit: target.sha12,
          syncedPlatforms: newSnapshots.map((s) => ({
            platform: s.platform,
            id: s.id,
            renderer: s.renderer,
            gpuAccelerated: s.gpuAccelerated,
            hasMetrics: Boolean(s.metrics),
          })),
          pendingPlatforms: pendingPlatforms.map((p) => ({
            platform: p,
            status: PLATFORM_SPECS[p].defaultStatusLabel,
          })),
        },
        null,
        2,
      ),
    );
    return;
  }

  mkdirSync(imagesDir, { recursive: true });
  for (const item of stagedDownloads) {
    const dest = join(imagesDir, item.name);
    if (!existsSync(dest)) {
      writeFileSync(dest, item.data);
    }
  }

  const replacedKeys = new Set(newSnapshots.map((s) => `${s.platform}:${s.commit}`));
  const replacedIds = new Set(newSnapshots.map((s) => s.id));
  const remaining = (manifest.snapshots ?? [])
    .filter((s) => !replacedIds.has(s.id) && !replacedKeys.has(`${inferSnapshotPlatform(s)}:${s.commit}`))
    .map((s) => ({ ...inferStructuredFields(s), ...s }));

  const mergedSnapshots = [...newSnapshots, ...remaining];
  const platformsCatalog = buildPlatformsCatalog(mergedSnapshots);
  const sha8 = target.sha12.slice(0, 8);
  const allReadyPlatforms = platformsCatalog.filter((p) => p.status === "ready");
  const allPendingPlatforms = platformsCatalog.filter((p) => p.status !== "ready");
  const readyNames = allReadyPlatforms.map((p) => p.name).join(" / ");
  const pendingSummary = allPendingPlatforms.length
    ? `；待接入/待采集平台（${allPendingPlatforms.map((p) => `${p.name}：${p.statusLabel}`).join("、")}）已标记占位`
    : "";

  const leftCandidate =
    mergedSnapshots.find((s) => inferSnapshotPlatform(s) === "web") ??
    newSnapshots[0] ??
    mergedSnapshots[0];
  const rightCandidate =
    mergedSnapshots.find((s) => s.id !== leftCandidate?.id && inferSnapshotPlatform(s) === "ios") ??
    mergedSnapshots.find((s) => s.id !== leftCandidate?.id && inferSnapshotPlatform(s) === "macos") ??
    newSnapshots.find((s) => s.id !== leftCandidate?.id) ??
    mergedSnapshots.find((s) => s.id !== leftCandidate?.id) ??
    leftCandidate;

  manifest.updatedAt = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  manifest.latestCommit = target.sha12;
  manifest.latestRunId = target.runId;
  manifest.banner = `已同步 ${readyNames} 实图与白名单指标（最新提交 ${sha8} · Run ${target.runId}）${pendingSummary}。`;
  manifest.notes =
    manifest.notes ||
    "所有截图均来自合成测试骨骼/角色在 GitHub-hosted Actions 隔离环境中的自动化回放，仅托管脱敏渲染画面与白名单纯数值指标，用于校验 2D 互动场 Spine 4.2 视口裁剪、HUD 避让与交互反馈表现。";
  manifest.sceneLabels = manifest.sceneLabels || {
    scene1: "初始画面 Scene 1",
    scene2: "交互后画面 Scene 2",
  };
  if (leftCandidate) manifest.defaultLeft = leftCandidate.id;
  if (rightCandidate) manifest.defaultRight = rightCandidate.id;
  manifest.platforms = platformsCatalog;
  manifest.snapshots = mergedSnapshots;

  if (typeof manifest.progress !== "number" || manifest.progress < 60) {
    manifest.progress = Math.min(90, 50 + allReadyPlatforms.length * 10);
  }
  if (Array.isArray(manifest.checklist)) {
    const visualItem = manifest.checklist.find((c) => /截屏|对比验收/.test(c.title || ""));
    if (visualItem) {
      const hasWeb = allReadyPlatforms.some((p) => p.platform === "web");
      const hasNative = allReadyPlatforms.some((p) => p.platform !== "web");
      visualItem.status = hasWeb && hasNative ? "passed" : "in_progress";
      visualItem.evidence = `已通过 arena2d-platform-matrix.yml 同步 ${readyNames} 实图与白名单指标（${sha8} · Run ${target.runId}）。`;
    }
  }
  if (Array.isArray(manifest.blockers)) {
    manifest.blockers = manifest.blockers.filter((b) => !/首轮自动化 UI 截图待采集/.test(b));
    if (allPendingPlatforms.some((p) => p.platform !== "ohos")) {
      const pendingNonOhos = allPendingPlatforms
        .filter((p) => p.platform !== "ohos")
        .map((p) => p.name)
        .join(" / ");
      const note = `非 Web 原生宿主（${pendingNonOhos}）待补齐 scripts/ci-arena2d-<platform>.sh 采集脚本并合入主线`;
      if (!manifest.blockers.includes(note)) manifest.blockers.push(note);
    }
  }

  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
  console.log(
    `Synced arena-2d run ${target.runId} (${sha8}) [${resolvedWorkflow}]: ready=[${readyPlatforms.join(",")}] pending=[${pendingPlatforms.join(",")}]`,
  );
}

main();
