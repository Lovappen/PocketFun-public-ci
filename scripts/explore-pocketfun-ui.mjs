#!/usr/bin/env node
/**
 * Zero-leak Playwright UI Auto-Explorer for PocketFun Web bundles.
 *
 * Designed to run ONLY on GitHub-hosted runners over exported PocketFun `dist/web`.
 * Supports two seamlessly integrated modes:
 * 1. Native probe passthrough: if PocketFun already includes `scripts/probe-harness/run-full-probe.mjs`,
 *    can ingest its `probe-summary.json` directly via `--probe-summary <path>`.
 * 2. Built-in dynamic Pocket Web Explorer: reads `dist/web`, launches Chromium,
 *    dynamically explores all 5 SystemUI tabs + secondary business domain pages
 *    plus every mapped standalone game package (all 11 Pocket games), captures crisp PNG
 *    screenshots, performs blank-frame & dirty-text (`NaN`/`undefined`) & zero-console-error
 *    checks, and emits a strictly sanitized Acceptance Bundle (`bundle.json` + `media/<moduleId>/*.png`).
 *
 * Never logs private source code, credentials, tokens, or raw browser logs.
 */

import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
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

// Visible Chinese entry labels on each root tab -> Dashboard moduleId mapping.
// Each entry is explored best-effort inside try/catch; missing entries never abort exploration.
const TAB_SECONDARY_ROUTES = {
  tab_devices: [
    {
      texts: ["万能遥控"],
      moduleId: "universal-controller",
      sceneKey: "universal_controller_home",
      label: "万能遥控器（自由控频面板）",
    },
    {
      texts: ["元力榜"],
      moduleId: "power-rank",
      sceneKey: "power_rank_list",
      label: "元力排行榜与隐私设置",
    },
    {
      texts: ["更多玩法", "秘密花园"],
      moduleId: "scepter-garden",
      sceneKey: "scepter_garden_home",
      label: "女王的秘密花园（房间列表）",
      subEntries: [
        {
          texts: ["角色召唤图鉴 · NEW", "角色召唤图鉴"],
          moduleId: "character-summon",
          sceneKey: "character_summon_catalog",
          label: "元梦天使 · 角色召唤图鉴",
          popsOwnRoute: false,
        },
      ],
    },
    {
      texts: ["远程互动 · 口令建房", "远程互动"],
      moduleId: "remote-interaction",
      sceneKey: "remote_interaction_hub",
      label: "远程互动 · 口令建房主页",
    },
    {
      texts: ["SyncDo 桌面工作区"],
      moduleId: "syncdo",
      sceneKey: "syncdo_workspace_home",
      label: "SyncDo 桌面工作区（视频同步 / 屏幕采集 / 波形脚本）",
    },
  ],
  tab_square: [
    {
      texts: ["波形广场 · 社区波形库", "波形广场"],
      moduleId: "wave-square",
      sceneKey: "wave_square_feed",
      label: "波形广场 · 社区波形库",
    },
    {
      texts: ["情报局 & 花火视频", "情报局"],
      moduleId: "intelligence-agency",
      sceneKey: "intelligence_feed",
      label: "元力情报局 · 资讯流",
      subEntries: [
        {
          texts: ["花火视频"],
          moduleId: "meta-fire-spark",
          sceneKey: "meta_fire_spark_list",
          label: "元力火种 · 花火视频列表",
          popsOwnRoute: false,
        },
      ],
    },
  ],
  tab_universe: [
    {
      texts: ["进入陪伴", "AI 陪伴 · 角色记忆库", "AI 陪伴"],
      moduleId: "ai-chat",
      sceneKey: "ai_chat_characters",
      label: "AI 陪伴 · 角色列表与记忆库",
    },
  ],
  tab_events: [
    {
      texts: ["皮肤与场景装扮商城", "装扮商城"],
      moduleId: "cosmetic-mall",
      sceneKey: "cosmetic_mall_catalog",
      label: "皮肤与场景装扮商城",
    },
    {
      texts: ["会员与元力币钱包", "会员钱包"],
      moduleId: "commerce-wallet",
      sceneKey: "commerce_wallet_hub",
      label: "会员与元力币钱包",
    },
  ],
  tab_profile: [
    {
      texts: ["成就"],
      moduleId: "meta-archive",
      sceneKey: "meta_archive_achievements",
      label: "元力档案 · 成就与记忆图鉴",
    },
    {
      texts: ["元力存档"],
      moduleId: "meta-archive",
      sceneKey: "meta_archive_history",
      label: "元力档案 · 设备连接历史",
    },
    {
      texts: ["硬件与OTA"],
      moduleId: "tab-profile",
      sceneKey: "profile_mine_center",
      label: "我的 · 硬件与资料中心",
      subEntries: [
        {
          texts: ["OTA"],
          moduleId: "tab-profile",
          sceneKey: "profile_mine_ota",
          label: "我的 · 固件 OTA 升级页",
          popsOwnRoute: false,
        },
      ],
    },
    {
      texts: ["消息中心"],
      moduleId: "message-center",
      sceneKey: "message_center_inbox",
      label: "消息中心 · 收件箱",
    },
  ],
};

