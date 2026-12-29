export const STATUS_META = {
  accepted: { label: "已验收", cls: "accepted" },
  ready_for_qa: { label: "待验收", cls: "ready_for_qa" },
  in_progress: { label: "开发中", cls: "in_progress" },
  blocked: { label: "阻塞", cls: "blocked" },
  not_started: { label: "未开始", cls: "not_started" },
  ready: { label: "已采集", cls: "ready" },
  passed: { label: "通过", cls: "passed" },
  failed: { label: "失败", cls: "failed" },
  pending: { label: "待采集", cls: "pending" },
};

export const CATEGORY_META = {
  game: { label: "游戏验收", order: 1 },
  "app-tab": { label: "主应用 · 五 Tab", order: 2 },
  feature: { label: "核心业务功能", order: 3 },
  workspace: { label: "桌面工作区", order: 4 },
  infra: { label: "底座与工程能力", order: 5 },
};

export const PARITY_META = {
  aligned: { label: "已对齐", cls: "accepted" },
  partial: { label: "部分对齐", cls: "warn" },
  wireframe: { label: "线框", cls: "blocked" },
};

export const GRADE_META = {
  A: { label: "A 级 · 可发布", cls: "grade-a" },
  B: { label: "B 级 · 接近就绪", cls: "grade-b" },
  C: { label: "C 级 · 持续补齐", cls: "grade-c" },
  D: { label: "D 级 · 高缺口", cls: "grade-d" },
};

export const PAGE_KIND_META = {
  root_tab: { label: "根 Tab" },
  secondary_page: { label: "二级页面" },
  sub_tab: { label: "子分段" },
  modal_sheet: { label: "弹窗 / 抽屉" },
  game_screen: { label: "游戏主界面" },
  game_overlay: { label: "游戏浮层" },
};

export const METRIC_SPECS = [
  { key: "fps", label: "FPS", unit: "fps", decimals: 1, higherIsBetter: true, absFloor: 0.5, pctFloor: 5 },
  { key: "frameMsP50", label: "P50 帧耗时", unit: "ms", decimals: 1, higherIsBetter: false, absFloor: 0.5, pctFloor: 5 },
  { key: "frameMsP95", label: "P95 帧耗时", unit: "ms", decimals: 1, higherIsBetter: false, absFloor: 0.5, pctFloor: 5 },
  { key: "firstFrameMs", label: "首帧耗时", unit: "ms", decimals: 0, higherIsBetter: false, absFloor: 5, pctFloor: 5 },
  { key: "drawCalls", label: "DrawCalls", unit: "", decimals: 0, higherIsBetter: false, absFloor: 1, pctFloor: 0 },
  { key: "triangles", label: "Triangles", unit: "", decimals: 0, higherIsBetter: false, absFloor: 1, pctFloor: 0 },
  { key: "skinMs", label: "蒙皮 skinMs", unit: "ms", decimals: 2, higherIsBetter: false, absFloor: 0.2, pctFloor: 5 },
  { key: "rasterMs", label: "光栅 rasterMs", unit: "ms", decimals: 2, higherIsBetter: false, absFloor: 0.2, pctFloor: 5 },
  { key: "uploadMs", label: "上传 uploadMs", unit: "ms", decimals: 2, higherIsBetter: false, absFloor: 0.2, pctFloor: 5 },
  { key: "gpuFrameMs", label: "GPU 帧耗", unit: "ms", decimals: 2, higherIsBetter: false, absFloor: 0.2, pctFloor: 5 },
  { key: "peakMemoryMb", label: "峰值内存", unit: "MB", decimals: 1, higherIsBetter: false, absFloor: 2, pctFloor: 5 },
  { key: "inputToDrawP95Ms", label: "输入延迟 P95", unit: "ms", decimals: 1, higherIsBetter: false, absFloor: 0.5, pctFloor: 5 },
  { key: "severeJankRatio", label: "严重卡顿率", unit: "%", decimals: 2, higherIsBetter: false, absFloor: 0.2, pctFloor: 5 },
];

// Capture canonical site root URL ONCE at initial boot so History API pushState
// never breaks relative asset/data URLs across nested routes.
export const SITE_BASE_URL = new URL(document.documentElement.dataset.root || "./", location.href).href;

export function getSiteBaseUrl() {
  return SITE_BASE_URL;
}

