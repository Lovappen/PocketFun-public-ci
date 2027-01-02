import test from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildModuleQaGate,
  buildOverviewQaGate,
  computeQaSummaryFromAudits,
  computeReadinessGrade,
  enrichPageStateInventory,
  mergeModuleData,
  reconcileArenaSnapshots,
} from "./assemble-site.mjs";
import { formatQaStepSummary } from "./write-qa-summary.mjs";
import { tmpdir } from "node:os";
import { validateLivePagesDataGate } from "./validate-dashboard.mjs";
import { assertPngStageNotBlank, inspectPngStageDetail } from "./png-stage-check.mjs";
import { execFileSync } from "node:child_process";
import {
  WEB_OVERLAY_STATE_KEYS,
  assertPlatformMetricsPresent,
  assertWorkflowRunSuccess,
  buildSnapshotForPlatform,
  buildSyncBanner,
  groupAssetsByRun,
  resolveEnvironmentForPlatform,
  resolveRunnerLabelFromJobs,
  validatePngBuffer,
} from "./sync-arena-compare.mjs";

function snap(id, platform, capturedAt, extra = {}) {
  return {
    id,
    platform,
    capturedAt,
    commit: extra.commit ?? "67573060d2ef",
    runId: extra.runId ?? "52439841948",
    renderer: extra.renderer ?? "Metal GPU",
    gpuAccelerated: extra.gpuAccelerated ?? true,
    environment: extra.environment ?? "GitHub macos-15",
    frames: {
      scene1: `media/arena-3d/${id}-1.png`,
      scene2: `media/arena-3d/${id}-2.png`,
    },
    ...(extra.metrics ? { metrics: extra.metrics } : {}),
  };
}

test("newer baseMod platforms and defaults are not rolled back by stale pages-data", () => {
  const baseMod = {
    id: "arena-3d",
    updatedAt: "2026-12-29T03:30:00Z",
    defaultLeft: "web-67573060",
    defaultRight: "ios-67573060",
    platforms: [
      { platform: "web", name: "Web", status: "ready", latestSnapshotId: "web-67573060" },
      { platform: "ios", name: "iOS", status: "ready", latestSnapshotId: "ios-67573060" },
      { platform: "windows", name: "Windows", status: "ready", latestSnapshotId: "windows-67573060" },
      { platform: "macos", name: "macOS", status: "ready", latestSnapshotId: "macos-67573060" },
    ],
    snapshots: [
      snap("web-67573060", "web", "2026-12-29T03:20:00Z", { renderer: "WebGL2", gpuAccelerated: false }),
      snap("ios-67573060", "ios", "2026-12-29T03:20:00Z", { renderer: "Metal GPU", gpuAccelerated: true }),
      snap("windows-67573060", "windows", "2026-12-29T01:56:45Z", { renderer: "D3D11 GPU", gpuAccelerated: true }),
      snap("macos-67573060", "macos", "2026-12-29T02:39:54Z", { renderer: "Metal GPU", gpuAccelerated: true }),
    ],
  };

  const staleDynMod = {
    id: "arena-3d",
    updatedAt: "2026-12-28T11:20:15Z",
    defaultLeft: "ios-08c8ed39-old",
    defaultRight: "ios-sim-09ffccba",
    platforms: [
      { platform: "ios", name: "iOS", status: "ready", latestSnapshotId: "ios-08c8ed39-old" },
      { platform: "windows", name: "Windows", status: "ready", latestSnapshotId: "windows-aff60fc5-old" },
      { platform: "macos", name: "macOS", status: "ready", latestSnapshotId: "macos-aff60fc5-old" },
    ],
    snapshots: [
      snap("ios-08c8ed39-old", "ios", "2026-12-28T11:20:15Z", { commit: "08c8ed3998ce", renderer: "Metal GPU", gpuAccelerated: true }),
      snap("ios-sim-09ffccba", "ios", "2026-12-25T14:35:06Z", { commit: "09ffccba9b22", renderer: "ThreeRT 软光栅", gpuAccelerated: false }),
      snap("windows-aff60fc5-old", "windows", "2026-12-28T05:49:10Z", { commit: "aff60fc594be", renderer: "DX12 GPU", gpuAccelerated: true }),
      snap("macos-aff60fc5-old", "macos", "2026-12-28T05:49:10Z", { commit: "aff60fc594be", renderer: "Metal GPU", gpuAccelerated: true }),
    ],
  };

  const merged = mergeModuleData(baseMod, staleDynMod);
  reconcileArenaSnapshots(merged);

  const byPlat = Object.fromEntries(merged.platforms.map(p => [p.platform, p]));
  assert.equal(byPlat.windows.latestSnapshotId, "windows-67573060");
  assert.equal(byPlat.windows.renderer, "D3D11 GPU");
  assert.equal(byPlat.macos.latestSnapshotId, "macos-67573060");
  assert.equal(byPlat.ios.latestSnapshotId, "ios-67573060");
  assert.equal(byPlat.web.latestSnapshotId, "web-67573060");
  assert.equal(merged.defaultLeft, "web-67573060");
  assert.equal(merged.defaultRight, "ios-67573060");
});

test("newer dynamic platform snapshot still upgrades older baseMod platform", () => {
  const baseMod = {
    id: "arena-3d",
    updatedAt: "2026-12-28T10:00:00Z",
    defaultLeft: "web-old",
    defaultRight: "ios-old",
    platforms: [
      { platform: "web", name: "Web", status: "ready", latestSnapshotId: "web-old" },
      { platform: "ios", name: "iOS", status: "ready", latestSnapshotId: "ios-old" },
    ],
    snapshots: [
      snap("web-old", "web", "2026-12-28T05:00:00Z", { renderer: "WebGL2", gpuAccelerated: false }),
      snap("ios-old", "ios", "2026-12-28T08:00:00Z", { renderer: "ThreeRT 软光栅", gpuAccelerated: false }),
    ],
  };

  const newerDynMod = {
    id: "arena-3d",
    updatedAt: "2026-12-28T12:00:00Z",
    platforms: [
      { platform: "ios", name: "iOS", status: "ready", latestSnapshotId: "ios-new-metal" },
    ],
    snapshots: [
      snap("ios-new-metal", "ios", "2026-12-28T11:20:15Z", { renderer: "Metal GPU", gpuAccelerated: true }),
    ],
  };

  const merged = mergeModuleData(baseMod, newerDynMod);
  reconcileArenaSnapshots(merged);

  const byPlat = Object.fromEntries(merged.platforms.map(p => [p.platform, p]));
  assert.equal(byPlat.ios.latestSnapshotId, "ios-new-metal");
  assert.equal(byPlat.ios.renderer, "Metal GPU");
  assert.equal(byPlat.web.latestSnapshotId, "web-old");
});

test("reconcileArenaSnapshots breaks same-platform defaultLeft/defaultRight collision", () => {
  const mod = {
    id: "arena-3d",
    defaultLeft: "ios-latest",
    defaultRight: "ios-older",
    platforms: [
      { platform: "web", name: "Web", status: "ready", latestSnapshotId: "web-latest" },
      { platform: "ios", name: "iOS", status: "ready", latestSnapshotId: "ios-latest" },
      { platform: "macos", name: "macOS", status: "ready", latestSnapshotId: "macos-latest" },
    ],
    snapshots: [
      snap("ios-latest", "ios", "2026-12-29T03:00:00Z", { renderer: "Metal GPU", gpuAccelerated: true }),
      snap("macos-latest", "macos", "2026-12-29T02:50:00Z", { renderer: "Metal GPU", gpuAccelerated: true }),
      snap("web-latest", "web", "2026-12-29T02:40:00Z", { renderer: "WebGL2", gpuAccelerated: false }),
      snap("ios-older", "ios", "2026-12-25T14:35:06Z", { renderer: "ThreeRT 软光栅", gpuAccelerated: false }),
    ],
  };

  reconcileArenaSnapshots(mod);
  assert.equal(mod.defaultLeft, "ios-latest");
  assert.equal(mod.defaultRight, "macos-latest");
});