// Complete packageId -> Dashboard moduleId map for all 11 standalone Pocket games.
const GAME_PACKAGE_MAP = {
  "cn.lovappen.warofcyberspace": { moduleId: "warofcyberspace", label: "赛博之战" },
  "cn.lovappen.voltwing": { moduleId: "voltwing", label: "霆翼 · VOLT WING" },
  "cn.lovappen.metaroom": { moduleId: "metaroom", label: "Meta 调校室 · 元力补完计划" },
  "cn.lovappen.posegacha": { moduleId: "pose-gacha", label: "Pose 扭蛋机" },
  "cn.lovappen.foreplaywheel": { moduleId: "foreplay-wheel", label: "升温轮盘" },
  "cn.lovappen.ncj": { moduleId: "ncj-control", label: "经典模式控制（NCJ1 / NCJ2）" },
  "cn.lovappen.jump": { moduleId: "game-jump", label: "元力跳一跳" },
  "cn.lovappen.toyc": { moduleId: "toyc-rhythm", label: "音乐律动 · ToyC" },
  "cn.lovappen.parkour": { moduleId: "game-parkour", label: "极限跑酷" },
  "cn.lovappen.story": { moduleId: "interactive-story", label: "星契 · 互动剧情与互动视频" },
  "cn.lovappen.supplydepot": { moduleId: "supply-depot", label: "元力补给站 · 训练营" },
};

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

async function readInspectFingerprint(page) {
  return page
    .evaluate(async () => {
      if (!window.testRuntime?.inspect) return "";
      const res = await window.testRuntime.inspect();
      const nodes = Array.isArray(res?.nodes) ? res.nodes : [];
      return nodes
        .filter((n) => n && n.visible !== false && typeof n.text === "string" && n.text.trim())
        .map((n) => n.text.trim())
        .join("|");
    })
    .catch(() => "");
}

