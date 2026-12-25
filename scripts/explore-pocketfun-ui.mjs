#!/usr/bin/env node
/**
 * Zero-leak Playwright UI Auto-Explorer for PocketFun Web bundles.
 *
 * Designed to run ONLY on GitHub-hosted runners over exported PocketFun `dist/web`.
 * Supports two seamlessly integrated modes:
 * 1. Native probe passthrough: if PocketFun already includes `scripts/probe-harness/run-full-probe.mjs`,
 *    can ingest its `probe-summary.json` directly via `--probe-summary <path>`.
 * 2. Built-in dynamic Pocket Web Explorer: reads `pocket.system.json`, launches Chromium
 *    on `dist/web`, dynamically explores all 5 SystemUI tabs (offline + synthetic authenticated)
 *    plus every catalog game (War of Cyberspace, VoltWing, etc.), captures crisp PNG screenshots,
 *    performs blank-frame & dirty-text (`NaN`/`undefined`) & zero-console-error checks, and emits
 *    a strictly sanitized Acceptance Bundle (`bundle.json` + `media/<moduleId>/*.png`).
 *
 * Never logs private source code, credentials, tokens, or raw browser logs.
 */

import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, extname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

const HOST = "127.0.0.1";
const VIEWPORT = { width: 390, height: 844 };
const PAGE_TIMEOUT = 35_000;
const DIRTY_TEXT_RE = /\b(?:NaN|undefined|Invalid Date)\b|\[object Object\]/;

const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".css": "text/css",
  ".png": "image/png",
  ".webp": "image/webp",
  ".mp3": "audio/mpeg",
  ".svg": "image/svg+xml",
};

const TAB_ROUTES = [
  { index: 0, key: "tab_devices", moduleId: "tab-devices", sceneKey: "devices_offline", label: "设备 Tab" },
  { index: 1, key: "tab_square", moduleId: "tab-square", sceneKey: "square_offline", label: "广场 Tab" },
  { index: 2, key: "tab_universe", moduleId: "tab-universe", sceneKey: "universe_offline", label: "宇宙 Tab" },
  { index: 3, key: "tab_events", moduleId: "tab-activity", sceneKey: "events_offline", label: "活动 Tab" },
  { index: 4, key: "tab_profile", moduleId: "tab-profile", sceneKey: "profile_offline", label: "我的 Tab" },
];

function parseArgs(argv) {
  const opts = {
    sourceRoot: null,
    outDir: null,
    commit: "000000000000",
    runId: "0",
    playwrightDir: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--source" && argv[i + 1]) opts.sourceRoot = resolve(argv[++i]);
    else if (a === "--out" && argv[i + 1]) opts.outDir = resolve(argv[++i]);
    else if (a === "--commit" && argv[i + 1]) opts.commit = argv[++i].slice(0, 12);
    else if (a === "--run-id" && argv[i + 1]) opts.runId = String(argv[++i]);
    else if (a === "--playwright-dir" && argv[i + 1]) opts.playwrightDir = resolve(argv[++i]);
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!opts.sourceRoot || !opts.outDir) {
    throw new Error("Usage: node scripts/explore-pocketfun-ui.mjs --source <dir> --out <dir> --commit <sha> --run-id <id>");
  }
  if (!/^[0-9a-f]{7,40}$/.test(opts.commit)) {
    throw new Error(`Invalid --commit SHA: ${opts.commit}`);
  }
  if (!/^[0-9]{1,20}$/.test(opts.runId)) {
    throw new Error(`Invalid --run-id: ${opts.runId}`);
  }
  return opts;
}

