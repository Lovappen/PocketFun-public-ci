#!/usr/bin/env node
/**
 * Sync full-platform 3D arena screenshots and whitelisted performance metrics
 * from the private PocketFun draft Release (`arena-visual-review-20261223`)
 * into `arena-compare/images/` and `arena-compare/manifest.json`.
 *
 * Usage:
 *   node scripts/sync-arena-compare.mjs
 *   node scripts/sync-arena-compare.mjs --platform all --workflow arena-platform-matrix.yml
 *   node scripts/sync-arena-compare.mjs --platform web,ios,macos --workflow guest-checks.yml --run-id <runId>
 *   node scripts/sync-arena-compare.mjs --run-id <runId> --dry-run
 *
 * Missing or uncollected platforms are gracefully marked as "待采集" / "待接入"
 * in `manifest.platforms` without throwing or aborting.
 * Pure Node.js ESM (zero external dependencies). Never logs tokens or secrets.
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assertPngStageNotBlank } from "./png-stage-check.mjs";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_TARGET_ROOT = resolve(SCRIPT_DIR, "..");
const DEFAULT_SOURCE_REPO = "Lovappen/PocketFun";
const DEFAULT_CI_REPO = "Lovappen/tryjoy-public-ci";
const DEFAULT_WORKFLOW = "auto";

const ALL_PLATFORMS = ["web", "ios", "macos", "android", "windows", "linux", "ohos"];
const SUPPORTED_WORKFLOWS = new Set(["auto", "guest-checks.yml", "arena-platform-matrix.yml"]);
export const WEB_OVERLAY_STATE_KEYS = [
  "arena3d_wave_panel",
  "arena3d_action_selector",
  "arena3d_settings_overlay",
  "arena3d_exit_confirm",
];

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
    defaultRenderer: "WebGL2",
    defaultGpuAccelerated: false,
    defaultEnvironment: "GitHub ubuntu-24.04 · Chromium SwiftShader",
    defaultHostDisplay: "Web · Chromium SwiftShader (390×780)",
    allowedHosts: new Set(["web-chromium-swiftshader", "web-chromium-webgl2", "web-webgl2"]),
  },
  ios: {
    name: "iOS",
    defaultStatusLabel: "待采集",
    defaultRenderer: "Metal GPU",
    defaultGpuAccelerated: true,
    defaultEnvironment: "GitHub macos-15 · iOS Simulator (AppleParavirtGPU)",
    defaultHostDisplay: "iOS Simulator · Metal GPU",
    allowedHosts: new Set(["ios-simulator-metal", "ios-simulator-threert"]),
  },
  macos: {
    name: "macOS",
    defaultStatusLabel: "待采集",
    defaultRenderer: "Metal GPU",
    defaultGpuAccelerated: true,
    defaultEnvironment: "GitHub macos-15 · AppleParavirtGPU",
    defaultHostDisplay: "macOS Desktop · Metal GPU",
    allowedHosts: new Set(["macos-metal", "macos-threert"]),
  },
  android: {
    name: "Android",
    defaultStatusLabel: "待采集",
    defaultRenderer: "Vulkan GPU",
    defaultGpuAccelerated: true,
    defaultEnvironment: "GitHub ubuntu-24.04 · Android Emulator (KVM)",
    defaultHostDisplay: "Android Emulator · Vulkan GPU",
    allowedHosts: new Set([
      "android-emulator-vulkan",
      "android-emulator-gles",
      "android-emulator-opengl",
      "android-emulator-threert",
    ]),
  },
  windows: {
    name: "Windows",
    defaultStatusLabel: "待采集",
    defaultRenderer: "DX12 GPU",
    defaultGpuAccelerated: true,
    defaultEnvironment: "GitHub windows-2022 · Windows Desktop",
    defaultHostDisplay: "Windows Desktop · DX12 GPU",
    allowedHosts: new Set([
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
    defaultRenderer: "OpenGL GPU",
    defaultGpuAccelerated: true,
    defaultEnvironment: "GitHub ubuntu-24.04 · Linux Desktop (EGL/Xvfb)",
    defaultHostDisplay: "Linux Desktop · OpenGL GPU",
    allowedHosts: new Set([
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
    defaultRenderer: "Vulkan GPU",
    defaultGpuAccelerated: true,
    defaultEnvironment: "HarmonyOS NEXT · 真机 / GPU",
    defaultHostDisplay: "HarmonyOS NEXT · GPU",
    allowedHosts: new Set(["ohos-gpu", "ohos-vulkan", "ohos-gles", "ohos-threert"]),
  },
};

const HOST_PROFILES = {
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
  "ios-simulator-metal": {
    platform: "ios",
    renderer: "Metal GPU",
    gpuAccelerated: true,
    environment: "GitHub macos-15 · iOS Simulator (AppleParavirtGPU)",
    hostDisplay: "iOS Simulator · Metal GPU",
    labelPrefix: "iOS 模拟器 Metal GPU",
  },
  "ios-simulator-threert": {
    platform: "ios",
    renderer: "ThreeRT 软光栅",
    gpuAccelerated: false,
    environment: "GitHub macos-15 · iOS Simulator",
    hostDisplay: "iOS Simulator · Native ThreeRT",
    labelPrefix: "iOS 模拟器原生 ThreeRT",
  },
  "macos-metal": {
    platform: "macos",
    renderer: "Metal GPU",
    gpuAccelerated: true,
    environment: "GitHub macos-15 · AppleParavirtGPU",
    hostDisplay: "macOS Desktop · Metal GPU",
    labelPrefix: "macOS 桌面端 Metal GPU",
  },
  "macos-threert": {
    platform: "macos",
    renderer: "ThreeRT 软光栅",
    gpuAccelerated: false,
    environment: "GitHub macos-15 · macOS Desktop",
    hostDisplay: "macOS Desktop · ThreeRT",
    labelPrefix: "macOS 桌面端 ThreeRT",
  },
  "android-emulator-vulkan": {
    platform: "android",
    renderer: "Vulkan GPU",
    gpuAccelerated: true,
    environment: "GitHub Actions · Android Emulator (Vulkan)",
    hostDisplay: "Android Emulator · Vulkan GPU",
    labelPrefix: "Android 模拟器 Vulkan GPU",
  },
  "android-emulator-gles": {
    platform: "android",
    renderer: "OpenGL GPU",
    gpuAccelerated: true,
    environment: "GitHub Actions · Android Emulator (GLES)",
    hostDisplay: "Android Emulator · OpenGL ES GPU",
    labelPrefix: "Android 模拟器 OpenGL GPU",
  },
  "android-emulator-opengl": {
    platform: "android",
    renderer: "OpenGL GPU",
    gpuAccelerated: true,
    environment: "GitHub Actions · Android Emulator (OpenGL)",
    hostDisplay: "Android Emulator · OpenGL GPU",
    labelPrefix: "Android 模拟器 OpenGL GPU",
  },
  "android-emulator-threert": {
    platform: "android",
    renderer: "ThreeRT 软光栅",
    gpuAccelerated: false,
    environment: "GitHub Actions · Android Emulator",
    hostDisplay: "Android Emulator · ThreeRT",
    labelPrefix: "Android 模拟器 ThreeRT",
  },
  "windows-dx12": {
    platform: "windows",
    renderer: "DX12 GPU",
    gpuAccelerated: true,
    environment: "GitHub windows-2022 · Windows Desktop (DX12)",
    hostDisplay: "Windows Desktop · DX12 GPU",
    labelPrefix: "Windows 桌面端 DX12 GPU",
  },
  "windows-d3d11": {
    platform: "windows",
    renderer: "D3D11 GPU",
    gpuAccelerated: true,
    environment: "GitHub windows-2022 · Windows Desktop (D3D11)",
    hostDisplay: "Windows Desktop · D3D11 GPU",
    labelPrefix: "Windows 桌面端 D3D11 GPU",
  },
  "windows-opengl": {
    platform: "windows",
    renderer: "OpenGL GPU",
    gpuAccelerated: true,
    environment: "GitHub windows-2022 · Windows Desktop (OpenGL)",
    hostDisplay: "Windows Desktop · OpenGL GPU",
    labelPrefix: "Windows 桌面端 OpenGL GPU",
  },
  "windows-gl": {
    platform: "windows",
    renderer: "OpenGL GPU",
    gpuAccelerated: true,
    environment: "GitHub windows-2022 · Windows Desktop (OpenGL)",
    hostDisplay: "Windows Desktop · OpenGL GPU",
    labelPrefix: "Windows 桌面端 OpenGL GPU",
  },
  "windows-threert": {
    platform: "windows",
    renderer: "ThreeRT 软光栅",
    gpuAccelerated: false,
    environment: "GitHub windows-2022 · Windows Desktop",
    hostDisplay: "Windows Desktop · ThreeRT",
    labelPrefix: "Windows 桌面端 ThreeRT",
  },
  "linux-vulkan": {
    platform: "linux",
    renderer: "Vulkan GPU",
    gpuAccelerated: true,
    environment: "GitHub ubuntu-24.04 · Linux Desktop (Vulkan)",
    hostDisplay: "Linux Desktop · Vulkan GPU",
    labelPrefix: "Linux 桌面端 Vulkan GPU",
  },
  "linux-gl": {
    platform: "linux",
    renderer: "OpenGL GPU",
    gpuAccelerated: true,
    environment: "GitHub ubuntu-24.04 · Linux Desktop (EGL/GL)",
    hostDisplay: "Linux Desktop · OpenGL GPU",
    labelPrefix: "Linux 桌面端 OpenGL GPU",
  },
  "linux-egl": {
    platform: "linux",
    renderer: "OpenGL GPU",
    gpuAccelerated: true,
    environment: "GitHub ubuntu-24.04 · Linux Desktop (EGL)",
    hostDisplay: "Linux Desktop · OpenGL/EGL GPU",
    labelPrefix: "Linux 桌面端 OpenGL GPU",
  },
  "linux-opengl": {
    platform: "linux",
    renderer: "OpenGL GPU",
    gpuAccelerated: true,
    environment: "GitHub ubuntu-24.04 · Linux Desktop (OpenGL)",
    hostDisplay: "Linux Desktop · OpenGL GPU",
    labelPrefix: "Linux 桌面端 OpenGL GPU",
  },
  "linux-threert": {
    platform: "linux",
    renderer: "ThreeRT 软光栅",
    gpuAccelerated: false,
    environment: "GitHub ubuntu-24.04 · Linux Desktop (Xvfb)",
    hostDisplay: "Linux Desktop · ThreeRT",
    labelPrefix: "Linux 桌面端 ThreeRT",
  },
  "ohos-gpu": {
    platform: "ohos",
    renderer: "Vulkan GPU",
    gpuAccelerated: true,
    environment: "HarmonyOS NEXT · 真机 / GPU",
    hostDisplay: "HarmonyOS NEXT · GPU",
    labelPrefix: "HarmonyOS NEXT GPU",
  },
  "ohos-vulkan": {
    platform: "ohos",
    renderer: "Vulkan GPU",
    gpuAccelerated: true,
    environment: "HarmonyOS NEXT · Vulkan GPU",
    hostDisplay: "HarmonyOS NEXT · Vulkan GPU",
    labelPrefix: "HarmonyOS NEXT Vulkan GPU",
  },
  "ohos-gles": {
    platform: "ohos",
    renderer: "OpenGL GPU",
    gpuAccelerated: true,
    environment: "HarmonyOS NEXT · OpenGL ES GPU",
    hostDisplay: "HarmonyOS NEXT · OpenGL ES GPU",
    labelPrefix: "HarmonyOS NEXT OpenGL GPU",
  },
  "ohos-threert": {
    platform: "ohos",
    renderer: "ThreeRT 软光栅",
    gpuAccelerated: false,
    environment: "HarmonyOS NEXT · ThreeRT",
    hostDisplay: "HarmonyOS NEXT · ThreeRT",
    labelPrefix: "HarmonyOS NEXT ThreeRT",
  },
};

function parsePlatformsArg(raw) {
  const text = String(raw ?? "all").trim().toLowerCase();
  if (!text || text === "all") return [...ALL_PLATFORMS];
  const list = text.split(",").map(s => s.trim()).filter(Boolean);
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
  return ALL_PLATFORMS.filter(p => seen.has(p));
}

function parseArgs(argv) {
  const opts = {
    runId: null,
    commit: null,
    platforms: [...ALL_PLATFORMS],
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
    else if (arg === "--commit" && argv[i + 1]) opts.commit = argv[++i].toLowerCase();
    else if ((arg === "--platform" || arg === "--platforms") && argv[i + 1]) {
      opts.platforms = parsePlatformsArg(argv[++i]);
    } else if (arg === "--workflow" && argv[i + 1]) {
      const wf = argv[++i];
      if (!SUPPORTED_WORKFLOWS.has(wf)) {
        throw new Error(`Unsupported --workflow "${wf}". Expected guest-checks.yml, arena-platform-matrix.yml, or auto.`);
      }
      opts.workflow = wf;
    } else if (arg === "--source-repo" && argv[i + 1]) opts.sourceRepo = argv[++i];
    else if (arg === "--ci-repo" && argv[i + 1]) opts.ciRepo = argv[++i];
    else if (arg === "--draft-id" && argv[i + 1]) opts.draftId = argv[++i];
    else if (arg === "--target" && argv[i + 1]) opts.targetRoot = resolve(argv[++i]);
    else if (arg === "--dry-run") opts.dryRun = true;
    else if (arg === "--help" || arg === "-h") {
      console.log(
        [
          "Usage: node scripts/sync-arena-compare.mjs [options]",
          "  --platform <all|web,ios,macos,android,windows,linux,ohos>",
          "  --workflow <arena-platform-matrix.yml|guest-checks.yml|auto>",
          "  --run-id <runId>",
          "  --commit <sha8..40>",
          "  --source-repo <owner/repo>",
          "  --ci-repo <owner/repo>",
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

function ghApiPaginatedArray(endpoint) {
  const out = execFileSync(resolveGhBin(), ["api", "--paginate", "--slurp", endpoint], {
    env: ghEnv(),
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
  const pages = JSON.parse(out);
  return Array.isArray(pages) ? pages.flat() : [];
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

export function validatePngBuffer(buf, label) {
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
  assertPngStageNotBlank(buf, label);
  return { width, height };
}

export function assertWorkflowRunSuccess(runInfo, runId) {
  if (!runInfo || typeof runInfo !== "object") {
    throw new Error(`Unable to inspect workflow run ${runId}`);
  }
  if (runInfo.status !== "completed" || runInfo.conclusion !== "success") {
    throw new Error(
      `Refusing to sync workflow run ${runId}: status=${runInfo.status ?? "unknown"}, conclusion=${runInfo.conclusion ?? "unknown"} (expected completed/success)`,
    );
  }
  return runInfo;
}

export function assertPlatformMetricsPresent(metricsAsset, platform, runId) {
  if (!metricsAsset) {
    throw new Error(
      `Missing whitelisted metrics JSON (${platform}-metrics.json) for platform "${platform}" in run ${runId}; refusing incomplete arena-3d artifact`,
    );
  }
  return metricsAsset;
}

export function resolveRunnerLabelFromJobs(jobs, platform) {
  if (!Array.isArray(jobs) || !platform) return null;
  const targetPlat = String(platform).toLowerCase();
  const matrixRe = /^arena\s*\(\s*([a-z0-9-]+)\s*,\s*([^)]+?)\s*\)$/i;
  for (const job of jobs) {
    const name = String(job?.name ?? "");
    const m = matrixRe.exec(name);
    if (m && m[1].toLowerCase() === targetPlat) {
      return m[2].trim();
    }
  }
  const runnerLabelRe = /^(macos|ubuntu|windows)-[a-z0-9._-]+$/i;
  for (const job of jobs) {
    const name = String(job?.name ?? "").toLowerCase();
    const labels = Array.isArray(job?.labels) ? job.labels : [];
    const matchesPlatform = name.includes(targetPlat) || (targetPlat === "web" && name === "check");
    if (!matchesPlatform) continue;
    const found = labels.find(l => runnerLabelRe.test(String(l)));
    if (found) return String(found);
  }
  return null;
}

export function resolveEnvironmentForPlatform(platform, baseEnvironment, runnerLabel) {
  const base = String(baseEnvironment ?? PLATFORM_SPECS[platform]?.defaultEnvironment ?? "");
  if (!runnerLabel || typeof runnerLabel !== "string" || !runnerLabel.trim()) {
    return base;
  }
  const cleanRunner = runnerLabel.trim();
  if (/^GitHub\s+(?:Actions|(?:ubuntu|macos|windows)-[a-z0-9._-]+)/i.test(base)) {
    return base.replace(
      /^GitHub\s+(?:Actions|(?:ubuntu|macos|windows)-[a-z0-9._-]+)/i,
      `GitHub ${cleanRunner}`,
    );
  }
  return base;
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

function findDraftRelease(sourceRepo, draftId) {
  let draft = null;
  if (draftId) {
    const release = ghApiJson(`repos/${sourceRepo}/releases/${draftId}`);
    if (!release?.draft) {
      throw new Error(`Release ${draftId} in ${sourceRepo} is not a draft release`);
    }
    draft = release;
  } else {
    const releases = ghApiJson(`repos/${sourceRepo}/releases?per_page=30`);
    const exact = releases.find(r => r.draft && r.tag_name === "arena-visual-review-20261223");
    draft =
      exact ??
      releases.find(r => r.draft && String(r.tag_name ?? "").includes("arena-visual-review")) ??
      releases.find(r => r.draft);
    if (!draft) {
      throw new Error(`No private draft release found in ${sourceRepo}`);
    }
  }
  draft.assets = ghApiPaginatedArray(`repos/${sourceRepo}/releases/${draft.id}/assets?per_page=100`);
  return draft;
}

/**
 * Group release assets by runId, taking the highest attempt per asset kind so
 * "Re-run failed jobs" in a multi-platform matrix preserves earlier green legs.
 */