test("enrichPageStateInventory reconciles live frames, clamps pageAlignmentPct, and counts missing P0 states", () => {
  const invMod = {
    funappModule: "tryfun_mine",
    funappPageCount: 3,
    pocketfunPageCount: 5,
    uiParityStatus: "aligned",
    parityGaps: ["demo gap"],
    pages: [
      {
        pageId: "page-a",
        title: "页面 A",
        kind: "secondary_page",
        funappParityTarget: "PageA",
        requiredStates: [
          { stateKey: "state_home", label: "主页态", priority: "p0", currentlyCaptured: true },
          { stateKey: "state_detail", label: "详情态", priority: "p0", currentlyCaptured: false },
          { stateKey: "state_modal", label: "弹窗态", priority: "p1", currentlyCaptured: false },
        ],
      },
    ],
  };

  const liveRes = enrichPageStateInventory(
    invMod,
    [
      {
        id: "web-latest",
        platform: "web",
        capturedAt: "2026-12-29T05:00:00Z",
        commit: "abcdef12",
        frames: { state_home: "media/demo/home.png", state_detail: "media/demo/detail.png" },
      },
    ],
    { hasPagesData: true },
  );

  assert.equal(liveRes.pageAlignmentPct, 100);
  assert.equal(liveRes.requiredStateCount, 3);
  assert.equal(liveRes.capturedStateCount, 2);
  assert.equal(liveRes.missingStateCount, 1);
  assert.equal(liveRes.missingP0Count, 0);
  assert.equal(liveRes.stateCoveragePct, 67);
  assert.deepEqual(liveRes.liveCapturedStates, ["state_home", "state_detail"]);
  assert.equal(liveRes.missingStates.length, 1);
  assert.equal(liveRes.missingStates[0].stateKey, "state_modal");

  const staticRes = enrichPageStateInventory(invMod, [], { hasPagesData: false });
  assert.equal(staticRes.capturedStateCount, 1);
  assert.equal(staticRes.missingP0Count, 1);
  assert.equal(staticRes.liveCapturedStates.length, 0);
});

test("reconcileArenaSnapshots keeps curated 6-platform matrix when additive web-explore overlay exists", () => {
  const baseMod = {
    id: "arena-3d",
    updatedAt: "2026-12-29T03:47:45Z",
    defaultLeft: "web-67573060",
    defaultRight: "ios-08c8ed3998ce-52281729595-1",
    platforms: [
      { platform: "web", name: "Web", status: "ready", latestSnapshotId: "web-67573060" },
      { platform: "ios", name: "iOS", status: "ready", latestSnapshotId: "ios-08c8ed3998ce-52281729595-1" },
    ],
    snapshots: [
      snap("web-67573060", "web", "2026-12-29T03:19:47Z", {
        renderer: "WebGL2",
        gpuAccelerated: false,
        metrics: { host: "web-chromium-swiftshader", fps: 11.81 },
      }),
      snap("ios-08c8ed3998ce-52281729595-1", "ios", "2026-12-28T11:20:15Z", {
        commit: "08c8ed3998ce",
        renderer: "Metal GPU",
        gpuAccelerated: true,
        metrics: { host: "ios-simulator-metal", fps: 8.6 },
      }),
    ],
  };

  const dynMod = {
    id: "arena-3d",
    updatedAt: "2026-12-29T09:00:00Z",
    platforms: [
      { platform: "web", name: "Web", status: "ready", latestSnapshotId: "web-explore-abcdef12-999" },
    ],
    snapshots: [
      {
        id: "web-explore-abcdef12-999",
        platform: "web",
        capturedAt: "2026-12-29T09:00:00Z",
        commit: "abcdef123456",
        runId: "999",
        renderer: "WebGL2",
        gpuAccelerated: false,
        frames: {
          scene1: "media/arena-3d/abcdef123456-999-web-scene1.png",
          scene2: "media/arena-3d/abcdef123456-999-web-scene2.png",
          arena3d_wave_panel: "media/arena-3d/abcdef123456-999-web-arena3d_wave_panel.png",
        },
      },
    ],
  };

  const merged = mergeModuleData(baseMod, dynMod);
  reconcileArenaSnapshots(merged);

  const byPlat = Object.fromEntries(merged.platforms.map(p => [p.platform, p]));
  assert.equal(byPlat.web.latestSnapshotId, "web-67573060");
  assert.equal(byPlat.ios.latestSnapshotId, "ios-08c8ed3998ce-52281729595-1");
  assert.equal(merged.defaultLeft, "web-67573060");
  assert.equal(merged.defaultRight, "ios-08c8ed3998ce-52281729595-1");
  assert.equal(merged.snapshots.some(s => s.id === "web-explore-abcdef12-999"), true);

  // enrichPageStateInventory keeps curated scene1/scene2 while adding web-explore overlay states
  const invArena3d = {
    moduleId: "arena-3d",
    funAppPageCount: 2,
    pocketFunPageCount: 2,
    parityStatus: "aligned",
    pages: [
      {
        pageId: "stage",
        name: "3D Stage",
        parityStatus: "aligned",
        requiredStates: [
          { stateKey: "scene1", priority: "P0", currentlyCaptured: true },
          { stateKey: "scene2", priority: "P0", currentlyCaptured: true },
          { stateKey: "arena3d_wave_panel", priority: "P0", currentlyCaptured: false },
        ],
      },
    ],
  };
  const enriched = enrichPageStateInventory(invArena3d, merged.snapshots, { hasPagesData: true });
  const statesByKey = Object.fromEntries(enriched.pages[0].states.map((s) => [s.stateKey, s]));
  assert.equal(statesByKey.scene1.snapshotId, "web-67573060");
  assert.equal(statesByKey.scene2.snapshotId, "web-67573060");
  assert.equal(statesByKey.arena3d_wave_panel.snapshotId, "web-explore-abcdef12-999");
  assert.equal(enriched.capturedStateCount, 3);
});

