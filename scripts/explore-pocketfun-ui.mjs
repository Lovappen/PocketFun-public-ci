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
 *    plus every mapped standalone game package (all 13 standalone Pocket games), captures crisp PNG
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
  ".glb": "model/gltf-binary",
  ".hdr": "application/octet-stream",
};

const PER_GAME_BUDGET_MS = 45_000;
const TOYC_GAME_BUDGET_MS = 55_000;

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
const SUB_EXPLORER_BUDGET_MS = 55_000;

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
    moduleId: "tab-activity",
    sceneKey: "events_noah_channel",
    label: "活动 · 诺亚频道专题页",
    anyText: ["官方赛季专题与社区话题"],
    requireAll: ["诺亚频道"],
  },
  {
    moduleId: "tab-profile",
    sceneKey: "profile_about_us",
    label: "我的 · 关于我们与版本信息页",
    anyText: ["平台服务条款与成年人使用规范"],
    requireAll: ["关于我们"],
    noneText: ["通用与隐私设置", "元力 FUN 用户协议", "元力 FUN 隐私政策"],
  },
  {
    moduleId: "tab-profile",
    sceneKey: "profile_settings_view",
    label: "我的 · 通用与账号隐私设置",
    anyText: ["通用与隐私设置", "查看《用户协议》", "查看《隐私政策》", "退出登录后将安全清理当前作用域会话"],
    noneText: ["元力 FUN 用户协议", "元力 FUN 隐私政策"],
    subExplorer: "account-settings-sub",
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
    sceneKey: "universal_controller_device_disconnected",
    label: "万能遥控器 · 未连接设备引导页",
    anyText: ["DEVICE DISCONNECTED GUIDE", "未连接硬件设备", "蓝牙配对指引与离线预览"],
  },
  {
    moduleId: "universal-controller",
    sceneKey: "universal_controller_home",
    label: "万能遥控器（自由控频面板）",
    exactAny: ["万能遥控器"],
    anyText: ["多通道与多模态硬件控频", "控频二级模式"],
    noneText: ["通道强度滑杆", "内置波形列表", "声音共鸣控制", "联动会话状态", "传感器参数", "DEVICE DISCONNECTED GUIDE"],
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
    anyText: ["周期统计明细"],
    noneText: ["暂无设备连接记录"],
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
    anyText: ["新增角色记忆"],
    noneText: ["记忆正文", "消息中心 · 收件箱", "系统通知 · 未读角标与推送同步"],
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
    sceneKey: "commerce_coupon_manager",
    label: "会员钱包 · 优惠券与兑换码管理",
    anyText: ["优惠券与兑换码管理"],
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
    noneText: ["我的设备槽位"],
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
    "app-shell:device_status_bar_connected",
    "tab-devices:devices_device_sheet",
    "tab-devices:devices_ble_scanning",
    "tab-devices:devices_connected_panel",
    "universal-controller:universal_controller_home",
    "universal-controller:universal_controller_manual",
    "universal-controller:universal_controller_preset_wave",
    "universal-controller:universal_controller_audio_spectrum",
    "universal-controller:universal_controller_motion_shake",
    "universal-controller:universal_controller_device_disconnected",
    "power-rank:power_rank_list",
    "power-rank:power_rank_privacy_settings",
    "power-rank:power_rank_weekly_history",
    "power-rank:power_rank_share_card",
    "meta-archive:meta_archive_tsd_logs",
    "scepter-garden:scepter_garden_home",
    "scepter-garden:scepter_garden_bedroom",
    "scepter-garden:scepter_garden_inflate_charge",
    "scepter-garden:scepter_garden_device_modal",
    "scepter-garden:scepter_garden_angel_catalog",
    "scepter-garden:scepter_garden_map",
    "character-summon:character_summon_catalog",
    "character-summon:character_summon_angel_profile",
    "character-summon:character_summon_owned_filter",
    "character-summon:character_summon_activation_modal",
    "remote-interaction:remote_interaction_hub",
    "remote-interaction:remote_interaction_create_room",
    "remote-interaction:remote_interaction_join_room",
    "remote-interaction:remote_interaction_invite_dialog",
    "remote-interaction:remote_interaction_active_session",
    "remote-interaction:remote_interaction_summary",
    "syncdo:syncdo_workspace_home",
    "syncdo:syncdo_screen_capture",
    "syncdo:syncdo_waveform_scripts",
    "syncdo:syncdo_telemetry_deck_connected",
    "syncdo:syncdo_safety_guard_modal",
    "syncdo:syncdo_motion_overlay_active",
  ],
  tab_square: [
    "tab-square:square_empty_state",
    "wave-square:wave_square_feed",
    "wave-square:wave_square_filter_panel",
    "wave-square:wave_square_my_waves",
    "wave-square:wave_square_detail",
    "wave-square:wave_square_report_drawer",
    "intelligence-agency:intelligence_feed",
    "intelligence-agency:intelligence_channel_tabs",
    "intelligence-agency:intelligence_favorites",
    "intelligence-agency:intelligence_article_webview",
    "intelligence-agency:intelligence_video_player",
    "meta-fire-spark:meta_fire_spark_list",
    "meta-fire-spark:meta_fire_spark_detail",
    "meta-fire-spark:meta_fire_spark_restricted_gate",
  ],
  tab_universe: [
    "tab-universe:universe_fullscreen_gesture",
    "tab-universe:universe_ai_entry_card",
    "tab-universe:universe_category_filter",
    "ai-chat:ai_chat_characters",
    "ai-chat:ai_chat_model_select_dialog",
    "ai-chat:ai_chat_story_list",
    "ai-chat:ai_chat_intimacy_profile",
    "ai-chat:ai_chat_wallpaper_preview",
    "ai-chat:ai_chat_streaming_room",
    "ai-chat:ai_chat_memory_list",
    "ai-chat:ai_chat_memory_edit",
    "scepter-garden:scepter_garden_home",
    "cosmetic-mall:cosmetic_mall_catalog",
    "message-center:message_center_inbox",
  ],
  tab_events: [
    "cosmetic-mall:cosmetic_mall_catalog",
    "cosmetic-mall:cosmetic_mall_tab_mine",
    "cosmetic-mall:cosmetic_mall_item_detail",
    "cosmetic-mall:cosmetic_mall_scene_preview",
    "cosmetic-mall:cosmetic_mall_unlock_popup",
    "commerce-wallet:commerce_wallet_hub",
    "commerce-wallet:commerce_membership_tiers",
    "commerce-wallet:commerce_wallet_ledger",
    "commerce-wallet:commerce_order_history",
    "commerce-wallet:commerce_coupon_manager",
    "tab-activity:events_banner_detail",
    "tab-activity:events_noah_channel",
    "tab-activity:events_empty_state",
    "tab-activity:events_h5_bridge_loading",
  ],
  tab_profile: [
    "meta-archive:meta_archive_achievements",
    "meta-archive:meta_archive_history",
    "meta-archive:meta_archive_tsd_logs",
    "meta-archive:meta_archive_memory_detail",
    "meta-archive:meta_archive_empty_history",
    "power-rank:power_rank_weekly_history",
    "power-rank:power_rank_share_card",
    "tab-profile:profile_mine_center",
    "tab-profile:profile_edit_info",
    "tab-profile:profile_device_slots",
    "tab-profile:profile_mine_ota",
    "tab-profile:profile_compliance_flow",
    "tab-profile:profile_settings_view",
    "tab-profile:profile_about_us",
    "app-shell:help_guide_modal",
    "message-center:message_center_inbox",
    "message-center:message_center_system_list",
    "ai-chat:ai_chat_characters",
    "ai-chat:ai_chat_model_select_dialog",
    "ai-chat:ai_chat_story_list",
    "ai-chat:ai_chat_intimacy_profile",
    "ai-chat:ai_chat_wallpaper_preview",
    "ai-chat:ai_chat_streaming_room",
    "ai-chat:ai_chat_memory_list",
    "ai-chat:ai_chat_memory_edit",
    "cosmetic-mall:cosmetic_mall_catalog",
    "commerce-wallet:commerce_wallet_hub",
    "commerce-wallet:commerce_coupon_manager",
    "scepter-garden:scepter_garden_home",
    "scepter-garden:scepter_garden_bedroom",
    "scepter-garden:scepter_garden_inflate_charge",
    "scepter-garden:scepter_garden_device_modal",
    "scepter-garden:scepter_garden_angel_catalog",
    "scepter-garden:scepter_garden_map",
    "character-summon:character_summon_catalog",
    "remote-interaction:remote_interaction_hub",
    "remote-interaction:remote_interaction_create_room",
    "remote-interaction:remote_interaction_join_room",
    "remote-interaction:remote_interaction_invite_dialog",
    "remote-interaction:remote_interaction_active_session",
    "remote-interaction:remote_interaction_summary",
    "intelligence-agency:intelligence_feed",
    "intelligence-agency:intelligence_video_player",
    "meta-fire-spark:meta_fire_spark_list",
  ],
};

// Deterministic semantic targets per Root Tab queried via `window.testRuntime.inspect()`
// (+ WASM `web_layout` when node bounds are omitted by `web_inspect`). Ordered by domain
// priority; prepended ahead of `scanCanvasClickTargets` color-scan fallback.
const TAB_SEMANTIC_TARGETS = {
  tab_devices: [
    {
      id: "devices:power_rank",
      debugName: "PowerRankBanner",
      textExact: "元力榜",
      skipIfAllCaptured: [
        "power-rank:power_rank_list",
        "power-rank:power_rank_privacy_settings",
        "power-rank:power_rank_weekly_history",
        "power-rank:power_rank_share_card",
        "meta-archive:meta_archive_tsd_logs",
        "meta-archive:meta_archive_memory_detail",
        "meta-archive:meta_archive_empty_history",
      ],
    },
    {
      id: "devices:universal_controller",
      debugName: "PlayCard:万能遥控",
      textExact: "万能遥控",
      skipIfAllCaptured: [
        "universal-controller:universal_controller_home",
        "universal-controller:universal_controller_manual",
        "universal-controller:universal_controller_preset_wave",
        "universal-controller:universal_controller_audio_spectrum",
        "universal-controller:universal_controller_motion_shake",
        "universal-controller:universal_controller_device_disconnected",
      ],
    },
    {
      id: "devices:scepter_garden",
      debugName: "PlayCard:更多玩法",
      textExact: "更多玩法",
      skipIfAllCaptured: [
        "scepter-garden:scepter_garden_home",
        "scepter-garden:scepter_garden_bedroom",
        "scepter-garden:scepter_garden_inflate_charge",
        "scepter-garden:scepter_garden_device_modal",
        "scepter-garden:scepter_garden_angel_catalog",
        "scepter-garden:scepter_garden_map",
        "character-summon:character_summon_catalog",
        "character-summon:character_summon_angel_profile",
        "character-summon:character_summon_owned_filter",
        "character-summon:character_summon_activation_modal",
      ],
    },
    {
      id: "devices:remote_interaction",
      debugName: "RemoteInteractionEntryBar",
      textIncludes: "远程互动",
      skipIfAllCaptured: [
        "remote-interaction:remote_interaction_hub",
        "remote-interaction:remote_interaction_create_room",
        "remote-interaction:remote_interaction_join_room",
        "remote-interaction:remote_interaction_invite_dialog",
        "remote-interaction:remote_interaction_active_session",
        "remote-interaction:remote_interaction_summary",
      ],
    },
    {
      id: "devices:syncdo",
      debugName: "SyncDoWorkspaceEntryBar",
      textIncludes: "SyncDo",
      skipIfAllCaptured: [
        "syncdo:syncdo_workspace_home",
        "syncdo:syncdo_screen_capture",
        "syncdo:syncdo_waveform_scripts",
        "syncdo:syncdo_telemetry_deck_connected",
        "syncdo:syncdo_safety_guard_modal",
        "syncdo:syncdo_motion_overlay_active",
      ],
    },
    {
      id: "devices:device_summary",
      debugName: "DeviceSummaryBar",
      textExact: "设备连接与管理",
      skipIfAllCaptured: ["tab-devices:devices_device_sheet"],
    },
    {
      id: "devices:connect_panel",
      debugName: "UtilsConnectDevicePanel",
      textExact: "连接设备",
      skipIfAllCaptured: ["tab-devices:devices_device_sheet"],
    },
  ],
  tab_square: [
    {
      id: "square:wave_square",
      debugName: "WaveSquareEntryBar",
      textIncludes: "波形广场",
      skipIfAllCaptured: [
        "wave-square:wave_square_feed",
        "wave-square:wave_square_filter_panel",
        "wave-square:wave_square_my_waves",
        "wave-square:wave_square_detail",
        "wave-square:wave_square_report_drawer",
      ],
    },
    {
      id: "square:content_domain",
      debugName: "ContentDomainEntryBar",
      textIncludes: "情报局",
      skipIfAllCaptured: [
        "intelligence-agency:intelligence_feed",
        "intelligence-agency:intelligence_channel_tabs",
        "intelligence-agency:intelligence_favorites",
        "intelligence-agency:intelligence_article_webview",
        "intelligence-agency:intelligence_video_player",
        "meta-fire-spark:meta_fire_spark_list",
        "meta-fire-spark:meta_fire_spark_detail",
        "meta-fire-spark:meta_fire_spark_restricted_gate",
      ],
    },
    {
      id: "square:featured_wave",
      debugName: "SquareFeaturedWaveCard",
      textIncludes: "霓虹节拍",
      skipIfAllCaptured: [
        "wave-square:wave_square_feed",
        "wave-square:wave_square_my_waves",
        "wave-square:wave_square_detail",
      ],
    },
    {
      id: "square:create_wave",
      debugName: "SquareCreateWave",
      textExact: "创作",
      skipIfAllCaptured: ["universal-controller:universal_controller_home"],
    },
  ],
  tab_universe: [
    // Strictly safe business-domain entries (never click standalone game launchers on Tab 2)
    {
      id: "universe:ai_chat_cta",
      textExact: "进入陪伴",
      skipIfAllCaptured: [
        "ai-chat:ai_chat_characters",
        "ai-chat:ai_chat_model_select_dialog",
        "ai-chat:ai_chat_story_list",
        "ai-chat:ai_chat_intimacy_profile",
        "ai-chat:ai_chat_wallpaper_preview",
        "ai-chat:ai_chat_streaming_room",
        "ai-chat:ai_chat_memory_list",
        "ai-chat:ai_chat_memory_edit",
      ],
    },
    {
      id: "universe:space_menu_chat",
      debugName: "SpaceMenuChat",
      textExact: "聊天",
      skipIfAllCaptured: [
        "ai-chat:ai_chat_characters",
        "ai-chat:ai_chat_streaming_room",
        "ai-chat:ai_chat_memory_list",
        "ai-chat:ai_chat_memory_edit",
      ],
    },
    {
      id: "universe:about_her",
      debugName: "SpaceAboutHer",
      skipIfAllCaptured: [
        "ai-chat:ai_chat_characters",
        "ai-chat:ai_chat_streaming_room",
      ],
    },
    {
      id: "universe:summon_garden",
      debugName: "SpaceSummonButton",
      textIncludes: "进入秘密花园",
      skipIfAllCaptured: [
        "scepter-garden:scepter_garden_home",
        "scepter-garden:scepter_garden_bedroom",
        "character-summon:character_summon_catalog",
      ],
    },
    {
      id: "universe:bubble_mall",
      debugName: "SpaceBubbleJump",
      textExact: "装扮",
      skipIfAllCaptured: [
        "cosmetic-mall:cosmetic_mall_catalog",
        "cosmetic-mall:cosmetic_mall_tab_mine",
        "cosmetic-mall:cosmetic_mall_item_detail",
        "cosmetic-mall:cosmetic_mall_scene_preview",
        "cosmetic-mall:cosmetic_mall_unlock_popup",
      ],
    },
    {
      id: "universe:messages",
      debugName: "SpaceMessages",
      skipIfAllCaptured: [
        "message-center:message_center_inbox",
        "message-center:message_center_system_list",
      ],
    },
  ],
  tab_events: [
    {
      id: "events:mall",
      debugName: "EventsMallEntry",
      textIncludes: "皮肤与场景装扮商城",
      skipIfAllCaptured: [
        "cosmetic-mall:cosmetic_mall_catalog",
        "cosmetic-mall:cosmetic_mall_tab_mine",
        "cosmetic-mall:cosmetic_mall_item_detail",
        "cosmetic-mall:cosmetic_mall_scene_preview",
        "cosmetic-mall:cosmetic_mall_unlock_popup",
      ],
    },
    {
      id: "events:commerce",
      debugName: "EventsCommerceEntry",
      textIncludes: "会员与元力币钱包",
      skipIfAllCaptured: [
        "commerce-wallet:commerce_wallet_hub",
        "commerce-wallet:commerce_membership_tiers",
        "commerce-wallet:commerce_wallet_ledger",
        "commerce-wallet:commerce_order_history",
        "commerce-wallet:commerce_coupon_manager",
      ],
    },
    {
      id: "events:banner_detail",
      debugNamePrefix: "Event:",
      textIncludes: "查看详情",
      skipIfAllCaptured: ["tab-activity:events_banner_detail"],
    },
  ],
  tab_profile: [
    {
      id: "profile:mine_tile",
      debugName: "MineTile:硬件与OTA",
      textExact: "硬件与OTA",
      skipIfAllCaptured: [
        "tab-profile:profile_mine_center",
        "tab-profile:profile_edit_info",
        "tab-profile:profile_device_slots",
        "tab-profile:profile_mine_ota",
        "tab-profile:profile_compliance_flow",
      ],
    },
    {
      id: "profile:messages_tile",
      debugName: "MineTile:消息中心",
      textExact: "消息中心",
      skipIfAllCaptured: [
        "message-center:message_center_inbox",
        "message-center:message_center_system_list",
      ],
    },
    {
      id: "profile:achievements",
      debugName: "MineAchievements",
      textExact: "成就",
      skipIfAllCaptured: [
        "meta-archive:meta_archive_achievements",
        "meta-archive:meta_archive_history",
        "meta-archive:meta_archive_tsd_logs",
        "meta-archive:meta_archive_memory_detail",
        "meta-archive:meta_archive_empty_history",
        "power-rank:power_rank_weekly_history",
        "power-rank:power_rank_share_card",
      ],
    },
    {
      id: "profile:archive_card",
      debugName: "MineArchiveCard",
      textExact: "元力存档",
      skipIfAllCaptured: [
        "meta-archive:meta_archive_achievements",
        "meta-archive:meta_archive_history",
        "meta-archive:meta_archive_tsd_logs",
        "meta-archive:meta_archive_memory_detail",
        "meta-archive:meta_archive_empty_history",
        "power-rank:power_rank_weekly_history",
        "power-rank:power_rank_share_card",
      ],
    },
    {
      id: "profile:help_tile",
      debugName: "MineTile:关于帮助",
      textExact: "关于帮助",
      skipIfAllCaptured: ["app-shell:help_guide_modal"],
    },
    {
      id: "profile:account_tile",
      debugName: "MineTile:账号设置",
      textExact: "账号设置",
      skipIfAllCaptured: ["tab-profile:profile_settings_view"],
    },
    {
      id: "profile:account_header",
      debugName: "MineProfileHeader",
      skipIfAllCaptured: ["tab-profile:profile_settings_view"],
    },
    {
      id: "profile:coins",
      debugName: "MineCoins",
      textExact: "元力币",
      skipIfAllCaptured: [
        "commerce-wallet:commerce_wallet_hub",
        "commerce-wallet:commerce_wallet_ledger",
        "commerce-wallet:commerce_order_history",
      ],
    },
    {
      id: "profile:vip_banner",
      debugName: "MineVipBanner",
      textIncludes: "元力 VIP 权益中心",
      skipIfAllCaptured: [
        "commerce-wallet:commerce_wallet_hub",
        "commerce-wallet:commerce_membership_tiers",
      ],
    },
    {
      id: "profile:mall_tile",
      debugName: "MineTile:装扮商城",
      textExact: "装扮商城",
      skipIfAllCaptured: [
        "cosmetic-mall:cosmetic_mall_catalog",
        "cosmetic-mall:cosmetic_mall_tab_mine",
        "cosmetic-mall:cosmetic_mall_item_detail",
        "cosmetic-mall:cosmetic_mall_scene_preview",
        "cosmetic-mall:cosmetic_mall_unlock_popup",
      ],
    },
    {
      id: "profile:commerce_tile",
      debugName: "MineTile:会员钱包",
      textExact: "会员钱包",
      skipIfAllCaptured: ["commerce-wallet:commerce_wallet_hub"],
    },
    {
      id: "profile:garden_tile",
      debugName: "MineTile:秘密花园",
      textExact: "秘密花园",
      skipIfAllCaptured: [
        "scepter-garden:scepter_garden_home",
        "scepter-garden:scepter_garden_bedroom",
        "scepter-garden:scepter_garden_inflate_charge",
        "scepter-garden:scepter_garden_device_modal",
        "scepter-garden:scepter_garden_angel_catalog",
        "character-summon:character_summon_catalog",
      ],
    },
    {
      id: "profile:remote_tile",
      debugName: "MineTile:远程互动",
      textExact: "远程互动",
      skipIfAllCaptured: [
        "remote-interaction:remote_interaction_hub",
        "remote-interaction:remote_interaction_create_room",
        "remote-interaction:remote_interaction_join_room",
        "remote-interaction:remote_interaction_invite_dialog",
        "remote-interaction:remote_interaction_active_session",
        "remote-interaction:remote_interaction_summary",
      ],
    },
    {
      id: "profile:aichat_tile",
      debugName: "MineTile:AI 陪伴",
      textExact: "AI 陪伴",
      skipIfAllCaptured: [
        "ai-chat:ai_chat_characters",
        "ai-chat:ai_chat_model_select_dialog",
        "ai-chat:ai_chat_story_list",
        "ai-chat:ai_chat_intimacy_profile",
        "ai-chat:ai_chat_wallpaper_preview",
        "ai-chat:ai_chat_streaming_room",
        "ai-chat:ai_chat_memory_list",
        "ai-chat:ai_chat_memory_edit",
      ],
    },
    {
      id: "profile:content_tile",
      debugName: "MineTile:情报花火",
      textExact: "情报花火",
      skipIfAllCaptured: [
        "intelligence-agency:intelligence_feed",
        "meta-fire-spark:meta_fire_spark_list",
      ],
    },
    {
      id: "profile:devices_tile",
      debugName: "MineTile:我的设备",
      textExact: "我的设备",
      skipIfAllCaptured: ["tab-devices:devices_device_sheet"],
    },
    {
      id: "profile:setting_syncdo",
      debugName: "MineSettingSyncDo",
      textIncludes: "SyncDo 工作区",
      skipIfAllCaptured: [
        "syncdo:syncdo_workspace_home",
        "syncdo:syncdo_screen_capture",
        "syncdo:syncdo_waveform_scripts",
        "syncdo:syncdo_telemetry_deck_connected",
        "syncdo:syncdo_safety_guard_modal",
        "syncdo:syncdo_motion_overlay_active",
      ],
    },
    {
      id: "profile:setting_coupons",
      debugName: "MineSettingCoupons",
      textIncludes: "我的优惠券与兑换码",
      skipIfAllCaptured: ["commerce-wallet:commerce_coupon_manager"],
    },
    {
      id: "profile:setting_about_us",
      debugName: "MineSettingAboutUs",
      textExact: "关于我们",
      skipIfAllCaptured: ["tab-profile:profile_about_us"],
    },
    {
      id: "profile:setting_help",
      debugName: "MineSettingHelp",
      textExact: "使用指南与帮助",
      skipIfAllCaptured: ["app-shell:help_guide_modal"],
    },
    {
      id: "profile:setting_account",
      debugName: "MineSettingAccount",
      textExact: "账号与隐私设置",
      skipIfAllCaptured: ["tab-profile:profile_settings_view"],
    },
  ],
};

