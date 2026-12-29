import {
  CATEGORY_META,
  computeFreshness,
  el,
  fetchJson,
  fmtTime,
  gradeBadge,
  parityBadge,
  prefetchModule,
  resolveSitePath,
  statusBadge,
} from "./nav.js";

let cachedOverviewNode = null;

/**
 * Renders the Overview Dashboard into `rootEl`.
 * - Caches the built DOM subtree in memory so switching back to Overview is 0ms
 *   instant with zero image reload and preserved filter selections.
 * - Category & stage filter buttons ONLY toggle `.hidden` on pre-built cards
 *   instead of destroying and recreating DOM/images.
 */
export async function renderOverviewView({ registry: initReg, overview: initOv } = {}) {
  if (cachedOverviewNode) {
    return { node: cachedOverviewNode, cleanup: () => {} };
  }

  let registry = initReg;
  let overview = initOv;
  try {
    if (!registry) registry = await fetchJson("data/registry.json");
    if (!overview) overview = await fetchJson("data/overview.json");
  } catch (err) {
    return {
      node: el("div", { class: "banner error" }, `无法加载验收总览数据：${err?.message || "未知错误"}`),
      cleanup: () => {},
    };
  }

  const modules = overview.modules || [];
  const summary = overview.summary || {};
  const batches = registry.batches || [];

  const filterState = {
    category: "all",
    stage: "all",
  };

  const wrapper = el("div", { class: "overview-view" });

  const pb = summary.parityBreakdown || {};
  const hasGranularity = typeof summary.totalFunAppPages === "number" && summary.totalFunAppPages > 0;
  const missingP0ModuleCount = modules.filter((m) => (m.missingP0Count || 0) > 0).length;

  // Hero
  wrapper.append(
    el(
      "section",
      { class: "page-hero" },
      el(
        "div",
        { class: "hero-top" },
        el(
          "div",
          { class: "hero-title-group" },
          el("div", { class: "hero-breadcrumb" }, "PocketFun · 全项目验收中心"),
          el("h1", { class: "hero-title" }, registry.projectTitle || "PocketFun 项目验收 Dashboard", statusBadge("in_progress", `总进度 ${summary.overallProgress ?? 0}%`)),
          el("p", { class: "hero-desc" }, registry.description || "按游戏与业务功能切割独立验收页面，同步自动化测试、全界面探索 UI 截图与跨平台性能指标。"),
        ),
        el(
          "div",
          { class: "hero-actions" },
          el("a", { class: "btn primary", href: resolveSitePath("games/arena-3d/"), "data-spa-module": "arena-3d" }, "3D 互动场对比"),
          overview.hasVoltwingDemo !== false
            ? el("a", { class: "btn", href: resolveSitePath("demos/voltwing/"), target: "_blank", rel: "noopener" }, "霆翼在线试玩 ↗")
            : null,
        ),
      ),
      el(
        "div",
        { class: "hero-meta-row" },
        el("span", {}, "汇总时间：", el("strong", {}, fmtTime(overview.generatedAt))),
        el("span", {}, "覆盖模块：", el("strong", {}, `${modules.length} 个（游戏 ${summary.gameCount ?? 0} · 业务 ${summary.businessCount ?? 0}）`)),
        hasGranularity
          ? el("span", {}, "页面对齐：", el("strong", {}, `${summary.totalPocketFunPages ?? 0} / ${summary.totalFunAppPages ?? 0} (${summary.pageAlignmentPct ?? 0}%)`))
          : null,
        hasGranularity
          ? el("span", {}, "状态截图覆盖：", el("strong", {}, `${summary.totalCapturedStates ?? 0} / ${summary.totalRequiredStates ?? 0} (${summary.stateCoveragePct ?? 0}%)`))
          : el("span", {}, "UI 截图覆盖：", el("strong", {}, `${summary.uiModulesWithShots ?? 0} / ${summary.uiModuleCount ?? 0}`)),
        overview.latestExploration
          ? el("span", {}, "最近自动探索：", el("strong", {}, `${overview.latestExploration.commit?.slice(0, 8) || "—"} · ${overview.latestExploration.captureCount ?? 0} 张截图`))
          : null,
      ),
    ),
  );

  // KPI strip
  wrapper.append(
    el(
      "section",
      { class: "kpi-grid" },
      el(
        "div",
        { class: "kpi-card" },
        el("span", { class: "kpi-label" }, "项目整体完成度"),
        el("div", { class: "kpi-value" }, `${summary.overallProgress ?? 0}%`),
        el("div", { class: "progress-track" }, el("div", { class: "progress-fill", style: { width: `${summary.overallProgress ?? 0}%` } })),
        el("span", { class: "kpi-sub" }, `已验收 ${summary.acceptedCount ?? 0} · 待验 ${summary.readyForQaCount ?? 0} · 开发中 ${summary.inProgressCount ?? 0} · 待启动 ${summary.notStartedCount ?? 0}`),
      ),
      hasGranularity
        ? el(
            "div",
            { class: "kpi-card" },
            el("span", { class: "kpi-label" }, "页面对齐（PocketFun / FunApp）"),
            el("div", { class: "kpi-value" }, `${summary.totalPocketFunPages ?? 0} / ${summary.totalFunAppPages ?? 0}`),
            el("div", { class: "progress-track" }, el("div", { class: `progress-fill${(summary.pageAlignmentPct ?? 0) < 80 ? " warn" : ""}`, style: { width: `${summary.pageAlignmentPct ?? 0}%` } })),
            el("span", { class: "kpi-sub" }, `已对齐 ${pb.aligned ?? 0} · 部分对齐 ${pb.partial ?? 0} · 线框 ${pb.wireframe ?? 0}`),
          )
        : null,
      hasGranularity
        ? el(
            "div",
            { class: "kpi-card" },
            el("span", { class: "kpi-label" }, "状态截图覆盖"),
            el("div", { class: "kpi-value" }, `${summary.totalCapturedStates ?? 0} / ${summary.totalRequiredStates ?? 0}`),
            el("div", { class: "progress-track" }, el("div", { class: `progress-fill${(summary.totalMissingP0States ?? 0) > 0 ? " warn" : ""}`, style: { width: `${summary.stateCoveragePct ?? 0}%` } })),
            el("span", { class: "kpi-sub" }, `缺图 ${summary.totalMissingStates ?? 0}（含 P0 缺口 ${summary.totalMissingP0States ?? 0}）· 托管 ${summary.totalScreenshots ?? 0} 张`),
          )
        : el(
            "div",
            { class: "kpi-card" },
            el("span", { class: "kpi-label" }, "UI 截图实证覆盖"),
            el("div", { class: "kpi-value" }, `${summary.uiModulesWithShots ?? 0} / ${summary.uiModuleCount ?? 0}`),
            el("div", { class: "progress-track" }, el("div", { class: `progress-fill${(summary.uiModulesWithShots ?? 0) < (summary.uiModuleCount ?? 0) ? " warn" : ""}`, style: { width: `${summary.uiModuleCount ? Math.round((summary.uiModulesWithShots / summary.uiModuleCount) * 100) : 100}%` } })),
            el("span", { class: "kpi-sub" }, `累计托管脱敏截图 ${summary.totalScreenshots ?? 0} 张`),
          ),
      el(
        "div",
        { class: "kpi-card" },
        el("span", { class: "kpi-label" }, "验收条目通过率"),
        el("div", { class: "kpi-value" }, `${summary.checklistPassed ?? 0} / ${summary.checklistTotal ?? 0}`),
        el("div", { class: "progress-track" }, el("div", { class: "progress-fill", style: { width: `${summary.checklistTotal ? Math.round((summary.checklistPassed / summary.checklistTotal) * 100) : 0}%` } })),
        el("span", { class: "kpi-sub" }, "按模块验收清单自动聚合"),
      ),
      el(
        "div",
        { class: "kpi-card" },
        el("span", { class: "kpi-label" }, "当前阻塞项"),
        el("div", { class: "kpi-value", style: { color: (summary.blockerCount ?? 0) > 0 ? "var(--red)" : "var(--green)" } }, String(summary.blockerCount ?? 0)),
        el("span", { class: "kpi-sub" }, (summary.blockerCount ?? 0) > 0 ? "点击下方阻塞清单直达责任模块" : "当前无未关闭阻断项"),
      ),
    ),
  );

  // QA Gate Summary Card & Missing P0 Gap Report (incremental toggle, zero DOM rebuild)
  const qaGate = overview.qaGate;
  if (qaGate && typeof qaGate === "object") {
    const gb = qaGate.gradeBreakdown || { A: 0, B: 0, C: 0, D: 0 };
    const totalDefects = (qaGate.edgeBleedCount || 0) + (qaGate.dirtyTextCount || 0) + (qaGate.narrowOverflowCount || 0);
    const failedScenes = qaGate.failedScenes || 0;
    const qaClean = totalDefects === 0 && failedScenes === 0;
    const routeByModId = new Map(modules.map((m) => [m.id, m.route]));
    const missingP0List = Array.isArray(qaGate.missingP0Report) ? qaGate.missingP0Report : [];

    const qaHeadBadges = el(
      "div",
      { class: "inline-row" },
      gradeBadge(qaGate.readinessGrade),
      qaGate.auditedScenes > 0
        ? el(
            "span",
            { class: `badge ${qaClean ? "accepted" : "blocked"}` },
            qaClean
              ? `视觉 QA 零缺陷 (${qaGate.auditedScenes} 态)`
              : (totalDefects > 0 ? `视觉缺陷 ${totalDefects} 项` : `异常帧 ${failedScenes} 态`),
          )
        : el("span", { class: "badge muted" }, "待实图视觉体检"),
    );

    const qaMetricsGrid = el(
      "div",
      { class: "kpi-grid", style: { marginBottom: "14px" } },
      el(
        "div",
        { class: "kpi-card" },
        el("span", { class: "kpi-label" }, "P0 核心状态覆盖率"),
        el("div", { class: "kpi-value" }, `${qaGate.p0CoveragePct ?? 0}%`),
        el("div", { class: "progress-track" }, el("div", { class: `progress-fill${(qaGate.p0CoveragePct ?? 0) < 80 ? " warn" : ""}`, style: { width: `${qaGate.p0CoveragePct ?? 0}%` } })),
        el("span", { class: "kpi-sub" }, `已采 ${qaGate.p0CapturedCount ?? 0} / ${qaGate.p0RequiredCount ?? 0} · 剩余 P0 缺口 ${qaGate.missingP0Count ?? 0}`),
      ),
      el(
        "div",
        { class: "kpi-card" },
        el("span", { class: "kpi-label" }, "FunApp 对齐就绪度分布"),
        el("div", { class: "kpi-value" }, `A:${gb.A ?? 0} · B:${gb.B ?? 0}`),
        el("div", { class: "inline-row", style: { marginTop: "2px" } }, gradeBadge("A", `A ${gb.A ?? 0}`), gradeBadge("B", `B ${gb.B ?? 0}`), gradeBadge("C", `C ${gb.C ?? 0}`), gradeBadge("D", `D ${gb.D ?? 0}`)),
        el("span", { class: "kpi-sub" }, `页面对齐率 ${qaGate.pageAlignmentPct ?? 0}% · 全状态 ${qaGate.stateCoveragePct ?? 0}%`),
      ),
      el(
        "div",
        { class: "kpi-card" },
        el("span", { class: "kpi-label" }, "视觉与窄屏 QA 通过率"),
        el("div", { class: "kpi-value" }, typeof qaGate.visualQaPassRate === "number" ? `${qaGate.visualQaPassRate}%` : "待采集"),
        typeof qaGate.visualQaPassRate === "number"
          ? el("div", { class: "progress-track" }, el("div", { class: `progress-fill${qaGate.visualQaPassRate < 95 ? " warn" : ""}`, style: { width: `${qaGate.visualQaPassRate}%` } }))
          : null,
        el("span", { class: "kpi-sub" }, qaGate.auditedScenes > 0 ? `已检 ${qaGate.passedScenes}/${qaGate.auditedScenes} 态` : "挂载动态探索包后自动计算"),
      ),
      el(
        "div",
        { class: "kpi-card" },
        el("span", { class: "kpi-label" }, "自动化布局与动效体检项"),
        el(
          "div",
          { class: "qa-defect-strip" },
          el("span", { class: `badge ${(qaGate.edgeBleedCount || 0) === 0 ? (qaGate.auditedScenes > 0 ? "accepted" : "muted") : "blocked"}` }, `转场残影 ${qaGate.edgeBleedCount ?? 0}`),
          el("span", { class: `badge ${(qaGate.dirtyTextCount || 0) === 0 ? (qaGate.auditedScenes > 0 ? "accepted" : "muted") : "blocked"}` }, `脏文本 ${qaGate.dirtyTextCount ?? 0}`),
          el("span", { class: `badge ${(qaGate.narrowOverflowCount || 0) === 0 ? (qaGate.auditedScenes > 0 ? "accepted" : "muted") : "blocked"}` }, `390px 溢出 ${qaGate.narrowOverflowCount ?? 0}`),
        ),
        el("span", { class: "kpi-sub" }, `探索报错计数：${qaGate.errorCount ?? 0}`),
      ),
    );

    let p0ReportBlock = null;
    if (missingP0List.length > 0) {
      const PREVIEW_LIMIT = 12;
      let expanded = false;
      const rows = [];
      const listEl = el("div", { class: "qa-missing-p0-list" });
      for (let i = 0; i < missingP0List.length; i++) {
        const item = missingP0List[i];
        const modRoute = routeByModId.get(item.moduleId);
        const row = el(
          "div",
          {
            class: "qa-missing-p0-row",
            style: i >= PREVIEW_LIMIT ? { display: "none" } : null,
          },
          el(
            "div",
            { class: "qa-missing-p0-main" },
            modRoute
              ? el(
                  "a",
                  {
                    class: "qa-missing-p0-mod",
                    href: resolveSitePath(modRoute),
                    "data-spa-module": item.moduleId,
                    onPointerenter: () => prefetchModule(item.moduleId),
                  },
                  item.moduleName,
                )
              : el("strong", { class: "qa-missing-p0-mod" }, item.moduleName),
            el("span", { class: "qa-missing-p0-sep" }, "/"),
            el("span", { class: "qa-missing-p0-page" }, item.pageName),
            el("span", { class: "qa-missing-p0-label" }, `· ${item.label}`),
          ),
          el("code", { class: "psm-target-code" }, item.stateKey),
        );
        rows.push(row);
        listEl.append(row);
      }

      const toggleBtn =
        missingP0List.length > PREVIEW_LIMIT
          ? el(
              "button",
              {
                type: "button",
                class: "btn sm",
                onClick: () => {
                  expanded = !expanded;
                  for (let i = PREVIEW_LIMIT; i < rows.length; i++) {
                    rows[i].style.display = expanded ? "" : "none";
                  }
                  toggleBtn.textContent = expanded
                    ? `收起至前 ${PREVIEW_LIMIT} 项`
                    : `展开全部 ${missingP0List.length} 项 P0 缺口`;
                },
              },
              `展开全部 ${missingP0List.length} 项 P0 缺口`,
            )
          : null;

      p0ReportBlock = el(
        "div",
        { class: "qa-p0-panel" },
        el(
          "div",
          { class: "section-head", style: { marginBottom: "10px" } },
          el(
            "div",
            { class: "inline-row" },
            el("strong", { style: { fontSize: "13.5px" } }, "优先待补 P0 缺口清单（按核心 Tab → 业务 → 游戏排序）"),
            el("span", { class: "badge blocked" }, `${missingP0List.length} 项`),
          ),
          toggleBtn,
        ),
        listEl,
      );
    }

    wrapper.append(
      el(
        "section",
        { class: "section-card qa-gate-card", id: "sec-qa-gate" },
        el("div", { class: "section-head" }, el("h2", { class: "section-title" }, "自动化视觉与 FunApp 对齐 QA 门禁"), qaHeadBadges),
        qaMetricsGrid,
        p0ReportBlock,
      ),
    );
  }

  // Batch Roadmap Strip
  if (batches.length > 0) {
    const batchGrid = el("div", { class: "batch-grid" });
    for (const batch of batches) {
      const bMods = modules.filter((m) => m.batch === batch.id);
      const avg = bMods.length ? Math.round(bMods.reduce((a, b) => a + (b.progress || 0), 0) / bMods.length) : 0;
      batchGrid.append(
        el(
          "div",
          { class: "batch-card" },
          el("div", { class: "batch-head" }, el("span", {}, batch.title), el("span", { class: "badge info" }, `${avg}%`)),
          el("div", { class: "progress-track" }, el("div", { class: "progress-fill", style: { width: `${avg}%` } })),
          el("div", { class: "batch-desc" }, batch.summary),
        ),
      );
    }
    wrapper.append(
      el(
        "section",
        { class: "section-card" },
        el("div", { class: "section-head" }, el("h2", { class: "section-title" }, "按切片交付进度（批次 0 – 3）"), el("span", { class: "section-sub" }, "对齐 PocketFun 建设计划")),
        batchGrid,
      ),
    );
  }

  // Modules Grid (built ONCE; filter toggles hidden class only!)
  const filterBar = el("div", { class: "filter-bar" });
  const catSeg = el("div", { class: "seg-group" });
  const catOptions = [
    ["all", `全部 (${modules.length})`],
    ["game", `游戏 (${modules.filter((m) => m.category === "game").length})`],
    ["app-tab", `主应用五 Tab (${modules.filter((m) => m.category === "app-tab").length})`],
    ["feature", `核心业务功能 (${modules.filter((m) => m.category === "feature").length})`],
    ["workspace", `桌面 SyncDo (${modules.filter((m) => m.category === "workspace").length})`],
    ["infra", `底座与认证 (${modules.filter((m) => m.category === "infra").length})`],
  ];
  for (const [val, label] of catOptions) {
    catSeg.append(
      el(
        "button",
        {
          type: "button",
          "data-cat": val,
          class: val === "all" ? "active" : "",
          onClick: () => {
            if (filterState.category === val) return;
            filterState.category = val;
            catSeg.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b.dataset.cat === val));
            applyFilters();
          },
        },
        label,
      ),
    );
  }

  const stageSeg = el("div", { class: "seg-group" });
  for (const [stVal, stLabel] of [
    ["all", "全部状态"],
    ["missing_p0", `缺 P0 状态 (${missingP0ModuleCount})`],
    ["active", "进行中 / 待验"],
    ["not_started", "未开始占坑"],
    ["attention", "缺图 / 阻塞"],
  ]) {
    stageSeg.append(
      el(
        "button",
        {
          type: "button",
          "data-stage": stVal,
          class: stVal === "all" ? "active" : "",
          onClick: () => {
            if (filterState.stage === stVal) return;
            filterState.stage = stVal;
            stageSeg.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b.dataset.stage === stVal));
            applyFilters();
          },
        },
        stLabel,
      ),
    );
  }
  filterBar.append(catSeg, stageSeg);

  const gridContainer = el("div", { class: "module-grid" });
  const emptyBox = el("div", { class: "empty-state", style: { gridColumn: "1 / -1", display: "none" } }, "当前筛选条件下无匹配模块。");
  const cardItems = [];

  for (const mod of modules) {
    const fresh = computeFreshness(mod);
    const gallery = mod.actionGallery;
    const thumb = el("div", { class: "module-thumb" });
    if (mod.previewImage) {
      thumb.append(el("img", { src: resolveSitePath(mod.previewImage), alt: mod.title, loading: "lazy" }));
    } else {
      thumb.append(
        el(
          "div",
          { class: "module-thumb-placeholder" },
          el("strong", {}, mod.status === "not_started" ? "待启动 · 迁移占位" : (mod.hasUi ? "UI 截图待采集" : "工程 / 能力底座模块（无 UI）")),
          el("span", {}, mod.status === "not_started" ? "排期开发中，启动后由自动探索 CI 回传各端 UI 截图" : (mod.hasUi ? "运行自动探索 CI 后将自动展示最新界面预览" : (mod.headlineMetric || "查看自动化测试与覆盖矩阵 →"))),
        ),
      );
    }

    thumb.append(
      el(
        "div",
        { class: "module-thumb-badges" },
        el("span", { class: "badge muted", style: { background: "rgba(12,15,22,0.82)" } }, CATEGORY_META[mod.category]?.label || mod.category),
        mod.hasUi
          ? el(
              "span",
              {
                class: `badge ${(gallery || fresh.state === "fresh") ? "accepted" : (mod.status === "not_started" ? "muted" : "warn")}`,
                style: { background: "rgba(12,15,22,0.84)" },
              },
              gallery ? "动作图集" : (mod.status === "not_started" && fresh.state !== "fresh" ? "待启动" : fresh.label),
            )
          : el("span", { class: "badge purple", style: { background: "rgba(12,15,22,0.84)" } }, "非 UI"),
      ),
    );

    const platRow = el("div", { class: "platform-dots" });
    for (const p of mod.platforms || []) {
      platRow.append(el("span", { class: `plat-chip ${p.status || "pending"}` }, p.name || p.platform));
    }

    const hasModGranularity = mod.hasUi && typeof mod.requiredStateCount === "number";
    const modQa = mod.qaGate;
    const granularityRow = hasModGranularity
      ? el(
          "div",
          { class: "module-granularity-row" },
          modQa ? gradeBadge(modQa.readinessGrade, `QA ${modQa.readinessGrade}`) : null,
          el("span", { class: "granularity-chip" }, `页面 ${mod.pocketfunPageCount}/${mod.funappPageCount}`),
          el(
            "span",
            { class: `granularity-chip${mod.missingStateCount === 0 ? " ok" : (mod.missingP0Count > 0 ? " warn" : "")}` },
            `状态 ${mod.capturedStateCount}/${mod.requiredStateCount}`,
          ),
          modQa && modQa.auditedScenes > 0
            ? el(
                "span",
                { class: `granularity-chip${modQa.visualQaPassRate === 100 ? " ok" : " warn"}` },
                `视觉 ${modQa.visualQaPassRate}%`,
              )
            : null,
          parityBadge(mod.uiParityStatus),
        )
      : null;

    const card = el(
      "a",
      {
        class: "module-card",
        href: resolveSitePath(gallery ? mod.route + "#arena-action-gallery" : mod.route),
        "data-spa-module": mod.id,
        "data-arena-gallery": gallery ? "true" : null,
        onPointerenter: () => prefetchModule(mod.id),
      },
      thumb,
      el(
        "div",
        { class: "module-card-body" },
        el("div", { class: "module-card-head" }, el("div", { class: "module-card-title" }, mod.title), statusBadge(mod.status)),
        el("div", { class: "module-card-summary" }, mod.summary),
        gallery ? el("p", {}, `动作图集 · ${gallery.imageCount} 张截图 · ${gallery.videoCount} 段视频`) : null,
        granularityRow,
        el(
          "div",
          {},
          el("div", { class: "inline-row", style: { justifyContent: "space-between", fontSize: "11.5px", color: "var(--muted)", marginBottom: "4px" } }, el("span", {}, `验收项 ${mod.checklistPassed ?? 0}/${mod.checklistTotal ?? 0}`), el("strong", { style: { color: "var(--text)" } }, `${mod.progress ?? 0}%`)),
          el("div", { class: "progress-track" }, el("div", { class: `progress-fill${mod.status === "blocked" ? " danger" : ""}`, style: { width: `${mod.progress ?? 0}%` } })),
        ),
        platRow,
        el(
          "div",
          { class: "module-card-foot" },
          el("span", { class: "mono", title: gallery?.sourceSha }, gallery ? gallery.sourceSha.slice(0, 12) : (mod.latestCommit ? mod.latestCommit.slice(0, 8) : "待首次同步")),
          el("span", {}, gallery ? fmtTime(gallery.capturedAt) : (mod.updatedAt ? fmtTime(mod.updatedAt) : "—")),
        ),
      ),
    );
    gridContainer.append(card);
    cardItems.push({ card, mod, fresh });
  }
  gridContainer.append(emptyBox);

  function applyFilters() {
    let visible = 0;
    for (const { card, mod, fresh } of cardItems) {
      let show = true;
      if (filterState.category !== "all" && mod.category !== filterState.category) show = false;
      if (show && filterState.stage === "missing_p0" && !(mod.missingP0Count > 0)) show = false;
      if (show && filterState.stage === "active" && mod.status === "not_started") show = false;
      if (show && filterState.stage === "not_started" && mod.status !== "not_started") show = false;
      if (show && filterState.stage === "attention") {
        const needsShot = mod.hasUi && !mod.actionGallery && mod.status !== "not_started" && (fresh.state !== "fresh" || (mod.missingP0Count || 0) > 0);
        const hasBlocker = mod.status === "blocked" || (mod.blockerCount || 0) > 0;
        if (!needsShot && !hasBlocker) show = false;
      }
      card.style.display = show ? "" : "none";
      if (show) visible++;
    }
    emptyBox.style.display = visible === 0 ? "" : "none";
  }

  wrapper.append(
    el(
      "section",
      { class: "section-card" },
      el("div", { class: "section-head" }, el("h2", { class: "section-title" }, "各游戏与业务模块验收墙"), filterBar),
      gridContainer,
    ),
  );

  // Blockers Summary
  const allBlockers = [];
  for (const mod of modules) {
    for (const b of mod.blockers || []) {
      allBlockers.push({ moduleId: mod.id, moduleTitle: mod.title, route: mod.route, text: b });
    }
  }
  if (allBlockers.length > 0) {
    const list = el("ul", { class: "blocker-list" });
    for (const item of allBlockers) {
      list.append(
        el(
          "li",
          { class: "blocker-item" },
          el("span", {}, el("strong", {}, `[${item.moduleTitle}] `), item.text),
          el("a", { href: resolveSitePath(item.route), "data-spa-module": item.moduleId }, "前往模块页 →"),
        ),
      );
    }
    wrapper.append(
      el(
        "section",
        { class: "section-card" },
        el("div", { class: "section-head" }, el("h2", { class: "section-title" }, "待解除阻塞与风险项"), el("span", { class: "badge blocked" }, `${allBlockers.length} 项`)),
        list,
      ),
    );
  }

  wrapper.append(
    el(
      "footer",
      { class: "footer-note" },
      "本 Dashboard 托管于公开 GitHub Pages，仅展示经白名单校验的脱敏进度、合成账号自动探索 UI 截图与纯数值指标；不含私有源码、凭据或真实用户数据。",
    ),
  );

  cachedOverviewNode = wrapper;
  return { node: wrapper, cleanup: () => {} };
}