test("mergeModuleData preserves arena-2d curated compare defaults alongside web-explore overlays", () => {
  const baseMod = {
    id: "arena-2d",
    updatedAt: "2026-12-28T10:00:00Z",
    defaultLeft: "web-637f49cd",
    defaultRight: "ios-d71ac3ee",
    platforms: [
      { platform: "web", name: "Web", status: "ready", latestSnapshotId: "web-637f49cd" },
      { platform: "ios", name: "iOS", status: "ready", latestSnapshotId: "ios-d71ac3ee" },
    ],
    snapshots: [
      {
        id: "web-637f49cd",
        platform: "web",
        capturedAt: "2026-12-28T10:00:00Z",
        commit: "637f49cd1234",
        metrics: { host: "web-chromium", fps: 60 },
        frames: {
          scene1: "arena2d-compare/images/web-1.png",
          scene2: "arena2d-compare/images/web-2.png",
        },
      },
      {
        id: "ios-d71ac3ee",
        platform: "ios",
        capturedAt: "2026-12-28T09:50:00Z",
        commit: "d71ac3ee5678",
        metrics: { host: "ios-sim", fps: 60 },
        frames: {
          scene1: "arena2d-compare/images/ios-1.png",
          scene2: "arena2d-compare/images/ios-2.png",
        },
      },
    ],
  };

  const dynMod = {
    id: "arena-2d",
    updatedAt: "2026-12-29T11:53:50Z",
    platforms: [
      { platform: "web", name: "Web", status: "ready", latestSnapshotId: "web-explore-abed2b7e-52514249814" },
    ],
    exploration: {
      engine: "pocketfun-web-explorer",
      commit: "abed2b7eb713",
      runId: "52514249814",
      statesVisited: 6,
      captureCount: 6,
      errorCount: 0,
      qaSummary: {
        totalScenes: 6,
        passedScenes: 6,
        failedScenes: 0,
        edgeBleedCount: 0,
        dirtyTextCount: 0,
        narrowOverflowCount: 0,
        qaPassRate: 100,
      },
    },
    snapshots: [
      {
        id: "web-explore-abed2b7e-52514249814",
        platform: "web",
        capturedAt: "2026-12-29T11:53:50Z",
        commit: "abed2b7eb713",
        frames: {
          scene1: "media/arena-2d/abed2b7eb713-52514249814-web-scene1.png",
          scene2: "media/arena-2d/abed2b7eb713-52514249814-web-scene2.png",
          arena2d_control_panel: "media/arena-2d/abed2b7eb713-52514249814-web-arena2d_control_panel.png",
          arena2d_wave_panel: "media/arena-2d/abed2b7eb713-52514249814-web-arena2d_wave_panel.png",
          arena2d_double_click_guide: "media/arena-2d/abed2b7eb713-52514249814-web-arena2d_double_click_guide.png",
          arena2d_exit_overlay: "media/arena-2d/abed2b7eb713-52514249814-web-arena2d_exit_overlay.png",
        },
      },
    ],
  };

  const merged = mergeModuleData(baseMod, dynMod);
  const byPlat = Object.fromEntries(merged.platforms.map((p) => [p.platform, p]));
  assert.equal(byPlat.web.latestSnapshotId, "web-637f49cd");
  assert.equal(byPlat.ios.latestSnapshotId, "ios-d71ac3ee");
  assert.equal(merged.defaultLeft, "web-637f49cd");
  assert.equal(merged.defaultRight, "ios-d71ac3ee");
  assert.equal(merged.snapshots.some((s) => s.id === "web-explore-abed2b7e-52514249814"), true);

  const invArena2d = {
    funappModule: "standalone-game",
    funappPageCount: 4,
    pocketfunPageCount: 4,
    uiParityStatus: "aligned",
    parityGaps: [],
    pages: [
      {
        pageId: "arena2d-stage",
        title: "2D Spine 互动场主舞台",
        kind: "game_screen",
        funappParityTarget: "Arena2DMainStage",
        requiredStates: [
          { stateKey: "scene1", label: "2D 场景 1（待机姿态）", priority: "p0", currentlyCaptured: true },
          { stateKey: "scene2", label: "2D 场景 2（互动触发态）", priority: "p0", currentlyCaptured: true },
        ],
      },
      {
        pageId: "arena2d-overlays",
        title: "2D 互动场控制与引导浮层",
        kind: "game_overlay",
        funappParityTarget: "Arena2DOverlays",
        requiredStates: [
          { stateKey: "arena2d_control_panel", label: "底部手动/自动/随机控制面板", priority: "p0", currentlyCaptured: true },
          { stateKey: "arena2d_wave_panel", label: "波形曲线与轴向滑杆面板", priority: "p0", currentlyCaptured: true },
          { stateKey: "arena2d_double_click_guide", label: "首次双击互动新手引导层", priority: "p1", currentlyCaptured: true },
          { stateKey: "arena2d_exit_overlay", label: "退出确认遮罩层", priority: "p1", currentlyCaptured: true },
        ],
      },
    ],
  };
  const enriched = enrichPageStateInventory(invArena2d, merged.snapshots, { hasPagesData: true });
  const statesByKey = Object.fromEntries(
    enriched.pages.flatMap((p) => p.states).map((s) => [s.stateKey, s]),
  );
  assert.equal(statesByKey.scene1.snapshotId, "web-637f49cd");
  assert.equal(statesByKey.scene2.snapshotId, "web-637f49cd");
  assert.equal(statesByKey.arena2d_control_panel.snapshotId, "web-explore-abed2b7e-52514249814");
  assert.equal(statesByKey.arena2d_wave_panel.snapshotId, "web-explore-abed2b7e-52514249814");
  assert.equal(statesByKey.arena2d_double_click_guide.snapshotId, "web-explore-abed2b7e-52514249814");
  assert.equal(statesByKey.arena2d_exit_overlay.snapshotId, "web-explore-abed2b7e-52514249814");
  assert.equal(enriched.requiredStateCount, 6);
  assert.equal(enriched.capturedStateCount, 6);
  assert.equal(enriched.missingP0Count, 0);
  assert.equal(enriched.stateCoveragePct, 100);

  const qaGate = buildModuleQaGate(merged, enriched, { moduleName: "2D 互动场" });
  assert.equal(qaGate.p0CoveragePct, 100);
  assert.equal(qaGate.stateCoveragePct, 100);
  assert.equal(qaGate.missingP0Count, 0);
  assert.equal(qaGate.visualQaPassRate, 100);
  assert.equal(qaGate.readinessGrade, "A");
});