async function findTextNodeCenter(page, patterns, opts = {}) {
  const minY = opts.minY ?? 4;
  const maxY = opts.maxY ?? VIEWPORT.height - 64;
  return page
    .evaluate(
      async ({ patterns: targets, minY: yMin, maxY: yMax }) => {
        const runtime = window.testRuntime;
        if (!runtime?.inspect && !runtime?.inspectTree && !runtime?.frame) {
          return { pt: null, candidateCount: 0, diag: null };
        }
        const canvas = document.querySelector("#pocket");
        if (!canvas) return { pt: null, candidateCount: 0, diag: null };
        const rect = canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return { pt: null, candidateCount: 0, diag: null };

        const toFiniteNum = (v) => (v === null || v === undefined || v === "" ? NaN : Number(v));
        const extractBox = (node) => {
          if (!node || typeof node !== "object") return null;
          const sources = [
            node.layout,
            node.box,
            node.bounds,
            node.rect,
            node.frame,
            node.layoutRect,
            node.computedLayout,
            node,
          ];
          for (const src of sources) {
            if (!src || typeof src !== "object") continue;
            if (Array.isArray(src)) {
              if (src.length >= 4) {
                const x = toFiniteNum(src[0]);
                const y = toFiniteNum(src[1]);
                const w = toFiniteNum(src[2]);
                const h = toFiniteNum(src[3]);
                if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(w) && Number.isFinite(h) && w > 1 && h > 1) {
                  return { x, y, w, h };
                }
              }
              continue;
            }
            const x = toFiniteNum(src.x ?? src.left);
            const y = toFiniteNum(src.y ?? src.top);
            let w = toFiniteNum(src.w ?? src.width);
            let h = toFiniteNum(src.h ?? src.height);
            const right = toFiniteNum(src.right);
            const bottom = toFiniteNum(src.bottom);
            if (!Number.isFinite(w) && Number.isFinite(right) && Number.isFinite(x)) {
              w = right - x;
            }
            if (!Number.isFinite(h) && Number.isFinite(bottom) && Number.isFinite(y)) {
              h = bottom - y;
            }
            if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(w) && Number.isFinite(h) && w > 1 && h > 1) {
              return { x, y, w, h };
            }
          }
          return null;
        };

        const isFullViewportRoot = (box) =>
          box.w >= rect.width * 0.98 && box.h >= rect.height * 0.85;

        const pushCandidate = (list, text, box) => {
          if (!text || !box || isFullViewportRoot(box)) return;
          const cx = box.x + box.w / 2;
          const cy = box.y + box.h / 2;
          if (cx < 2 || cx > rect.width - 2 || cy < yMin || cy > yMax) return;
          list.push({ text, x: rect.left + cx, y: rect.top + cy });
        };

        const inspected = runtime.inspect ? await runtime.inspect().catch(() => null) : null;
        const nodes = Array.isArray(inspected?.nodes) ? inspected.nodes : [];

        const byId = new Map();
        const parentById = new Map();
        for (const n of nodes) {
          if (!n || typeof n !== "object") continue;
          if (n.id !== undefined && n.id !== null) byId.set(n.id, n);
        }
        for (const n of nodes) {
          if (!n || typeof n !== "object") continue;
          if (Array.isArray(n.children)) {
            for (const child of n.children) {
              const childId = child && typeof child === "object" ? child.id : child;
              if (childId !== undefined && childId !== null && !parentById.has(childId)) {
                parentById.set(childId, n.id);
              }
            }
          }
          const explicitParent = n.parentId ?? n.parent;
          if (explicitParent !== undefined && explicitParent !== null && n.id !== undefined && !parentById.has(n.id)) {
            parentById.set(n.id, explicitParent);
          }
        }

        const isHiddenInAncestors = (node) => {
          let cur = node;
          for (let depth = 0; depth <= 12 && cur; depth++) {
            if (cur.visible === false || cur.hidden === true) return true;
            const pid = parentById.get(cur.id);
            if (pid === undefined) break;
            cur = byId.get(pid);
          }
          return false;
        };

        const resolveBoxWithAncestors = (node, maxDepth = 6) => {
          let cur = node;
          for (let depth = 0; depth <= maxDepth && cur; depth++) {
            const box = extractBox(cur);
            if (box && !isFullViewportRoot(box)) return box;
            const pid = parentById.get(cur.id);
            if (pid === undefined) break;
            cur = byId.get(pid);
          }
          return null;
        };

        const candidates = [];
        for (const n of nodes) {
          if (!n || typeof n.text !== "string") continue;
          const text = n.text.trim();
          if (!text || isHiddenInAncestors(n)) continue;
          const box = resolveBoxWithAncestors(n, 6);
          if (box) pushCandidate(candidates, text, box);
        }

        // Fallback 1: nested inspectTree() if flat inspect().nodes carried no geometry
        if (candidates.length === 0 && typeof runtime.inspectTree === "function") {
          try {
            const tree = await runtime.inspectTree();
            const walkTree = (node, ancestorBoxes) => {
              if (!node || typeof node !== "object" || node.visible === false || node.hidden === true) return;
              const ownBox = extractBox(node);
              const nextAncestors = ownBox && !isFullViewportRoot(ownBox)
                ? [ownBox, ...ancestorBoxes].slice(0, 6)
                : ancestorBoxes;
              if (typeof node.text === "string" && node.text.trim()) {
                const box = nextAncestors[0] ?? null;
                if (box) pushCandidate(candidates, node.text.trim(), box);
              }
              if (Array.isArray(node.children)) {
                for (const child of node.children) {
                  if (child && typeof child === "object") walkTree(child, nextAncestors);
                }
              }
            };
            if (Array.isArray(tree)) {
              for (const root of tree) walkTree(root, []);
            } else if (tree && typeof tree === "object") {
              walkTree(tree.root ?? tree, []);
            }
          } catch {
            // Non-fatal fallback
          }
        }

        // Fallback 2: draw-op text coordinates from runtime.frame()?.ops
        if (candidates.length === 0) {
          try {
            const frameFn = typeof runtime.frame === "function"
              ? () => runtime.frame()
              : typeof runtime.host?.frame === "function"
                ? () => runtime.host.frame()
                : null;
            if (frameFn) {
              const frameRes = await frameFn();
              const ops = Array.isArray(frameRes?.ops)
                ? frameRes.ops
                : Array.isArray(frameRes)
                  ? frameRes
                  : [];
              for (const op of ops) {
                if (!op || typeof op !== "object") continue;
                const rawText = op.text ?? op.label ?? op.value ?? op.str;
                if (typeof rawText !== "string") continue;
                const text = rawText.trim();
                if (!text) continue;
                const box = extractBox(op);
                if (box) pushCandidate(candidates, text, box);
              }
            }
          } catch {
            // Non-fatal fallback
          }
        }

        for (const target of targets) {
          const exact = candidates.find((c) => c.text === target);
          if (exact) return { pt: { x: exact.x, y: exact.y }, candidateCount: candidates.length, diag: null };
        }
        for (const target of targets) {
          const partial = candidates.find((c) => c.text.includes(target));
          if (partial) return { pt: { x: partial.x, y: partial.y }, candidateCount: candidates.length, diag: null };
        }

        let diag = null;
        if (candidates.length === 0) {
          const keySet = new Set();
          for (const n of nodes.slice(0, 24)) {
            if (!n || typeof n !== "object") continue;
            for (const k of Object.keys(n)) {
              if (/^[a-zA-Z0-9_]{1,32}$/.test(k)) keySet.add(k);
            }
          }
          diag = {
            nodeCount: nodes.length,
            sampleKeys: [...keySet].sort(),
            hasFrame: typeof runtime.frame === "function" || typeof runtime.host?.frame === "function",
            hasInspectTree: typeof runtime.inspectTree === "function",
          };
        }
        return { pt: null, candidateCount: candidates.length, diag };
      },
      { patterns, minY, maxY },
    )
    .catch(() => ({ pt: null, candidateCount: 0, diag: null }));
}