export function resolveSitePath(relPath) {
  if (relPath === null || relPath === undefined) return SITE_BASE_URL;
  if (/^https?:\/\//i.test(relPath)) return relPath;
  const clean = String(relPath).replace(/^\/+/, "");
  return new URL(clean, SITE_BASE_URL).href;
}

export function fmtTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;
}

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "style" && typeof v === "object") Object.assign(node.style, v);
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2).toLowerCase(), v);
    else node.setAttribute(k, String(v));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(typeof child === "string" || typeof child === "number" ? document.createTextNode(String(child)) : child);
  }
  return node;
}

export function statusBadge(status, customLabel) {
  const meta = STATUS_META[status] || { label: status || "未知", cls: "muted" };
  return el("span", { class: `badge ${meta.cls}` }, customLabel || meta.label);
}

export function parityBadge(status) {
  const meta = PARITY_META[status] || { label: status || "未知", cls: "muted" };
  return el("span", { class: `badge ${meta.cls}` }, meta.label);
}

export function gradeBadge(grade, customLabel) {
  const key = typeof grade === "string" ? grade.toUpperCase() : "";
  const meta = GRADE_META[key] || { label: grade || "—", cls: "muted" };
  return el("span", { class: `badge qa-grade-badge ${meta.cls}` }, customLabel || meta.label);
}

export function isFiniteNum(v) {
  return typeof v === "number" && Number.isFinite(v) && v >= 0;
}

export function isMeasuredMetric(value, spec, arena3d) {
  // Arena hosts use zero as the sentinel for an unavailable GPU timer.
  return isFiniteNum(value) && !(arena3d && spec.key === "gpuFrameMs" && value === 0);
}

export function fmtMetricVal(value, spec) {
  const num = spec.decimals === 0 ? Math.round(value).toLocaleString("en-US") : value.toFixed(spec.decimals);
  return spec.unit ? `${num} ${spec.unit}` : num;
}

const jsonCache = new Map();

export function fetchJson(relPath, { bypassCache = false } = {}) {
  const url = resolveSitePath(relPath);
  if (!bypassCache && jsonCache.has(url)) {
    return jsonCache.get(url);
  }
  const promise = fetch(url, { cache: bypassCache ? "no-cache" : "default" }).then((res) => {
    if (!res.ok) throw new Error(`HTTP ${res.status} loading ${relPath}`);
    return res.json();
  }).catch((err) => {
    jsonCache.delete(url);
    throw err;
  });
  jsonCache.set(url, promise);
  return promise;
}

export function prefetchModule(moduleId) {
  if (!moduleId || !/^[a-z0-9][a-z0-9-]{0,47}$/.test(moduleId)) return;
  void fetchJson(`data/modules/${moduleId}.json`).catch(() => {});
}

export function computeFreshness(mod) {
  if (!mod.hasUi) return { state: "na", label: "无 UI 模块" };
  const snapCount = Array.isArray(mod.snapshots) ? mod.snapshots.length : (mod.snapshotCount || 0);
  if (snapCount === 0) return { state: "missing", label: "UI 截图待采集" };
  if (mod.screenshotStale) return { state: "stale", label: "UI 截图滞后" };
  return { state: "fresh", label: `${snapCount} 组实图` };
}

let sidebarBound = false;
let sidebarLinkMap = new Map();

export function closeMobileSidebar() {
  document.getElementById("sidebar")?.classList.remove("open");
  document.getElementById("sidebar-backdrop")?.classList.remove("open");
}

/**
 * Surgically updates only the `.active` class in the persistent sidebar without
 * re-rendering or disturbing sidebar scroll position.
 */
export function setActiveNavItem(activeId) {
  for (const [id, linkEl] of sidebarLinkMap.entries()) {
    linkEl.classList.toggle("active", id === activeId);
  }
}