test("repository page-state-inventory and arena-2d module stay consistent across all 6 required states", () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const inventory = JSON.parse(fs.readFileSync(path.join(repoRoot, "data/page-state-inventory.json"), "utf8"));
  const arena2dMod = JSON.parse(fs.readFileSync(path.join(repoRoot, "data/modules/arena-2d.json"), "utf8"));

  // All 4 top-level summary totals must strictly equal actual sums across all modules
  const allModules = Object.values(inventory.modules);
  const actualFunAppPages = allModules.reduce((acc, m) => acc + Number(m.funappPageCount || 0), 0);
  const actualPocketFunPages = allModules.reduce((acc, m) => acc + Number(m.pocketfunPageCount || 0), 0);
  const actualRequiredStates = allModules
    .flatMap((m) => m.pages || [])
    .flatMap((p) => p.requiredStates || []).length;
  const actualCaptured = allModules
    .flatMap((m) => m.pages || [])
    .flatMap((p) => p.requiredStates || [])
    .filter((s) => s.currentlyCaptured === true).length;
  assert.equal(inventory.summary.totalFunAppPages, actualFunAppPages);
  assert.equal(inventory.summary.totalPocketFunPages, actualPocketFunPages);
  assert.equal(inventory.summary.totalRequiredStates, actualRequiredStates);
  assert.equal(inventory.summary.totalCurrentlyCapturedStates, actualCaptured);

  // Any module with 100% page alignment & 100% captured states must be aligned with zero contradictory parityGaps
  const staleGapRe = /尚未采集|尚未截图|待探索脚本补充/;
  for (const [mid, mod] of Object.entries(inventory.modules)) {
    const modStates = (mod.pages || []).flatMap((p) => p.requiredStates || []);
    const allStatesCaptured = modStates.length > 0 && modStates.every((s) => s.currentlyCaptured === true);
    if (Number(mod.pocketfunPageCount || 0) >= Number(mod.funappPageCount || 0) && allStatesCaptured) {
      assert.equal(mod.uiParityStatus, "aligned", `${mid} has full pages & states and must be aligned`);
      for (const gap of mod.parityGaps || []) {
        assert.doesNotMatch(gap, staleGapRe, `${mid} must not contain stale uncaptured wording in parityGaps`);
      }
    }
    // No module may claim a stateKey is uncaptured in parityGaps when that stateKey is already currentlyCaptured=true
    const capturedKeys = modStates.filter((s) => s.currentlyCaptured === true).map((s) => s.stateKey);
    for (const gap of mod.parityGaps || []) {
      if (staleGapRe.test(gap) || /待探索脚本补采/.test(gap)) {
        for (const ck of capturedKeys) {
          assert.equal(gap.includes(ck), false, `${mid} parityGaps contradicts captured state ${ck}`);
        }
      }
    }
  }

  // All P0 states across T1 6 modules and the 6 newly captured T1 target states must be currentlyCaptured=true
  const t1ModuleIds = ["ai-chat", "tab-profile", "commerce-wallet", "login", "wave-square", "arena-2d"];
  for (const mid of t1ModuleIds) {
    const mod = inventory.modules[mid];
    assert.ok(mod, `T1 module ${mid} must exist in page-state-inventory.json`);
    const p0States = (mod.pages || [])
      .flatMap((p) => p.requiredStates || [])
      .filter((s) => String(s.priority || "").toLowerCase() === "p0");
    assert.ok(p0States.length > 0, `T1 module ${mid} must define P0 states`);
    for (const st of p0States) {
      assert.equal(st.currentlyCaptured, true, `T1 P0 state ${mid}:${st.stateKey} must be currentlyCaptured=true`);
    }
  }
  const requiredNewCaptures = [
    ["ai-chat", "ai_chat_memory_edit"],
    ["ai-chat", "ai_chat_model_select_dialog"],
    ["ai-chat", "ai_chat_wallpaper_preview"],
    ["commerce-wallet", "commerce_coupon_manager"],
    ["tab-profile", "profile_about_us"],
    ["login", "login_sms_code_sent"],
  ];
  for (const [mid, sk] of requiredNewCaptures) {
    const st = (inventory.modules[mid]?.pages || [])
      .flatMap((p) => p.requiredStates || [])
      .find((s) => s.stateKey === sk);
    assert.ok(st, `Expected state ${mid}:${sk} in inventory`);
    assert.equal(st.currentlyCaptured, true, `State ${mid}:${sk} must be currentlyCaptured=true`);
  }

  // Global invariant: every module with uiParityStatus === "aligned" must have 100% of its P0 states captured
  for (const [mid, mod] of Object.entries(inventory.modules)) {
    if (mod.uiParityStatus === "aligned") {
      const p0States = (mod.pages || [])
        .flatMap((p) => p.requiredStates || [])
        .filter((s) => String(s.priority || "").toLowerCase() === "p0");
      for (const st of p0States) {
        assert.equal(
          st.currentlyCaptured,
          true,
          `Aligned module ${mid} has uncaptured P0 state ${st.stateKey}`,
        );
      }
    }
  }

  // T2 gate: all 4 T2 modules must satisfy pocketfunPageCount === funappPageCount with 100% P0 + newly captured states
  const t2ModuleIds = ["scepter-garden", "intelligence-agency", "tab-devices", "remote-interaction"];
  for (const mid of t2ModuleIds) {
    const mod = inventory.modules[mid];
    assert.ok(mod, `T2 module ${mid} must exist in page-state-inventory.json`);
    assert.equal(
      Number(mod.pocketfunPageCount || 0),
      Number(mod.funappPageCount || 0),
      `T2 module ${mid} must satisfy pocketfunPageCount === funappPageCount`,
    );
    assert.equal(mod.uiParityStatus, "aligned", `T2 module ${mid} must have uiParityStatus === "aligned"`);
    assert.deepEqual(mod.parityGaps, [], `T2 module ${mid} must have empty parityGaps`);
    const p0States = (mod.pages || [])
      .flatMap((p) => p.requiredStates || [])
      .filter((s) => String(s.priority || "").toLowerCase() === "p0");
    assert.ok(p0States.length > 0, `T2 module ${mid} must define P0 states`);
    for (const st of p0States) {
      assert.equal(st.currentlyCaptured, true, `T2 P0 state ${mid}:${st.stateKey} must be currentlyCaptured=true`);
    }
  }
  const requiredT2NewCaptures = [
    ["scepter-garden", "scepter_garden_map"],
    ["scepter-garden", "scepter_garden_bedroom"],
    ["intelligence-agency", "intelligence_video_player"],
    ["tab-devices", "devices_ble_scanning"],
    ["tab-devices", "devices_connected_panel"],
    ["remote-interaction", "remote_interaction_join_room"],
    ["remote-interaction", "remote_interaction_invite_dialog"],
    ["remote-interaction", "remote_interaction_active_session"],
    ["remote-interaction", "remote_interaction_summary"],
  ];
  for (const [mid, sk] of requiredT2NewCaptures) {
    const st = (inventory.modules[mid]?.pages || [])
      .flatMap((p) => p.requiredStates || [])
      .find((s) => s.stateKey === sk);
    assert.ok(st, `Expected T2 state ${mid}:${sk} in inventory`);
    assert.equal(st.currentlyCaptured, true, `T2 state ${mid}:${sk} must be currentlyCaptured=true`);
  }

  // T3 gate: all 8/8 T3 modules must be 100% P0 captured and "aligned" with zero parityGaps.
  const t3AlignedModuleIds = [
    "message-center",
    "meta-fire-spark",
    "interactive-story",
    "tab-activity",
    "warofcyberspace",
    "voltwing",
    "game-jump",
    "game-parkour",
  ];
  for (const mid of t3AlignedModuleIds) {
    const mod = inventory.modules[mid];
    assert.ok(mod, `T3 module ${mid} must exist in page-state-inventory.json`);
    assert.equal(
      Number(mod.pocketfunPageCount || 0),
      Number(mod.funappPageCount || 0),
      `T3 module ${mid} must satisfy pocketfunPageCount === funappPageCount`,
    );
    assert.equal(mod.uiParityStatus, "aligned", `T3 module ${mid} must have uiParityStatus === "aligned"`);
    if (mid === "message-center") {
      assert.deepEqual(mod.parityGaps, [], "T3 module message-center must have empty parityGaps");
    }
    const p0States = (mod.pages || [])
      .flatMap((p) => p.requiredStates || [])
      .filter((s) => String(s.priority || "").toLowerCase() === "p0");
    assert.ok(p0States.length > 0, `T3 module ${mid} must define P0 states`);
    for (const st of p0States) {
      assert.equal(st.currentlyCaptured, true, `T3 P0 state ${mid}:${st.stateKey} must be currentlyCaptured=true`);
    }
  }

  const requiredT3NewCaptures = [
    ["message-center", "message_center_inbox"],
    ["message-center", "message_center_system_list"],
    ["message-center", "message_center_detail"],
    ["message-center", "message_center_empty_inbox"],
    ["meta-fire-spark", "meta_fire_spark_detail"],
    ["meta-fire-spark", "meta_fire_spark_quick_sort"],
    ["meta-fire-spark", "meta_fire_spark_bottom_panel"],
    ["interactive-story", "ending"],
    ["tab-activity", "events_noah_channel"],
    ["warofcyberspace", "result"],
    ["voltwing", "result"],
    ["game-jump", "gameover"],
    ["game-jump", "charging"],
    ["game-parkour", "pause"],
    ["game-parkour", "combo_sprint"],
  ];
  for (const [mid, sk] of requiredT3NewCaptures) {
    const st = (inventory.modules[mid]?.pages || [])
      .flatMap((p) => p.requiredStates || [])
      .find((s) => s.stateKey === sk);
    assert.ok(st, `Expected T3 state ${mid}:${sk} in inventory`);
    assert.equal(st.currentlyCaptured, true, `T3 state ${mid}:${sk} must be currentlyCaptured=true`);
  }

  // T4 gate: all 12/12 T4 modules (16 parity pages + 22 P1 states) must be "aligned" with zero parityGaps and 100% states captured.
  const t4AlignedModuleIds = [
    "metaroom",
    "universal-controller",
    "character-summon",
    "power-rank",
    "cosmetic-mall",
    "meta-archive",
    "tab-square",
    "tab-universe",
    "app-shell",
    "ncj-control",
    "syncdo",
    "tab-activity",
  ];
  for (const mid of t4AlignedModuleIds) {
    const mod = inventory.modules[mid];
    assert.ok(mod, `T4 module ${mid} must exist in page-state-inventory.json`);
    assert.ok(
      Number(mod.pocketfunPageCount || 0) >= Number(mod.funappPageCount || 0),
      `T4 module ${mid} must satisfy pocketfunPageCount >= funappPageCount`,
    );
    assert.equal(mod.uiParityStatus, "aligned", `T4 module ${mid} must have uiParityStatus === "aligned"`);
    assert.deepEqual(mod.parityGaps, [], `T4 module ${mid} must have empty parityGaps`);
    const allStates = (mod.pages || []).flatMap((p) => p.requiredStates || []);
    assert.ok(allStates.length > 0, `T4 module ${mid} must define required states`);
    for (const st of allStates) {
      assert.equal(st.currentlyCaptured, true, `T4 state ${mid}:${st.stateKey} must be currentlyCaptured=true`);
    }
  }
  const requiredT4NewCaptures = [
    ["metaroom", "device_selection"],
    ["universal-controller", "universal_controller_device_disconnected"],
    ["universal-controller", "universal_controller_motion_shake"],
    ["character-summon", "character_summon_owned_filter"],
    ["character-summon", "character_summon_activation_modal"],
    ["power-rank", "power_rank_weekly_history"],
    ["power-rank", "power_rank_share_card"],
    ["cosmetic-mall", "cosmetic_mall_scene_preview"],
    ["cosmetic-mall", "cosmetic_mall_unlock_popup"],
    ["meta-archive", "meta_archive_memory_detail"],
    ["meta-archive", "meta_archive_empty_history"],
    ["tab-square", "square_empty_state"],
    ["tab-universe", "universe_category_filter"],
    ["tab-universe", "universe_fullscreen_gesture"],
    ["tab-universe", "universe_ai_entry_card"],
    ["app-shell", "device_status_bar_connected"],
    ["ncj-control", "channel_sync_mode"],
    ["syncdo", "syncdo_telemetry_deck_connected"],
    ["syncdo", "syncdo_motion_overlay_active"],
    ["syncdo", "syncdo_safety_guard_modal"],
    ["tab-activity", "events_empty_state"],
    ["tab-activity", "events_h5_bridge_loading"],
  ];
  for (const [mid, sk] of requiredT4NewCaptures) {
    const st = (inventory.modules[mid]?.pages || [])
      .flatMap((p) => p.requiredStates || [])
      .find((s) => s.stateKey === sk);
    assert.ok(st, `Expected T4 state ${mid}:${sk} in inventory`);
    assert.equal(st.currentlyCaptured, true, `T4 state ${mid}:${sk} must be currentlyCaptured=true`);
  }

  const arena2dInv = inventory.modules["arena-2d"];
  assert.ok(arena2dInv, "arena-2d must exist in page-state-inventory.json");
  assert.equal(arena2dInv.uiParityStatus, "aligned");
  assert.deepEqual(arena2dInv.parityGaps, []);

  const expectedStates = [
    "scene1",
    "scene2",
    "arena2d_control_panel",
    "arena2d_wave_panel",
    "arena2d_double_click_guide",
    "arena2d_exit_overlay",
  ];
  const states = arena2dInv.pages.flatMap((p) => p.requiredStates || []);
  assert.deepEqual(states.map((s) => s.stateKey), expectedStates);
  for (const st of states) {
    assert.equal(st.currentlyCaptured, true, `arena-2d state ${st.stateKey} should be currentlyCaptured=true`);
    assert.ok(arena2dMod.sceneLabels?.[st.stateKey], `arena-2d.json sceneLabels must include ${st.stateKey}`);
  }
});