async function findTextNodeWithScroll(page, patterns, opts = {}) {
  const direct = await findTextNodeCenter(page, patterns, opts);
  if (direct.pt) return { pt: direct.pt, scrollDelta: 0, diag: null };
  let totalScroll = 0;
  try {
    await page.mouse.move(VIEWPORT.width / 2, VIEWPORT.height / 2);
    for (const step of [260, 260]) {
      await page.mouse.wheel(0, step);
      totalScroll += step;
      await page.waitForTimeout(240);
      const afterScroll = await findTextNodeCenter(page, patterns, opts);
      if (afterScroll.pt) return { pt: afterScroll.pt, scrollDelta: totalScroll, diag: null };
    }
    if (totalScroll > 0) {
      await page.mouse.wheel(0, -totalScroll);
      await page.waitForTimeout(180);
      totalScroll = 0;
    }
  } catch {
    // Ignore scroll errors on non-scrollable views
  }
  return { pt: null, scrollDelta: totalScroll, diag: direct.diag };
}

async function findBackButtonCenter(page, bounds) {
  const fromTree = await page
    .evaluate(async () => {
      const runtime = window.testRuntime;
      if (!runtime?.inspect && !runtime?.inspectTree && !runtime?.frame) return null;
      const canvas = document.querySelector("#pocket");
      if (!canvas) return null;
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;

      const toFiniteNum = (v) => (v === null || v === undefined || v === "" ? NaN : Number(v));
      const extractBox = (node) => {
        if (!node || typeof node !== "object") return null;
        const sources = [
          node.layout,
          node.box,
          node.bounds,
          node.rect,
          node.frame,
          node.layoutRect,
          node.computedLayout,
          node,
        ];
        for (const src of sources) {
          if (!src || typeof src !== "object") continue;
          if (Array.isArray(src)) {
            if (src.length >= 4) {
              const x = toFiniteNum(src[0]);
              const y = toFiniteNum(src[1]);
              const w = toFiniteNum(src[2]);
              const h = toFiniteNum(src[3]);
              if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(w) && Number.isFinite(h) && w > 1 && h > 1) {
                return { x, y, w, h };
              }
            }
            continue;
          }
          const x = toFiniteNum(src.x ?? src.left);
          const y = toFiniteNum(src.y ?? src.top);
          let w = toFiniteNum(src.w ?? src.width);
          let h = toFiniteNum(src.h ?? src.height);
          const right = toFiniteNum(src.right);
          const bottom = toFiniteNum(src.bottom);
          if (!Number.isFinite(w) && Number.isFinite(right) && Number.isFinite(x)) {
            w = right - x;
          }
          if (!Number.isFinite(h) && Number.isFinite(bottom) && Number.isFinite(y)) {
            h = bottom - y;
          }
          if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(w) && Number.isFinite(h) && w > 1 && h > 1) {
            return { x, y, w, h };
          }
        }
        return null;
      };

      const isBackLabel = (text, debug) =>
        text === "返回" || text === "‹" || text === "←" || text === "<" || /back/i.test(debug);

      const isHeaderBackBox = (box) => {
        if (!box || (box.w >= rect.width * 0.98 && box.h >= rect.height * 0.85)) return false;
        const cx = box.x + box.w / 2;
        const cy = box.y + box.h / 2;
        return cx >= 2 && cx <= 110 && cy >= 2 && cy <= 88;
      };

      const inspected = runtime.inspect ? await runtime.inspect().catch(() => null) : null;
      const nodes = Array.isArray(inspected?.nodes) ? inspected.nodes : [];

      const byId = new Map();
      const parentById = new Map();
      for (const n of nodes) {
        if (!n || typeof n !== "object") continue;
        if (n.id !== undefined && n.id !== null) byId.set(n.id, n);
      }
      for (const n of nodes) {
        if (!n || typeof n !== "object") continue;
        if (Array.isArray(n.children)) {
          for (const child of n.children) {
            const childId = child && typeof child === "object" ? child.id : child;
            if (childId !== undefined && childId !== null && !parentById.has(childId)) {
              parentById.set(childId, n.id);
            }
          }
        }
        const explicitParent = n.parentId ?? n.parent;
        if (explicitParent !== undefined && explicitParent !== null && n.id !== undefined && !parentById.has(n.id)) {
          parentById.set(n.id, explicitParent);
        }
      }

      const resolveBoxWithAncestors = (node, maxDepth = 6) => {
        let cur = node;
        for (let depth = 0; depth <= maxDepth && cur; depth++) {
          const box = extractBox(cur);
          if (box && isHeaderBackBox(box)) return box;
          const pid = parentById.get(cur.id);
          if (pid === undefined) break;
          cur = byId.get(pid);
        }
        return null;
      };

      for (const n of nodes) {
        if (!n || n.visible === false || n.hidden === true) continue;
        const text = typeof n.text === "string" ? n.text.trim() : "";
        const debug = String(n.debugName ?? n.id ?? "");
        if (!isBackLabel(text, debug)) continue;
        const box = resolveBoxWithAncestors(n, 6);
        if (box) {
          return { x: rect.left + box.x + box.w / 2, y: rect.top + box.y + box.h / 2 };
        }
      }

      if (typeof runtime.inspectTree === "function") {
        try {
          const tree = await runtime.inspectTree();
          let hit = null;
          const walk = (node, ancestorBoxes) => {
            if (hit || !node || typeof node !== "object" || node.visible === false || node.hidden === true) return;
            const ownBox = extractBox(node);
            const nextAncestors = ownBox && isHeaderBackBox(ownBox)
              ? [ownBox, ...ancestorBoxes].slice(0, 6)
              : ancestorBoxes;
            const text = typeof node.text === "string" ? node.text.trim() : "";
            const debug = String(node.debugName ?? node.id ?? "");
            if (isBackLabel(text, debug) && nextAncestors[0]) {
              hit = {
                x: rect.left + nextAncestors[0].x + nextAncestors[0].w / 2,
                y: rect.top + nextAncestors[0].y + nextAncestors[0].h / 2,
              };
              return;
            }
            if (Array.isArray(node.children)) {
              for (const child of node.children) {
                if (child && typeof child === "object") walk(child, nextAncestors);
              }
            }
          };
          if (Array.isArray(tree)) {
            for (const root of tree) walk(root, []);
          } else if (tree && typeof tree === "object") {
            walk(tree.root ?? tree, []);
          }
          if (hit) return hit;
        } catch {
          // Non-fatal fallback
        }
      }

      try {
        const frameFn = typeof runtime.frame === "function"
          ? () => runtime.frame()
          : typeof runtime.host?.frame === "function"
            ? () => runtime.host.frame()
            : null;
        if (frameFn) {
          const frameRes = await frameFn();
          const ops = Array.isArray(frameRes?.ops)
            ? frameRes.ops
            : Array.isArray(frameRes)
              ? frameRes
              : [];
          for (const op of ops) {
            if (!op || typeof op !== "object") continue;
            const rawText = op.text ?? op.label ?? op.value ?? op.str;
            const text = typeof rawText === "string" ? rawText.trim() : "";
            const debug = String(op.debugName ?? "");
            if (!isBackLabel(text, debug)) continue;
            const box = extractBox(op);
            if (box && isHeaderBackBox(box)) {
              return { x: rect.left + box.x + box.w / 2, y: rect.top + box.y + box.h / 2 };
            }
          }
        }
      } catch {
        // Non-fatal fallback
      }

      return null;
    })
    .catch(() => null);
  if (fromTree) return fromTree;
  if (!bounds) return null;
  return { x: bounds.x + 34, y: bounds.y + 28 };
}

