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

// Secondary business domain pages identified via inspect() visible text diffs
// after clicking Canvas-scanned card/button hit targets (zero layout-rect dependency).
// Ordered most-specific first so sub-pages win over parent domain headers.
const SECONDARY_TAB_BUDGET_MS = 95_000;
const SECONDARY_MAX_CANDIDATES_PER_TAB = 20;
const SUB_EXPLORER_BUDGET_MS = 26_000;

const SECONDARY_SCENE_MATCHERS = [
  {
    moduleId: "app-shell",
    sceneKey: "help_guide_modal",
    label: "使用指南半屏弹窗展开态",
    anyText: ["元力 FUN 使用指南"],
  },
  {
    moduleId: "tab-devices",
    sceneKey: "devices_device_sheet",
    label: "设备连接与管理中心",
    anyText: ["设备连接中心", "SPACE CONNECTOR"],
  },
  {
    moduleId: "tab-activity",
    sceneKey: "events_banner_detail",
    label: "活动横幅详情展开态",
    exactAny: ["活动详情"],
    anyText: ["元力 FUN 内容详情"],
    requireAll: ["返回列表"],
  },
  {
    moduleId: "tab-profile",
    sceneKey: "profile_settings_view",
    label: "我的 · 通用与账号隐私设置",
    anyText: ["账号与隐私设置", "查看《用户协议》"],
  },
  {
    moduleId: "universal-controller",
    sceneKey: "universal_controller_manual",
    label: "万能遥控器 · 手动多通道滑杆控频",
    anyText: ["通道强度滑杆"],
  },
  {
    moduleId: "universal-controller",
    sceneKey: "universal_controller_preset_wave",
    label: "万能遥控器 · 预设波形循环播放",
    anyText: ["内置波形列表", "预设波形循环播放"],
    noneText: ["控频二级模式"],
  },
  {
    moduleId: "universal-controller",
    sceneKey: "universal_controller_audio_spectrum",
    label: "万能遥控器 · 音频频谱律动",
    anyText: ["声音共鸣控制", "频段过滤（7 档）"],
  },
  {
    moduleId: "universal-controller",
    sceneKey: "universal_controller_video_sync",
    label: "万能遥控器 · 视频时间轴联动",
    anyText: ["联动会话状态"],
  },
  {
    moduleId: "universal-controller",
    sceneKey: "universal_controller_motion_shake",
    label: "万能遥控器 · 摇一摇体感控频",
    anyText: ["传感器参数", "开启摇一摇"],
  },
  {
    moduleId: "universal-controller",
    sceneKey: "universal_controller_home",
    label: "万能遥控器（自由控频面板）",
    exactAny: ["万能遥控器"],
    anyText: ["多通道与多模态硬件控频", "控频二级模式"],
    noneText: ["通道强度滑杆", "内置波形列表", "声音共鸣控制", "联动会话状态", "传感器参数"],
    subExplorer: "controller-modes",
  },
  {
    moduleId: "power-rank",
    sceneKey: "power_rank_list",
    label: "元力排行榜与隐私设置",
    anyText: ["排行榜与隐私控制", "榜单可见性与分享卡"],
    subExplorer: "archive-tabs",
  },
  {
    moduleId: "meta-archive",
    sceneKey: "meta_archive_tsd_logs",
    label: "元力档案 · TSD 时序采集与诊断日志",
    anyText: ["TSD 时序采集与诊断日志", "TSD 录制就绪", "TSD 正在录制"],
    subExplorer: "archive-tabs",
  },
  {
    moduleId: "meta-archive",
    sceneKey: "meta_archive_achievements",
    label: "元力档案 · 成就与记忆图鉴",
    anyText: ["元力档案馆 · 成就总览"],
    subExplorer: "archive-tabs",
  },
  {
    moduleId: "meta-archive",
    sceneKey: "meta_archive_history",
    label: "元力档案 · 设备连接历史",
    anyText: ["设备连接历史 · ISO-8601 聚合", "设备连接历史"],
    subExplorer: "archive-tabs",
  },
  {
    moduleId: "character-summon",
    sceneKey: "character_summon_catalog",
    label: "元梦天使 · 角色召唤图鉴",
    anyText: ["角色召唤图鉴"],
    noneText: ["秘密花园 · 卧室列表", "角色专属空间"],
  },
  {
    moduleId: "scepter-garden",
    sceneKey: "scepter_garden_home",
    label: "女王的秘密花园（房间列表）",
    anyText: ["秘密花园 · 卧室列表", "角色专属空间"],
    subExplorer: "garden-summon",
  },
  {
    moduleId: "remote-interaction",
    sceneKey: "remote_interaction_create_room",
    label: "远程互动 · 创建房间与口令生成",
    anyText: ["创建远程互动房间", "生成一次性邀请口令"],
    noneText: ["创建房间 / 生成邀请口令"],
  },
  {
    moduleId: "remote-interaction",
    sceneKey: "remote_interaction_join_room",
    label: "远程互动 · 输入口令加入房间",
    anyText: ["请输入邀请口令", "立即加入房间"],
    noneText: ["创建房间 / 生成邀请口令"],
  },
  {
    moduleId: "remote-interaction",
    sceneKey: "remote_interaction_hub",
    label: "远程互动 · 口令建房主页",
    anyText: ["异地远程互动", "创建房间 / 生成邀请口令"],
    noneText: ["创建远程互动房间", "立即加入房间"],
    subExplorer: "remote-hub",
  },
  {
    moduleId: "syncdo",
    sceneKey: "syncdo_screen_capture",
    label: "SyncDo · 屏幕采集与运动追踪",
    anyText: ["SCREEN CAPTURE · TRACKING", "窗口与屏幕授权采集追踪"],
  },
  {
    moduleId: "syncdo",
    sceneKey: "syncdo_waveform_scripts",
    label: "SyncDo · 波形脚本播放器",
    anyText: ["WAVEFORM SCRIPT PLAYER"],
  },
  {
    moduleId: "syncdo",
    sceneKey: "syncdo_workspace_home",
    label: "SyncDo 桌面工作区（本地视频同步）",
    anyText: ["LOCAL VIDEO SYNC", "SAFETY GUARD LOG", "本地视频 · 屏幕采集 · 波形脚本"],
    noneText: ["SCREEN CAPTURE · TRACKING", "窗口与屏幕授权采集追踪", "WAVEFORM SCRIPT PLAYER"],
    subExplorer: "syncdo-tabs",
  },
  {
    moduleId: "wave-square",
    sceneKey: "wave_square_my_waves",
    label: "波形广场 · 我的波形管理",
    anyText: ["MY WAVES", "新建波形"],
    noneText: ["PUBLIC WAVES"],
  },
  {
    moduleId: "wave-square",
    sceneKey: "wave_square_detail",
    label: "波形广场 · 波形详情与试玩",
    anyText: ["WAVE DETAIL", "返回广场"],
    noneText: ["PUBLIC WAVES"],
  },
  {
    moduleId: "wave-square",
    sceneKey: "wave_square_feed",
    label: "波形广场 · 社区波形库",
    anyText: ["WAVE SQUARE", "用户生成内容使用条款", "社区波形筛选与试玩"],
    noneText: ["MY WAVES", "WAVE DETAIL"],
    hasWaveTerms: true,
    subExplorer: "wave-square-sub",
  },
  {
    moduleId: "meta-fire-spark",
    sceneKey: "meta_fire_spark_restricted_gate",
    label: "元力火种 · 受限视频准入门禁",
    anyText: ["花火同步播放详情"],
    requireAll: ["受限已停机"],
  },
  {
    moduleId: "meta-fire-spark",
    sceneKey: "meta_fire_spark_detail",
    label: "元力火种 · 视频播放与波形同步详情",
    anyText: ["花火同步播放详情"],
    noneText: ["受限已停机"],
  },
  {
    moduleId: "meta-fire-spark",
    sceneKey: "meta_fire_spark_list",
    label: "元力火种 · 花火视频列表",
    anyText: ["花火视频 · 波形同步流"],
    noneText: ["花火同步播放详情"],
  },
  {
    moduleId: "intelligence-agency",
    sceneKey: "intelligence_article_webview",
    label: "元力情报局 · 安全 WebView 文章详情",
    anyText: ["安全 WebView 容器"],
  },
  {
    moduleId: "intelligence-agency",
    sceneKey: "intelligence_favorites",
    label: "元力情报局 · 我的情报收藏列表",
    anyText: ["情报局 · 收藏夹"],
  },
  {
    moduleId: "intelligence-agency",
    sceneKey: "intelligence_feed",
    label: "元力情报局 · 资讯流",
    anyText: ["元力情报局 · 分类图文流", "精选攻略与资讯", "情报局与花火"],
    noneText: ["花火视频 · 波形同步流", "花火同步播放详情", "情报局 · 收藏夹", "安全 WebView 容器"],
    subExplorer: "content-sub",
  },
  {
    moduleId: "ai-chat",
    sceneKey: "ai_chat_memory_edit",
    label: "AI 陪伴 · 新增与编辑角色记忆",
    anyText: ["记忆正文", "保存记忆"],
  },
  {
    moduleId: "ai-chat",
    sceneKey: "ai_chat_memory_list",
    label: "AI 陪伴 · 角色记忆库列表",
    anyText: ["新增角色记忆", "分类筛选"],
    noneText: ["记忆正文"],
  },
  {
    moduleId: "ai-chat",
    sceneKey: "ai_chat_streaming_room",
    label: "AI 陪伴 · 流式对话室",
    anyText: ["语音输入 (STT)", "打开角色记忆库"],
    noneText: ["新增角色记忆", "记忆正文"],
  },
  {
    moduleId: "ai-chat",
    sceneKey: "ai_chat_characters",
    label: "AI 陪伴 · 角色列表与记忆库",
    anyText: ["AI 陪伴与记忆库", "我的 AI 伴侣"],
    noneText: ["语音输入 (STT)", "新增角色记忆", "记忆正文"],
    subExplorer: "ai-chat-flow",
  },
  {
    moduleId: "cosmetic-mall",
    sceneKey: "cosmetic_mall_badge_list",
    label: "装扮商城 · 成就徽章列表",
    anyText: ["MY ACHIEVEMENTS", "已点亮徽章"],
  },
  {
    moduleId: "cosmetic-mall",
    sceneKey: "cosmetic_mall_catalog",
    label: "皮肤与场景装扮商城",
    anyText: ["装扮与场景商城", "互动皮肤 · 主题场景与成就徽章", "SCENE PREVIEW STAGE"],
    noneText: ["MY ACHIEVEMENTS"],
    subExplorer: "mall-sub",
  },
  {
    moduleId: "commerce-wallet",
    sceneKey: "commerce_wallet_ledger",
    label: "元力钱包 · 元力币收支明细账本",
    anyText: ["可用元力币", "元力币明细"],
  },
  {
    moduleId: "commerce-wallet",
    sceneKey: "commerce_order_history",
    label: "元力钱包 · 历史订单与对账记录",
    anyText: ["ORDERS & RECONCILE", "订单记录与对账"],
  },
  {
    moduleId: "commerce-wallet",
    sceneKey: "commerce_wallet_hub",
    label: "会员与元力币钱包",
    anyText: ["会员与元力钱包", "会员档位 · 元力币充值与订单对账", "PAYMENT CHANNEL"],
    noneText: ["可用元力币", "ORDERS & RECONCILE"],
    subExplorer: "commerce-tabs",
  },
  {
    moduleId: "tab-profile",
    sceneKey: "profile_device_slots",
    label: "我的 · 设备槽位管理页",
    anyText: ["我的设备槽位", "刷新绑定设备列表"],
  },
  {
    moduleId: "tab-profile",
    sceneKey: "profile_mine_ota",
    label: "我的 · 固件 OTA 升级页",
    anyText: ["固件 OTA · 单飞互斥锁与分包传输", "固件升级中心"],
  },
  {
    moduleId: "tab-profile",
    sceneKey: "profile_compliance_flow",
    label: "我的 · U0–U4 隐私合规状态机",
    anyText: ["U0–U4 合规与实名状态机"],
  },
  {
    moduleId: "tab-profile",
    sceneKey: "profile_feedback_export",
    label: "我的 · 脱敏诊断包与反馈导出",
    anyText: ["脱敏诊断包与反馈导出"],
  },
  {
    moduleId: "tab-profile",
    sceneKey: "profile_debug_bench",
    label: "我的 · 硬件与 Intiface 调试台",
    anyText: ["硬件 / Intiface 仿真调试台"],
  },
  {
    moduleId: "tab-profile",
    sceneKey: "profile_mine_center",
    label: "我的 · 硬件与资料中心",
    anyText: ["我的与硬件中心", "我的 · 个人资料"],
    noneText: [
      "我的设备槽位",
      "固件 OTA · 单飞互斥锁与分包传输",
      "U0–U4 合规与实名状态机",
      "脱敏诊断包与反馈导出",
      "硬件 / Intiface 仿真调试台",
    ],
    subExplorer: "mine-tabs",
  },
  {
    moduleId: "message-center",
    sceneKey: "message_center_detail",
    label: "消息中心 · 系统通知正文详情",
    anyText: ["系统通知详情", "返回收件箱"],
  },
  {
    moduleId: "message-center",
    sceneKey: "message_center_inbox",
    label: "消息中心 · 收件箱",
    anyText: ["消息中心 · 收件箱", "系统通知 · 未读角标与推送同步"],
    noneText: ["系统通知详情"],
    subExplorer: "messages-sub",
  },
];