test("computeReadinessGrade enforces deterministic A/B/C/D thresholds across coverage, parity, and visual QA", () => {
  assert.equal(
    computeReadinessGrade({
      p0CoveragePct: 100,
      stateCoveragePct: 90,
      pageAlignmentPct: 95,
      visualQaPassRate: 100,
      uiParityStatus: "aligned",
      errorCount: 0,
    }),
    "A",
  );
  // Partial parity caps at B even with 100% coverage & zero defects
  assert.equal(
    computeReadinessGrade({
      p0CoveragePct: 100,
      stateCoveragePct: 100,
      pageAlignmentPct: 100,
      visualQaPassRate: 100,
      uiParityStatus: "partial",
      errorCount: 0,
    }),
    "B",
  );
  // Non-zero errorCount prevents A grade
  assert.equal(
    computeReadinessGrade({
      p0CoveragePct: 100,
      stateCoveragePct: 95,
      pageAlignmentPct: 100,
      visualQaPassRate: 100,
      uiParityStatus: "aligned",
      errorCount: 1,
    }),
    "B",
  );
  // Wireframe parity cannot reach B
  assert.equal(
    computeReadinessGrade({
      p0CoveragePct: 85,
      stateCoveragePct: 75,
      pageAlignmentPct: 80,
      visualQaPassRate: 100,
      uiParityStatus: "wireframe",
      errorCount: 0,
    }),
    "C",
  );
  // Severe visual QA failure drops directly to D
  assert.equal(
    computeReadinessGrade({
      p0CoveragePct: 100,
      stateCoveragePct: 100,
      pageAlignmentPct: 100,
      visualQaPassRate: 40,
      uiParityStatus: "aligned",
      errorCount: 3,
    }),
    "D",
  );
  // Low coverage with no audits yet yields D
  assert.equal(
    computeReadinessGrade({
      p0CoveragePct: 20,
      stateCoveragePct: 25,
      pageAlignmentPct: 50,
      visualQaPassRate: null,
      uiParityStatus: "partial",
      errorCount: 0,
    }),
    "D",
  );
});

test("buildModuleQaGate and buildOverviewQaGate aggregate qaSummary, missingP0Report priority, and null visualQaPassRate", () => {
  const mkInv = (funappPages, pfPages, parity, states) => ({
    funappModule: "demo",
    funappPageCount: funappPages,
    pocketfunPageCount: pfPages,
    uiParityStatus: parity,
    parityGaps: [],
    pages: [
      {
        pageId: "main-page",
        title: "主页面",
        kind: "root_tab",
        funappParityTarget: "MainPage",
        requiredStates: states,
      },
    ],
  });

  // Module 1: app-tab with 1 missing P0 and explicit exploration.qaSummary
  const tabPsi = enrichPageStateInventory(
    mkInv(4, 4, "partial", [
      { stateKey: "tab_home", label: "首页态", priority: "p0", currentlyCaptured: true },
      { stateKey: "tab_sheet", label: "抽屉态", priority: "p0", currentlyCaptured: false },
    ]),
    [
      {
        id: "web-explore-aaa11111-1",
        platform: "web",
        frames: { tab_home: "media/tab-devices/tab_home.png" },
      },
    ],
    { hasPagesData: true },
  );
  const tabMod = {
    id: "tab-devices",
    title: "设备 Tab",
    exploration: {
      errorCount: 1,
      qaSummary: {
        totalScenes: 2,
        passedScenes: 1,
        failedScenes: 1,
        edgeBleedCount: 1,
        dirtyTextCount: 0,
        narrowOverflowCount: 0,
        qaPassRate: 50,
      },
    },
    snapshots: [],
  };
  const tabQa = buildModuleQaGate(tabMod, tabPsi, { moduleName: "设备 Tab" });
  assert.equal(tabQa.p0CoveragePct, 50);
  assert.equal(tabQa.visualQaPassRate, 50);
  assert.equal(tabQa.edgeBleedCount, 1);
  assert.equal(tabQa.readinessGrade, "C");
  assert.deepEqual(tabQa.missingP0Report, [
    {
      moduleId: "tab-devices",
      moduleName: "设备 Tab",
      pageId: "main-page",
      pageName: "主页面",
      stateKey: "tab_sheet",
      label: "抽屉态",
    },
  ]);

  // Module 2: game with 2 missing P0 and snapshot-level sceneAudits fallback (no exploration.qaSummary)
  const gamePsi = enrichPageStateInventory(
    mkInv(2, 2, "aligned", [
      { stateKey: "entry", label: "入口态", priority: "p0", currentlyCaptured: true },
      { stateKey: "pause", label: "暂停态", priority: "p0", currentlyCaptured: false },
      { stateKey: "result", label: "结算态", priority: "p0", currentlyCaptured: false },
    ]),
    [
      {
        id: "web-explore-bbb22222-2",
        platform: "web",
        frames: { entry: "media/game-jump/entry.png" },
        sceneAudits: {
          entry: {
            painted: true,
            dirtyCount: 0,
            nodeCount: 42,
            edgeBleedDetected: false,
            narrowViewportSafe: true,
            passed: true,
            issueCount: 0,
          },
        },
      },
    ],
    { hasPagesData: true },
  );
  const gameMod = {
    id: "game-jump",
    title: "元力跳一跳",
    snapshots: [
      {
        id: "web-explore-bbb22222-2",
        sceneAudits: {
          entry: {
            painted: true,
            dirtyCount: 0,
            nodeCount: 42,
            edgeBleedDetected: false,
            narrowViewportSafe: true,
            passed: true,
            issueCount: 0,
          },
        },
      },
    ],
  };
  const gameQa = buildModuleQaGate(gameMod, gamePsi, { moduleName: "元力跳一跳" });
  assert.equal(gameQa.auditedScenes, 1);
  assert.equal(gameQa.visualQaPassRate, 100);
  assert.equal(gameQa.missingP0Count, 2);

  // Module 3: aligned game with 100% coverage & zero audits -> visualQaPassRate === null, grade A
  const readyPsi = enrichPageStateInventory(
    mkInv(2, 2, "aligned", [
      { stateKey: "scene1", label: "场景 1", priority: "p0", currentlyCaptured: true },
    ]),
    [{ id: "web-67573060", platform: "web", frames: { scene1: "media/arena-3d/s1.png" } }],
    { hasPagesData: true },
  );
  const readyQa = buildModuleQaGate({ id: "arena-3d", title: "3D 互动场", snapshots: [] }, readyPsi);
  assert.equal(readyQa.visualQaPassRate, null);
  assert.equal(readyQa.readinessGrade, "A");

  // Overview aggregation prioritizes app-tab before game in missingP0Report
  const ovQa = buildOverviewQaGate([
    { id: "game-jump", category: "game", pageStateInventory: gamePsi, qaGate: gameQa },
    { id: "tab-devices", category: "app-tab", pageStateInventory: tabPsi, qaGate: tabQa },
    { id: "arena-3d", category: "game", pageStateInventory: readyPsi, qaGate: readyQa },
  ]);
  assert.equal(ovQa.p0RequiredCount, 6);
  assert.equal(ovQa.p0CapturedCount, 3);
  assert.equal(ovQa.missingP0Count, 3);
  assert.equal(ovQa.p0CoveragePct, 50);
  assert.equal(ovQa.auditedScenes, 3);
  assert.equal(ovQa.passedScenes, 2);
  assert.equal(ovQa.visualQaPassRate, 67);
  assert.equal(ovQa.edgeBleedCount, 1);
  assert.deepEqual(ovQa.gradeBreakdown, { A: 1, B: 0, C: 1, D: 1 });
  assert.deepEqual(
    ovQa.missingP0Report.map((r) => `${r.moduleId}:${r.stateKey}`),
    ["tab-devices:tab_sheet", "game-jump:pause", "game-jump:result"],
  );

  // Sanitized GitHub step summary emits clean markdown with zero leaks
  const md = formatQaStepSummary({
    summary: { totalPocketFunPages: 8, totalFunAppPages: 8, totalCapturedStates: 3, totalRequiredStates: 6 },
    qaGate: ovQa,
  });
  assert.match(md, /PocketFun Acceptance QA Gate Summary/);
  assert.match(md, /tab-devices/);
  assert.doesNotMatch(md, /\/Users\/|\/Volumes\/|ghp_|Bearer /);
});