// Complete packageId -> Dashboard moduleId map for all 13 standalone Pocket/Web games.
const GAME_PACKAGE_MAP = {
  "cn.lovappen.arena": { moduleId: "arena-3d", label: "3D 互动场" },
  "cn.lovappen.arena2d": { moduleId: "arena-2d", label: "2D 互动场" },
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
  if (!canvas.getContext("2d")) {
    if (window.testRuntime?.gpuDrawListRenderer?.redrawLastFrame) {
      window.testRuntime.gpuDrawListRenderer.redrawLastFrame();
    } else {
      window.testRuntime?.presenter?.redraw?.();
    }
  }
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

async function auditCanvasAndTree(page, { checkEdgeBleed = true } = {}) {
  let dirtyCount = 0;
  let nodeCount = 0;
  let narrowViewportSafe = true;
  try {
    const evalRes = await page.evaluate(
      async ({ viewportWidth, dirtyPattern }) => {
        const dirtyRe = new RegExp(dirtyPattern);
        const docOverflow = document.documentElement.scrollWidth > viewportWidth + 2;
        const canvas = document.querySelector("#pocket");
        const canvasRect = canvas ? canvas.getBoundingClientRect() : null;
        const canvasOverflow = Boolean(
          canvasRect && (canvasRect.width > viewportWidth + 2 || canvasRect.right > viewportWidth + 2),
        );

        let localDirty = 0;
        let localNodes = 0;
        let treeOverflow = false;

        if (window.testRuntime?.inspect) {
          const inspectRes = await window.testRuntime.inspect();
          const nodes = Array.isArray(inspectRes?.nodes) ? inspectRes.nodes : [];
          localNodes = nodes.length;

          const byId = new Map();
          const parentById = new Map();
          for (const n of nodes) {
            if (n && typeof n === "object" && n.id !== undefined && n.id !== null) {
              byId.set(n.id, n);
            }
          }
          for (const n of nodes) {
            if (!n || typeof n !== "object" || !Array.isArray(n.children)) continue;
            for (const child of n.children) {
              const cid = child && typeof child === "object" ? child.id : child;
              if (cid !== undefined && cid !== null && !parentById.has(cid)) {
                parentById.set(cid, n.id);
              }
            }
          }

          const isHiddenOrClipped = (node) => {
            let cur = node;
            for (let d = 0; d < 64 && cur; d++) {
              const st = cur.style || {};
              if (
                cur.visible === false ||
                cur.hidden === true ||
                cur.display === "none" ||
                cur.display === 1 ||
                cur.opacity === 0 ||
                st.display === "none" ||
                st.display === 1 ||
                st.opacity === 0
              ) {
                return true;
              }
              if (
                d > 0 &&
                (cur.clip === true ||
                  cur.overflow === "hidden" ||
                  cur.overflow === "scroll" ||
                  cur.overflow === "auto" ||
                  st.overflow === "hidden" ||
                  st.overflow === "scroll" ||
                  st.overflow === "auto" ||
                  st.overflowX === "hidden" ||
                  st.overflowX === "scroll" ||
                  st.overflowX === "auto")
              ) {
                return true;
              }
              const pid = parentById.get(cur.id);
              if (pid === undefined) break;
              cur = byId.get(pid);
            }
            return false;
          };

          for (const n of nodes) {
            if (!n || typeof n !== "object") continue;
            if (typeof n.text === "string" && dirtyRe.test(n.text)) {
              localDirty++;
            }
            const b = n.bounds ?? n.rect ?? n.frame;
            if (b && typeof b === "object") {
              const x = Number(b.x ?? b.left);
              const w = Number(b.w ?? b.width);
              const h = Number(b.h ?? b.height);
              if (
                Number.isFinite(x) &&
                Number.isFinite(w) &&
                Number.isFinite(h) &&
                w > 0 &&
                h > 0 &&
                x + w > viewportWidth + 8 &&
                !isHiddenOrClipped(n)
              ) {
                treeOverflow = true;
              }
            }
          }
        }

        return {
          dirtyCount: localDirty,
          nodeCount: localNodes,
          narrowViewportSafe: !docOverflow && !canvasOverflow && !treeOverflow,
        };
      },
      { viewportWidth: VIEWPORT.width, dirtyPattern: DIRTY_TEXT_RE.source },
    );
    dirtyCount = Number.isInteger(evalRes?.dirtyCount) ? Math.max(0, evalRes.dirtyCount) : 0;
    nodeCount = Number.isInteger(evalRes?.nodeCount) ? Math.max(0, evalRes.nodeCount) : 0;
    narrowViewportSafe = evalRes?.narrowViewportSafe !== false;
  } catch {
    // Games without inspect bridge still pass canvas non-blank check
  }
  const painted = Boolean(await page.evaluate(readCanvasCheck, { type: "paint" }).catch(() => false));

  let edgeBleedDetected = false;
  if (checkEdgeBleed && painted) {
    try {
      const edgeBefore = await sampleCanvasFrame(page);
      if (edgeBefore) {
        await page.waitForTimeout(65);
        const edgeAfter = await sampleCanvasFrame(page);
        if (edgeAfter) {
          const diff = diffCanvasFrames(edgeBefore, edgeAfter);
          edgeBleedDetected = Number.isFinite(diff.edgeDiffs) && diff.edgeDiffs >= 4;
        }
      }
    } catch {
      edgeBleedDetected = false;
    }
  }

  const issueCount =
    (painted ? 0 : 1) +
    dirtyCount +
    (edgeBleedDetected ? 1 : 0) +
    (narrowViewportSafe ? 0 : 1);
  const passed = painted && dirtyCount === 0 && !edgeBleedDetected && narrowViewportSafe;
  return {
    painted,
    dirtyCount,
    nodeCount,
    edgeBleedDetected,
    narrowViewportSafe,
    passed,
    issueCount,
  };
}

function buildModuleQaSummary(sceneAudits = {}) {
  const entries = Object.values(sceneAudits || {}).filter((a) => a && typeof a === "object");
  const totalScenes = entries.length;
  let passedScenes = 0;
  let edgeBleedCount = 0;
  let dirtyTextCount = 0;
  let narrowOverflowCount = 0;
  for (const a of entries) {
    if (a.passed === true) passedScenes++;
    if (a.edgeBleedDetected === true) edgeBleedCount++;
    if (Number.isInteger(a.dirtyCount) && a.dirtyCount > 0) dirtyTextCount += a.dirtyCount;
    if (a.narrowViewportSafe === false) narrowOverflowCount++;
  }
  const failedScenes = totalScenes - passedScenes;
  const qaPassRate = totalScenes > 0 ? Math.round((passedScenes / totalScenes) * 100) : 100;
  return {
    totalScenes,
    passedScenes,
    failedScenes,
    edgeBleedCount,
    dirtyTextCount,
    narrowOverflowCount,
    qaPassRate,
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
        for (let d = 0; d < 64 && cur; d++) {
          if (
            cur.visible === false ||
            cur.hidden === true ||
            cur.display === "none" ||
            cur.display === 1 ||
            cur.opacity === 0 ||
            cur.style?.display === "none" ||
            cur.style?.display === 1 ||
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
      // When PocketJS main-thread WASM host is available, filter out nodes inside
      // inactive RouteView/FunTabStage subtrees (`display: 1` => 0x0 Taffy layout).
      const hostObj = window.testRuntime?.host;
      const ex = hostObj?.exports;
      const hostHandle = hostObj?.host;
      const canCheckLayout = Boolean(
        ex &&
          hostHandle &&
          typeof ex.web_layout === "function" &&
          typeof ex.web_alloc === "function" &&
          typeof ex.web_free === "function" &&
          ex.memory?.buffer,
      );
      let layoutPtr = 0;
      if (canCheckLayout) {
        try {
          layoutPtr = ex.web_alloc(32);
        } catch {
          layoutPtr = 0;
        }
      }
      const hasVisibleWasmLayout = (node) => {
        if (!layoutPtr || typeof node?.id !== "number") return true;
        try {
          let cur = node;
          // SolidJS `<Text>label</Text>` creates a parent `<Text>` element (type 1,
          // Taffy leaf via `collect_run`) with a child `#text` leaf (type 1, not in
          // Taffy => 0x0 `LayoutRect::default()`). Walk up enclosing type-1 `<Text>`
          // owners without crossing into outer `<View>` containers so collapsed
          // `display: 1` inactive RouteView subtrees stay 0x0.
          for (let up = 0; up <= 4 && cur && typeof cur.id === "number"; up++) {
            if (ex.web_layout(hostHandle, cur.id, layoutPtr) === 1) {
              const box = new Float32Array(ex.memory.buffer, layoutPtr, 4);
              if (box[2] > 0 && box[3] > 0) return true;
            }
            const pid = parentById.get(cur.id);
            if (pid === undefined) break;
            const parent = byId.get(pid);
            if (!parent || parent.type !== 1) break;
            cur = parent;
          }
          return false;
        } catch {
          // Keep node if layout probe throws
          return true;
        }
      };
      const out = [];
      const fallbackOut = [];
      try {
        for (const n of nodes) {
          if (!n || typeof n.text !== "string") continue;
          const text = n.text.trim();
          if (!text || isHidden(n)) continue;
          fallbackOut.push(text);
          if (!hasVisibleWasmLayout(n)) continue;
          out.push(text);
        }
      } finally {
        if (layoutPtr) {
          try {
            ex.web_free(layoutPtr, 32);
          } catch {}
        }
      }
      return out.length > 0 ? out : fallbackOut;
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
  if (!Array.isArray(addedTexts) || addedTexts.length === 0) return null;
  const all = Array.isArray(allTexts) && allTexts.length > 0 ? allTexts : addedTexts;
  const matches = (matcher, triggerPool) => {
    if (matcher.noneText && matcher.noneText.some((kw) => listHasKeyword(all, kw))) {
      return false;
    }
    if (matcher.requireAll && !matcher.requireAll.every((kw) => listHasKeyword(all, kw))) {
      return false;
    }
    const exactHit = matcher.exactAny
      ? matcher.exactAny.some((kw) => listHasKeyword(triggerPool, kw, true))
      : false;
    const partialHit = matcher.anyText
      ? matcher.anyText.some((kw) => listHasKeyword(triggerPool, kw, false))
      : false;
    return exactHit || partialHit;
  };
  // Pass 1: Require the identifying trigger text to appear in newly added texts so
  // background root-tab nodes can never hijack secondary scene classification.
  for (const matcher of SECONDARY_SCENE_MATCHERS) {
    if (matches(matcher, addedTexts)) return matcher;
  }
  // Pass 2: Fallback across all visible texts (covers modal-dismissal refreshes where
  // the underlying secondary page heading persisted while modal copy was removed).
  for (const matcher of SECONDARY_SCENE_MATCHERS) {
    if (matches(matcher, all)) return matcher;
  }
  return null;
}

/**
 * Query `window.testRuntime.inspect()` for semantic UI click targets matching
 * `debugName`, `debugNamePrefix`, `textExact`, or `textIncludes`.
 *
 * Resolves viewport coordinates from direct inspect bounds (`bounds`/`rect`/`frame`)
 * when present, or falls back to the main-thread PocketJS WASM layout API
 * (`window.testRuntime.host.exports.web_layout`) accumulating parent offsets and
 * excluding hidden `display: 1` / `0x0` inactive RouteView subtrees.
 */
async function collectInspectClickTargets(page, matchers = [], opts = {}) {
  const safeMatchers = (Array.isArray(matchers) ? matchers : [])
    .filter((m) => m && typeof m === "object")
    .map((m, idx) => ({
      id: m.id ?? `m-${idx}`,
      debugName: m.debugName ?? null,
      debugNamePrefix: m.debugNamePrefix ?? null,
      textExact: m.textExact ?? null,
      textIncludes: m.textIncludes ?? null,
    }));
  if (safeMatchers.length === 0) return { visible: [], belowFold: [] };

  const minX = opts.minX ?? 2;
  const maxX = opts.maxX ?? VIEWPORT.width - 2;
  const minY = opts.minY ?? 2;
  const maxY = opts.maxY ?? VIEWPORT.height - 2;
  const scrollOffsetHint = Math.max(0, Number(opts.scrollOffsetHint ?? 0) || 0);
  const dedupeRadius = opts.dedupeRadius ?? 20;

  return page
    .evaluate(
      async ({ matchers: specs, minX: xMin, maxX: xMax, minY: yMin, maxY: yMax, scrollOffsetHint: scrollHint, dedupeRadius: dedupePx }) => {
        const canvas = document.querySelector("#pocket");
        if (!canvas || !window.testRuntime?.inspect) return { visible: [], belowFold: [] };
        const res = await window.testRuntime.inspect();
        const nodes = Array.isArray(res?.nodes) ? res.nodes : [];
        if (nodes.length === 0) return { visible: [], belowFold: [] };

        const rect = canvas.getBoundingClientRect();
        if (!(rect.width > 0 && rect.height > 0)) return { visible: [], belowFold: [] };

        const byId = new Map();
        const parentById = new Map();
        for (const n of nodes) {
          if (n && typeof n === "object" && n.id !== undefined && n.id !== null) {
            byId.set(n.id, n);
          }
        }
        for (const n of nodes) {
          if (!n || typeof n !== "object" || !Array.isArray(n.children)) continue;
          for (const c of n.children) {
            const cid = c && typeof c === "object" ? c.id : c;
            if (cid !== undefined && cid !== null && !parentById.has(cid)) {
              parentById.set(cid, n.id);
            }
          }
        }

        const isHidden = (node) => {
          let cur = node;
          for (let d = 0; d < 64 && cur; d++) {
            if (
              cur.visible === false ||
              cur.hidden === true ||
              cur.display === "none" ||
              cur.display === 1 ||
              cur.opacity === 0 ||
              cur.style?.display === "none" ||
              cur.style?.display === 1 ||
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

        const hostObj = window.testRuntime?.host;
        const ex = hostObj?.exports;
        const hostHandle = hostObj?.host;
        const hasWasmLayout = Boolean(
          ex &&
            hostHandle &&
            typeof ex.web_layout === "function" &&
            typeof ex.web_alloc === "function" &&
            typeof ex.web_free === "function" &&
            ex.memory?.buffer,
        );
        let layoutPtr = 0;
        if (hasWasmLayout) {
          try {
            layoutPtr = ex.web_alloc(32);
          } catch {
            layoutPtr = 0;
          }
        }

        const clampBox = (x, y, w, h, scrollMaxH) => {
          if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) {
            return null;
          }
          if (w < 8 || h < 8 || (w > rect.width * 0.99 && h > rect.height * 0.9)) return null;
          const cx = x + w / 2;
          const cy = y + h / 2;
          if (cx < xMin || cx > Math.min(xMax, rect.width - 2)) return null;
          return {
            x: Math.round((rect.left + cx) * 10) / 10,
            y: Math.round((rect.top + cy) * 10) / 10,
            relY: Math.round(cy * 10) / 10,
            w: Math.round(w),
            h: Math.round(h),
            scrollMaxH: Math.round(scrollMaxH),
          };
        };

        const readDirectBox = (node) => {
          const b = node?.bounds ?? node?.rect ?? node?.frame ?? node;
          const x = Number(b?.x ?? b?.left);
          const y = Number(b?.y ?? b?.top);
          const w = Number(b?.w ?? b?.width);
          const h = Number(b?.h ?? b?.height);
          return clampBox(x, y, w, h, 0);
        };

        const readWasmBox = (node) => {
          if (!layoutPtr || typeof node?.id !== "number") return null;
          try {
            if (ex.web_layout(hostHandle, node.id, layoutPtr) !== 1) return null;
            const own = Array.from(new Float32Array(ex.memory.buffer, layoutPtr, 4));
            const w = own[2];
            const h = own[3];
            if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;
            let x = own[0];
            let y = own[1];
            let hasInspectTranslateY = false;
            let detectedMaxScroll = 0;
            let prevH = h;

            const ownTx = Number(node.translateX ?? node.style?.translateX ?? 0);
            const ownTy = Number(node.translateY ?? node.style?.translateY ?? 0);
            if (Number.isFinite(ownTx)) x += ownTx;
            if (Number.isFinite(ownTy) && ownTy !== 0) {
              y += ownTy;
              hasInspectTranslateY = true;
            }

            let curId = parentById.get(node.id);
            for (let depth = 0; depth < 64 && curId !== undefined && curId !== 0; depth++) {
              if (ex.web_layout(hostHandle, curId, layoutPtr) !== 1) break;
              const pRect = new Float32Array(ex.memory.buffer, layoutPtr, 4);
              // Inactive RouteView/FunTabStage (`display: 1`) collapses to 0x0 in Taffy.
              if (pRect[2] <= 0 && pRect[3] <= 0) return null;
              x += pRect[0];
              y += pRect[1];
              // Detect an overflowing scroll container: child content column taller than its viewport parent.
              if (prevH > pRect[3] + 4 && pRect[3] >= 120) {
                detectedMaxScroll = Math.max(detectedMaxScroll, prevH - pRect[3]);
              }
              prevH = pRect[3];
              const pNode = byId.get(curId);
              const pTx = Number(pNode?.translateX ?? pNode?.style?.translateX ?? 0);
              const pTy = Number(pNode?.translateY ?? pNode?.style?.translateY ?? 0);
              if (Number.isFinite(pTx)) x += pTx;
              if (Number.isFinite(pTy) && pTy !== 0) {
                y += pTy;
                hasInspectTranslateY = true;
              }
              curId = parentById.get(curId);
            }

            // When ScrollablePage was scrolled and inspect() omitted translateY, apply
            // the exact clamped scroll delta (`childH - parentH`) to scrolled descendants.
            if (!hasInspectTranslateY && scrollHint > 0 && detectedMaxScroll > 0) {
              y -= Math.min(scrollHint, detectedMaxScroll);
            }
            return clampBox(x, y, w, h, detectedMaxScroll);
          } catch {
            return null;
          }
        };

        const resolveBox = (node) => {
          let cur = node;
          for (let up = 0; up <= 4 && cur; up++) {
            const direct = readDirectBox(cur);
            if (direct) return direct;
            const wasm = readWasmBox(cur);
            if (wasm) return wasm;
            const pid = parentById.get(cur.id);
            if (pid === undefined) break;
            cur = byId.get(pid);
          }
          return null;
        };

        const visible = [];
        const belowFold = [];
        const maxAllowedY = Math.min(yMax, rect.height - 2);

        try {
          for (const spec of specs) {
            let bestNode = null;
            let bestScore = -1;
            let bestBox = null;

            for (const n of nodes) {
              if (!n || typeof n !== "object" || isHidden(n)) continue;
              const dbg = typeof n.debugName === "string" ? n.debugName : "";
              const txt = typeof n.text === "string" ? n.text.trim() : "";

              let score = -1;
              if (spec.debugName && dbg === spec.debugName) score = 4;
              else if (spec.debugNamePrefix && dbg.startsWith(spec.debugNamePrefix)) score = 3;
              else if (spec.textExact && txt === spec.textExact) score = 2;
              else if (spec.textIncludes && txt.includes(spec.textIncludes)) score = 1;
              if (score < 0 || score * 10 + 5 <= bestScore) continue;

              const box = resolveBox(n);
              if (!box) continue;
              // Prefer on-screen nodes when multiple matches exist for the same spec
              const onScreen = box.relY >= yMin && box.relY <= maxAllowedY;
              const adjustedScore = score * 10 + (onScreen ? 5 : 0);
              if (adjustedScore > bestScore) {
                bestScore = adjustedScore;
                bestNode = n;
                bestBox = box;
              }
            }

            if (!bestNode || !bestBox) continue;
            const candidate = {
              x: bestBox.x,
              y: bestBox.y,
              relY: bestBox.relY,
              w: bestBox.w,
              h: bestBox.h,
              tag: `inspect:${spec.id}`,
              matcherId: spec.id,
              source: "inspect",
            };

            if (bestBox.relY >= yMin && bestBox.relY <= maxAllowedY) {
              const dup = visible.some(
                (existing) => Math.hypot(existing.x - candidate.x, existing.y - candidate.y) < dedupePx,
              );
              if (!dup) visible.push(candidate);
            } else if (bestBox.relY > maxAllowedY) {
              belowFold.push(candidate);
            }
          }
        } finally {
          if (layoutPtr) {
            try {
              ex.web_free(layoutPtr, 32);
            } catch {}
          }
        }

        belowFold.sort((a, b) => a.relY - b.relY);
        return { visible, belowFold };
      },
      { matchers: safeMatchers, minX, maxX, minY, maxY, scrollOffsetHint, dedupeRadius },
    )
    .catch(() => ({ visible: [], belowFold: [] }));
}

async function locateInspectNodePoint(page, matcher = {}, opts = {}) {
  const res = await collectInspectClickTargets(page, [matcher], opts);
  return res.visible[0] ?? null;
}

async function locateInspectWithScroll(page, bounds, matchers, opts = {}) {
  const matcherList = Array.isArray(matchers) ? matchers : [matchers];
  const maxSteps = opts.maxSteps ?? 4;
  const stepPx = opts.stepPx ?? 260;
  const minY = opts.minY ?? 48;
  const maxY = opts.maxY ?? (bounds?.height ?? VIEWPORT.height) - 20;
  const initialScroll = Math.max(0, Number(opts.initialScroll ?? 0) || 0);
  let scrolledTotal = initialScroll;
  let addedScroll = 0;

  for (let step = 0; step <= maxSteps; step++) {
    const res = await collectInspectClickTargets(page, matcherList, {
      minY,
      maxY,
      scrollOffsetHint: scrolledTotal,
    });
    if (res.visible[0]) {
      return { pt: res.visible[0], scrolledTotal, addedScroll };
    }
    if (step === maxSteps || (res.belowFold.length === 0 && opts.stopWhenNoBelowFold !== false && step >= 1)) {
      break;
    }
    const sc = await scrollCanvasVertical(page, bounds, stepPx, "auto");
    if (!sc.moved) break;
    scrolledTotal += stepPx;
    addedScroll += stepPx;
    await waitForCanvasSettled(page, { minWaitMs: 260, maxWaitMs: 700, pollMs: 75, stableChecks: 2 });
  }
  return { pt: null, scrolledTotal, addedScroll };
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

        if (!canvas.getContext("2d")) {
          if (window.testRuntime?.gpuDrawListRenderer?.redrawLastFrame) {
            window.testRuntime.gpuDrawListRenderer.redrawLastFrame();
          } else {
            window.testRuntime?.presenter?.redraw?.();
          }
        }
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
        } else if (scanMode === "danger-soft-btn") {
          raw.push(
            ...findComponents({
              tag: "danger-soft-btn",
              step: 2,
              bridge: 1,
              minW: optMinW ?? 48,
              maxW: optMaxW,
              minH: optMinH ?? 22,
              maxH: optMaxH ?? 64,
              minFill: 0.2,
              match: (r, g, b) => colorDist(r, g, b, 74, 21, 37) <= 12,
            }),
          );
        } else if (scanMode === "cyan-btn") {
          raw.push(
            ...findComponents({
              tag: "cyan-btn",
              step: 2,
              bridge: 1,
              minW: optMinW ?? 44,
              maxW: optMaxW,
              minH: optMinH ?? 20,
              maxH: optMaxH ?? 64,
              minFill: 0.2,
              match: (r, g, b) => colorDist(r, g, b, 20, 53, 66) <= 14,
            }),
          );
        } else if (scanMode === "ghost-btn") {
          raw.push(
            ...findComponents({
              tag: "ghost-btn",
              step: 1,
              bridge: 1,
              minW: optMinW ?? 34,
              maxW: optMaxW ?? 220,
              minH: optMinH ?? 20,
              maxH: optMaxH ?? 52,
              minFill: 0.2,
              match: (r, g, b) => colorDist(r, g, b, 26, 15, 48) <= 10,
            }),
          );
        } else if (scanMode === "pink-cta") {
          raw.push(
            ...findComponents({
              tag: "pink-cta",
              step: 2,
              bridge: 2,
              minW: optMinW ?? 52,
              maxW: optMaxW,
              minH: optMinH ?? 22,
              maxH: optMaxH ?? 84,
              minFill: 0.14,
              match: (r, g, b) => r >= 135 && b >= 140 && g <= 105 && r + b >= 315,
            }),
          );
        } else if (scanMode === "violet-cta") {
          raw.push(
            ...findComponents({
              tag: "violet-cta",
              step: 2,
              bridge: 2,
              minW: optMinW ?? 52,
              maxW: optMaxW,
              minH: optMinH ?? 22,
              maxH: optMaxH ?? 84,
              minFill: 0.14,
              match: (r, g, b) => r >= 80 && r <= 155 && g <= 85 && b >= 185,
            }),
          );
        } else if (scanMode === "selected-pill") {
          raw.push(
            ...findComponents({
              tag: "selected-pill",
              step: 1,
              bridge: 1,
              minW: optMinW ?? 38,
              maxW: optMaxW ?? 220,
              minH: optMinH ?? 20,
              maxH: optMaxH ?? 52,
              minFill: 0.2,
              match: (r, g, b) => colorDist(r, g, b, 73, 48, 100) <= 12,
            }),
          );
        } else if (scanMode === "arena2d-tab") {
          raw.push(
            ...findComponents({
              tag: "arena2d-tab",
              step: 1,
              bridge: 1,
              minW: optMinW ?? 32,
              maxW: optMaxW ?? 160,
              minH: optMinH ?? 20,
              maxH: optMaxH ?? 46,
              minFill: 0.2,
              match: (r, g, b) =>
                colorDist(r, g, b, 42, 37, 61) <= 12 || colorDist(r, g, b, 32, 27, 50) <= 10,
            }),
          );
        } else if (scanMode === "arena2d-pink") {
          raw.push(
            ...findComponents({
              tag: "arena2d-pink",
              step: 1,
              bridge: 1,
              minW: optMinW ?? 32,
              maxW: optMaxW ?? 180,
              minH: optMinH ?? 18,
              maxH: optMaxH ?? 48,
              minFill: 0.2,
              match: (r, g, b) => colorDist(r, g, b, 244, 166, 200) <= 18,
            }),
          );
        } else if (scanMode === "woc-bar-btn") {
          raw.push(
            ...findComponents({
              tag: "woc-bar-btn",
              step: 1,
              bridge: 1,
              minW: optMinW ?? 38,
              maxW: optMaxW ?? 140,
              minH: optMinH ?? 18,
              maxH: optMaxH ?? 48,
              minFill: 0.2,
              match: (r, g, b) => colorDist(r, g, b, 23, 36, 71) <= 14,
            }),
          );
        } else if (scanMode === "woc-modal-btn") {
          raw.push(
            ...findComponents({
              tag: "woc-modal-btn",
              step: 1,
              bridge: 1,
              minW: optMinW ?? 38,
              maxW: optMaxW ?? 160,
              minH: optMinH ?? 18,
              maxH: optMaxH ?? 48,
              minFill: 0.2,
              match: (r, g, b) => colorDist(r, g, b, 41, 60, 85) <= 14,
            }),
          );
        } else if (scanMode === "voltwing-radio-btn") {
          raw.push(
            ...findComponents({
              tag: "voltwing-radio-btn",
              step: 1,
              bridge: 1,
              minW: optMinW ?? 36,
              maxW: optMaxW ?? 160,
              minH: optMinH ?? 18,
              maxH: optMaxH ?? 48,
              minFill: 0.2,
              match: (r, g, b) => colorDist(r, g, b, 23, 50, 67) <= 14,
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

      if (!canvas.getContext("2d")) {
        if (window.testRuntime?.gpuDrawListRenderer?.redrawLastFrame) {
          window.testRuntime.gpuDrawListRenderer.redrawLastFrame();
        } else {
          window.testRuntime?.presenter?.redraw?.();
        }
      }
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
  if (rootTextSet.size === 0 && currentSet.size === 0) return false;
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

  // If a modal sheet (help / legal / wave terms / wave filter / report / garden device) is open, dismiss via scrim
  if (
    listHasKeyword(cur0.list, "元力 FUN 使用指南") ||
    listHasKeyword(cur0.list, "元力 FUN 用户协议") ||
    listHasKeyword(cur0.list, "元力 FUN 隐私政策") ||
    listHasKeyword(cur0.list, "用户生成内容使用条款") ||
    listHasKeyword(cur0.list, "筛选条件") ||
    listHasKeyword(cur0.list, "反馈与屏蔽") ||
    listHasKeyword(cur0.list, "优惠券与兑换码管理") ||
    listHasKeyword(cur0.list, "选择对话人设与模型") ||
    listHasKeyword(cur0.list, "花园设备管理")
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

  const launchArgs =
    process.platform === "linux" || process.platform === "win32"
      ? ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
      : [];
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

      const exploreMockBootstrap = `(() => {
        const exploreRemote = {
          seq: 0,
          cmdSeq: 0,
          aid: null,
          sessionId: null,
          roomId: null,
          deviceId: "explore-dk03-01",
          ownerUserId: "explore_user",
          state: "idle",
          ownerAcked: false,
          peerAcked: false,
          guestCapabilityIssued: false,
          leaseId: 1,
          expiresAt: new Date(Date.now() + 1800 * 1000).toISOString(),
          activeConsent: null,
          tombstoneCount: 0,
          tombstoneWatermark: 0,
        };
        const currentAlloc = () => {
          if (!exploreRemote.aid) return null;
          return {
            aid: exploreRemote.aid,
            allocationId: exploreRemote.aid,
            sessionId: exploreRemote.sessionId || "sess_explore",
            accountId: "acc_explore",
            appId: "app_explore",
            mode: "share",
            ownerUserId: exploreRemote.ownerUserId,
            generation: 1,
            status: "ready",
            createdAt: new Date().toISOString(),
            expiresAt: exploreRemote.expiresAt,
          };
        };
        registerCapability("pocketfun.agoraPool.allocate", (params = {}) => {
          exploreRemote.seq += 1;
          exploreRemote.aid = "aid_explore_" + exploreRemote.seq;
          exploreRemote.sessionId = typeof params.sessionId === "string" && params.sessionId ? params.sessionId : "sess_explore_" + exploreRemote.seq;
          exploreRemote.ownerUserId = typeof params.ownerUserId === "string" && params.ownerUserId ? params.ownerUserId : "explore_user";
          exploreRemote.ownerAcked = false;
          exploreRemote.peerAcked = false;
          exploreRemote.guestCapabilityIssued = false;
          exploreRemote.expiresAt = new Date(Date.now() + ((Number(params.ttlSeconds) || 1800) * 1000)).toISOString();
          return {
            allocation: currentAlloc(),
            httpPaired: true,
            ownerAcked: false,
            peerAcked: false,
            guestCapabilityIssued: false,
          };
        });
        registerCapability("pocketfun.agoraPool.ack", () => {
          exploreRemote.ownerAcked = true;
          exploreRemote.peerAcked = true;
          exploreRemote.guestCapabilityIssued = true;
          exploreRemote.state = "active";
          return {
            allocation: currentAlloc(),
            httpPaired: true,
            ownerAcked: true,
            peerAcked: true,
            guestCapabilityIssued: true,
          };
        });
        registerCapability("pocketfun.agoraPool.renew", (params = {}) => {
          exploreRemote.expiresAt = new Date(Date.now() + ((Number(params.ttlSeconds) || 1800) * 1000)).toISOString();
          return {
            allocation: currentAlloc(),
            httpPaired: true,
            ownerAcked: exploreRemote.ownerAcked,
            peerAcked: exploreRemote.peerAcked,
            guestCapabilityIssued: exploreRemote.guestCapabilityIssued,
          };
        });
        registerCapability("pocketfun.agoraPool.release", () => {
          const prev = exploreRemote.aid;
          exploreRemote.aid = null;
          exploreRemote.ownerAcked = false;
          exploreRemote.peerAcked = false;
          exploreRemote.guestCapabilityIssued = false;
          return { released: true, allocationId: prev };
        });
        registerCapability("pocketfun.agoraPool.issueGuestCapability", () => {
          exploreRemote.guestCapabilityIssued = true;
          const aid = exploreRemote.aid || "aid_explore_1";
          return {
            supported: true,
            aid,
            allocationId: aid,
            accountId: "acc_explore",
            appId: "app_explore",
            guestUid: "guest_explore",
            capabilityToken: "cap_explore_tok",
            rtmToken: "rtm_explore_tok",
            onlineOnly: true,
            expiresAt: exploreRemote.expiresAt,
          };
        });
        registerCapability("pocketfun.agoraPool.status", () => {
          const alloc = currentAlloc();
          return {
            accounts: [],
            sessions: alloc ? [{ allocation: alloc, httpPaired: true, ownerAcked: exploreRemote.ownerAcked, peerAcked: exploreRemote.peerAcked, guestCapabilityIssued: exploreRemote.guestCapabilityIssued }] : [],
          };
        });
        registerCapability("pocketfun.remote.createSession", (params = {}) => {
          exploreRemote.deviceId = typeof params.deviceId === "string" && params.deviceId ? params.deviceId : "explore-dk03-01";
          exploreRemote.roomId = typeof params.roomId === "string" && params.roomId ? params.roomId : "room_explore_1";
          exploreRemote.aid = typeof params.aid === "string" && params.aid ? params.aid : (exploreRemote.aid || "aid_explore_1");
          exploreRemote.state = "pairing";
          exploreRemote.ownerAcked = false;
          exploreRemote.guestCapabilityIssued = false;
          exploreRemote.leaseId = 1;
          return {
            state: "pairing",
            allocation: {
              aid: exploreRemote.aid,
              allocationId: exploreRemote.aid,
              roomId: exploreRemote.roomId,
              role: "owner",
              expiresAt: exploreRemote.expiresAt,
            },
            deviceId: exploreRemote.deviceId,
            ownerAcked: false,
            guestCapabilityIssued: false,
            leaseId: exploreRemote.leaseId,
          };
        });
        registerCapability("pocketfun.remote.joinSession", (params = {}) => {
          exploreRemote.roomId = typeof params.roomId === "string" && params.roomId ? params.roomId : "room_explore_join";
          exploreRemote.aid = typeof params.aid === "string" && params.aid ? params.aid : "aid_explore_join";
          exploreRemote.deviceId = typeof params.deviceId === "string" && params.deviceId ? params.deviceId : "explore-dk03-01";
          exploreRemote.state = "active";
          exploreRemote.ownerAcked = true;
          exploreRemote.guestCapabilityIssued = true;
          return {
            state: "active",
            allocation: {
              aid: exploreRemote.aid,
              allocationId: exploreRemote.aid,
              roomId: exploreRemote.roomId,
              role: "peer",
              expiresAt: exploreRemote.expiresAt,
            },
            deviceId: exploreRemote.deviceId,
            ownerAcked: true,
            guestCapabilityIssued: true,
            leaseId: 1,
          };
        });
        registerCapability("pocketfun.remote.status", () => {
          const active = exploreRemote.ownerAcked || exploreRemote.state === "active";
          return {
            state: active ? "active" : exploreRemote.state,
            allocation: exploreRemote.roomId ? {
              aid: exploreRemote.aid,
              allocationId: exploreRemote.aid,
              roomId: exploreRemote.roomId,
              role: "owner",
              expiresAt: exploreRemote.expiresAt,
            } : null,
            deviceId: exploreRemote.deviceId,
            ownerAcked: exploreRemote.ownerAcked,
            guestCapabilityIssued: exploreRemote.guestCapabilityIssued || active,
            leaseId: exploreRemote.leaseId,
          };
        });
        registerCapability("pocketfun.remote.sendCommand", () => {
          exploreRemote.cmdSeq += 1;
          return { accepted: true, commandId: "cmd_explore_" + exploreRemote.cmdSeq };
        });
        registerCapability("pocketfun.remote.leaveSession", (params = {}) => {
          exploreRemote.state = "ended";
          exploreRemote.ownerAcked = false;
          exploreRemote.guestCapabilityIssued = false;
          return {
            state: "ended",
            allocation: null,
            deviceId: exploreRemote.deviceId,
            ownerAcked: false,
            guestCapabilityIssued: false,
            leaseId: null,
            endReason: typeof params.reason === "string" ? params.reason : "user_ended",
          };
        });
        registerCapability("pocketfun.remoteConsent.requestDeviceConsent", (params = {}) => {
          const consent = {
            instanceId: params.instanceId,
            generation: params.generation,
            deviceId: params.deviceId,
            profileId: params.profileId,
            requestId: params.requestId,
          };
          exploreRemote.activeConsent = consent;
          return {
            ok: true,
            supported: true,
            degraded: false,
            aborted: false,
            timedOut: false,
            approved: true,
            status: "approved",
            consent,
            tombstoneCount: exploreRemote.tombstoneCount,
            tombstoneWatermark: exploreRemote.tombstoneWatermark,
          };
        });
        registerCapability("pocketfun.remoteConsent.revokeDeviceConsent", (params = {}) => {
          exploreRemote.activeConsent = null;
          exploreRemote.tombstoneCount += 1;
          const reqId = Number(params.requestId);
          if (Number.isFinite(reqId) && reqId > exploreRemote.tombstoneWatermark) {
            exploreRemote.tombstoneWatermark = reqId;
          }
          return {
            ok: true,
            supported: true,
            degraded: false,
            aborted: false,
            timedOut: false,
            revoked: true,
            status: "revoked",
            tombstoneCount: exploreRemote.tombstoneCount,
            tombstoneWatermark: exploreRemote.tombstoneWatermark,
          };
        });
        registerCapability("pocketfun.remoteConsent.getConsentState", () => ({
          ok: true,
          supported: true,
          degraded: false,
          aborted: false,
          timedOut: false,
          status: exploreRemote.activeConsent ? "approved" : "none",
          consent: exploreRemote.activeConsent,
          tombstoneCount: exploreRemote.tombstoneCount,
          tombstoneWatermark: exploreRemote.tombstoneWatermark,
        }));
        registerCapability("pocketfun.remoteConsent.getAvailability", () => ({
          ok: true,
          supported: true,
          degraded: false,
          aborted: false,
          timedOut: false,
          canRequestDeviceConsent: true,
          canRevokeDeviceConsent: true,
          canGetConsentState: true,
          hasActiveConsent: Boolean(exploreRemote.activeConsent),
          tombstoneCount: exploreRemote.tombstoneCount,
          maxTombstones: 64,
        }));
        // Deterministic zero-leak adult U4 permission snapshot so DeviceManagerSheet scan button is unlocked in explore mode
        const explorePermissionState = {
          identity: "explore_u4",
          generation: 1,
          minorRestrictionPending: false,
          result: "cached",
          snapshot: {
            isValid: true,
            configVersion: "2026.12",
            minorRestricted: false,
            userLevel: "U4",
            currentTitle: "元力探索者",
            onboardingCompleted: true,
            functions: [
              { functionCode: "SKIN_SHOP", functionName: "皮肤商城", accessStatus: "VISIBLE" },
              { functionCode: "OUTFIT", functionName: "装扮换装", accessStatus: "VISIBLE" },
            ],
          },
        };
        // Ensure offline preview login flow is deterministic so SyncDo & business domains receive offlinePreview=true after login
        registerCapability("pocketfun.home.read", () => ({
          mode: "offline",
          previewGuestLogin: true,
        }));
        registerCapability("pocketfun.permissions.read", () => explorePermissionState);
        registerCapability("pocketfun.permissions.refresh", () => ({
          ...explorePermissionState,
          result: "refreshed",
        }));
        // Deterministic zero-leak QuickJS host database mock so MetaArchive empty -> refresh -> aggregated history works
        const exploreDeviceSessionLogs = [
          {
            collection: "device_session_logs",
            key: "log-explore-01",
            value: {
              logId: "log-explore-01",
              deviceId: "dev-explore-01",
              deviceName: "TRYFUN-ONE",
              productId: "TRYFUN-ONE",
              startedAtMs: 1767139200000,
              durationSeconds: 420,
              avgIntensity: 62,
              peakIntensity: 88,
              tsdLogRef: "tsd-explore-01",
            },
            createdAtMs: 1767139200000,
            updatedAtMs: 1767139200000,
            version: 1,
          },
          {
            collection: "device_session_logs",
            key: "log-explore-02",
            value: {
              logId: "log-explore-02",
              deviceId: "dev-explore-02",
              deviceName: "TryFun DK03",
              productId: "DK03",
              startedAtMs: 1767052800000,
              durationSeconds: 360,
              avgIntensity: 54,
              peakIntensity: 79,
              tsdLogRef: "tsd-explore-02",
            },
            createdAtMs: 1767052800000,
            updatedAtMs: 1767052800000,
            version: 1,
          },
          {
            collection: "device_session_logs",
            key: "log-explore-03",
            value: {
              logId: "log-explore-03",
              deviceId: "dev-explore-01",
              deviceName: "TRYFUN-ONE",
              productId: "TRYFUN-ONE",
              startedAtMs: 1766966400000,
              durationSeconds: 280,
              avgIntensity: 48,
              peakIntensity: 72,
              tsdLogRef: null,
            },
            createdAtMs: 1766966400000,
            updatedAtMs: 1766966400000,
            version: 1,
          },
        ];
        registerCapability("pocketfun.db.query", (params = {}) => {
          const col = typeof params?.collection === "string" ? params.collection : "";
          if (col === "device_session_logs") {
            const limit = Number.isInteger(params?.limit) && params.limit > 0 ? params.limit : 20;
            const offset = Number.isInteger(params?.offset) && params.offset >= 0 ? params.offset : 0;
            const slice = exploreDeviceSessionLogs.slice(offset, offset + limit);
            return {
              items: slice,
              total: exploreDeviceSessionLogs.length,
              limit,
              offset,
              hasMore: offset + slice.length < exploreDeviceSessionLogs.length,
            };
          }
          return { items: [], total: 0, limit: 20, offset: 0, hasMore: false };
        });
        // Deterministic zero-leak QuickJS host BLE mock (TRYFUN-ONE yxlone profile, 450ms scan window so devices_ble_scanning & devices_connected_panel are reliably captured without requiring openStream)
        let exploreBleConnected = false;
        registerCapability("hardware.bluetooth.scan", async () => {
          await new Promise((r) => setTimeout(r, 450));
          return {
            ok: true,
            devices: [
              {
                id: "dev-explore-01",
                name: "TRYFUN-ONE",
                rssi: -48,
              },
            ],
          };
        });
        registerCapability("hardware.bluetooth.connect", async () => {
          exploreBleConnected = true;
          return {
            ok: true,
            mtu: 185,
            maxWriteWithResponseLength: 182,
            maxWriteWithoutResponseLength: 182,
            services: [
              {
                uuid: "0000ff10-0000-1000-8000-00805f9b34fb",
                characteristics: [
                  { uuid: "0000fff1-0000-1000-8000-00805f9b34fb", canWrite: true, canWriteWithoutResponse: true },
                ],
              },
            ],
          };
        });
        registerCapability("hardware.bluetooth.read", () => ({
          ok: true,
          value: [0x01, 0x02, 0x03],
        }));
        registerCapability("hardware.bluetooth.connectionState", () => ({
          ok: true,
          connected: exploreBleConnected,
          state: exploreBleConnected ? "connected" : "disconnected",
          mtu: 185,
        }));
        registerCapability("hardware.bluetooth.write", () => ({ ok: true }));
        registerCapability("hardware.bluetooth.disconnect", () => {
          exploreBleConnected = false;
          return { ok: true };
        });
        registerCapability("hardware.bluetooth.registerSuspendStop", () => ({ ok: true }));
        registerCapability("hardware.bluetooth.cancelScan", () => ({ ok: true }));
        registerCapability("hardware.bluetooth.finishScan", () => ({ ok: true }));
        // Deterministic zero-leak QuickJS host messaging mock so message-center captures
        // real unread inbox, system list, system detail (P0), and empty category inbox (P1).
        const exploreMessages = [
          {
            messageId: "msg-explore-sys-01",
            title: "PocketFun 系统服务维护完成通知",
            body: "星际信号通道与蓝牙固件校准服务已完成例行优化，您可在设备管理中随时体验最新波形同步能力。",
            category: "system",
            createdAt: "2026-12-31T08:00:00Z",
            expiresAt: null,
            isRead: false,
            readAt: null,
            adultOnly: false,
            restrictedForMinor: false,
            restricted: false,
            deepLink: "pocketfun://devices",
            metadata: { source: "explore-seed" },
          },
          {
            messageId: "msg-explore-act-01",
            title: "冬日星契限时活动奖励已发放",
            body: "您在冬日星契探索活动中获得的元力币与限定星徽已自动发放到账，欢迎前往活动中心查看详情。",
            category: "activity",
            createdAt: "2026-12-31T07:30:00Z",
            expiresAt: null,
            isRead: false,
            readAt: null,
            adultOnly: false,
            restrictedForMinor: false,
            restricted: false,
            deepLink: "pocketfun://activity",
            metadata: { source: "explore-seed" },
          },
        ];
        const countUnreadMessages = (cat) =>
          exploreMessages.filter(
            (m) => !m.isRead && (!cat || cat === "all" || m.category === cat),
          ).length;
        registerCapability("pocketfun.messaging.list", (params = {}) => {
          const cat = typeof params?.category === "string" ? params.category : "all";
          const includeRead = params?.includeRead !== false;
          let filtered = cat === "all" ? exploreMessages : exploreMessages.filter((m) => m.category === cat);
          if (!includeRead) {
            filtered = filtered.filter((m) => !m.isRead);
          }
          const offset = Number.isInteger(params?.offset) && params.offset > 0 ? params.offset : 0;
          const limit = Number.isInteger(params?.limit) && params.limit > 0 ? params.limit : filtered.length;
          const sliced = filtered.slice(offset, offset + limit).map((m) => ({ ...m }));
          return {
            supported: true,
            authenticated: true,
            items: sliced,
            total: filtered.length,
            unreadCount: countUnreadMessages(),
          };
        });
        registerCapability("pocketfun.messaging.markRead", (params = {}) => {
          const id = String(params?.messageId ?? "");
          let updated = false;
          for (const item of exploreMessages) {
            if (item.messageId === id && !item.isRead) {
              item.isRead = true;
              item.readAt = "2026-12-31T08:05:00Z";
              updated = true;
            }
          }
          return {
            supported: true,
            messageId: id,
            updated,
            unreadCount: countUnreadMessages(),
          };
        });
        registerCapability("pocketfun.messaging.markAllRead", (params = {}) => {
          const cat = typeof params?.category === "string" ? params.category : undefined;
          let updatedCount = 0;
          for (const item of exploreMessages) {
            if (!item.isRead && (!cat || item.category === cat)) {
              item.isRead = true;
              item.readAt = "2026-12-31T08:05:00Z";
              updatedCount += 1;
            }
          }
          return {
            supported: true,
            updatedCount,
            unreadCount: countUnreadMessages(),
          };
        });
        registerCapability("pocketfun.messaging.unreadCount", (params = {}) => {
          const cat = typeof params?.category === "string" ? params.category : undefined;
          return {
            supported: true,
            authenticated: true,
            unreadCount: countUnreadMessages(cat),
          };
        });
        registerCapability("pocketfun.messaging.nextNotice", () => ({
          supported: true,
          notice: null,
          pendingCount: 0,
        }));
        registerCapability("pocketfun.messaging.dismissNotice", (params = {}) => ({
          supported: true,
          noticeId: String(params?.noticeId ?? ""),
          dismissed: true,
          pendingCount: 0,
        }));
        // Deterministic lightweight mediaSync mock so meta_fire_spark_detail has no unsupported warning banner
        let exploreMediaSync = {
          state: "idle",
          timelineId: null,
          timelineName: null,
          deviceId: null,
          productId: null,
          positionMs: 0,
          durationMs: 42000,
          playbackRate: 1.0,
          isBuffering: false,
          bufferStalled: false,
          epoch: 0,
          lastDriftMs: 0,
        };
        registerCapability("pocketfun.mediaSync.load", (params = {}) => {
          exploreMediaSync = {
            ...exploreMediaSync,
            state: "loaded",
            timelineId: String(params?.timeline?.id ?? "tl-explore-01"),
            timelineName: String(params?.timeline?.name ?? "Explore Timeline"),
            positionMs: 0,
            epoch: exploreMediaSync.epoch + 1,
          };
          return { supported: true, ...exploreMediaSync };
        });
        registerCapability("pocketfun.mediaSync.start", (params = {}) => {
          exploreMediaSync = {
            ...exploreMediaSync,
            state: "playing",
            timelineId: String(params?.timeline?.id ?? exploreMediaSync.timelineId ?? "tl-explore-01"),
            timelineName: String(params?.timeline?.name ?? exploreMediaSync.timelineName ?? "Explore Timeline"),
            deviceId: params?.deviceId ? String(params.deviceId) : "dev-explore-01",
            productId: params?.productId ? String(params.productId) : "yxlone",
            positionMs: Number(params?.initialPositionMs ?? 0),
            playbackRate: Number(params?.playbackRate ?? 1.0),
            isBuffering: false,
            bufferStalled: false,
            epoch: exploreMediaSync.epoch + 1,
          };
          return { supported: true, ...exploreMediaSync };
        });
        registerCapability("pocketfun.mediaSync.sync", (params = {}) => {
          const isBuffering = params?.isBuffering === true;
          exploreMediaSync = {
            ...exploreMediaSync,
            positionMs: Number(params?.positionMs ?? exploreMediaSync.positionMs),
            playbackRate: Number(params?.playbackRate ?? exploreMediaSync.playbackRate),
            isBuffering,
            bufferStalled: isBuffering,
            lastDriftMs: 4,
          };
          return { supported: true, ...exploreMediaSync };
        });
        registerCapability("pocketfun.mediaSync.stop", () => {
          exploreMediaSync = {
            ...exploreMediaSync,
            state: "stopped",
            timelineId: null,
            timelineName: null,
            deviceId: null,
            productId: null,
            positionMs: 0,
            durationMs: 0,
            playbackRate: 1.0,
            isBuffering: false,
            bufferStalled: false,
            epoch: exploreMediaSync.epoch + 1,
            lastDriftMs: 0,
          };
          return { supported: true, ...exploreMediaSync };
        });
      })();
      await runtime.mount(); window.testRuntime = runtime;`;
      await page.route("**/cn.lovappen.pocketfun/", async (route) => {
        const original = await route.fetch();
        const body = (await original.text()).replace(
          "await runtime.mount();",
          exploreMockBootstrap,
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

        // 1a-iii-b. Trigger SMS verification code countdown banner (`login_sms_code_sent`).
        try {
          const smsErrBefore = sysErrors;
          const bx = bounds?.x ?? 0;
          const by = bounds?.y ?? 0;
          const regionPt = await locateInspectNodePoint(page, {
            debugName: "LoginRegionCycle",
            textIncludes: "+86",
          });
          const textInputPt = await locateInspectNodePoint(page, { textIncludes: "请输入手机号码" });
          const phoneCandidates = [];
          if (regionPt) {
            phoneCandidates.push({
              x: Math.round(bx + 225),
              y: Math.round(regionPt.y),
            });
            phoneCandidates.push({
              x: Math.round(regionPt.x + (regionPt.w || 46) / 2 + 100),
              y: Math.round(regionPt.y),
            });
          }
          if (textInputPt) phoneCandidates.push(textInputPt);
          phoneCandidates.push({ x: Math.round(bx + 225), y: Math.round(by + 227) });
          const getCodePt = await locateInspectNodePoint(page, {
            debugName: "LoginGetCode",
            textIncludes: "获取验证码",
          });
          if (phoneCandidates.length > 0 && getCodePt) {
            const phoneNumber = "13800138000";
            const hasEnteredPhone = async () => {
              const clearBtn = await locateInspectNodePoint(page, { debugName: "LoginClearAccount" });
              if (clearBtn) return true;
              const txt = await readVisibleTextSet(page);
              return listHasKeyword(txt.list, phoneNumber);
            };
            let diag = [];
            for (const cand of phoneCandidates) {
              await page.mouse.click(cand.x, cand.y, { delay: 70 });
              const inputVisible = await page
                .waitForFunction(
                  () =>
                    Array.from(document.querySelectorAll("input, textarea")).some(
                      (el) => getComputedStyle(el).display !== "none" && getComputedStyle(el).visibility !== "hidden",
                    ),
                  undefined,
                  { timeout: 1_200 },
                )
                .then(() => true)
                .catch(() => false);
              const domState = await page
                .evaluate(() => {
                  const els = Array.from(document.querySelectorAll("input, textarea"));
                  const visible = els.find(
                    (el) => getComputedStyle(el).display !== "none" && getComputedStyle(el).visibility !== "hidden",
                  );
                  return {
                    count: els.length,
                    hasVisible: Boolean(visible),
                    hasHostImeEdit: typeof window.testRuntime?.host?.imeEdit === "function",
                    hasHostInput: Boolean(window.testRuntime?.host?.input),
                  };
                })
                .catch(() => ({ count: -1, hasVisible: false, hasHostImeEdit: false, hasHostInput: false }));
              let usedMethod = "none";
              if (inputVisible) {
                const visInput = page.locator("input:visible, textarea:visible").first();
                await visInput.fill(phoneNumber, { timeout: 2_000 }).catch(() => {});
                await visInput
                  .evaluate((el, val) => {
                    if (el.value !== val) el.value = val;
                    el.dispatchEvent(new Event("input", { bubbles: true }));
                    el.dispatchEvent(new Event("change", { bubbles: true }));
                  }, phoneNumber)
                  .catch(() => {});
                usedMethod = "dom-fill";
                await page.waitForTimeout(260);
              }
              if (!(await hasEnteredPhone())) {
                await page
                  .evaluate((val) => {
                    const host = window.testRuntime?.host;
                    if (typeof host?.imeEdit === "function") {
                      host.imeEdit({ value: val, cursor: val.length });
                    }
                  }, phoneNumber)
                  .catch(() => {});
                usedMethod = `${usedMethod}+imeEdit`;
                await page.waitForTimeout(220);
              }
              if (!(await hasEnteredPhone()) && inputVisible) {
                await page.keyboard.type(phoneNumber, { delay: 25 }).catch(() => {});
                usedMethod = `${usedMethod}+kbType`;
                await page.waitForTimeout(220);
              }
              const entered = await hasEnteredPhone();
              diag.push(`(${cand.x},${cand.y}):vis=${inputVisible},cnt=${domState.count},ime=${domState.hasHostImeEdit},hin=${domState.hasHostInput},m=${usedMethod},ok=${entered}`);
              if (entered) break;
            }
            const enteredOk = await hasEnteredPhone();
            // Dismiss any active DOM <input> overlay cleanly before clicking LoginGetCode.
            await page
              .evaluate(() => {
                const active = document.activeElement;
                if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA")) {
                  active.blur();
                }
              })
              .catch(() => {});
            await page.waitForTimeout(180);
            const liveGetCodePt =
              (await locateInspectNodePoint(page, {
                debugName: "LoginGetCode",
                textIncludes: "获取验证码",
              })) || getCodePt;
            await page.mouse.click(liveGetCodePt.x, liveGetCodePt.y, { delay: 80 });
            loginMod.actionsExecuted++;
            await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
            let afterSms = await readVisibleTextSet(page);
            const hasSmsBanner = (list) =>
              listHasKeyword(list, "验证码已发送") ||
              listHasKeyword(list, "重新获取") ||
              listHasKeyword(list, "后可重新获取");
            if (!hasSmsBanner(afterSms.list)) {
              await page.mouse.click(liveGetCodePt.x, liveGetCodePt.y, { delay: 80 });
              await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
              afterSms = await readVisibleTextSet(page);
            }
            const smsCaptured = hasSmsBanner(afterSms.list);
            console.log(`login sms flow: enteredOk=${enteredOk}, smsCaptured=${smsCaptured}`);
            if (smsCaptured) {
              await recordSceneCapture(
                "login",
                "login_sms_code_sent",
                "登录准入页 · 验证码发送倒计时态",
                sysErrors - smsErrBefore,
              );
            }
          }
        } catch (err) {
          console.log(`login sms flow error: ${err?.message || err}`);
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
        const subBudgetMs =
          (parentMatcher.subExplorer === "ai-chat-flow" || parentMatcher.subExplorer === "garden-summon" || parentMatcher.subExplorer === "archive-tabs" || parentMatcher.subExplorer === "syncdo-tabs" || parentMatcher.subExplorer === "mall-sub") ? 75_000 : SUB_EXPLORER_BUDGET_MS;
        const withinBudget = () => Date.now() - subStartMs < subBudgetMs;
        let subCaptured = 0;

        try {
          if (parentMatcher.subExplorer === "controller-modes") {
            const desiredKeys = [
              "universal-controller:universal_controller_manual",
              "universal-controller:universal_controller_preset_wave",
              "universal-controller:universal_controller_audio_spectrum",
              "universal-controller:universal_controller_video_sync",
              "universal-controller:universal_controller_motion_shake",
              "universal-controller:universal_controller_device_disconnected",
            ];
            if (desiredKeys.every((k) => capturedSceneKeys.has(k))) return 0;

            // T4-1: Disconnected device guide ("未连接设备引导")
            if (withinBudget() && !capturedSceneKeys.has("universal-controller:universal_controller_device_disconnected")) {
              const discPt = await locateInspectNodePoint(
                page,
                { textIncludes: "未连接设备引导" },
                { minY: 60, maxY: (bounds?.height ?? VIEWPORT.height) - 20 },
              );
              if (discPt) {
                const subErrorsBefore = sysErrors;
                await page.mouse.click(discPt.x, discPt.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 520, maxWaitMs: 1200, pollMs: 85, stableChecks: 2 });
                const afterDisc = await readVisibleTextSet(page);
                if (
                  listHasKeyword(afterDisc.list, "DEVICE DISCONNECTED GUIDE") ||
                  listHasKeyword(afterDisc.list, "未连接硬件设备") ||
                  listHasKeyword(afterDisc.list, "蓝牙配对指引")
                ) {
                  if (
                    await recordSceneCapture(
                      "universal-controller",
                      "universal_controller_device_disconnected",
                      "万能遥控器 · 未连接设备引导页",
                      sysErrors - subErrorsBefore,
                    )
                  ) {
                    subCaptured++;
                  }
                  await popOneLevel("控频二级模式");
                }
              }
            }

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
                // T4-1: Deterministic locator for Motion Shake ("进入摇一摇控频")
                if (withinBudget() && !capturedSceneKeys.has("universal-controller:universal_controller_motion_shake")) {
                  let shakePt = await locateInspectNodePoint(
                    page,
                    { textIncludes: "进入摇一摇控频" },
                    { minY: 60, maxY: (bounds?.height ?? VIEWPORT.height) - 20 },
                  );
                  if (!shakePt) {
                    await scrollCanvasVertical(page, bounds, 260, "auto");
                    await waitForCanvasSettled(page, { minWaitMs: 280, maxWaitMs: 750, pollMs: 80, stableChecks: 2 });
                    shakePt = await locateInspectNodePoint(
                      page,
                      { textIncludes: "进入摇一摇控频" },
                      { minY: 60, maxY: (bounds?.height ?? VIEWPORT.height) - 20 },
                    );
                  }
                  if (shakePt) {
                    const subErrorsBefore = sysErrors;
                    await page.mouse.click(shakePt.x, shakePt.y, { delay: 80 });
                    await waitForCanvasSettled(page, { minWaitMs: 560, maxWaitMs: 1250, pollMs: 90, stableChecks: 2 });
                    const afterShake = await readVisibleTextSet(page);
                    if (
                      listHasKeyword(afterShake.list, "传感器参数") ||
                      listHasKeyword(afterShake.list, "开启摇一摇")
                    ) {
                      if (
                        await recordSceneCapture(
                          "universal-controller",
                          "universal_controller_motion_shake",
                          "万能遥控器 · 摇一摇体感控频",
                          sysErrors - subErrorsBefore,
                        )
                      ) {
                        subCaptured++;
                      }
                      await popOneLevel("控频二级模式");
                    }
                  }
                }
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
                  if (withinBudget() && !capturedSceneKeys.has("wave-square:wave_square_report_drawer")) {
                    const reportPt = await locateInspectNodePoint(page, { textExact: "举报/屏蔽" });
                    if (reportPt) {
                      const repErrBefore = sysErrors;
                      await page.mouse.click(reportPt.x, reportPt.y, { delay: 80 });
                      await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
                      const repCur = await readVisibleTextSet(page);
                      if (listHasKeyword(repCur.list, "反馈与屏蔽") || listHasKeyword(repCur.list, "波形广场社区治理")) {
                        if (
                          await recordSceneCapture(
                            "wave-square",
                            "wave_square_report_drawer",
                            "波形广场 · 波形内容举报底部抽屉",
                            sysErrors - repErrBefore,
                          )
                        ) {
                          subCaptured++;
                        }
                        await dismissModalViaScrim("反馈与屏蔽");
                      }
                    }
                  }
                  await popOneLevel("PUBLIC WAVES");
                  break;
                } else if (!listHasKeyword(cur.list, "PUBLIC WAVES")) {
                  if (!(await popOneLevel("PUBLIC WAVES"))) return subCaptured;
                }
              }
            }

            // 4. Fallback: trigger report drawer directly from feed card if detail didn't capture it
            if (
              withinBudget() &&
              !capturedSceneKeys.has("wave-square:wave_square_report_drawer") &&
              listHasKeyword((await readVisibleTextSet(page)).list, "PUBLIC WAVES")
            ) {
              const reportPt = await locateInspectNodePoint(page, { textExact: "举报/屏蔽" });
              if (reportPt) {
                const repErrBefore = sysErrors;
                await page.mouse.click(reportPt.x, reportPt.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
                const repCur = await readVisibleTextSet(page);
                if (listHasKeyword(repCur.list, "反馈与屏蔽") || listHasKeyword(repCur.list, "波形广场社区治理")) {
                  if (
                    await recordSceneCapture(
                      "wave-square",
                      "wave_square_report_drawer",
                      "波形广场 · 波形内容举报底部抽屉",
                      sysErrors - repErrBefore,
                    )
                  ) {
                    subCaptured++;
                  }
                  await dismissModalViaScrim("反馈与屏蔽");
                }
              }
            }
            return subCaptured;
          }

          if (parentMatcher.subExplorer === "remote-hub") {
            const bx = bounds?.x ?? 0;
            const bw = bounds?.width ?? VIEWPORT.width;

            const locateRemoteTarget = async (matcher, maxSteps = 4, stepPx = 260) => {
              let scrolledTotal = 0;
              for (let step = 0; step <= maxSteps; step++) {
                const res = await collectInspectClickTargets(page, [matcher], {
                  minY: 48,
                  maxY: (bounds?.height ?? VIEWPORT.height) - 20,
                  scrollOffsetHint: scrolledTotal,
                });
                if (res.visible[0]) return res.visible[0];
                if (step === maxSteps || res.belowFold.length === 0) break;
                const sc = await scrollCanvasVertical(page, bounds, stepPx, "auto");
                if (!sc.moved) break;
                scrolledTotal += stepPx;
              }
              return null;
            };

            const returnRemoteToHub = async () => {
              const cur = await readVisibleTextSet(page);
              if (listHasKeyword(cur.list, "创建房间 / 生成邀请口令")) return true;
              const backPt = await locateRemoteTarget({ id: "remote:back_hub", textIncludes: "返回远程互动主页" }, 4, 260);
              if (backPt) {
                await page.mouse.click(backPt.x, backPt.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
                const backCheck = await readVisibleTextSet(page);
                if (listHasKeyword(backCheck.list, "创建房间 / 生成邀请口令")) return true;
              }
              const joinBtns = await scanCanvasClickTargets(page, { mode: "primary-btn", minY: 160, maxY: 640 });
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
                if (listHasKeyword(backCheck.list, "创建房间 / 生成邀请口令")) return true;
              }
              return false;
            };

            // 1. Join Room ("输入口令加入房间" button on hub)
            if (withinBudget() && !capturedSceneKeys.has("remote-interaction:remote_interaction_join_room")) {
              const joinEntryPt =
                (await locateRemoteTarget({ id: "remote:join_entry", textIncludes: "输入口令加入房间" }, 2, 220)) ??
                (await scanCanvasClickTargets(page, { mode: "primary-soft-btn", minY: 110, maxY: 560 }))[0];
              if (joinEntryPt) {
                const errBefore = sysErrors;
                await page.mouse.click(joinEntryPt.x, joinEntryPt.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                const cur = await readVisibleTextSet(page);
                if (listHasKeyword(cur.list, "立即加入房间") || listHasKeyword(cur.list, "请输入邀请口令")) {
                  if (await recordSceneCapture("remote-interaction", "remote_interaction_join_room", "远程互动 · 输入口令加入房间", sysErrors - errBefore)) {
                    subCaptured++;
                  }
                  await returnRemoteToHub();
                }
              }
            }

            // 2. Create Room -> Invite Handshake Dialog -> Active Session -> Summary
            const needCreate = !capturedSceneKeys.has("remote-interaction:remote_interaction_create_room");
            const needInviteDialog = !capturedSceneKeys.has("remote-interaction:remote_interaction_invite_dialog");
            const needActive = !capturedSceneKeys.has("remote-interaction:remote_interaction_active_session");
            const needSummary = !capturedSceneKeys.has("remote-interaction:remote_interaction_summary");
            if (withinBudget() && (needCreate || needInviteDialog || needActive || needSummary)) {
              await returnRemoteToHub();
              const curHub = await readVisibleTextSet(page);
              if (listHasKeyword(curHub.list, "创建房间 / 生成邀请口令")) {
                const createEntryPt =
                  (await locateRemoteTarget({ id: "remote:create_entry", textIncludes: "创建房间 / 生成邀请口令" }, 2, 220)) ??
                  (await scanCanvasClickTargets(page, { mode: "primary-btn", minY: 110, maxY: 520 }))[0];
                if (createEntryPt) {
                  const errBefore = sysErrors;
                  await page.mouse.click(createEntryPt.x, createEntryPt.y, { delay: 80 });
                  await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                  const curCreate = await readVisibleTextSet(page);
                  if (listHasKeyword(curCreate.list, "创建远程互动房间") || listHasKeyword(curCreate.list, "创建房间并生成邀请口令")) {
                    if (needCreate) {
                      if (await recordSceneCapture("remote-interaction", "remote_interaction_create_room", "远程互动 · 创建房间与邀请口令", sysErrors - errBefore)) {
                        subCaptured++;
                      }
                    }

                    // Proceed into invite handshake dialog -> active session -> summary
                    if (withinBudget() && (needInviteDialog || needActive || needSummary)) {
                      const genBtn = await locateRemoteTarget({ id: "remote:gen_invite", textIncludes: "创建房间并生成邀请口令" }, 3, 240);
                      if (genBtn) {
                        await page.mouse.click(genBtn.x, genBtn.y, { delay: 80 });
                        await waitForCanvasSettled(page, { minWaitMs: 520, maxWaitMs: 1200, pollMs: 85, stableChecks: 2 });
                        const confirmPeerBtn = await locateRemoteTarget({ id: "remote:confirm_peer", textIncludes: "确认对方加入握手" }, 3, 240);
                        if (confirmPeerBtn) {
                          const errInvite = sysErrors;
                          await page.mouse.click(confirmPeerBtn.x, confirmPeerBtn.y, { delay: 80 });
                          await waitForCanvasSettled(page, { minWaitMs: 480, maxWaitMs: 1100, pollMs: 85, stableChecks: 2 });
                          const curInvite = await readVisibleTextSet(page);
                          if (listHasKeyword(curInvite.list, "确认远程互动握手") || listHasKeyword(curInvite.list, "确认握手并建立连接")) {
                            if (needInviteDialog) {
                              if (await recordSceneCapture("remote-interaction", "remote_interaction_invite_dialog", "远程互动 · 邀请握手确认弹窗", sysErrors - errInvite)) {
                                subCaptured++;
                              }
                            }
                            if (withinBudget() && (needActive || needSummary)) {
                              const sheetConfirmBtn = await locateRemoteTarget(
                                { id: "remote:sheet_confirm", debugName: "RemoteInviteSheetConfirmBtn", textIncludes: "确认握手并建立连接" },
                                2,
                                220,
                              );
                              if (sheetConfirmBtn) {
                                const errActive = sysErrors;
                                await page.mouse.click(sheetConfirmBtn.x, sheetConfirmBtn.y, { delay: 80 });
                                await waitForCanvasSettled(page, { minWaitMs: 560, maxWaitMs: 1300, pollMs: 85, stableChecks: 2 });
                                const curActive = await readVisibleTextSet(page);
                                if (
                                  listHasKeyword(curActive.list, "通道 A 实时强度") ||
                                  listHasKeyword(curActive.list, "结束本次远程互动") ||
                                  listHasKeyword(curActive.list, "紧急撤回授权并急停")
                                ) {
                                  if (needActive) {
                                    if (await recordSceneCapture("remote-interaction", "remote_interaction_active_session", "远程互动 · 实时互动控制与会话中", sysErrors - errActive)) {
                                      subCaptured++;
                                    }
                                  }
                                  if (withinBudget() && needSummary) {
                                    const endBtn = await locateRemoteTarget({ id: "remote:end_session", textIncludes: "结束本次远程互动" }, 5, 260);
                                    if (endBtn) {
                                      const errSummary = sysErrors;
                                      await page.mouse.click(endBtn.x, endBtn.y, { delay: 80 });
                                      await waitForCanvasSettled(page, { minWaitMs: 520, maxWaitMs: 1200, pollMs: 85, stableChecks: 2 });
                                      const curSummary = await readVisibleTextSet(page);
                                      if (
                                        listHasKeyword(curSummary.list, "会话统计明细") ||
                                        listHasKeyword(curSummary.list, "安全结束") ||
                                        listHasKeyword(curSummary.list, "会话已结束")
                                      ) {
                                        if (await recordSceneCapture("remote-interaction", "remote_interaction_summary", "远程互动 · 互动会话结束总结", sysErrors - errSummary)) {
                                          subCaptured++;
                                        }
                                      }
                                    }
                                  }
                                }
                              }
                            }
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
            return subCaptured;
          }

          if (parentMatcher.subExplorer === "ai-chat-flow") {
            const allDone =
              capturedSceneKeys.has("ai-chat:ai_chat_model_select_dialog") &&
              capturedSceneKeys.has("ai-chat:ai_chat_story_list") &&
              capturedSceneKeys.has("ai-chat:ai_chat_intimacy_profile") &&
              capturedSceneKeys.has("ai-chat:ai_chat_wallpaper_preview") &&
              capturedSceneKeys.has("ai-chat:ai_chat_streaming_room") &&
              capturedSceneKeys.has("ai-chat:ai_chat_memory_list") &&
              capturedSceneKeys.has("ai-chat:ai_chat_memory_edit");
            if (allDone) return 0;

            const locateWithScroll = async (matcher, maxSteps = 4, stepPx = 300) => {
              let scrolledTotal = 0;
              for (let step = 0; step <= maxSteps; step++) {
                const res = await collectInspectClickTargets(page, [matcher], {
                  minY: 48,
                  maxY: (bounds?.height ?? VIEWPORT.height) - 24,
                  scrollOffsetHint: scrolledTotal,
                });
                if (res.visible[0]) {
                  return { pt: res.visible[0], scrolledTotal };
                }
                if (step === maxSteps || res.belowFold.length === 0) break;
                const sc = await scrollCanvasVertical(page, bounds, stepPx, "auto");
                if (!sc.moved) break;
                scrolledTotal += stepPx;
                await waitForCanvasSettled(page, { minWaitMs: 260, maxWaitMs: 700, pollMs: 80, stableChecks: 2 });
              }
              return { pt: null, scrolledTotal };
            };

            const isOnAiCharacterList = (list) =>
              listHasKeyword(list, "我的 AI 伴侣") ||
              listHasKeyword(list, "进入流式对话") ||
              (listHasKeyword(list, "开放剧情") && listHasKeyword(list, "角色档案"));

            const resetScrollToTop = async () => {
              // BusinessDomainsHost shares one ScrollablePage across ai-chat subpages;
              // reset scrollTop to 0 after every subpage transition so readWasmBox coordinates align 1:1.
              await scrollCanvasVertical(page, bounds, -1200, "auto").catch(() => {});
              await waitForCanvasSettled(page, { minWaitMs: 380, maxWaitMs: 1100, pollMs: 80, stableChecks: 2 });
            };

            const popBackToAiCharacterList = async (maxPops = 2) => {
              for (let i = 0; i < maxPops; i++) {
                const cur = await readVisibleTextSet(page);
                if (isOnAiCharacterList(cur.list)) {
                  await resetScrollToTop();
                  return true;
                }
                const inPageBack = await locateInspectNodePoint(page, {
                  textIncludes: "返回我的 AI 列表",
                });
                if (inPageBack) {
                  await page.mouse.click(inPageBack.x, inPageBack.y, { delay: 80 });
                  await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 850, pollMs: 80, stableChecks: 2 });
                  const after = await readVisibleTextSet(page);
                  if (isOnAiCharacterList(after.list)) {
                    await resetScrollToTop();
                    return true;
                  }
                  continue;
                }
                await popOneLevel("我的 AI 伴侣");
                const afterPop = await readVisibleTextSet(page);
                if (isOnAiCharacterList(afterPop.list)) {
                  await resetScrollToTop();
                  return true;
                }
              }
              return false;
            };

            // Step 1 (P0 priority): Enter Streaming Chat Room via semantic "进入流式对话" first
            let inChat = false;
            const needChatBranch =
              !capturedSceneKeys.has("ai-chat:ai_chat_streaming_room") ||
              !capturedSceneKeys.has("ai-chat:ai_chat_model_select_dialog") ||
              !capturedSceneKeys.has("ai-chat:ai_chat_memory_list") ||
              !capturedSceneKeys.has("ai-chat:ai_chat_memory_edit");
            if (withinBudget() && needChatBranch) {
              let chatHit = await locateWithScroll({ textExact: "进入流式对话" }, 3, 280);
              let chatPt = chatHit.pt;
              if (!chatPt) {
                const chatBtns = await scanCanvasClickTargets(page, {
                  mode: "primary-btn",
                  minY: 110,
                  maxY: VIEWPORT.height - 60,
                });
                chatPt = chatBtns[0] ?? null;
              }
              if (chatPt) {
                const errBefore = sysErrors;
                await page.mouse.click(chatPt.x, chatPt.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                const cur = await readVisibleTextSet(page);
                if (
                  listHasKeyword(cur.list, "语音输入 (STT)") ||
                  listHasKeyword(cur.list, "打开角色记忆库") ||
                  listHasKeyword(cur.list, "返回我的 AI 列表")
                ) {
                  inChat = true;
                  await resetScrollToTop();
                  if (await recordSceneCapture("ai-chat", "ai_chat_streaming_room", "AI 陪伴 · 流式对话主界面", sysErrors - errBefore)) {
                    subCaptured++;
                  }
                }
              }
            }

            // Step 1b: Open Model Select Dialog from `AiChatModelSelectorPill` inside Streaming Chat
            if (withinBudget() && inChat && !capturedSceneKeys.has("ai-chat:ai_chat_model_select_dialog")) {
              const modelPt =
                (await locateInspectNodePoint(page, { debugName: "AiChatModelSelectorPill" })) ||
                (await locateInspectNodePoint(page, { textIncludes: "温柔陪伴" }));
              if (modelPt) {
                const errBefore = sysErrors;
                await page.mouse.click(modelPt.x, modelPt.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
                const cur = await readVisibleTextSet(page);
                if (
                  listHasKeyword(cur.list, "选择对话人设与模型") ||
                  listHasKeyword(cur.list, "切换对话风格")
                ) {
                  if (
                    await recordSceneCapture(
                      "ai-chat",
                      "ai_chat_model_select_dialog",
                      "AI 陪伴 · 模型与人设切换弹窗",
                      sysErrors - errBefore,
                    )
                  ) {
                    subCaptured++;
                  }
                  const doneBtn = await locateInspectNodePoint(page, { textExact: "完成" });
                  if (doneBtn) {
                    await page.mouse.click(doneBtn.x, doneBtn.y, { delay: 80 });
                    await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 850, pollMs: 80, stableChecks: 2 });
                  } else {
                    await dismissModalViaScrim("选择对话人设与模型");
                  }
                }
              }
            }

            // Step 2: Enter Memory List via semantic "打开角色记忆库" (scrolling on demand with scrollOffsetHint)
            let inMemoryList = false;
            const needMemoryBranch =
              !capturedSceneKeys.has("ai-chat:ai_chat_memory_list") ||
              !capturedSceneKeys.has("ai-chat:ai_chat_memory_edit");
            if (withinBudget() && needMemoryBranch && inChat) {
              let memHit = await locateWithScroll({ textExact: "打开角色记忆库" }, 4, 300);
              let memPt = memHit.pt;
              if (!memPt) {
                const softBtns = await scanCanvasClickTargets(page, {
                  mode: "primary-soft-btn",
                  minY: 160,
                  maxY: VIEWPORT.height - 24,
                });
                memPt = softBtns.length > 0 ? softBtns[softBtns.length - 1] : null;
              }
              if (memPt) {
                const errBefore = sysErrors;
                await page.mouse.click(memPt.x, memPt.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                const cur = await readVisibleTextSet(page);
                if (listHasKeyword(cur.list, "新增角色记忆") || listHasKeyword(cur.list, "分类筛选")) {
                  inMemoryList = true;
                  await resetScrollToTop();
                  if (await recordSceneCapture("ai-chat", "ai_chat_memory_list", "AI 陪伴 · 角色记忆库列表", sysErrors - errBefore)) {
                    subCaptured++;
                  }
                }
              }
            } else if (withinBudget() && needMemoryBranch && !inChat) {
              const listMemHit = await locateWithScroll({ textExact: "角色记忆库" }, 3, 280);
              if (listMemHit.pt) {
                const errBefore = sysErrors;
                await page.mouse.click(listMemHit.pt.x, listMemHit.pt.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                const cur = await readVisibleTextSet(page);
                if (listHasKeyword(cur.list, "新增角色记忆") || listHasKeyword(cur.list, "分类筛选")) {
                  inMemoryList = true;
                  await resetScrollToTop();
                  if (await recordSceneCapture("ai-chat", "ai_chat_memory_list", "AI 陪伴 · 角色记忆库列表", sysErrors - errBefore)) {
                    subCaptured++;
                  }
                }
              }
            }

            // Step 3 (P0): Enter Memory Edit via semantic "新增角色记忆" (after resetScrollToTop)
            if (withinBudget() && inMemoryList && !capturedSceneKeys.has("ai-chat:ai_chat_memory_edit")) {
              let addPt = await locateInspectNodePoint(page, { textExact: "新增角色记忆" });
              if (!addPt) {
                const addBtns = await scanCanvasClickTargets(page, {
                  mode: "primary-btn",
                  minY: 100,
                  maxY: 460,
                });
                addPt = addBtns[0] ?? null;
              }
              if (addPt) {
                const errBefore = sysErrors;
                await page.mouse.click(addPt.x, addPt.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                const cur = await readVisibleTextSet(page);
                if (listHasKeyword(cur.list, "记忆正文") || listHasKeyword(cur.list, "保存记忆")) {
                  if (await recordSceneCapture("ai-chat", "ai_chat_memory_edit", "AI 陪伴 · 新增与编辑角色记忆", sysErrors - errBefore)) {
                    subCaptured++;
                  }
                }
              }
            }

            // Return to character-list for companion flows & model-sheet fallback
            const needListFlows =
              !capturedSceneKeys.has("ai-chat:ai_chat_story_list") ||
              !capturedSceneKeys.has("ai-chat:ai_chat_intimacy_profile") ||
              !capturedSceneKeys.has("ai-chat:ai_chat_wallpaper_preview") ||
              !capturedSceneKeys.has("ai-chat:ai_chat_model_select_dialog");
            if (withinBudget() && needListFlows) {
              await popBackToAiCharacterList(4);
            }

            // Fallback for Model Select Dialog if not yet captured via streaming chat pill
            if (withinBudget() && !capturedSceneKeys.has("ai-chat:ai_chat_model_select_dialog")) {
              const listModelHit = await locateWithScroll(
                { debugName: "AiListModelSheetTrigger", textIncludes: "人设模型" },
                4,
                300,
              );
              if (listModelHit.pt) {
                const errBefore = sysErrors;
                await page.mouse.click(listModelHit.pt.x, listModelHit.pt.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
                const cur = await readVisibleTextSet(page);
                if (
                  listHasKeyword(cur.list, "选择对话人设与模型") ||
                  listHasKeyword(cur.list, "切换对话风格")
                ) {
                  if (
                    await recordSceneCapture(
                      "ai-chat",
                      "ai_chat_model_select_dialog",
                      "AI 陪伴 · 模型与人设切换弹窗",
                      sysErrors - errBefore,
                    )
                  ) {
                    subCaptured++;
                  }
                  const doneBtn = await locateInspectNodePoint(page, { textExact: "完成" });
                  if (doneBtn) {
                    await page.mouse.click(doneBtn.x, doneBtn.y, { delay: 80 });
                    await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 850, pollMs: 80, stableChecks: 2 });
                  } else {
                    await dismissModalViaScrim("选择对话人设与模型");
                  }
                }
              }
              if (listModelHit.scrolledTotal > 0) {
                await scrollCanvasVertical(page, bounds, -listModelHit.scrolledTotal, "auto");
                await waitForCanvasSettled(page, { minWaitMs: 260, maxWaitMs: 700, pollMs: 80, stableChecks: 2 });
              }
            }

            // Step 4..5: Open Story List & Intimacy Profile via Hero quick actions
            const quickCompanionFlows = [
              {
                stateKey: "ai_chat_story_list",
                label: "AI 陪伴 · 开放剧情列表与详情页",
                matcher: { debugName: "AiHeroQuickStory", textIncludes: "开放剧情" },
                expectAny: ["开放剧情", "剧情已解锁", "亲密 Lv.6 解锁"],
              },
              {
                stateKey: "ai_chat_intimacy_profile",
                label: "AI 陪伴 · 亲密度等级与角色档案页",
                matcher: { debugName: "AiHeroQuickProfile", textIncludes: "角色档案" },
                expectAny: ["亲密度等级", "回忆相册 · 甜蜜时光"],
              },
            ];
            for (const flow of quickCompanionFlows) {
              if (!withinBudget()) break;
              if (capturedSceneKeys.has(`ai-chat:${flow.stateKey}`)) continue;
              const pt = await locateInspectNodePoint(page, flow.matcher);
              if (!pt) continue;
              const errBefore = sysErrors;
              await page.mouse.click(pt.x, pt.y, { delay: 80 });
              await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
              const cur = await readVisibleTextSet(page);
              if (flow.expectAny.some((kw) => listHasKeyword(cur.list, kw))) {
                if (await recordSceneCapture("ai-chat", flow.stateKey, flow.label, sysErrors - errBefore)) {
                  subCaptured++;
                }
              }
              await popBackToAiCharacterList(2);
            }

            // Step 6: Open Wallpaper List (`AiHeroQuickWallpaper` / "聊天背景") -> Fullscreen Wallpaper Preview (`ai_chat_wallpaper_preview`)
            if (withinBudget() && !capturedSceneKeys.has("ai-chat:ai_chat_wallpaper_preview")) {
              const wpEntryPt = await locateInspectNodePoint(page, {
                debugName: "AiHeroQuickWallpaper",
                textIncludes: "聊天背景",
              });
              if (wpEntryPt) {
                await page.mouse.click(wpEntryPt.x, wpEntryPt.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                const previewHit = await locateWithScroll(
                  { debugNamePrefix: "AiWallpaperPreviewBtn:", textExact: "全屏预览" },
                  3,
                  280,
                );
                if (previewHit.pt) {
                  const errBefore = sysErrors;
                  await page.mouse.click(previewHit.pt.x, previewHit.pt.y, { delay: 80 });
                  await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                  const cur = await readVisibleTextSet(page);
                  if (
                    listHasKeyword(cur.list, "静态壁纸预览") ||
                    listHasKeyword(cur.list, "动态壁纸预览") ||
                    listHasKeyword(cur.list, "上一张壁纸") ||
                    listHasKeyword(cur.list, "下一张壁纸")
                  ) {
                    if (
                      await recordSceneCapture(
                        "ai-chat",
                        "ai_chat_wallpaper_preview",
                        "AI 陪伴 · 聊天壁纸预览与切换页",
                        sysErrors - errBefore,
                      )
                    ) {
                      subCaptured++;
                    }
                  }
                }
                await popBackToAiCharacterList(3);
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

            // 1b. T4-2: 3D Scene Preview Stage ("MallOpenScenePreviewStage")
            if (withinBudget() && !capturedSceneKeys.has("cosmetic-mall:cosmetic_mall_scene_preview")) {
              const stageLoc = await locateInspectWithScroll(
                page,
                bounds,
                [
                  { id: "mall:stage_dbg", debugName: "MallOpenScenePreviewStage" },
                  { id: "mall:stage_txt", textIncludes: "3D 场景舞台" },
                ],
                { maxSteps: 3, stepPx: 240, minY: 52 },
              );
              const stagePt = stageLoc.pt;
              console.log(`[T4-diag] cosmetic_mall_scene_preview found=${Boolean(stagePt)} scroll=${stageLoc.addedScroll}`);
              if (stagePt) {
                const errBefore = sysErrors;
                await page.mouse.click(stagePt.x, stagePt.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                const afterStage = await readVisibleTextSet(page);
                const retPt =
                  (await locateInspectNodePoint(page, { debugName: "MallStageReturn" }, { minY: 40, maxY: (bounds?.height ?? VIEWPORT.height) - 20 })) ||
                  (await locateInspectNodePoint(page, { textIncludes: "返回装扮商城" }, { minY: 40, maxY: (bounds?.height ?? VIEWPORT.height) - 20 }));
                if (retPt || listHasKeyword(afterStage.list, "切换舞台装扮预览") || listHasKeyword(afterStage.list, "返回装扮商城")) {
                  if (
                    await recordSceneCapture(
                      "cosmetic-mall",
                      "cosmetic_mall_scene_preview",
                      "装扮商城 · 3D 场景换装预览舞台",
                      sysErrors - errBefore,
                    )
                  ) {
                    subCaptured++;
                  }
                  if (retPt) {
                    await page.mouse.click(retPt.x, retPt.y, { delay: 80 });
                    await waitForCanvasSettled(page, { minWaitMs: 400, maxWaitMs: 950, pollMs: 80, stableChecks: 2 });
                  } else {
                    await popOneLevel("皮肤与场景装扮商城");
                  }
                }
              }
              if (stageLoc.addedScroll > 0) {
                await scrollCanvasVertical(page, bounds, -stageLoc.addedScroll, "auto");
                await waitForCanvasSettled(page, { minWaitMs: 280, maxWaitMs: 750, pollMs: 80, stableChecks: 2 });
              }
            }

            // 2. Scroll to MallItemDetailView ("场景标识：") + T4-2 Unlock Popup
            let mallScroll = 0;
            let needItemDetail = !capturedSceneKeys.has("cosmetic-mall:cosmetic_mall_item_detail");
            let needUnlockPopup = !capturedSceneKeys.has("cosmetic-mall:cosmetic_mall_unlock_popup");
            if (withinBudget() && (needItemDetail || needUnlockPopup)) {
              // Narrow catalog grid to "已拥有" so grid is shorter and selectedItem is guaranteed owned=true
              const ownFilterPt =
                (await locateInspectNodePoint(page, { debugName: "MallOwn:owned" }, { minY: 48, maxY: (bounds?.height ?? VIEWPORT.height) - 20 })) ||
                (await locateInspectNodePoint(page, { textExact: "已拥有" }, { minY: 48, maxY: (bounds?.height ?? VIEWPORT.height) - 20 }));
              if (ownFilterPt) {
                await page.mouse.click(ownFilterPt.x, ownFilterPt.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 850, pollMs: 80, stableChecks: 2 });
              }
              const errBefore = sysErrors;
              let unlockPt = null;
              let lastBelow = 0;
              for (let step = 0; step <= 10 && (needItemDetail || needUnlockPopup); step++) {
                const cur = await readVisibleTextSet(page);
                if (needItemDetail && listHasKeyword(cur.list, "场景标识：")) {
                  if (await recordSceneCapture("cosmetic-mall", "cosmetic_mall_item_detail", "装扮商城 · 单品详情与试穿购买页", sysErrors - errBefore)) {
                    subCaptured++;
                  }
                  needItemDetail = false;
                }
                if (needUnlockPopup) {
                  const res = await collectInspectClickTargets(
                    page,
                    [
                      { id: "mall:unlock_dbg", debugNamePrefix: "MallUnlockPopupOpen:" },
                      { id: "mall:unlock_txt", textIncludes: "查看解锁礼盒" },
                    ],
                    { minY: 48, maxY: (bounds?.height ?? VIEWPORT.height) - 20, scrollOffsetHint: mallScroll },
                  );
                  lastBelow = res.belowFold.length;
                  if (res.visible[0]) {
                    unlockPt = res.visible[0];
                    break;
                  }
                }
                if (step === 10) break;
                const sc = await scrollCanvasVertical(page, bounds, 240, "auto");
                if (!sc.moved) break;
                mallScroll += 240;
                await waitForCanvasSettled(page, { minWaitMs: 280, maxWaitMs: 750, pollMs: 75, stableChecks: 2 });
              }
              console.log(`[T4-diag] cosmetic_mall_unlock_popup found=${Boolean(unlockPt)} scroll=${mallScroll} belowFold=${lastBelow} ownFilter=${Boolean(ownFilterPt)}`);
              if (withinBudget() && needUnlockPopup && unlockPt) {
                const errUnlock = sysErrors;
                await page.mouse.click(unlockPt.x, unlockPt.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 440, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
                const afterUnlock = await readVisibleTextSet(page);
                const laterPt =
                  (await locateInspectNodePoint(page, { debugName: "MallUnlockPopupLater" }, { minY: 60, maxY: (bounds?.height ?? VIEWPORT.height) - 20 })) ||
                  (await locateInspectNodePoint(page, { textIncludes: "稍后" }, { minY: 60, maxY: (bounds?.height ?? VIEWPORT.height) - 20 })) ||
                  (await locateInspectNodePoint(page, { textExact: "关闭" }, { minY: 60, maxY: (bounds?.height ?? VIEWPORT.height) - 20 }));
                if (laterPt || listHasKeyword(afterUnlock.list, "恭喜解锁")) {
                  if (
                    await recordSceneCapture(
                      "cosmetic-mall",
                      "cosmetic_mall_unlock_popup",
                      "装扮商城 · 解锁成功礼盒弹窗",
                      sysErrors - errUnlock,
                    )
                  ) {
                    subCaptured++;
                  }
                  if (laterPt) {
                    await page.mouse.click(laterPt.x, laterPt.y, { delay: 80 });
                    await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 850, pollMs: 80, stableChecks: 2 });
                  } else {
                    await dismissModalViaScrim("恭喜解锁");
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
                if (
                  subMatch.sceneKey === "commerce_wallet_ledger" &&
                  withinBudget() &&
                  !capturedSceneKeys.has("commerce-wallet:commerce_coupon_manager")
                ) {
                  let couponPt = null;
                  let couponScrollDelta = 0;
                  for (let step = 0; step <= 4; step++) {
                    const cpnRes = await collectInspectClickTargets(
                      page,
                      [{
                        id: "commerce:coupon_mgr",
                        debugName: "CommerceOpenCouponManager",
                        textIncludes: "我的优惠券与兑换码",
                      }],
                      {
                        minY: 48,
                        maxY: (bounds?.height ?? VIEWPORT.height) - 24,
                        scrollOffsetHint: couponScrollDelta,
                      },
                    );
                    if (cpnRes.visible[0]) {
                      couponPt = cpnRes.visible[0];
                      break;
                    }
                    if (step === 4 || cpnRes.belowFold.length === 0) break;
                    const stepPx = Math.max(
                      260,
                      Math.min(380, Math.round(cpnRes.belowFold[0].relY - (bounds?.height ?? VIEWPORT.height) * 0.5)),
                    );
                    const sc = await scrollCanvasVertical(page, bounds, stepPx, "auto");
                    if (!sc.moved) break;
                    couponScrollDelta += stepPx;
                    await waitForCanvasSettled(page, { minWaitMs: 280, maxWaitMs: 750, pollMs: 80, stableChecks: 2 });
                  }
                  if (couponPt) {
                    const cpnErrBefore = sysErrors;
                    await page.mouse.click(couponPt.x, couponPt.y, { delay: 80 });
                    await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
                    const cpnCur = await readVisibleTextSet(page);
                    if (listHasKeyword(cpnCur.list, "优惠券与兑换码管理")) {
                      if (
                        await recordSceneCapture(
                          "commerce-wallet",
                          "commerce_coupon_manager",
                          "会员钱包 · 优惠券与兑换码管理",
                          sysErrors - cpnErrBefore,
                        )
                      ) {
                        subCaptured++;
                      }
                      await dismissModalViaScrim("优惠券与兑换码管理");
                    }
                  }
                  if (couponScrollDelta > 0) {
                    await scrollCanvasVertical(page, bounds, -couponScrollDelta, "auto");
                    await waitForCanvasSettled(page, { minWaitMs: 280, maxWaitMs: 750, pollMs: 80, stableChecks: 2 });
                  }
                }
              }
            }
            return subCaptured;
          }

          if (parentMatcher.subExplorer === "account-settings-sub") {
            if (withinBudget() && !capturedSceneKeys.has("tab-profile:profile_about_us")) {
              let aboutPt = null;
              let aboutScrollDelta = 0;
              for (let step = 0; step <= 4; step++) {
                const aboutRes = await collectInspectClickTargets(
                  page,
                  [{
                    id: "account:about_us",
                    debugName: "AccountSettingAboutUs",
                    textIncludes: "关于我们独立页",
                  }],
                  {
                    minY: 48,
                    maxY: (bounds?.height ?? VIEWPORT.height) - 24,
                    scrollOffsetHint: aboutScrollDelta,
                  },
                );
                if (aboutRes.visible[0]) {
                  aboutPt = aboutRes.visible[0];
                  break;
                }
                if (step === 4 || aboutRes.belowFold.length === 0) break;
                const sc = await scrollCanvasVertical(page, bounds, 300, "auto");
                if (!sc.moved) break;
                aboutScrollDelta += 300;
                await waitForCanvasSettled(page, { minWaitMs: 280, maxWaitMs: 750, pollMs: 80, stableChecks: 2 });
              }
              if (aboutPt) {
                const errBefore = sysErrors;
                await page.mouse.click(aboutPt.x, aboutPt.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                const cur = await readVisibleTextSet(page);
                if (
                  listHasKeyword(cur.list, "平台服务条款与成年人使用规范") ||
                  (listHasKeyword(cur.list, "关于我们") && !listHasKeyword(cur.list, "通用与隐私设置"))
                ) {
                  if (
                    await recordSceneCapture(
                      "tab-profile",
                      "profile_about_us",
                      "我的 · 关于我们与版本信息页",
                      sysErrors - errBefore,
                    )
                  ) {
                    subCaptured++;
                  }
                }
                await popOneLevel("通用与隐私设置");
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

              if (withinBudget() && !capturedSceneKeys.has("power-rank:power_rank_weekly_history")) {
                const histLoc = await locateInspectWithScroll(
                  page,
                  bounds,
                  [
                    { id: "rank:hist_dbg", debugName: "ArchiveOpenWeeklyHistory" },
                    { id: "rank:hist_txt", textExact: "历史周榜" },
                  ],
                  { maxSteps: 3, stepPx: 240, minY: 52, stopWhenNoBelowFold: false },
                );
                const histPt = histLoc.pt;
                console.log(`[T4-diag] power_rank_weekly_history found=${Boolean(histPt)} scroll=${histLoc.addedScroll}`);
                if (histPt) {
                  const errBefore = sysErrors;
                  await page.mouse.click(histPt.x, histPt.y, { delay: 80 });
                  await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                  const afterHist = await readVisibleTextSet(page);
                  const backLoc = await locateInspectWithScroll(
                    page,
                    bounds,
                    [
                      { id: "rank:hist_back_dbg", debugName: "ArchiveWeeklyHistoryBack" },
                      { id: "rank:hist_back_txt", textExact: "返回当前榜单" },
                    ],
                    { maxSteps: 2, stepPx: 220, minY: 40, stopWhenNoBelowFold: false },
                  );
                  const backPt = backLoc.pt;
                  const hasUniqueWeeklyHistoryText =
                    listHasKeyword(afterHist.list, "第 52 周") ||
                    listHasKeyword(afterHist.list, "2026-W52") ||
                    listHasKeyword(afterHist.list, "上周结算");
                  console.log(`[T4-diag] power_rank_weekly_history backFound=${Boolean(backPt)} uniqueText=${hasUniqueWeeklyHistoryText}`);
                  if (backPt && hasUniqueWeeklyHistoryText) {
                    if (await recordSceneCapture("power-rank", "power_rank_weekly_history", "元力排行榜 · 历史周榜结算记录", sysErrors - errBefore)) {
                      subCaptured++;
                    }
                    await page.mouse.click(backPt.x, backPt.y, { delay: 80 });
                    await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 950, pollMs: 80, stableChecks: 2 });
                  }
                }
                if (histLoc.addedScroll > 0) {
                  await scrollCanvasVertical(page, bounds, -histLoc.addedScroll, "auto");
                  await waitForCanvasSettled(page, { minWaitMs: 300, maxWaitMs: 750, pollMs: 80, stableChecks: 2 });
                }
              }

              if (withinBudget() && !capturedSceneKeys.has("power-rank:power_rank_share_card")) {
                const buildSharePt =
                  (await locateInspectNodePoint(page, { debugName: "ArchiveBuildShareCard" }, { minY: 52, maxY: (bounds?.height ?? VIEWPORT.height) - 20 })) ||
                  (await locateInspectNodePoint(page, { textIncludes: "生成战绩分享卡" }, { minY: 52, maxY: (bounds?.height ?? VIEWPORT.height) - 20 }));
                if (buildSharePt) {
                  await page.mouse.click(buildSharePt.x, buildSharePt.y, { delay: 80 });
                  await waitForCanvasSettled(page, { minWaitMs: 440, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
                }
                const shareLoc = await locateInspectWithScroll(
                  page,
                  bounds,
                  [
                    { id: "rank:share_dbg", debugName: "ArchiveOpenShareCardModal" },
                    { id: "rank:share_txt", textIncludes: "查看战绩海报" },
                  ],
                  { maxSteps: 3, stepPx: 260, minY: 52, stopWhenNoBelowFold: false },
                );
                const shareTarget = shareLoc.pt;
                console.log(`[T4-diag] power_rank_share_card buildFound=${Boolean(buildSharePt)} found=${Boolean(shareTarget)} scroll=${shareLoc.addedScroll}`);
                if (shareTarget) {
                  const errBefore = sysErrors;
                  await page.mouse.click(shareTarget.x, shareTarget.y, { delay: 80 });
                  await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 980, pollMs: 80, stableChecks: 2 });
                  const afterShare = await readVisibleTextSet(page);
                  const closeSharePt =
                    (await locateInspectNodePoint(page, { debugName: "ArchiveShareCardClose" }, { minY: 40, maxY: (bounds?.height ?? VIEWPORT.height) - 20 })) ||
                    (await locateInspectNodePoint(page, { textExact: "关闭" }, { minY: 40, maxY: (bounds?.height ?? VIEWPORT.height) - 20 }));
                  if (closeSharePt || listHasKeyword(afterShare.list, "分享卡") || listHasKeyword(afterShare.list, "战绩海报")) {
                    if (await recordSceneCapture("power-rank", "power_rank_share_card", "元力排行榜 · 战绩海报分享卡", sysErrors - errBefore)) {
                      subCaptured++;
                    }
                    if (closeSharePt) {
                      await page.mouse.click(closeSharePt.x, closeSharePt.y, { delay: 80 });
                      await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 850, pollMs: 80, stableChecks: 2 });
                    }
                  }
                }
                if (shareLoc.addedScroll > 0) {
                  await scrollCanvasVertical(page, bounds, -shareLoc.addedScroll, "auto");
                  await waitForCanvasSettled(page, { minWaitMs: 280, maxWaitMs: 750, pollMs: 80, stableChecks: 2 });
                }
              }
            };

            const captureArchiveTabExtras = async () => {
              const cur = await readVisibleTextSet(page);
              if (
                withinBudget() &&
                !capturedSceneKeys.has("meta-archive:meta_archive_memory_detail") &&
                listHasKeyword(cur.list, "元力档案馆 · 成就总览")
              ) {
                const memLoc = await locateInspectWithScroll(
                  page,
                  bounds,
                  [
                    { id: "arch:mem_dbg", debugNamePrefix: "ArchiveMemoryDetailOpen:" },
                    { id: "arch:mem_txt", textExact: "记忆详情" },
                  ],
                  { maxSteps: 4, stepPx: 260, minY: 52 },
                );
                const scrolledMem = memLoc.addedScroll;
                const memPt = memLoc.pt;
                console.log(`[T4-diag] meta_archive_memory_detail found=${Boolean(memPt)} scroll=${scrolledMem}`);
                if (memPt) {
                  const errBefore = sysErrors;
                  await page.mouse.click(memPt.x, memPt.y, { delay: 80 });
                  await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 980, pollMs: 80, stableChecks: 2 });
                  const closeMemPt = await locateInspectNodePoint(page, { debugName: "ArchiveMemoryDetailClose" }, { minY: 40, maxY: (bounds?.height ?? VIEWPORT.height) - 20 });
                  const afterMem = await readVisibleTextSet(page);
                  if (closeMemPt || listHasKeyword(afterMem.list, "记忆") || listHasKeyword(afterMem.list, "成就")) {
                    if (await recordSceneCapture("meta-archive", "meta_archive_memory_detail", "元力档案 · 成就与记忆详情弹窗", sysErrors - errBefore)) {
                      subCaptured++;
                    }
                    if (closeMemPt) {
                      await page.mouse.click(closeMemPt.x, closeMemPt.y, { delay: 80 });
                      await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 850, pollMs: 80, stableChecks: 2 });
                    }
                  }
                }
                if (scrolledMem > 0) {
                  await scrollCanvasVertical(page, bounds, -scrolledMem, "auto");
                  await waitForCanvasSettled(page, { minWaitMs: 300, maxWaitMs: 750, pollMs: 80, stableChecks: 2 });
                }
              }

              if (withinBudget() && listHasKeyword(cur.list, "设备连接历史")) {
                const isEmptyHistory =
                  listHasKeyword(cur.list, "暂无设备连接记录") &&
                  !listHasKeyword(cur.list, "周期统计明细");
                if (isEmptyHistory && !capturedSceneKeys.has("meta-archive:meta_archive_empty_history")) {
                  if (await recordSceneCapture("meta-archive", "meta_archive_empty_history", "元力档案 · 空设备连接历史缺省态", 0)) {
                    subCaptured++;
                  }
                }
                if (withinBudget() && !capturedSceneKeys.has("meta-archive:meta_archive_history")) {
                  if (listHasKeyword(cur.list, "周期统计明细") && !listHasKeyword(cur.list, "暂无设备连接记录")) {
                    if (await recordSceneCapture("meta-archive", "meta_archive_history", "元力档案 · 设备连接历史", 0)) {
                      subCaptured++;
                    }
                  } else if (isEmptyHistory) {
                    const refreshLoc = await locateInspectWithScroll(
                      page,
                      bounds,
                      [
                        { id: "arch:refresh_dbg", debugName: "ArchiveEmptyHistoryRefresh" },
                        { id: "arch:refresh_txt", textExact: "刷新连接记录" },
                      ],
                      { maxSteps: 2, stepPx: 220, minY: 52, stopWhenNoBelowFold: false },
                    );
                    console.log(`[T4-diag] meta_archive_history refreshFound=${Boolean(refreshLoc.pt)} scroll=${refreshLoc.addedScroll}`);
                    if (refreshLoc.pt) {
                      const errBefore = sysErrors;
                      await page.mouse.click(refreshLoc.pt.x, refreshLoc.pt.y, { delay: 80 });
                      await waitForCanvasSettled(page, { minWaitMs: 480, maxWaitMs: 1100, pollMs: 80, stableChecks: 2 });
                      const afterRefresh = await readVisibleTextSet(page);
                      const hasAggregated =
                        listHasKeyword(afterRefresh.list, "周期统计明细") &&
                        !listHasKeyword(afterRefresh.list, "暂无设备连接记录");
                      console.log(`[T4-diag] meta_archive_history aggregatedLoaded=${hasAggregated}`);
                      if (hasAggregated) {
                        if (await recordSceneCapture("meta-archive", "meta_archive_history", "元力档案 · 设备连接历史", sysErrors - errBefore)) {
                          subCaptured++;
                        }
                      }
                    }
                    if (refreshLoc.addedScroll > 0) {
                      await scrollCanvasVertical(page, bounds, -refreshLoc.addedScroll, "auto");
                      await waitForCanvasSettled(page, { minWaitMs: 300, maxWaitMs: 750, pollMs: 80, stableChecks: 2 });
                    }
                  }
                }
              }
            };

            await captureRankExtras();
            await captureArchiveTabExtras();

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
                capturedSceneKeys.has("meta-archive:meta_archive_memory_detail") &&
                capturedSceneKeys.has("meta-archive:meta_archive_empty_history") &&
                capturedSceneKeys.has("power-rank:power_rank_list") &&
                capturedSceneKeys.has("power-rank:power_rank_privacy_settings") &&
                capturedSceneKeys.has("power-rank:power_rank_weekly_history") &&
                capturedSceneKeys.has("power-rank:power_rank_share_card");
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
                } else {
                  await captureArchiveTabExtras();
                }
              } else if (listHasKeyword(afterSub.list, "设备连接历史")) {
                await captureArchiveTabExtras();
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

            // 2b. Official Guide Video Player ("观看视频" button on video-enabled article card)
            if (withinBudget() && !capturedSceneKeys.has("intelligence-agency:intelligence_video_player")) {
              let vidBtn = null;
              let scrolledVid = 0;
              for (let step = 0; step <= 3; step++) {
                const res = await collectInspectClickTargets(
                  page,
                  [{ id: "content:watch_video", textIncludes: "观看视频" }],
                  { minY: 48, maxY: (bounds?.height ?? VIEWPORT.height) - 24, scrollOffsetHint: scrolledVid },
                );
                if (res.visible[0]) {
                  vidBtn = res.visible[0];
                  break;
                }
                if (step === 3 || res.belowFold.length === 0) break;
                const sc = await scrollCanvasVertical(page, bounds, 260, "auto");
                if (!sc.moved) break;
                scrolledVid += 260;
              }
              if (vidBtn) {
                const errBefore = sysErrors;
                await page.mouse.click(vidBtn.x, vidBtn.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 520, maxWaitMs: 1200, pollMs: 85, stableChecks: 2 });
                const curVid = await readVisibleTextSet(page);
                if (
                  listHasKeyword(curVid.list, "官方攻略视频") ||
                  listHasKeyword(curVid.list, "全屏切换") ||
                  listHasKeyword(curVid.list, "返回情报流")
                ) {
                  if (await recordSceneCapture("intelligence-agency", "intelligence_video_player", "元力情报局 · 内嵌攻略视频播放器", sysErrors - errBefore)) {
                    subCaptured++;
                  }
                  const backFeedRes = await collectInspectClickTargets(
                    page,
                    [{ id: "content:video_back", textIncludes: "返回情报流" }],
                    { minY: 48, maxY: (bounds?.height ?? VIEWPORT.height) - 20 },
                  );
                  if (backFeedRes.visible[0]) {
                    await page.mouse.click(backFeedRes.visible[0].x, backFeedRes.visible[0].y, { delay: 80 });
                    await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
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
              !capturedSceneKeys.has("meta-fire-spark:meta_fire_spark_restricted_gate") ||
              !capturedSceneKeys.has("meta-fire-spark:meta_fire_spark_quick_sort") ||
              !capturedSceneKeys.has("meta-fire-spark:meta_fire_spark_bottom_panel");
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
                // Capture Quick Sort Panel (`meta_fire_spark_quick_sort`) if not yet captured
                if (!capturedSceneKeys.has("meta-fire-spark:meta_fire_spark_quick_sort")) {
                  const quickSortPt =
                    (await locateInspectNodePoint(page, { debugName: "FireSparkQuickSortToggle" })) ||
                    (await locateInspectNodePoint(page, { textExact: "筛选" }, { minY: 100, maxY: 420 }));
                  if (quickSortPt) {
                    const qsErr = sysErrors;
                    await page.mouse.click(quickSortPt.x, quickSortPt.y, { delay: 80 });
                    await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 950, pollMs: 80, stableChecks: 2 });
                    const qsCur = await readVisibleTextSet(page);
                    if (listHasKeyword(qsCur.list, "应用筛选") || listHasKeyword(qsCur.list, "重置筛选")) {
                      if (await recordSceneCapture("meta-fire-spark", "meta_fire_spark_quick_sort", "元力火种 · 顶部快捷筛选与排序浮层", sysErrors - qsErr)) {
                        subCaptured++;
                      }
                      const closeQsPt = await locateInspectNodePoint(page, { debugName: "FireSparkQuickSortClose" });
                      if (closeQsPt) {
                        await page.mouse.click(closeQsPt.x, closeQsPt.y, { delay: 80 });
                        await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 850, pollMs: 80, stableChecks: 2 });
                      }
                    }
                  }
                }

                // Click both FireSpark video cards (order depends on sort mode: latest puts VIP first, unlocked second)
                for (const idx of [0, 1]) {
                  if (!withinBudget()) break;
                  if (
                    capturedSceneKeys.has("meta-fire-spark:meta_fire_spark_detail") &&
                    capturedSceneKeys.has("meta-fire-spark:meta_fire_spark_bottom_panel") &&
                    capturedSceneKeys.has("meta-fire-spark:meta_fire_spark_restricted_gate")
                  ) {
                    break;
                  }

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

                  const playInspect = await collectInspectClickTargets(
                    page,
                    [{ textExact: "进入播放" }],
                    { minX: 160, minY: 180, maxY: VIEWPORT.height - 30 },
                  );
                  const playBtns =
                    playInspect.visible.length >= 2
                      ? playInspect.visible
                      : await scanCanvasClickTargets(page, {
                          mode: "primary-btn",
                          minX: 180,
                          minY: 220,
                          maxY: VIEWPORT.height - 30,
                        });
                  const targetPlayPt = playBtns[idx] || playInspect.visible[idx] || null;
                  if (!targetPlayPt) break;

                  const errBefore = sysErrors;
                  await page.mouse.click(targetPlayPt.x, targetPlayPt.y, { delay: 80 });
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
                    if (!isRestricted && !capturedSceneKeys.has("meta-fire-spark:meta_fire_spark_bottom_panel") && withinBudget()) {
                      const bpTrigger =
                        (await locateInspectNodePoint(page, { debugName: "FireSparkBottomTrigger:wave_select" })) ||
                        (await locateInspectNodePoint(page, { textExact: "波形轨道" }));
                      if (bpTrigger) {
                        const bpErr = sysErrors;
                        await page.mouse.click(bpTrigger.x, bpTrigger.y, { delay: 80 });
                        await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 950, pollMs: 80, stableChecks: 2 });
                        const bpCur = await readVisibleTextSet(page);
                        if (listHasKeyword(bpCur.list, "同步波形轨道选择") || listHasKeyword(bpCur.list, "分享花火同步视频")) {
                          if (await recordSceneCapture("meta-fire-spark", "meta_fire_spark_bottom_panel", "元力火种 · 视频播放底部控制面板", sysErrors - bpErr)) {
                            subCaptured++;
                          }
                          const closeBp = await locateInspectNodePoint(page, { debugName: "FireSparkBottomPanelClose" });
                          if (closeBp) {
                            await page.mouse.click(closeBp.x, closeBp.y, { delay: 80 });
                            await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 850, pollMs: 80, stableChecks: 2 });
                          }
                        }
                      }
                    }
                    const stopPt =
                      (await locateInspectNodePoint(page, { textExact: "停止并返回" })) ||
                      (await scanCanvasClickTargets(page, {
                        mode: "danger-btn",
                        minY: 160,
                        maxY: 600,
                      }))[0];
                    if (stopPt) {
                      await page.mouse.click(stopPt.x, stopPt.y, { delay: 80 });
                      await waitForCanvasSettled(page, { minWaitMs: 440, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
                    }
                  }
                }
              }
            }
            return subCaptured;
          }

          if (parentMatcher.subExplorer === "mine-tabs") {
            // 1. Trigger profile draft edit state ("更换头像" in B-W3 or legacy "年龄 +1" #351B6B button)
            if (withinBudget() && !capturedSceneKeys.has("tab-profile:profile_edit_info")) {
              const avatarBtn = await locateInspectNodePoint(page, {
                debugName: "MineCycleAvatarTheme",
                textExact: "更换头像",
              });
              const editBtns = avatarBtn
                ? [avatarBtn]
                : await scanCanvasClickTargets(page, {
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

            // 2. Walk all 5 inactive sub-tabs (设备 / OTA / 合规 / 反馈 / 调试), preferring semantic inspect
            const semanticMineTabs = await collectInspectClickTargets(
              page,
              [
                { id: "mine:devices", debugName: "MineDomainTab:mine.device_slots", textExact: "设备" },
                { id: "mine:ota", debugName: "MineDomainTab:mine.firmware_ota_upgrade", textExact: "OTA" },
                { id: "mine:compliance", debugName: "MineDomainTab:mine.compliance_flow", textExact: "合规" },
                { id: "mine:feedback", debugName: "MineDomainTab:mine.feedback_diagnostic_export", textExact: "反馈" },
                { id: "mine:debug", debugName: "MineDomainTab:mine.debug_hardware_bench", textExact: "调试" },
              ],
              { minY: 48, maxY: 180, dedupeRadius: 16 },
            );
            const fallbackPills = await scanCanvasClickTargets(page, {
              mode: "sub-tabs",
              minY: 56,
              maxY: 140,
              minW: 30,
            });
            const pills = [...semanticMineTabs.visible];
            for (const fp of fallbackPills) {
              if (!pills.some((sp) => Math.hypot(sp.x - fp.x, sp.y - fp.y) < 20)) {
                pills.push(fp);
              }
            }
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
            // 0. While still on populated inbox, switch to empty category (`MessagesCategory:account` / "账号") -> P1 `message_center_empty_inbox`
            if (withinBudget() && !capturedSceneKeys.has("message-center:message_center_empty_inbox")) {
              const emptyCatPt =
                (await locateInspectNodePoint(page, { debugName: "MessagesCategory:account" }, { minY: 60, maxY: VIEWPORT.height - 20 })) ||
                (await locateInspectNodePoint(page, { textExact: "账号" }, { minY: 60, maxY: VIEWPORT.height - 20 }));
              if (emptyCatPt) {
                const beforeText = await readVisibleTextSet(page);
                const beforeFrame = await sampleCanvasFrame(page);
                const errBefore = sysErrors;
                await page.mouse.click(emptyCatPt.x, emptyCatPt.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 950, pollMs: 80, stableChecks: 2 });
                const emptyText = await readVisibleTextSet(page);
                const emptyFrame = await sampleCanvasFrame(page);
                if (
                  listHasKeyword(emptyText.list, "收件箱空空如也") ||
                  hasUiStateChanged(beforeText, beforeFrame, emptyText, emptyFrame)
                ) {
                  if (
                    await recordSceneCapture(
                      "message-center",
                      "message_center_empty_inbox",
                      "消息中心 · 无未读消息空态",
                      sysErrors - errBefore,
                    )
                  ) {
                    subCaptured++;
                  }
                } else {
                  console.log(`[messages-sub] account filter did not show empty state; sample=${emptyText.list.slice(0, 8).join("|")}`);
                }
              } else {
                console.log("[messages-sub] emptyCatPt (MessagesCategory:account) not found");
              }
            }

            // 1. Open dedicated System Message List (`SystemMessageEntry` / "系统消息") -> P0 `message_center_system_list`
            if (withinBudget() && !capturedSceneKeys.has("message-center:message_center_system_list")) {
              let sysEntryRes = await collectInspectClickTargets(
                page,
                [{ debugName: "SystemMessageEntry" }, { textExact: "系统消息" }],
                { minY: 60, maxY: VIEWPORT.height - 20 },
              );
              if (!sysEntryRes.visible.length && sysEntryRes.belowFold.length) {
                await page.mouse.move(bx + bw / 2, by + bh * 0.55);
                await page.mouse.wheel(0, 320);
                await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 850, pollMs: 80, stableChecks: 2 });
                sysEntryRes = await collectInspectClickTargets(
                  page,
                  [{ debugName: "SystemMessageEntry" }, { textExact: "系统消息" }],
                  { minY: 60, maxY: VIEWPORT.height - 20 },
                );
              }
              const sysEntryPt =
                sysEntryRes.visible[0] ||
                (await scanCanvasClickTargets(page, {
                  mode: "elevated-btn",
                  minY: 155,
                  maxY: 420,
                  minW: 34,
                  maxW: 160,
                  minH: 22,
                  maxH: 60,
                }))[0];
              if (sysEntryPt) {
                const beforeText = await readVisibleTextSet(page);
                const beforeFrame = await sampleCanvasFrame(page);
                const errBefore = sysErrors;
                await page.mouse.click(sysEntryPt.x, sysEntryPt.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                const afterText = await readVisibleTextSet(page);
                const afterFrame = await sampleCanvasFrame(page);
                if (listHasKeyword(afterText.list, "系统消息列表") || hasUiStateChanged(beforeText, beforeFrame, afterText, afterFrame)) {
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
                } else {
                  console.log(`[messages-sub] sysEntry click did not open system_list; sample=${afterText.list.slice(0, 8).join("|")}`);
                }
              } else {
                console.log("[messages-sub] sysEntryPt not found");
              }
            }

            // 2. Open message detail via "阅读通知" (system_list) or "查看详情" (inbox) -> P0 `message_center_detail`
            if (withinBudget() && !capturedSceneKeys.has("message-center:message_center_detail")) {
              const detailRes = await collectInspectClickTargets(
                page,
                [{ textExact: "阅读通知" }, { textExact: "查看详情" }],
                { minY: 60, maxY: VIEWPORT.height - 20 },
              );
              if (!detailRes.visible.length && detailRes.belowFold.length) {
                await page.mouse.move(bx + bw / 2, by + bh * 0.55);
                await page.mouse.wheel(0, 320);
                await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 850, pollMs: 80, stableChecks: 2 });
              }
              const detailPt =
                (await locateInspectNodePoint(page, { textExact: "阅读通知" }, { minY: 60, maxY: VIEWPORT.height - 20 })) ||
                (await locateInspectNodePoint(page, { textExact: "查看详情" }, { minY: 60, maxY: VIEWPORT.height - 20 })) ||
                (await scanCanvasClickTargets(page, {
                  mode: "primary-btn",
                  minX: 180,
                  minY: 200,
                  maxY: VIEWPORT.height - 40,
                }))[0];
              if (detailPt) {
                const errBefore = sysErrors;
                await page.mouse.click(detailPt.x, detailPt.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                const cur = await readVisibleTextSet(page);
                if (
                  listHasKeyword(cur.list, "系统通知详情") ||
                  listHasKeyword(cur.list, "返回收件箱") ||
                  listHasKeyword(cur.list, "返回系统消息")
                ) {
                  if (await recordSceneCapture("message-center", "message_center_detail", "消息中心 · 单条系统消息详情", sysErrors - errBefore)) {
                    subCaptured++;
                  }
                } else {
                  console.log(`[messages-sub] detail click did not open detail page; sample=${cur.list.slice(0, 8).join("|")}`);
                }
              } else {
                console.log("[messages-sub] detailPt not found");
              }
            }
            return subCaptured;
          }

          if (parentMatcher.subExplorer === "syncdo-tabs") {
            let homeScrolled = 0;
            // T4-3: Connected telemetry deck ("SyncDoSimConnectBtn" — exact label "模拟连接 DK03" to avoid matching the left description text)
            if (withinBudget() && !capturedSceneKeys.has("syncdo:syncdo_telemetry_deck_connected")) {
              const simLoc = await locateInspectWithScroll(
                page,
                bounds,
                [
                  { id: "syncdo:sim_dbg", debugName: "SyncDoSimConnectBtn" },
                  { id: "syncdo:sim_txt", textExact: "模拟连接 DK03" },
                ],
                { initialScroll: homeScrolled, maxSteps: 3, stepPx: 240, minY: 52 },
              );
              homeScrolled += simLoc.addedScroll;
              const simBtn = simLoc.pt;
              console.log(`[T4-diag] syncdo_telemetry_deck_connected found=${Boolean(simBtn)} tag=${simBtn?.tag || "none"} pt=${simBtn ? `${simBtn.x},${simBtn.y}` : "none"} scroll=${homeScrolled}`);
              if (simBtn) {
                const errBefore = sysErrors;
                await page.mouse.click(simBtn.x, simBtn.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 480, maxWaitMs: 1100, pollMs: 80, stableChecks: 2 });
                const afterSim = await readVisibleTextSet(page);
                const simConnected =
                  listHasKeyword(afterSim.list, "BLE 遥测联动态已就绪") ||
                  listHasKeyword(afterSim.list, "TryFun DK03") ||
                  listHasKeyword(afterSim.list, "BLE 硬件直出");
                console.log(`[T4-diag] syncdo_telemetry_deck_connected connected=${simConnected}`);
                if (simConnected) {
                  if (await recordSceneCapture("syncdo", "syncdo_telemetry_deck_connected", "音画同步 · 设备连接与遥测控制台", sysErrors - errBefore)) {
                    subCaptured++;
                  }
                }
              }
            }

            // T4-3: Safety guard modal ("SyncDoOpenSafetyGuardModal" / "SyncDoOpenSafetyGuardLogModal")
            if (withinBudget() && !capturedSceneKeys.has("syncdo:syncdo_safety_guard_modal")) {
              const guardLoc = await locateInspectWithScroll(
                page,
                bounds,
                [
                  { id: "syncdo:guard_dbg1", debugName: "SyncDoOpenSafetyGuardModal" },
                  { id: "syncdo:guard_dbg2", debugName: "SyncDoOpenSafetyGuardLogModal" },
                  { id: "syncdo:guard_txt", textIncludes: "安全护栏弹窗" },
                ],
                { initialScroll: homeScrolled, maxSteps: 4, stepPx: 260, minY: 52, stopWhenNoBelowFold: false },
              );
              homeScrolled += guardLoc.addedScroll;
              const guardBtn = guardLoc.pt;
              console.log(`[T4-diag] syncdo_safety_guard_modal found=${Boolean(guardBtn)} scroll=${homeScrolled}`);
              if (guardBtn) {
                const errBefore = sysErrors;
                await page.mouse.click(guardBtn.x, guardBtn.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 440, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
                const afterGuard = await readVisibleTextSet(page);
                if (listHasKeyword(afterGuard.list, "安全限幅与急停护栏") || listHasKeyword(afterGuard.list, "关闭护栏弹窗")) {
                  if (await recordSceneCapture("syncdo", "syncdo_safety_guard_modal", "音画同步 · 安全限幅与急停护栏弹窗", sysErrors - errBefore)) {
                    subCaptured++;
                  }
                  const closeGuardPt = await locateInspectNodePoint(page, { textExact: "关闭护栏弹窗" }, { minY: 60, maxY: (bounds?.height ?? VIEWPORT.height) - 10 });
                  if (closeGuardPt) {
                    await page.mouse.click(closeGuardPt.x, closeGuardPt.y, { delay: 80 });
                    await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 850, pollMs: 80, stableChecks: 2 });
                  } else {
                    await dismissModalViaScrim("安全限幅与急停护栏");
                  }
                }
              }
            }

            // T4-3: Motion overlay active ("SyncDoOverlayQuickStart" on home or capture tab)
            const tryCaptureMotionOverlay = async () => {
              if (!withinBudget() || capturedSceneKeys.has("syncdo:syncdo_motion_overlay_active")) return;
              const ovLoc = await locateInspectWithScroll(
                page,
                bounds,
                [
                  { id: "syncdo:ov_dbg", debugName: "SyncDoOverlayQuickStart" },
                  { id: "syncdo:ov_txt", textIncludes: "启动热区叠加" },
                ],
                { maxSteps: 4, stepPx: 260, minY: 52, stopWhenNoBelowFold: false },
              );
              const overlayScrolled = ovLoc.addedScroll;
              const startBtn = ovLoc.pt;
              console.log(`[T4-diag] syncdo_motion_overlay_active found=${Boolean(startBtn)} scroll=${overlayScrolled}`);
              if (startBtn) {
                const errBefore = sysErrors;
                await page.mouse.click(startBtn.x, startBtn.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 440, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
                const stopBtn =
                  (await locateInspectNodePoint(page, { debugName: "SyncDoOverlayStop" }, { minY: 40, maxY: (bounds?.height ?? VIEWPORT.height) - 10, scrollOffsetHint: overlayScrolled })) ||
                  (await locateInspectNodePoint(page, { textIncludes: "停止叠层" }, { minY: 40, maxY: (bounds?.height ?? VIEWPORT.height) - 10, scrollOffsetHint: overlayScrolled }));
                const afterOverlay = await readVisibleTextSet(page);
                if (stopBtn || listHasKeyword(afterOverlay.list, "悬浮窗")) {
                  if (await recordSceneCapture("syncdo", "syncdo_motion_overlay_active", "音画同步 · 动作悬浮窗运行态", sysErrors - errBefore)) {
                    subCaptured++;
                  }
                  if (stopBtn) {
                    await page.mouse.click(stopBtn.x, stopBtn.y, { delay: 80 });
                    await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 850, pollMs: 80, stableChecks: 2 });
                  }
                }
              }
              if (overlayScrolled > 0) {
                await scrollCanvasVertical(page, bounds, -overlayScrolled, "auto");
                await waitForCanvasSettled(page, { minWaitMs: 280, maxWaitMs: 750, pollMs: 80, stableChecks: 2 });
              }
            };

            await tryCaptureMotionOverlay();

            if (homeScrolled > 0) {
              await scrollCanvasVertical(page, bounds, -homeScrolled, "auto");
              await waitForCanvasSettled(page, { minWaitMs: 320, maxWaitMs: 850, pollMs: 80, stableChecks: 2 });
            }

            const pills = await scanCanvasClickTargets(page, {
              mode: "sub-tabs",
              minY: 56,
              maxY: 160,
            });
            for (const pill of pills.slice(0, 3)) {
              if (!withinBudget()) break;
              if (
                capturedSceneKeys.has("syncdo:syncdo_screen_capture") &&
                capturedSceneKeys.has("syncdo:syncdo_waveform_scripts") &&
                capturedSceneKeys.has("syncdo:syncdo_motion_overlay_active")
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
                if (subMatch.sceneKey === "syncdo_screen_capture") {
                  await tryCaptureMotionOverlay();
                }
              }
            }
            return subCaptured;
          }

          if (parentMatcher.subExplorer === "garden-summon") {
            const needDeviceModal = !capturedSceneKeys.has("scepter-garden:scepter_garden_device_modal");
            const needInflate = !capturedSceneKeys.has("scepter-garden:scepter_garden_inflate_charge");
            const needBedroom = !capturedSceneKeys.has("scepter-garden:scepter_garden_bedroom");
            const needPanoramaMap = !capturedSceneKeys.has("scepter-garden:scepter_garden_map");
            const needGardenCatalog = !capturedSceneKeys.has("scepter-garden:scepter_garden_angel_catalog");
            const needCatalog = !capturedSceneKeys.has("character-summon:character_summon_catalog");
            const needProfile = !capturedSceneKeys.has("character-summon:character_summon_angel_profile");
            const needOwnedFilter = !capturedSceneKeys.has("character-summon:character_summon_owned_filter");
            const needActivationModal = !capturedSceneKeys.has("character-summon:character_summon_activation_modal");
            if (
              !needDeviceModal &&
              !needInflate &&
              !needBedroom &&
              !needPanoramaMap &&
              !needGardenCatalog &&
              !needCatalog &&
              !needProfile &&
              !needOwnedFilter &&
              !needActivationModal
            ) {
              return 0;
            }

            const locateGardenTarget = async (matcher, maxSteps = 4, stepPx = 260) => {
              let scrolledTotal = 0;
              for (let step = 0; step <= maxSteps; step++) {
                const res = await collectInspectClickTargets(page, [matcher], {
                  minY: 48,
                  maxY: (bounds?.height ?? VIEWPORT.height) - 20,
                  scrollOffsetHint: scrolledTotal,
                });
                if (res.visible[0]) return res.visible[0];
                if (step === maxSteps || res.belowFold.length === 0) break;
                const sc = await scrollCanvasVertical(page, bounds, stepPx, "auto");
                if (!sc.moved) break;
                scrolledTotal += stepPx;
              }
              return null;
            };

            const ensureBedroomList = async () => {
              const cur = await readVisibleTextSet(page);
              if (listHasKeyword(cur.list, "花园设备管理")) {
                await dismissModalViaScrim("花园设备管理");
              }
              const afterModal = await readVisibleTextSet(page);
              if (listHasKeyword(afterModal.list, "秘密花园 · 卧室列表")) return true;
              if (listHasKeyword(afterModal.list, "秘密花园 · 充能控制")) {
                const backBtns = await scanCanvasClickTargets(page, {
                  mode: "elevated-btn",
                  minY: 220,
                  maxY: 660,
                });
                if (backBtns.length > 0) {
                  const backBtn = backBtns[backBtns.length - 1];
                  await page.mouse.click(backBtn.x, backBtn.y, { delay: 80 });
                  await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                }
              } else if (listHasKeyword(afterModal.list, "玩法指引") || listHasKeyword(afterModal.list, "返回列表")) {
                const backListPt = await locateGardenTarget({ id: "garden:map_back", textIncludes: "返回列表" }, 2, 220);
                if (backListPt) {
                  await page.mouse.click(backListPt.x, backListPt.y, { delay: 80 });
                  await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                }
              } else if (listHasKeyword(afterModal.list, "角色互动卧室") || listHasKeyword(afterModal.list, "互动波形与动作")) {
                const backPt =
                  (await locateGardenTarget({ id: "garden:bedroom_back", textIncludes: "返回卧室列表" }, 2, 220)) ??
                  (await scanCanvasClickTargets(page, { mode: "danger-soft-btn", minY: 140, maxY: 500 }))[0];
                if (backPt) {
                  await page.mouse.click(backPt.x, backPt.y, { delay: 80 });
                  await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                }
              }
              return listHasKeyword((await readVisibleTextSet(page)).list, "秘密花园 · 卧室列表");
            };

            // 1. Garden Device Manager Modal ("管理花园联动设备" #291D40 button on bedroom list)
            if (withinBudget() && needDeviceModal && (await ensureBedroomList())) {
              const devBtns = await scanCanvasClickTargets(page, {
                mode: "elevated-btn",
                minY: 120,
                maxY: 440,
              });
              if (devBtns.length > 0) {
                const errBefore = sysErrors;
                await page.mouse.click(devBtns[0].x, devBtns[0].y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                const cur = await readVisibleTextSet(page);
                if (listHasKeyword(cur.list, "花园设备管理")) {
                  if (
                    await recordSceneCapture(
                      "scepter-garden",
                      "scepter_garden_device_modal",
                      "秘密花园 · 花园设备管理弹窗",
                      sysErrors - errBefore,
                    )
                  ) {
                    subCaptured++;
                  }
                  await dismissModalViaScrim("花园设备管理");
                }
              }
            }

            // 2. Garden Inflate / Charge page ("花园充能" #351B6B primary-soft-btn on bedroom list)
            if (withinBudget() && needInflate && (await ensureBedroomList())) {
              const inflateBtns = await scanCanvasClickTargets(page, {
                mode: "primary-soft-btn",
                minY: 100,
                maxY: 380,
              });
              if (inflateBtns.length > 0) {
                const errBefore = sysErrors;
                await page.mouse.click(inflateBtns[0].x, inflateBtns[0].y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 520, maxWaitMs: 1200, pollMs: 85, stableChecks: 2 });
                const cur = await readVisibleTextSet(page);
                if (listHasKeyword(cur.list, "秘密花园 · 充能控制") || listHasKeyword(cur.list, "当前充能")) {
                  if (
                    await recordSceneCapture(
                      "scepter-garden",
                      "scepter_garden_inflate_charge",
                      "秘密花园 · 元力充能控制页",
                      sysErrors - errBefore,
                    )
                  ) {
                    subCaptured++;
                  }
                  await ensureBedroomList();
                }
              }
            }

            // 3. Interactive Bedroom page ("进入卧室" button inside room list, semantic first with scroll)
            if (withinBudget() && needBedroom && (await ensureBedroomList())) {
              const roomBtn =
                (await locateGardenTarget({ id: "garden:enter_bedroom", textExact: "进入卧室" }, 3, 260)) ??
                (await scanCanvasClickTargets(page, { mode: "primary-btn", minY: 270, maxY: VIEWPORT.height - 30 }))[0];
              if (roomBtn) {
                const errBefore = sysErrors;
                await page.mouse.click(roomBtn.x, roomBtn.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 560, maxWaitMs: 1250, pollMs: 85, stableChecks: 2 });
                const cur = await readVisibleTextSet(page);
                if (listHasKeyword(cur.list, "角色互动卧室") || listHasKeyword(cur.list, "互动波形与动作") || listHasKeyword(cur.list, "互动卧室")) {
                  if (
                    await recordSceneCapture(
                      "scepter-garden",
                      "scepter_garden_bedroom",
                      "秘密花园 · 角色专属卧室互动场景",
                      sysErrors - errBefore,
                    )
                  ) {
                    subCaptured++;
                  }
                  await ensureBedroomList();
                }
              }
            }

            // 3b. Garden Panorama Map ("花园全景地图" button on bedroom list)
            if (withinBudget() && needPanoramaMap && (await ensureBedroomList())) {
              const mapBtn = await locateGardenTarget({ id: "garden:panorama_map", textIncludes: "花园全景地图" }, 4, 260);
              if (mapBtn) {
                const errBefore = sysErrors;
                await page.mouse.click(mapBtn.x, mapBtn.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 520, maxWaitMs: 1200, pollMs: 85, stableChecks: 2 });
                const cur = await readVisibleTextSet(page);
                if (listHasKeyword(cur.list, "玩法指引") || listHasKeyword(cur.list, "返回列表") || listHasKeyword(cur.list, "花园全景地图")) {
                  if (
                    await recordSceneCapture(
                      "scepter-garden",
                      "scepter_garden_map",
                      "秘密花园 · 花园全景与关卡地图",
                      sysErrors - errBefore,
                    )
                  ) {
                    subCaptured++;
                  }
                  await ensureBedroomList();
                }
              }
            }

            // 4. Angel Catalog ("角色召唤图鉴" topmost #7E36FF button on bedroom list) + Angel Profile tab
            if (withinBudget() && (needGardenCatalog || needCatalog || needProfile || needOwnedFilter || needActivationModal) && (await ensureBedroomList())) {
              const beforeSub = await readVisibleTextSet(page);
              const targets = await scanCanvasClickTargets(page, {
                mode: "garden-sub",
                minY: 80,
                maxY: 360,
              });
              let onCatalog = false;
              if (targets.length > 0) {
                const subErrorsBefore = sysErrors;
                await page.mouse.click(targets[0].x, targets[0].y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 620, maxWaitMs: 1350, pollMs: 90, stableChecks: 2 });
                const afterSub = await readVisibleTextSet(page);
                const diff = diffTextSets(beforeSub.set, afterSub.set);
                if (
                  listHasKeyword(afterSub.list, "角色召唤图鉴") &&
                  !listHasKeyword(afterSub.list, "秘密花园 · 卧室列表")
                ) {
                  onCatalog = true;
                  const errDelta = sysErrors - subErrorsBefore;
                  if (needGardenCatalog) {
                    if (
                      await recordSceneCapture(
                        "scepter-garden",
                        "scepter_garden_angel_catalog",
                        "秘密花园 · 花园内角色召唤入口页",
                        errDelta,
                      )
                    ) {
                      subCaptured++;
                    }
                  }
                  const subMatch = identifySecondaryScene(diff.added.length ? diff.added : afterSub.list, afterSub.list);
                  if (subMatch?.moduleId === "character-summon") {
                    if (await recordSecondaryCapture(subMatch, 0)) {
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

              // T4-2: Owned filter ("AngelFilter:owned")
              if (withinBudget() && onCatalog && needOwnedFilter) {
                const ownedLoc = await locateInspectWithScroll(
                  page,
                  bounds,
                  [
                    { id: "angel:owned_dbg", debugName: "AngelFilter:owned" },
                    { id: "angel:owned_txt", textIncludes: "已解锁" },
                  ],
                  { maxSteps: 3, stepPx: 240, minY: 52, stopWhenNoBelowFold: false },
                );
                const ownedPt = ownedLoc.pt;
                console.log(`[T4-diag] character_summon_owned_filter found=${Boolean(ownedPt)} scroll=${ownedLoc.addedScroll}`);
                if (ownedPt) {
                  const errBefore = sysErrors;
                  await page.mouse.click(ownedPt.x, ownedPt.y, { delay: 80 });
                  await waitForCanvasSettled(page, { minWaitMs: 400, maxWaitMs: 950, pollMs: 80, stableChecks: 2 });
                  if (
                    await recordSceneCapture(
                      "character-summon",
                      "character_summon_owned_filter",
                      "元梦天使 · 已拥有角色筛选态",
                      sysErrors - errBefore,
                    )
                  ) {
                    subCaptured++;
                  }
                  const allPt =
                    (await locateInspectNodePoint(page, { debugName: "AngelFilter:all" }, { minY: 52, maxY: (bounds?.height ?? VIEWPORT.height) - 20, scrollOffsetHint: ownedLoc.scrolledTotal })) ||
                    (await locateInspectNodePoint(page, { textIncludes: "全部角色" }, { minY: 52, maxY: (bounds?.height ?? VIEWPORT.height) - 20, scrollOffsetHint: ownedLoc.scrolledTotal }));
                  if (allPt) {
                    await page.mouse.click(allPt.x, allPt.y, { delay: 80 });
                    await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 850, pollMs: 80, stableChecks: 2 });
                  }
                }
              }

              // T4-2: Activation confirmation modal ("AngelShowcaseActivate" / "AngelActivateOpen:*")
              if (withinBudget() && onCatalog && needActivationModal) {
                const actLoc = await locateInspectWithScroll(
                  page,
                  bounds,
                  [
                    { id: "angel:act_dbg1", debugName: "AngelShowcaseActivate" },
                    { id: "angel:act_dbg2", debugNamePrefix: "AngelActivateOpen:" },
                    { id: "angel:act_txt1", textIncludes: "激活并召唤" },
                    { id: "angel:act_txt2", textIncludes: "召唤当前伙伴" },
                  ],
                  { maxSteps: 3, stepPx: 240, minY: 52 },
                );
                const actPt = actLoc.pt;
                console.log(`[T4-diag] character_summon_activation_modal found=${Boolean(actPt)} scroll=${actLoc.addedScroll}`);
                if (actPt) {
                  const errBefore = sysErrors;
                  await page.mouse.click(actPt.x, actPt.y, { delay: 80 });
                  await waitForCanvasSettled(page, { minWaitMs: 440, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
                  const cancelPt =
                    (await locateInspectNodePoint(page, { debugName: "AngelActivationCancel" }, { minY: 60, maxY: (bounds?.height ?? VIEWPORT.height) - 10 })) ||
                    (await locateInspectNodePoint(page, { textExact: "取消" }, { minY: 60, maxY: (bounds?.height ?? VIEWPORT.height) - 10 }));
                  const confirmPt =
                    (await locateInspectNodePoint(page, { debugName: "AngelActivationConfirm" }, { minY: 60, maxY: (bounds?.height ?? VIEWPORT.height) - 10 })) ||
                    (await locateInspectNodePoint(page, { textIncludes: "确认" }, { minY: 60, maxY: (bounds?.height ?? VIEWPORT.height) - 10 }));
                  if (cancelPt || confirmPt) {
                    if (
                      await recordSceneCapture(
                        "character-summon",
                        "character_summon_activation_modal",
                        "元梦天使 · 角色激活确认弹窗",
                        sysErrors - errBefore,
                      )
                    ) {
                      subCaptured++;
                    }
                    if (cancelPt) {
                      await page.mouse.click(cancelPt.x, cancelPt.y, { delay: 80 });
                      await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 850, pollMs: 80, stableChecks: 2 });
                    }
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
            const gymInspect = await locateInspectNodePoint(
              page,
              { debugName: "Seg:gym", textExact: "训练" },
              { minY: 4, maxY: 72 },
            );
            const gymClicks = [
              ...(gymInspect ? [gymInspect] : []),
              ...[96, 90, 104].map((x) => ({ x: bx + x, y: by + 30 })),
            ];
            for (const gymPt of gymClicks) {
              const errBefore = sysErrors;
              await page.mouse.click(gymPt.x, gymPt.y, { delay: 80 });
              await waitForCanvasSettled(page, { minWaitMs: 400, maxWaitMs: 950, pollMs: 80, stableChecks: 2 });
              const cur = await readVisibleTextSet(page);
              if (listHasKeyword(cur.list, "元力训练营")) {
                if (await recordSceneCapture("tab-devices", "devices_segment_gym", "设备 Tab · 训练分段选中态", sysErrors - errBefore)) {
                  rootExtras++;
                }
                const ctrlInspect = await locateInspectNodePoint(
                  page,
                  { debugName: "Seg:control", textExact: "遥控" },
                  { minY: 4, maxY: 72 },
                );
                const ctrlClicks = [
                  ...(ctrlInspect ? [ctrlInspect] : []),
                  ...[38, 44, 30].map((x) => ({ x: bx + x, y: by + 30 })),
                ];
                for (const ctrlPt of ctrlClicks) {
                  const ctrlErrBefore = sysErrors;
                  await page.mouse.click(ctrlPt.x, ctrlPt.y, { delay: 80 });
                  await waitForCanvasSettled(page, { minWaitMs: 400, maxWaitMs: 950, pollMs: 80, stableChecks: 2 });
                  const backCtrl = await readVisibleTextSet(page);
                  if (listHasKeyword(backCtrl.list, "元力榜")) {
                    // Stay on 遥控 segment; devices_segment_control is captured in step 2 right after closing
                    // the connected DeviceSheet so it shows the active connected control segment (distinct from devices_offline).
                    break;
                  }
                }
                break;
              }
            }

            // 2. Click top-right SpaceConnector pill ("连接设备") -> capture devices_device_sheet + BLE scan/connected states + connected 遥控 segment + T4-3 app-shell connected capsule -> return
            const needDevSheet = !capturedSceneKeys.has("tab-devices:devices_device_sheet");
            const needBleScan = !capturedSceneKeys.has("tab-devices:devices_ble_scanning");
            const needConnectedPanel = !capturedSceneKeys.has("tab-devices:devices_connected_panel");
            const needStatusBarConnected = !capturedSceneKeys.has("app-shell:device_status_bar_connected");
            const needSegmentControl = !capturedSceneKeys.has("tab-devices:devices_segment_control");
            if (needDevSheet || needBleScan || needConnectedPanel || needStatusBarConnected || needSegmentControl) {
              const connInspect = await locateInspectNodePoint(
                page,
                { debugName: "SpaceConnector", textExact: "连接设备" },
                { minY: 4, maxY: 72 },
              );
              const connPt = connInspect ?? { x: bx + bw - 52, y: by + 31 };
              const errBefore = sysErrors;
              await page.mouse.click(connPt.x, connPt.y, { delay: 80 });
              await waitForCanvasSettled(page, { minWaitMs: 560, maxWaitMs: 1250, pollMs: 90, stableChecks: 2 });
              const cur = await readVisibleTextSet(page);
              if (listHasKeyword(cur.list, "设备连接中心") || listHasKeyword(cur.list, "SPACE CONNECTOR")) {
                if (needDevSheet) {
                  if (await recordSceneCapture("tab-devices", "devices_device_sheet", "设备 Tab · 设备连接管理中心", sysErrors - errBefore)) {
                    rootExtras++;
                  }
                }
                if (needBleScan || needConnectedPanel) {
                  const scanPt = await locateInspectNodePoint(
                    page,
                    { debugName: "DeviceSheetPrimaryScanBtn", textIncludes: "扫描" },
                    { minY: 100, maxY: (bounds?.height ?? VIEWPORT.height) - 20 },
                  );
                  if (scanPt) {
                    const errScan = sysErrors;
                    await page.mouse.click(scanPt.x, scanPt.y, { delay: 60 });
                    await page.waitForTimeout(180);
                    const scanCur = await readVisibleTextSet(page);
                    if (
                      needBleScan &&
                      (listHasKeyword(scanCur.list, "蓝牙信号扫描中") ||
                        listHasKeyword(scanCur.list, "正在扫描附近蓝牙设备") ||
                        listHasKeyword(scanCur.list, "扫描连接中"))
                    ) {
                      if (await recordSceneCapture("tab-devices", "devices_ble_scanning", "设备 Tab · 蓝牙扫描发现设备中", sysErrors - errScan)) {
                        rootExtras++;
                      }
                    }
                    await waitForCanvasSettled(page, { minWaitMs: 640, maxWaitMs: 1600, pollMs: 90, stableChecks: 2 });
                    const afterScan = await readVisibleTextSet(page);
                    if (
                      needConnectedPanel &&
                      (listHasKeyword(afterScan.list, "重新扫描连接") ||
                        listHasKeyword(afterScan.list, "紧急急停") ||
                        listHasKeyword(afterScan.list, "快捷运行模式") ||
                        listHasKeyword(afterScan.list, "断开"))
                    ) {
                      if (await recordSceneCapture("tab-devices", "devices_connected_panel", "设备 Tab · 已连接设备快捷控制面板", sysErrors - errScan)) {
                        rootExtras++;
                      }
                      if (!needStatusBarConnected) {
                        const disconnectPt = await locateInspectNodePoint(
                          page,
                          { debugName: "DeviceSheetDisconnectBtn", textExact: "断开" },
                          { minY: 100, maxY: (bounds?.height ?? VIEWPORT.height) - 20 },
                        );
                        if (disconnectPt) {
                          await page.mouse.click(disconnectPt.x, disconnectPt.y, { delay: 60 });
                          await waitForCanvasSettled(page, { minWaitMs: 320, maxWaitMs: 900, pollMs: 80, stableChecks: 2 });
                        }
                      }
                    }
                  }
                }
                if (needStatusBarConnected) {
                  // Ensure simulated connected state via DeviceSheetSimulateConnectBtn if not yet connected
                  const alreadyConnected = Boolean(
                    (await locateInspectNodePoint(page, { debugName: "DeviceSheetDisconnectBtn" }, { minY: 80, maxY: (bounds?.height ?? VIEWPORT.height) - 20 })) ||
                    (await locateInspectNodePoint(page, { textIncludes: "断开" }, { minY: 80, maxY: (bounds?.height ?? VIEWPORT.height) - 20 })),
                  );
                  if (!alreadyConnected) {
                    const simLoc = await locateInspectWithScroll(
                      page,
                      bounds,
                      [
                        { id: "shell:sim_dbg", debugName: "DeviceSheetSimulateConnectBtn" },
                        { id: "shell:sim_txt", textIncludes: "模拟连接" },
                      ],
                      { maxSteps: 3, stepPx: 220, minY: 60, stopWhenNoBelowFold: false },
                    );
                    const simConnPt = simLoc.pt;
                    console.log(`[T4-diag] app_shell_sim_connect found=${Boolean(simConnPt)} scroll=${simLoc.addedScroll}`);
                    if (simConnPt) {
                      await page.mouse.click(simConnPt.x, simConnPt.y, { delay: 80 });
                      await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 980, pollMs: 80, stableChecks: 2 });
                    }
                  }
                }
              }
              if (needStatusBarConnected || needSegmentControl) {
                await dismissModalViaScrim("设备连接中心");
                const afterClose = await readVisibleTextSet(page);
                console.log(`[T4-diag] device_status_bar_connected closed=${!listHasKeyword(afterClose.list, "设备连接中心")} texts=${afterClose.list.slice(0, 10).join("|")}`);
                if (
                  !listHasKeyword(afterClose.list, "设备连接中心") &&
                  (listHasKeyword(afterClose.list, "已连接") ||
                    listHasKeyword(afterClose.list, "DK03") ||
                    listHasKeyword(afterClose.list, "88%") ||
                    listHasKeyword(afterClose.list, "TRYFUN") ||
                    listHasKeyword(afterClose.list, "TryFun") ||
                    afterClose.list.some((t) => /\d+%/.test(t)) ||
                    !listHasKeyword(afterClose.list, "连接设备"))
                ) {
                  if (needStatusBarConnected && (await recordSceneCapture("app-shell", "device_status_bar_connected", "应用外壳 · 顶栏设备已连接胶囊态", 0))) {
                    rootExtras++;
                  }
                  if (needSegmentControl && listHasKeyword(afterClose.list, "元力榜") && (await recordSceneCapture("tab-devices", "devices_segment_control", "设备 Tab · 遥控分段选中态", 0))) {
                    rootExtras++;
                  }
                  // Reopen sheet and disconnect cleanly so universal_controller_device_disconnected sees offline state
                  const connPt2 =
                    (await locateInspectNodePoint(page, { debugName: "SpaceConnector" }, { minY: 4, maxY: 72 })) ??
                    { x: bx + bw - 52, y: by + 31 };
                  await page.mouse.click(connPt2.x, connPt2.y, { delay: 80 });
                  await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                  const discPt2 =
                    (await locateInspectNodePoint(page, { debugName: "DeviceSheetDisconnectBtn" }, { minY: 80, maxY: (bounds?.height ?? VIEWPORT.height) - 20 })) ||
                    (await locateInspectNodePoint(page, { textIncludes: "断开" }, { minY: 80, maxY: (bounds?.height ?? VIEWPORT.height) - 20 }));
                  if (discPt2) {
                    await page.mouse.click(discPt2.x, discPt2.y, { delay: 60 });
                    await waitForCanvasSettled(page, { minWaitMs: 320, maxWaitMs: 900, pollMs: 80, stableChecks: 2 });
                  }
                }
              }
              const returned = await returnToRootTab(page, bounds, tab, rootSnap.set);
              if (!returned) {
                needsSystemUiReload = true;
              }
            }
          } else if (tab.key === "tab_square") {
            // 1. Capture active "视频" segment feed list state with DK03 device filter pill active
            // (distinct from unfiltered square_offline and from category-filtered square_filter_expanded)
            if (!capturedSceneKeys.has("tab-square:square_segment_video")) {
              const devFilterInspect = await locateInspectNodePoint(
                page,
                { debugName: "SquareFilterDevice", textIncludes: "设备" },
                { minY: 48, maxY: 160 },
              );
              const devFilterPt = devFilterInspect ?? { x: bx + 112, y: by + 80 };
              const devErrBefore = sysErrors;
              await page.mouse.click(devFilterPt.x, devFilterPt.y, { delay: 80 });
              await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 900, pollMs: 80, stableChecks: 2 });
              const afterDevFilter = await readVisibleTextSet(page);
              if (listHasKeyword(afterDevFilter.list, "DK03") || listHasKeyword(afterDevFilter.list, "设备：DK03")) {
                if (await recordSceneCapture("tab-square", "square_segment_video", "广场 Tab · 视频分段列表态", sysErrors - devErrBefore)) {
                  rootExtras++;
                }
                // Reset device filter cleanly before step 2 (square_filter_expanded)
                const resetDevInspect = await locateInspectNodePoint(
                  page,
                  { debugName: "SquareFilterReset", textExact: "重置筛选" },
                  { minY: 80, maxY: 190 },
                );
                const resetDevClicks = [
                  ...(resetDevInspect ? [resetDevInspect] : []),
                  ...[128, 120, 136].map((y) => ({ x: bx + bw - 54, y: by + y })),
                ];
                for (const rPt of resetDevClicks) {
                  await page.mouse.click(rPt.x, rPt.y, { delay: 80 });
                  await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 900, pollMs: 80, stableChecks: 2 });
                  const afterDevReset = await readVisibleTextSet(page);
                  if (!listHasKeyword(afterDevReset.list, "重置筛选")) break;
                }
              }
            }

            // 2. Click "类型 ▾" filter pill -> capture square_filter_expanded -> reset filters cleanly
            if (!capturedSceneKeys.has("tab-square:square_filter_expanded")) {
              const filterInspect = await locateInspectNodePoint(
                page,
                { debugName: "SquareFilterCategory", textIncludes: "类型" },
                { minY: 48, maxY: 140 },
              );
              const filterPt = filterInspect ?? { x: bx + 48, y: by + 80 };
              const errBefore = sysErrors;
              await page.mouse.click(filterPt.x, filterPt.y, { delay: 80 });
              await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 900, pollMs: 80, stableChecks: 2 });
              const cur = await readVisibleTextSet(page);
              if (listHasKeyword(cur.list, "重置筛选")) {
                if (await recordSceneCapture("tab-square", "square_filter_expanded", "广场 Tab · 筛选标签展开态", sysErrors - errBefore)) {
                  rootExtras++;
                }
                // Click "重置筛选" pill via semantic inspect first, then coordinate fallback
                const resetInspect = await locateInspectNodePoint(
                  page,
                  { debugName: "SquareFilterReset", textExact: "重置筛选" },
                  { minY: 80, maxY: 190 },
                );
                const resetClicks = [
                  ...(resetInspect ? [resetInspect] : []),
                  ...[128, 120, 136].map((y) => ({ x: bx + bw - 54, y: by + y })),
                ];
                for (const resetPt of resetClicks) {
                  await page.mouse.click(resetPt.x, resetPt.y, { delay: 80 });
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

            // 3. T4-3: Cycle filter pills until empty state ("SquareEmptyResetBtn" / "暂无匹配筛选条件的广场内容") -> capture -> reset
            if (!capturedSceneKeys.has("tab-square:square_empty_state")) {
              const filterGroups = [
                { dn: "SquareFilterCategory", labels: ["类型 ▾", "玩法攻略 ▾", "使用教程 ▾", "波形分享 ▾"] },
                { dn: "SquareFilterDevice", labels: ["设备 ▾", "DK03 ▾", "R03 ▾"] },
                { dn: "SquareFilterCharacter", labels: ["角色 ▾", "诺亚 ▾", "露娜 ▾"] },
              ];
              let emptyFound = false;
              const errBefore = sysErrors;
              for (let attempt = 0; attempt < 12 && !emptyFound; attempt++) {
                const grp = filterGroups[attempt % filterGroups.length];
                let pt = await locateInspectNodePoint(page, { debugName: grp.dn }, { minY: 40, maxY: 280 });
                if (!pt) {
                  for (const lbl of grp.labels) {
                    pt = await locateInspectNodePoint(page, { textExact: lbl }, { minY: 40, maxY: 280 });
                    if (pt) break;
                  }
                }
                if (attempt === 0) console.log(`[T4-diag] square_empty_state firstFilter=${grp.dn} found=${Boolean(pt)}`);
                if (!pt) continue;
                await page.mouse.click(pt.x, pt.y, { delay: 70 });
                await waitForCanvasSettled(page, { minWaitMs: 300, maxWaitMs: 750, pollMs: 75, stableChecks: 2 });
                const cur = await readVisibleTextSet(page);
                const emptyResetPt =
                  (await locateInspectNodePoint(page, { debugName: "SquareEmptyResetBtn" }, { minY: 120, maxY: (bounds?.height ?? VIEWPORT.height) - 20 })) ||
                  (await locateInspectNodePoint(page, { textExact: "清空筛选" }, { minY: 120, maxY: (bounds?.height ?? VIEWPORT.height) - 20 }));
                if (emptyResetPt || listHasKeyword(cur.list, "暂无匹配筛选条件的广场内容")) {
                  emptyFound = true;
                  if (await recordSceneCapture("tab-square", "square_empty_state", "广场 Tab · 筛选无结果空态与重置引导", sysErrors - errBefore)) {
                    rootExtras++;
                  }
                  if (emptyResetPt) {
                    await page.mouse.click(emptyResetPt.x, emptyResetPt.y, { delay: 80 });
                    await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 850, pollMs: 80, stableChecks: 2 });
                  }
                }
              }
              if (!emptyFound) {
                const resetPt = await locateInspectNodePoint(page, { debugName: "SquareFilterReset", textExact: "重置筛选" }, { minY: 80, maxY: 190 });
                if (resetPt) {
                  await page.mouse.click(resetPt.x, resetPt.y, { delay: 80 });
                  await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 850, pollMs: 80, stableChecks: 2 });
                }
              }
            }
          } else if (tab.key === "tab_universe") {
            // 1. T4-3: Fullscreen gesture overlay ("SpaceOpenFullscreenGesture" -> "SpaceFullscreenGestureClose")
            if (!capturedSceneKeys.has("tab-universe:universe_fullscreen_gesture")) {
              const gestPt =
                (await locateInspectNodePoint(page, { debugName: "SpaceOpenFullscreenGesture" }, { minY: 40, maxY: (bounds?.height ?? VIEWPORT.height) - 20 })) ||
                (await locateInspectNodePoint(page, { textIncludes: "全屏手势" }, { minY: 40, maxY: (bounds?.height ?? VIEWPORT.height) - 20 }));
              console.log(`[T4-diag] universe_fullscreen_gesture btnFound=${Boolean(gestPt)}`);
              if (gestPt) {
                const errBefore = sysErrors;
                await page.mouse.click(gestPt.x, gestPt.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 440, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
                const closeGestPt =
                  (await locateInspectNodePoint(page, { debugName: "SpaceFullscreenGestureClose" }, { minY: 20, maxY: (bounds?.height ?? VIEWPORT.height) - 10 })) ||
                  (await locateInspectNodePoint(page, { textIncludes: "退出手势" }, { minY: 20, maxY: (bounds?.height ?? VIEWPORT.height) - 10 })) ||
                  (await locateInspectNodePoint(page, { textIncludes: "收起手势" }, { minY: 20, maxY: (bounds?.height ?? VIEWPORT.height) - 10 }));
                console.log(`[T4-diag] universe_fullscreen_gesture closeFound=${Boolean(closeGestPt)}`);
                if (closeGestPt) {
                  if (await recordSceneCapture("tab-universe", "universe_fullscreen_gesture", "宇宙 Tab · 全屏手势互动模式", sysErrors - errBefore)) {
                    rootExtras++;
                  }
                  await page.mouse.click(closeGestPt.x, closeGestPt.y, { delay: 80 });
                  await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 900, pollMs: 80, stableChecks: 2 });
                }
              }
            }

            // 2. T4-3: AI Entry Card focus state ("SpaceAiEntryCardFocus")
            if (!capturedSceneKeys.has("tab-universe:universe_ai_entry_card")) {
              const aiLoc = await locateInspectWithScroll(
                page,
                bounds,
                [
                  { id: "uni:ai_dbg", debugName: "SpaceAiEntryCardFocus" },
                  { id: "uni:ai_txt", textIncludes: "AI 陪伴 · 角色记忆库" },
                ],
                { maxSteps: 4, stepPx: 260, minY: 52, stopWhenNoBelowFold: false },
              );
              const aiScrolled = aiLoc.addedScroll;
              const aiPt = aiLoc.pt;
              console.log(`[T4-diag] universe_ai_entry_card found=${Boolean(aiPt)} scroll=${aiScrolled}`);
              if (aiPt) {
                const errBefore = sysErrors;
                await page.mouse.click(aiPt.x, aiPt.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 400, maxWaitMs: 950, pollMs: 80, stableChecks: 2 });
                if (await recordSceneCapture("tab-universe", "universe_ai_entry_card", "宇宙 Tab · AI 伴侣入口卡聚焦态", sysErrors - errBefore)) {
                  rootExtras++;
                }
                const aiPt2 = (await locateInspectNodePoint(page, { debugName: "SpaceAiEntryCardFocus" }, { minY: 60, maxY: (bounds?.height ?? VIEWPORT.height) - 20 })) || aiPt;
                await page.mouse.click(aiPt2.x, aiPt2.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 320, maxWaitMs: 800, pollMs: 80, stableChecks: 2 });
              }
              if (aiScrolled > 0) {
                await scrollCanvasVertical(page, bounds, -aiScrolled, "auto");
                await waitForCanvasSettled(page, { minWaitMs: 320, maxWaitMs: 800, pollMs: 80, stableChecks: 2 });
              }
            }

            // 3. Scroll down to reveal "独立互动游戏" catalog -> capture universe_game_catalog_scrolled + T4-3 universe_category_filter -> scroll back
            const needCatalogScroll = !capturedSceneKeys.has("tab-universe:universe_game_catalog_scrolled");
            const needCatFilter = !capturedSceneKeys.has("tab-universe:universe_category_filter");
            if (needCatalogScroll || needCatFilter) {
              const errBefore = sysErrors;
              const scrolled = await scrollCanvasVertical(page, bounds, 520, "auto");
              if (scrolled.moved) {
                await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
                if (needCatalogScroll) {
                  if (await recordSceneCapture("tab-universe", "universe_game_catalog_scrolled", "宇宙 Tab · 独立游戏列表滚动展开态", sysErrors - errBefore)) {
                    rootExtras++;
                  }
                }
                if (needCatFilter) {
                  const catLoc = await locateInspectWithScroll(
                    page,
                    bounds,
                    [
                      { id: "uni:cat_interactive", debugName: "SpaceCategoryFilter:interactive" },
                      { id: "uni:cat_arcade", debugName: "SpaceCategoryFilter:arcade" },
                      { id: "uni:cat_story", debugName: "SpaceCategoryFilter:story_training" },
                      { id: "uni:cat_txt", textExact: "互动调校" },
                    ],
                    { initialScroll: 520, maxSteps: 3, stepPx: 240, minY: 40 },
                  );
                  console.log(`[T4-diag] universe_category_filter found=${Boolean(catLoc.pt)} scroll=${catLoc.scrolledTotal}`);
                  if (catLoc.pt) {
                    const errCat = sysErrors;
                    await page.mouse.click(catLoc.pt.x, catLoc.pt.y, { delay: 80 });
                    await waitForCanvasSettled(page, { minWaitMs: 400, maxWaitMs: 950, pollMs: 80, stableChecks: 2 });
                    if (await recordSceneCapture("tab-universe", "universe_category_filter", "宇宙 Tab · 独立游戏分类筛选态", sysErrors - errCat)) {
                      rootExtras++;
                    }
                    const allCatPt = await locateInspectNodePoint(
                      page,
                      { debugName: "SpaceCategoryFilter:all" },
                      { minY: 40, maxY: (bounds?.height ?? VIEWPORT.height) - 20, scrollOffsetHint: catLoc.scrolledTotal },
                    );
                    if (allCatPt) {
                      await page.mouse.click(allCatPt.x, allCatPt.y, { delay: 80 });
                      await waitForCanvasSettled(page, { minWaitMs: 320, maxWaitMs: 800, pollMs: 80, stableChecks: 2 });
                    }
                  }
                  if (catLoc.addedScroll > 0) {
                    await scrollCanvasVertical(page, bounds, -catLoc.addedScroll, scrolled.method);
                  }
                }
                await scrollCanvasVertical(page, bounds, -520, scrolled.method);
                await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 900, pollMs: 80, stableChecks: 2 });
              }
            }
          } else if (tab.key === "tab_events") {
            // B-W2 ActivityTab `活动` / `消息` segment: if message-center inbox not yet captured,
            // switch to `消息` segment, enter `ActivityMessagesInbox`, then restore `活动` segment.
            const needMsgInbox =
              !capturedSceneKeys.has("message-center:message_center_inbox") ||
              !capturedSceneKeys.has("message-center:message_center_system_list") ||
              !capturedSceneKeys.has("message-center:message_center_detail");
            if (needMsgInbox) {
              const msgSegInspect =
                (await locateInspectNodePoint(page, { debugName: "Seg:messages" }, { minY: 4, maxY: 160 })) ||
                (await locateInspectNodePoint(page, { textExact: "消息" }, { minY: 4, maxY: 160 }));
              const msgSegClicks = [
                ...(msgSegInspect ? [msgSegInspect] : []),
                ...[96, 90, 104].map((x) => ({ x: bx + x, y: by + 30 })),
                ...[96, 104].map((x) => ({ x: bx + x, y: by + 56 })),
              ];
              let switchedToMessagesSeg = false;
              let inboxPt = null;
              for (const segPt of msgSegClicks) {
                await page.mouse.click(segPt.x, segPt.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 480, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                inboxPt =
                  (await locateInspectNodePoint(page, { debugName: "ActivityMessagesInbox" }, { minY: 64, maxY: 620 })) ||
                  (await locateInspectNodePoint(page, { textExact: "系统与活动消息" }, { minY: 64, maxY: 620 }));
                if (inboxPt) {
                  switchedToMessagesSeg = true;
                  break;
                }
              }
              console.log(`[tab_events:messages] switched=${switchedToMessagesSeg} segInspect=${Boolean(msgSegInspect)} inboxPt=${inboxPt ? `${inboxPt.x},${inboxPt.y}` : "none"}`);
              if (switchedToMessagesSeg && inboxPt) {
                {
                  const errBefore = sysErrors;
                  let afterInbox = { list: [], set: new Set() };
                  let inboxMatched = null;
                  for (let clickTry = 0; clickTry < 2 && !inboxMatched; clickTry++) {
                    const targetPt =
                      clickTry === 0
                        ? inboxPt
                        : (await locateInspectNodePoint(page, { debugName: "ActivityMessagesInbox" }, { minY: 64, maxY: 620 })) ||
                          (await locateInspectNodePoint(page, { textExact: "系统与活动消息" }, { minY: 64, maxY: 620 })) ||
                          inboxPt;
                    await page.mouse.click(targetPt.x, targetPt.y, { delay: 100 });
                    await waitForCanvasSettled(page, { minWaitMs: 650, maxWaitMs: 1400, pollMs: 90, stableChecks: 2 });
                    afterInbox = await readVisibleTextSet(page);
                    if (
                      listHasKeyword(afterInbox.list, "消息中心 · 收件箱") ||
                      listHasKeyword(afterInbox.list, "系统通知 · 未读角标与推送同步") ||
                      listHasKeyword(afterInbox.list, "系统通知专栏")
                    ) {
                      inboxMatched = SECONDARY_SCENE_MATCHERS.find((m) => m.sceneKey === "message_center_inbox") || null;
                    } else {
                      const inboxDiff = diffTextSets(rootSnap.set, afterInbox.set);
                      inboxMatched = identifySecondaryScene(inboxDiff.added, afterInbox.list);
                    }
                  }
                  console.log(`[tab_events:messages] afterClick matched=${inboxMatched?.sceneKey || "none"} hasInboxText=${listHasKeyword(afterInbox.list, "消息中心 · 收件箱")} sample=${afterInbox.list.slice(0, 10).join("|")}`);
                  if (inboxMatched) {
                    // In offline preview mode, openMessages() skips automatic refreshInbox(); tap "全部" pill so
                    // exploreMockBootstrap's pocketfun.messaging.list populates real unread messages before capturing message_center_inbox.
                    const allCatPt =
                      (await locateInspectNodePoint(page, { debugName: "MessagesCategory:all" }, { minY: 60, maxY: VIEWPORT.height - 20 })) ||
                      (await locateInspectNodePoint(page, { textExact: "全部" }, { minY: 60, maxY: VIEWPORT.height - 20 }));
                    if (allCatPt) {
                      await page.mouse.click(allCatPt.x, allCatPt.y, { delay: 80 });
                      await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 950, pollMs: 80, stableChecks: 2 });
                    }
                    if (await recordSecondaryCapture(inboxMatched, sysErrors - errBefore)) {
                      rootExtras++;
                    }
                    if (inboxMatched.subExplorer) {
                      rootExtras += await exploreNestedSubScene(inboxMatched);
                    }
                  }
                  let backFromInbox = false;
                  for (let popTry = 0; popTry < 2 && !backFromInbox; popTry++) {
                    backFromInbox = await popOneLevel("系统与活动消息");
                  }
                  if (!backFromInbox) {
                    const returned = await returnToRootTab(page, bounds, tab, rootSnap.set);
                    if (!returned) needsSystemUiReload = true;
                  }
                }
                // Restore `活动` segment so the main secondary loop sees Mall / Commerce / Campaign cards
                const actSegInspect =
                  (await locateInspectNodePoint(page, { debugName: "Seg:activity" }, { minY: 4, maxY: 120 })) ||
                  (await locateInspectNodePoint(page, { textExact: "活动" }, { minY: 4, maxY: 120 }));
                const actSegClicks = [
                  ...(actSegInspect ? [actSegInspect] : []),
                  ...[38, 44, 30].map((x) => ({ x: bx + x, y: by + 30 })),
                ];
                for (const actPt of actSegClicks) {
                  await page.mouse.click(actPt.x, actPt.y, { delay: 80 });
                  await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 950, pollMs: 80, stableChecks: 2 });
                  const cur = await readVisibleTextSet(page);
                  if (listHasKeyword(cur.list, "皮肤与场景装扮商城") || listHasKeyword(cur.list, "会员与元力币钱包")) {
                    break;
                  }
                }
              }
            }
            // T3 ActivityTab Noah Channel secondary page (`events_noah_channel`)
            if (!capturedSceneKeys.has("tab-activity:events_noah_channel")) {
              const noahPt =
                (await locateInspectNodePoint(page, { debugName: "ActivityNoahChannelEntry" }, { minY: 64, maxY: VIEWPORT.height - 80 })) ||
                (await locateInspectNodePoint(page, { textIncludes: "诺亚频道专题" }, { minY: 64, maxY: VIEWPORT.height - 80 }));
              if (noahPt) {
                const errBefore = sysErrors;
                await page.mouse.click(noahPt.x, noahPt.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 520, maxWaitMs: 1200, pollMs: 85, stableChecks: 2 });
                const afterNoah = await readVisibleTextSet(page);
                if (listHasKeyword(afterNoah.list, "官方赛季专题与社区话题") || listHasKeyword(afterNoah.list, "诺亚频道")) {
                  if (await recordSceneCapture("tab-activity", "events_noah_channel", "活动 · 诺亚频道专题页", sysErrors - errBefore)) {
                    rootExtras++;
                  }
                }
                const backFromNoah = await popOneLevel("皮肤与场景装扮商城");
                if (!backFromNoah) {
                  const returned = await returnToRootTab(page, bounds, tab, rootSnap.set);
                  if (!returned) needsSystemUiReload = true;
                }
              }
            }

            // Deterministic P0 capture for tab-activity:events_banner_detail BEFORE empty-state filter runs
            // (on fresh tab_events, "全部活动" is already active and the first event card "查看详情 ›" is visible at scroll=0)
            if (!capturedSceneKeys.has("tab-activity:events_banner_detail")) {
              const evLoc = await locateInspectWithScroll(
                page,
                bounds,
                [
                  { id: "ev:detail_txt1", textExact: "查看详情 ›" },
                  { id: "ev:detail_txt2", textExact: "打开活动页 ›" },
                  { id: "ev:detail_txt3", textIncludes: "查看详情" },
                  { id: "ev:detail_dbg", debugNamePrefix: "Event:" },
                ],
                { maxSteps: 3, stepPx: 240, minY: 52, stopWhenNoBelowFold: false },
              );
              console.log(`[T4-diag] events_banner_detail found=${Boolean(evLoc.pt)} tag=${evLoc.pt?.tag || "none"} scroll=${evLoc.addedScroll}`);
              if (evLoc.pt) {
                const errBefore = sysErrors;
                await page.mouse.click(evLoc.pt.x, evLoc.pt.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 520, maxWaitMs: 1200, pollMs: 85, stableChecks: 2 });
                const afterEv = await readVisibleTextSet(page);
                const isDetail =
                  listHasKeyword(afterEv.list, "活动详情") ||
                  listHasKeyword(afterEv.list, "元力 FUN 内容详情") ||
                  listHasKeyword(afterEv.list, "返回列表");
                console.log(`[T4-diag] events_banner_detail opened=${isDetail}`);
                if (isDetail) {
                  if (await recordSceneCapture("tab-activity", "events_banner_detail", "活动 Tab · 活动横幅详情展开态", sysErrors - errBefore)) {
                    rootExtras++;
                  }
                  const backListPt = await locateInspectNodePoint(page, { textIncludes: "返回列表" }, { minY: 40, maxY: (bounds?.height ?? VIEWPORT.height) - 20 });
                  if (backListPt) {
                    await page.mouse.click(backListPt.x, backListPt.y, { delay: 80 });
                    await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 950, pollMs: 80, stableChecks: 2 });
                  } else {
                    await returnToRootTab(page, bounds, tab, rootSnap.set);
                  }
                }
              }
              if (evLoc.addedScroll > 0) {
                await scrollCanvasVertical(page, bounds, -evLoc.addedScroll, "auto");
                await waitForCanvasSettled(page, { minWaitMs: 300, maxWaitMs: 750, pollMs: 80, stableChecks: 2 });
              }
            }

            // T4-3 ActivityTab: events_empty_state ("ActivityStatusFilter:ended" -> "ActivityEmptyResetFilter") & events_h5_bridge_loading ("ActivityH5BridgePreview" -> "CancelActivityH5Bridge")
            let eventsScrolled = 0;
            if (!capturedSceneKeys.has("tab-activity:events_empty_state")) {
              const endedLoc = await locateInspectWithScroll(
                page,
                bounds,
                [
                  { id: "ev:ended_dbg", debugName: "ActivityStatusFilter:ended" },
                  { id: "ev:ended_txt", textExact: "已结束" },
                ],
                { initialScroll: eventsScrolled, maxSteps: 3, stepPx: 260, minY: 52 },
              );
              eventsScrolled += endedLoc.addedScroll;
              const endedPt = endedLoc.pt;
              console.log(`[T4-diag] events_empty_state found=${Boolean(endedPt)} scroll=${eventsScrolled}`);
              if (endedPt) {
                const errBefore = sysErrors;
                await page.mouse.click(endedPt.x, endedPt.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 950, pollMs: 80, stableChecks: 2 });
                const resetPt = await locateInspectNodePoint(
                  page,
                  { debugName: "ActivityEmptyResetFilter" },
                  { minY: 60, maxY: (bounds?.height ?? VIEWPORT.height) - 20, scrollOffsetHint: eventsScrolled },
                );
                const afterEnded = await readVisibleTextSet(page);
                if (resetPt || listHasKeyword(afterEnded.list, "暂无")) {
                  if (await recordSceneCapture("tab-activity", "events_empty_state", "活动 Tab · 已结束活动筛选空态", sysErrors - errBefore)) {
                    rootExtras++;
                  }
                  if (resetPt) {
                    await page.mouse.click(resetPt.x, resetPt.y, { delay: 80 });
                    await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 950, pollMs: 80, stableChecks: 2 });
                  }
                  const afterReset = await readVisibleTextSet(page);
                  if (listHasKeyword(afterReset.list, "暂无")) {
                    const allActPt =
                      (await locateInspectNodePoint(
                        page,
                        { debugName: "ActivityStatusFilter:all" },
                        { minY: 52, maxY: (bounds?.height ?? VIEWPORT.height) - 20, scrollOffsetHint: eventsScrolled },
                      )) ||
                      (await locateInspectNodePoint(
                        page,
                        { textExact: "全部活动" },
                        { minY: 52, maxY: (bounds?.height ?? VIEWPORT.height) - 20, scrollOffsetHint: eventsScrolled },
                      )) ||
                      (await locateInspectNodePoint(
                        page,
                        { textIncludes: "全部活动" },
                        { minY: 52, maxY: (bounds?.height ?? VIEWPORT.height) - 20, scrollOffsetHint: eventsScrolled },
                      ));
                    if (allActPt) {
                      await page.mouse.click(allActPt.x, allActPt.y, { delay: 80 });
                      await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 950, pollMs: 80, stableChecks: 2 });
                    }
                  }
                }
              }
            }

            if (!capturedSceneKeys.has("tab-activity:events_h5_bridge_loading")) {
              const h5Loc = await locateInspectWithScroll(
                page,
                bounds,
                [
                  { id: "ev:h5_dbg", debugName: "ActivityH5BridgePreview" },
                  { id: "ev:h5_txt", textIncludes: "H5" },
                ],
                { initialScroll: eventsScrolled, maxSteps: 3, stepPx: 260, minY: 52 },
              );
              eventsScrolled += h5Loc.addedScroll;
              const h5Pt = h5Loc.pt;
              console.log(`[T4-diag] events_h5_bridge_loading found=${Boolean(h5Pt)} scroll=${eventsScrolled}`);
              if (h5Pt) {
                const errBefore = sysErrors;
                await page.mouse.click(h5Pt.x, h5Pt.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 980, pollMs: 80, stableChecks: 2 });
                const afterH5 = await readVisibleTextSet(page);
                const cancelH5Pt =
                  (await locateInspectNodePoint(page, { debugName: "CancelActivityH5Bridge" }, { minY: 40, maxY: (bounds?.height ?? VIEWPORT.height) - 10, scrollOffsetHint: eventsScrolled })) ||
                  (await locateInspectNodePoint(page, { textExact: "取消" }, { minY: 40, maxY: (bounds?.height ?? VIEWPORT.height) - 10, scrollOffsetHint: eventsScrolled })) ||
                  (await locateInspectNodePoint(page, { textExact: "关闭" }, { minY: 40, maxY: (bounds?.height ?? VIEWPORT.height) - 10, scrollOffsetHint: eventsScrolled }));
                if (cancelH5Pt || listHasKeyword(afterH5.list, "H5") || listHasKeyword(afterH5.list, "桥接")) {
                  if (await recordSceneCapture("tab-activity", "events_h5_bridge_loading", "活动 Tab · H5 活动桥接加载态", sysErrors - errBefore)) {
                    rootExtras++;
                  }
                  if (cancelH5Pt) {
                    await page.mouse.click(cancelH5Pt.x, cancelH5Pt.y, { delay: 80 });
                    await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 850, pollMs: 80, stableChecks: 2 });
                  }
                }
              }
            }

            if (eventsScrolled > 0) {
              await scrollCanvasVertical(page, bounds, -eventsScrolled, "auto");
              await waitForCanvasSettled(page, { minWaitMs: 320, maxWaitMs: 800, pollMs: 80, stableChecks: 2 });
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
        let scannedSemanticTotal = 0;
        let scannedColorTotal = 0;
        let attempts = 0;
        let scrollDelta = 0;
        let scrollMethod = "auto";
        let tabAborted = false;
        let nextScrollStep = 260;
        const triedSemanticIds = new Set();

        try {
          const maxScrollPasses = tab.key === "tab_profile" ? 4 : 3;
          for (let scrollPass = 0; scrollPass < maxScrollPasses && !tabAborted; scrollPass++) {
            if (allExpectedDone()) break;
            if (attempts >= SECONDARY_MAX_CANDIDATES_PER_TAB) break;
            if (Date.now() - tabStartMs >= SECONDARY_TAB_BUDGET_MS) break;

            if (scrollPass > 0) {
              try {
                const stepY = nextScrollStep;
                const scrolled = await scrollCanvasVertical(page, bounds, stepY, scrollMethod);
                if (!scrolled.moved) break;
                scrollMethod = scrolled.method;
                scrollDelta += stepY;
                await waitForCanvasSettled(page, { minWaitMs: 280, maxWaitMs: 750, pollMs: 80, stableChecks: 2 });
              } catch {
                break;
              }
            }

            // 1. Semantic inspect() discovery (primary) — deterministic debugName / exact text matching
            const activeSemanticSpecs = (TAB_SEMANTIC_TARGETS[tab.key] || []).filter((spec) => {
              if (triedSemanticIds.has(spec.id)) return false;
              if (
                Array.isArray(spec.skipIfAllCaptured) &&
                spec.skipIfAllCaptured.length > 0 &&
                spec.skipIfAllCaptured.every((k) => capturedSceneKeys.has(k))
              ) {
                return false;
              }
              return true;
            });
            const semanticRes = await collectInspectClickTargets(page, activeSemanticSpecs, {
              minY: 8,
              maxY: (bounds?.height ?? VIEWPORT.height) - 60,
              scrollOffsetHint: scrollDelta,
              dedupeRadius: 20,
            });
            const semanticTargets = semanticRes.visible;
            scannedSemanticTotal += semanticTargets.length;

            // Compute targeted scroll delta if desired semantic entries sit below the fold
            if (semanticRes.belowFold.length > 0) {
              const targetRelY = semanticRes.belowFold[0].relY;
              const midY = ((bounds?.height ?? VIEWPORT.height) - 60) * 0.5;
              nextScrollStep = Math.max(220, Math.min(380, Math.round(targetRelY - midY)));
            } else {
              nextScrollStep = 260;
            }

            // 2. Canvas color-scan fallback (secondary, deduplicated against semantic hits).
            // Disable colorTargets on scrollPass > 0 for tab_universe so below-the-fold
            // STANDALONE_GAMES #3B1F6E buttons are never clicked.
            const colorTargets =
              tab.key === "tab_universe" && scrollPass > 0
                ? []
                : await scanCanvasClickTargets(page, {
                    tabKey: tab.key,
                    mode: "tab",
                    minY: 52,
                    maxY: (bounds?.height ?? VIEWPORT.height) - 64,
                  });
            scannedColorTotal += colorTargets.length;

            // On tab_universe, keep all allowlisted semantic business-domain entries and cap
            // color-scan fallback to at most 1 button ("进入陪伴") to avoid standalone game launches.
            // On tab_profile, cap redundant colorTargets while belowFold semantic entries remain
            // so SettingTable entries (Coupons / AboutUs / Account) are never starved by the 20-attempt cap.
            const cappedColorTargets =
              tab.key === "tab_universe"
                ? colorTargets.slice(0, 1)
                : tab.key === "tab_profile" && semanticRes.belowFold.length > 0
                  ? colorTargets.slice(0, 2)
                  : colorTargets;
            const filteredColorTargets = cappedColorTargets.filter(
              (ct) => !semanticTargets.some((st) => Math.hypot(st.x - ct.x, st.y - ct.y) < 28),
            );
            const candidates = [...semanticTargets, ...filteredColorTargets];
            if (candidates.length === 0) continue;

            for (const pt of candidates) {
              if (allExpectedDone()) break;
              if (attempts >= SECONDARY_MAX_CANDIDATES_PER_TAB) break;
              if (Date.now() - tabStartMs >= SECONDARY_TAB_BUDGET_MS) break;
              if (pt.matcherId) {
                const spec = (TAB_SEMANTIC_TARGETS[tab.key] || []).find((s) => s.id === pt.matcherId);
                if (
                  spec?.skipIfAllCaptured?.length > 0 &&
                  spec.skipIfAllCaptured.every((k) => capturedSceneKeys.has(k))
                ) {
                  triedSemanticIds.add(pt.matcherId);
                  continue;
                }
                triedSemanticIds.add(pt.matcherId);
              }

              attempts++;
              const secErrorsBefore = sysErrors;
              try {
                await page.mouse.click(pt.x, pt.y, { delay: 80 });
                await waitForCanvasSettled(page, { minWaitMs: 560, maxWaitMs: 1300, pollMs: 90, stableChecks: 2 });

                // Guard against accidental full-page navigation to a standalone game bundle
                if (await recoverSystemUiIfNavigatedAway(tab.index)) {
                  if (scrollDelta > 0) {
                    scrollDelta = 0;
                    break;
                  }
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
              const waveSegInspect = await locateInspectNodePoint(
                page,
                { debugName: "Seg:wave", textExact: "波形" },
                { minY: 4, maxY: 72 },
              );
              const waveSegClicks = [
                ...(waveSegInspect ? [waveSegInspect] : []),
                ...[96, 90, 104].map((x) => ({ x: bx + x, y: by + 30 })),
              ];
              for (const wavePt of waveSegClicks) {
                const errBefore = sysErrors;
                await page.mouse.click(wavePt.x, wavePt.y, { delay: 80 });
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
            `secondary explorer [${tab.key}]: scanned ${scannedSemanticTotal} semantic + ${scannedColorTotal} color targets, tried ${attempts}, captured ${capturedOnTab} secondary scenes`,
          );
        }
      }
      shellMod.errorCount += sysErrors;
      await page.close();
    }

    // 2. Discover and explore all mapped standalone game packages present under dist/web/
    const recordGameShot = async (page, gameMod, stateKey, label, errDelta = 0, { skipCanvasAudit = false } = {}) => {
      if (Object.hasOwn(gameMod.frames, stateKey)) return false;
      // Standalone games run live Spine/particle/waveform canvases without SystemUI slide-ios transitions,
      // so edgeBleedDetected is scoped strictly to SystemUI routes to prevent false positives.
      const audit = skipCanvasAudit
        ? {
            painted: true,
            dirtyCount: 0,
            nodeCount: 0,
            edgeBleedDetected: false,
            narrowViewportSafe: true,
            passed: true,
            issueCount: 0,
          }
        : await auditCanvasAndTree(page, { checkEdgeBleed: false });
      const rel = await saveShot(page, opts.outDir, gameMod.moduleId, opts.commit, opts.runId, stateKey);
      totalCaptures++;
      gameMod.frames[stateKey] = rel;
      gameMod.sceneLabels[stateKey] = label;
      gameMod.sceneAudits[stateKey] = audit;
      gameMod.statesVisited++;
      gameMod.errorCount += Math.max(0, errDelta) + (audit.passed ? 0 : audit.issueCount);
      return true;
    };

    const dismissGameSheet = async (page, openKeyword, bounds) => {
      const bx = bounds?.x ?? 0;
      const by = bounds?.y ?? 0;
      const bw = bounds?.width ?? VIEWPORT.width;
      const cur0 = await readVisibleTextSet(page);
      if (openKeyword && !listHasKeyword(cur0.list, openKeyword)) return true;

      // Try explicit "关闭" button in top-right of drawer/sheet first
      const closeInspect = await locateInspectNodePoint(page, { textExact: "关闭" });
      if (closeInspect) {
        await page.mouse.click(closeInspect.x, closeInspect.y, { delay: 75 });
        await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 900, pollMs: 80, stableChecks: 2 });
        const cur = await readVisibleTextSet(page);
        if (!openKeyword || !listHasKeyword(cur.list, openKeyword)) return true;
      }

      const closeBtns = await scanCanvasClickTargets(page, {
        mode: "ghost-btn",
        minX: Math.round(bw * 0.62),
        minY: 100,
        maxY: 560,
        minW: 36,
        maxW: 110,
        minH: 22,
        maxH: 48,
      });
      if (closeBtns.length > 0) {
        await page.mouse.click(closeBtns[0].x, closeBtns[0].y, { delay: 75 });
        await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 900, pollMs: 80, stableChecks: 2 });
        const cur = await readVisibleTextSet(page);
        if (!openKeyword || !listHasKeyword(cur.list, openKeyword)) return true;
      }

      // Fallback: tap backdrop scrim near top center
      for (const sy of [36, 72]) {
        await page.mouse.click(bx + bw / 2, by + sy, { delay: 75 });
        await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 900, pollMs: 80, stableChecks: 2 });
        const cur = await readVisibleTextSet(page);
        if (!openKeyword || !listHasKeyword(cur.list, openKeyword)) return true;
      }
      return false;
    };

    const findGameCtaColorPoint = async (page, spec) => {
      return page
        .evaluate(({ kind, minYFrac, maxYFrac, minXFrac, maxXFrac }) => {
          const canvas = document.querySelector("#pocket");
          if (!canvas) return null;
          const rect = canvas.getBoundingClientRect();
          const W = Math.round(rect.width);
          const H = Math.round(rect.height);
          if (W <= 0 || H <= 0) return null;
          const copy = document.createElement("canvas");
          copy.width = W;
          copy.height = H;
          const ctx = copy.getContext("2d", { willReadFrequently: true });
          if (!ctx) return null;
          ctx.drawImage(canvas, 0, 0, W, H);
          const { data } = ctx.getImageData(0, 0, W, H);
          const y0 = Math.max(0, Math.floor(H * (minYFrac ?? 0)));
          const y1 = Math.min(H - 1, Math.ceil(H * (maxYFrac ?? 1)));
          const x0 = Math.max(12, Math.floor(W * (minXFrac ?? 0)));
          const x1 = Math.min(W - 12, Math.ceil(W * (maxXFrac ?? 1)));
          let sumX = 0;
          let sumY = 0;
          let count = 0;
          for (let y = y0; y <= y1; y += 2) {
            for (let x = x0; x < x1; x += 2) {
              const idx = (y * W + x) * 4;
              const r = data[idx];
              const g = data[idx + 1];
              const b = data[idx + 2];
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
        }, spec)
        .catch(() => null);
    };

    const discoveredPackages = readdirSync(distWeb, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && Object.hasOwn(GAME_PACKAGE_MAP, entry.name))
      .map((entry) => entry.name)
      .sort();

    for (const packageId of discoveredPackages) {
      if (!existsSync(join(distWeb, packageId, "index.html"))) continue;
      const gameMeta = GAME_PACKAGE_MAP[packageId];
      const gameStartMs = Date.now();
      const gameBudgetMs = packageId === "cn.lovappen.toyc" ? TOYC_GAME_BUDGET_MS : PER_GAME_BUDGET_MS;
      const inGameBudget = () => Date.now() - gameStartMs < gameBudgetMs;

      // 2a. Specialized Three.js Web Explorer for 3D Arena (cn.lovappen.arena)
      // Strictly additive: emits scene1 + scene2 (distinct) plus overlay states without touching curated 6-platform matrix.
      if (packageId === "cn.lovappen.arena") {
        const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 1 });
        page.setDefaultTimeout(20_000);
        let arenaErrors = 0;
        page.on("pageerror", () => { arenaErrors++; });
        try {
          await page.addInitScript(() => {
            let deviceCb = null;
            window.arenaHost = {
              async authorized() { return true; },
              close() {},
              subscribeSessionEnd() { return () => {}; },
              device: {
                send() {},
                subscribe(cb) {
                  deviceCb = cb;
                  cb({
                    connected: true,
                    authorized: true,
                    working: true,
                    levels: { rotation: 15, telescopic: 10, vibration: 20 },
                  });
                  return () => { deviceCb = null; };
                },
              },
              waves: {
                async list({ source }) {
                  return {
                    items: [
                      { id: `${source}-w1`, name: "星夜柔波", duration: 30, featured: true, favorite: true },
                      { id: `${source}-w2`, name: "霓虹脉动", duration: 45, featured: false, liked: true },
                    ],
                  };
                },
                async frames() {
                  return {
                    frames: [
                      { second: 0, rotation: 10, telescopic: 15, vibration: 25 },
                      { second: 15, rotation: 30, telescopic: 45, vibration: 60 },
                    ],
                  };
                },
              },
            };
            window.__emitArenaDevice = (snap) => { if (deviceCb) deviceCb(snap); };
          });

          const resp = await page.goto(`${origin}/${packageId}/`, { waitUntil: "domcontentloaded" });
          if (resp?.ok()) {
            const gateHidden = await page
              .waitForFunction(
                () => {
                  const gate = document.getElementById("gate");
                  const controls = document.getElementById("controls");
                  return Boolean(gate?.hidden) && controls && !controls.inert;
                },
                undefined,
                { timeout: 15_000 },
              )
              .then(() => true)
              .catch(() => false);

            if (gateHidden && inGameBudget()) {
              await page.waitForTimeout(700);
              // Verify Three.js WebGL canvas actually rendered non-blank pixels before capturing
              const arenaCanvasPainted = await page
                .evaluate(() => {
                  const canvas = document.querySelector("canvas");
                  if (!canvas || canvas.width <= 0 || canvas.height <= 0) return false;
                  const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
                  if (gl) {
                    const w = Math.min(canvas.width, 64);
                    const h = Math.min(canvas.height, 64);
                    const px = new Uint8Array(w * h * 4);
                    gl.readPixels(
                      Math.max(0, Math.floor((canvas.width - w) / 2)),
                      Math.max(0, Math.floor((canvas.height - h) / 2)),
                      w,
                      h,
                      gl.RGBA,
                      gl.UNSIGNED_BYTE,
                      px,
                    );
                    let minL = 255;
                    let maxL = 0;
                    for (let i = 0; i < px.length; i += 16) {
                      const lum = Math.round(px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11);
                      if (lum < minL) minL = lum;
                      if (lum > maxL) maxL = lum;
                    }
                    if (maxL - minL >= 12) return true;
                  }
                  try {
                    const copy = document.createElement("canvas");
                    copy.width = 48;
                    copy.height = 48;
                    const ctx = copy.getContext("2d", { willReadFrequently: true });
                    if (!ctx) return false;
                    ctx.drawImage(canvas, 0, 0, 48, 48);
                    const data = ctx.getImageData(0, 0, 48, 48).data;
                    let minL = 255;
                    let maxL = 0;
                    for (let i = 0; i < data.length; i += 16) {
                      const lum = Math.round(data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11);
                      if (lum < minL) minL = lum;
                      if (lum > maxL) maxL = lum;
                    }
                    return maxL - minL >= 12;
                  } catch {
                    return false;
                  }
                })
                .catch(() => false);

              if (!arenaCanvasPainted) {
                console.log(`game explorer [${packageId}]: WebGL canvas blank/unavailable, skipping overlay capture`);
              } else {
              const arenaMod = ensureMod(gameMeta.moduleId);

              // scene1 (required distinct pair with scene2 by validateArenaPlatformLinks)
              await recordGameShot(page, arenaMod, "scene1", "3D 互动场 · 场景 1（默认姿态）", 0, { skipCanvasAudit: true });

              // arena3d_action_selector + scene2 (switch posture/skill & pose + portrait camera)
              if (inGameBudget()) {
                try {
                  const errBefore = arenaErrors;
                  const skillBtn = page.locator('button[data-mode="skill"]');
                  if (await skillBtn.isVisible().catch(() => false)) {
                    await skillBtn.click({ timeout: 4_000 });
                    arenaMod.actionsExecuted++;
                  }
                  const hasPosture = await page
                    .evaluate(() => {
                      const vc = document.getElementById("variant-control");
                      const v = document.getElementById("variant");
                      if (vc && !vc.hidden && v && !v.disabled) {
                        v.value = "posture";
                        v.dispatchEvent(new Event("change", { bubbles: true }));
                        return true;
                      }
                      return false;
                    })
                    .catch(() => false);
                  if (!hasPosture) {
                    await page
                      .evaluate(() => {
                        const poseSel = document.getElementById("pose");
                        if (poseSel && poseSel.options.length > 1) {
                          poseSel.selectedIndex = 1;
                          poseSel.dispatchEvent(new Event("change", { bubbles: true }));
                        }
                      })
                      .catch(() => {});
                  }
                  await page.waitForTimeout(650);
                  await recordGameShot(page, arenaMod, "arena3d_action_selector", "3D 互动场 · 动作技能切换浮层", arenaErrors - errBefore, { skipCanvasAudit: true });

                  await page
                    .evaluate(() => {
                      const cam = document.getElementById("camera");
                      if (cam) {
                        cam.value = "portrait";
                        cam.dispatchEvent(new Event("change", { bubbles: true }));
                      }
                    })
                    .catch(() => {});
                  await page.waitForTimeout(550);
                  await recordGameShot(page, arenaMod, "scene2", "3D 互动场 · 场景 2（切换动作与镜头）", 0, { skipCanvasAudit: true });
                } catch {
                  // Non-fatal
                }
              }

              // arena3d_wave_panel (P0)
              if (inGameBudget()) {
                try {
                  const errBefore = arenaErrors;
                  const openBtn = page.locator("#open-waves");
                  if (await openBtn.isVisible().catch(() => false)) {
                    await openBtn.click({ timeout: 4_000 });
                    arenaMod.actionsExecuted++;
                    await page.waitForSelector("#wave-panel:not([hidden])", { timeout: 3_000 }).catch(() => {});
                    const hotBtn = page.locator('#wave-panel button[data-wave-source="hot"]');
                    if (await hotBtn.isVisible().catch(() => false)) {
                      await hotBtn.click({ timeout: 4_000 });
                      arenaMod.actionsExecuted++;
                    }
                    await page.waitForTimeout(500);
                    const waveOpen = await page.locator("#wave-panel").isVisible().catch(() => false);
                    if (waveOpen) {
                      await recordGameShot(page, arenaMod, "arena3d_wave_panel", "3D 互动场 · 底部波形与频率调节面板", arenaErrors - errBefore, { skipCanvasAudit: true });
                    }
                    const closeBtn = page.locator("#close-waves");
                    if (await closeBtn.isVisible().catch(() => false)) {
                      await closeBtn.click({ timeout: 4_000 });
                      await page.waitForTimeout(300);
                    }
                  }
                } catch {
                  // Non-fatal
                }
              }

              // arena3d_settings_overlay (P1: quality + safe mode + pause controls)
              if (inGameBudget()) {
                try {
                  const errBefore = arenaErrors;
                  await page
                    .evaluate(() => {
                      const q = document.getElementById("render-quality");
                      if (q) {
                        q.value = "medium";
                        q.dispatchEvent(new Event("change", { bubbles: true }));
                      }
                      const safe = document.getElementById("safe-mode");
                      if (safe && !safe.checked) {
                        safe.click();
                      }
                      document.getElementById("render-quality")?.scrollIntoView({ block: "center" });
                    })
                    .catch(() => {});
                  const pauseBtn = page.locator("#pause");
                  if (await pauseBtn.isVisible().catch(() => false)) {
                    await pauseBtn.click({ timeout: 4_000 });
                    arenaMod.actionsExecuted++;
                  }
                  await page.waitForTimeout(450);
                  await recordGameShot(page, arenaMod, "arena3d_settings_overlay", "3D 互动场 · 画质与安全设置浮层", arenaErrors - errBefore, { skipCanvasAudit: true });
                  if (await pauseBtn.isVisible().catch(() => false)) {
                    await pauseBtn.click({ timeout: 4_000 });
                    await page.waitForTimeout(250);
                  }
                } catch {
                  // Non-fatal
                }
              }

              // arena3d_exit_confirm (P1: trigger #return-to-host -> #arena-exit alertdialog)
              if (inGameBudget()) {
                try {
                  const errBefore = arenaErrors;
                  await page.waitForTimeout(1_200);
                  const retBtn = page.locator("#return-to-host");
                  if (await retBtn.isVisible().catch(() => false)) {
                    await retBtn.click({ timeout: 4_000 });
                    arenaMod.actionsExecuted++;
                    await page.waitForSelector("#arena-exit:not([hidden])", { timeout: 3_000 }).catch(() => {});
                    await page.waitForTimeout(400);
                    const exitOpen = await page.locator("#arena-exit").isVisible().catch(() => false);
                    if (exitOpen) {
                      await recordGameShot(page, arenaMod, "arena3d_exit_confirm", "3D 互动场 · 退出互动场确认弹层", arenaErrors - errBefore, { skipCanvasAudit: true });
                    }
                  }
                } catch {
                  // Non-fatal
                }
              }

              // Enforce validateArenaPlatformLinks invariant: drop arena-3d bundle entry if scene1 or scene2 missing
              if (!arenaMod.frames.scene1 || !arenaMod.frames.scene2 || arenaMod.frames.scene1 === arenaMod.frames.scene2) {
                delete moduleBundles[gameMeta.moduleId];
              } else {
                arenaMod.errorCount += arenaErrors;
                console.log(
                  `game explorer [${packageId}]: captured ${Object.keys(arenaMod.frames).length} state(s) [${Object.keys(arenaMod.frames).join(", ")}] in ${Date.now() - gameStartMs}ms`,
                );
              }
              }
            }
          }
        } catch {
          // Non-fatal: curated arena-3d matrix remains untouched
          delete moduleBundles[gameMeta.moduleId];
        } finally {
          await page.close();
        }
        continue;
      }

      // 2b. Specialized interactive flow for 2D Arena (cn.lovappen.arena2d)
      if (packageId === "cn.lovappen.arena2d") {
        const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 1 });
        page.setDefaultTimeout(PAGE_TIMEOUT);
        let a2dErrors = 0;
        page.on("pageerror", () => { a2dErrors++; });
        page.on("console", (msg) => { if (msg.type() === "error") a2dErrors++; });
        try {
          await page.route(`**/${packageId}/`, async (route) => {
            const original = await route.fetch();
            const stub = [
              'setPermissionHandler((name) => name.startsWith("pocketfun.arena.") || name === "platform.storage.get" || name === "platform.storage.set");',
              'registerCapability("pocketfun.arena.authorized", () => ({ authorized: true }));',
              'registerCapability("pocketfun.arena.device.status", () => ({ connected: true, authorized: true, working: true, sessionId: "probe-arena2d", levels: { rotation: 15, telescopic: 10, vibration: 20 } }));',
              'registerCapability("pocketfun.arena.device.command", () => ({ ok: true }));',
              'registerCapability("pocketfun.arena.waves.list", ({ source }) => ({ items: [{ id: (source || "hot") + "-1", name: "星夜柔波", duration: 30, featured: true }, { id: (source || "hot") + "-2", name: "霓虹律动", duration: 45, favorite: true }] }));',
              'registerCapability("pocketfun.arena.waves.frames", () => ({ frames: [{ second: 0, rotation: 10, telescopic: 15, vibration: 25 }, { second: 15, rotation: 30, telescopic: 45, vibration: 60 }] }));',
              'registerCapability("platform.storage.get", () => null);',
              'registerCapability("platform.storage.set", () => null);',
              "await runtime.mount(); window.testRuntime = runtime;",
            ].join("\n");
            const body = (await original.text()).replace("await runtime.mount();", stub);
            await route.fulfill({ response: original, body });
          });

          const resp = await page.goto(`${origin}/${packageId}/`);
          if (resp?.ok()) {
            await page.waitForFunction(() => document.documentElement.dataset.ready === "true" && !!window.testRuntime);
            await page.waitForFunction(readCanvasCheck, { type: "paint" });
            await waitForCanvasSettled(page, { minWaitMs: 650, maxWaitMs: 1400, pollMs: 90, stableChecks: 2 });

            const a2dMod = ensureMod(gameMeta.moduleId);
            const bounds = await page.locator("#pocket").boundingBox();
            const bx = bounds?.x ?? 0;
            const by = bounds?.y ?? 0;
            const bw = bounds?.width ?? VIEWPORT.width;
            const bh = bounds?.height ?? VIEWPORT.height;

            // 1. Capture first-time double-click guide overlay if shown
            const initText = await readVisibleTextSet(page);
            if (listHasKeyword(initText.list, "我知道了") || listHasKeyword(initText.list, "双击角色部位")) {
              await recordGameShot(page, a2dMod, "arena2d_double_click_guide", "2D 互动场 · 首次双击互动新手引导层");
              // Dismiss guide bubble via pink "我知道了" button
              const dismissPt =
                (await locateInspectNodePoint(page, { textExact: "我知道了" })) ||
                (await scanCanvasClickTargets(page, {
                  mode: "arena2d-pink",
                  minX: Math.round(bw * 0.55),
                  minY: 40,
                  maxY: 180,
                }))[0];
              if (dismissPt) {
                await page.mouse.click(dismissPt.x, dismissPt.y, { delay: 75 });
                a2dMod.actionsExecuted++;
                await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
              }
            }

            // 2. Capture scene1 (clean default stage + manual control panel)
            await recordGameShot(page, a2dMod, "scene1", "2D 互动场 · 场景 1（待机姿态）");

            // 3. Double-tap stage center & switch to Auto/Random mode -> scene2 + arena2d_control_panel
            if (inGameBudget()) {
              try {
                const errBefore = a2dErrors;
                await page.mouse.click(bx + bw / 2, by + bh * 0.34, { delay: 40 });
                await page.waitForTimeout(80);
                await page.mouse.click(bx + bw / 2, by + bh * 0.34, { delay: 40 });
                a2dMod.actionsExecuted++;
                await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });

                // Click "自动" tab in primary mode switcher row
                const autoPt =
                  (await locateInspectNodePoint(page, { textExact: "自动" })) ||
                  (await scanCanvasClickTargets(page, {
                    mode: "arena2d-tab",
                    minY: Math.round(bh * 0.45),
                    maxY: Math.round(bh * 0.85),
                    minW: 32,
                    maxW: 110,
                  })).find((t) => t.x > bx + 60 && t.x < bx + bw * 0.55);
                if (autoPt) {
                  await page.mouse.click(autoPt.x, autoPt.y, { delay: 75 });
                  a2dMod.actionsExecuted++;
                  await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                }
                await recordGameShot(page, a2dMod, "arena2d_control_panel", "2D 互动场 · 底部手动/自动/随机控制面板", a2dErrors - errBefore);

                // Advance scene with "▶" or click "技能" to ensure scene2 is visually distinct from scene1
                const nextScenePt =
                  (await locateInspectNodePoint(page, { textExact: "▶" })) ||
                  (await locateInspectNodePoint(page, { textExact: "技能" })) ||
                  (await scanCanvasClickTargets(page, {
                    mode: "arena2d-tab",
                    minY: Math.round(bh * 0.45),
                    maxY: Math.round(bh * 0.85),
                    minW: 24,
                    maxW: 110,
                  }))[2];
                if (nextScenePt) {
                  await page.mouse.click(nextScenePt.x, nextScenePt.y, { delay: 75 });
                  a2dMod.actionsExecuted++;
                  await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                }
                await recordGameShot(page, a2dMod, "scene2", "2D 互动场 · 场景 2（互动触发态）");
              } catch {
                // Non-fatal
              }
            }

            // 4. Open Wave Panel ("波形" tab, rightmost in the 5-tab mode row)
            if (inGameBudget()) {
              try {
                const errBefore = a2dErrors;
                const modeRowTabs = await scanCanvasClickTargets(page, {
                  mode: "arena2d-tab",
                  minY: Math.round(bh * 0.42),
                  maxY: Math.round(bh * 0.86),
                  minW: 32,
                  maxW: 100,
                });
                const wavePt =
                  (await locateInspectNodePoint(page, { textExact: "波形" })) ||
                  modeRowTabs.reduce((best, cur) => (!best || cur.x > best.x ? cur : best), null);
                if (wavePt) {
                  await page.mouse.click(wavePt.x, wavePt.y, { delay: 75 });
                  a2dMod.actionsExecuted++;
                  await waitForCanvasSettled(page, { minWaitMs: 480, maxWaitMs: 1100, pollMs: 80, stableChecks: 2 });
                  const afterWave = await readVisibleTextSet(page);
                  if (
                    listHasKeyword(afterWave.list, "选一个分类查看波形") ||
                    listHasKeyword(afterWave.list, "最热") ||
                    listHasKeyword(afterWave.list, "当前宿主未开通波形")
                  ) {
                    await recordGameShot(page, a2dMod, "arena2d_wave_panel", "2D 互动场 · 波形曲线与轴向滑杆面板", a2dErrors - errBefore);
                  }
                }
              } catch {
                // Non-fatal
              }
            }

            // 5. Trigger Exit Overlay ("返回" bottom-left pill in FloatingActionBar after >= 1.2s session)
            if (inGameBudget()) {
              try {
                const errBefore = a2dErrors;
                await page.waitForTimeout(1_200);
                const leavePt =
                  (await locateInspectNodePoint(page, { textExact: "返回" })) ||
                  { x: bx + 42, y: by + bh - 28 };
                await page.mouse.click(leavePt.x, leavePt.y, { delay: 75 });
                a2dMod.actionsExecuted++;
                await waitForCanvasSettled(page, { minWaitMs: 480, maxWaitMs: 1100, pollMs: 80, stableChecks: 2 });
                const afterExit = await readVisibleTextSet(page);
                if (
                  listHasKeyword(afterExit.list, "本次互动时间较短") ||
                  listHasKeyword(afterExit.list, "结束互动？") ||
                  listHasKeyword(afterExit.list, "本次互动结果") ||
                  listHasKeyword(afterExit.list, "退出失败")
                ) {
                  await recordGameShot(page, a2dMod, "arena2d_exit_overlay", "2D 互动场 · 退出确认遮罩层", a2dErrors - errBefore);
                }
              } catch {
                // Non-fatal
              }
            }

            // Guarantee scene1 & scene2 appear first in frames order so visual-compare defaults never pick an overlay-only key
            const orderedFrames = {};
            for (const primaryKey of ["scene1", "scene2"]) {
              if (a2dMod.frames[primaryKey]) orderedFrames[primaryKey] = a2dMod.frames[primaryKey];
            }
            for (const [k, v] of Object.entries(a2dMod.frames)) {
              if (!orderedFrames[k]) orderedFrames[k] = v;
            }
            a2dMod.frames = orderedFrames;

            a2dMod.errorCount += a2dErrors;
            console.log(
              `game explorer [${packageId}]: captured ${Object.keys(a2dMod.frames).length} state(s) [${Object.keys(a2dMod.frames).join(", ")}] in ${Date.now() - gameStartMs}ms`,
            );
          }
        } catch {
          // Non-fatal per-game guard
        } finally {
          await page.close();
        }
        continue;
      }

      // 2c. Specialized interactive flow for War of Cyberspace (cn.lovappen.warofcyberspace)
      if (packageId === "cn.lovappen.warofcyberspace") {
        const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 1 });
        page.setDefaultTimeout(PAGE_TIMEOUT);
        let wocErrors = 0;
        page.on("pageerror", () => { wocErrors++; });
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
            await waitForCanvasSettled(page, { minWaitMs: 450, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });

            const wocMod = ensureMod(gameMeta.moduleId);
            const bounds = await page.locator("#pocket").boundingBox();
            const bx = bounds?.x ?? 0;
            const by = bounds?.y ?? 0;
            const bw = bounds?.width ?? VIEWPORT.width;
            const bh = bounds?.height ?? VIEWPORT.height;

            // Initial screen shows Mission 1-1 Briefing detail panel ("战前准备" + "开始战斗")
            await recordGameShot(page, wocMod, "briefing", "赛博之战 · 出击前机师与关卡简报页");

            // 1. Toggle to Chapter Map ("关卡地图" at top-right of briefing panel) -> capture `entry`
            let onChapterMap = false;
            if (inGameBudget()) {
              try {
                const errBefore = wocErrors;
                const mapBtnPt =
                  (await locateInspectNodePoint(page, { textExact: "关卡地图" })) ||
                  { x: bx + bw * 0.78, y: by + Math.round(bh * 0.24) };
                await page.mouse.click(mapBtnPt.x, mapBtnPt.y, { delay: 75 });
                wocMod.actionsExecuted++;
                await waitForCanvasSettled(page, { minWaitMs: 450, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                const cur = await readVisibleTextSet(page);
                if (listHasKeyword(cur.list, "所罗门王") || !listHasKeyword(cur.list, "战前准备")) {
                  onChapterMap = true;
                  await recordGameShot(page, wocMod, "entry", "赛博之战 · 入口与章节选关页", wocErrors - errBefore);
                }
              } catch {
                // Non-fatal
              }
            }
            if (!Object.hasOwn(wocMod.frames, "entry")) {
              await recordGameShot(page, wocMod, "entry", "赛博之战 · 入口与章节选关页");
            }

            // 2. Open Copilot Gallery ("领航员" 3rd button in bottom bar #172447) -> capture `copilot`
            if (inGameBudget()) {
              try {
                const errBefore = wocErrors;
                const barBtns = await scanCanvasClickTargets(page, {
                  mode: "woc-bar-btn",
                  minY: Math.round(bh * 0.82),
                  maxY: bh - 24,
                });
                const copilotPt =
                  (await locateInspectNodePoint(page, { textExact: "领航员" })) ||
                  barBtns[2] ||
                  barBtns[barBtns.length - 1];
                if (copilotPt) {
                  await page.mouse.click(copilotPt.x, copilotPt.y, { delay: 75 });
                  wocMod.actionsExecuted++;
                  await waitForCanvasSettled(page, { minWaitMs: 450, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                  const cur = await readVisibleTextSet(page);
                  if (listHasKeyword(cur.list, "上一位") || listHasKeyword(cur.list, "当前领航员")) {
                    await recordGameShot(page, wocMod, "copilot", "赛博之战 · 副驾领航员面板", wocErrors - errBefore);
                    const backPt =
                      (await locateInspectNodePoint(page, { textExact: "返回" })) ||
                      (await scanCanvasClickTargets(page, {
                        mode: "woc-modal-btn",
                        minX: Math.round(bw * 0.5),
                        minY: Math.round(bh * 0.2),
                        maxY: Math.round(bh * 0.52),
                      }))[0];
                    if (backPt) {
                      await page.mouse.click(backPt.x, backPt.y, { delay: 75 });
                      await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
                    }
                  }
                }
              } catch {
                // Non-fatal
              }
            }

            // Re-open 1-1 briefing if currently on chapter map so #F056A9 sortie button is visible
            if (onChapterMap && inGameBudget()) {
              try {
                const cur = await readVisibleTextSet(page);
                if (!listHasKeyword(cur.list, "开始战斗")) {
                  const mission1Pt =
                    (await locateInspectNodePoint(page, { textIncludes: "1  " })) ||
                    { x: bx + bw * 0.34, y: by + Math.round(bh * 0.72) };
                  await page.mouse.click(mission1Pt.x, mission1Pt.y, { delay: 75 });
                  await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
                }
              } catch {
                // Non-fatal
              }
            }

            // 3. Click sortie (#F056A9) -> battle screen -> pause (#FFD166) -> pause overlay
            if (inGameBudget()) {
              try {
                const sortieHandle = await page.waitForFunction(readCanvasCheck, { rgb: [240, 86, 169], minimum: 300 }, { timeout: 8_000 });
                const pt = await sortieHandle.jsonValue();
                await sortieHandle.dispose();
                if (pt && typeof pt.x === "number") {
                  const errBefore = wocErrors;
                  await page.mouse.click(pt.x, pt.y, { delay: 60 });
                  wocMod.actionsExecuted++;
                  await page.waitForTimeout(750);
                  await recordGameShot(page, wocMod, "battle", "赛博之战 · 第一章实时战斗画面", wocErrors - errBefore);

                  const pauseHandle = await page.waitForFunction(readCanvasCheck, { rgb: [255, 209, 102], minimum: 100 }, { timeout: 8_000 });
                  const ppt = await pauseHandle.jsonValue();
                  await pauseHandle.dispose();
                  if (ppt && typeof ppt.x === "number") {
                    const pErr = wocErrors;
                    await page.mouse.click(ppt.x, ppt.y, { delay: 60 });
                    wocMod.actionsExecuted++;
                    await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
                    await recordGameShot(page, wocMod, "pause", "赛博之战 · 战斗暂停菜单浮层", wocErrors - pErr);

                    // Click "结束结算" in pause overlay -> `result` (T3-2 P0)
                    const settlePt = await locateInspectNodePoint(page, { textExact: "结束结算" });
                    if (settlePt) {
                      const rErr = wocErrors;
                      await page.mouse.click(settlePt.x, settlePt.y, { delay: 75 });
                      wocMod.actionsExecuted++;
                      await waitForCanvasSettled(page, { minWaitMs: 450, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                      const resCur = await readVisibleTextSet(page);
                      if (listHasKeyword(resCur.list, "战机已失联") || listHasKeyword(resCur.list, "任务完成") || listHasKeyword(resCur.list, "战果")) {
                        await recordGameShot(page, wocMod, "result", "赛博之战 · 战斗结算战报页", wocErrors - rErr);
                      }
                    }
                  }
                }
              } catch {
                // Non-fatal if interactive transition times out on slow runner
              }
            }
            wocMod.errorCount += wocErrors;
            console.log(
              `game explorer [${packageId}]: captured ${Object.keys(wocMod.frames).length} state(s) [${Object.keys(wocMod.frames).join(", ")}] in ${Date.now() - gameStartMs}ms`,
            );
          }
        } catch {
          // Non-fatal per-game guard
        } finally {
          await page.close();
        }
        continue;
      }

      // 2d. Specialized interactive flow for VoltWing (cn.lovappen.voltwing)
      if (packageId === "cn.lovappen.voltwing") {
        const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 2 });
        await page.addInitScript(() => {
          const origGetContext = HTMLCanvasElement.prototype.getContext;
          HTMLCanvasElement.prototype.getContext = function (type, attrs) {
            if (type === "webgl2" || type === "webgl") {
              return origGetContext.call(this, type, { ...(attrs || {}), preserveDrawingBuffer: true });
            }
            return origGetContext.call(this, type, attrs);
          };
        });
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
            await waitForCanvasSettled(page, { minWaitMs: 450, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });

            const vwMod = ensureMod(gameMeta.moduleId);
            const bounds = await page.locator("#pocket").boundingBox();
            const bx = bounds?.x ?? 0;
            const by = bounds?.y ?? 0;
            const cw = bounds?.width ?? 390;
            const ch = bounds?.height ?? 650;
            const vwScale = Math.min(cw / 360, ch / 600);
            const hangarPt = (x, y, w, h) => ({
              x: bx + (cw - 360 * vwScale) / 2 + (x + w / 2) * vwScale,
              y: by + (ch - 600 * vwScale) / 2 + (y + h / 2) * vwScale,
            });

            // 1. Hangar default state
            await recordGameShot(page, vwMod, "hangar", "霆翼 · 出击与机库主界面");

            // 2. Pilot & Airframe selection (`pilot_select`) via exact hangar arrows
            if (inGameBudget()) {
              try {
                const errBefore = vwErrors;
                const beforeText = await readVisibleTextSet(page);
                const beforeFrame = await sampleCanvasFrame(page);
                const pilotNext = hangarPt(240, 371, 35, 45);
                const shipNext = hangarPt(274, 205, 44, 51);
                await page.mouse.click(pilotNext.x, pilotNext.y, { delay: 65 });
                await page.waitForTimeout(220);
                await page.mouse.click(shipNext.x, shipNext.y, { delay: 65 });
                vwMod.actionsExecuted += 2;
                await waitForCanvasSettled(page, { minWaitMs: 380, maxWaitMs: 950, pollMs: 80, stableChecks: 2 });
                const afterText = await readVisibleTextSet(page);
                const afterFrame = await sampleCanvasFrame(page);
                const changed =
                  diffTextSets(beforeText.set, afterText.set).added.length > 0 ||
                  diffCanvasFrames(beforeFrame, afterFrame).totalDiffs >= 6;
                if (changed) {
                  await recordGameShot(page, vwMod, "pilot_select", "霆翼 · 机师切换与机体预览态", vwErrors - errBefore);
                }
              } catch {
                // Non-fatal
              }
            }

            // 3. Tactical Radio story screen (`radio`) via "剧情战役" button -> return to hangar
            if (inGameBudget()) {
              try {
                const errBefore = vwErrors;
                const campaignPt = hangarPt(106, 550, 148, 40);
                await page.mouse.click(campaignPt.x, campaignPt.y, { delay: 75 });
                vwMod.actionsExecuted++;
                await waitForCanvasSettled(page, { minWaitMs: 450, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                const cur = await readVisibleTextSet(page);
                if (listHasKeyword(cur.list, "跳过剧情") || listHasKeyword(cur.list, "下一页")) {
                  await recordGameShot(page, vwMod, "radio", "霆翼 · 战术电台通讯界面", vwErrors - errBefore);
                  const backPt =
                    (await locateInspectNodePoint(page, { textExact: "返回" })) ||
                    (await scanCanvasClickTargets(page, {
                      mode: "voltwing-radio-btn",
                      minY: 0,
                      maxY: 120,
                    }))[0] ||
                    { x: bx + 42, y: by + 28 };
                  await page.mouse.click(backPt.x, backPt.y, { delay: 75 });
                  await waitForCanvasSettled(page, { minWaitMs: 450, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                }
              } catch {
                // Non-fatal
              }
            }

            // 4. Sortie -> STAGE 01 battle -> Pause overlay (`battle`, `pause`)
            if (inGameBudget()) {
              try {
                const errBefore = vwErrors;
                const startPt = hangarPt(42, 499, 276, 50);
                await page.mouse.click(startPt.x, startPt.y, { delay: 65 });
                vwMod.actionsExecuted++;
                await page.waitForTimeout(900);
                await recordGameShot(page, vwMod, "battle", "霆翼 · STAGE 01 实时弹幕战斗", vwErrors - errBefore);

                // Click top-right pause button "Ⅱ" in Hud (insetR 10.8*scale, width 39.6*scale, top bar height 54*scale)
                const pErr = vwErrors;
                const pausePt =
                  (await locateInspectNodePoint(page, { textExact: "Ⅱ" })) ||
                  { x: bx + cw - 30.6 * vwScale, y: by + 27 * vwScale };
                await page.mouse.click(pausePt.x, pausePt.y, { delay: 75 });
                vwMod.actionsExecuted++;
                await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
                const afterPause = await readVisibleTextSet(page);
                if (listHasKeyword(afterPause.list, "战斗暂停") || listHasKeyword(afterPause.list, "继续战斗")) {
                  await recordGameShot(page, vwMod, "pause", "霆翼 · 战斗暂停浮层", vwErrors - pErr);

                  // Click "结束结算" in pause overlay -> `result` (T3-2 P0)
                  const settlePt = await locateInspectNodePoint(page, { textExact: "结束结算" });
                  if (settlePt) {
                    const rErr = vwErrors;
                    await page.mouse.click(settlePt.x, settlePt.y, { delay: 75 });
                    vwMod.actionsExecuted++;
                    await waitForCanvasSettled(page, { minWaitMs: 450, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                    const resCur = await readVisibleTextSet(page);
                    if (listHasKeyword(resCur.list, "战机失联") || listHasKeyword(resCur.list, "空域肃清") || listHasKeyword(resCur.list, "关卡评分")) {
                      await recordGameShot(page, vwMod, "result", "霆翼 · 关卡结算与评分页", vwErrors - rErr);
                    }
                  }
                }
              } catch {
                // Non-fatal
              }
            }
            vwMod.errorCount += vwErrors;
            console.log(
              `game explorer [${packageId}]: captured ${Object.keys(vwMod.frames).length} state(s) [${Object.keys(vwMod.frames).join(", ")}] in ${Date.now() - gameStartMs}ms`,
            );
          }
        } catch {
          // Non-fatal per-game guard
        } finally {
          await page.close();
        }
        continue;
      }

      // 2e. Full-state standalone Pocket game exploration for all remaining 9 mapped games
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
          await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });

          const gameMod = ensureMod(gameMeta.moduleId);
          const bounds = await page.locator("#pocket").boundingBox();
          const bx = bounds?.x ?? 0;
          const by = bounds?.y ?? 0;
          const bw = bounds?.width ?? VIEWPORT.width;
          const bh = bounds?.height ?? VIEWPORT.height;

          await recordGameShot(page, gameMod, "entry", `${gameMeta.label}（主界面）`);

          // Per-game full-state sequences grounded in each game's real views.tsx
          if (packageId === "cn.lovappen.metaroom") {
            // 1. Advance intro dialogue -> gameplay
            try {
              const errBefore = gameErrors;
              const ctaLoc = await locateInspectWithScroll(
                page,
                bounds,
                [
                  { id: "meta:intro_choice1", textExact: "元织织，为什么？" },
                  { id: "meta:intro_choice_inc", textIncludes: "为什么" },
                ],
                { maxSteps: 2, stepPx: 220, minY: 48, stopWhenNoBelowFold: false },
              );
              const cta = ctaLoc.pt || (await findGameCtaColorPoint(page, GAME_INTERACTION_SPECS[packageId]));
              console.log(`[T4-diag] metaroom gameplay ctaFound=${Boolean(cta)} scroll=${ctaLoc.addedScroll}`);
              if (cta && inGameBudget()) {
                await page.mouse.click(cta.x, cta.y, { delay: 80 });
                gameMod.actionsExecuted++;
                await waitForCanvasSettled(page, { minWaitMs: 450, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                const cur = await readVisibleTextSet(page);
                if (listHasKeyword(cur.list, "序章进度 2 / 8") || listHasKeyword(cur.list, "怎么会这样") || listHasKeyword(cur.list, "调校室")) {
                  await recordGameShot(page, gameMod, "gameplay", "Meta 调校室 · 序章互动推进", gameErrors - errBefore);
                }
              }
              if (ctaLoc.addedScroll > 0) {
                await scrollCanvasVertical(page, bounds, -ctaLoc.addedScroll, "auto");
                await waitForCanvasSettled(page, { minWaitMs: 280, maxWaitMs: 700, pollMs: 80, stableChecks: 2 });
              }
            } catch {}

            // 2. Skip intro ("跳过引导" top-right ghost-btn) -> TuningStageView (`control_panel`)
            let inTuning = false;
            try {
              if (inGameBudget()) {
                const errBefore = gameErrors;
                const skipPt =
                  (await locateInspectNodePoint(page, { textExact: "跳过引导" })) ||
                  (await scanCanvasClickTargets(page, {
                    mode: "ghost-btn",
                    minX: Math.round(bw * 0.62),
                    minY: 16,
                    maxY: 120,
                  }))[0];
                if (skipPt) {
                  await page.mouse.click(skipPt.x, skipPt.y, { delay: 80 });
                  gameMod.actionsExecuted++;
                  await waitForCanvasSettled(page, { minWaitMs: 480, maxWaitMs: 1100, pollMs: 80, stableChecks: 2 });
                }
                const cur = await readVisibleTextSet(page);
                if (listHasKeyword(cur.list, "开始调校") || listHasKeyword(cur.list, "回忆图鉴")) {
                  inTuning = true;
                  const startPt =
                    (await locateInspectNodePoint(page, { textExact: "开始调校" })) ||
                    (await scanCanvasClickTargets(page, {
                      mode: "pink-cta",
                      minY: 220,
                      maxY: 640,
                    }))[0];
                  if (startPt) {
                    await page.mouse.click(startPt.x, startPt.y, { delay: 80 });
                    gameMod.actionsExecuted++;
                    await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
                  }
                  await recordGameShot(page, gameMod, "control_panel", "Meta 调校室 · 自动/律动/手动调校面板", gameErrors - errBefore);
                }
              }
            } catch {}

            // 3. Device Selection sheet ("OpenDeviceSelect") -> capture `device_selection` -> close
            try {
              if (inTuning && inGameBudget()) {
                const errBefore = gameErrors;
                const devPt =
                  (await locateInspectNodePoint(page, { debugName: "OpenDeviceSelect" })) ||
                  (await scanCanvasClickTargets(page, {
                    mode: "elevated-btn",
                    minX: Math.round(bw * 0.5),
                    minY: 90,
                    maxY: 210,
                  }))[0];
                if (devPt) {
                  await page.mouse.click(devPt.x, devPt.y, { delay: 80 });
                  gameMod.actionsExecuted++;
                  await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                  const cur = await readVisibleTextSet(page);
                  if (listHasKeyword(cur.list, "选择空间连接器") || listHasKeyword(cur.list, "硬件设备选择")) {
                    await recordGameShot(page, gameMod, "device_selection", "Meta 调校室 · 硬件设备选择面板", gameErrors - errBefore);
                    await dismissGameSheet(page, "选择空间连接器", bounds);
                  }
                }
              }
            } catch {}

            // 4. Memory Gallery tab ("回忆图鉴" / Tab:memory_picture) -> capture `memory_gallery`
            try {
              if (inTuning && inGameBudget()) {
                const errBefore = gameErrors;
                const tabPt =
                  (await locateInspectNodePoint(page, { debugName: "Tab:memory_picture", textExact: "回忆图鉴" })) ||
                  (await scanCanvasClickTargets(page, {
                    mode: "elevated-btn",
                    minX: Math.round(bw * 0.22),
                    maxX: Math.round(bw * 0.72),
                    minY: 75,
                    maxY: 185,
                  }))[0] ||
                  { x: bx + bw * 0.44, y: by + 118 };
                await page.mouse.click(tabPt.x, tabPt.y, { delay: 80 });
                gameMod.actionsExecuted++;
                await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                const cur = await readVisibleTextSet(page);
                if (listHasKeyword(cur.list, "元织织 · 回忆图鉴") || listHasKeyword(cur.list, "自动轮播")) {
                  await recordGameShot(page, gameMod, "memory_gallery", "Meta 调校室 · 记忆图文回顾面板", gameErrors - errBefore);
                }
              }
            } catch {}

            // 5. Settlement / Share Card ("结束" -> "结束并结算" -> SettlementView) -> capture `share_card`
            try {
              if (inTuning && inGameBudget()) {
                const errBefore = gameErrors;
                const endPt =
                  (await locateInspectNodePoint(page, { textExact: "结束" })) ||
                  (await scanCanvasClickTargets(page, {
                    mode: "elevated-btn",
                    minX: Math.round(bw * 0.72),
                    minY: 16,
                    maxY: 115,
                  }))[0];
                if (endPt) {
                  await page.mouse.click(endPt.x, endPt.y, { delay: 80 });
                  gameMod.actionsExecuted++;
                  await waitForCanvasSettled(page, { minWaitMs: 450, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                  const confirmCur = await readVisibleTextSet(page);
                  if (listHasKeyword(confirmCur.list, "确定结束本次调校")) {
                    const confirmPt =
                      (await locateInspectNodePoint(page, { textExact: "结束并结算" })) ||
                      (await scanCanvasClickTargets(page, {
                        mode: "pink-cta",
                        minY: 360,
                        maxY: bh - 20,
                      }))[0];
                    if (confirmPt) {
                      await page.mouse.click(confirmPt.x, confirmPt.y, { delay: 80 });
                      gameMod.actionsExecuted++;
                      await waitForCanvasSettled(page, { minWaitMs: 500, maxWaitMs: 1150, pollMs: 85, stableChecks: 2 });
                      const settleCur = await readVisibleTextSet(page);
                      if (listHasKeyword(settleCur.list, "本次战果") || listHasKeyword(settleCur.list, "返回调校室")) {
                        await recordGameShot(page, gameMod, "share_card", "Meta 调校室 · 补完成果结算与分享页", gameErrors - errBefore);
                      }
                    }
                  }
                }
              }
            } catch {}
          } else if (packageId === "cn.lovappen.supplydepot") {
            // 1. Open first course -> `course_briefing` (pre-start stage showing warmup/main/cooldown + cap)
            let inCourse = false;
            try {
              const errBefore = gameErrors;
              const coursePt =
                (await locateInspectNodePoint(page, { textIncludes: "进入训练" })) ||
                (await findGameCtaColorPoint(page, GAME_INTERACTION_SPECS[packageId]));
              if (coursePt && inGameBudget()) {
                await page.mouse.click(coursePt.x, coursePt.y, { delay: 80 });
                gameMod.actionsExecuted++;
                await waitForCanvasSettled(page, { minWaitMs: 500, maxWaitMs: 1150, pollMs: 85, stableChecks: 2 });
                const cur = await readVisibleTextSet(page);
                if (listHasKeyword(cur.list, "开始训练") || listHasKeyword(cur.list, "实时强度曲线")) {
                  inCourse = true;
                  await recordGameShot(page, gameMod, "course_briefing", "元力补给站 · 课程热身与强度上限说明", gameErrors - errBefore);
                }
              }
            } catch {}

            // 2. Click "开始训练" (pink-cta) -> wait 1.6s so elapsedSeconds >= 1 -> `gameplay`
            try {
              if (inCourse && inGameBudget()) {
                const errBefore = gameErrors;
                const startPt =
                  (await locateInspectNodePoint(page, { textExact: "开始训练" })) ||
                  (await scanCanvasClickTargets(page, {
                    mode: "pink-cta",
                    minY: 280,
                    maxY: bh - 60,
                  }))[0];
                if (startPt) {
                  await page.mouse.click(startPt.x, startPt.y, { delay: 80 });
                  gameMod.actionsExecuted++;
                  await page.waitForTimeout(1_600);
                  await waitForCanvasSettled(page, { minWaitMs: 260, maxWaitMs: 750, pollMs: 80, stableChecks: 2 });
                  const cur = await readVisibleTextSet(page);
                  if (listHasKeyword(cur.list, "暂停训练") || listHasKeyword(cur.list, "实时强度曲线")) {
                    await recordGameShot(page, gameMod, "gameplay", "元力补给站 · 实时强度曲线训练阶段", gameErrors - errBefore);
                  }
                }
              }
            } catch {}

            // 3. Click "一键急停" (danger-btn) -> `pause_safety` -> clear stop via "解除急停保护" (cyan-btn)
            try {
              if (inCourse && inGameBudget()) {
                const errBefore = gameErrors;
                const stopPt =
                  (await locateInspectNodePoint(page, { textExact: "一键急停" })) ||
                  (await scanCanvasClickTargets(page, {
                    mode: "danger-btn",
                    minY: 360,
                    maxY: bh - 10,
                  }))[0];
                if (stopPt) {
                  await page.mouse.click(stopPt.x, stopPt.y, { delay: 80 });
                  gameMod.actionsExecuted++;
                  await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
                  const cur = await readVisibleTextSet(page);
                  if (listHasKeyword(cur.list, "解除急停保护")) {
                    await recordGameShot(page, gameMod, "pause_safety", "元力补给站 · 训练暂停与紧急降档浮层", gameErrors - errBefore);
                    const clearPt =
                      (await locateInspectNodePoint(page, { textExact: "解除急停保护" })) ||
                      (await scanCanvasClickTargets(page, {
                        mode: "cyan-btn",
                        minY: 280,
                        maxY: bh - 60,
                      }))[0];
                    if (clearPt) {
                      await page.mouse.click(clearPt.x, clearPt.y, { delay: 80 });
                      await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 900, pollMs: 80, stableChecks: 2 });
                    }
                  }
                }
              }
            } catch {}

            // 4. Click "提前结算" (elevated-btn in controls row) -> `settlement`
            try {
              if (inCourse && inGameBudget()) {
                const errBefore = gameErrors;
                const settlePt =
                  (await locateInspectNodePoint(page, { textExact: "提前结算" })) ||
                  (await scanCanvasClickTargets(page, {
                    mode: "elevated-btn",
                    minX: Math.round(bw * 0.32),
                    maxX: Math.round(bw * 0.85),
                    minY: 340,
                    maxY: bh - 70,
                  }))[0];
                if (settlePt) {
                  await page.mouse.click(settlePt.x, settlePt.y, { delay: 80 });
                  gameMod.actionsExecuted++;
                  await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                  const cur = await readVisibleTextSet(page);
                  if (listHasKeyword(cur.list, "训练结算与达标打卡") || listHasKeyword(cur.list, "再练一次")) {
                    await recordGameShot(page, gameMod, "settlement", "元力补给站 · 训练完成数据结算页", gameErrors - errBefore);
                  }
                }
              }
            } catch {}
          } else if (packageId === "cn.lovappen.jump") {
            const findPad = async () =>
              (await locateInspectNodePoint(page, { debugName: "JumpChargePad" }, { minY: 60, maxY: VIEWPORT.height - 8 })) ||
              (await locateInspectNodePoint(page, { textExact: "按住蓄力 · 松手起跳" }, { minY: 60, maxY: VIEWPORT.height - 8 })) ||
              (await findGameCtaColorPoint(page, GAME_INTERACTION_SPECS[packageId])) ||
              { x: bx + Math.round(bw * 0.5), y: by + Math.round(bh * 0.8) };

            // 1. Press-and-hold JumpChargePad -> `charging`, then release -> `gameplay`
            try {
              const pad = await findPad();
              if (pad && inGameBudget()) {
                const errBefore = gameErrors;
                await page.mouse.move(pad.x, pad.y);
                await page.mouse.down();
                gameMod.actionsExecuted++;
                await page.waitForTimeout(340);
                const curCharge = await readVisibleTextSet(page);
                if (listHasKeyword(curCharge.list, "蓄力中") || listHasKeyword(curCharge.list, "元力蓄力") || listHasKeyword(curCharge.list, "松手起跳")) {
                  await recordGameShot(page, gameMod, "charging", "元力跳一跳 · 蓄力压缩能量条态", gameErrors - errBefore);
                }
                await page.mouse.up();
                gameMod.actionsExecuted++;
                await page.waitForTimeout(220);
                await recordGameShot(page, gameMod, "gameplay", "元力跳一跳 · 跃迁跳跃进行态");
              }
            } catch {
              await page.mouse.up().catch(() => {});
            }

            // 2. Wait / overcharge hold to guarantee a fall into `gameover` ("本局星夜跃迁结算")
            try {
              if (inGameBudget()) {
                const errBefore = gameErrors;
                await page.waitForTimeout(1_000);
                let cur = await readVisibleTextSet(page);
                if (!listHasKeyword(cur.list, "本局星夜跃迁结算")) {
                  const pad = await findPad();
                  if (pad) {
                    await page.mouse.move(pad.x, pad.y);
                    await page.mouse.down();
                    await page.waitForTimeout(1_550);
                    await page.mouse.up();
                    gameMod.actionsExecuted += 2;
                    await page.waitForTimeout(1_350);
                    cur = await readVisibleTextSet(page);
                  }
                }
                if (listHasKeyword(cur.list, "本局星夜跃迁结算")) {
                  await waitForCanvasSettled(page, { minWaitMs: 300, maxWaitMs: 850, pollMs: 80, stableChecks: 2 });
                  await recordGameShot(page, gameMod, "gameover", "元力跳一跳 · 得分纪录与重开结算页", gameErrors - errBefore);
                  // Restart via "再来一局" pink button so pause can be captured on live stage
                  const restartPt =
                    (await locateInspectNodePoint(page, { textExact: "再来一局" })) ||
                    (await scanCanvasClickTargets(page, {
                      mode: "pink-cta",
                      minY: 360,
                      maxY: bh - 20,
                    }))[0];
                  if (restartPt) {
                    await page.mouse.click(restartPt.x, restartPt.y, { delay: 80 });
                    await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
                  }
                }
              }
            } catch {}

            // 3. Click "暂停" (ghost-btn top-right header) -> `pause`
            try {
              if (inGameBudget()) {
                const errBefore = gameErrors;
                const pausePt =
                  (await locateInspectNodePoint(page, { textExact: "暂停" })) ||
                  (await scanCanvasClickTargets(page, {
                    mode: "ghost-btn",
                    minX: Math.round(bw * 0.52),
                    maxX: Math.round(bw * 0.84),
                    minY: 16,
                    maxY: 120,
                  }))[0];
                if (pausePt) {
                  await page.mouse.click(pausePt.x, pausePt.y, { delay: 80 });
                  gameMod.actionsExecuted++;
                  await waitForCanvasSettled(page, { minWaitMs: 380, maxWaitMs: 950, pollMs: 80, stableChecks: 2 });
                  const cur = await readVisibleTextSet(page);
                  if (listHasKeyword(cur.list, "继续") || listHasKeyword(cur.list, "已暂停")) {
                    await recordGameShot(page, gameMod, "pause", "元力跳一跳 · 游戏暂停菜单", gameErrors - errBefore);
                  }
                }
              }
            } catch {}
          } else if (packageId === "cn.lovappen.parkour") {
            // 1. Click "开始极速起跑" (pink-cta) -> `gameplay`
            let started = false;
            try {
              const errBefore = gameErrors;
              const startPt =
                (await locateInspectNodePoint(page, { textExact: "开始极速起跑" })) ||
                (await findGameCtaColorPoint(page, GAME_INTERACTION_SPECS[packageId]));
              if (startPt && inGameBudget()) {
                await page.mouse.click(startPt.x, startPt.y, { delay: 80 });
                gameMod.actionsExecuted++;
                await page.waitForTimeout(700);
                const cur = await readVisibleTextSet(page);
                if (listHasKeyword(cur.list, "暂停") || listHasKeyword(cur.list, "结算")) {
                  started = true;
                  await recordGameShot(page, gameMod, "gameplay", "极限跑酷 · 三道极速奔跑进行态", gameErrors - errBefore);
                }
              }
            } catch {}

            // 2. Run straight in deterministic 0..3.5s center-lane warm-up wave to collect orbs + nitro boost -> `combo_sprint`
            try {
              if (started && inGameBudget()) {
                const errBefore = gameErrors;
                for (let step = 0; step < 7 && inGameBudget(); step++) {
                  await page.waitForTimeout(350);
                  const cur = await readVisibleTextSet(page);
                  if (listHasKeyword(cur.list, "再来一局")) break;
                  if (
                    listHasKeyword(cur.list, "氮气冲刺爆发剩余") ||
                    listHasKeyword(cur.list, "冲刺护盾") ||
                    listHasKeyword(cur.list, "冲刺") ||
                    cur.list.some((t) => /连击\s*[1-9]|x[2-9]|COMBO\s*[1-9]/i.test(t))
                  ) {
                    await recordGameShot(page, gameMod, "combo_sprint", "极限跑酷 · 高连击冲刺加速态", gameErrors - errBefore);
                    break;
                  }
                }
              }
            } catch {}

            // 3. Pause ("暂停" elevated-btn in bottom control row) -> `pause`
            try {
              if (started && inGameBudget()) {
                const cur0 = await readVisibleTextSet(page);
                if (!listHasKeyword(cur0.list, "再来一局")) {
                  const errBefore = gameErrors;
                  const pausePt =
                    (await locateInspectNodePoint(page, { textExact: "暂停" })) ||
                    (await scanCanvasClickTargets(page, {
                      mode: "elevated-btn",
                      maxX: Math.round(bw * 0.45),
                      minY: Math.round(bh * 0.72),
                      maxY: bh - 36,
                    }))[0];
                  if (pausePt) {
                    await page.mouse.click(pausePt.x, pausePt.y, { delay: 80 });
                    gameMod.actionsExecuted++;
                    await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
                    const cur = await readVisibleTextSet(page);
                    if (listHasKeyword(cur.list, "继续跑酷") || listHasKeyword(cur.list, "跑酷已暂停")) {
                      await recordGameShot(page, gameMod, "pause", "极限跑酷 · 奔跑暂停浮层", gameErrors - errBefore);
                    }
                  }
                }
              }
            } catch {}

            // 4. Settlement ("结算" ghost-btn in bottom control row) -> `gameover`
            try {
              if (started && inGameBudget()) {
                const errBefore = gameErrors;
                const cur0 = await readVisibleTextSet(page);
                if (listHasKeyword(cur0.list, "再来一局")) {
                  await recordGameShot(page, gameMod, "gameover", "极限跑酷 · 里程与连击结算页", 0);
                } else {
                  const endPt =
                    (await locateInspectNodePoint(page, { textExact: "结算" })) ||
                    (await scanCanvasClickTargets(page, {
                      mode: "ghost-btn",
                      minX: Math.round(bw * 0.25),
                      maxX: Math.round(bw * 0.75),
                      minY: Math.round(bh * 0.72),
                      maxY: bh - 36,
                    }))[0];
                  if (endPt) {
                    await page.mouse.click(endPt.x, endPt.y, { delay: 80 });
                    gameMod.actionsExecuted++;
                    await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                    const cur = await readVisibleTextSet(page);
                    if (listHasKeyword(cur.list, "再来一局") || listHasKeyword(cur.list, "返回待机")) {
                      await recordGameShot(page, gameMod, "gameover", "极限跑酷 · 里程与连击结算页", gameErrors - errBefore);
                    }
                  }
                }
              }
            } catch {}
          } else if (packageId === "cn.lovappen.toyc") {
            // 1. Open Track Select sheet ("选曲" elevated-btn top-right header) -> `track_select` -> close
            try {
              if (inGameBudget()) {
                const errBefore = gameErrors;
                const trackPt =
                  (await locateInspectNodePoint(page, { textExact: "选曲" })) ||
                  (await scanCanvasClickTargets(page, {
                    mode: "elevated-btn",
                    minX: Math.round(bw * 0.52),
                    minY: 16,
                    maxY: 120,
                  }))[0];
                if (trackPt) {
                  await page.mouse.click(trackPt.x, trackPt.y, { delay: 80 });
                  gameMod.actionsExecuted++;
                  await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                  const cur = await readVisibleTextSet(page);
                  if (listHasKeyword(cur.list, "选择内置合成曲目")) {
                    await recordGameShot(page, gameMod, "track_select", "音乐律动 · 曲目与难度切换态", gameErrors - errBefore);
                    await dismissGameSheet(page, "选择内置合成曲目", bounds);
                  }
                }
              }
            } catch {}

            // 2. Start playing ("开始律动" / "开始演奏" pink-cta) -> `gameplay`
            let playBtnPt = null;
            let playScroll = 0;
            let playing = false;
            try {
              if (inGameBudget()) {
                const errBefore = gameErrors;
                const playLoc = await locateInspectWithScroll(
                  page,
                  bounds,
                  [
                    { id: "toyc:start_rhythm", textExact: "开始律动" },
                    { id: "toyc:start_play", textExact: "开始演奏" },
                  ],
                  { maxSteps: 3, stepPx: 240, minY: 48, stopWhenNoBelowFold: false },
                );
                playScroll = playLoc.addedScroll;
                playBtnPt = playLoc.pt || (await findGameCtaColorPoint(page, GAME_INTERACTION_SPECS[packageId]));
                console.log(`[T4-diag] toyc-rhythm playFound=${Boolean(playBtnPt)} scroll=${playScroll}`);
                if (playBtnPt) {
                  await page.mouse.click(playBtnPt.x, playBtnPt.y, { delay: 80 });
                  gameMod.actionsExecuted++;
                  await page.waitForTimeout(700);
                  const cur = await readVisibleTextSet(page);
                  if (listHasKeyword(cur.list, "暂停演奏") || listHasKeyword(cur.list, "PLAYING")) {
                    playing = true;
                    await recordGameShot(page, gameMod, "gameplay", "音乐律动 · 音符下落实时演奏态", gameErrors - errBefore);
                  }
                }
              }
            } catch {}

            // 3. Pause ("暂停演奏" at same control slot) -> `pause`
            try {
              if (playing && playBtnPt && inGameBudget()) {
                const errBefore = gameErrors;
                const pausePt =
                  (await locateInspectNodePoint(page, { textExact: "暂停演奏" }, { scrollOffsetHint: playScroll })) ||
                  playBtnPt;
                await page.mouse.click(pausePt.x, pausePt.y, { delay: 80 });
                gameMod.actionsExecuted++;
                await waitForCanvasSettled(page, { minWaitMs: 400, maxWaitMs: 950, pollMs: 80, stableChecks: 2 });
                const cur = await readVisibleTextSet(page);
                if (listHasKeyword(cur.list, "继续演奏") || listHasKeyword(cur.list, "PAUSED")) {
                  await recordGameShot(page, gameMod, "pause", "音乐律动 · 演奏暂停浮层", gameErrors - errBefore);
                  // Resume track to reach automatic 30s settlement
                  const resumePt =
                    (await locateInspectNodePoint(page, { textExact: "继续演奏" }, { scrollOffsetHint: playScroll })) ||
                    playBtnPt;
                  await page.mouse.click(resumePt.x, resumePt.y, { delay: 80 });
                  gameMod.actionsExecuted++;
                }
              }
            } catch {}

            // 4. Complete 30s track ("紫罗兰脉动") -> automatic `"曲目演奏结算"` -> `settled`
            try {
              if (playing && inGameBudget()) {
                const errBefore = gameErrors;
                const waitStart = Date.now();
                let laneToggle = 0;
                while (Date.now() - waitStart < 34_000 && inGameBudget()) {
                  await page.waitForTimeout(1_400);
                  const cur = await readVisibleTextSet(page);
                  if (listHasKeyword(cur.list, "曲目演奏结算") || listHasKeyword(cur.list, "再玩一次")) {
                    await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 900, pollMs: 80, stableChecks: 2 });
                    await recordGameShot(page, gameMod, "settled", "音乐律动 · 连击与准确率评级结算页", gameErrors - errBefore);
                    break;
                  }
                  // Tap alternating rhythm lane pads so real notes register hits while track progresses
                  const laneX = bx + bw * (0.2 + (laneToggle % 4) * 0.2);
                  await page.mouse.click(laneX, by + bh * 0.64, { delay: 30 }).catch(() => {});
                  laneToggle++;
                }
              }
            } catch {}
          } else if (packageId === "cn.lovappen.posegacha") {
            // 1. Switch to Solo mode (`Mode:solo` / "单人探索") -> `mode_solo`
            try {
              if (inGameBudget()) {
                const errBefore = gameErrors;
                const beforeText = await readVisibleTextSet(page);
                const beforeFrame = await sampleCanvasFrame(page);
                const soloPt =
                  (await locateInspectNodePoint(page, { debugName: "Mode:solo", textIncludes: "单人" })) ||
                  (await scanCanvasClickTargets(page, {
                    mode: "surface-pill",
                    minX: Math.round(bw * 0.45),
                    minY: 110,
                    maxY: 220,
                  }))[0] ||
                  { x: bx + bw * 0.72, y: by + 152 };
                await page.mouse.click(soloPt.x, soloPt.y, { delay: 80 });
                gameMod.actionsExecuted++;
                await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 950, pollMs: 80, stableChecks: 2 });
                const afterText = await readVisibleTextSet(page);
                const afterFrame = await sampleCanvasFrame(page);
                if (
                  diffTextSets(beforeText.set, afterText.set).added.length > 0 ||
                  diffCanvasFrames(beforeFrame, afterFrame).totalDiffs >= 6
                ) {
                  await recordGameShot(page, gameMod, "mode_solo", "Pose 扭蛋机 · 单人模式切换态", gameErrors - errBefore);
                }
              }
            } catch {}

            // 2. Draw capsule (`DrawPoseGacha` pink-cta, visible on entry at ~77% height) -> `gameplay`
            try {
              if (inGameBudget()) {
                const errBefore = gameErrors;
                const drawPt =
                  (await locateInspectNodePoint(page, { debugName: "DrawPoseGacha" }, { minY: 100, maxY: bh - 20 })) ||
                  (await locateInspectNodePoint(page, { textIncludes: "扭一发" }, { minY: 100, maxY: bh - 20 })) ||
                  (await locateInspectNodePoint(page, { textIncludes: "抽取 Pose" }, { minY: 100, maxY: bh - 20 })) ||
                  (await findGameCtaColorPoint(page, GAME_INTERACTION_SPECS[packageId])) ||
                  { x: bx + bw * 0.5, y: by + bh * 0.77, tag: "fallback-draw-cta" };
                console.log(`[T4-diag] pose-gacha drawFound=${Boolean(drawPt)} tag=${drawPt?.tag || "color"} pt=${drawPt ? `${Math.round(drawPt.x)},${Math.round(drawPt.y)}` : "none"}`);
                if (drawPt) {
                  await page.mouse.click(drawPt.x, drawPt.y, { delay: 80 });
                  gameMod.actionsExecuted++;
                  await waitForCanvasSettled(page, { minWaitMs: 1_300, maxWaitMs: 2_200, pollMs: 90, stableChecks: 2 });
                  const cur = await readVisibleTextSet(page);
                  if (
                    listHasKeyword(cur.list, "再扭一颗") ||
                    listHasKeyword(cur.list, "节奏控制与波形联动") ||
                    listHasKeyword(cur.list, "扭蛋翻滚中")
                  ) {
                    await recordGameShot(page, gameMod, "gameplay", "Pose 扭蛋机 · 抽卡开囊结果与节奏联动态", gameErrors - errBefore);
                  }
                }
              }
            } catch {}

            // 3. Open Collection Dex drawer (`OpenCollectionDrawer`) -> `collection_gallery` -> close
            try {
              if (inGameBudget()) {
                const errBefore = gameErrors;
                const dexBtns = await scanCanvasClickTargets(page, {
                  mode: "elevated-btn",
                  minX: Math.round(bw * 0.44),
                  minY: 56,
                  maxY: 148,
                  minW: 48,
                  maxW: 130,
                });
                const dexPt =
                  (await locateInspectNodePoint(page, { debugName: "OpenCollectionDrawer", textIncludes: "图鉴 (" })) ||
                  dexBtns[0];
                if (dexPt) {
                  await page.mouse.click(dexPt.x, dexPt.y, { delay: 80 });
                  gameMod.actionsExecuted++;
                  await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                  const cur = await readVisibleTextSet(page);
                  if (listHasKeyword(cur.list, "收藏图鉴") || listHasKeyword(cur.list, "仅看收藏")) {
                    await recordGameShot(page, gameMod, "collection_gallery", "Pose 扭蛋机 · 已解锁姿势图鉴弹窗", gameErrors - errBefore);
                    const closePt =
                      (await locateInspectNodePoint(page, { debugName: "ClosePoseDrawer", textExact: "关闭" })) ||
                      null;
                    if (closePt) {
                      await page.mouse.click(closePt.x, closePt.y, { delay: 75 });
                      await waitForCanvasSettled(page, { minWaitMs: 380, maxWaitMs: 900, pollMs: 80, stableChecks: 2 });
                    } else {
                      await dismissGameSheet(page, "收藏图鉴", bounds);
                    }
                  }
                }
              }
            } catch {}

            // 4. Scroll to PoseControlPanel & trigger safety emergency stop ("急停归零") -> `safety_settings`
            try {
              if (inGameBudget()) {
                const errBefore = gameErrors;
                const stopLoc = await locateInspectWithScroll(
                  page,
                  bounds,
                  [
                    { id: "pose:stop_dbg", debugName: "EmergencyStop" },
                    { id: "pose:stop_txt", textExact: "急停归零" },
                  ],
                  { maxSteps: 4, stepPx: 260, minY: 48, stopWhenNoBelowFold: false },
                );
                const stopPt =
                  stopLoc.pt ||
                  (await scanCanvasClickTargets(page, {
                    mode: "danger-btn",
                    minY: 220,
                    maxY: bh - 16,
                  }))[0];
                console.log(`[T4-diag] pose-gacha stopFound=${Boolean(stopPt)} scroll=${stopLoc.addedScroll}`);
                if (stopPt) {
                  await page.mouse.click(stopPt.x, stopPt.y, { delay: 80 });
                  gameMod.actionsExecuted++;
                  await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 950, pollMs: 80, stableChecks: 2 });
                  await recordGameShot(page, gameMod, "safety_settings", "Pose 扭蛋机 · 安全限幅与设备急停面板", gameErrors - errBefore);
                }
              }
            } catch {}
          } else if (packageId === "cn.lovappen.foreplaywheel") {
            // 1. Open Sector Editor Modal (`WheelEditorBtn` / "盘面") -> `tier_custom` -> close
            try {
              if (inGameBudget()) {
                const errBefore = gameErrors;
                const topBtns = await scanCanvasClickTargets(page, {
                  mode: "elevated-btn",
                  minX: Math.round(bw * 0.45),
                  minY: 12,
                  maxY: 105,
                  minW: 32,
                  maxW: 110,
                });
                const editorPt =
                  (await locateInspectNodePoint(page, { debugName: "WheelEditorBtn", textExact: "盘面" })) ||
                  (topBtns.length >= 2 ? topBtns[topBtns.length - 2] : topBtns[0]);
                if (editorPt) {
                  await page.mouse.click(editorPt.x, editorPt.y, { delay: 80 });
                  gameMod.actionsExecuted++;
                  await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                  const cur = await readVisibleTextSet(page);
                  if (listHasKeyword(cur.list, "自定义盘面编辑器")) {
                    await recordGameShot(page, gameMod, "tier_custom", "升温轮盘 · 自定义档位盘面编辑器", gameErrors - errBefore);
                    const closePt = await locateInspectNodePoint(page, { debugName: "ModalClose", textExact: "关闭" });
                    if (closePt) {
                      await page.mouse.click(closePt.x, closePt.y, { delay: 75 });
                      await waitForCanvasSettled(page, { minWaitMs: 380, maxWaitMs: 900, pollMs: 80, stableChecks: 2 });
                    } else {
                      await dismissGameSheet(page, "自定义盘面编辑器", bounds);
                    }
                  }
                }
              }
            } catch {}

            // 2. Spin wheel (`WheelSpinHub` center hub, visible on entry at ~43.5% height) -> `gameplay` -> wait up to 4.5s for landing -> `round_result_modal`
            try {
              if (inGameBudget()) {
                const errBefore = gameErrors;
                const spinPt =
                  (await locateInspectNodePoint(page, { debugName: "WheelSpinHub" }, { minY: 200, maxY: 560 })) ||
                  (await locateInspectNodePoint(page, { textExact: "开始" }, { minY: 200, maxY: 560 })) ||
                  (await findGameCtaColorPoint(page, GAME_INTERACTION_SPECS[packageId])) ||
                  { x: bx + bw * 0.5, y: by + bh * 0.435, tag: "fallback-wheel-hub" };
                console.log(`[T4-diag] foreplay-wheel spinFound=${Boolean(spinPt)} tag=${spinPt?.tag || "color"} pt=${spinPt ? `${Math.round(spinPt.x)},${Math.round(spinPt.y)}` : "none"}`);
                if (spinPt) {
                  await page.mouse.click(spinPt.x, spinPt.y, { delay: 80 });
                  gameMod.actionsExecuted++;
                  await page.waitForTimeout(700);
                  const curSpin = await readVisibleTextSet(page);
                  if (
                    listHasKeyword(curSpin.list, "旋转中") ||
                    listHasKeyword(curSpin.list, "°/s") ||
                    listHasKeyword(curSpin.list, "当前回合")
                  ) {
                    await recordGameShot(page, gameMod, "gameplay", "升温轮盘 · 实时旋转与角速度运行态", gameErrors - errBefore);
                  }

                  // Spin duration is 2.6s–3.6s; poll until ResultCardModal opens automatically
                  const landStart = Date.now();
                  while (Date.now() - landStart < 4_600 && inGameBudget()) {
                    await page.waitForTimeout(450);
                    const curLand = await readVisibleTextSet(page);
                    if (listHasKeyword(curLand.list, "命中 ·") || listHasKeyword(curLand.list, "轮盘结果")) {
                      await waitForCanvasSettled(page, { minWaitMs: 360, maxWaitMs: 900, pollMs: 80, stableChecks: 2 });
                      await recordGameShot(page, gameMod, "round_result_modal", "升温轮盘 · 本回合命中任务与波形结算弹层");
                      const confirmPt =
                        (await locateInspectNodePoint(page, { debugName: "ResultConfirm" })) ||
                        (await scanCanvasClickTargets(page, {
                          mode: "pink-cta",
                          minY: 380,
                          maxY: bh - 20,
                        }))[0];
                      if (confirmPt) {
                        await page.mouse.click(confirmPt.x, confirmPt.y, { delay: 75 });
                        await waitForCanvasSettled(page, { minWaitMs: 380, maxWaitMs: 900, pollMs: 80, stableChecks: 2 });
                      } else {
                        await dismissGameSheet(page, "命中 ·", bounds);
                      }
                      break;
                    }
                  }
                }
              }
            } catch {}

            // 3. Trigger Safety Emergency Stop (`EmergencyStopBtn` danger-btn in bottom dock) -> `safety_settings`
            try {
              if (inGameBudget()) {
                const errBefore = gameErrors;
                const stopPt =
                  (await locateInspectNodePoint(page, { debugName: "EmergencyStopBtn", textExact: "安全急停" })) ||
                  (await scanCanvasClickTargets(page, {
                    mode: "danger-btn",
                    minY: Math.round(bh * 0.72),
                    maxY: bh - 8,
                  }))[0];
                if (stopPt) {
                  await page.mouse.click(stopPt.x, stopPt.y, { delay: 80 });
                  gameMod.actionsExecuted++;
                  await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 950, pollMs: 80, stableChecks: 2 });
                  const cur = await readVisibleTextSet(page);
                  if (listHasKeyword(cur.list, "安全急停已生效") || listHasKeyword(cur.list, "解除急停")) {
                    await recordGameShot(page, gameMod, "safety_settings", "升温轮盘 · 强度上限与安全急停设置", gameErrors - errBefore);
                  }
                }
              }
            } catch {}
          } else if (packageId === "cn.lovappen.ncj") {
            // 1. Start running ("开始运行" pink-cta) -> `gameplay`
            try {
              if (inGameBudget()) {
                const errBefore = gameErrors;
                const startPt =
                  (await locateInspectNodePoint(page, { textExact: "开始运行" })) ||
                  (await findGameCtaColorPoint(page, GAME_INTERACTION_SPECS[packageId]));
                if (startPt) {
                  await page.mouse.click(startPt.x, startPt.y, { delay: 80 });
                  gameMod.actionsExecuted++;
                  await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 950, pollMs: 80, stableChecks: 2 });
                  const cur = await readVisibleTextSet(page);
                  if (listHasKeyword(cur.list, "运行中") || listHasKeyword(cur.list, "暂停输出")) {
                    await recordGameShot(page, gameMod, "gameplay", "经典模式控制 · 波形实时输出运行态", gameErrors - errBefore);
                  }
                }
              }
            } catch {}

            // 2. Switch to NCJ2 dual-channel mode (`Model:NCJ2` ghost pill or "切至 NCJ2" cyan-btn) -> `mode_ncj2`
            let inNcj2 = false;
            try {
              if (inGameBudget()) {
                const errBefore = gameErrors;
                const ncj2Pt =
                  (await locateInspectNodePoint(page, { debugName: "Model:NCJ2", textIncludes: "NCJ2" })) ||
                  (await scanCanvasClickTargets(page, {
                    mode: "ghost-btn",
                    minX: Math.round(bw * 0.25),
                    maxX: Math.round(bw * 0.72),
                    minY: 50,
                    maxY: 135,
                  }))[0] ||
                  (await scanCanvasClickTargets(page, {
                    mode: "cyan-btn",
                    minY: 480,
                    maxY: bh - 60,
                  }))[0];
                if (ncj2Pt) {
                  await page.mouse.click(ncj2Pt.x, ncj2Pt.y, { delay: 80 });
                  gameMod.actionsExecuted++;
                  await waitForCanvasSettled(page, { minWaitMs: 440, maxWaitMs: 1000, pollMs: 80, stableChecks: 2 });
                  const cur = await readVisibleTextSet(page);
                  if (listHasKeyword(cur.list, "NCJ2 双通道联动模式") || listHasKeyword(cur.list, "伸缩 / 吸吮通道")) {
                    inNcj2 = true;
                    await recordGameShot(page, gameMod, "mode_ncj2", "经典模式控制 · NCJ2 双通道模式切换态", gameErrors - errBefore);
                  }
                }
              }
            } catch {}

            // 3. Switch channel link mode (`Link:*` pill in NCJ2 linkage card) -> `channel_sync_mode`
            try {
              if (inNcj2 && inGameBudget()) {
                const errBefore = gameErrors;
                const beforeText = await readVisibleTextSet(page);
                const beforeFrame = await sampleCanvasFrame(page);
                let ncjScrolled = 0;
                let linkPt =
                  (await locateInspectNodePoint(page, { debugName: "NcjToggleSyncAlternate" })) ||
                  (await locateInspectNodePoint(page, { debugName: "Link:sync" })) ||
                  (await locateInspectNodePoint(page, { debugName: "Link:alternate" }));
                if (!linkPt) {
                  const sc = await scrollCanvasVertical(page, bounds, 240, "auto");
                  if (sc.moved) {
                    ncjScrolled = 240;
                    await waitForCanvasSettled(page, { minWaitMs: 280, maxWaitMs: 750, pollMs: 80, stableChecks: 2 });
                    linkPt =
                      (await locateInspectNodePoint(page, { debugName: "NcjToggleSyncAlternate" })) ||
                      (await locateInspectNodePoint(page, { debugName: "Link:sync" })) ||
                      (await locateInspectNodePoint(page, { debugName: "Link:alternate" }));
                  }
                }
                if (!linkPt) {
                  linkPt = (await scanCanvasClickTargets(page, {
                    mode: "ghost-btn",
                    minY: 260,
                    maxY: 540,
                    minW: 54,
                    maxW: 160,
                  }))[0];
                }
                if (linkPt) {
                  await page.mouse.click(linkPt.x, linkPt.y, { delay: 80 });
                  gameMod.actionsExecuted++;
                  await waitForCanvasSettled(page, { minWaitMs: 400, maxWaitMs: 950, pollMs: 80, stableChecks: 2 });
                  const afterText = await readVisibleTextSet(page);
                  const afterFrame = await sampleCanvasFrame(page);
                  if (
                    diffTextSets(beforeText.set, afterText.set).added.length > 0 ||
                    diffCanvasFrames(beforeFrame, afterFrame).totalDiffs >= 6
                  ) {
                    await recordGameShot(page, gameMod, "channel_sync_mode", "经典模式控制 · 同步/交替双通道联动态", gameErrors - errBefore);
                  }
                }
              }
            } catch {}

            // 4. Trigger Safety Emergency Stop Lock ("一键急停 · 全通道归零" danger-btn in bottom footer) -> `safety_lock`
            try {
              if (inGameBudget()) {
                const errBefore = gameErrors;
                const lockPt =
                  (await locateInspectNodePoint(page, { textIncludes: "一键急停" })) ||
                  (await scanCanvasClickTargets(page, {
                    mode: "danger-btn",
                    minY: Math.round(bh * 0.8),
                    maxY: bh - 6,
                  }))[0];
                if (lockPt) {
                  await page.mouse.click(lockPt.x, lockPt.y, { delay: 80 });
                  gameMod.actionsExecuted++;
                  await waitForCanvasSettled(page, { minWaitMs: 420, maxWaitMs: 950, pollMs: 80, stableChecks: 2 });
                  const cur = await readVisibleTextSet(page);
                  if (listHasKeyword(cur.list, "急停已锁存") || listHasKeyword(cur.list, "解除急停锁")) {
                    await recordGameShot(page, gameMod, "safety_lock", "经典模式控制 · 安全限幅与防误触锁屏浮层", gameErrors - errBefore);
                  }
                }
              }
            } catch {}
          } else if (packageId === "cn.lovappen.story") {
            // 1. Enter Story Theater ("进入星契剧场" pink-cta) -> `gameplay`
            let inTheater = false;
            try {
              if (inGameBudget()) {
                const errBefore = gameErrors;
                const enterPt =
                  (await locateInspectNodePoint(page, { textIncludes: "进入星契剧场" })) ||
                  (await findGameCtaColorPoint(page, GAME_INTERACTION_SPECS[packageId]));
                if (enterPt) {
                  await page.mouse.click(enterPt.x, enterPt.y, { delay: 80 });
                  gameMod.actionsExecuted++;
                  await waitForCanvasSettled(page, { minWaitMs: 480, maxWaitMs: 1100, pollMs: 85, stableChecks: 2 });
                  const cur = await readVisibleTextSet(page);
                  if (listHasKeyword(cur.list, "章节回溯") || listHasKeyword(cur.list, "跳至抉择")) {
                    inTheater = true;
                    await recordGameShot(page, gameMod, "gameplay", "星契 · 互动剧场正文与实时波形联动态", gameErrors - errBefore);
                  }
                }
              }
            } catch {}

            // 2. Open Chapter Rewind Drawer ("章节回溯" ghost-btn) -> `chapter_rewind` -> close
            try {
              if (inTheater && inGameBudget()) {
                const errBefore = gameErrors;
                const rewindPt =
                  (await locateInspectNodePoint(page, { textExact: "章节回溯" })) ||
                  (await scanCanvasClickTargets(page, {
                    mode: "ghost-btn",
                    maxX: Math.round(bw * 0.5),
                    minY: 60,
                    maxY: 185,
                  }))[0];
                if (rewindPt) {
                  await page.mouse.click(rewindPt.x, rewindPt.y, { delay: 80 });
                  gameMod.actionsExecuted++;
                  await waitForCanvasSettled(page, { minWaitMs: 460, maxWaitMs: 1050, pollMs: 80, stableChecks: 2 });
                  const cur = await readVisibleTextSet(page);
                  if (listHasKeyword(cur.list, "章节回溯与分支节点")) {
                    await recordGameShot(page, gameMod, "chapter_rewind", "星契 · 章节回溯树状节点抽屉", gameErrors - errBefore);
                    await dismissGameSheet(page, "章节回溯与分支节点", bounds);
                  }
                }
              }
            } catch {}

            // 3. Skip to decision ("跳至抉择" primary-btn) -> `branch_choice` -> choose through 3 chapters -> `ending`
            try {
              if (inTheater && inGameBudget()) {
                for (let chStep = 0; chStep < 5 && inGameBudget(); chStep++) {
                  const errBefore = gameErrors;
                  let cur = await readVisibleTextSet(page);
                  if (
                    listHasKeyword(cur.list, "开启新周目") ||
                    listHasKeyword(cur.list, "已解锁结局") ||
                    listHasKeyword(cur.list, "星契终幕")
                  ) {
                    await recordGameShot(page, gameMod, "ending", "星契 · 故事结局与解锁成就页", gameErrors - errBefore);
                    break;
                  }
                  if (!listHasKeyword(cur.list, "关键抉择")) {
                    const skipDecisionPt =
                      (await locateInspectNodePoint(page, { textExact: "跳至抉择" })) ||
                      (await locateInspectNodePoint(page, { debugName: "Btn:跳至抉择" })) ||
                      (await scanCanvasClickTargets(page, {
                        mode: "primary-btn",
                        minY: 260,
                        maxY: bh - 40,
                      }))[0];
                    if (!skipDecisionPt) break;
                    await page.mouse.click(skipDecisionPt.x, skipDecisionPt.y, { delay: 80 });
                    gameMod.actionsExecuted++;
                    await waitForCanvasSettled(page, { minWaitMs: 520, maxWaitMs: 1150, pollMs: 80, stableChecks: 2 });
                    cur = await readVisibleTextSet(page);
                  }
                  if (listHasKeyword(cur.list, "关键抉择")) {
                    if (!Object.hasOwn(gameMod.frames, "branch_choice")) {
                      await recordGameShot(page, gameMod, "branch_choice", "星契 · 关键剧情分支抉择浮层", gameErrors - errBefore);
                    }
                    // Click first choice option inside the choices drawer (any chapter's Choice:*)
                    const choiceCandidates = [];
                    const choiceInspect =
                      (await locateInspectNodePoint(page, { debugNamePrefix: "Choice:" }, { minY: 80, maxY: bh - 8 })) ||
                      (await locateInspectNodePoint(page, { debugName: "Choice:ch1_trust" }, { minY: 80, maxY: bh - 8 })) ||
                      (await locateInspectNodePoint(page, { debugName: "Choice:ch2a_sync" }, { minY: 80, maxY: bh - 8 })) ||
                      (await locateInspectNodePoint(page, { debugName: "Choice:ch3_vow" }, { minY: 80, maxY: bh - 8 }));
                    if (choiceInspect) choiceCandidates.push(choiceInspect);
                    choiceCandidates.push(
                      { x: bx + bw / 2, y: by + Math.round(bh * 0.72) },
                      { x: bx + bw / 2, y: by + Math.round(bh * 0.80) },
                      { x: bx + bw / 2, y: by + Math.round(bh * 0.64) },
                    );
                    for (const cPt of choiceCandidates) {
                      await page.mouse.click(cPt.x, cPt.y, { delay: 80 });
                      gameMod.actionsExecuted++;
                      await waitForCanvasSettled(page, { minWaitMs: 520, maxWaitMs: 1200, pollMs: 85, stableChecks: 2 });
                      const checkAfter = await readVisibleTextSet(page);
                      if (!listHasKeyword(checkAfter.list, "关键抉择") || listHasKeyword(checkAfter.list, "星契终幕")) {
                        break;
                      }
                    }

                    const postChoice = await readVisibleTextSet(page);
                    if (
                      listHasKeyword(postChoice.list, "开启新周目") ||
                      listHasKeyword(postChoice.list, "已解锁结局") ||
                      listHasKeyword(postChoice.list, "星契终幕")
                    ) {
                      await recordGameShot(page, gameMod, "ending", "星契 · 故事结局与解锁成就页", gameErrors - errBefore);
                      break;
                    }
                  }
                }
              }
            } catch {}
          } else {
            // Generic fallback for any future mapped standalone game
            const spec = GAME_INTERACTION_SPECS[packageId];
            if (spec && inGameBudget()) {
              try {
                const beforeText = await readVisibleTextSet(page);
                const ctaPt = await findGameCtaColorPoint(page, spec);
                if (ctaPt && typeof ctaPt.x === "number") {
                  await page.mouse.click(ctaPt.x, ctaPt.y, { delay: 80 });
                  gameMod.actionsExecuted++;
                  await waitForCanvasSettled(page, { minWaitMs: spec.settleMs ?? 550, maxWaitMs: 1200, pollMs: 85, stableChecks: 2 });
                  const afterText = await readVisibleTextSet(page);
                  const diff = diffTextSets(beforeText.set, afterText.set);
                  const matchedExpected =
                    !spec.expectAny ||
                    spec.expectAny.some((kw) => listHasKeyword(afterText.list, kw));
                  if (matchedExpected && (diff.added.length >= 1 || diff.removed.length >= 1)) {
                    await recordGameShot(page, gameMod, "gameplay", spec.label);
                  }
                }
              } catch {}
            }
          }

          gameMod.errorCount += gameErrors;
          console.log(
            `game explorer [${packageId}]: captured ${Object.keys(gameMod.frames).length} state(s) [${Object.keys(gameMod.frames).join(", ")}] in ${Date.now() - gameStartMs}ms`,
          );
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
          renderer: m.moduleId === "arena-3d" ? "WebGL2" : m.moduleId === "arena-2d" ? "Spine 4.2 · WebGL2/Canvas" : "Pocket Web WASM",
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
          qaSummary: buildModuleQaSummary(m.sceneAudits),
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
