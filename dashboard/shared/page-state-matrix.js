import {
  PAGE_KIND_META,
  el,
  fmtTime,
  parityBadge,
  resolveSitePath,
  statusBadge,
} from "./nav.js";

function resolveAnimationGate(mod) {
  const ex = mod.exploration;
  if (ex && typeof ex.errorCount === "number") {
    return ex.errorCount === 0
      ? { status: "passed", label: "零报错门禁通过", detail: `自动探索 ${ex.statesVisited ?? ex.captureCount ?? 0} 态 · 0 异常` }
      : { status: "failed", label: `${ex.errorCount} 项探索异常`, detail: `Run ${ex.runId || "—"}` };
  }
  const checklist = Array.isArray(mod.checklist) ? mod.checklist : [];
  const motionItem = checklist.find((c) => /动效|转场|Motion|Layout/i.test(`${c.title || ""} ${c.scope || ""}`));
  if (motionItem) {
    const ok = motionItem.status === "passed" || motionItem.status === "accepted";
    return {
      status: ok ? "passed" : motionItem.status || "in_progress",
      label: ok ? "动效清单通过" : "动效待验证",
      detail: motionItem.scope || "Motion / Layout",
    };
  }
  return { status: "pending", label: "待探索门禁", detail: "接入全状态自动探索后更新" };
}

/**
 * Builds the Page x State Screenshot Matrix section for a UI module.
 * - Minimal partial DOM refresh: clicking filter tabs only toggles `display`
 *   on existing cards/pills; clicking a state pill only patches the single
 *   pre-created preview panel inside that page card in-place.
 */