test("computeQaSummaryFromAudits counts dirty text, edge bleed, and narrow viewport overflow", () => {
  const sum = computeQaSummaryFromAudits({
    s1: { painted: true, dirtyCount: 0, nodeCount: 10, edgeBleedDetected: false, narrowViewportSafe: true, passed: true, issueCount: 0 },
    s2: { painted: true, dirtyCount: 2, nodeCount: 12, edgeBleedDetected: true, narrowViewportSafe: false, passed: false, issueCount: 4 },
  });
  assert.deepEqual(sum, {
    totalScenes: 2,
    passedScenes: 1,
    failedScenes: 1,
    edgeBleedCount: 1,
    dirtyTextCount: 2,
    narrowOverflowCount: 1,
    qaPassRate: 50,
  });
});

function makeSyntheticRgbaPng(width, height, pixelFn) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4);
    return Buffer.concat([len, Buffer.from(type, "ascii"), data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = 1 + width * 4;
  const raw = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0;
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = pixelFn(x, y);
      const p = rowStart + 1 + x * 4;
      raw[p] = r;
      raw[p + 1] = g;
      raw[p + 2] = b;
      raw[p + 3] = a;
    }
  }
  const idat = deflateSync(raw);
  return Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", Buffer.alloc(0))]);
}

test("sync-arena-compare rejects failed or incomplete workflow runs and missing metrics", () => {
  assert.throws(
    () => assertWorkflowRunSuccess({ status: "completed", conclusion: "failure" }, "52655469002"),
    /Refusing to sync workflow run 52655469002/,
  );
  assert.throws(
    () => assertWorkflowRunSuccess({ status: "in_progress", conclusion: null }, "52667171532"),
    /expected completed\/success/,
  );
  assert.doesNotThrow(() =>
    assertWorkflowRunSuccess({ status: "completed", conclusion: "success" }, "52667171532"),
  );

  assert.throws(
    () => assertPlatformMetricsPresent(null, "ios", "52655469002"),
    /Missing whitelisted metrics JSON/,
  );
  assert.doesNotThrow(() =>
    assertPlatformMetricsPresent({ id: 1, name: "ios-metrics.json" }, "ios", "52667171532"),
  );
});

test("PNG stage check rejects solid-color blank 3D viewport and accepts rendered 3D scene", () => {
  const blankStagePng = makeSyntheticRgbaPng(120, 240, (x, y) => {
    if (y >= 48 && y < 144) return [63, 46, 70, 255];
    return [(x * 7) & 0xff, (y * 5) & 0xff, 200, 255];
  });
  const blankDetail = inspectPngStageDetail(blankStagePng, "blank-ios.png");
  assert.equal(blankDetail.uniqueColors, 1);
  assert.throws(() => assertPngStageNotBlank(blankStagePng, "blank-ios.png"), /Blank or solid-color 3D stage/);
  assert.throws(() => validatePngBuffer(blankStagePng, "blank-ios.png"), /Blank or solid-color 3D stage/);

  const renderedStagePng = makeSyntheticRgbaPng(120, 240, (x, y) => [
    (x * 2) & 0xff,
    (y * 3) & 0xff,
    ((x + y) * 5) & 0xff,
    255,
  ]);
  const renderedDetail = validatePngBuffer(renderedStagePng, "rendered-ios.png");
  assert.deepEqual(renderedDetail, { width: 120, height: 240 });
});

test("sync-arena-compare dynamically resolves Web runner environment from workflow jobs", () => {
  const jobsMac26 = [
    { name: "prepare", labels: ["ubuntu-24.04"] },
    { name: "arena (web, macos-26)", labels: ["macos-26"] },
    { name: "arena (ios, macos-15)", labels: ["macos-15"] },
  ];
  assert.equal(resolveRunnerLabelFromJobs(jobsMac26, "web"), "macos-26");
  assert.equal(
    resolveEnvironmentForPlatform("web", "GitHub ubuntu-24.04 · Chromium SwiftShader", "macos-26"),
    "GitHub macos-26 · Chromium SwiftShader",
  );
  assert.equal(
    resolveEnvironmentForPlatform("web", "GitHub ubuntu-24.04 · Chromium SwiftShader", "ubuntu-24.04"),
    "GitHub ubuntu-24.04 · Chromium SwiftShader",
  );

  const jobsGuestCheck = [{ name: "check", labels: ["macos-15"] }];
  assert.equal(resolveRunnerLabelFromJobs(jobsGuestCheck, "web"), "macos-15");

  const snapMac26 = buildSnapshotForPlatform({
    platform: "web",
    target: { sha12: "815f1d98683b", runId: "52667171532", createdAt: "2026-12-30T03:00:00Z" },
    metrics: { host: "web-chromium-swiftshader", fps: 12.5, renderWidth: 390, renderHeight: 780 },
    dims: { width: 390, height: 780 },
    png1Asset: { name: "815f1d98683b-52667171532-1-web-1.png" },
    png2Asset: { name: "815f1d98683b-52667171532-1-web-2.png" },
    runnerLabel: resolveRunnerLabelFromJobs(jobsMac26, "web"),
  });
  assert.equal(snapMac26.environment, "GitHub macos-26 · Chromium SwiftShader");
});