export function groupAssetsByRun(assets) {
  const groups = new Map();
  const overlaySuffixGroup = WEB_OVERLAY_STATE_KEYS.map(k => `${k}\\.png`).join("|");
  const pattern = new RegExp(
    `^([a-f0-9]{12})-(\\d+)-(\\d+)-(?:(web|ios|macos|android|windows|linux|ohos)-(1\\.png|2\\.png|metrics\\.json|${overlaySuffixGroup})|(native-metrics\\.json))$`,
  );
  for (const asset of assets ?? []) {
    const match = pattern.exec(asset.name ?? "");
    if (!match) continue;
    const [, sha12, runId, attemptRaw, plat, suffix, legacyNative] = match;
    const attempt = Number(attemptRaw);
    const kind = legacyNative ? "native-metrics.json" : `${plat}-${suffix}`;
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
    p => group.files.has(`${p}-1.png`) && group.files.has(`${p}-2.png`),
  );
}

function listCandidateGreenRuns(ciRepo, workflowOpt) {
  const workflows =
    workflowOpt === "auto"
      ? ["arena-platform-matrix.yml", "guest-checks.yml"]
      : [workflowOpt];
  const runs = [];
  for (const wf of workflows) {
    try {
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
    } catch (err) {
      if (workflowOpt !== "auto") throw err;
    }
  }
  runs.sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || "") || Number(b.id) - Number(a.id));
  return runs;
}