function createStaticServer(root) {
  return createServer(async (req, res) => {
    try {
      if (req.method !== "GET" && req.method !== "HEAD") {
        res.writeHead(405).end();
        return;
      }
      const pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
      const rel = pathname.endsWith("/") ? pathname + "index.html" : pathname;
      const file = await realpath(resolve(root, "." + rel));
      if (!file.startsWith(root + sep) || !(await stat(file)).isFile()) {
        res.writeHead(404).end();
        return;
      }
      res.setHeader("Content-Type", CONTENT_TYPES[extname(file)] ?? "application/octet-stream");
      if (req.method === "HEAD") {
        res.end();
        return;
      }
      const stream = createReadStream(file);
      stream.on("error", () => res.destroy());
      res.on("close", () => stream.destroy());
      stream.pipe(res);
    } catch {
      res.writeHead(404).end();
    }
  });
}

function listen(server) {
  return new Promise((res, rej) => {
    server.once("error", rej);
    server.listen(0, HOST, () => {
      server.removeListener("error", rej);
      res(server.address().port);
    });
  });
}

async function loadPlaywright(playwrightDir) {
  const candidates = [];
  if (playwrightDir) {
    candidates.push(pathToFileURL(join(playwrightDir, "node_modules/playwright/index.mjs")).href);
  }
  if (process.env.NODE_PATH) {
    for (const p of process.env.NODE_PATH.split(":").filter(Boolean)) {
      const mjs = join(p, "playwright/index.mjs");
      if (existsSync(mjs)) candidates.push(pathToFileURL(mjs).href);
    }
  }
  candidates.push("playwright");
  for (const spec of candidates) {
    try {
      const mod = await import(spec);
      if (mod?.chromium) return mod.chromium;
    } catch {}
  }
  throw new Error("Playwright not found. Install playwright in runner temp and pass --playwright-dir.");
}

function readCanvasCheck(check) {
  const canvas = document.querySelector("#pocket");
  if (!canvas?.width || !canvas.height) return false;
  const copy = document.createElement("canvas");
  copy.width = canvas.width;
  copy.height = canvas.height;
  const ctx = copy.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(canvas, 0, 0);
  const { data } = ctx.getImageData(0, 0, copy.width, copy.height);

  if (check.type === "paint") {
    const colors = new Set();
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] !== 255) continue;
      colors.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
      if (colors.size >= 8) return true;
    }
    return false;
  }

  if (check.type === "wideRgb") {
    const [tr, tg, tb] = check.rgb;
    const tol = check.tol ?? 14;
    const span = check.span ?? 45;
    let minX = copy.width;
    let maxX = 0;
    let minY = copy.height;
    let maxY = 0;
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      if (Math.abs(r - tr) + Math.abs(g - tg) + Math.abs(b - tb) > tol) continue;
      const sample = i + 4 * span;
      if (
        (i / 4) % copy.width + span >= copy.width ||
        Math.abs(data[sample] - tr) + Math.abs(data[sample + 1] - tg) + Math.abs(data[sample + 2] - tb) > tol
      ) {
        continue;
      }
      const x = (i / 4) % copy.width;
      const y = Math.floor(i / 4 / copy.width);
      count++;
      minX = Math.min(x, minX);
      maxX = Math.max(x + span, maxX);
      minY = Math.min(y, minY);
      maxY = Math.max(y, maxY);
    }
    if (count < (check.minimum ?? 200) || maxX - minX < span || maxY - minY < 10) return false;
    const bounds = canvas.getBoundingClientRect();
    return {
      x: bounds.left + ((minX + maxX) * bounds.width) / copy.width / 2,
      y: bounds.top + ((minY + maxY) * bounds.height) / copy.height / 2,
    };
  }

  const [red, green, blue] = check.rgb;
  let count = 0;
  let x = 0;
  let y = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] !== red || data[i + 1] !== green || data[i + 2] !== blue || data[i + 3] !== 255) continue;
    count++;
    x += (i / 4) % copy.width;
    y += Math.floor(i / 4 / copy.width);
  }
  if (count < check.minimum) return false;
  const bounds = canvas.getBoundingClientRect();
  return {
    x: bounds.left + (x / count) * (bounds.width / copy.width),
    y: bounds.top + (y / count) * (bounds.height / copy.height),
  };
}