test("validateLivePagesDataGate rejects intra-module duplicate SHA-256 screenshots and missing live captures", () => {
  const tmpSite = fs.mkdtempSync(path.join(tmpdir(), "pf-live-gate-"));
  try {
    fs.mkdirSync(path.join(tmpSite, "data/modules"), { recursive: true });
    fs.mkdirSync(path.join(tmpSite, "media/power-rank"), { recursive: true });
    const imgA = makeSyntheticRgbaPng(40, 40, (x, y) => [x * 5, y * 5, 120, 255]);
    const imgB = makeSyntheticRgbaPng(40, 40, (x, y) => [200 - x * 3, y * 4, 80, 255]);
    fs.writeFileSync(path.join(tmpSite, "media/power-rank/state-a.png"), imgA);
    fs.writeFileSync(path.join(tmpSite, "media/power-rank/state-a-dup.png"), imgA);
    fs.writeFileSync(path.join(tmpSite, "media/power-rank/state-b.png"), imgB);

    const registry = { modules: [{ id: "power-rank", hasUi: true }] };
    const overview = { pageStateSummary: { capturedStates: 2, requiredStates: 2 } };

    // 1. Duplicate SHA-256 across different stateKeys -> must throw
    fs.writeFileSync(
      path.join(tmpSite, "data/modules/power-rank.json"),
      JSON.stringify({
        id: "power-rank",
        pageStateInventory: {
          missingP0Count: 0,
          readinessGrade: "A",
          pages: [
            {
              pageId: "rank",
              states: [
                { stateKey: "power_rank_privacy_settings", currentlyCaptured: true, liveCaptured: true, image: "media/power-rank/state-a.png" },
                { stateKey: "power_rank_weekly_history", currentlyCaptured: true, liveCaptured: true, image: "media/power-rank/state-a-dup.png" },
              ],
            },
          ],
        },
      }),
    );
    assert.throws(
      () => validateLivePagesDataGate(tmpSite, registry, overview),
      /Intra-module duplicate screenshots detected/,
    );

    // 2. Claimed captured=true but liveCaptured=false -> must throw
    fs.writeFileSync(
      path.join(tmpSite, "data/modules/power-rank.json"),
      JSON.stringify({
        id: "power-rank",
        pageStateInventory: {
          missingP0Count: 1,
          readinessGrade: "C",
          pages: [
            {
              pageId: "rank",
              states: [
                { stateKey: "power_rank_privacy_settings", priority: "p0", captured: true, liveCaptured: true, image: "media/power-rank/state-a.png" },
                { stateKey: "power_rank_weekly_history", priority: "p1", captured: true, liveCaptured: false, image: null },
              ],
            },
          ],
        },
      }),
    );
    assert.throws(
      () => validateLivePagesDataGate(tmpSite, registry, overview),
      /Inventory\/pages-data alignment mismatch/,
    );

    // 2b. Latest snapshot missing a P0 state (masked by historical snapshot) -> must throw
    fs.writeFileSync(
      path.join(tmpSite, "data/modules/power-rank.json"),
      JSON.stringify({
        id: "power-rank",
        snapshots: [
          { id: "snap-latest", frames: { power_rank_weekly_history: "media/power-rank/state-b.png" } },
        ],
        pageStateInventory: {
          missingP0Count: 0,
          readinessGrade: "A",
          pages: [
            {
              pageId: "rank",
              states: [
                { stateKey: "power_rank_privacy_settings", priority: "p0", captured: true, liveCaptured: true, image: "media/power-rank/state-a.png" },
                { stateKey: "power_rank_weekly_history", priority: "p1", captured: true, liveCaptured: true, image: "media/power-rank/state-b.png" },
              ],
            },
          ],
        },
      }),
    );
    assert.throws(
      () => validateLivePagesDataGate(tmpSite, registry, overview),
      /missing P0 captures in latest snapshot/,
    );

    // 3. Distinct images, 0 missing P0, and latest snapshot complete -> passes
    fs.writeFileSync(
      path.join(tmpSite, "data/modules/power-rank.json"),
      JSON.stringify({
        id: "power-rank",
        snapshots: [
          {
            id: "snap-latest",
            frames: {
              power_rank_privacy_settings: "media/power-rank/state-a.png",
              power_rank_weekly_history: "media/power-rank/state-b.png",
            },
          },
        ],
        pageStateInventory: {
          missingP0Count: 0,
          readinessGrade: "A",
          pages: [
            {
              pageId: "rank",
              states: [
                { stateKey: "power_rank_privacy_settings", priority: "p0", captured: true, liveCaptured: true, image: "media/power-rank/state-a.png" },
                { stateKey: "power_rank_weekly_history", priority: "p1", captured: true, liveCaptured: true, image: "media/power-rank/state-b.png" },
              ],
            },
          ],
        },
      }),
    );
    assert.doesNotThrow(() => validateLivePagesDataGate(tmpSite, registry, overview));
  } finally {
    fs.rmSync(tmpSite, { recursive: true, force: true });
  }
});

test("sync-arena-compare parses and attaches all 4 Web UI overlay states", () => {
  const sha12 = "8b759e6e54f0";
  const runId = "53166914564";
  const assets = [
    { id: 1, name: `${sha12}-${runId}-1-web-1.png`, created_at: "2027-01-01T16:38:48Z" },
    { id: 2, name: `${sha12}-${runId}-1-web-2.png`, created_at: "2027-01-01T16:38:50Z" },
    { id: 3, name: `${sha12}-${runId}-1-web-metrics.json`, created_at: "2027-01-01T16:39:00Z" },
    ...WEB_OVERLAY_STATE_KEYS.map((key, idx) => ({
      id: 10 + idx,
      name: `${sha12}-${runId}-1-web-${key}.png`,
      created_at: "2027-01-01T16:38:55Z",
    })),
  ];
  const groups = groupAssetsByRun(assets);
  const group = groups.get(runId);
  assert.ok(group, "expected run group");
  const overlayAssets = {};
  for (const key of WEB_OVERLAY_STATE_KEYS) {
    overlayAssets[key] = group.files.get(`web-${key}.png`);
    assert.ok(overlayAssets[key], `expected grouped asset for web-${key}.png`);
  }
  const snapshot = buildSnapshotForPlatform({
    platform: "web",
    target: group,
    metrics: { host: "web-chromium-swiftshader", fps: 8.2, renderWidth: 390, renderHeight: 444 },
    dims: { width: 390, height: 444 },
    png1Asset: group.files.get("web-1.png"),
    png2Asset: group.files.get("web-2.png"),
    overlayAssets,
    runnerLabel: "ubuntu-24.04",
  });
  assert.equal(snapshot.id, "web-8b759e6e");
  assert.match(snapshot.label, /含4浮层/);
  for (const key of ["scene1", "scene2", ...WEB_OVERLAY_STATE_KEYS]) {
    assert.ok(snapshot.frames[key], `expected frame ${key}`);
  }
});

test("repository page-state-inventory and arena-3d module stay consistent across all 6 required states", () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const inventory = JSON.parse(fs.readFileSync(path.join(repoRoot, "data/page-state-inventory.json"), "utf8"));
  const arena3dMod = JSON.parse(fs.readFileSync(path.join(repoRoot, "data/modules/arena-3d.json"), "utf8"));
  const arena3dInv = inventory.modules["arena-3d"];
  assert.ok(arena3dInv, "arena-3d entry must exist in page-state-inventory.json");
  assert.equal(arena3dInv.uiParityStatus, "aligned");
  assert.deepEqual(arena3dInv.parityGaps, []);

  const enriched = enrichPageStateInventory(arena3dInv, arena3dMod.snapshots);
  assert.equal(enriched.requiredStateCount, 6);
  assert.equal(enriched.capturedStateCount, 6);
  assert.equal(enriched.missingStateCount, 0);
  assert.equal(enriched.missingP0Count, 0);
  assert.equal(enriched.stateCoveragePct, 100);
  assert.equal(enriched.liveCapturedStates.length, 6);
});

test("mergeModuleData preserves arena-3d baseMod.summary when baseMod is newer than dynMod", () => {
  const baseMod = {
    id: "arena-3d",
    updatedAt: "2027-01-01T17:03:23Z",
    summary: "里程碑 3（8b759e6e）已通过 CARBON R3 审查与公开 CI 验收。",
    description: "静态默认描述不应覆盖新版 summary",
    platforms: [],
    snapshots: [],
  };
  const staleDynMod = {
    id: "arena-3d",
    updatedAt: "2026-12-29T03:47:45Z",
    summary: "旧版 dynMod 摘要",
    platforms: [],
    snapshots: [],
  };
  const merged = mergeModuleData(baseMod, staleDynMod);
  assert.equal(merged.summary, baseMod.summary);

  const noDyn = mergeModuleData(baseMod, null);
  assert.equal(noDyn.summary, baseMod.summary);

  const emptySummaryBase = { ...baseMod, summary: "   " };
  assert.equal(mergeModuleData(emptySummaryBase, staleDynMod).summary, baseMod.description);

  const newerDynMod = { ...staleDynMod, updatedAt: "2027-01-02T00:00:00Z", summary: "更新版 dynMod 摘要" };
  assert.equal(mergeModuleData(baseMod, newerDynMod).summary, newerDynMod.summary);
});