export function mountPageStateMatrix(mod) {
  const psi = mod?.pageStateInventory;
  if (!psi || !Array.isArray(psi.pages) || psi.pages.length === 0) {
    return null;
  }

  const gate = resolveAnimationGate(mod);
  let activeFilter = "all";

  // Pre-index per-state scene audits from snapshots for incremental in-place badge updates
  const auditByStateKey = new Map();
  for (const snap of mod.snapshots || []) {
    if (!snap?.sceneAudits || typeof snap.sceneAudits !== "object") continue;
    for (const [k, a] of Object.entries(snap.sceneAudits)) {
      if (!auditByStateKey.has(k) && a && typeof a === "object") {
        auditByStateKey.set(k, a);
      }
    }
  }

  // Single lightweight native <dialog> lightbox scoped to this section
  const lbImg = el("img", { alt: "" });
  const lbTitle = el("strong", {});
  const lbSub = el("span", { class: "mono", style: { fontSize: "12px", color: "var(--muted)" } });
  const lbDialog = el(
    "dialog",
    {
      class: "psm-lightbox",
      onClick: (e) => {
        if (e.target === lbDialog) lbDialog.close();
      },
    },
    el(
      "div",
      { class: "psm-lightbox-head" },
      el("div", { class: "psm-lightbox-titles" }, lbTitle, lbSub),
      el("button", { type: "button", class: "btn sm", onClick: () => lbDialog.close() }, "关闭 ✕"),
    ),
    el("div", { class: "psm-lightbox-body" }, lbImg),
  );

  function openLightbox(st, pageTitle) {
    if (!st?.image) return;
    lbImg.src = resolveSitePath(st.image);
    lbImg.alt = `${pageTitle} · ${st.label}`;
    lbTitle.textContent = `${pageTitle} · ${st.label}`;
    lbSub.textContent = `${st.stateKey}${st.commit ? ` · ${st.commit.slice(0, 8)}` : ""}${st.capturedAt ? ` · ${fmtTime(st.capturedAt)}` : ""}`;
    if (typeof lbDialog.showModal === "function") {
      if (!lbDialog.open) lbDialog.showModal();
    } else {
      lbDialog.setAttribute("open", "");
    }
  }

  const filterBar = el("div", { class: "seg-group" });
  const filterOptions = [
    ["all", `全部状态 (${psi.requiredStateCount})`],
    ["missing", `仅缺图 (${psi.missingStateCount})`],
    ["missing_p0", `仅 P0 缺口 (${psi.missingP0Count})`],
    ["captured", `已采集 (${psi.capturedStateCount})`],
  ];

  const pageEntries = [];
  const grid = el("div", { class: "psm-grid" });
  const emptyNotice = el(
    "div",
    { class: "empty-state", style: { gridColumn: "1 / -1", display: "none" } },
    "当前筛选条件下无匹配页面或状态。",
  );

  for (const page of psi.pages) {
    const states = Array.isArray(page.states) ? page.states : [];
    const defaultState = states.find((s) => s.image) || states[0] || null;
    let selectedStateKey = defaultState ? defaultState.stateKey : null;

    // Pre-built preview panel nodes (patched in-place on pill click — zero rebuild!)
    const captionTitle = el("strong", { class: "psm-preview-title" }, "");
    const priorityBadgeEl = el("span", { class: "badge muted" }, "");
    const stateStatusEl = el("span", { class: "badge muted" }, "");
    const previewImg = el("img", { alt: "", loading: "lazy" });
    const previewImgWrap = el(
      "button",
      {
        type: "button",
        class: "psm-preview-img-wrap",
        title: "点击查看大图",
        onClick: () => {
          const cur = states.find((s) => s.stateKey === selectedStateKey);
          if (cur?.image) openLightbox(cur, page.title);
        },
      },
      previewImg,
    );

    const missingBadgeEl = el("span", { class: "badge blocked" }, "");
    const missingHeadingEl = el("strong", { class: "psm-missing-heading" }, "待采集（缺图）");
    const missingKeyEl = el("code", { class: "psm-missing-key" }, "");
    const missingDescEl = el("span", { class: "psm-missing-desc" }, "");
    const missingPlaceholder = el(
      "div",
      { class: "psm-missing-placeholder" },
      missingBadgeEl,
      missingHeadingEl,
      missingKeyEl,
      missingDescEl,
    );

    const captionMeta = el("div", { class: "psm-preview-meta mono" }, "");
    const auditBleedEl = el("span", { class: "badge muted" }, "");
    const auditViewportEl = el("span", { class: "badge muted" }, "");
    const auditDirtyEl = el("span", { class: "badge muted" }, "");
    const auditStrip = el("div", { class: "psm-audit-row", hidden: "" }, auditBleedEl, auditViewportEl, auditDirtyEl);
    const previewPanel = el(
      "div",
      { class: "psm-preview-panel" },
      el(
        "div",
        { class: "psm-preview-head" },
        captionTitle,
        el("div", { class: "inline-row" }, priorityBadgeEl, stateStatusEl),
      ),
      previewImgWrap,
      missingPlaceholder,
      auditStrip,
      captionMeta,
    );

    const pillRow = el("div", { class: "psm-state-pills" });
    const pillRecords = [];

    function selectState(st) {
      if (!st) return;
      selectedStateKey = st.stateKey;
      for (const rec of pillRecords) {
        const isActive = rec.st.stateKey === st.stateKey;
        rec.btn.classList.toggle("active", isActive);
        rec.btn.setAttribute("aria-pressed", isActive ? "true" : "false");
      }

      captionTitle.textContent = st.label;
      priorityBadgeEl.className = `badge ${st.priority === "p0" ? "blocked" : "info"}`;
      priorityBadgeEl.textContent = st.priority.toUpperCase();

      if (st.image) {
        stateStatusEl.className = "badge accepted";
        stateStatusEl.textContent = "已采集实图";
        const nextSrc = resolveSitePath(st.image);
        if (previewImg.getAttribute("src") !== nextSrc) {
          previewImg.setAttribute("src", nextSrc);
        }
        previewImg.alt = `${page.title} · ${st.label}`;
        previewImgWrap.hidden = false;
        missingPlaceholder.hidden = true;
        const metaParts = [st.stateKey];
        if (st.platform) metaParts.push(st.platform);
        if (st.commit) metaParts.push(st.commit.slice(0, 8));
        if (st.capturedAt) metaParts.push(fmtTime(st.capturedAt));
        captionMeta.textContent = metaParts.join(" · ");
      } else {
        previewImgWrap.hidden = true;
        missingPlaceholder.hidden = false;
        missingKeyEl.textContent = st.stateKey;
        if (st.captured) {
          stateStatusEl.className = "badge info";
          stateStatusEl.textContent = "基线已采集";
          missingBadgeEl.className = "badge info";
          missingBadgeEl.textContent = `${st.priority.toUpperCase()} · 基线已记录`;
          missingHeadingEl.textContent = "基线已采集（动态实图同步后展示）";
          missingDescEl.textContent = `状态「${st.label}」已在自动探索基线中覆盖，挂载 pages-data 实图后自动显示预览。`;
          captionMeta.textContent = `${st.stateKey} · 等待动态实图绑定`;
        } else {
          stateStatusEl.className = `badge ${st.priority === "p0" ? "blocked" : "warn"}`;
          stateStatusEl.textContent = "待采集（缺图）";
          missingBadgeEl.className = `badge ${st.priority === "p0" ? "blocked" : "warn"}`;
          missingBadgeEl.textContent = st.priority === "p0" ? "P0 必补缺口" : "P1 补充状态";
          missingHeadingEl.textContent = "待采集（缺图）";
          missingDescEl.textContent = `该状态尚未纳入自动探索截图流，需在后续全状态探索中补齐「${st.label}」。`;
          captionMeta.textContent = `${st.stateKey} · 目标页面 ${page.funappParityTarget}`;
        }
      }

      const audit = auditByStateKey.get(st.stateKey);
      if (audit) {
        auditStrip.hidden = false;
        if (audit.edgeBleedDetected === true) {
          auditBleedEl.className = "badge blocked";
          auditBleedEl.textContent = "左边缘残影";
        } else if (audit.edgeBleedDetected === false) {
          auditBleedEl.className = "badge accepted";
          auditBleedEl.textContent = "转场平稳";
        } else {
          auditBleedEl.className = "badge muted";
          auditBleedEl.textContent = "转场未测";
        }
        if (audit.narrowViewportSafe === false) {
          auditViewportEl.className = "badge blocked";
          auditViewportEl.textContent = "390px 溢出";
        } else if (audit.narrowViewportSafe === true) {
          auditViewportEl.className = "badge accepted";
          auditViewportEl.textContent = "390px 安全";
        } else {
          auditViewportEl.className = "badge muted";
          auditViewportEl.textContent = "视口未测";
        }
        const dirty = Number.isInteger(audit.dirtyCount) ? audit.dirtyCount : 0;
        auditDirtyEl.className = `badge ${dirty > 0 ? "blocked" : "accepted"}`;
        auditDirtyEl.textContent = dirty > 0 ? `脏文本 ${dirty}` : "零脏文本";
      } else {
        auditStrip.hidden = true;
      }
    }

    for (const st of states) {
      const dotCls = st.image ? "accepted" : (st.captured ? "in_progress" : (st.priority === "p0" ? "blocked" : "ready_for_qa"));
      const btn = el(
        "button",
        {
          type: "button",
          class: `psm-pill${st.captured ? " captured" : " missing"}${st.priority === "p0" && !st.captured ? " p0-gap" : ""}`,
          "aria-pressed": "false",
          onClick: () => selectState(st),
        },
        el("span", { class: `status-dot ${dotCls}` }),
        el("span", { class: `psm-prio ${st.priority}` }, st.priority.toUpperCase()),
        el("span", { class: "psm-pill-label" }, st.label),
      );
      pillRow.append(btn);
      pillRecords.push({ st, btn });
    }

    if (defaultState) selectState(defaultState);

    const kindMeta = PAGE_KIND_META[page.kind] || { label: page.kind };
    const ratioCls = page.capturedStateCount === page.requiredStateCount
      ? "accepted"
      : (page.missingP0Count > 0 ? "blocked" : "warn");

    const card = el(
      "article",
      { class: "psm-page-card" },
      el(
        "div",
        { class: "psm-page-head" },
        el(
          "div",
          { class: "psm-page-title-group" },
          el("h3", { class: "psm-page-title" }, page.title),
          el(
            "div",
            { class: "psm-page-tags" },
            el("span", { class: "badge muted" }, kindMeta.label),
            el("code", { class: "psm-target-code" }, page.funappParityTarget),
          ),
        ),
        el("span", { class: `badge ${ratioCls}` }, `${page.capturedStateCount} / ${page.requiredStateCount}`),
      ),
      pillRow,
      previewPanel,
    );

    grid.append(card);
    pageEntries.push({
      card,
      page,
      pillRecords,
      getSelectedKey: () => selectedStateKey,
      selectState,
    });
  }
  grid.append(emptyNotice);

  function matchesFilter(st, filter) {
    if (filter === "missing") return !st.captured;
    if (filter === "missing_p0") return !st.captured && st.priority === "p0";
    if (filter === "captured") return st.captured;
    return true;
  }

  function applyMatrixFilter() {
    let visibleCards = 0;
    for (const entry of pageEntries) {
      let firstVisibleSt = null;
      let selectedVisible = false;
      const curKey = entry.getSelectedKey();

      for (const rec of entry.pillRecords) {
        const show = matchesFilter(rec.st, activeFilter);
        rec.btn.style.display = show ? "" : "none";
        if (show) {
          if (!firstVisibleSt) firstVisibleSt = rec.st;
          if (rec.st.stateKey === curKey) selectedVisible = true;
        }
      }

      const cardVisible = Boolean(firstVisibleSt);
      entry.card.style.display = cardVisible ? "" : "none";
      if (cardVisible) {
        visibleCards++;
        if (!selectedVisible) {
          entry.selectState(firstVisibleSt);
        }
      }
    }
    emptyNotice.style.display = visibleCards === 0 ? "" : "none";
  }

  for (const [val, label] of filterOptions) {
    filterBar.append(
      el(
        "button",
        {
          type: "button",
          "data-psm-filter": val,
          class: val === "all" ? "active" : "",
          onClick: () => {
            if (activeFilter === val) return;
            activeFilter = val;
            filterBar.querySelectorAll("button").forEach((b) => {
              b.classList.toggle("active", b.dataset.psmFilter === val);
            });
            applyMatrixFilter();
          },
        },
        label,
      ),
    );
  }

  const summaryStrip = el(
    "div",
    { class: "psm-summary-strip" },
    el(
      "div",
      { class: "kpi-card" },
      el("span", { class: "kpi-label" }, "FunApp 页面对齐"),
      el("div", { class: "kpi-value" }, `${psi.pocketfunPageCount} / ${psi.funappPageCount}`),
      el(
        "div",
        { class: "progress-track" },
        el("div", { class: `progress-fill${psi.pageAlignmentPct < 80 ? " warn" : ""}`, style: { width: `${psi.pageAlignmentPct}%` } }),
      ),
      el("span", { class: "kpi-sub" }, `对齐率 ${psi.pageAlignmentPct}% · 参考模块 ${psi.funappModule}`),
    ),
    el(
      "div",
      { class: "kpi-card" },
      el("span", { class: "kpi-label" }, "状态截图覆盖"),
      el("div", { class: "kpi-value" }, `${psi.capturedStateCount} / ${psi.requiredStateCount}`),
      el(
        "div",
        { class: "progress-track" },
        el("div", { class: `progress-fill${psi.missingP0Count > 0 ? " warn" : ""}`, style: { width: `${psi.stateCoveragePct}%` } }),
      ),
      el("span", { class: "kpi-sub" }, `覆盖率 ${psi.stateCoveragePct}% · 缺图 ${psi.missingStateCount}（含 P0 ${psi.missingP0Count}）`),
    ),
    el(
      "div",
      { class: "kpi-card" },
      el("span", { class: "kpi-label" }, "视觉对齐 & 动效门禁"),
      el("div", { class: "inline-row", style: { marginTop: "4px" } }, parityBadge(psi.uiParityStatus), statusBadge(gate.status, gate.label)),
      el("span", { class: "kpi-sub", style: { marginTop: "auto" } }, gate.detail),
    ),
  );

  let gapsBlock = null;
  if (Array.isArray(psi.parityGaps) && psi.parityGaps.length > 0) {
    const gapList = el("ul", { class: "psm-gap-list" });
    for (const gap of psi.parityGaps) {
      gapList.append(el("li", {}, gap));
    }
    gapsBlock = el(
      "div",
      { class: "psm-gaps-box" },
      el("div", { class: "psm-gaps-title" }, `FunApp 视觉与功能对齐差距（${psi.parityGaps.length} 项）`),
      gapList,
    );
  }

  const section = el(
    "section",
    { class: "section-card", id: "sec-page-state-matrix" },
    el(
      "div",
      { class: "section-head" },
      el(
        "div",
        { class: "inline-row" },
        el("h2", { class: "section-title" }, "页面 × 状态截图验收矩阵"),
        parityBadge(psi.uiParityStatus),
        psi.missingP0Count > 0 ? el("span", { class: "badge blocked" }, `缺 P0 状态 ${psi.missingP0Count}`) : el("span", { class: "badge accepted" }, "P0 全覆盖"),
      ),
      filterBar,
    ),
    summaryStrip,
    grid,
    gapsBlock,
    lbDialog,
  );

  return {
    section,
    cleanup() {
      if (lbDialog.open) lbDialog.close();
    },
  };
}
