import {
  CATEGORY_META,
  computeFreshness,
  el,
  fetchJson,
  fmtTime,
  mountSidebar,
  resolveSitePath,
  statusBadge,
} from "./nav.js";

async function initOverview() {
  const rootEl = document.getElementById("dashboard-root");
  const navCtx = await mountSidebar("overview");

  let overview = navCtx?.overview;
  let registry = navCtx?.registry;
  try {
    if (!registry) registry = await fetchJson("data/registry.json");
    if (!overview) overview = await fetchJson("data/overview.json");
  } catch (err) {
    rootEl.replaceChildren(el("div", { class: "banner error" }, `无法加载验收总览数据：${err?.message || "未知错误"}`));
    return;
  }

  const modules = overview.modules || [];
  const summary = overview.summary || {};
  const batches = registry.batches || [];

  const filterState = {
    category: "all",
    stage: "all", // all | active | not_started | attention
  };

  rootEl.innerHTML = "";

  // Hero
  const hero = el(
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
        el("a", { class: "btn primary", href: resolveSitePath("games/arena-3d/") }, "3D 互动场对比"),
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
      el("span", {}, "UI 截图覆盖：", el("strong", {}, `${summary.uiModulesWithShots ?? 0} / ${summary.uiModuleCount ?? 0}`)),
      overview.latestExploration
        ? el("span", {}, "最近自动探索：", el("strong", {}, `${overview.latestExploration.commit?.slice(0, 8) || "—"} · ${overview.latestExploration.captureCount ?? 0} 张截图`))
        : null,
    ),
  );
  rootEl.append(hero);

  // KPI strip
  const kpiGrid = el(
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
    el(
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
  );
  rootEl.append(kpiGrid);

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
    rootEl.append(
      el(
        "section",
        { class: "section-card" },
        el("div", { class: "section-head" }, el("h2", { class: "section-title" }, "按切片交付进度（批次 0 – 3）"), el("span", { class: "section-sub" }, "对齐 PocketFun 建设计划")),
        batchGrid,
      ),
    );
  }

  // Modules Grid with Filters
  const moduleSection = el("section", { class: "section-card" });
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
            filterState.category = val;
            catSeg.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b.dataset.cat === val));
            renderModuleGrid();
          },
        },
        label,
      ),
    );
  }

  const stageSeg = el("div", { class: "seg-group" });
  for (const [stVal, stLabel] of [
    ["all", "全部状态"],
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
            filterState.stage = stVal;
            stageSeg.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b.dataset.stage === stVal));
            renderModuleGrid();
          },
        },
        stLabel,
      ),
    );
  }
  filterBar.append(catSeg, stageSeg);

  const gridContainer = el("div", { class: "module-grid" });
  moduleSection.append(
    el("div", { class: "section-head" }, el("h2", { class: "section-title" }, "各游戏与业务模块验收墙"), filterBar),
    gridContainer,
  );
  rootEl.append(moduleSection);

  function renderModuleGrid() {
    gridContainer.innerHTML = "";
    const filtered = modules.filter((m) => {
      if (filterState.category !== "all" && m.category !== filterState.category) return false;
      if (filterState.stage === "active" && m.status === "not_started") return false;
      if (filterState.stage === "not_started" && m.status !== "not_started") return false;
      if (filterState.stage === "attention") {
        const fresh = computeFreshness(m);
        const needsShot = m.hasUi && m.status !== "not_started" && fresh.state !== "fresh";
        const hasBlocker = m.status === "blocked" || (m.blockerCount || 0) > 0;
        if (!needsShot && !hasBlocker) return false;
      }
      return true;
    });

    if (!filtered.length) {
      gridContainer.append(el("div", { class: "empty-state", style: { gridColumn: "1 / -1" } }, "当前筛选条件下无匹配模块。"));
      return;
    }

    for (const mod of filtered) {
      const fresh = computeFreshness(mod);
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
                  class: `badge ${fresh.state === "fresh" ? "accepted" : (mod.status === "not_started" ? "muted" : "warn")}`,
                  style: { background: "rgba(12,15,22,0.84)" },
                },
                mod.status === "not_started" && fresh.state !== "fresh" ? "待启动" : fresh.label,
              )
            : el("span", { class: "badge purple", style: { background: "rgba(12,15,22,0.84)" } }, "非 UI"),
        ),
      );

      const platRow = el("div", { class: "platform-dots" });
      for (const p of mod.platforms || []) {
        platRow.append(el("span", { class: `plat-chip ${p.status || "pending"}` }, p.name || p.platform));
      }

      const card = el(
        "a",
        { class: "module-card", href: resolveSitePath(mod.route) },
        thumb,
        el(
          "div",
          { class: "module-card-body" },
          el("div", { class: "module-card-head" }, el("div", { class: "module-card-title" }, mod.title), statusBadge(mod.status)),
          el("div", { class: "module-card-summary" }, mod.summary),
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
            el("span", { class: "mono" }, mod.latestCommit ? mod.latestCommit.slice(0, 8) : "待首次同步"),
            el("span", {}, mod.updatedAt ? fmtTime(mod.updatedAt) : "—"),
          ),
        ),
      );
      gridContainer.append(card);
    }
  }
  renderModuleGrid();

  // Blockers Summary
  const allBlockers = [];
  for (const mod of modules) {
    for (const b of mod.blockers || []) {
      allBlockers.push({ moduleTitle: mod.title, route: mod.route, text: b });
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
          el("a", { href: resolveSitePath(item.route) }, "前往模块页 →"),
        ),
      );
    }
    rootEl.append(
      el(
        "section",
        { class: "section-card" },
        el("div", { class: "section-head" }, el("h2", { class: "section-title" }, "待解除阻塞与风险项"), el("span", { class: "badge blocked" }, `${allBlockers.length} 项`)),
        list,
      ),
    );
  }

  rootEl.append(
    el(
      "footer",
      { class: "footer-note" },
      "本 Dashboard 托管于公开 GitHub Pages，仅展示经白名单校验的脱敏进度、合成账号自动探索 UI 截图与纯数值指标；不含私有源码、凭据或真实用户数据。",
    ),
  );
}

initOverview();