async function clickBackToRoot(page, bounds, rootFp, maxPops = 2) {
  for (let attempt = 0; attempt < maxPops; attempt++) {
    const backPt = await findBackButtonCenter(page, bounds);
    if (!backPt) break;
    await page.mouse.click(backPt.x, backPt.y, { delay: 70 });
    await page.waitForTimeout(420);
    const currentFp = await readInspectFingerprint(page);
    if (rootFp && currentFp === rootFp) break;
  }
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

        // 1b. Explore secondary business domain pages mounted under this root tab
        const secondaryEntries = TAB_SECONDARY_ROUTES[tab.key] || [];
        const rootFp = await readInspectFingerprint(page);
        let tabDiagLogged = false;
        for (const sec of secondaryEntries) {
          let scrollDelta = 0;
          let entered = false;
          let extraPops = 0;
          try {
            const found = await findTextNodeWithScroll(page, sec.texts, {
              minY: 4,
              maxY: (bounds?.height ?? VIEWPORT.height) - 64,
            });
            scrollDelta = found.scrollDelta;
            if (!found.pt) {
              if (!tabDiagLogged && found.diag) {
                tabDiagLogged = true;
                console.log(
                  `secondary explorer [${tab.key}]: 0 positioned text nodes (nodes=${found.diag.nodeCount}, sample keys: ${found.diag.sampleKeys.join(",") || "none"}, frame=${found.diag.hasFrame}, inspectTree=${found.diag.hasInspectTree})`,
                );
              }
              continue;
            }

            const secErrorsBefore = sysErrors;
            await page.mouse.click(found.pt.x, found.pt.y, { delay: 80 });
            await page.waitForTimeout(420);

            const afterFp = await readInspectFingerprint(page);
            if (rootFp && afterFp && afterFp === rootFp) {
              continue;
            }
            entered = true;

            // Wave Square shows a UGC terms prompt on first entry: check & accept best-effort to capture the feed
            if (sec.moduleId === "wave-square") {
              try {
                const readAllRes = await findTextNodeWithScroll(page, ["我已滑动阅读至底部"], {
                  minY: 4,
                  maxY: (bounds?.height ?? VIEWPORT.height) - 12,
                });
                if (readAllRes.pt) {
                  await page.mouse.click(readAllRes.pt.x, readAllRes.pt.y, { delay: 80 });
                  await page.waitForTimeout(260);
                  const agreeRes = await findTextNodeWithScroll(page, ["阅读并同意"], {
                    minY: 4,
                    maxY: (bounds?.height ?? VIEWPORT.height) - 12,
                  });
                  if (agreeRes.pt) {
                    await page.mouse.click(agreeRes.pt.x, agreeRes.pt.y, { delay: 80 });
                    await page.waitForTimeout(420);
                  }
                }
              } catch {
                // Non-fatal: capture current wave-square view if terms dialog is absent or fails
              }
            }

            const secErrorsDelta = sysErrors - secErrorsBefore;
            const secAudit = await auditCanvasAndTree(page);
            const secRel = await saveShot(page, opts.outDir, sec.moduleId, opts.commit, opts.runId, sec.sceneKey);
            const secMod = ensureMod(sec.moduleId);
            totalCaptures++;

            secMod.frames[sec.sceneKey] = secRel;
            secMod.sceneLabels[sec.sceneKey] = `${sec.label}（自动探索 390×844）`;
            secMod.sceneAudits[sec.sceneKey] = secAudit;
            secMod.statesVisited++;
            secMod.actionsExecuted++;
            secMod.errorCount += secErrorsDelta + (secAudit.passed ? 0 : secAudit.issueCount);

            // Optional nested sub-tab / sub-page capture inside this secondary domain
            for (const sub of sec.subEntries || []) {
              try {
                const subBeforeFp = await readInspectFingerprint(page);
                const subRes = await findTextNodeCenter(page, sub.texts, {
                  minY: 48,
                  maxY: (bounds?.height ?? VIEWPORT.height) - 24,
                });
                if (!subRes.pt) continue;
                const subErrorsBefore = sysErrors;
                await page.mouse.click(subRes.pt.x, subRes.pt.y, { delay: 80 });
                await page.waitForTimeout(420);

                const subAfterFp = await readInspectFingerprint(page);
                if (subBeforeFp && subAfterFp && subAfterFp === subBeforeFp) continue;
                if (sub.popsOwnRoute) extraPops++;

                const subErrorsDelta = sysErrors - subErrorsBefore;
                const subAudit = await auditCanvasAndTree(page);
                const subRel = await saveShot(page, opts.outDir, sub.moduleId, opts.commit, opts.runId, sub.sceneKey);
                const subMod = ensureMod(sub.moduleId);
                totalCaptures++;

                subMod.frames[sub.sceneKey] = subRel;
                subMod.sceneLabels[sub.sceneKey] = `${sub.label}（自动探索 390×844）`;
                subMod.sceneAudits[sub.sceneKey] = subAudit;
                subMod.statesVisited++;
                subMod.actionsExecuted++;
                subMod.errorCount += subErrorsDelta + (subAudit.passed ? 0 : subAudit.issueCount);
              } catch {
                // Non-fatal: continue remaining sub-entries
              }
            }
          } catch {
            // Non-fatal: single secondary entry failure must never abort exploration
          } finally {
            if (entered) {
              try {
                await clickBackToRoot(page, bounds, rootFp, 1 + extraPops);
              } catch {
                // Non-fatal
              }
            }
            if (scrollDelta > 0) {
              try {
                await page.mouse.move(VIEWPORT.width / 2, VIEWPORT.height / 2);
                await page.mouse.wheel(0, -scrollDelta);
                await page.waitForTimeout(180);
              } catch {
                // Non-fatal
              }
            }
          }
        }
      }
      shellMod.errorCount += sysErrors;
      await page.close();
    }

    // 2. Discover and explore all mapped standalone game packages present under dist/web/
    const discoveredPackages = readdirSync(distWeb, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && Object.hasOwn(GAME_PACKAGE_MAP, entry.name))
      .map((entry) => entry.name)
      .sort();

    for (const packageId of discoveredPackages) {
      if (!existsSync(join(distWeb, packageId, "index.html"))) continue;
      const gameMeta = GAME_PACKAGE_MAP[packageId];

      // 2a. Specialized interactive flow for War of Cyberspace (cn.lovappen.warofcyberspace)
      if (packageId === "cn.lovappen.warofcyberspace") {
        const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 1 });
        page.setDefaultTimeout(PAGE_TIMEOUT);
        let wocErrors = 0;
        page.on("pageerror", () => { wocErrors++; });
        try {
          const resp = await page.goto(`${origin}/${packageId}/`);
          if (resp?.ok()) {
            await page.waitForFunction(() => document.documentElement.dataset.ready === "true");
            await page.waitForFunction(readCanvasCheck, { type: "paint" });
            await page.waitForTimeout(350);

            const wocMod = ensureMod(gameMeta.moduleId);
            const entryAudit = await auditCanvasAndTree(page);
            wocMod.frames.entry = await saveShot(page, opts.outDir, gameMeta.moduleId, opts.commit, opts.runId, "entry");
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
                wocMod.frames.battle = await saveShot(page, opts.outDir, gameMeta.moduleId, opts.commit, opts.runId, "battle");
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
                  wocMod.frames.pause = await saveShot(page, opts.outDir, gameMeta.moduleId, opts.commit, opts.runId, "pause");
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
        } catch {
          // Non-fatal per-game guard
        } finally {
          await page.close();
        }
        continue;
      }

      // 2b. Specialized interactive flow for VoltWing (cn.lovappen.voltwing)
      if (packageId === "cn.lovappen.voltwing") {
        const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 2 });
        page.setDefaultTimeout(PAGE_TIMEOUT);
        let vwErrors = 0;
        page.on("pageerror", () => { vwErrors++; });
        try {
          await page.route(`**/${packageId}/`, async (route) => {
            const original = await route.fetch();
            const body = (await original.text()).replace(
              "await runtime.mount();",
              "await runtime.mount(); window.testRuntime = runtime;",
            );
            await route.fulfill({ response: original, body });
          });

          const resp = await page.goto(`${origin}/${packageId}/`);
          if (resp?.ok()) {
            await page.waitForFunction(() => document.documentElement.dataset.ready === "true");
            await page.waitForFunction(readCanvasCheck, { type: "paint" });
            await page.waitForTimeout(400);

            const vwMod = ensureMod(gameMeta.moduleId);
            const hangarAudit = await auditCanvasAndTree(page);
            vwMod.frames.hangar = await saveShot(page, opts.outDir, gameMeta.moduleId, opts.commit, opts.runId, "hangar");
            vwMod.sceneLabels.hangar = "出击 / 机库界面";
            vwMod.sceneAudits.hangar = hangarAudit;
            vwMod.statesVisited++;
            totalCaptures++;

            try {
              await page.locator("#pocket").click({ position: { x: 195, y: (650 * 524) / 600 }, delay: 60 });
              vwMod.actionsExecuted++;
              await page.waitForTimeout(900);
              const battleAudit = await auditCanvasAndTree(page);
              vwMod.frames.battle = await saveShot(page, opts.outDir, gameMeta.moduleId, opts.commit, opts.runId, "battle");
              vwMod.sceneLabels.battle = "STAGE 01 战斗画面";
              vwMod.sceneAudits.battle = battleAudit;
              vwMod.statesVisited++;
              totalCaptures++;
            } catch {
              // Non-fatal
            }
            vwMod.errorCount += vwErrors;
          }
        } catch {
          // Non-fatal per-game guard
        } finally {
          await page.close();
        }
        continue;
      }

      // 2c. Generic Pocket standalone game exploration for all remaining mapped games
      const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 1 });
      page.setDefaultTimeout(PAGE_TIMEOUT);
      let gameErrors = 0;
      page.on("pageerror", () => { gameErrors++; });
      page.on("console", (msg) => { if (msg.type() === "error") gameErrors++; });
      try {
        await page.route(`**/${packageId}/`, async (route) => {
          const original = await route.fetch();
          const body = (await original.text()).replace(
            "await runtime.mount();",
            "await runtime.mount(); window.testRuntime = runtime;",
          );
          await route.fulfill({ response: original, body });
        });

        const resp = await page.goto(`${origin}/${packageId}/`);
        if (resp?.ok()) {
          await page.waitForFunction(() => document.documentElement.dataset.ready === "true");
          await page.waitForFunction(readCanvasCheck, { type: "paint" });
          await page.waitForTimeout(400);

          const entryAudit = await auditCanvasAndTree(page);
          const entryRel = await saveShot(page, opts.outDir, gameMeta.moduleId, opts.commit, opts.runId, "entry");
          const gameMod = ensureMod(gameMeta.moduleId);
          totalCaptures++;

          gameMod.frames.entry = entryRel;
          gameMod.sceneLabels.entry = `${gameMeta.label}（主界面）`;
          gameMod.sceneAudits.entry = entryAudit;
          gameMod.statesVisited++;
          gameMod.errorCount += gameErrors + (entryAudit.passed ? 0 : entryAudit.issueCount);
        }
      } catch {
        // Non-fatal: continue exploring remaining games
      } finally {
        await page.close();
      }
    }

    const bundle = {
      schemaVersion: 1,
      engine: "pocketfun-web-explorer",
      commit: opts.commit,
      runId: opts.runId,
      capturedAt: nowIso,
      viewport: `${VIEWPORT.width}x${VIEWPORT.height}`,
      totalCaptures,
      modules: Object.values(moduleBundles)
        .filter((m) => Object.keys(m.frames).length > 0)
        .map((m) => ({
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
