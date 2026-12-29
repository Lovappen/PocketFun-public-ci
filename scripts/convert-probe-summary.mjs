#!/usr/bin/env node
/**
 * Adapter that converts PocketFun's `scripts/probe-harness/run-full-probe.mjs` output
 * (`probe-summary.json` + `screenshots/*.png`) into our standardized Dashboard
 * Acceptance Bundle (`bundle.json` + `media/<moduleId>/*.png`).
 *
 * Maps discovered screens to `app-shell`, `tab-devices`, `tab-square`, `tab-universe`,
 * `tab-activity`, `tab-profile`, `warofcyberspace`, `voltwing`, etc. based on URL / title hints.
 */

import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, join, resolve, sep } from "node:path";

const SAFE_VP_RE = /^\d{2,4}x\d{2,4}$/;
const MAX_METRIC_VALUE = 1_000_000;

function parseArgs(argv) {
  const opts = { probeDir: null, outDir: null, commit: "000000000000", runId: "0" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--probe-dir" && argv[i + 1]) opts.probeDir = resolve(argv[++i]);
    else if (a === "--out" && argv[i + 1]) opts.outDir = resolve(argv[++i]);
    else if (a === "--commit" && argv[i + 1]) opts.commit = argv[++i].slice(0, 12);
    else if (a === "--run-id" && argv[i + 1]) opts.runId = String(argv[++i]);
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!opts.probeDir || !opts.outDir) {
    throw new Error("Usage: node scripts/convert-probe-summary.mjs --probe-dir <dir> --out <dir> --commit <sha> --run-id <id>");
  }
  if (!/^[0-9a-f]{7,40}$/.test(opts.commit)) throw new Error(`Invalid --commit: ${opts.commit}`);
  if (!/^[0-9]{1,20}$/.test(opts.runId)) throw new Error(`Invalid --run-id: ${opts.runId}`);
  return opts;
}

function classifyCapture(cap) {
  const text = `${cap.url || ""} ${cap.title || ""} ${cap.label || ""} ${cap.route || ""}`.toLowerCase();
  if (text.includes("warofcyberspace") || text.includes("赛博之战")) return "warofcyberspace";
  if (text.includes("voltwing") || text.includes("霆翼")) return "voltwing";
  if (text.includes("arena2d") || text.includes("2d 互动场")) return "arena-2d";
  if (text.includes("arena") || text.includes("3d 互动场")) return "arena-3d";
  if (text.includes("设备") || text.includes("devices")) return "tab-devices";
  if (text.includes("广场") || text.includes("square")) return "tab-square";
  if (text.includes("宇宙") || text.includes("universe")) return "tab-universe";
  if (text.includes("活动") || text.includes("events")) return "tab-activity";
  if (text.includes("我的") || text.includes("profile")) return "tab-profile";
  return "app-shell";
}