export async function mountSidebarOnce(initialActiveId) {
  const sidebarEl = document.getElementById("sidebar");
  const backdropEl = document.getElementById("sidebar-backdrop");
  const menuBtn = document.getElementById("mobile-menu-btn");

  if (!sidebarBound) {
    sidebarBound = true;
    menuBtn?.addEventListener("click", () => {
      sidebarEl?.classList.toggle("open");
      backdropEl?.classList.toggle("open");
    });
    backdropEl?.addEventListener("click", closeMobileSidebar);
  }

  let registry;
  let overview = null;
  try {
    registry = await fetchJson("data/registry.json");
  } catch (err) {
    if (sidebarEl) {
      sidebarEl.replaceChildren(el("div", { class: "empty-state" }, `导航加载失败：${err?.message || "未知错误"}`));
    }
    return null;
  }
  try {
    overview = await fetchJson("data/overview.json");
  } catch {
    overview = null;
  }

  const statusById = new Map();
  if (overview?.modules) {
    for (const m of overview.modules) statusById.set(m.id, m);
  }

  if (!sidebarEl) return { registry, overview };
  sidebarEl.innerHTML = "";
  sidebarLinkMap = new Map();

  const brand = el(
    "a",
    { class: "brand", href: resolveSitePath(""), "data-spa-nav": "overview" },
    el("div", { class: "brand-mark" }, "PF"),
    el(
      "div",
      {},
      el("div", { class: "brand-title" }, registry.projectName || "PocketFun 验收大盘"),
      el("div", { class: "brand-sub" }, "全模块进度与 UI 视觉看板"),
    ),
  );
  sidebarEl.append(brand);

  const overviewLink = el(
    "a",
    {
      class: `nav-link${initialActiveId === "overview" ? " active" : ""}`,
      href: resolveSitePath(""),
      "data-spa-nav": "overview",
    },
    el("span", { class: "nav-link-left" }, el("span", { class: "status-dot accepted" }), el("span", { class: "nav-link-label" }, "项目总览 Dashboard")),
    overview?.summary ? el("span", { class: "nav-pill ok" }, `${overview.summary.overallProgress}%`) : null,
  );
  sidebarLinkMap.set("overview", overviewLink);
  sidebarEl.append(el("div", { class: "nav-section" }, el("ul", { class: "nav-list" }, el("li", {}, overviewLink))));

  const groups = new Map();
  for (const mod of registry.modules || []) {
    const cat = mod.category || "infra";
    if (!groups.has(cat)) groups.set(cat, []);
    groups.get(cat).push(mod);
  }
  const sortedCats = [...groups.keys()].sort(
    (a, b) => (CATEGORY_META[a]?.order ?? 99) - (CATEGORY_META[b]?.order ?? 99),
  );

  for (const cat of sortedCats) {
    const items = groups.get(cat);
    const list = el("ul", { class: "nav-list" });
    for (const mod of items) {
      const summary = statusById.get(mod.id);
      const st = summary?.status || mod.defaultStatus || "in_progress";
      const pct = typeof summary?.progress === "number" ? summary.progress : null;
      const fresh = summary ? computeFreshness(summary) : null;
      let pill = null;
      if (st === "not_started") {
        pill = el("span", { class: "nav-pill", title: "待启动占坑" }, "未开始");
      } else if (mod.hasUi && fresh && fresh.state === "fresh") {
        pill = el("span", { class: "nav-pill ok", title: fresh.label }, "UI✓");
      } else if (mod.hasUi && fresh && fresh.state !== "fresh") {
        pill = el("span", { class: "nav-pill warn", title: fresh.label }, "待图");
      } else if (pct !== null) {
        pill = el("span", { class: "nav-pill" }, `${pct}%`);
      }

      const link = el(
        "a",
        {
          class: `nav-link${initialActiveId === mod.id ? " active" : ""}`,
          href: resolveSitePath(mod.route),
          "data-spa-module": mod.id,
          onPointerenter: () => prefetchModule(mod.id),
        },
        el(
          "span",
          { class: "nav-link-left" },
          el("span", { class: `status-dot ${st}` }),
          el("span", { class: "nav-link-label" }, mod.shortTitle || mod.title),
        ),
        pill,
      );
      sidebarLinkMap.set(mod.id, link);
      list.append(el("li", {}, link));
    }
    sidebarEl.append(
      el(
        "div",
        { class: "nav-section" },
        el("div", { class: "nav-section-title" }, CATEGORY_META[cat]?.label || cat),
        list,
      ),
    );
  }

  if (!overview || overview.hasVoltwingDemo !== false) {
    const demoList = el(
      "ul",
      { class: "nav-list" },
      el(
        "li",
        {},
        el(
          "a",
          { class: "nav-link", href: resolveSitePath("demos/voltwing/"), target: "_blank", rel: "noopener" },
          el("span", { class: "nav-link-left" }, el("span", { class: "status-dot ready" }), el("span", { class: "nav-link-label" }, "霆翼 Web 在线试玩 ↗")),
        ),
      ),
    );
    sidebarEl.append(
      el("div", { class: "nav-section" }, el("div", { class: "nav-section-title" }, "在线试玩沙箱"), demoList),
    );
  }

  sidebarEl.append(
    el(
      "div",
      { class: "sidebar-footer" },
      el("div", {}, "数据来源：GitHub-hosted CI 自动化产出"),
      overview?.generatedAt ? el("div", {}, `同步时间：${fmtTime(overview.generatedAt)}`) : null,
    ),
  );

  return { registry, overview };
}