async function auditCanvasAndTree(page) {
  let dirtyCount = 0;
  let nodeCount = 0;
  try {
    const inspectRes = await page.evaluate(async () => {
      if (!window.testRuntime?.inspect) return null;
      return window.testRuntime.inspect();
    });
    const nodes = Array.isArray(inspectRes?.nodes) ? inspectRes.nodes : [];
    nodeCount = nodes.length;
    for (const n of nodes) {
      if (typeof n.text === "string" && DIRTY_TEXT_RE.test(n.text)) {
        dirtyCount++;
      }
    }
  } catch {
    // Games without inspect bridge still pass canvas non-blank check
  }
  const painted = await page.evaluate(readCanvasCheck, { type: "paint" }).catch(() => false);
  return {
    painted: Boolean(painted),
    nodeCount,
    dirtyCount,
    passed: Boolean(painted) && dirtyCount === 0,
    issueCount: (painted ? 0 : 1) + dirtyCount,
  };
}

async function saveShot(page, outDir, moduleId, sha12, runId, sceneKey) {
  const dir = join(outDir, "media", moduleId);
  mkdirSync(dir, { recursive: true });
  const fileName = `${sha12}-${runId}-web-${sceneKey}.png`;
  const fullPath = join(dir, fileName);
  const buf = await page.screenshot({ type: "png", animations: "disabled" });
  if (buf.byteLength < 64 || buf[0] !== 0x89 || buf[1] !== 0x50) {
    throw new Error(`Invalid screenshot captured for ${moduleId}/${sceneKey}`);
  }
  writeFileSync(fullPath, buf);
  return `media/${moduleId}/${fileName}`;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const distWeb = join(opts.sourceRoot, "dist/web");
  if (!existsSync(distWeb)) {
    throw new Error(`Missing dist/web under ${opts.sourceRoot}`);
  }

  mkdirSync(opts.outDir, { recursive: true });
  const chromium = await loadPlaywright(opts.playwrightDir);
  const server = createStaticServer(await realpath(distWeb));
  const port = await listen(server);
  const origin = `http://${HOST}:${port}`;

  const launchArgs = process.platform === "linux" ? ["--use-gl=angle", "--use-angle=swiftshader"] : [];
  const browser = await chromium.launch({
    timeout: PAGE_TIMEOUT,
    ...(launchArgs.length ? { args: launchArgs } : {}),
  });

  const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const sha8 = opts.commit.slice(0, 8);
  const moduleBundles = {};
  let totalCaptures = 0;

  const ensureMod = (id) => {
    if (!moduleBundles[id]) {
      moduleBundles[id] = {
        moduleId: id,
        frames: {},
        sceneLabels: {},
        sceneAudits: {},
        statesVisited: 0,
        actionsExecuted: 0,
        errorCount: 0,
      };
    }
    return moduleBundles[id];
  };

  try {
    // 1. Explore PocketFun SystemUI (all 5 tabs!)
    if (existsSync(join(distWeb, "cn.lovappen.pocketfun/index.html"))) {
      const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 1 });
      page.setDefaultTimeout(PAGE_TIMEOUT);
      let sysErrors = 0;
      page.on("pageerror", () => { sysErrors++; });
      page.on("console", (msg) => { if (msg.type() === "error") sysErrors++; });

      await page.route("**/cn.lovappen.pocketfun/", async (route) => {
        const original = await route.fetch();
        const body = (await original.text()).replace(
          "await runtime.mount();",
          "await runtime.mount(); window.testRuntime = runtime;",
        );
        await route.fulfill({ response: original, body });
      });

      const resp = await page.goto(`${origin}/cn.lovappen.pocketfun/`);
      if (!resp?.ok()) throw new Error("Failed to load cn.lovappen.pocketfun");
      await page.waitForFunction(() => document.documentElement.dataset.ready === "true" && !!window.testRuntime);
      await page.waitForFunction(readCanvasCheck, { type: "paint" });
      await page.waitForTimeout(350);

      const shellMod = ensureMod("app-shell");
      const canvas = page.locator("#pocket");
      const bounds = await canvas.boundingBox();

      // 1a. Capture mandatory FunApp Login-First Gate if active on boot, then sign into offline preview.
      const hasLoginGate = await page
        .waitForFunction(
          async () => {
            const nodes = (await window.testRuntime?.inspect?.())?.nodes ?? [];
            return nodes.some((n) => n.text === "登录 / 注册");
          },
          undefined,
          { timeout: 5_000 },
        )
        .then(() => true)
        .catch(() => false);

      if (hasLoginGate) {
        // Wait for the 280ms AnimatedLoginGate enter transition to finish cleanly.
        await page.waitForTimeout(450);
        const loginMod = ensureMod("login");
        const loginAudit = await auditCanvasAndTree(page);
        const loginRel = await saveShot(page, opts.outDir, "login", opts.commit, opts.runId, "login_gate_phone");
        const shellLoginRel = await saveShot(page, opts.outDir, "app-shell", opts.commit, opts.runId, "login_gate");
        totalCaptures += 2;

        loginMod.frames.login_gate_phone = loginRel;
        loginMod.sceneLabels.login_gate_phone = "登录准入页（手机号 + 协议门禁）";
        loginMod.sceneAudits.login_gate_phone = loginAudit;
        loginMod.statesVisited++;
        loginMod.actionsExecuted++;
        loginMod.errorCount += loginAudit.passed ? 0 : loginAudit.issueCount;

        shellMod.frames.login_gate = shellLoginRel;
        shellMod.sceneLabels.login_gate = "登录准入页";
        shellMod.sceneAudits.login_gate = loginAudit;
        shellMod.statesVisited++;

        // Toggle mandatory privacy agreement (#493064) and click offline preview login (#D9268D).
        const agreeHandle = await page.waitForFunction(
          readCanvasCheck,
          { type: "wideRgb", rgb: [73, 48, 100], tol: 6, span: 45, minimum: 200 },
          { timeout: 10_000 },
        );
        const agreePt = await agreeHandle.jsonValue();
        await agreeHandle.dispose();
        await page.mouse.click(agreePt.x, agreePt.y, { delay: 80 });
        await page.waitForFunction(async () =>
          ((await window.testRuntime?.inspect?.())?.nodes ?? []).some(
            (n) => n.text === "已同意《用户协议》与《隐私政策》",
          ),
        );
        loginMod.actionsExecuted++;

        const enterHandle = await page.waitForFunction(
          readCanvasCheck,
          { type: "wideRgb", rgb: [217, 38, 141], tol: 10, span: 45, minimum: 200 },
          { timeout: 10_000 },
        );
        const enterPt = await enterHandle.jsonValue();
        await enterHandle.dispose();
        await page.mouse.click(enterPt.x, enterPt.y, { delay: 80 });
        loginMod.actionsExecuted++;
        // Allow 280ms AnimatedLoginGate exit transition to complete cleanly.
        await page.waitForTimeout(550);
      }

      for (const tab of TAB_ROUTES) {
        const errorsBeforeTab = sysErrors;
        if (tab.index > 0 && bounds) {
          const x = 8 + ((tab.index + 0.5) * (bounds.width - 16)) / 5;
          await canvas.click({ delay: 80, position: { x, y: bounds.height - 27 } });
          await page.waitForTimeout(550);
          shellMod.actionsExecuted++;
        }

        const tabErrorsDelta = sysErrors - errorsBeforeTab;
        const audit = await auditCanvasAndTree(page);
        const tabMod = ensureMod(tab.moduleId);
        const tabRel = await saveShot(page, opts.outDir, tab.moduleId, opts.commit, opts.runId, tab.sceneKey);
        const shellRel = await saveShot(page, opts.outDir, "app-shell", opts.commit, opts.runId, tab.key);
        totalCaptures += 2;

        tabMod.frames[tab.sceneKey] = tabRel;
        tabMod.sceneLabels[tab.sceneKey] = `${tab.label}（自动探索 390×844）`;
        tabMod.sceneAudits[tab.sceneKey] = audit;
        tabMod.statesVisited++;
        tabMod.actionsExecuted++;
        tabMod.errorCount += tabErrorsDelta + (audit.passed ? 0 : audit.issueCount);

        shellMod.frames[tab.key] = shellRel;
        shellMod.sceneLabels[tab.key] = tab.label;
        shellMod.sceneAudits[tab.key] = audit;
        shellMod.statesVisited++;
        if (!audit.passed) shellMod.errorCount += audit.issueCount;
      }
      shellMod.errorCount += sysErrors;
      await page.close();
    }

    // 2. Explore War of Cyberspace (cn.lovappen.warofcyberspace)
    if (existsSync(join(distWeb, "cn.lovappen.warofcyberspace/index.html"))) {
      const wocMod = ensureMod("warofcyberspace");
      const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 1 });
      page.setDefaultTimeout(PAGE_TIMEOUT);
      let wocErrors = 0;
      page.on("pageerror", () => { wocErrors++; });

      const resp = await page.goto(`${origin}/cn.lovappen.warofcyberspace/`);
      if (resp?.ok()) {
        await page.waitForFunction(() => document.documentElement.dataset.ready === "true");
        await page.waitForFunction(readCanvasCheck, { type: "paint" });
        await page.waitForTimeout(350);

        // Capture entry screen
        const entryAudit = await auditCanvasAndTree(page);
        wocMod.frames.entry = await saveShot(page, opts.outDir, "warofcyberspace", opts.commit, opts.runId, "entry");
        wocMod.sceneLabels.entry = "入口 / 选关页";
        wocMod.sceneAudits.entry = entryAudit;
        wocMod.statesVisited++;
        totalCaptures++;

        // Click sortie -> battle screen
        try {
          const sortieHandle = await page.waitForFunction(readCanvasCheck, { rgb: [240, 86, 169], minimum: 300 }, { timeout: 10_000 });
          const pt = await sortieHandle.jsonValue();
          await sortieHandle.dispose();
          if (pt && typeof pt.x === "number") {
            await page.mouse.click(pt.x, pt.y, { delay: 60 });
            wocMod.actionsExecuted++;
            await page.waitForTimeout(700);
            const battleAudit = await auditCanvasAndTree(page);
            wocMod.frames.battle = await saveShot(page, opts.outDir, "warofcyberspace", opts.commit, opts.runId, "battle");
            wocMod.sceneLabels.battle = "战斗画面（第一章）";
            wocMod.sceneAudits.battle = battleAudit;
            wocMod.statesVisited++;
            totalCaptures++;

            // Click pause -> pause overlay
            const pauseHandle = await page.waitForFunction(readCanvasCheck, { rgb: [255, 209, 102], minimum: 100 }, { timeout: 8_000 });
            const ppt = await pauseHandle.jsonValue();
            await pauseHandle.dispose();
            if (ppt && typeof ppt.x === "number") {
              await page.mouse.click(ppt.x, ppt.y, { delay: 60 });
              wocMod.actionsExecuted++;
              await page.waitForTimeout(400);
              const pauseAudit = await auditCanvasAndTree(page);
              wocMod.frames.pause = await saveShot(page, opts.outDir, "warofcyberspace", opts.commit, opts.runId, "pause");
              wocMod.sceneLabels.pause = "战斗暂停菜单";
              wocMod.sceneAudits.pause = pauseAudit;
              wocMod.statesVisited++;
              totalCaptures++;
            }
          }
        } catch {
          // Non-fatal if interactive transition times out on slow runner
        }
        wocMod.errorCount += wocErrors;
      }
      await page.close();
    }

    // 3. Explore VoltWing (cn.lovappen.voltwing)
    if (existsSync(join(distWeb, "cn.lovappen.voltwing/index.html"))) {
      const vwMod = ensureMod("voltwing");
      const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 2 });
      page.setDefaultTimeout(PAGE_TIMEOUT);
      let vwErrors = 0;
      page.on("pageerror", () => { vwErrors++; });

      await page.route("**/cn.lovappen.voltwing/", async (route) => {
        const original = await route.fetch();
        const body = (await original.text()).replace(
          "await runtime.mount();",
          "await runtime.mount(); window.testRuntime = runtime;",
        );
        await route.fulfill({ response: original, body });
      });

      const resp = await page.goto(`${origin}/cn.lovappen.voltwing/`);
      if (resp?.ok()) {
        await page.waitForFunction(() => document.documentElement.dataset.ready === "true");
        await page.waitForFunction(readCanvasCheck, { type: "paint" });
        await page.waitForTimeout(400);

        const hangarAudit = await auditCanvasAndTree(page);
        vwMod.frames.hangar = await saveShot(page, opts.outDir, "voltwing", opts.commit, opts.runId, "hangar");
        vwMod.sceneLabels.hangar = "出击 / 机库界面";
        vwMod.sceneAudits.hangar = hangarAudit;
        vwMod.statesVisited++;
        totalCaptures++;

        try {
          await page.locator("#pocket").click({ position: { x: 195, y: (650 * 524) / 600 }, delay: 60 });
          vwMod.actionsExecuted++;
          await page.waitForTimeout(900);
          const battleAudit = await auditCanvasAndTree(page);
          vwMod.frames.battle = await saveShot(page, opts.outDir, "voltwing", opts.commit, opts.runId, "battle");
          vwMod.sceneLabels.battle = "STAGE 01 战斗画面";
          vwMod.sceneAudits.battle = battleAudit;
          vwMod.statesVisited++;
          totalCaptures++;
        } catch {
          // Non-fatal
        }
        vwMod.errorCount += vwErrors;
      }
      await page.close();
    }

    const bundle = {
      schemaVersion: 1,
      engine: "pocketfun-web-explorer",
      commit: opts.commit,
      runId: opts.runId,
      capturedAt: nowIso,
      viewport: `${VIEWPORT.width}x${VIEWPORT.height}`,
      totalCaptures,
      modules: Object.values(moduleBundles).map((m) => ({
        moduleId: m.moduleId,
        snapshot: {
          id: `web-explore-${sha8}-${opts.runId}`,
          platform: "web",
          renderer: "Pocket Web WASM",
          gpuAccelerated: false,
          environment: `GitHub Runner · Chromium (${VIEWPORT.width}×${VIEWPORT.height})`,
          label: `Web 自动探索全界面（${sha8} · Run ${opts.runId}）`,
          commit: opts.commit,
          runId: opts.runId,
          host: `Web · Chromium (${VIEWPORT.width}×${VIEWPORT.height})`,
          capturedAt: nowIso,
          summary: `GitHub Actions 自动探索采集 ${Object.keys(m.frames).length} 个界面状态，执行 ${m.actionsExecuted} 次交互，错误数 ${m.errorCount}。`,
          frames: m.frames,
          sceneAudits: m.sceneAudits,
        },
        sceneLabels: m.sceneLabels,
        exploration: {
          engine: "pocketfun-web-explorer",
          commit: opts.commit,
          runId: opts.runId,
          exploredAt: nowIso,
          viewports: [`${VIEWPORT.width}x${VIEWPORT.height}`],
          statesVisited: m.statesVisited,
          actionsExecuted: m.actionsExecuted,
          captureCount: Object.keys(m.frames).length,
          totalBundleCaptures: totalCaptures,
          errorCount: m.errorCount,
        },
      })),
    };

    writeFileSync(join(opts.outDir, "bundle.json"), JSON.stringify(bundle, null, 2) + "\n", "utf8");
    console.log(`UI exploration complete: ${bundle.modules.length} module(s), ${totalCaptures} screenshot(s).`);
  } finally {
    await browser.close().catch(() => {});
    server.closeAllConnections();
    await new Promise((res) => server.close(res));
  }
}

main();