function sanitizeSeg(s) {
  return String(s || "screen").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "screen";
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const summaryPath = join(opts.probeDir, "probe-summary.json");
  const summary = JSON.parse(readFileSync(summaryPath, "utf8"));
  const captures = Array.isArray(summary.captures) ? summary.captures : [];
  const nowIso = summary.generatedAt || new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const sha8 = opts.commit.slice(0, 8);

  mkdirSync(opts.outDir, { recursive: true });
  const grouped = new Map();
  let totalCaptures = 0;

  const ensureGroup = (id) => {
    if (!grouped.has(id)) {
      grouped.set(id, { moduleId: id, frames: {}, sceneLabels: {}, sceneAudits: {}, count: 0, errors: 0 });
    }
    return grouped.get(id);
  };

  const realProbeDir = realpathSync(opts.probeDir);
  for (let i = 0; i < captures.length; i++) {
    const cap = captures[i];
    const relShot = cap.screenshot || cap.screenshotPath || cap.file;
    if (typeof relShot !== "string" || !relShot) continue;
    const cand1 = resolve(realProbeDir, relShot);
    const cand2 = resolve(realProbeDir, "screenshots", basename(relShot));
    const src = existsSync(cand1) ? cand1 : cand2;
    if (!existsSync(src)) continue;
    const lst = lstatSync(src);
    if (!lst.isFile() || lst.isSymbolicLink()) continue;
    const realSrc = realpathSync(src);
    if (!realSrc.startsWith(realProbeDir + sep)) continue;

    const modId = classifyCapture(cap);
    const rawVp = String(cap.viewport || "390x844");
    const vp = SAFE_VP_RE.test(rawVp) ? rawVp : "390x844";
    const sc = sanitizeSeg(cap.scenario || "default");
    const sceneKey = `${sc}_${vp}_${i}`;
    const label = `${sc} · ${vp} · #${i + 1}`;
    const issueCount = (cap.issues?.length || 0) + (cap.blank ? 1 : 0);
    const audit = {
      painted: !cap.blank,
      dirtyCount: 0,
      nodeCount: 0,
      edgeBleedDetected: false,
      narrowViewportSafe: true,
      passed: issueCount === 0,
      issueCount,
    };

    for (const targetId of modId === "app-shell" ? ["app-shell"] : [modId, "app-shell"]) {
      const grp = ensureGroup(targetId);
      if (Object.keys(grp.frames).length >= 12) continue;
      const dstDir = join(opts.outDir, "media", targetId);
      mkdirSync(dstDir, { recursive: true });
      const fileName = `${opts.commit}-${opts.runId}-probe-${sceneKey}.png`;
      cpSync(src, join(dstDir, fileName));
      grp.frames[sceneKey] = `media/${targetId}/${fileName}`;
      grp.sceneLabels[sceneKey] = label;
      grp.sceneAudits[sceneKey] = audit;
      grp.count++;
      if (!audit.passed) grp.errors += audit.issueCount;
      totalCaptures++;
    }
  }

  const safeViewports = Array.isArray(summary.viewports)
    ? summary.viewports.map((v) => String(v)).filter((v) => SAFE_VP_RE.test(v)).slice(0, 6)
    : [];
  const viewportsOut = safeViewports.length ? safeViewports : ["390x844"];

  const perfSummary = summary.perfSummary || {};
  const metrics = {};
  if (typeof perfSummary.p95FrameMs === "number" && Number.isFinite(perfSummary.p95FrameMs) && perfSummary.p95FrameMs >= 0 && perfSummary.p95FrameMs <= MAX_METRIC_VALUE) {
    metrics.frameMsP95 = perfSummary.p95FrameMs;
  }
  if (typeof perfSummary.severeJankRatio === "number" && Number.isFinite(perfSummary.severeJankRatio) && perfSummary.severeJankRatio >= 0 && perfSummary.severeJankRatio <= 1) {
    metrics.severeJankRatio = Number((perfSummary.severeJankRatio * 100).toFixed(2));
  }
  if (Object.keys(metrics).length > 0) metrics.host = "web-pocket-probe";

  const bundle = {
    schemaVersion: 1,
    engine: "pocket-probe-full-harness",
    commit: opts.commit,
    runId: opts.runId,
    capturedAt: nowIso,
    totalCaptures,
    modules: [...grouped.values()].map((g) => ({
      moduleId: g.moduleId,
      snapshot: {
        id: `probe-${sha8}-${opts.runId}`,
        platform: "web",
        renderer: "Pocket Web WASM (Full Probe)",
        gpuAccelerated: false,
        environment: `GitHub Runner · ${viewportsOut.join(" / ")}`,
        label: `Full Probe 自动探索（${sha8} · Run ${opts.runId}）`,
        commit: opts.commit,
        runId: opts.runId,
        host: `Web · Pocket Probe`,
        capturedAt: nowIso,
        summary: `Full Probe BFS 探索采集 ${g.count} 张画面，Layout Doctor 异常 ${g.errors} 项。`,
        ...(Object.keys(metrics).length > 0 ? { metrics } : {}),
        frames: g.frames,
        sceneAudits: g.sceneAudits,
      },
      sceneLabels: g.sceneLabels,
      exploration: {
        engine: "pocket-probe-full-harness",
        commit: opts.commit,
        runId: opts.runId,
        exploredAt: nowIso,
        viewports: viewportsOut,
        statesVisited: g.count,
        actionsExecuted: g.count,
        captureCount: g.count,
        totalBundleCaptures: totalCaptures,
        errorCount: (summary.errorCount || 0) + g.errors,
        qaSummary: (() => {
          const entries = Object.values(g.sceneAudits);
          const totalScenes = entries.length;
          const passedScenes = entries.filter((a) => a.passed === true).length;
          return {
            totalScenes,
            passedScenes,
            failedScenes: totalScenes - passedScenes,
            edgeBleedCount: entries.filter((a) => a.edgeBleedDetected === true).length,
            dirtyTextCount: entries.reduce((acc, a) => acc + (Number.isInteger(a.dirtyCount) ? a.dirtyCount : 0), 0),
            narrowOverflowCount: entries.filter((a) => a.narrowViewportSafe === false).length,
            qaPassRate: totalScenes > 0 ? Math.round((passedScenes / totalScenes) * 100) : 100,
          };
        })(),
      },
    })),
  };

  writeFileSync(join(opts.outDir, "bundle.json"), JSON.stringify(bundle, null, 2) + "\n", "utf8");
  console.log(`Converted probe-summary.json into bundle: ${bundle.modules.length} module(s), ${totalCaptures} screenshot(s).`);
}

main();
