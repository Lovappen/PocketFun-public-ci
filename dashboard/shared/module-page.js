import {
  CATEGORY_META,
  METRIC_SPECS,
  computeFreshness,
  el,
  fetchJson,
  fmtMetricVal,
  fmtTime,
  gradeBadge,
  isFiniteNum,
  isMeasuredMetric,
  resolveSitePath,
  statusBadge,
} from "./nav.js";
import { loadArenaGallery } from "./arena-gallery.js";
import { mountPageStateMatrix } from "./page-state-matrix.js";
import { mountVisualSection } from "./visual-compare.js";

export const SAFE_MODULE_ID_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;

/**
 * Renders a single module acceptance view into `rootEl` without touching
 * the persistent sidebar. Returns `{ title, cleanup }`.
 */
export async function renderModuleView(rawId) {
  const moduleId = SAFE_MODULE_ID_RE.test(rawId || "") ? rawId : "";
  if (!moduleId) {
    return {
      node: el("div", { class: "banner error" }, "未指定有效的模块 ID。"),
      title: "PocketFun 验收大盘",
      cleanup: () => {},
    };
  }

  let mod;
  try {
    mod = await fetchJson(`data/modules/${moduleId}.json`);
  } catch (err) {
    return {
      node: el("div", { class: "banner error" }, `无法加载模块验收数据（${moduleId}）：${err?.message || "未知错误"}`),
      title: `${moduleId} · PocketFun 验收大盘`,
      cleanup: () => {},
    };
  }

  const checklist = Array.isArray(mod.checklist) ? mod.checklist : [];
  const passedChecks = checklist.filter((c) => c.status === "accepted" || c.status === "passed").length;
  const computedProgress = typeof mod.progress === "number" ? mod.progress : (checklist.length ? Math.round((passedChecks / checklist.length) * 100) : 0);
  const fresh = computeFreshness(mod);
  const galleryMeta = mod.actionGallery;
  const arena = moduleId === "arena-3d";
  const freshnessLabel = arena
    ? fresh.state === "missing" ? "跨端截图待采集"
      : fresh.state === "stale" ? "跨端截图与记录来源不同"
        : `${mod.snapshots.length} 组跨端截图`
    : fresh.label;

  const frag = document.createDocumentFragment();
  let visualCleanup = () => {};

  const actions = el("div", { class: "hero-actions" });
  if (galleryMeta) {
    actions.append(el("a", { class: "btn primary", href: "#arena-action-gallery" }, "查看全角色动作图集"));
  }
  if (mod.demoUrl) {
    actions.append(
      el("a", { class: "btn primary", href: resolveSitePath(mod.demoUrl), target: "_blank", rel: "noopener" }, mod.demoLabel || "打开在线试玩 ↗"),
    );
  }
  if (mod.diagUrl) {
    actions.append(
      el("a", { class: "btn", href: resolveSitePath(mod.diagUrl), target: "_blank", rel: "noopener" }, "性能诊断模式 (?perf) ↗"),
    );
  }
  actions.append(el("a", { class: "btn", href: resolveSitePath(""), "data-spa-nav": "overview" }, "← 返回总览"));

  frag.append(
    el(
      "section",
      { class: "page-hero" },
      el(
        "div",
        { class: "hero-top" },
        el(
          "div",
          { class: "hero-title-group" },
          el(
            "div",
            { class: "hero-breadcrumb" },
            el("a", { href: resolveSitePath(""), "data-spa-nav": "overview" }, "PocketFun 验收大盘"),
            " / ",
            el("span", {}, CATEGORY_META[mod.category]?.label || mod.category),
            mod.packageId ? el("code", { style: { marginLeft: "6px" } }, mod.packageId) : null,
          ),
          el(
            "h1",
            { class: "hero-title" },
            mod.title,
            statusBadge(mod.status),
            mod.qaGate ? gradeBadge(mod.qaGate.readinessGrade, `QA ${mod.qaGate.readinessGrade}`) : null,
            mod.hasUi ? el("span", { class: `badge ${fresh.state === "fresh" ? "accepted" : (mod.status === "not_started" ? "muted" : "warn")}` }, mod.status === "not_started" && fresh.state !== "fresh" ? "待启动" : freshnessLabel) : el("span", { class: "badge purple" }, "非 UI 底座模块"),
          ),
          el("p", { class: "hero-desc" }, (arena ? mod.summary || mod.description : mod.description || mod.summary) || ""),
        ),
        actions,
      ),
      el(
        "div",
        { style: { marginTop: "14px", maxWidth: "460px" } },
        el(
          "div",
          { class: "inline-row", style: { justifyContent: "space-between", fontSize: "12px", color: "var(--muted)", marginBottom: "5px" } },
          el("span", {}, `模块验收进度（${passedChecks}/${checklist.length} 项通过）`),
          el("strong", { style: { color: "var(--text)" } }, `${computedProgress}%`),
        ),
        el("div", { class: "progress-track" }, el("div", { class: `progress-fill${mod.status === "blocked" ? " danger" : ""}`, style: { width: `${computedProgress}%` } })),
      ),
      el(
        "div",
        { class: "hero-meta-row" },
        el("span", {}, "所属批次：", el("strong", {}, mod.batchLabel || mod.batch || "—")),
        el("span", {}, arena ? "工作台记录提交：" : "最近提交：", el("code", {}, mod.latestCommit || "—")),
        el("span", {}, arena ? "工作台记录 CI：" : "最近 CI Run：", el("code", {}, mod.latestRunId || "—")),
        el("span", {}, arena ? "工作台记录更新：" : "更新时间：", el("strong", {}, fmtTime(mod.updatedAt))),
      ),
    ),
  );

  let gallery;
  if (moduleId === "arena-3d") {
    try {
      gallery = await loadArenaGallery();
      if (gallery) {
        actions.prepend(el("button", { type: "button", class: "btn primary",
          onClick: () => gallery.openViewer() }, "打开实时 3D"));
        frag.append(gallery.node);
      }
    } catch {
      frag.append(el("p", { class: "banner error", role: "status" }, "动作图集暂时无法加载。"));
    }
  }

  if (mod.banner) {
    frag.append(el("div", { class: "banner info", role: "status" }, mod.banner));
  }
  if (!arena && mod.hasUi && fresh.state !== "fresh") {
    if (mod.status === "not_started") {
      frag.append(
        el(
          "div",
          { class: "banner info", role: "status" },
          "该模块当前为迁移占位（未开始）。启动开发并接入自动探索 / 跨平台矩阵 CI 后，各端 UI 截图与性能指标将自动同步至此页面。",
        ),
      );
    } else {
      frag.append(
        el(
          "div",
          { class: "banner", role: "status" },
          fresh.state === "missing"
            ? "⚠️ 当前模块包含 UI，但尚未同步最新自动化截图。请触发 `Explore App UI & Publish` 或对应平台矩阵工作流上传实图。"
            : "⚠️ 当前 UI 截图的提交版本落后于最新进度记录，建议重新运行自动探索工作流刷新截图。",
        ),
      );
    }
  }

  if (mod.qaGate) {
    const qg = mod.qaGate;
    const hasAudits = qg.auditedScenes > 0;
    const allAudits = (mod.snapshots || []).flatMap((s) => Object.values(s?.sceneAudits || {}));
    const hasEdgeMetrics = hasAudits && (Boolean(mod.exploration?.qaSummary) || allAudits.some((a) => typeof a?.edgeBleedDetected === "boolean"));
    const hasViewportMetrics = hasAudits && (Boolean(mod.exploration?.qaSummary) || allAudits.some((a) => typeof a?.narrowViewportSafe === "boolean"));
    frag.append(
      el(
        "section",
        { class: "section-card qa-gate-card", id: "sec-module-qa-gate" },
        el(
          "div",
          { class: "section-head" },
          el(
            "div",
            { class: "inline-row" },
            el("h2", { class: "section-title" }, "模块 QA 门禁与视觉体检评分"),
            gradeBadge(qg.readinessGrade),
          ),
          el(
            "div",
            { class: "qa-defect-strip" },
            el("span", { class: `badge ${!hasEdgeMetrics ? "muted" : (qg.edgeBleedCount === 0 ? "accepted" : "blocked")}` }, !hasEdgeMetrics ? "转场未检" : (qg.edgeBleedCount === 0 ? "转场无残影" : `转场残影 ${qg.edgeBleedCount}`)),
            el("span", { class: `badge ${!hasViewportMetrics ? "muted" : (qg.narrowOverflowCount === 0 ? "accepted" : "blocked")}` }, !hasViewportMetrics ? "窄屏未检" : (qg.narrowOverflowCount === 0 ? "390px 零溢出" : `窄屏溢出 ${qg.narrowOverflowCount}`)),
            el("span", { class: `badge ${!hasAudits ? "muted" : (qg.dirtyTextCount === 0 ? "accepted" : "blocked")}` }, !hasAudits ? "脏文本未检" : (qg.dirtyTextCount === 0 ? "零脏文本" : `脏文本 ${qg.dirtyTextCount}`)),
          ),
        ),
        el(
          "div",
          { class: "kpi-grid", style: { marginBottom: "0" } },
          el(
            "div",
            { class: "kpi-card" },
            el("span", { class: "kpi-label" }, "P0 核心状态覆盖"),
            el("div", { class: "kpi-value" }, `${qg.p0CoveragePct}%`),
            el("div", { class: "progress-track" }, el("div", { class: `progress-fill${qg.p0CoveragePct < 80 ? " warn" : ""}`, style: { width: `${qg.p0CoveragePct}%` } })),
            el("span", { class: "kpi-sub" }, `已采 ${qg.p0CapturedCount} / ${qg.p0RequiredCount} · 缺 P0 ${qg.missingP0Count}`),
          ),
          el(
            "div",
            { class: "kpi-card" },
            el("span", { class: "kpi-label" }, "全状态覆盖 / 页面对齐"),
            el("div", { class: "kpi-value" }, `${qg.stateCoveragePct}% / ${qg.pageAlignmentPct}%`),
            el("span", { class: "kpi-sub" }, "状态截图覆盖率 · FunApp 页面对齐率"),
          ),
          el(
            "div",
            { class: "kpi-card" },
            el("span", { class: "kpi-label" }, "视觉 QA 通过率"),
            el("div", { class: "kpi-value" }, typeof qg.visualQaPassRate === "number" ? `${qg.visualQaPassRate}%` : "待实图"),
            el("span", { class: "kpi-sub" }, hasAudits ? `通过 ${qg.passedScenes} / ${qg.auditedScenes} 态` : "首次自动探索后产出"),
          ),
          el(
            "div",
            { class: "kpi-card" },
            el("span", { class: "kpi-label" }, "探索错误计数"),
            el("div", { class: "kpi-value", style: { color: qg.errorCount === 0 ? "var(--green)" : "var(--red)" } }, String(qg.errorCount)),
            el("span", { class: "kpi-sub" }, qg.errorCount === 0 ? "零报错门禁通过" : "请排查控制台/渲染异常"),
          ),
        ),
      ),
    );
  }

  if (mod.exploration) {
    const ex = mod.exploration;
    frag.append(
      el(
        "section",
        { class: "section-card" },
        el(
          "div",
          { class: "section-head" },
          el("h2", { class: "section-title" }, "全界面自动探索与 Layout Doctor 体检"),
          statusBadge(ex.errorCount === 0 ? "passed" : "failed", ex.errorCount === 0 ? "零报错门禁通过" : `${ex.errorCount} 项异常`),
        ),
        el(
          "div",
          { class: "kpi-grid", style: { marginBottom: "0" } },
          el("div", { class: "kpi-card" }, el("span", { class: "kpi-label" }, "自动探索界面/状态数"), el("div", { class: "kpi-value" }, String(ex.statesVisited ?? ex.captureCount ?? 0)), el("span", { class: "kpi-sub" }, `视口：${(ex.viewports || ["390x844"]).join(" / ")}`)),
          el("div", { class: "kpi-card" }, el("span", { class: "kpi-label" }, "自动化交互动作"), el("div", { class: "kpi-value" }, String(ex.actionsExecuted ?? 0)), el("span", { class: "kpi-sub" }, `模式：${ex.engine || "pocket-web-explorer"}`)),
          el("div", { class: "kpi-card" }, el("span", { class: "kpi-label" }, "白屏 / 脏文本 / 控制台错误"), el("div", { class: "kpi-value", style: { color: (ex.errorCount ?? 0) === 0 ? "var(--green)" : "var(--red)" } }, String(ex.errorCount ?? 0)), el("span", { class: "kpi-sub" }, `最近探索：${fmtTime(ex.exploredAt)}`)),
          el("div", { class: "kpi-card" }, el("span", { class: "kpi-label" }, "采集截图数"), el("div", { class: "kpi-value" }, String(ex.captureCount ?? 0)), el("span", { class: "kpi-sub" }, `Run ${ex.runId || "—"}`)),
        ),
      ),
    );
  }

  let matrixCleanup = () => {};
  if (mod.hasUi && mod.pageStateInventory) {
    const matrix = mountPageStateMatrix(mod);
    if (matrix) {
      frag.append(matrix.section);
      matrixCleanup = matrix.cleanup;
    }
  }

  if (mod.hasUi) {
    const visualHost = el("div", {});
    frag.append(
      el(
        "section",
        { class: "section-card", id: "sec-visual" },
        el(
          "div",
          { class: "section-head" },
          el("h2", { class: "section-title" }, "UI 视觉实图与跨端 / 跨版本对比"),
          el("span", { class: "section-sub" }, galleryMeta ? "历史跨端截图 · 各平台的来源与采集时间见对应图片" : "支持全屏画廊、并排对比、卷帘对比与像素级差异分析"),
        ),
        visualHost,
      ),
    );
    visualCleanup = mountVisualSection(visualHost, mod);
  }

  const platforms = Array.isArray(mod.platforms) ? mod.platforms : [];
  if (platforms.length > 0) {
    const tbody = el("tbody", {});
    for (const p of platforms) {
      const snap = (mod.snapshots || []).find((s) => s.id === p.latestSnapshotId) || (mod.snapshots || []).find((s) => s.platform === p.platform);
      const m = snap?.metrics || p.metrics || null;
      const metricSummary = m
        ? METRIC_SPECS.filter((sp) => isFiniteNum(m[sp.key]))
            .slice(0, 4)
            .map((sp) => `${sp.label}: ${isMeasuredMetric(m[sp.key], sp, arena) ? fmtMetricVal(m[sp.key], sp) : "未采集"}`)
            .join(" · ")
        : "—";

      tbody.append(
        el(
          "tr",
          {},
          el("td", {}, el("strong", {}, p.name || p.platform)),
          el("td", {}, statusBadge(p.status || "pending", p.statusLabel)),
          el("td", {}, p.renderer || "—"),
          el("td", { style: { color: "var(--muted)", fontSize: "12px" } }, p.environment || "—"),
          el("td", { class: "mono", style: { fontSize: "12px" } }, p.commit ? p.commit.slice(0, 8) : "—"),
          el("td", { class: "mono", style: { fontSize: "12px" } }, metricSummary),
        ),
      );
    }
    frag.append(
      el(
        "section",
        { class: "section-card" },
        el("div", { class: "section-head" }, el("h2", { class: "section-title" }, "多平台适配与实测矩阵"), el("span", { class: "section-sub" }, `共 ${platforms.length} 个目标端`)),
        el(
          "div",
          { class: "table-wrap" },
          el(
            "table",
            { class: "data-table" },
            el("thead", {}, el("tr", {}, el("th", {}, "平台"), el("th", {}, "状态"), el("th", {}, "后端 / 渲染"), el("th", {}, "测试环境"), el("th", {}, "提交"), el("th", {}, "关键数值指标"))),
            tbody,
          ),
        ),
      ),
    );
  }

  if (Array.isArray(mod.highlights) && mod.highlights.length > 0) {
    const kpiGrid = el("div", { class: "kpi-grid", style: { marginBottom: "0" } });
    for (const h of mod.highlights) {
      kpiGrid.append(
        el(
          "div",
          { class: "kpi-card" },
          el("span", { class: "kpi-label" }, h.label),
          el("div", { class: "kpi-value" }, String(h.value)),
          h.detail ? el("span", { class: "kpi-sub" }, h.detail) : null,
        ),
      );
    }
    frag.append(
      el(
        "section",
        { class: "section-card" },
        el("div", { class: "section-head" }, el("h2", { class: "section-title" }, "核心工程与自动化指标")),
        kpiGrid,
      ),
    );
  }

  if (checklist.length > 0) {
    const tbody = el("tbody", {});
    for (const item of checklist) {
      tbody.append(
        el(
          "tr",
          {},
          el("td", {}, el("strong", {}, item.title)),
          el("td", {}, statusBadge(item.status)),
          el("td", { style: { fontSize: "12px", color: "var(--muted)" } }, item.scope || "—"),
          el("td", { style: { fontSize: "12.5px" } }, item.evidence || "—"),
        ),
      );
    }
    frag.append(
      el(
        "section",
        { class: "section-card" },
        el(
          "div",
          { class: "section-head" },
          el("h2", { class: "section-title" }, "功能验收清单"),
          el("span", { class: "section-sub" }, `${passedChecks} / ${checklist.length} 项已通过`),
        ),
        el(
          "div",
          { class: "table-wrap" },
          el(
            "table",
            { class: "data-table" },
            el("thead", {}, el("tr", {}, el("th", {}, "验收项"), el("th", {}, "状态"), el("th", {}, "覆盖范围"), el("th", {}, "当前证据与完成条件"))),
            tbody,
          ),
        ),
      ),
    );
  }

  if (Array.isArray(mod.blockers) && mod.blockers.length > 0) {
    const list = el("ul", { class: "blocker-list" });
    for (const b of mod.blockers) {
      list.append(el("li", { class: "blocker-item" }, el("span", {}, b)));
    }
    frag.append(
      el(
        "section",
        { class: "section-card" },
        el("div", { class: "section-head" }, el("h2", { class: "section-title" }, "当前阻塞与待补项"), el("span", { class: "badge blocked" }, `${mod.blockers.length} 项`)),
        list,
      ),
    );
  }

  frag.append(
    el("footer", { class: "footer-note" }, mod.notes || "所有验收截图与指标均来自 GitHub-hosted Actions 隔离环境中的合成测试回放，不含私有源码或真实用户数据。"),
  );

  const wrapper = el("div", { class: "module-view" }, frag);
  return {
    node: wrapper,
    title: `${mod.title} · PocketFun 项目验收 Dashboard`,
    shortTitle: mod.title,
    mount() { gallery?.mount(); },
    cleanup() { gallery?.cleanup(); matrixCleanup(); visualCleanup(); },
  };
}