test("buildSyncBanner groups mixed-commit platforms accurately and collapses unified commits", () => {
  const mixedCatalog = [
    { platform: "web", name: "Web", status: "ready", statusLabel: "已采集", commit: "8b759e6e54f0", runId: "53169744656" },
    { platform: "ios", name: "iOS", status: "ready", statusLabel: "已采集", commit: "e4c4e6c56fc0", runId: "52739353643" },
    { platform: "macos", name: "macOS", status: "ready", statusLabel: "已采集", commit: "e4c4e6c56fc0", runId: "52736449911" },
    { platform: "ohos", name: "OHOS", status: "pending", statusLabel: "待接入", commit: null, runId: null },
  ];
  const mixedBanner = buildSyncBanner(mixedCatalog, { latestCommit: "8b759e6e54f0", latestRunId: "53169744656" });
  assert.match(mixedBanner, /Web（提交 8b759e6e · Run 53169744656）/);
  assert.match(mixedBanner, /iOS \/ macOS（提交 e4c4e6c5 · Run 52739353643\/52736449911）/);
  assert.match(mixedBanner, /OHOS：待接入/);

  const unifiedCatalog = [
    { platform: "web", name: "Web", status: "ready", statusLabel: "已采集", commit: "8b759e6e54f0", runId: "53169744656" },
    { platform: "ios", name: "iOS", status: "ready", statusLabel: "已采集", commit: "8b759e6e54f0", runId: "53166914564" },
    { platform: "ohos", name: "OHOS", status: "pending", statusLabel: "待接入", commit: null, runId: null },
  ];
  const unifiedBanner = buildSyncBanner(unifiedCatalog, { latestCommit: "8b759e6e54f0", latestRunId: "53166914564" });
  assert.match(unifiedBanner, /已同步 Web \/ iOS 实图与白名单指标（提交 8b759e6e · Run 53169744656 \/ 53166914564）/);
});

test("validateLivePagesDataGate rejects arena-3d latest web snapshot missing P1 overlay states", () => {
  const tmpSite = fs.mkdtempSync(path.join(tmpdir(), "pf-arena3d-p1-gate-"));
  try {
    fs.mkdirSync(path.join(tmpSite, "data/modules"), { recursive: true });
    fs.mkdirSync(path.join(tmpSite, "media/arena-3d"), { recursive: true });
    const states = ["scene1", "scene2", ...WEB_OVERLAY_STATE_KEYS];
    states.forEach((sk, idx) => {
      const png = makeSyntheticRgbaPng(40, 40, (x, y) => [(x * (idx + 2)) & 0xff, (y * 5) & 0xff, (idx * 37) & 0xff, 255]);
      fs.writeFileSync(path.join(tmpSite, `media/arena-3d/${sk}.png`), png);
    });
    const registry = { modules: [{ id: "arena-3d", hasUi: true }] };
    const overview = { pageStateSummary: { capturedStates: 6, requiredStates: 6 } };
    const fullFrames = Object.fromEntries(states.map((sk) => [sk, `media/arena-3d/${sk}.png`]));
    const missingP1Frames = {
      scene1: "media/arena-3d/scene1.png",
      scene2: "media/arena-3d/scene2.png",
      arena3d_wave_panel: "media/arena-3d/arena3d_wave_panel.png",
    };
    const psi = {
      missingP0Count: 0,
      readinessGrade: "A",
      pages: [
        {
          pageId: "arena3d-stage",
          states: states.map((sk) => ({
            stateKey: sk,
            priority: sk === "scene1" || sk === "scene2" || sk === "arena3d_wave_panel" ? "p0" : "p1",
            captured: true,
            liveCaptured: true,
            image: `media/arena-3d/${sk}.png`,
          })),
        },
      ],
    };

    fs.writeFileSync(
      path.join(tmpSite, "data/modules/arena-3d.json"),
      JSON.stringify({
        id: "arena-3d",
        snapshots: [
          { id: "web-latest", platform: "web", frames: missingP1Frames },
          { id: "web-old", platform: "web", frames: fullFrames },
        ],
        pageStateInventory: psi,
      }),
    );
    assert.throws(
      () => validateLivePagesDataGate(tmpSite, registry, overview),
      /arena-3d missing required captures in latest web snapshot/,
    );

    fs.writeFileSync(
      path.join(tmpSite, "data/modules/arena-3d.json"),
      JSON.stringify({
        id: "arena-3d",
        snapshots: [{ id: "web-latest", platform: "web", frames: fullFrames }],
        pageStateInventory: psi,
      }),
    );
    assert.doesNotThrow(() => validateLivePagesDataGate(tmpSite, registry, overview));
  } finally {
    fs.rmSync(tmpSite, { recursive: true, force: true });
  }
});

test("validate-dashboard enforces assertPngStageNotBlank on arena-3d overlay PNG frames", () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const tmpSite = fs.mkdtempSync(path.join(tmpdir(), "pf-arena3d-blank-overlay-"));
  try {
    fs.mkdirSync(path.join(tmpSite, "data/modules"), { recursive: true });
    fs.mkdirSync(path.join(tmpSite, "games/arena-3d"), { recursive: true });
    fs.mkdirSync(path.join(tmpSite, "media/arena-3d"), { recursive: true });
    fs.writeFileSync(path.join(tmpSite, "index.html"), "<!doctype html><html></html>");
    fs.writeFileSync(path.join(tmpSite, "games/arena-3d/index.html"), "<!doctype html><html></html>");
    const good1 = makeSyntheticRgbaPng(120, 240, (x, y) => [(x * 2) & 0xff, (y * 3) & 0xff, 100, 255]);
    const good2 = makeSyntheticRgbaPng(120, 240, (x, y) => [(x * 3) & 0xff, (y * 2) & 0xff, 160, 255]);
    const blankOverlay = makeSyntheticRgbaPng(120, 240, (x, y) => {
      if (y >= 48 && y < 144) return [63, 46, 70, 255];
      return [(x * 7) & 0xff, (y * 5) & 0xff, 200, 255];
    });
    fs.writeFileSync(path.join(tmpSite, "media/arena-3d/s1.png"), good1);
    fs.writeFileSync(path.join(tmpSite, "media/arena-3d/s2.png"), good2);
    fs.writeFileSync(path.join(tmpSite, "media/arena-3d/wave.png"), blankOverlay);

    fs.writeFileSync(
      path.join(tmpSite, "data/registry.json"),
      JSON.stringify({ modules: [{ id: "arena-3d", category: "game", route: "games/arena-3d/", hasUi: false }] }),
    );
    fs.writeFileSync(
      path.join(tmpSite, "data/modules/arena-3d.json"),
      JSON.stringify({
        id: "arena-3d",
        status: "ready_for_qa",
        defaultLeft: "web-test",
        defaultRight: null,
        platforms: [{ platform: "web", status: "ready", latestSnapshotId: "web-test", commit: null, runId: null }],
        snapshots: [
          {
            id: "web-test",
            platform: "web",
            frames: {
              scene1: "media/arena-3d/s1.png",
              scene2: "media/arena-3d/s2.png",
              arena3d_wave_panel: "media/arena-3d/wave.png",
            },
          },
        ],
      }),
    );
    fs.writeFileSync(
      path.join(tmpSite, "data/overview.json"),
      JSON.stringify({ modules: [{ id: "arena-3d", hasUi: false }], summary: {}, qaGate: {} }),
    );

    assert.throws(
      () => execFileSync(process.execPath, [path.join(repoRoot, "scripts/validate-dashboard.mjs"), "--site", tmpSite], { stdio: "pipe" }),
      /Blank or solid-color 3D stage/,
    );
  } finally {
    fs.rmSync(tmpSite, { recursive: true, force: true });
  }
});