function fetchWorkflowRunJobs(ciRepo, runId) {
  try {
    const payload = ghApiJson(`repos/${ciRepo}/actions/runs/${runId}/jobs?per_page=100`);
    return Array.isArray(payload?.jobs) ? payload.jobs : [];
  } catch {
    return [];
  }
}

function findTargetGroup(groups, opts) {
  if (opts.runId) {
    const runInfo = ghApiJson(`repos/${opts.ciRepo}/actions/runs/${opts.runId}`);
    assertWorkflowRunSuccess(runInfo, opts.runId);
    const group = groups.get(String(opts.runId));
    if (!group) {
      throw new Error(`No draft release assets found for run ID ${opts.runId}`);
    }
    return { group, workflow: runInfo.path?.split("/").pop() || opts.workflow };
  }

  if (opts.commit) {
    const matches = [...groups.values()]
      .filter(g => g.sha12.startsWith(opts.commit))
      .filter(g => getCompletePlatformsInGroup(g, opts.platforms).length > 0)
      .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
    if (!matches.length) {
      throw new Error(`No draft release assets found matching commit ${opts.commit}`);
    }
    const runInfo = ghApiJson(`repos/${opts.ciRepo}/actions/runs/${matches[0].runId}`);
    assertWorkflowRunSuccess(runInfo, matches[0].runId);
    return { group: matches[0], workflow: runInfo.path?.split("/").pop() || opts.workflow };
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
  const hostText = String(snap.host ?? "").toLowerCase();
  if (hostText.includes("ios")) return "ios";
  if (hostText.includes("macos")) return "macos";
  if (hostText.includes("android")) return "android";
  if (hostText.includes("windows")) return "windows";
  if (hostText.includes("linux")) return "linux";
  if (hostText.includes("ohos") || hostText.includes("harmony")) return "ohos";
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
  const hostText = String(snap.host ?? "");
  if (/ThreeRT/i.test(hostText)) {
    return {
      platform,
      renderer: snap.renderer ?? "ThreeRT 软光栅",
      gpuAccelerated: typeof snap.gpuAccelerated === "boolean" ? snap.gpuAccelerated : false,
      environment:
        snap.environment ??
        (platform === "ios" ? "GitHub macos-15 · iOS Simulator" : spec.defaultEnvironment),
    };
  }
  if (/SwiftShader/i.test(hostText) || platform === "web") {
    return {
      platform,
      renderer: snap.renderer ?? "WebGL2",
      gpuAccelerated: typeof snap.gpuAccelerated === "boolean" ? snap.gpuAccelerated : false,
      environment: snap.environment ?? "GitHub ubuntu-24.04 · Chromium SwiftShader",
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

export function buildSnapshotForPlatform({
  platform,
  target,
  metrics,
  dims,
  png1Asset,
  png2Asset,
  overlayAssets = {},
  runnerLabel = null,
}) {
  const sha8 = target.sha12.slice(0, 8);
  const spec = PLATFORM_SPECS[platform];
  const profile = (metrics?.host && HOST_PROFILES[metrics.host]) || {
    platform,
    renderer: platform === "ios" ? "ThreeRT 软光栅" : spec.defaultRenderer,
    gpuAccelerated: platform === "ios" ? false : spec.defaultGpuAccelerated,
    environment: platform === "ios" ? "GitHub macos-15 · iOS Simulator" : spec.defaultEnvironment,
    hostDisplay: platform === "ios" ? "iOS Simulator · Native ThreeRT" : spec.defaultHostDisplay,
    labelPrefix: platform === "ios" ? "iOS 模拟器" : `${spec.name}`,
  };
  const environment = resolveEnvironmentForPlatform(platform, profile.environment, runnerLabel);

  const resWidth = metrics?.renderWidth ?? dims?.width;
  const resHeight = metrics?.renderHeight ?? dims?.height;
  const resSuffix = resWidth && resHeight ? ` (${Math.round(resWidth)}×${Math.round(resHeight)})` : "";
  const id = platform === "ios" && profile.renderer === "ThreeRT 软光栅" ? `ios-sim-${sha8}` : `${platform}-${sha8}`;
  const accelText = profile.gpuAccelerated ? `${profile.renderer} 硬件加速` : `${profile.renderer} 软件光栅`;

  const frames = {
    scene1: `media/arena-3d/${png1Asset.name}`,
    scene2: `media/arena-3d/${png2Asset.name}`,
  };
  let overlayCount = 0;
  for (const key of WEB_OVERLAY_STATE_KEYS) {
    if (overlayAssets[key]) {
      frames[key] = `media/arena-3d/${overlayAssets[key].name}`;
      overlayCount++;
    }
  }
  const overlayLabel = overlayCount > 0 ? ` · 含${overlayCount}浮层` : "";
  const overlaySummary = overlayCount > 0 ? `及 ${overlayCount} 项 UI 浮层实图` : "";

  return {
    id,
    platform,
    renderer: profile.renderer,
    gpuAccelerated: profile.gpuAccelerated,
    environment,
    label: `${profile.labelPrefix}（${sha8} · Run ${target.runId}${overlayLabel}）`,
    commit: target.sha12,
    runId: target.runId,
    host: `${profile.hostDisplay}${resSuffix}`,
    capturedAt: target.createdAt,
    summary: `同提交（${sha8}）${spec.name} 端（${accelText}）3D 互动场双帧主场景${overlaySummary}${metrics ? "与白名单性能指标" : ""}。`,
    ...(metrics ? { metrics } : {}),
    frames,
  };
}

function buildPlatformsCatalog(snapshots) {
  return ALL_PLATFORMS.map(platform => {
    const spec = PLATFORM_SPECS[platform];
    const latest = snapshots.find(s => inferSnapshotPlatform(s) === platform) ?? null;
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

export function buildSyncBanner(platformsCatalog, { latestCommit = "", latestRunId = "" } = {}) {
  const allReadyPlatforms = (platformsCatalog ?? []).filter(p => p.status === "ready");
  const allPendingPlatforms = (platformsCatalog ?? []).filter(p => p.status !== "ready");
  const pendingSummary = allPendingPlatforms.length
    ? `；待接入/待采集平台（${allPendingPlatforms.map(p => `${p.name}：${p.statusLabel}`).join("、")}）已标记占位`
    : "";

  const latestSha8 = String(latestCommit || "").slice(0, 8);
  const byCommit = new Map();
  for (const p of allReadyPlatforms) {
    const sha8 = String(p.commit || "").slice(0, 8) || "unknown";
    if (!byCommit.has(sha8)) {
      byCommit.set(sha8, { sha8, names: [], runIds: [] });
    }
    const entry = byCommit.get(sha8);
    entry.names.push(p.name);
    if (p.runId && !entry.runIds.includes(String(p.runId))) {
      entry.runIds.push(String(p.runId));
    }
  }

  const groups = [...byCommit.values()];
  if (groups.length <= 1) {
    const readyNames = allReadyPlatforms.map(p => p.name).join(" / ");
    const onlyGroup = groups[0];
    const sha8 = onlyGroup?.sha8 || latestSha8;
    const runIds = onlyGroup?.runIds?.length
      ? onlyGroup.runIds
      : (latestRunId ? [String(latestRunId)] : []);
    const runSuffix = runIds.length ? ` · Run ${runIds.join(" / ")}` : "";
    return `已同步 ${readyNames} 实图与白名单指标（提交 ${sha8}${runSuffix}）${pendingSummary}。`;
  }

  groups.sort((a, b) => {
    if (a.sha8 === latestSha8) return -1;
    if (b.sha8 === latestSha8) return 1;
    return 0;
  });
  const groupedText = groups
    .map(g => {
      const runSuffix = g.runIds.length ? ` · Run ${g.runIds.join("/")}` : "";
      return `${g.names.join(" / ")}（提交 ${g.sha8}${runSuffix}）`;
    })
    .join("；");
  return `已同步多端实图与白名单指标：${groupedText}${pendingSummary}。`;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const release = findDraftRelease(opts.sourceRepo, opts.draftId);
  const groups = groupAssetsByRun(release.assets);
  const { group: target, workflow: resolvedWorkflow } = findTargetGroup(groups, opts);

  const readyPlatforms = getCompletePlatformsInGroup(target, opts.platforms);
  const pendingPlatforms = ALL_PLATFORMS.filter(p => !readyPlatforms.includes(p));
  if (readyPlatforms.length === 0) {
    throw new Error(
      `Run ${target.runId} has no complete <platform>-{1,2}.png pairs for [${opts.platforms.join(", ")}]`,
    );
  }

  const manifestPath = join(opts.targetRoot, "data", "modules", "arena-3d.json");
  const imagesDir = join(opts.targetRoot, "arena-compare", "images");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));

  const runJobs = fetchWorkflowRunJobs(opts.ciRepo, target.runId);
  const stagedDownloads = [];
  const newSnapshots = [];

  for (const platform of readyPlatforms) {
    const png1Asset = target.files.get(`${platform}-1.png`);
    const png2Asset = target.files.get(`${platform}-2.png`);
    const png1Buf = ghDownloadAsset(opts.sourceRepo, png1Asset.id);
    const png2Buf = ghDownloadAsset(opts.sourceRepo, png2Asset.id);
    const dims = validatePngBuffer(png1Buf, png1Asset.name);
    validatePngBuffer(png2Buf, png2Asset.name);

    const metricsAsset = assertPlatformMetricsPresent(
      target.files.get(`${platform}-metrics.json`) ??
        (platform === "ios" ? target.files.get("native-metrics.json") : null),
      platform,
      target.runId,
    );
    const mBuf = ghDownloadAsset(opts.sourceRepo, metricsAsset.id);
    const metrics = validateNumericMetrics(mBuf, platform);
    const runnerLabel = resolveRunnerLabelFromJobs(runJobs, platform);

    const overlayAssets = {};
    const overlayDownloads = [];
    if (platform === "web") {
      for (const stateKey of WEB_OVERLAY_STATE_KEYS) {
        const overlayAsset = target.files.get(`web-${stateKey}.png`);
        if (!overlayAsset) continue;
        const overlayBuf = ghDownloadAsset(opts.sourceRepo, overlayAsset.id);
        validatePngBuffer(overlayBuf, overlayAsset.name);
        overlayAssets[stateKey] = overlayAsset;
        overlayDownloads.push({ name: overlayAsset.name, data: overlayBuf });
      }
    }

    const snapshot = buildSnapshotForPlatform({
      platform,
      target,
      metrics,
      dims,
      png1Asset,
      png2Asset,
      overlayAssets,
      runnerLabel,
    });
    newSnapshots.push(snapshot);
    stagedDownloads.push(
      { name: png1Asset.name, data: png1Buf },
      { name: png2Asset.name, data: png2Buf },
      ...overlayDownloads,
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
          syncedPlatforms: newSnapshots.map(s => ({
            platform: s.platform,
            id: s.id,
            renderer: s.renderer,
            gpuAccelerated: s.gpuAccelerated,
            hasMetrics: Boolean(s.metrics),
          })),
          pendingPlatforms: pendingPlatforms.map(p => ({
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

  const replacedKeys = new Set(newSnapshots.map(s => `${s.platform}:${s.commit}`));
  const replacedIds = new Set(newSnapshots.map(s => s.id));
  const remaining = (manifest.snapshots ?? [])
    .filter(s => !replacedIds.has(s.id) && !replacedKeys.has(`${inferSnapshotPlatform(s)}:${s.commit}`))
    .map(s => ({ ...inferStructuredFields(s), ...s }));

  const mergedSnapshots = [...newSnapshots, ...remaining].sort((a, b) =>
    String(b.capturedAt || "").localeCompare(String(a.capturedAt || "")),
  );
  const platformsCatalog = buildPlatformsCatalog(mergedSnapshots);
  const sha8 = target.sha12.slice(0, 8);
  const allReadyPlatforms = platformsCatalog.filter(p => p.status === "ready");

  const latestSnaps = allReadyPlatforms
    .map(p => mergedSnapshots.find(s => s.id === p.latestSnapshotId))
    .filter(Boolean);
  const leftCandidate =
    latestSnaps.find(s => inferSnapshotPlatform(s) === "web") ??
    newSnapshots[0] ??
    latestSnaps[0] ??
    mergedSnapshots[0];
  const leftPlatform = leftCandidate ? inferSnapshotPlatform(leftCandidate) : null;
  const rightPool = latestSnaps.filter(
    s => s.id !== leftCandidate?.id && inferSnapshotPlatform(s) !== leftPlatform,
  );
  const rightCandidate =
    rightPool.find(s => inferSnapshotPlatform(s) === "ios" && inferStructuredFields(s).gpuAccelerated) ??
    rightPool.find(s => inferSnapshotPlatform(s) === "macos" && inferStructuredFields(s).gpuAccelerated) ??
    rightPool.find(s => inferStructuredFields(s).gpuAccelerated) ??
    rightPool[0] ??
    newSnapshots.find(s => s.id !== leftCandidate?.id) ??
    mergedSnapshots.find(s => s.id !== leftCandidate?.id) ??
    leftCandidate;

  manifest.updatedAt = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  manifest.latestCommit = target.sha12;
  manifest.latestRunId = target.runId;
  manifest.banner = buildSyncBanner(platformsCatalog, {
    latestCommit: target.sha12,
    latestRunId: target.runId,
  });
  if (leftCandidate) manifest.defaultLeft = leftCandidate.id;
  if (rightCandidate) manifest.defaultRight = rightCandidate.id;
  manifest.platforms = platformsCatalog;
  manifest.snapshots = mergedSnapshots;

  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
  console.log(
    `Synced run ${target.runId} (${sha8}) [${resolvedWorkflow}]: ready=[${readyPlatforms.join(",")}] pending=[${pendingPlatforms.join(",")}]`,
  );
}

const isDirectRun = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main();
}