// Target scene keys expected from each root tab (used for early exit once all are captured).
const TAB_EXPECTED_SCENES = {
  tab_devices: [
    "tab-devices:devices_device_sheet",
    "universal-controller:universal_controller_home",
    "universal-controller:universal_controller_manual",
    "universal-controller:universal_controller_preset_wave",
    "universal-controller:universal_controller_audio_spectrum",
    "power-rank:power_rank_list",
    "power-rank:power_rank_privacy_settings",
    "meta-archive:meta_archive_tsd_logs",
    "scepter-garden:scepter_garden_home",
    "character-summon:character_summon_catalog",
    "character-summon:character_summon_angel_profile",
    "remote-interaction:remote_interaction_hub",
    "remote-interaction:remote_interaction_create_room",
    "remote-interaction:remote_interaction_join_room",
    "syncdo:syncdo_workspace_home",
    "syncdo:syncdo_screen_capture",
    "syncdo:syncdo_waveform_scripts",
  ],
  tab_square: [
    "wave-square:wave_square_feed",
    "wave-square:wave_square_filter_panel",
    "wave-square:wave_square_my_waves",
    "wave-square:wave_square_detail",
    "intelligence-agency:intelligence_feed",
    "intelligence-agency:intelligence_channel_tabs",
    "intelligence-agency:intelligence_favorites",
    "intelligence-agency:intelligence_article_webview",
    "meta-fire-spark:meta_fire_spark_list",
    "meta-fire-spark:meta_fire_spark_detail",
    "meta-fire-spark:meta_fire_spark_restricted_gate",
  ],
  tab_universe: [
    "ai-chat:ai_chat_characters",
    "ai-chat:ai_chat_streaming_room",
    "ai-chat:ai_chat_memory_list",
    "ai-chat:ai_chat_memory_edit",
  ],
  tab_events: [
    "cosmetic-mall:cosmetic_mall_catalog",
    "cosmetic-mall:cosmetic_mall_tab_mine",
    "cosmetic-mall:cosmetic_mall_item_detail",
    "commerce-wallet:commerce_wallet_hub",
    "commerce-wallet:commerce_membership_tiers",
    "commerce-wallet:commerce_wallet_ledger",
    "commerce-wallet:commerce_order_history",
    "tab-activity:events_banner_detail",
  ],
  tab_profile: [
    "meta-archive:meta_archive_achievements",
    "meta-archive:meta_archive_history",
    "meta-archive:meta_archive_tsd_logs",
    "tab-profile:profile_mine_center",
    "tab-profile:profile_edit_info",
    "tab-profile:profile_device_slots",
    "tab-profile:profile_mine_ota",
    "tab-profile:profile_compliance_flow",
    "tab-profile:profile_settings_view",
    "app-shell:help_guide_modal",
    "message-center:message_center_inbox",
    "message-center:message_center_system_list",
    "ai-chat:ai_chat_characters",
    "ai-chat:ai_chat_streaming_room",
    "ai-chat:ai_chat_memory_list",
    "ai-chat:ai_chat_memory_edit",
    "cosmetic-mall:cosmetic_mall_catalog",
    "commerce-wallet:commerce_wallet_hub",
    "scepter-garden:scepter_garden_home",
    "character-summon:character_summon_catalog",
    "remote-interaction:remote_interaction_hub",
    "remote-interaction:remote_interaction_create_room",
    "remote-interaction:remote_interaction_join_room",
    "intelligence-agency:intelligence_feed",
    "meta-fire-spark:meta_fire_spark_list",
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

// Interactive entry -> active gameplay specs for all 9 standalone games.
const GAME_INTERACTION_SPECS = {
  "cn.lovappen.metaroom": {
    label: "Meta 调校室（序章互动推进）",
    kind: "pink-cta",
    minYFrac: 0.24,
    maxYFrac: 0.55,
    settleMs: 550,
    expectAny: ["序章进度 2 / 8", "怎么会这样", "调校室"],
  },
  "cn.lovappen.posegacha": {
    label: "Pose 扭蛋机（抽卡结果 / 互动）",
    kind: "pink-cta",
    minYFrac: 0.50,
    maxYFrac: 0.78,
    settleMs: 1_200,
    expectAny: ["扭蛋翻滚中", "胶囊生成中", "再扭一颗", "节奏控制与波形联动"],
  },
  "cn.lovappen.foreplaywheel": {
    label: "升温轮盘（实时转盘运行）",
    kind: "pink-cta",
    minYFrac: 0.36,
    maxYFrac: 0.58,
    settleMs: 700,
    expectAny: ["旋转中", "°/s", "当前回合", "再转"],
  },
  "cn.lovappen.ncj": {
    label: "经典模式控制（波形运行态）",
    kind: "pink-cta",
    minYFrac: 0.26,
    maxYFrac: 0.40,
    maxXFrac: 0.36,
    settleMs: 550,
    expectAny: ["运行中", "暂停输出"],
  },
  "cn.lovappen.jump": {
    label: "元力跳一跳（蓄力起跳态）",
    kind: "violet-cta",
    minYFrac: 0.60,
    maxYFrac: 0.84,
    settleMs: 450,
    expectAny: ["蓄力中", "松手起跳", "元力跃迁中"],
  },
  "cn.lovappen.toyc": {
    label: "音乐律动 · ToyC（实时演奏态）",
    kind: "pink-cta",
    minYFrac: 0.70,
    maxYFrac: 0.86,
    settleMs: 650,
    expectAny: ["暂停演奏", "PLAYING"],
  },
  "cn.lovappen.parkour": {
    label: "极限跑酷（三道极速奔跑）",
    kind: "pink-cta",
    minYFrac: 0.30,
    maxYFrac: 0.52,
    settleMs: 700,
    expectAny: ["暂停", "结算"],
  },
  "cn.lovappen.story": {
    label: "星契 · 互动剧情（剧场正文）",
    kind: "pink-cta",
    minYFrac: 0.45,
    maxYFrac: 0.70,
    settleMs: 600,
    expectAny: ["章节回溯", "当前波形", "实时输出"],
  },
  "cn.lovappen.supplydepot": {
    label: "元力补给站（课程训练阶段）",
    kind: "pink-accent",
    minYFrac: 0.44,
    maxYFrac: 0.68,
    settleMs: 600,
    expectAny: ["实时强度曲线", "实时强度 / 上限", "总进度"],
  },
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

async function readVisibleTextList(page) {
  return page
    .evaluate(async () => {
      if (!window.testRuntime?.inspect) return [];
      const res = await window.testRuntime.inspect();
      const nodes = Array.isArray(res?.nodes) ? res.nodes : [];
      const byId = new Map();
      const parentById = new Map();
      for (const n of nodes) {
        if (n && typeof n === "object" && n.id !== undefined && n.id !== null) {
          byId.set(n.id, n);
        }
      }
      for (const n of nodes) {
        if (!n || typeof n !== "object") continue;
        if (Array.isArray(n.children)) {
          for (const child of n.children) {
            const cid = child && typeof child === "object" ? child.id : child;
            if (cid !== undefined && cid !== null && !parentById.has(cid)) {
              parentById.set(cid, n.id);
            }
          }
        }
      }
      const isHidden = (node) => {
        let cur = node;
        for (let d = 0; d <= 16 && cur; d++) {
          if (
            cur.visible === false ||
            cur.hidden === true ||
            cur.display === "none" ||
            cur.style?.display === "none" ||
            cur.style?.opacity === 0
          ) {
            return true;
          }
          const pid = parentById.get(cur.id);
          if (pid === undefined) break;
          cur = byId.get(pid);
        }
        return false;
      };
      const out = [];
      for (const n of nodes) {
        if (!n || typeof n.text !== "string") continue;
        const text = n.text.trim();
        if (!text || isHidden(n)) continue;
        out.push(text);
      }
      return out;
    })
    .catch(() => []);
}

async function readVisibleTextSet(page) {
  const list = await readVisibleTextList(page);
  return { list, set: new Set(list) };
}

function diffTextSets(beforeSet, afterSet) {
  const added = [];
  for (const t of afterSet) {
    if (!beforeSet.has(t)) added.push(t);
  }
  const removed = [];
  for (const t of beforeSet) {
    if (!afterSet.has(t)) removed.push(t);
  }
  return { added, removed };
}

function listHasKeyword(list, kw, exact = false) {
  for (const t of list) {
    if (exact ? t === kw : t.includes(kw)) return true;
  }
  return false;
}

function identifySecondaryScene(addedTexts, allTexts) {
  const combined = addedTexts.length > 0 ? allTexts : [];
  if (combined.length === 0) return null;
  for (const matcher of SECONDARY_SCENE_MATCHERS) {
    if (matcher.noneText && matcher.noneText.some((kw) => listHasKeyword(combined, kw))) {
      continue;
    }
    if (matcher.requireAll && !matcher.requireAll.every((kw) => listHasKeyword(combined, kw))) {
      continue;
    }
    const exactHit = matcher.exactAny
      ? matcher.exactAny.some((kw) => listHasKeyword(combined, kw, true))
      : false;
    const partialHit = matcher.anyText
      ? matcher.anyText.some((kw) => listHasKeyword(combined, kw, false))
      : false;
    if (exactHit || partialHit) return matcher;
  }
  return null;
}

/**
 * Scan `#pocket` Web Canvas via offscreen 2D `getImageData` to locate interactive
 * cards, banners, tiles, and buttons in logical viewport coordinates without
 * depending on layout rectangles from `window.testRuntime.inspect()`.
 */
async function scanCanvasClickTargets(page, opts = {}) {
  const {
    tabKey = "",
    mode = "tab",
    minX = 0,
    maxX = VIEWPORT.width,
    minY = 52,
    maxY = VIEWPORT.height - 64,
    minW = undefined,
    maxW = undefined,
    minH = undefined,
    maxH = undefined,
  } = opts;
  return page
    .evaluate(
      ({
        tabKey: activeTab,
        mode: scanMode,
        minX: xMin,
        maxX: xMax,
        minY: yMin,
        maxY: yMax,
        minW: optMinW,
        maxW: optMaxW,
        minH: optMinH,
        maxH: optMaxH,
      }) => {
        const canvas = document.querySelector("#pocket");
        if (!canvas?.width || !canvas.height) return [];
        const rect = canvas.getBoundingClientRect();
        const W = Math.round(rect.width);
        const H = Math.round(rect.height);
        if (W < 100 || H < 100) return [];

        const copy = document.createElement("canvas");
        copy.width = W;
        copy.height = H;
        const ctx = copy.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(canvas, 0, 0, W, H);
        const { data } = ctx.getImageData(0, 0, W, H);

        const clampX0 = Math.max(0, Math.min(W - 1, Math.floor(xMin)));
        const clampX1 = Math.max(clampX0 + 1, Math.min(W, Math.ceil(xMax)));
        const clampY0 = Math.max(0, Math.min(H - 1, Math.floor(yMin)));
        const clampY1 = Math.max(clampY0 + 1, Math.min(H, Math.ceil(yMax)));

        const colorDist = (r, g, b, tr, tg, tb) =>
          Math.abs(r - tr) + Math.abs(g - tg) + Math.abs(b - tb);

        const isTealGameHazard = (x0, y0, x1, y1) => {
          const sx0 = Math.max(0, Math.floor(x0 + 8));
          const sx1 = Math.min(W - 1, Math.ceil(x1 - 8));
          const sy0 = Math.max(0, Math.floor(y0 + 8));
          const sy1 = Math.min(H - 1, Math.ceil(y1 - 8));
          let total = 0;
          let teal = 0;
          for (let py = sy0; py <= sy1; py += 4) {
            for (let px = sx0; px <= sx1; px += 4) {
              const idx = (py * W + px) * 4;
              const r = data[idx];
              const g = data[idx + 1];
              const b = data[idx + 2];
              total++;
              if (g >= 70 && b >= 65 && r <= 48) teal++;
            }
          }
          return total > 0 && teal / total >= 0.06;
        };

        const findComponents = (rule) => {
          const step = rule.step ?? 2;
          const ry0 = Math.max(clampY0, rule.minY ?? clampY0);
          const ry1 = Math.min(clampY1, rule.maxY ?? clampY1);
          const rx0 = Math.max(clampX0, rule.minX ?? clampX0);
          const rx1 = Math.min(clampX1, rule.maxX ?? clampX1);
          const gw = Math.ceil((rx1 - rx0) / step);
          const gh = Math.ceil((ry1 - ry0) / step);
          if (gw <= 0 || gh <= 0) return [];

          const mask = new Uint8Array(gw * gh);
          for (let gy = 0; gy < gh; gy++) {
            const py0 = ry0 + gy * step;
            for (let gx = 0; gx < gw; gx++) {
              const px0 = rx0 + gx * step;
              let matched = false;
              for (let dy = 0; dy < step && !matched; dy++) {
                const py = py0 + dy;
                if (py >= ry1) break;
                for (let dx = 0; dx < step; dx++) {
                  const px = px0 + dx;
                  if (px >= rx1) break;
                  const idx = (py * W + px) * 4;
                  if (data[idx + 3] < 200) continue;
                  if (rule.match(data[idx], data[idx + 1], data[idx + 2])) {
                    matched = true;
                    break;
                  }
                }
              }
              if (matched) mask[gy * gw + gx] = 1;
            }
          }

          const visited = new Uint8Array(gw * gh);
          const queue = new Int32Array(gw * gh);
          const radius = rule.bridge ?? 1;
          const comps = [];

          for (let gy = 0; gy < gh; gy++) {
            for (let gx = 0; gx < gw; gx++) {
              const start = gy * gw + gx;
              if (!mask[start] || visited[start]) continue;
              let head = 0;
              let tail = 0;
              queue[tail++] = start;
              visited[start] = 1;
              let minGx = gx;
              let maxGx = gx;
              let minGy = gy;
              let maxGy = gy;
              let cells = 0;

              while (head < tail) {
                const cur = queue[head++];
                const cx = cur % gw;
                const cy = (cur - cx) / gw;
                cells++;
                if (cx < minGx) minGx = cx;
                if (cx > maxGx) maxGx = cx;
                if (cy < minGy) minGy = cy;
                if (cy > maxGy) maxGy = cy;

                const ny0 = Math.max(0, cy - radius);
                const ny1 = Math.min(gh - 1, cy + radius);
                const nx0 = Math.max(0, cx - radius);
                const nx1 = Math.min(gw - 1, cx + radius);
                for (let ny = ny0; ny <= ny1; ny++) {
                  const row = ny * gw;
                  for (let nx = nx0; nx <= nx1; nx++) {
                    const ni = row + nx;
                    if (mask[ni] && !visited[ni]) {
                      visited[ni] = 1;
                      queue[tail++] = ni;
                    }
                  }
                }
              }

              const x0 = rx0 + minGx * step;
              const y0 = ry0 + minGy * step;
              const x1 = Math.min(rx1, rx0 + (maxGx + 1) * step);
              const y1 = Math.min(ry1, ry0 + (maxGy + 1) * step);
              const w = x1 - x0;
              const h = y1 - y0;
              const boxCells = Math.max(1, (maxGx - minGx + 1) * (maxGy - minGy + 1));
              const fillRatio = cells / boxCells;

              if (w < (rule.minW ?? 40) || h < (rule.minH ?? 20)) continue;
              if (rule.maxW && w > rule.maxW) continue;
              if (rule.maxH && h > rule.maxH) continue;
              if (w >= W - 8 && h >= H * 0.5) continue;
              if (rule.minFill && fillRatio < rule.minFill) continue;
              if (rule.skipTealHazard && isTealGameHazard(x0, y0, x1, y1)) continue;

              comps.push({
                x0,
                y0,
                x1,
                y1,
                w,
                h,
                x: rect.left + x0 + w / 2,
                y: rect.top + y0 + h / 2,
                tag: rule.tag,
              });
            }
          }
          return comps;
        };

        const raw = [];
        if (scanMode === "garden-sub" || scanMode === "primary-btn") {
          raw.push(
            ...findComponents({
              tag: "primary-btn",
              step: 2,
              bridge: 1,
              minW: optMinW ?? 44,
              maxW: optMaxW,
              minH: optMinH ?? 20,
              maxH: optMaxH ?? 64,
              minFill: 0.2,
              match: (r, g, b) => colorDist(r, g, b, 126, 54, 255) <= 14,
            }),
          );
        } else if (scanMode === "primary-soft-btn") {
          raw.push(
            ...findComponents({
              tag: "primary-soft-btn",
              step: 2,
              bridge: 1,
              minW: optMinW ?? 44,
              maxW: optMaxW,
              minH: optMinH ?? 20,
              maxH: optMaxH ?? 64,
              minFill: 0.2,
              match: (r, g, b) => colorDist(r, g, b, 53, 27, 107) <= 12,
            }),
          );
        } else if (scanMode === "elevated-btn") {
          raw.push(
            ...findComponents({
              tag: "elevated-btn",
              step: 1,
              bridge: 1,
              minW: optMinW ?? 34,
              maxW: optMaxW ?? 220,
              minH: optMinH ?? 20,
              maxH: optMaxH ?? 52,
              minFill: 0.22,
              match: (r, g, b) => colorDist(r, g, b, 41, 29, 64) <= 10,
            }),
          );
        } else if (scanMode === "surface-pill") {
          raw.push(
            ...findComponents({
              tag: "surface-pill",
              step: 1,
              bridge: 1,
              minW: optMinW ?? 56,
              maxW: optMaxW ?? 165,
              minH: optMinH ?? 24,
              maxH: optMaxH ?? 48,
              minFill: 0.22,
              match: (r, g, b) => colorDist(r, g, b, 34, 21, 55) <= 10,
            }),
          );
        } else if (scanMode === "subtle-pill") {
          raw.push(
            ...findComponents({
              tag: "subtle-pill",
              step: 1,
              bridge: 1,
              minW: optMinW ?? 38,
              maxW: optMaxW ?? 130,
              minH: optMinH ?? 20,
              maxH: optMaxH ?? 44,
              minFill: 0.2,
              match: (r, g, b) => colorDist(r, g, b, 26, 15, 48) <= 9,
            }),
          );
        } else if (scanMode === "danger-btn") {
          raw.push(
            ...findComponents({
              tag: "danger-btn",
              step: 2,
              bridge: 1,
              minW: optMinW ?? 48,
              maxW: optMaxW,
              minH: optMinH ?? 22,
              maxH: optMaxH ?? 64,
              minFill: 0.2,
              match: (r, g, b) => colorDist(r, g, b, 255, 64, 67) <= 18,
            }),
          );
        } else if (scanMode === "login-legal-link") {
          raw.push(
            ...findComponents({
              tag: "login-legal-link",
              step: 1,
              bridge: 4,
              minW: optMinW ?? 24,
              maxW: optMaxW ?? 130,
              minH: optMinH ?? 8,
              maxH: optMaxH ?? 34,
              minFill: 0.04,
              match: (r, g, b) => colorDist(r, g, b, 212, 151, 255) <= 32,
            }),
          );
        } else if (scanMode === "sub-tabs") {
          raw.push(
            ...findComponents({
              tag: "sub-tab-pill",
              step: 1,
              bridge: 1,
              minY: 56,
              maxY: 160,
              minW: optMinW ?? 32,
              maxW: optMaxW ?? 180,
              minH: optMinH ?? 20,
              maxH: optMaxH ?? 48,
              minFill: 0.25,
              match: (r, g, b) => colorDist(r, g, b, 41, 29, 64) <= 9,
            }),
          );
        } else if (scanMode === "wave-terms-read") {
          raw.push(
            ...findComponents({
              tag: "primary-soft-btn",
              step: 2,
              bridge: 1,
              minY: 120,
              maxY: H - 30,
              minW: 60,
              minH: 20,
              maxH: 64,
              minFill: 0.2,
              match: (r, g, b) => colorDist(r, g, b, 53, 27, 107) <= 12,
            }),
          );
        } else if (scanMode === "wave-terms-accept") {
          raw.push(
            ...findComponents({
              tag: "primary-btn",
              step: 2,
              bridge: 1,
              minY: 120,
              maxY: H - 30,
              minW: 48,
              minH: 20,
              maxH: 64,
              minFill: 0.2,
              match: (r, g, b) => colorDist(r, g, b, 126, 54, 255) <= 14,
            }),
          );
        } else if (scanMode === "game-return") {
          raw.push(
            ...findComponents({
              tag: "game-return-btn",
              step: 2,
              bridge: 1,
              minX: Math.floor(W * 0.45),
              minY: 4,
              maxY: 110,
              minW: 48,
              minH: 20,
              maxH: 60,
              minFill: 0.2,
              match: (r, g, b) => colorDist(r, g, b, 126, 54, 255) <= 14,
            }),
          );
        } else if (activeTab === "tab_devices") {
          const rankBanners = findComponents({
            tag: "rank-banner",
            step: 2,
            bridge: 2,
            minW: 240,
            minH: 24,
            maxH: 76,
            match: (r, g, b) => r >= 100 && b >= 155 && g <= 85 && r + b >= 305,
          });
          const playBorders = findComponents({
            tag: "play-grid-border",
            step: 1,
            bridge: 2,
            minY: 64,
            maxY: 480,
            minW: 110,
            maxW: 220,
            minH: 64,
            maxH: 132,
            skipTealHazard: true,
            match: (r, g, b) => colorDist(r, g, b, 74, 46, 122) <= 18,
          });
          const playDark = findComponents({
            tag: "play-grid-dark",
            step: 2,
            bridge: 1,
            minY: 120,
            maxY: 480,
            minW: 110,
            maxW: 220,
            minH: 56,
            maxH: 132,
            minFill: 0.2,
            skipTealHazard: true,
            match: (r, g, b) =>
              colorDist(r, g, b, 42, 23, 77) <= 12 || colorDist(r, g, b, 35, 19, 65) <= 10,
          });
          const entryBars = findComponents({
            tag: "card-241345",
            step: 2,
            bridge: 1,
            minW: 240,
            minH: 36,
            maxH: 160,
            minFill: 0.2,
            match: (r, g, b) => colorDist(r, g, b, 36, 19, 69) <= 9,
          });

          // In the 2x2 play grid on tab_devices, top-right is War of Cyberspace and
          // bottom-left is VoltWing (both trigger full-page navigation to a game bundle).
          // Keep only top-left (Universal Controller) and bottom-right (Secret Garden).
          const isDevicesGameQuadrant = (item) => {
            const relX = item.x - rect.left;
            const relY = item.y - rect.top;
            const isTopRightGame = relX >= W * 0.5 && relY >= 120 && relY < 260;
            const isBottomLeftGame = relX < W * 0.5 && relY >= 245 && relY <= 375;
            return isTopRightGame || isBottomLeftGame;
          };
          const safePlayBorders = playBorders.filter((item) => !isDevicesGameQuadrant(item));
          const safePlayDark = playDark.filter((item) => !isDevicesGameQuadrant(item));
          raw.push(...rankBanners, ...safePlayBorders, ...safePlayDark, ...entryBars);

          // Visual band fallback for 2x2 play grid (handles illustrated cover tiles whose
          // artwork overlays the gradient fill/border) derived solely from detected neighbors.
          if (rankBanners.length > 0 && entryBars.length > 0) {
            const rankBox = rankBanners[0];
            const firstBar = entryBars.reduce((a, b) => (a.y0 < b.y0 ? a : b));
            const bandTop = rankBox.y1 + 10;
            const bandBottom = firstBar.y0 - 10;
            if (bandBottom - bandTop >= 150) {
              const midX = (rankBox.x0 + rankBox.x1) / 2;
              const midY = (bandTop + bandBottom) / 2;
              const halfW = (rankBox.x1 - rankBox.x0) / 2;
              const halfH = (bandBottom - bandTop) / 2;
              const quadrants = [
                { x0: rankBox.x0, y0: bandTop, x1: midX - 4, y1: midY - 4 },
                { x0: midX + 4, y0: midY + 4, x1: rankBox.x1, y1: bandBottom },
              ];
              for (const q of quadrants) {
                if (isTealGameHazard(q.x0, q.y0, q.x1, q.y1)) continue;
                const qx = rect.left + (q.x0 + q.x1) / 2;
                const qy = rect.top + (q.y0 + q.y1) / 2;
                const covered = raw.some((item) => Math.hypot(item.x - qx, item.y - qy) < 36);
                if (!covered) {
                  raw.push({
                    x0: q.x0,
                    y0: q.y0,
                    x1: q.x1,
                    y1: q.y1,
                    w: Math.round(halfW),
                    h: Math.round(halfH),
                    x: qx,
                    y: qy,
                    tag: "play-grid-band",
                  });
                }
              }
            }
          }
        } else if (activeTab === "tab_square") {
          raw.push(
            ...findComponents({
              tag: "card-241345",
              step: 2,
              bridge: 1,
              minW: 140,
              minH: 36,
              maxH: 180,
              minFill: 0.2,
              match: (r, g, b) => colorDist(r, g, b, 36, 19, 69) <= 9,
            }),
          );
        } else if (activeTab === "tab_universe") {
          // Strictly scan only right-aligned compact tonal CTA buttons (#3B1F6E)
          // and NEVER touch #7E36FF / #ACE3FF / #F4A6C8 / #47CC66 game launch buttons.
          raw.push(
            ...findComponents({
              tag: "tonal-btn",
              step: 2,
              bridge: 1,
              minX: Math.floor(W * 0.5),
              minW: 40,
              maxW: 160,
              minH: 20,
              maxH: 60,
              minFill: 0.2,
              match: (r, g, b) => colorDist(r, g, b, 59, 31, 110) <= 9,
            }),
          );
        } else if (activeTab === "tab_events") {
          raw.push(
            ...findComponents({
              tag: "mall-grad-border",
              step: 1,
              bridge: 2,
              minW: 180,
              minH: 40,
              maxH: 200,
              match: (r, g, b) => colorDist(r, g, b, 90, 51, 156) <= 18,
            }),
            ...findComponents({
              tag: "mall-grad-top",
              step: 2,
              bridge: 1,
              minW: 180,
              minH: 14,
              maxH: 120,
              minFill: 0.2,
              match: (r, g, b) => colorDist(r, g, b, 76, 29, 149) <= 16,
            }),
            ...findComponents({
              tag: "card-241345",
              step: 2,
              bridge: 1,
              minW: 180,
              minH: 36,
              maxH: 180,
              minFill: 0.2,
              match: (r, g, b) => colorDist(r, g, b, 36, 19, 69) <= 9,
            }),
          );
        } else if (activeTab === "tab_profile") {
          raw.push(
            ...findComponents({
              tag: "mine-stat",
              step: 2,
              bridge: 1,
              minW: 80,
              maxW: 220,
              minH: 28,
              maxH: 90,
              minFill: 0.2,
              match: (r, g, b) => colorDist(r, g, b, 46, 25, 87) <= 9,
            }),
            ...findComponents({
              tag: "mine-archive",
              step: 2,
              bridge: 1,
              minW: 180,
              minH: 60,
              maxH: 220,
              minFill: 0.2,
              match: (r, g, b) => colorDist(r, g, b, 40, 23, 71) <= 8,
            }),
            ...findComponents({
              tag: "mine-tile",
              step: 2,
              bridge: 1,
              minW: 48,
              maxW: 130,
              minH: 48,
              maxH: 110,
              minFill: 0.2,
              match: (r, g, b) => colorDist(r, g, b, 51, 27, 99) <= 9,
            }),
          );
        }

        // Deduplicate centers within 32px
        const deduped = [];
        for (const item of raw) {
          const dup = deduped.some((existing) => Math.hypot(existing.x - item.x, existing.y - item.y) < 32);
          if (!dup) deduped.push(item);
        }

        // Group into horizontal rows (within 28px vertical band) and sort top-to-bottom, left-to-right
        deduped.sort((a, b) => a.y - b.y);
        const rows = [];
        for (const item of deduped) {
          const lastRow = rows[rows.length - 1];
          if (!lastRow || item.y - lastRow.anchorY > 28) {
            rows.push({ anchorY: item.y, items: [item] });
          } else {
            lastRow.items.push(item);
          }
        }
        const ordered = [];
        for (const row of rows) {
          row.items.sort((a, b) => a.x - b.x);
          for (const it of row.items) {
            ordered.push({
              x: Math.round(it.x * 10) / 10,
              y: Math.round(it.y * 10) / 10,
              w: Math.round(it.w),
              h: Math.round(it.h),
              tag: it.tag,
            });
          }
        }
        return ordered;
      },
      { tabKey, mode, minX, maxX, minY, maxY, minW, maxW, minH, maxH },
    )
    .catch(() => []);
}

async function sampleCanvasFrame(page) {
  return page
    .evaluate(() => {
      const canvas = document.querySelector("#pocket");
      if (!canvas?.width || !canvas.height) return null;
      const rect = canvas.getBoundingClientRect();
      const W = Math.round(rect.width);
      const H = Math.round(rect.height);
      if (W < 64 || H < 64) return null;

      const copy = document.createElement("canvas");
      copy.width = W;
      copy.height = H;
      const ctx = copy.getContext("2d", { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(canvas, 0, 0, W, H);
      const { data } = ctx.getImageData(0, 0, W, H);

      // Left-edge strip (x = 1..24) catches slide-ios translateX left-edge bleed directly.
      const edgeXs = [1, 4, 8, 12, 16, 20, 24].filter((x) => x < W);
      const edge = [];
      for (let y = 4; y < H - 4; y += 16) {
        const rowOffset = y * W;
        for (const x of edgeXs) {
          const idx = (rowOffset + x) * 4;
          edge.push((data[idx] << 16) | (data[idx + 1] << 8) | data[idx + 2]);
        }
      }

      // Coarse body grid catches FunTabStage cross-fades, sheet-up modals, and vertical scroll.
      const body = [];
      for (let y = 16; y < H - 16; y += 24) {
        const rowOffset = y * W;
        for (let x = 28; x < W - 12; x += 24) {
          const idx = (rowOffset + x) * 4;
          body.push((data[idx] << 16) | (data[idx + 1] << 8) | data[idx + 2]);
        }
      }
      return { edge, body };
    })
    .catch(() => null);
}

function diffCanvasFrames(prev, curr, channelTol = 6) {
  if (!prev || !curr || prev.edge.length !== curr.edge.length || prev.body.length !== curr.body.length) {
    return { edgeDiffs: Infinity, bodyDiffs: Infinity, totalDiffs: Infinity, bodyCount: 0 };
  }
  const pixelChanged = (a, b) => {
    if (a === b) return false;
    const dr = Math.abs(((a >> 16) & 0xff) - ((b >> 16) & 0xff));
    const dg = Math.abs(((a >> 8) & 0xff) - ((b >> 8) & 0xff));
    const db = Math.abs((a & 0xff) - (b & 0xff));
    return dr + dg + db > channelTol;
  };
  let edgeDiffs = 0;
  for (let i = 0; i < prev.edge.length; i++) {
    if (pixelChanged(prev.edge[i], curr.edge[i])) edgeDiffs++;
  }
  let bodyDiffs = 0;
  for (let i = 0; i < prev.body.length; i++) {
    if (pixelChanged(prev.body[i], curr.body[i])) bodyDiffs++;
  }
  return {
    edgeDiffs,
    bodyDiffs,
    totalDiffs: edgeDiffs + bodyDiffs,
    bodyCount: prev.body.length,
  };
}

/**
 * Wait until `#pocket` canvas transitions (especially 260ms `slide-ios` pushes/pops
 * and 180ms `FunTabStage` cross-fades on software WASM runners) finish painting with
 * zero left-edge motion across consecutive polls.
 */
async function waitForCanvasSettled(page, opts = {}) {
  const minWaitMs = opts.minWaitMs ?? 520;
  const maxWaitMs = Math.max(minWaitMs + 180, opts.maxWaitMs ?? 1250);
  const pollMs = opts.pollMs ?? 90;
  const stableChecks = opts.stableChecks ?? 2;
  const startMs = Date.now();

  if (minWaitMs > 0) {
    await page.waitForTimeout(minWaitMs);
  }

  let prev = await sampleCanvasFrame(page);
  if (!prev) {
    const remaining = Math.max(0, 700 - (Date.now() - startMs));
    if (remaining > 0) await page.waitForTimeout(remaining);
    return false;
  }

  let stableCount = 0;
  while (Date.now() - startMs < maxWaitMs) {
    await page.waitForTimeout(pollMs);
    const curr = await sampleCanvasFrame(page);
    if (!curr) return false;
    const diff = diffCanvasFrames(prev, curr);
    const bodyThreshold = Math.max(2, Math.floor(diff.bodyCount * 0.015));
    if (diff.edgeDiffs === 0 && diff.bodyDiffs <= bodyThreshold) {
      stableCount++;
      if (stableCount >= stableChecks) return true;
    } else {
      stableCount = 0;
    }
    prev = curr;
  }
  return false;
}

/**
 * Scroll a PocketJS `ScrollablePage` vertically via controlled pointer drag
 * (with wheel fallback), dragging along the outer left gutter (x = 10px, outside
 * `px-5` cards/buttons) and holding briefly before release to cancel fling inertia.
 */
async function scrollCanvasVertical(page, bounds, deltaY, preferredMethod = "auto") {
  if (!deltaY) return { moved: false, method: "none" };
  const bx = bounds?.x ?? 0;
  const by = bounds?.y ?? 0;
  const bw = bounds?.width ?? VIEWPORT.width;
  const bh = bounds?.height ?? VIEWPORT.height;
  const before = await sampleCanvasFrame(page);
  if (!before) return { moved: false, method: "none" };

  if (preferredMethod !== "wheel") {
    const dragX = bx + 10;
    const total = Math.abs(deltaY);
    const dirDown = deltaY > 0;
    let remaining = total;
    while (remaining > 0) {
      const chunk = Math.min(remaining, 280);
      const startY = dirDown
        ? by + Math.round(bh * 0.65)
        : by + Math.round(bh * 0.30);
      const endY = dirDown
        ? Math.max(by + 96, startY - chunk)
        : Math.min(by + bh - 96, startY + chunk);
      await page.mouse.move(dragX, startY);
      await page.mouse.down();
      try {
        await page.mouse.move(dragX, endY, { steps: 14 });
        await page.waitForTimeout(50);
      } finally {
        await page.mouse.up().catch(() => {});
      }
      await page.waitForTimeout(280);
      remaining -= chunk;
    }
    const afterDrag = await sampleCanvasFrame(page);
    const dragDiff = diffCanvasFrames(before, afterDrag);
    if (Number.isFinite(dragDiff.totalDiffs) && dragDiff.totalDiffs >= 8) {
      return { moved: true, method: "drag" };
    }
  }

  if (preferredMethod !== "drag") {
    await page.mouse.move(bx + bw / 2, by + bh / 2);
    await page.mouse.wheel(0, deltaY);
    await page.waitForTimeout(280);
    const afterWheel = await sampleCanvasFrame(page);
    const wheelDiff = diffCanvasFrames(before, afterWheel);
    if (Number.isFinite(wheelDiff.totalDiffs) && wheelDiff.totalDiffs >= 8) {
      return { moved: true, method: "wheel" };
    }
  }

  return { moved: false, method: "none" };
}

async function dismissWaveTermsModalIfPresent(page) {
  const { list } = await readVisibleTextSet(page);
  if (!listHasKeyword(list, "用户生成内容使用条款") && !listHasKeyword(list, "我已滑动阅读至底部")) {
    return false;
  }
  const readTargets = await scanCanvasClickTargets(page, {
    mode: "wave-terms-read",
    minY: 120,
    maxY: VIEWPORT.height - 30,
  });
  if (readTargets.length > 0) {
    await page.mouse.click(readTargets[0].x, readTargets[0].y, { delay: 80 });
    await page.waitForTimeout(280);
  }
  const acceptTargets = await scanCanvasClickTargets(page, {
    mode: "wave-terms-accept",
    minY: 120,
    maxY: VIEWPORT.height - 30,
  });
  if (acceptTargets.length > 0) {
    await page.mouse.click(acceptTargets[0].x, acceptTargets[0].y, { delay: 80 });
    await waitForCanvasSettled(page, { minWaitMs: 450, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
    return true;
  }
  return false;
}

function isAtExpectedRoot(rootTextSet, currentSet) {
  const { added, removed } = diffTextSets(rootTextSet, currentSet);
  return added.length <= 2 && removed.length <= 4;
}

async function clickBottomTab(page, bounds, tabIndex) {
  if (!bounds) return;
  const x = bounds.x + 8 + ((tabIndex + 0.5) * (bounds.width - 16)) / 5;
  const y = bounds.y + bounds.height - 27;
  await page.mouse.click(x, y, { delay: 80 });
  await waitForCanvasSettled(page, { minWaitMs: 480, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
}

async function returnToRootTab(page, bounds, tab, rootTextSet) {
  const cur0 = await readVisibleTextSet(page);
  if (isAtExpectedRoot(rootTextSet, cur0.set)) return true;

  // Poll until exiting AnimatedPageStack / modal transitions unmount completely
  // before deciding whether another back click is needed (prevents misclicking
  // MineProfileHeader on tab_profile while a pop animation is still finishing).
  const waitUntilPopOrRoot = async (beforeSet, maxWaitMs = 1250) => {
    const startMs = Date.now();
    await page.waitForTimeout(320);
    let lastSnap = await readVisibleTextSet(page);
    while (true) {
      if (isAtExpectedRoot(rootTextSet, lastSnap.set)) {
        await waitForCanvasSettled(page, { minWaitMs: 140, maxWaitMs: 550, pollMs: 70, stableChecks: 2 });
        return { atRoot: true, changed: true, snap: lastSnap };
      }
      const delta = diffTextSets(beforeSet, lastSnap.set);
      if (delta.removed.length >= 2 || delta.added.length >= 2) {
        await waitForCanvasSettled(page, { minWaitMs: 160, maxWaitMs: 550, pollMs: 70, stableChecks: 2 });
        const recheck = await readVisibleTextSet(page);
        if (isAtExpectedRoot(rootTextSet, recheck.set)) {
          return { atRoot: true, changed: true, snap: recheck };
        }
        return { atRoot: false, changed: true, snap: recheck };
      }
      if (Date.now() - startMs >= maxWaitMs) {
        return { atRoot: false, changed: false, snap: lastSnap };
      }
      await page.waitForTimeout(90);
      lastSnap = await readVisibleTextSet(page);
    }
  };

  // If a standalone GameSurface accidentally opened, click its floating "返回 PocketFun" button
  if (listHasKeyword(cur0.list, "返回 PocketFun")) {
    const retBtns = await scanCanvasClickTargets(page, {
      mode: "game-return",
      minY: 4,
      maxY: 110,
    });
    if (retBtns.length > 0) {
      await page.mouse.click(retBtns[0].x, retBtns[0].y, { delay: 80 });
    } else if (bounds) {
      await page.mouse.click(bounds.x + bounds.width - 68, bounds.y + 32, { delay: 80 });
    }
    const afterGame = await waitUntilPopOrRoot(cur0.set, 1250);
    if (afterGame.atRoot) return true;
  }

  // If a modal sheet (help / legal / wave terms / wave filter / report) is open, dismiss via scrim
  if (
    listHasKeyword(cur0.list, "元力 FUN 使用指南") ||
    listHasKeyword(cur0.list, "元力 FUN 用户协议") ||
    listHasKeyword(cur0.list, "元力 FUN 隐私政策") ||
    listHasKeyword(cur0.list, "用户生成内容使用条款") ||
    listHasKeyword(cur0.list, "筛选条件") ||
    listHasKeyword(cur0.list, "反馈与屏蔽")
  ) {
    if (bounds) {
      await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + 80, { delay: 80 });
      const afterScrim = await waitUntilPopOrRoot(cur0.set, 1100);
      if (afterScrim.atRoot) return true;
    }
  }

  // If clicking a card switched root tabs (e.g., PlayGridCard -> universe), click back to current tab
  const cur0Added = diffTextSets(rootTextSet, cur0.set).added;
  const switchedToOtherTab =
    !identifySecondaryScene(cur0Added, cur0.list) &&
    (listHasKeyword(cur0Added, "诺亚纪年") ||
      listHasKeyword(cur0Added, "独立互动游戏") ||
      listHasKeyword(cur0Added, "类型 ▾") ||
      listHasKeyword(cur0Added, "元力存档"));
  if (switchedToOtherTab) {
    await clickBottomTab(page, bounds, tab.index);
    const afterTab = await readVisibleTextSet(page);
    if (isAtExpectedRoot(rootTextSet, afterTab.set)) return true;
  }

  // Standard AnimatedPageStack back button at top-left (px-3 = 12px + 44x44 MobileBackButton -> center (34, 28))
  const backPoints = bounds
    ? [
        { x: bounds.x + 34, y: bounds.y + 28 },
        { x: bounds.x + 28, y: bounds.y + 28 },
        { x: bounds.x + 40, y: bounds.y + 30 },
      ]
    : [
        { x: 34, y: 28 },
        { x: 28, y: 28 },
        { x: 40, y: 30 },
      ];

  let ptIdx = 0;
  for (let attempt = 0; attempt < 6; attempt++) {
    const beforeBack = await readVisibleTextSet(page);
    if (isAtExpectedRoot(rootTextSet, beforeBack.set)) return true;
    const pt = backPoints[ptIdx % backPoints.length];
    await page.mouse.click(pt.x, pt.y, { delay: 70 });
    const res = await waitUntilPopOrRoot(beforeBack.set, 1250);
    if (res.atRoot) return true;
    ptIdx = res.changed ? 0 : ptIdx + 1;
  }

  // Final recovery: re-click current bottom tab
  await clickBottomTab(page, bounds, tab.index);
  const finalCheck = await readVisibleTextSet(page);
  return isAtExpectedRoot(rootTextSet, finalCheck.set);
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
      let bounds = await canvas.boundingBox();

      const capturedSceneKeys = new Set();

      const hasUiStateChanged = (beforeText, beforeFrame, afterText, afterFrame) => {
        const diff = diffTextSets(beforeText.set, afterText.set);
        if (diff.added.length > 0 || diff.removed.length > 0) return true;
        const frameDiff = diffCanvasFrames(beforeFrame, afterFrame);
        return Number.isFinite(frameDiff.totalDiffs) && frameDiff.totalDiffs >= 6;
      };

      const recordSceneCapture = async (moduleId, sceneKey, label, errorsDelta = 0) => {
        const key = `${moduleId}:${sceneKey}`;
        if (capturedSceneKeys.has(key)) return false;
        const secAudit = await auditCanvasAndTree(page);
        const secRel = await saveShot(page, opts.outDir, moduleId, opts.commit, opts.runId, sceneKey);
        const secMod = ensureMod(moduleId);
        totalCaptures++;

        secMod.frames[sceneKey] = secRel;
        secMod.sceneLabels[sceneKey] = label.includes("自动探索") ? label : `${label}（自动探索 390×844）`;
        secMod.sceneAudits[sceneKey] = secAudit;
        secMod.statesVisited++;
        secMod.actionsExecuted++;
        secMod.errorCount += Math.max(0, errorsDelta) + (secAudit.passed ? 0 : secAudit.issueCount);
        capturedSceneKeys.add(key);
        return true;
      };

      const recordSecondaryCapture = async (matcher, errorsDelta) =>
        recordSceneCapture(matcher.moduleId, matcher.sceneKey, matcher.label, errorsDelta);

      // 1a. Capture mandatory FunApp Login-First Gate states if active on boot, then sign into offline preview.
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
        await waitForCanvasSettled(page, { minWaitMs: 450, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
        const loginMod = ensureMod("login");
        const loginAudit = await auditCanvasAndTree(page);
        const loginRel = await saveShot(page, opts.outDir, "login", opts.commit, opts.runId, "login_gate_phone");
        const shellLoginRel = await saveShot(page, opts.outDir, "app-shell", opts.commit, opts.runId, "login_gate");
        totalCaptures += 2;
        capturedSceneKeys.add("login:login_gate_phone");
        capturedSceneKeys.add("app-shell:login_gate");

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

        // Locate mandatory privacy agreement (#493064) and offline preview login (#D9268D) before interacting.
        const agreeHandle = await page.waitForFunction(
          readCanvasCheck,
          { type: "wideRgb", rgb: [73, 48, 100], tol: 6, span: 45, minimum: 200 },
          { timeout: 10_000 },
        );
        const agreePt = await agreeHandle.jsonValue();
        await agreeHandle.dispose();

        const enterHandle = await page.waitForFunction(
          readCanvasCheck,
          { type: "wideRgb", rgb: [217, 38, 141], tol: 10, span: 45, minimum: 200 },
          { timeout: 10_000 },
        );
        const enterPt = await enterHandle.jsonValue();
        await enterHandle.dispose();

        const bx = bounds?.x ?? 0;
        const by = bounds?.y ?? 0;
        const bw = bounds?.width ?? VIEWPORT.width;

        const hasOpenLegalModal = (list) =>
          listHasKeyword(list, "元力 FUN 用户协议") || listHasKeyword(list, "元力 FUN 隐私政策");

        const closeOpenLegalModalIfAny = async () => {
          let cur = await readVisibleTextSet(page);
          if (!hasOpenLegalModal(cur.list)) return;
          const closeBtns = await scanCanvasClickTargets(page, {
            mode: "primary-btn",
            minY: 360,
            maxY: VIEWPORT.height - 16,
          });
          if (closeBtns.length > 0) {
            const closePt = closeBtns[closeBtns.length - 1];
            await page.mouse.click(closePt.x, closePt.y, { delay: 80 });
          } else {
            await page.mouse.click(bx + bw / 2, by + 80, { delay: 80 });
          }
          await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
          for (let retry = 0; retry < 2; retry++) {
            cur = await readVisibleTextSet(page);
            if (!hasOpenLegalModal(cur.list)) break;
            await page.mouse.click(bx + bw / 2, by + 80, { delay: 80 });
            await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
          }
        };

        const locateWideRgb = async (spec, fallbackPt, timeoutMs = 2_000) => {
          const immediate = await page.evaluate(readCanvasCheck, spec).catch(() => false);
          if (immediate && typeof immediate.x === "number" && typeof immediate.y === "number") {
            return immediate;
          }
          try {
            const h = await page.waitForFunction(readCanvasCheck, spec, { timeout: timeoutMs });
            const pt = await h.jsonValue();
            await h.dispose();
            if (pt && typeof pt.x === "number" && typeof pt.y === "number") return pt;
          } catch {
            // Fall back to cached coordinates
          }
          return fallbackPt;
        };

        // 1a-i. Capture legal document modals (《用户协议》 & 《隐私政策》) and close each cleanly.
        try {
          const relAgreeY = Math.round(agreePt.y - by);
          const linkTargets = await scanCanvasClickTargets(page, {
            mode: "login-legal-link",
            minX: Math.round(bw * 0.12),
            maxX: Math.round(bw * 0.88),
            minY: Math.max(0, relAgreeY + 14),
            maxY: Math.min(VIEWPORT.height, relAgreeY + 74),
          });
          const termsPt =
            linkTargets.length >= 2
              ? linkTargets[0]
              : { x: bx + bw / 2 - 48, y: agreePt.y + 38 };
          const privacyPt =
            linkTargets.length >= 2
              ? linkTargets[linkTargets.length - 1]
              : { x: bx + bw / 2 + 48, y: agreePt.y + 38 };

          const legalFlows = [
            {
              pt: termsPt,
              expectedText: "元力 FUN 用户协议",
              stateKey: "login_terms_modal",
              label: "登录准入页 · 用户协议全文弹窗",
            },
            {
              pt: privacyPt,
              expectedText: "元力 FUN 隐私政策",
              stateKey: "login_privacy_modal",
              label: "登录准入页 · 隐私政策全文弹窗",
            },
          ];

          for (const flow of legalFlows) {
            const errBefore = sysErrors;
            try {
              await page.mouse.click(flow.pt.x, flow.pt.y, { delay: 80 });
              await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
              const cur = await readVisibleTextSet(page);
              if (listHasKeyword(cur.list, flow.expectedText)) {
                await recordSceneCapture("login", flow.stateKey, flow.label, sysErrors - errBefore);
              } else if (
                listHasKeyword(cur.list, "元力 FUN 用户协议") &&
                !capturedSceneKeys.has("login:login_terms_modal")
              ) {
                await recordSceneCapture(
                  "login",
                  "login_terms_modal",
                  "登录准入页 · 用户协议全文弹窗",
                  sysErrors - errBefore,
                );
              } else if (
                listHasKeyword(cur.list, "元力 FUN 隐私政策") &&
                !capturedSceneKeys.has("login:login_privacy_modal")
              ) {
                await recordSceneCapture(
                  "login",
                  "login_privacy_modal",
                  "登录准入页 · 隐私政策全文弹窗",
                  sysErrors - errBefore,
                );
              }
            } finally {
              await closeOpenLegalModalIfAny().catch(() => {});
            }
          }
        } catch {
          // Non-fatal: ensure no legal modal remains open before proceeding to login
          await closeOpenLegalModalIfAny().catch(() => {});
        }

        // 1a-ii. Switch to email login mode ("切换邮箱验证码登录"), capture, and toggle back.
        try {
          const switchOffsets = [58, 52, 66];
          let switchedToEmail = false;
          let usedY = enterPt.y - 58;
          for (const dy of switchOffsets) {
            const errBefore = sysErrors;
            usedY = enterPt.y - dy;
            await page.mouse.click(bx + bw / 2, usedY, { delay: 80 });
            await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 900, pollMs: 80, stableChecks: 2 });
            const cur = await readVisibleTextSet(page);
            if (listHasKeyword(cur.list, "请输入邮箱地址") || listHasKeyword(cur.list, "切换手机号验证码登录")) {
              switchedToEmail = true;
              await recordSceneCapture(
                "login",
                "login_gate_email",
                "登录准入页 · 邮箱验证码切换态",
                sysErrors - errBefore,
              );
              break;
            }
          }
          if (switchedToEmail) {
            await page.mouse.click(bx + bw / 2, usedY, { delay: 80 });
            await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 900, pollMs: 80, stableChecks: 2 });
          }
        } catch {
          // Non-fatal
        }

        // 1a-iii. Check mandatory privacy agreement and capture `login_agreement_checked`.
        await closeOpenLegalModalIfAny().catch(() => {});
        const agreeErrBefore = sysErrors;
        let preAgree = await readVisibleTextSet(page);
        if (!listHasKeyword(preAgree.list, "已同意《用户协议》与《隐私政策》")) {
          const liveAgreePt = await locateWideRgb(
            { type: "wideRgb", rgb: [73, 48, 100], tol: 6, span: 45, minimum: 200 },
            agreePt,
          );
          await page.mouse.click(liveAgreePt.x, liveAgreePt.y, { delay: 80 });
          loginMod.actionsExecuted++;
          const agreed = await page
            .waitForFunction(
              async () =>
                ((await window.testRuntime?.inspect?.())?.nodes ?? []).some(
                  (n) => n.text === "已同意《用户协议》与《隐私政策》",
                ),
              undefined,
              { timeout: 3_500 },
            )
            .then(() => true)
            .catch(() => false);
          if (!agreed) {
            await closeOpenLegalModalIfAny().catch(() => {});
            preAgree = await readVisibleTextSet(page);
            if (!listHasKeyword(preAgree.list, "已同意《用户协议》与《隐私政策》")) {
              const retryAgreePt = await locateWideRgb(
                { type: "wideRgb", rgb: [73, 48, 100], tol: 6, span: 45, minimum: 200 },
                agreePt,
              );
              await page.mouse.click(Math.max(bx + 36, retryAgreePt.x - 80), retryAgreePt.y, { delay: 80 });
              await page
                .waitForFunction(
                  async () =>
                    ((await window.testRuntime?.inspect?.())?.nodes ?? []).some(
                      (n) => n.text === "已同意《用户协议》与《隐私政策》",
                    ),
                  undefined,
                  { timeout: 3_000 },
                )
                .catch(() => {});
            }
          }
        }
        await waitForCanvasSettled(page, { minWaitMs: 320, maxWaitMs: 850, pollMs: 80, stableChecks: 2 });
        const afterAgree = await readVisibleTextSet(page);
        if (listHasKeyword(afterAgree.list, "已同意《用户协议》与《隐私政策》")) {
          await recordSceneCapture(
            "login",
            "login_agreement_checked",
            "登录准入页 · 已勾选合规协议可登录态",
            sysErrors - agreeErrBefore,
          );
        }

        // 1a-iv. Enter 5-Tab offline preview shell.
        await closeOpenLegalModalIfAny().catch(() => {});
        const liveEnterPt = await locateWideRgb(
          { type: "wideRgb", rgb: [217, 38, 141], tol: 10, span: 45, minimum: 200 },
          enterPt,
        );
        await page.mouse.click(liveEnterPt.x, liveEnterPt.y, { delay: 80 });
        loginMod.actionsExecuted++;
        // Allow 280ms AnimatedLoginGate exit transition to complete cleanly.
        await waitForCanvasSettled(page, { minWaitMs: 500, maxWaitMs: 1150, pollMs: 80, stableChecks: 2 });
      }

      const popOneLevel = async (expectedBackKeyword) => {
        const bx = bounds?.x ?? 0;
        const by = bounds?.y ?? 0;
        const pts = [
          { x: bx + 34, y: by + 28 },
          { x: bx + 28, y: by + 28 },
        ];
        for (const pt of pts) {
          await page.mouse.click(pt.x, pt.y, { delay: 75 });
          await waitForCanvasSettled(page, { minWaitMs: 500, maxWaitMs: 1150, pollMs: 85, stableChecks: 2 });
          const cur = await readVisibleTextSet(page);
          if (!expectedBackKeyword || listHasKeyword(cur.list, expectedBackKeyword)) {
            return true;
          }
        }
        return false;
      };

      const dismissModalViaScrim = async (modalKeyword) => {
        const bx = bounds?.x ?? 0;
        const by = bounds?.y ?? 0;
        const bw = bounds?.width ?? VIEWPORT.width;
        for (let i = 0; i < 2; i++) {
          await page.mouse.click(bx + bw / 2, by + 80, { delay: 80 });
          await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
          const cur = await readVisibleTextSet(page);
          if (!listHasKeyword(cur.list, modalKeyword)) return true;
        }
        return false;
      };

      const exploreNestedSubScene = async (parentMatcher) => {
        if (!parentMatcher?.subExplorer) return 0;
        const subStartMs = Date.now();
        const withinBudget = () => Date.now() - subStartMs < SUB_EXPLORER_BUDGET_MS;
        let subCaptured = 0;

        try {
          if (parentMatcher.subExplorer === "controller-modes") {
            const desiredKeys = [
              "universal-controller:universal_controller_manual",
              "universal-controller:universal_controller_preset_wave",
              "universal-controller:universal_controller_audio_spectrum",
              "universal-controller:universal_controller_video_sync",
              "universal-controller:universal_controller_motion_shake",
            ];
            if (desiredKeys.every((k) => capturedSceneKeys.has(k))) return 0;

            const visitVisibleModes = async (maxClicks) => {
              const btns = await scanCanvasClickTargets(page, {
                mode: "primary-btn",
                minY: 180,
                maxY: VIEWPORT.height - 40,
              });
              for (const btn of btns.slice(0, maxClicks)) {
                if (!withinBudget()) break;
                const beforeSub = await readVisibleTextSet(page);
                if (!listHasKeyword(beforeSub.list, "控频二级模式")) break;
                const subErrorsBefore = sysErrors;
                await page.mouse.click(btn.x, btn.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 560, maxWaitMs: 1250, pollMs: 90, stableChecks: 2 });
                const afterSub = await readVisibleTextSet(page);
                const diff = diffTextSets(beforeSub.set, afterSub.set);
                const subMatch = identifySecondaryScene(diff.added.length ? diff.added : afterSub.list, afterSub.list);
                if (subMatch?.moduleId === "universal-controller" && subMatch.sceneKey !== "universal_controller_home") {
                  if (await recordSecondaryCapture(subMatch, sysErrors - subErrorsBefore)) {
                    subCaptured++;
                  }
                  const backed = await popOneLevel("控频二级模式");
                  if (!backed) break;
                } else if (!listHasKeyword(afterSub.list, "控频二级模式")) {
                  const backed = await popOneLevel("控频二级模式");
                  if (!backed) break;
                }
              }
            };

            // Pass 1: top visible modes (manual, preset, audio)
            await visitVisibleModes(3);
            // Pass 2: scroll down to reveal video sync & motion shake
            if (
              withinBudget() &&
              (!capturedSceneKeys.has("universal-controller:universal_controller_video_sync") ||
                !capturedSceneKeys.has("universal-controller:universal_controller_motion_shake"))
            ) {
              const scrolled = await scrollCanvasVertical(page, bounds, 300, "auto");
              if (scrolled.moved) {
                await waitForCanvasSettled(page, { minWaitMs: 320, maxWaitMs: 850, pollMs: 80, stableChecks: 2 });
                const lowerBtns = await scanCanvasClickTargets(page, {
                  mode: "primary-btn",
                  minY: 180,
                  maxY: VIEWPORT.height - 40,
                });
                for (const btn of lowerBtns.slice(-2)) {
                  if (!withinBudget()) break;
                  const beforeSub = await readVisibleTextSet(page);
                  if (!listHasKeyword(beforeSub.list, "控频二级模式")) break;
                  const subErrorsBefore = sysErrors;
                  await page.mouse.click(btn.x, btn.y, { delay: 80 });
                  await waitForCanvasSettled(page, { minWaitMs: 560, maxWaitMs: 1250, pollMs: 90, stableChecks: 2 });
                  const afterSub = await readVisibleTextSet(page);
                  const diff = diffTextSets(beforeSub.set, afterSub.set);
                  const subMatch = identifySecondaryScene(diff.added.length ? diff.added : afterSub.list, afterSub.list);
                  if (subMatch?.moduleId === "universal-controller" && subMatch.sceneKey !== "universal_controller_home") {
                    if (await recordSecondaryCapture(subMatch, sysErrors - subErrorsBefore)) {
                      subCaptured++;
                    }
                    const backed = await popOneLevel("控频二级模式");
                    if (!backed) break;
                  } else if (!listHasKeyword(afterSub.list, "控频二级模式")) {
                    const backed = await popOneLevel("控频二级模式");
                    if (!backed) break;
                  }
                }
              }
            }
            return subCaptured;
          }

          if (parentMatcher.subExplorer === "wave-square-sub") {
            // 1. Filter panel modal ("筛选" is the rightmost #351B6B button in the top action row)
            if (withinBudget() && !capturedSceneKeys.has("wave-square:wave_square_filter_panel")) {
              const softBtns = await scanCanvasClickTargets(page, {
                mode: "primary-soft-btn",
                minY: 110,
                maxY: 300,
              });
              if (softBtns.length >= 2) {
                const filterBtn = softBtns[softBtns.length - 1];
                const errBefore = sysErrors;
                await page.mouse.click(filterBtn.x, filterBtn.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                const cur = await readVisibleTextSet(page);
                if (listHasKeyword(cur.list, "筛选条件")) {
                  if (await recordSceneCapture("wave-square", "wave_square_filter_panel", "波形广场 · 分类与排序筛选面板", sysErrors - errBefore)) {
                    subCaptured++;
                  }
                  await dismissModalViaScrim("筛选条件");
                }
                const afterFilter = await readVisibleTextSet(page);
                if (!listHasKeyword(afterFilter.list, "PUBLIC WAVES")) {
                  if (listHasKeyword(afterFilter.list, "筛选条件")) {
                    await dismissModalViaScrim("筛选条件");
                  }
                  const recheckFilter = await readVisibleTextSet(page);
                  if (!listHasKeyword(recheckFilter.list, "PUBLIC WAVES")) {
                    if (!(await popOneLevel("PUBLIC WAVES"))) return subCaptured;
                  }
                }
              }
            }

            // 2. My Waves subpage ("我的波形管理" is the leftmost #351B6B button in the top action row)
            if (
              withinBudget() &&
              !capturedSceneKeys.has("wave-square:wave_square_my_waves") &&
              listHasKeyword((await readVisibleTextSet(page)).list, "PUBLIC WAVES")
            ) {
              const softBtns = await scanCanvasClickTargets(page, {
                mode: "primary-soft-btn",
                minY: 110,
                maxY: 300,
              });
              if (softBtns.length >= 1) {
                const mineBtn = softBtns[0];
                const errBefore = sysErrors;
                await page.mouse.click(mineBtn.x, mineBtn.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 560, maxWaitMs: 1250, pollMs: 90, stableChecks: 2 });
                const cur = await readVisibleTextSet(page);
                if (listHasKeyword(cur.list, "MY WAVES") || listHasKeyword(cur.list, "新建波形")) {
                  if (await recordSceneCapture("wave-square", "wave_square_my_waves", "波形广场 · 我的波形管理", sysErrors - errBefore)) {
                    subCaptured++;
                  }
                  if (!(await popOneLevel("PUBLIC WAVES"))) return subCaptured;
                } else if (!listHasKeyword(cur.list, "PUBLIC WAVES")) {
                  if (!(await popOneLevel("PUBLIC WAVES"))) return subCaptured;
                }
              }
            }

            // 3. Wave Detail subpage ("详情试玩" is the first #7E36FF button below the tab row)
            if (
              withinBudget() &&
              !capturedSceneKeys.has("wave-square:wave_square_detail") &&
              listHasKeyword((await readVisibleTextSet(page)).list, "PUBLIC WAVES")
            ) {
              const detailBtns = await scanCanvasClickTargets(page, {
                mode: "primary-btn",
                minY: 310,
                maxY: VIEWPORT.height - 40,
              });
              for (const btn of detailBtns.slice(0, 2)) {
                if (!withinBudget()) break;
                if (!listHasKeyword((await readVisibleTextSet(page)).list, "PUBLIC WAVES")) break;
                const errBefore = sysErrors;
                await page.mouse.click(btn.x, btn.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 560, maxWaitMs: 1250, pollMs: 90, stableChecks: 2 });
                const cur = await readVisibleTextSet(page);
                if (listHasKeyword(cur.list, "WAVE DETAIL") || listHasKeyword(cur.list, "返回广场")) {
                  if (await recordSceneCapture("wave-square", "wave_square_detail", "波形广场 · 波形详情与试玩", sysErrors - errBefore)) {
                    subCaptured++;
                  }
                  await popOneLevel("PUBLIC WAVES");
                  break;
                } else if (!listHasKeyword(cur.list, "PUBLIC WAVES")) {
                  if (!(await popOneLevel("PUBLIC WAVES"))) return subCaptured;
                }
              }
            }
            return subCaptured;
          }

          if (parentMatcher.subExplorer === "remote-hub") {
            const bx = bounds?.x ?? 0;
            const bw = bounds?.width ?? VIEWPORT.width;

            // 1. Join Room ("输入口令加入房间" #351B6B button on hub)
            if (withinBudget() && !capturedSceneKeys.has("remote-interaction:remote_interaction_join_room")) {
              const softBtns = await scanCanvasClickTargets(page, {
                mode: "primary-soft-btn",
                minY: 110,
                maxY: 560,
              });
              if (softBtns.length > 0) {
                const errBefore = sysErrors;
                await page.mouse.click(softBtns[0].x, softBtns[0].y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                const cur = await readVisibleTextSet(page);
                if (listHasKeyword(cur.list, "立即加入房间") || listHasKeyword(cur.list, "请输入邀请口令")) {
                  if (await recordSceneCapture("remote-interaction", "remote_interaction_join_room", "远程互动 · 输入口令加入房间", sysErrors - errBefore)) {
                    subCaptured++;
                  }
                  // Attempt to return to hub via text link below the join card
                  const joinBtns = await scanCanvasClickTargets(page, {
                    mode: "primary-btn",
                    minY: 160,
                    maxY: 640,
                  });
                  const returnYs =
                    joinBtns.length > 0
                      ? [
                          joinBtns[joinBtns.length - 1].y + joinBtns[joinBtns.length - 1].h / 2 + 32,
                          joinBtns[joinBtns.length - 1].y + joinBtns[joinBtns.length - 1].h / 2 + 54,
                        ]
                      : [398, 422, 452, 480];
                  for (const targetY of returnYs) {
                    await page.mouse.click(bx + bw / 2, Math.min(VIEWPORT.height - 24, targetY), { delay: 75 });
                    await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 900, pollMs: 80, stableChecks: 2 });
                    const backCheck = await readVisibleTextSet(page);
                    if (listHasKeyword(backCheck.list, "创建房间 / 生成邀请口令")) break;
                  }
                }
              }
            }

            // 2. Create Room ("创建房间 / 生成邀请口令" #7E36FF button on hub)
            if (withinBudget() && !capturedSceneKeys.has("remote-interaction:remote_interaction_create_room")) {
              const curHub = await readVisibleTextSet(page);
              if (listHasKeyword(curHub.list, "创建房间 / 生成邀请口令")) {
                const primBtns = await scanCanvasClickTargets(page, {
                  mode: "primary-btn",
                  minY: 110,
                  maxY: 520,
                });
                if (primBtns.length > 0) {
                  const errBefore = sysErrors;
                  await page.mouse.click(primBtns[0].x, primBtns[0].y, { delay: 80 });
                  await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                  const cur = await readVisibleTextSet(page);
                  if (listHasKeyword(cur.list, "创建远程互动房间") || listHasKeyword(cur.list, "创建房间并生成邀请口令")) {
                    if (await recordSceneCapture("remote-interaction", "remote_interaction_create_room", "远程互动 · 创建房间与邀请口令", sysErrors - errBefore)) {
                      subCaptured++;
                    }
                  }
                }
              }
            }
            return subCaptured;
          }

          if (parentMatcher.subExplorer === "ai-chat-flow") {
            const allDone =
              capturedSceneKeys.has("ai-chat:ai_chat_streaming_room") &&
              capturedSceneKeys.has("ai-chat:ai_chat_memory_list") &&
              capturedSceneKeys.has("ai-chat:ai_chat_memory_edit");
            if (allDone) return 0;

            // Step 1: Enter Streaming Chat Room ("进入流式对话" is the first #7E36FF button)
            let inChat = false;
            const chatBtns = await scanCanvasClickTargets(page, {
              mode: "primary-btn",
              minY: 110,
              maxY: 580,
            });
            if (withinBudget() && chatBtns.length > 0) {
              const errBefore = sysErrors;
              await page.mouse.click(chatBtns[0].x, chatBtns[0].y, { delay: 80 });
              await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
              const cur = await readVisibleTextSet(page);
              if (listHasKeyword(cur.list, "语音输入 (STT)") || listHasKeyword(cur.list, "打开角色记忆库")) {
                inChat = true;
                if (await recordSceneCapture("ai-chat", "ai_chat_streaming_room", "AI 陪伴 · 流式对话主界面", sysErrors - errBefore)) {
                  subCaptured++;
                }
              }
            }

            // Step 2: Enter Memory List ("打开角色记忆库" is the bottommost #351B6B button on chat page)
            let inMemoryList = false;
            if (withinBudget() && inChat) {
              let softBtns = await scanCanvasClickTargets(page, {
                mode: "primary-soft-btn",
                minY: 160,
                maxY: VIEWPORT.height - 24,
              });
              if (softBtns.length < 2) {
                await scrollCanvasVertical(page, bounds, 220, "auto");
                await waitForCanvasSettled(page, { minWaitMs: 280, maxWaitMs: 700, pollMs: 80, stableChecks: 2 });
                softBtns = await scanCanvasClickTargets(page, {
                  mode: "primary-soft-btn",
                  minY: 160,
                  maxY: VIEWPORT.height - 24,
                });
              }
              if (softBtns.length > 0) {
                const memBtn = softBtns[softBtns.length - 1];
                const errBefore = sysErrors;
                await page.mouse.click(memBtn.x, memBtn.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                const cur = await readVisibleTextSet(page);
                if (listHasKeyword(cur.list, "新增角色记忆") || listHasKeyword(cur.list, "分类筛选")) {
                  inMemoryList = true;
                  if (await recordSceneCapture("ai-chat", "ai_chat_memory_list", "AI 陪伴 · 角色记忆库列表", sysErrors - errBefore)) {
                    subCaptured++;
                  }
                }
              }
            }

            // Step 3: Enter Memory Edit ("新增角色记忆" is the top #7E36FF button on memory list page)
            if (withinBudget() && inMemoryList && !capturedSceneKeys.has("ai-chat:ai_chat_memory_edit")) {
              const addBtns = await scanCanvasClickTargets(page, {
                mode: "primary-btn",
                minY: 100,
                maxY: 460,
              });
              if (addBtns.length > 0) {
                const errBefore = sysErrors;
                await page.mouse.click(addBtns[0].x, addBtns[0].y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                const cur = await readVisibleTextSet(page);
                if (listHasKeyword(cur.list, "记忆正文") || listHasKeyword(cur.list, "保存记忆")) {
                  if (await recordSceneCapture("ai-chat", "ai_chat_memory_edit", "AI 陪伴 · 新增与编辑角色记忆", sysErrors - errBefore)) {
                    subCaptured++;
                  }
                }
              }
            }
            return subCaptured;
          }

          if (parentMatcher.subExplorer === "mall-sub") {
            // 1. Owned filter ("已拥有" pill immediately right of active "全部状态" #351B6B pill)
            if (withinBudget() && !capturedSceneKeys.has("cosmetic-mall:cosmetic_mall_tab_mine")) {
              const allPills = await scanCanvasClickTargets(page, {
                mode: "primary-soft-btn",
                minY: 220,
                maxY: 500,
                maxW: 150,
                maxH: 46,
              });
              if (allPills.length > 0) {
                const allPill = allPills[0];
                const subtlePills = await scanCanvasClickTargets(page, {
                  mode: "subtle-pill",
                  minX: Math.round(allPill.x + allPill.w / 2 - (bounds?.x ?? 0)),
                  minY: Math.max(0, Math.round(allPill.y - (bounds?.y ?? 0) - 22)),
                  maxY: Math.min(VIEWPORT.height, Math.round(allPill.y - (bounds?.y ?? 0) + 22)),
                });
                const ownedTarget =
                  subtlePills.length > 0
                    ? subtlePills[0]
                    : { x: allPill.x + allPill.w / 2 + 38, y: allPill.y };
                const beforeText = await readVisibleTextSet(page);
                const beforeFrame = await sampleCanvasFrame(page);
                const errBefore = sysErrors;
                await page.mouse.click(ownedTarget.x, ownedTarget.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 950, pollMs: 80, stableChecks: 2 });
                const afterText = await readVisibleTextSet(page);
                const afterFrame = await sampleCanvasFrame(page);
                if (hasUiStateChanged(beforeText, beforeFrame, afterText, afterFrame)) {
                  if (
                    await recordSceneCapture(
                      "cosmetic-mall",
                      "cosmetic_mall_tab_mine",
                      "装扮商城 · 我的已拥有装扮筛选",
                      sysErrors - errBefore,
                    )
                  ) {
                    subCaptured++;
                  }
                }
                // Restore "全部状态" so full catalog & item detail render below
                await page.mouse.click(allPill.x, allPill.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 850, pollMs: 80, stableChecks: 2 });
              }
            }

            // 2. Scroll to MallItemDetailView ("场景标识：")
            let mallScroll = 0;
            if (withinBudget() && !capturedSceneKeys.has("cosmetic-mall:cosmetic_mall_item_detail")) {
              const errBefore = sysErrors;
              const scrolled = await scrollCanvasVertical(page, bounds, 560, "auto");
              if (scrolled.moved) {
                mallScroll = 560;
                await waitForCanvasSettled(page, { minWaitMs: 400, maxWaitMs: 950, pollMs: 80, stableChecks: 2 });
                const cur = await readVisibleTextSet(page);
                if (listHasKeyword(cur.list, "场景标识：")) {
                  if (await recordSceneCapture("cosmetic-mall", "cosmetic_mall_item_detail", "装扮商城 · 单品详情与试穿购买页", sysErrors - errBefore)) {
                    subCaptured++;
                  }
                }
              }
            }

            if (mallScroll > 0) {
              await scrollCanvasVertical(page, bounds, -mallScroll, "auto");
              await waitForCanvasSettled(page, { minWaitMs: 320, maxWaitMs: 850, pollMs: 80, stableChecks: 2 });
            }

            // 3. Achievement Badges tab ("成就徽章" #221537 pill in top switcher)
            if (withinBudget() && !capturedSceneKeys.has("cosmetic-mall:cosmetic_mall_badge_list")) {
              const badgePills = await scanCanvasClickTargets(page, {
                mode: "surface-pill",
                minY: 64,
                maxY: 145,
                minW: 56,
                maxW: 150,
                minH: 24,
                maxH: 48,
              });
              if (badgePills.length > 0) {
                const errBefore = sysErrors;
                await page.mouse.click(badgePills[0].x, badgePills[0].y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                const cur = await readVisibleTextSet(page);
                if (listHasKeyword(cur.list, "MY ACHIEVEMENTS") || listHasKeyword(cur.list, "已点亮徽章")) {
                  if (await recordSceneCapture("cosmetic-mall", "cosmetic_mall_badge_list", "装扮商城 · 成就徽章列表页", sysErrors - errBefore)) {
                    subCaptured++;
                  }
                }
              }
            }
            return subCaptured;
          }

          if (parentMatcher.subExplorer === "commerce-tabs") {
            let commerceScroll = 0;

            // 1. Payment channel selector view ("PAYMENT CHANNEL" / "支付方式")
            if (withinBudget() && !capturedSceneKeys.has("commerce-wallet:commerce_payment_channel_sheet")) {
              const errBefore = sysErrors;
              const scrolled = await scrollCanvasVertical(page, bounds, 160, "auto");
              if (scrolled.moved) commerceScroll += 160;
              await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 900, pollMs: 80, stableChecks: 2 });
              const cur = await readVisibleTextSet(page);
              if (listHasKeyword(cur.list, "支付方式") || listHasKeyword(cur.list, "PAYMENT CHANNEL")) {
                if (await recordSceneCapture("commerce-wallet", "commerce_payment_channel_sheet", "会员钱包 · 支付渠道选择面板", sysErrors - errBefore)) {
                  subCaptured++;
                }
              }
            }

            // 2. Membership tiers cards ("MEMBERSHIP STATUS" + VIP cards below channel selector)
            if (withinBudget() && !capturedSceneKeys.has("commerce-wallet:commerce_membership_tiers")) {
              const errBefore = sysErrors;
              const scrolled = await scrollCanvasVertical(page, bounds, 380, "auto");
              if (scrolled.moved) commerceScroll += 380;
              await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 900, pollMs: 80, stableChecks: 2 });
              const cur = await readVisibleTextSet(page);
              if (listHasKeyword(cur.list, "MEMBERSHIP STATUS") || listHasKeyword(cur.list, "立即开通")) {
                if (await recordSceneCapture("commerce-wallet", "commerce_membership_tiers", "会员钱包 · VIP 会员权益与档位页", sysErrors - errBefore)) {
                  subCaptured++;
                }
              }
            }

            if (commerceScroll > 0) {
              await scrollCanvasVertical(page, bounds, -commerceScroll, "auto");
              await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 900, pollMs: 80, stableChecks: 2 });
            }

            // 3. Switch to Wallet Ledger ("元力钱包") and Order History ("订单记录") via top #221537 segment pills
            const segmentPills = await scanCanvasClickTargets(page, {
              mode: "surface-pill",
              minY: 70,
              maxY: 260,
              minW: 70,
              maxW: 160,
              minH: 26,
              maxH: 48,
            });
            for (const pill of segmentPills.slice(0, 3)) {
              if (!withinBudget()) break;
              if (
                capturedSceneKeys.has("commerce-wallet:commerce_wallet_ledger") &&
                capturedSceneKeys.has("commerce-wallet:commerce_order_history")
              ) {
                break;
              }
              const beforeSub = await readVisibleTextSet(page);
              const errBefore = sysErrors;
              await page.mouse.click(pill.x, pill.y, { delay: 80 });
              await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
              const afterSub = await readVisibleTextSet(page);
              const diff = diffTextSets(beforeSub.set, afterSub.set);
              const subMatch = identifySecondaryScene(diff.added.length ? diff.added : afterSub.list, afterSub.list);
              if (subMatch?.moduleId === "commerce-wallet" && subMatch.sceneKey !== "commerce_wallet_hub") {
                if (await recordSecondaryCapture(subMatch, sysErrors - errBefore)) {
                  subCaptured++;
                }
              }
            }
            return subCaptured;
          }

          if (parentMatcher.subExplorer === "archive-tabs") {
            const captureRankExtras = async () => {
              const cur = await readVisibleTextSet(page);
              if (!listHasKeyword(cur.list, "排行榜与隐私控制")) return;

              if (withinBudget() && !capturedSceneKeys.has("power-rank:power_rank_privacy_settings")) {
                const toggleBtns = await scanCanvasClickTargets(page, {
                  mode: "primary-btn",
                  minY: 150,
                  maxY: 460,
                });
                if (toggleBtns.length > 0) {
                  const errBefore = sysErrors;
                  await page.mouse.click(toggleBtns[0].x, toggleBtns[0].y, { delay: 80 });
                  await waitForCanvasSettled(page, { minWaitMs: 400, maxWaitMs: 950, pollMs: 80, stableChecks: 2 });
                  const afterToggle = await readVisibleTextSet(page);
                  if (listHasKeyword(afterToggle.list, "周榜隐藏") || listHasKeyword(afterToggle.list, "保存隐私设置")) {
                    if (await recordSceneCapture("power-rank", "power_rank_privacy_settings", "元力排行榜 · 榜单隐私可见性设置", sysErrors - errBefore)) {
                      subCaptured++;
                    }
                  }
                }
              }

              if (withinBudget() && !capturedSceneKeys.has("power-rank:power_rank_share_card")) {
                const shareBtns = await scanCanvasClickTargets(page, {
                  mode: "elevated-btn",
                  minY: 200,
                  maxY: 500,
                });
                if (shareBtns.length > 0) {
                  const errBefore = sysErrors;
                  await page.mouse.click(shareBtns[shareBtns.length - 1].x, shareBtns[shareBtns.length - 1].y, { delay: 80 });
                  await waitForCanvasSettled(page, { minWaitMs: 400, maxWaitMs: 950, pollMs: 80, stableChecks: 2 });
                  const afterShare = await readVisibleTextSet(page);
                  if (listHasKeyword(afterShare.list, "分享卡 (")) {
                    if (await recordSceneCapture("power-rank", "power_rank_share_card", "元力排行榜 · 战绩海报分享卡", sysErrors - errBefore)) {
                      subCaptured++;
                    }
                  }
                }
              }
            };

            await captureRankExtras();

            const pills = await scanCanvasClickTargets(page, {
              mode: "sub-tabs",
              minY: 56,
              maxY: 140,
            });
            for (const pill of pills.slice(0, 4)) {
              if (!withinBudget()) break;
              const allArchiveDone =
                capturedSceneKeys.has("meta-archive:meta_archive_achievements") &&
                capturedSceneKeys.has("meta-archive:meta_archive_history") &&
                capturedSceneKeys.has("meta-archive:meta_archive_tsd_logs") &&
                capturedSceneKeys.has("power-rank:power_rank_list") &&
                capturedSceneKeys.has("power-rank:power_rank_privacy_settings");
              if (allArchiveDone) break;

              const beforeSub = await readVisibleTextSet(page);
              const errBefore = sysErrors;
              await page.mouse.click(pill.x, pill.y, { delay: 80 });
              await waitForCanvasSettled(page, { minWaitMs: 440, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
              const afterSub = await readVisibleTextSet(page);
              const diff = diffTextSets(beforeSub.set, afterSub.set);
              const subMatch = identifySecondaryScene(diff.added.length ? diff.added : afterSub.list, afterSub.list);
              if (subMatch && (subMatch.moduleId === "meta-archive" || subMatch.moduleId === "power-rank")) {
                if (await recordSecondaryCapture(subMatch, sysErrors - errBefore)) {
                  subCaptured++;
                }
                if (subMatch.sceneKey === "power_rank_list") {
                  await captureRankExtras();
                }
              }
            }
            return subCaptured;
          }

          if (parentMatcher.subExplorer === "content-sub") {
            // 1. Intelligence channel filter tabs (inactive #291D40 pills inside feed section)
            if (withinBudget() && !capturedSceneKeys.has("intelligence-agency:intelligence_channel_tabs")) {
              const chPills = await scanCanvasClickTargets(page, {
                mode: "elevated-btn",
                minY: 165,
                maxY: 340,
                maxW: 160,
                maxH: 44,
              });
              if (chPills.length > 0) {
                const beforeText = await readVisibleTextSet(page);
                const beforeFrame = await sampleCanvasFrame(page);
                const errBefore = sysErrors;
                await page.mouse.click(chPills[0].x, chPills[0].y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 400, maxWaitMs: 950, pollMs: 80, stableChecks: 2 });
                const afterText = await readVisibleTextSet(page);
                const afterFrame = await sampleCanvasFrame(page);
                if (hasUiStateChanged(beforeText, beforeFrame, afterText, afterFrame)) {
                  if (
                    await recordSceneCapture(
                      "intelligence-agency",
                      "intelligence_channel_tabs",
                      "元力情报局 · 频道分类切换态",
                      sysErrors - errBefore,
                    )
                  ) {
                    subCaptured++;
                  }
                }
              }
            }

            // 2. Article Safe WebView ("安全阅读" #7E36FF button on article card)
            if (withinBudget() && !capturedSceneKeys.has("intelligence-agency:intelligence_article_webview")) {
              const readBtns = await scanCanvasClickTargets(page, {
                mode: "primary-btn",
                minY: 310,
                maxY: VIEWPORT.height - 40,
              });
              if (readBtns.length > 0) {
                const errBefore = sysErrors;
                await page.mouse.click(readBtns[0].x, readBtns[0].y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 480, maxWaitMs: 1100, pollMs: 80, stableChecks: 2 });
                const cur = await readVisibleTextSet(page);
                if (listHasKeyword(cur.list, "安全 WebView 容器")) {
                  if (await recordSceneCapture("intelligence-agency", "intelligence_article_webview", "元力情报局 · 图文攻略安全 WebView 详情", sysErrors - errBefore)) {
                    subCaptured++;
                  }
                  const closeBtns = await scanCanvasClickTargets(page, {
                    mode: "primary-btn",
                    minY: 180,
                    maxY: 700,
                  });
                  if (closeBtns.length > 0) {
                    await page.mouse.click(closeBtns[0].x, closeBtns[0].y, { delay: 80 });
                    await waitForCanvasSettled(page, { minWaitMs: 440, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
                  }
                  let afterClose = await readVisibleTextSet(page);
                  if (listHasKeyword(afterClose.list, "安全 WebView 容器") && closeBtns.length > 1) {
                    const lastClose = closeBtns[closeBtns.length - 1];
                    await page.mouse.click(lastClose.x, lastClose.y, { delay: 80 });
                    await waitForCanvasSettled(page, { minWaitMs: 440, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
                    afterClose = await readVisibleTextSet(page);
                  }
                  if (listHasKeyword(afterClose.list, "安全 WebView 容器")) {
                    const dismissed = await dismissModalViaScrim("安全 WebView 容器");
                    if (!dismissed) {
                      await popOneLevel("元力情报局");
                    }
                  }
                }
              }
            }

            // 3. Favorites tab (left inactive top pill "收藏夹")
            if (withinBudget() && !capturedSceneKeys.has("intelligence-agency:intelligence_favorites")) {
              const pills = await scanCanvasClickTargets(page, {
                mode: "sub-tabs",
                minY: 56,
                maxY: 140,
              });
              for (const pill of pills) {
                if (!withinBudget()) break;
                const errBefore = sysErrors;
                await page.mouse.click(pill.x, pill.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 440, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
                const cur = await readVisibleTextSet(page);
                if (listHasKeyword(cur.list, "情报局 · 收藏夹")) {
                  if (await recordSceneCapture("intelligence-agency", "intelligence_favorites", "元力情报局 · 我的情报收藏列表", sysErrors - errBefore)) {
                    subCaptured++;
                  }
                  break;
                }
              }
            }

            // 4. Fire Spark video list (rightmost top pill "花火视频") + detail + restricted gate
            const needFireSpark =
              !capturedSceneKeys.has("meta-fire-spark:meta_fire_spark_list") ||
              !capturedSceneKeys.has("meta-fire-spark:meta_fire_spark_detail") ||
              !capturedSceneKeys.has("meta-fire-spark:meta_fire_spark_restricted_gate");
            if (withinBudget() && needFireSpark) {
              const pills = await scanCanvasClickTargets(page, {
                mode: "sub-tabs",
                minY: 56,
                maxY: 140,
              });
              let onFireSparkList = listHasKeyword((await readVisibleTextSet(page)).list, "花火视频 · 波形同步流");
              if (!onFireSparkList) {
                for (const pill of [...pills].reverse()) {
                  if (!withinBudget()) break;
                  const errBefore = sysErrors;
                  await page.mouse.click(pill.x, pill.y, { delay: 80 });
                  await waitForCanvasSettled(page, { minWaitMs: 440, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
                  const cur = await readVisibleTextSet(page);
                  if (listHasKeyword(cur.list, "花火视频 · 波形同步流")) {
                    onFireSparkList = true;
                    if (await recordSceneCapture("meta-fire-spark", "meta_fire_spark_list", "元力火种 · 花火视频列表", sysErrors - errBefore)) {
                      subCaptured++;
                    }
                    break;
                  }
                }
              }

              if (onFireSparkList && withinBudget()) {
                // Click Video 1 (unlocked) then Video 2 (VIP restricted) via right-aligned "进入播放" (#7E36FF) buttons
                for (const idx of [0, 1]) {
                  if (!withinBudget()) break;
                  if (idx === 0 && capturedSceneKeys.has("meta-fire-spark:meta_fire_spark_detail")) continue;
                  if (idx === 1 && capturedSceneKeys.has("meta-fire-spark:meta_fire_spark_restricted_gate")) continue;

                  // Ensure we are back on Fire Spark video list before clicking next item
                  if (!listHasKeyword((await readVisibleTextSet(page)).list, "花火视频 · 波形同步流")) {
                    const poppedToList = await popOneLevel("花火视频 · 波形同步流");
                    if (!poppedToList) {
                      const topPills = await scanCanvasClickTargets(page, { mode: "sub-tabs", minY: 56, maxY: 140 });
                      if (topPills.length > 0) {
                        const lastPill = topPills[topPills.length - 1];
                        await page.mouse.click(lastPill.x, lastPill.y, { delay: 80 });
                        await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 950, pollMs: 80, stableChecks: 2 });
                      }
                    }
                  }
                  if (!listHasKeyword((await readVisibleTextSet(page)).list, "花火视频 · 波形同步流")) {
                    break;
                  }

                  const playBtns = await scanCanvasClickTargets(page, {
                    mode: "primary-btn",
                    minX: 180,
                    minY: 250,
                    maxY: VIEWPORT.height - 40,
                  });
                  if (idx >= playBtns.length) break;

                  const errBefore = sysErrors;
                  await page.mouse.click(playBtns[idx].x, playBtns[idx].y, { delay: 80 });
                  await waitForCanvasSettled(page, { minWaitMs: 480, maxWaitMs: 1100, pollMs: 80, stableChecks: 2 });
                  const cur = await readVisibleTextSet(page);
                  if (listHasKeyword(cur.list, "花火同步播放详情")) {
                    const isRestricted = listHasKeyword(cur.list, "受限已停机");
                    const key = isRestricted ? "meta_fire_spark_restricted_gate" : "meta_fire_spark_detail";
                    const label = isRestricted
                      ? "元力火种 · 受限视频准入门禁"
                      : "元力火种 · 视频播放与波形同步详情";
                    if (await recordSceneCapture("meta-fire-spark", key, label, sysErrors - errBefore)) {
                      subCaptured++;
                    }
                    const stopBtns = await scanCanvasClickTargets(page, {
                      mode: "danger-btn",
                      minY: 160,
                      maxY: 600,
                    });
                    if (stopBtns.length > 0) {
                      await page.mouse.click(stopBtns[0].x, stopBtns[0].y, { delay: 80 });
                      await waitForCanvasSettled(page, { minWaitMs: 440, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
                    }
                  }
                }
              }
            }
            return subCaptured;
          }

          if (parentMatcher.subExplorer === "mine-tabs") {
            // 1. Trigger profile draft edit state ("年龄 +1" #351B6B button on mine.profile_edit)
            if (withinBudget() && !capturedSceneKeys.has("tab-profile:profile_edit_info")) {
              const editBtns = await scanCanvasClickTargets(page, {
                mode: "primary-soft-btn",
                minY: 150,
                maxY: 460,
              });
              if (editBtns.length > 0) {
                const beforeText = await readVisibleTextSet(page);
                const beforeFrame = await sampleCanvasFrame(page);
                const errBefore = sysErrors;
                await page.mouse.click(editBtns[0].x, editBtns[0].y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 380, maxWaitMs: 900, pollMs: 80, stableChecks: 2 });
                const afterText = await readVisibleTextSet(page);
                const afterFrame = await sampleCanvasFrame(page);
                if (
                  listHasKeyword(afterText.list, "有未保存更改") ||
                  hasUiStateChanged(beforeText, beforeFrame, afterText, afterFrame)
                ) {
                  if (
                    await recordSceneCapture(
                      "tab-profile",
                      "profile_edit_info",
                      "我的 · 个人资料编辑页",
                      sysErrors - errBefore,
                    )
                  ) {
                    subCaptured++;
                  }
                }
              }
            }

            // 2. Walk all 5 inactive sub-tabs (设备 / OTA / 合规 / 反馈 / 调试)
            const pills = await scanCanvasClickTargets(page, {
              mode: "sub-tabs",
              minY: 56,
              maxY: 140,
              minW: 30,
            });
            for (const pill of pills.slice(0, 6)) {
              if (!withinBudget()) break;
              const allMineDone =
                capturedSceneKeys.has("tab-profile:profile_device_slots") &&
                capturedSceneKeys.has("tab-profile:profile_mine_ota") &&
                capturedSceneKeys.has("tab-profile:profile_compliance_flow") &&
                capturedSceneKeys.has("tab-profile:profile_feedback_export") &&
                capturedSceneKeys.has("tab-profile:profile_debug_bench");
              if (allMineDone) break;

              const beforeSub = await readVisibleTextSet(page);
              const errBefore = sysErrors;
              await page.mouse.click(pill.x, pill.y, { delay: 80 });
              await waitForCanvasSettled(page, { minWaitMs: 440, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
              const afterSub = await readVisibleTextSet(page);
              const diff = diffTextSets(beforeSub.set, afterSub.set);
              const subMatch = identifySecondaryScene(diff.added.length ? diff.added : afterSub.list, afterSub.list);
              if (subMatch?.moduleId === "tab-profile" && subMatch.sceneKey !== "profile_mine_center") {
                if (await recordSecondaryCapture(subMatch, sysErrors - errBefore)) {
                  subCaptured++;
                }
              }
            }
            return subCaptured;
          }

          if (parentMatcher.subExplorer === "messages-sub") {
            // 1. Switch category filter to "系统" (first inactive #291D40 pill in filter row)
            if (withinBudget() && !capturedSceneKeys.has("message-center:message_center_system_list")) {
              const catPills = await scanCanvasClickTargets(page, {
                mode: "elevated-btn",
                minY: 155,
                maxY: 340,
                minW: 34,
                maxW: 100,
                minH: 22,
                maxH: 46,
              });
              if (catPills.length > 0) {
                const beforeText = await readVisibleTextSet(page);
                const beforeFrame = await sampleCanvasFrame(page);
                const errBefore = sysErrors;
                await page.mouse.click(catPills[0].x, catPills[0].y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 950, pollMs: 80, stableChecks: 2 });
                const afterText = await readVisibleTextSet(page);
                const afterFrame = await sampleCanvasFrame(page);
                if (hasUiStateChanged(beforeText, beforeFrame, afterText, afterFrame)) {
                  if (
                    await recordSceneCapture(
                      "message-center",
                      "message_center_system_list",
                      "消息中心 · 系统公告通知列表",
                      sysErrors - errBefore,
                    )
                  ) {
                    subCaptured++;
                  }
                }
              }
            }

            // 2. If any message item has a right-aligned "查看详情" button, open detail; else capture empty inbox state
            if (withinBudget()) {
              const detailBtns = await scanCanvasClickTargets(page, {
                mode: "primary-btn",
                minX: 180,
                minY: 360,
                maxY: VIEWPORT.height - 40,
              });
              if (detailBtns.length > 0 && !capturedSceneKeys.has("message-center:message_center_detail")) {
                const errBefore = sysErrors;
                await page.mouse.click(detailBtns[0].x, detailBtns[0].y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                const cur = await readVisibleTextSet(page);
                if (listHasKeyword(cur.list, "系统通知详情")) {
                  if (await recordSceneCapture("message-center", "message_center_detail", "消息中心 · 单条系统消息详情", sysErrors - errBefore)) {
                    subCaptured++;
                  }
                }
              } else if (!capturedSceneKeys.has("message-center:message_center_empty_inbox")) {
                const cur = await readVisibleTextSet(page);
                if (listHasKeyword(cur.list, "未读消息 0 条")) {
                  if (await recordSceneCapture("message-center", "message_center_empty_inbox", "消息中心 · 无未读消息空态", 0)) {
                    subCaptured++;
                  }
                }
              }
            }
            return subCaptured;
          }

          if (parentMatcher.subExplorer === "syncdo-tabs") {
            const pills = await scanCanvasClickTargets(page, {
              mode: "sub-tabs",
              minY: 56,
              maxY: 160,
            });
            for (const pill of pills.slice(0, 3)) {
              if (!withinBudget()) break;
              if (
                capturedSceneKeys.has("syncdo:syncdo_screen_capture") &&
                capturedSceneKeys.has("syncdo:syncdo_waveform_scripts")
              ) {
                break;
              }
              const beforeSub = await readVisibleTextSet(page);
              const subErrorsBefore = sysErrors;
              await page.mouse.click(pill.x, pill.y, { delay: 80 });
              await waitForCanvasSettled(page, { minWaitMs: 440, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
              const afterSub = await readVisibleTextSet(page);
              const diff = diffTextSets(beforeSub.set, afterSub.set);
              const subMatch = identifySecondaryScene(diff.added.length ? diff.added : afterSub.list, afterSub.list);
              if (subMatch?.moduleId === "syncdo" && subMatch.sceneKey !== "syncdo_workspace_home") {
                if (await recordSecondaryCapture(subMatch, sysErrors - subErrorsBefore)) {
                  subCaptured++;
                }
              }
            }
            return subCaptured;
          }

          if (parentMatcher.subExplorer === "garden-summon") {
            const needCatalog = !capturedSceneKeys.has("character-summon:character_summon_catalog");
            const needProfile = !capturedSceneKeys.has("character-summon:character_summon_angel_profile");
            if (!needCatalog && !needProfile) return 0;

            const beforeSub = await readVisibleTextSet(page);
            const targets = await scanCanvasClickTargets(page, {
              mode: "garden-sub",
              minY: 80,
              maxY: 540,
            });
            let onCatalog = false;
            if (withinBudget() && targets.length > 0) {
              const subErrorsBefore = sysErrors;
              await page.mouse.click(targets[0].x, targets[0].y, { delay: 80 });
              await waitForCanvasSettled(page, { minWaitMs: 620, maxWaitMs: 1350, pollMs: 90, stableChecks: 2 });
              const afterSub = await readVisibleTextSet(page);
              const diff = diffTextSets(beforeSub.set, afterSub.set);
              if (diff.added.length >= 1 || diff.removed.length >= 1) {
                const subMatch = identifySecondaryScene(diff.added.length ? diff.added : afterSub.list, afterSub.list);
                if (subMatch?.moduleId === "character-summon") {
                  onCatalog = true;
                  if (await recordSecondaryCapture(subMatch, sysErrors - subErrorsBefore)) {
                    subCaptured++;
                  }
                }
              }
            }

            if (withinBudget() && onCatalog && needProfile) {
              // Switch angel profile tab ("姿势" is the first inactive #291D40 pill in the 4-tab profile strip)
              const profPills = await scanCanvasClickTargets(page, {
                mode: "elevated-btn",
                minY: 180,
                maxY: 420,
                minW: 40,
                maxW: 120,
                minH: 24,
                maxH: 46,
              });
              if (profPills.length > 0) {
                const beforeText = await readVisibleTextSet(page);
                const beforeFrame = await sampleCanvasFrame(page);
                const errBefore = sysErrors;
                await page.mouse.click(profPills[0].x, profPills[0].y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 950, pollMs: 80, stableChecks: 2 });
                const afterText = await readVisibleTextSet(page);
                const afterFrame = await sampleCanvasFrame(page);
                if (hasUiStateChanged(beforeText, beforeFrame, afterText, afterFrame)) {
                  if (
                    await recordSceneCapture(
                      "character-summon",
                      "character_summon_angel_profile",
                      "元梦天使 · 角色详情与档案面板",
                      sysErrors - errBefore,
                    )
                  ) {
                    subCaptured++;
                  }
                }
              }
            }
            return subCaptured;
          }
        } catch {
          // Non-fatal: always return cleanly so caller restores root tab
        }

        return subCaptured;
      };

      let needsSystemUiReload = false;

      const exploreRootTabStates = async (tab, rootSnap) => {
        const bx = bounds?.x ?? 0;
        const by = bounds?.y ?? 0;
        const bw = bounds?.width ?? VIEWPORT.width;
        let rootExtras = 0;

        try {
          if (tab.key === "tab_devices") {
            // 1. Switch to "训练" segment -> capture devices_segment_gym -> switch back to "遥控" -> capture devices_segment_control
            for (const gymX of [96, 90, 104]) {
              const errBefore = sysErrors;
              await page.mouse.click(bx + gymX, by + 30, { delay: 80 });
              await waitForCanvasSettled(page, { minWaitMs: 400, maxWaitMs: 950, pollMs: 80, stableChecks: 2 });
              const cur = await readVisibleTextSet(page);
              if (listHasKeyword(cur.list, "元力训练营")) {
                if (await recordSceneCapture("tab-devices", "devices_segment_gym", "设备 Tab · 训练分段选中态", sysErrors - errBefore)) {
                  rootExtras++;
                }
                for (const ctrlX of [38, 44, 30]) {
                  const ctrlErrBefore = sysErrors;
                  await page.mouse.click(bx + ctrlX, by + 30, { delay: 80 });
                  await waitForCanvasSettled(page, { minWaitMs: 400, maxWaitMs: 950, pollMs: 80, stableChecks: 2 });
                  const backCtrl = await readVisibleTextSet(page);
                  if (listHasKeyword(backCtrl.list, "元力榜")) {
                    if (
                      await recordSceneCapture(
                        "tab-devices",
                        "devices_segment_control",
                        "设备 Tab · 遥控分段选中态",
                        sysErrors - ctrlErrBefore,
                      )
                    ) {
                      rootExtras++;
                    }
                    break;
                  }
                }
                break;
              }
            }

            // 2. Click top-right SpaceConnector pill ("连接设备") -> capture devices_device_sheet -> return
            if (!capturedSceneKeys.has("tab-devices:devices_device_sheet")) {
              const errBefore = sysErrors;
              await page.mouse.click(bx + bw - 52, by + 31, { delay: 80 });
              await waitForCanvasSettled(page, { minWaitMs: 560, maxWaitMs: 1250, pollMs: 90, stableChecks: 2 });
              const cur = await readVisibleTextSet(page);
              if (listHasKeyword(cur.list, "设备连接中心") || listHasKeyword(cur.list, "SPACE CONNECTOR")) {
                if (await recordSceneCapture("tab-devices", "devices_device_sheet", "设备 Tab · 设备连接管理中心", sysErrors - errBefore)) {
                  rootExtras++;
                }
              }
              const returned = await returnToRootTab(page, bounds, tab, rootSnap.set);
              if (!returned) needsSystemUiReload = true;
            }
          } else if (tab.key === "tab_square") {
            // 1. Capture active "视频" segment state
            if (await recordSceneCapture("tab-square", "square_segment_video", "广场 Tab · 视频分段列表态", 0)) {
              rootExtras++;
            }

            // 2. Click "类型 ▾" filter pill -> capture square_filter_expanded -> reset filters cleanly
            if (!capturedSceneKeys.has("tab-square:square_filter_expanded")) {
              const errBefore = sysErrors;
              await page.mouse.click(bx + 48, by + 80, { delay: 80 });
              await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 900, pollMs: 80, stableChecks: 2 });
              const cur = await readVisibleTextSet(page);
              if (listHasKeyword(cur.list, "重置筛选")) {
                if (await recordSceneCapture("tab-square", "square_filter_expanded", "广场 Tab · 筛选标签展开态", sysErrors - errBefore)) {
                  rootExtras++;
                }
                // Click "重置筛选" pill on right side of active filter strip (#3D1E7A)
                for (const resetY of [128, 120, 136]) {
                  await page.mouse.click(bx + bw - 54, by + resetY, { delay: 80 });
                  await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 900, pollMs: 80, stableChecks: 2 });
                  const afterReset = await readVisibleTextSet(page);
                  if (!listHasKeyword(afterReset.list, "重置筛选")) {
                    if (!isAtExpectedRoot(rootSnap.set, afterReset.set)) {
                      const returned = await returnToRootTab(page, bounds, tab, rootSnap.set);
                      if (!returned) needsSystemUiReload = true;
                    }
                    break;
                  }
                }
              } else if (!isAtExpectedRoot(rootSnap.set, cur.set)) {
                const returned = await returnToRootTab(page, bounds, tab, rootSnap.set);
                if (!returned) needsSystemUiReload = true;
              }
            }
          } else if (tab.key === "tab_universe") {
            // Scroll down to reveal "独立互动游戏" catalog -> capture universe_game_catalog_scrolled -> scroll back
            if (!capturedSceneKeys.has("tab-universe:universe_game_catalog_scrolled")) {
              const errBefore = sysErrors;
              const scrolled = await scrollCanvasVertical(page, bounds, 520, "auto");
              if (scrolled.moved) {
                await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
                if (await recordSceneCapture("tab-universe", "universe_game_catalog_scrolled", "宇宙 Tab · 独立游戏列表滚动展开态", sysErrors - errBefore)) {
                  rootExtras++;
                }
                await scrollCanvasVertical(page, bounds, -520, scrolled.method);
                await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 900, pollMs: 80, stableChecks: 2 });
              }
            }
          }
        } catch {
          const returned = await returnToRootTab(page, bounds, tab, rootSnap.set).catch(() => false);
          if (!returned) needsSystemUiReload = true;
        }
        return rootExtras;
      };

      const passOfflineLoginGateIfShown = async () => {
        const shown = await page
          .waitForFunction(
            async () => {
              const nodes = (await window.testRuntime?.inspect?.())?.nodes ?? [];
              return nodes.some((n) => n.text === "登录 / 注册");
            },
            undefined,
            { timeout: 2_500 },
          )
          .then(() => true)
          .catch(() => false);
        if (!shown) return;
        await waitForCanvasSettled(page, { minWaitMs: 450, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
        const curGate = await readVisibleTextSet(page);
        if (!listHasKeyword(curGate.list, "已同意《用户协议》与《隐私政策》")) {
          const agreeH = await page
            .waitForFunction(
              readCanvasCheck,
              { type: "wideRgb", rgb: [73, 48, 100], tol: 6, span: 45, minimum: 200 },
              { timeout: 10_000 },
            )
            .catch(() => null);
          if (agreeH) {
            const agreeP = await agreeH.jsonValue();
            await agreeH.dispose();
            if (agreeP && typeof agreeP.x === "number") {
              await page.mouse.click(agreeP.x, agreeP.y, { delay: 80 });
              await page
                .waitForFunction(
                  async () =>
                    ((await window.testRuntime?.inspect?.())?.nodes ?? []).some(
                      (n) => n.text === "已同意《用户协议》与《隐私政策》",
                    ),
                  undefined,
                  { timeout: 4_000 },
                )
                .catch(() => {});
            }
          }
        }
        const enterH = await page
          .waitForFunction(
            readCanvasCheck,
            { type: "wideRgb", rgb: [217, 38, 141], tol: 10, span: 45, minimum: 200 },
            { timeout: 10_000 },
          )
          .catch(() => null);
        if (enterH) {
          const enterP = await enterH.jsonValue();
          await enterH.dispose();
          if (enterP && typeof enterP.x === "number") {
            await page.mouse.click(enterP.x, enterP.y, { delay: 80 });
            await waitForCanvasSettled(page, { minWaitMs: 500, maxWaitMs: 1150, pollMs: 80, stableChecks: 2 });
          }
        }
      };

      const recoverSystemUiIfNavigatedAway = async (tabIndex, forceReload = false) => {
        if (!forceReload && page.url().includes("/cn.lovappen.pocketfun/")) return false;
        const r = await page.goto(`${origin}/cn.lovappen.pocketfun/`);
        if (!r?.ok()) return true;
        await page.waitForFunction(() => document.documentElement.dataset.ready === "true" && !!window.testRuntime);
        await page.waitForFunction(readCanvasCheck, { type: "paint" });
        await page.waitForTimeout(350);
        await passOfflineLoginGateIfShown();
        const b = await canvas.boundingBox();
        if (b) bounds = b;
        if (tabIndex > 0 && b) {
          const tx = 8 + ((tabIndex + 0.5) * (b.width - 16)) / 5;
          await canvas.click({ delay: 80, position: { x: tx, y: b.height - 27 } });
          await waitForCanvasSettled(page, { minWaitMs: 480, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
        }
        return true;
      };

      for (const tab of TAB_ROUTES) {
        const reloaded = await recoverSystemUiIfNavigatedAway(tab.index, needsSystemUiReload);
        if (reloaded) needsSystemUiReload = false;
        const errorsBeforeTab = sysErrors;
        if (!reloaded && tab.index > 0 && bounds) {
          const x = 8 + ((tab.index + 0.5) * (bounds.width - 16)) / 5;
          await canvas.click({ delay: 80, position: { x, y: bounds.height - 27 } });
          await waitForCanvasSettled(page, { minWaitMs: 480, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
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

        // 1b. Explore root-tab interactive segments/sheets & secondary business domain pages
        const expectedForTab = TAB_EXPECTED_SCENES[tab.key] || [];
        const allExpectedDone = () => expectedForTab.every((k) => capturedSceneKeys.has(k));
        const rootSnap = await readVisibleTextSet(page);
        let capturedOnTab = await exploreRootTabStates(tab, rootSnap);
        if (needsSystemUiReload) {
          const reloadedMidTab = await recoverSystemUiIfNavigatedAway(tab.index, true);
          if (reloadedMidTab) needsSystemUiReload = false;
        }
        const tabStartMs = Date.now();
        let scannedTotal = 0;
        let attempts = 0;
        let scrollDelta = 0;
        let scrollMethod = "auto";
        let tabAborted = false;

        try {
          for (let scrollPass = 0; scrollPass < 3 && !tabAborted; scrollPass++) {
            if (allExpectedDone()) break;
            if (attempts >= SECONDARY_MAX_CANDIDATES_PER_TAB) break;
            if (Date.now() - tabStartMs >= SECONDARY_TAB_BUDGET_MS) break;

            if (scrollPass > 0) {
              try {
                const stepY = 260;
                const scrolled = await scrollCanvasVertical(page, bounds, stepY, scrollMethod);
                if (!scrolled.moved) break;
                scrollMethod = scrolled.method;
                scrollDelta += stepY;
              } catch {
                break;
              }
            }

            const targets = await scanCanvasClickTargets(page, {
              tabKey: tab.key,
              mode: "tab",
              minY: 52,
              maxY: (bounds?.height ?? VIEWPORT.height) - 64,
            });
            scannedTotal += targets.length;
            if (targets.length === 0) continue;

            // On tab_universe, only click the first #3B1F6E button ("进入陪伴") to avoid standalone game launches
            const candidates = tab.key === "tab_universe" ? targets.slice(0, 1) : targets;
            for (const pt of candidates) {
              if (allExpectedDone()) break;
              if (attempts >= SECONDARY_MAX_CANDIDATES_PER_TAB) break;
              if (Date.now() - tabStartMs >= SECONDARY_TAB_BUDGET_MS) break;

              attempts++;
              const secErrorsBefore = sysErrors;
              try {
                await page.mouse.click(pt.x, pt.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 560, maxWaitMs: 1300, pollMs: 90, stableChecks: 2 });

                // Guard against accidental full-page navigation to a standalone game bundle
                if (await recoverSystemUiIfNavigatedAway(tab.index)) {
                  continue;
                }

                const afterClick = await readVisibleTextSet(page);
                const diff = diffTextSets(rootSnap.set, afterClick.set);
                if (diff.added.length < 2 && diff.removed.length < 2) {
                  continue;
                }

                // If a standalone game surface opened on tab_universe, exit safely and let tab_profile cover ai-chat
                if (listHasKeyword(afterClick.list, "返回 PocketFun")) {
                  const recovered = await returnToRootTab(page, bounds, tab, rootSnap.set);
                  if (!recovered || tab.key === "tab_universe") {
                    tabAborted = true;
                    needsSystemUiReload = true;
                    break;
                  }
                  continue;
                }

                let matched = identifySecondaryScene(diff.added, afterClick.list);
                if (matched?.hasWaveTerms) {
                  try {
                    // Capture UGC Terms modal BEFORE dismissing it!
                    if (
                      !capturedSceneKeys.has("wave-square:wave_square_terms_modal") &&
                      (listHasKeyword(afterClick.list, "用户生成内容使用条款") ||
                        listHasKeyword(afterClick.list, "我已滑动阅读至底部"))
                    ) {
                      if (
                        await recordSceneCapture(
                          "wave-square",
                          "wave_square_terms_modal",
                          "波形广场 · UGC 使用条款门禁弹窗",
                          sysErrors - secErrorsBefore,
                        )
                      ) {
                        capturedOnTab++;
                      }
                    }
                    const accepted = await dismissWaveTermsModalIfPresent(page);
                    if (accepted) {
                      const postTerms = await readVisibleTextSet(page);
                      const refreshed = identifySecondaryScene(
                        diffTextSets(rootSnap.set, postTerms.set).added,
                        postTerms.list,
                      );
                      if (refreshed) matched = refreshed;
                    }
                  } catch {
                    // Non-fatal: still capture wave-square even if terms modal remained
                  }
                }

                if (matched) {
                  const newlyCaptured = await recordSecondaryCapture(matched, sysErrors - secErrorsBefore);
                  if (newlyCaptured) capturedOnTab++;
                  if (matched.subExplorer) {
                    capturedOnTab += await exploreNestedSubScene(matched);
                  }
                }

                const returned = await returnToRootTab(page, bounds, tab, rootSnap.set);
                if (!returned) {
                  tabAborted = true;
                  needsSystemUiReload = true;
                  break;
                }
              } catch {
                // Non-fatal: attempt recovery to root tab before continuing
                const returned = await returnToRootTab(page, bounds, tab, rootSnap.set).catch(() => false);
                if (!returned) {
                  tabAborted = true;
                  needsSystemUiReload = true;
                  break;
                }
              }
            }
          }
        } finally {
          if (scrollDelta > 0) {
            try {
              await scrollCanvasVertical(page, bounds, -scrollDelta, scrollMethod);
            } catch {
              // Non-fatal
            }
          }
          // Capture Square Tab "波形" header segment transition after Wave Square terms have been handled
          if (tab.key === "tab_square" && !tabAborted && !capturedSceneKeys.has("tab-square:square_segment_wave")) {
            try {
              const bx = bounds?.x ?? 0;
              const by = bounds?.y ?? 0;
              for (const waveX of [96, 90, 104]) {
                const errBefore = sysErrors;
                await page.mouse.click(bx + waveX, by + 30, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 520, maxWaitMs: 1200, pollMs: 85, stableChecks: 2 });
                const cur = await readVisibleTextSet(page);
                if (
                  listHasKeyword(cur.list, "WAVE SQUARE") ||
                  listHasKeyword(cur.list, "用户生成内容使用条款")
                ) {
                  if (
                    !capturedSceneKeys.has("wave-square:wave_square_terms_modal") &&
                    listHasKeyword(cur.list, "用户生成内容使用条款")
                  ) {
                    if (
                      await recordSceneCapture(
                        "wave-square",
                        "wave_square_terms_modal",
                        "波形广场 · UGC 使用条款门禁弹窗",
                        sysErrors - errBefore,
                      )
                    ) {
                      capturedOnTab++;
                    }
                  }
                  await dismissWaveTermsModalIfPresent(page).catch(() => false);
                  if (
                    await recordSceneCapture(
                      "tab-square",
                      "square_segment_wave",
                      "广场 Tab · 波形分段列表态",
                      sysErrors - errBefore,
                    )
                  ) {
                    capturedOnTab++;
                  }
                  const returned = await returnToRootTab(page, bounds, tab, rootSnap.set);
                  if (!returned) needsSystemUiReload = true;
                  break;
                }
              }
            } catch {
              const returned = await returnToRootTab(page, bounds, tab, rootSnap.set).catch(() => false);
              if (!returned) needsSystemUiReload = true;
            }
          }
          console.log(
            `secondary explorer [${tab.key}]: scanned ${scannedTotal} targets, tried ${attempts}, captured ${capturedOnTab} secondary scenes`,
          );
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

          // Interactive gameplay / active-state capture when spec is configured
          const spec = GAME_INTERACTION_SPECS[packageId];
          if (spec) {
            try {
              const beforeText = await readVisibleTextSet(page);
              const ctaPt = await page.evaluate(({ kind, minYFrac, maxYFrac, minXFrac, maxXFrac }) => {
                const canvas = document.querySelector("#pocket");
                if (!canvas) return null;
                const rect = canvas.getBoundingClientRect();
                const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
                const W = Math.round(rect.width);
                const H = Math.round(rect.height);
                if (W <= 0 || H <= 0) return null;
                let pixels = null;
                let cw = canvas.width;
                let ch = canvas.height;
                if (gl) {
                  pixels = new Uint8Array(cw * ch * 4);
                  gl.readPixels(0, 0, cw, ch, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
                } else {
                  const ctx = canvas.getContext("2d");
                  if (!ctx) return null;
                  pixels = ctx.getImageData(0, 0, cw, ch).data;
                }
                const sx = cw / W;
                const sy = ch / H;
                const y0 = Math.max(0, Math.floor(H * minYFrac));
                const y1 = Math.min(H - 1, Math.ceil(H * maxYFrac));
                const x0 = Math.max(16, Math.floor(W * (minXFrac ?? 0)));
                const x1 = Math.min(W - 16, Math.ceil(W * (maxXFrac ?? 1)));
                let sumX = 0;
                let sumY = 0;
                let count = 0;
                for (let y = y0; y <= y1; y += 2) {
                  const py = gl ? Math.max(0, Math.min(ch - 1, ch - 1 - Math.round(y * sy))) : Math.min(ch - 1, Math.round(y * sy));
                  for (let x = x0; x < x1; x += 2) {
                    const px = Math.min(cw - 1, Math.round(x * sx));
                    const idx = (py * cw + px) * 4;
                    const r = pixels[idx];
                    const g = pixels[idx + 1];
                    const b = pixels[idx + 2];
                    let hit = false;
                    if (kind === "pink-cta") {
                      hit = r >= 135 && b >= 140 && g <= 105 && r + b >= 315;
                    } else if (kind === "violet-cta") {
                      hit = r >= 80 && r <= 155 && g <= 85 && b >= 185;
                    } else if (kind === "pink-accent") {
                      hit = r >= 200 && g >= 60 && g <= 135 && b >= 150;
                    }
                    if (hit) {
                      sumX += x;
                      sumY += y;
                      count++;
                    }
                  }
                }
                if (count < 18) return null;
                return { x: rect.left + sumX / count, y: rect.top + sumY / count };
              }, spec);

              if (ctaPt && typeof ctaPt.x === "number") {
                await page.mouse.click(ctaPt.x, ctaPt.y, { delay: 80 });
                gameMod.actionsExecuted++;
                await page.waitForTimeout(spec.settleMs ?? 600);
                const afterText = await readVisibleTextSet(page);
                const diff = diffTextSets(beforeText.set, afterText.set);
                const matchedExpected =
                  !spec.expectAny ||
                  spec.expectAny.some((kw) => listHasKeyword(afterText.list, kw));
                if (matchedExpected && (diff.added.length >= 1 || diff.removed.length >= 1)) {
                  const playAudit = await auditCanvasAndTree(page);
                  const playRel = await saveShot(page, opts.outDir, gameMeta.moduleId, opts.commit, opts.runId, "gameplay");
                  totalCaptures++;
                  gameMod.frames.gameplay = playRel;
                  gameMod.sceneLabels.gameplay = spec.label;
                  gameMod.sceneAudits.gameplay = playAudit;
                  gameMod.statesVisited++;
                  gameMod.errorCount += playAudit.passed ? 0 : playAudit.issueCount;
                }
              }
            } catch {
              // Non-fatal: keep entry screenshot if gameplay transition missed
            }
          }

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
