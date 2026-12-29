import {
  METRIC_SPECS,
  el,
  fmtMetricVal,
  fmtTime,
  isFiniteNum,
  isMeasuredMetric,
  resolveSitePath,
  statusBadge,
} from "./nav.js";

const imagePromiseCache = new Map();

function loadImage(src) {
  if (imagePromiseCache.has(src)) return imagePromiseCache.get(src);
  const p = new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => {
      imagePromiseCache.delete(src);
      reject(new Error(`无法加载图片：${src}`));
    };
    img.src = src;
  });
  imagePromiseCache.set(src, p);
  return p;
}

function computeDiff(imgA, imgB, canvas, gain) {
  const w = Math.max(imgA.naturalWidth, imgB.naturalWidth);
  const h = Math.max(imgA.naturalHeight, imgB.naturalHeight);
  canvas.width = w;
  canvas.height = h;

  const cA = document.createElement("canvas");
  const cB = document.createElement("canvas");
  cA.width = cB.width = w;
  cA.height = cB.height = h;
  const ctxA = cA.getContext("2d", { willReadFrequently: true });
  const ctxB = cB.getContext("2d", { willReadFrequently: true });
  ctxA.drawImage(imgA, 0, 0);
  ctxB.drawImage(imgB, 0, 0);

  const dA = ctxA.getImageData(0, 0, w, h).data;
  const dB = ctxB.getImageData(0, 0, w, h).data;
  const outCtx = canvas.getContext("2d");
  const out = outCtx.createImageData(w, h);
  const o = out.data;

  const total = w * h;
  let diffPixels = 0;
  let sumDelta = 0;
  let maxChannel = 0;

  for (let i = 0; i < dA.length; i += 4) {
    const dr = Math.abs(dA[i] - dB[i]);
    const dg = Math.abs(dA[i + 1] - dB[i + 1]);
    const db = Math.abs(dA[i + 2] - dB[i + 2]);
    const m = Math.max(dr, dg, db);
    if (m > 2) diffPixels++;
    if (m > maxChannel) maxChannel = m;
    sumDelta += (dr + dg + db) / 3;
    o[i] = Math.min(255, dr * gain);
    o[i + 1] = Math.min(255, dg * gain);
    o[i + 2] = Math.min(255, db * gain);
    o[i + 3] = 255;
  }
  outCtx.putImageData(out, 0, 0);
  return {
    width: w,
    height: h,
    diffPct: total ? ((diffPixels / total) * 100).toFixed(2) : "0.00",
    meanDelta: total ? (sumDelta / total).toFixed(2) : "0.00",
    maxChannel,
  };
}

function buildMetricsStrip(metrics, arena3d) {
  if (!metrics || typeof metrics !== "object") return null;
  const chips = [];
  for (const spec of METRIC_SPECS) {
    const value = metrics[spec.key];
    const measured = isMeasuredMetric(value, spec, arena3d);
    if (!measured && !(arena3d && spec.key === "gpuFrameMs")) continue;
    chips.push(
      el("span", { class: "metric-chip" }, el("span", {}, spec.label), el("strong", {}, measured ? fmtMetricVal(value, spec) : "未采集")),
    );
  }
  if (isFiniteNum(metrics.renderWidth) && isFiniteNum(metrics.renderHeight) && metrics.renderWidth > 0) {
    chips.push(
      el("span", { class: "metric-chip" }, el("span", {}, "分辨率"), el("strong", {}, `${Math.round(metrics.renderWidth)}×${Math.round(metrics.renderHeight)}`)),
    );
  }
  if (isFiniteNum(metrics.samples) && metrics.samples > 0) {
    chips.push(
      el("span", { class: "metric-chip" }, el("span", {}, "样本帧"), el("strong", {}, String(Math.round(metrics.samples)))),
    );
  }
  if (!chips.length) return null;
  return el("div", { class: "metrics-strip" }, ...chips);
}

function ensureLightbox() {
  let lb = document.getElementById("pf-lightbox");
  if (lb) return lb;
  const img = el("img", { alt: "截图预览" });
  const caption = el("span", {});
  const closeBtn = el("button", { type: "button", class: "btn sm" }, "关闭 (Esc)");
  lb = el("div", { id: "pf-lightbox", class: "lightbox" }, img, el("div", { class: "lightbox-bar" }, caption, closeBtn));
  const close = () => lb.classList.remove("open");
  closeBtn.addEventListener("click", close);
  lb.addEventListener("click", (e) => {
    if (e.target === lb) close();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") close();
  });
  document.body.append(lb);
  lb._open = (src, text) => {
    img.src = src;
    caption.textContent = text || "";
    lb.classList.add("open");
  };
  return lb;
}

/**
 * Mounts the generalized visual showcase wall & interactive comparator with
 * minimal surgical DOM updates (wall selection, zoom toggle, diff gain, and
 * scene switching patch existing DOM nodes in place instead of rebuilding).
 * Returns a cleanup callback to detach window listeners on SPA route leave.
 */
export function mountVisualSection(container, mod) {
  const arena3d = mod.id === "arena-3d";
  const snapshots = Array.isArray(mod.snapshots) ? mod.snapshots : [];
  const platforms = Array.isArray(mod.platforms) ? mod.platforms : [];
  const sceneLabels = mod.sceneLabels || {};
  const lightbox = ensureLightbox();

  container.innerHTML = "";

  if (snapshots.length === 0) {
    container.append(
      el(
        "div",
        { class: "empty-state" },
        el("strong", {}, "该 UI 模块暂未采集自动化截图。"),
        el("div", { style: { marginTop: "6px" } }, "触发 `Explore App UI & Publish` 或对应平台矩阵 CI 后，截图将自动归档到此页面并支持跨端/跨版本像素对比。"),
      ),
    );
    return () => {};
  }

  const allSceneKeys = [];
  for (const snap of snapshots) {
    for (const k of Object.keys(snap.frames || {})) {
      if (!allSceneKeys.includes(k)) allSceneKeys.push(k);
    }
  }
  const sceneName = (key) => sceneLabels[key] || key;

  const initialLeftId =
    mod.defaultLeft && snapshots.some((s) => s.id === mod.defaultLeft) ? mod.defaultLeft : snapshots[0].id;
  const initialRightId =
    mod.defaultRight && snapshots.some((s) => s.id === mod.defaultRight)
      ? mod.defaultRight
      : (snapshots[1]?.id || snapshots[0].id);
  const initialLeftSnap = snapshots.find((s) => s.id === initialLeftId);
  const initialRightSnap = snapshots.find((s) => s.id === initialRightId);
  const pairSceneKeys = allSceneKeys.filter(
    (k) => Boolean(initialLeftSnap?.frames?.[k] || initialRightSnap?.frames?.[k]),
  );
  const defaultScene =
    (pairSceneKeys.includes("scene1") ? "scene1" : pairSceneKeys[0]) || allSceneKeys[0] || "";

  const state = {
    leftId: initialLeftId,
    rightId: initialRightId,
    wallScene: defaultScene,
    compareScene: pairSceneKeys.length === 2 ? "all" : (defaultScene || "all"),
    mode: snapshots.length >= 2 ? "sbs" : "gallery",
    gain: 4,
    zoom: "fit",
    pickTarget: "left",
  };

  const getSnap = (id) => snapshots.find((s) => s.id === id) || snapshots[0];

  // 1. Platform / Snapshot Overview Wall (built ONCE, patched in place!)
  const wallSection = el("div", { style: { marginBottom: "18px" } });
  const wallHead = el(
    "div",
    { class: "section-head" },
    el(
      "div",
      {},
      el("h3", { class: "section-title", style: { fontSize: "14.5px" } }, "全平台与探索画面总览墙"),
      el("div", { class: "section-sub" }, "点击任意已采集卡片仅切换对比目标，不重建画面；点击「原图」放大查看。"),
    ),
  );

  const wallControls = el("div", { class: "inline-row" });
  const pickHint = el("span", { class: "badge info" }, "点击卡片载入：左端");
  wallControls.append(pickHint);

  if (allSceneKeys.length > 1) {
    const sceneSel = el("select", { "aria-label": "总览墙场景" });
    for (const key of allSceneKeys) {
      sceneSel.append(el("option", { value: key, selected: key === state.wallScene }, sceneName(key)));
    }
    sceneSel.addEventListener("change", () => {
      state.wallScene = sceneSel.value;
      updateWallSceneImages();
    });
    wallControls.append(sceneSel);
  }
  wallHead.append(wallControls);
  const wallGrid = el("div", { class: "wall-grid" });
  wallSection.append(wallHead, wallGrid);

  const wallCardEntries = [];
  const wallItems = [];
  if (platforms.length > 0) {
    for (const p of platforms) {
      const snap = p.latestSnapshotId ? snapshots.find((s) => s.id === p.latestSnapshotId) : snapshots.find((s) => s.platform === p.platform);
      wallItems.push({ platform: p, snap: snap || null });
    }
  } else {
    for (const snap of snapshots) {
      wallItems.push({ platform: { platform: snap.platform || "web", name: snap.label, status: "ready", statusLabel: "已采集", renderer: snap.renderer || snap.host }, snap });
    }
  }

  for (const { platform, snap } of wallItems) {
    const frameRel = snap?.frames?.[state.wallScene] || (snap ? Object.values(snap.frames || {})[0] : null);
    const thumb = el("div", { class: "wall-thumb" });
    let imgEl = null;
    if (frameRel) {
      imgEl = el("img", { src: resolveSitePath(frameRel), alt: platform.name || snap.label, loading: "lazy" });
      thumb.append(imgEl);
    } else {
      thumb.append(el("div", { class: "module-thumb-placeholder" }, el("span", {}, platform.statusLabel || "待采集"), el("span", { style: { fontSize: "11px" } }, platform.environment || "")));
    }

    const badgeEl = statusBadge(snap ? "ready" : (platform.status || "pending"), snap ? "已采集" : platform.statusLabel);
    const rawBtn = snap
      ? el(
          "button",
          {
            type: "button",
            class: "btn sm",
            onClick: (ev) => {
              ev.stopPropagation();
              const curRel = snap.frames?.[state.wallScene] || Object.values(snap.frames || {})[0];
              if (curRel) lightbox._open(resolveSitePath(curRel), `${snap.label} · ${sceneName(state.wallScene)}`);
            },
          },
          "原图",
        )
      : null;

    const card = el(
      "div",
      { class: `wall-card${snap ? "" : " pending"}` },
      thumb,
      el(
        "div",
        { class: "wall-body" },
        el("div", { class: "inline-row", style: { justifyContent: "space-between" } }, el("strong", {}, platform.name || snap?.label || "未知平台"), badgeEl),
        el("div", { style: { color: "var(--muted)", fontSize: "11.5px" } }, platform.renderer || snap?.host || "—"),
        snap
          ? el(
              "div",
              { class: "inline-row", style: { justifyContent: "space-between", marginTop: "2px" } },
              el("code", { style: { fontSize: "11px", color: "var(--muted)" } }, (snap.commit || "").slice(0, 8) || "—"),
              rawBtn,
            )
          : null,
      ),
    );

    if (snap) {
      card.addEventListener("click", () => {
        if (state.pickTarget === "left") {
          state.leftId = snap.id;
          state.pickTarget = "right";
        } else {
          state.rightId = snap.id;
          state.pickTarget = "left";
        }
        if (state.mode === "gallery") state.mode = "sbs";
        syncControlStates();
        updateWallSelectionState();
        renderComparator();
      });
    }

    wallGrid.append(card);
    wallCardEntries.push({ card, badgeEl, imgEl, snap });
  }

  function updateWallSelectionState() {
    pickHint.textContent = `点击卡片载入：${state.pickTarget === "left" ? "左端" : "右端"}`;
    for (const entry of wallCardEntries) {
      if (!entry.snap) continue;
      const isLeft = entry.snap.id === state.leftId;
      const isRight = entry.snap.id === state.rightId;
      entry.card.classList.toggle("selected-left", isLeft);
      entry.card.classList.toggle("selected-right", isRight && !isLeft);
      entry.badgeEl.textContent = isLeft ? "已选·左" : isRight ? "已选·右" : "已采集";
    }
  }

  function updateWallSceneImages() {
    for (const entry of wallCardEntries) {
      if (!entry.snap || !entry.imgEl) continue;
      const nextRel = entry.snap.frames?.[state.wallScene] || Object.values(entry.snap.frames || {})[0];
      if (!nextRel) continue;
      const nextSrc = resolveSitePath(nextRel);
      if (entry.imgEl.src !== nextSrc) entry.imgEl.src = nextSrc;
    }
  }

  // 2. Interactive Comparator Controls
  const controlsWrap = el("div", { class: "controls-grid" });
  const leftSelect = el("select", { "aria-label": "左侧快照" });
  const rightSelect = el("select", { "aria-label": "右侧快照" });
  for (const s of snapshots) {
    leftSelect.append(el("option", { value: s.id }, s.label));
    rightSelect.append(el("option", { value: s.id }, s.label));
  }
  leftSelect.addEventListener("change", () => {
    state.leftId = leftSelect.value;
    updateWallSelectionState();
    renderComparator();
  });
  rightSelect.addEventListener("change", () => {
    state.rightId = rightSelect.value;
    updateWallSelectionState();
    renderComparator();
  });

  const swapBtn = el(
    "button",
    {
      type: "button",
      class: "btn sm",
      onClick: () => {
        [state.leftId, state.rightId] = [state.rightId, state.leftId];
        syncControlStates();
        updateWallSelectionState();
        renderComparator();
      },
    },
    "⇄ 交换",
  );

  const sceneSelect = el("select", { "aria-label": "对比场景" });
  if (allSceneKeys.length > 1) {
    sceneSelect.append(el("option", { value: "all" }, `全部场景 (${allSceneKeys.length})`));
  }
  for (const k of allSceneKeys) {
    sceneSelect.append(el("option", { value: k }, sceneName(k)));
  }
  sceneSelect.addEventListener("change", () => {
    state.compareScene = sceneSelect.value;
    renderViewerOnly();
  });

  const modeSeg = el("div", { class: "seg-group" });
  for (const [m, label] of [
    ["gallery", "全屏画廊"],
    ["sbs", "并排对比"],
    ["slider", "卷帘对比"],
    ["diff", "像素差异"],
  ]) {
    modeSeg.append(
      el(
        "button",
        {
          type: "button",
          "data-mode": m,
          onClick: () => {
            if (state.mode === m) return;
            const prevMode = state.mode;
            state.mode = m;
            syncControlStates();
            if ((prevMode === "gallery") !== (m === "gallery")) {
              renderComparator();
            } else {
              renderViewerOnly();
            }
          },
        },
        label,
      ),
    );
  }

  let activeDiffJobs = [];
  const gainGroup = el("div", { class: "control-group" });
  const gainSeg = el("div", { class: "seg-group" });
  for (const g of [1, 4, 8]) {
    gainSeg.append(
      el(
        "button",
        {
          type: "button",
          "data-gain": String(g),
          onClick: () => {
            if (state.gain === g) return;
            state.gain = g;
            syncControlStates();
            // Surgically recompute ONLY the diff canvases in place (zero DOM rebuild!)
            for (const job of activeDiffJobs) job(g);
          },
        },
        `${g}×`,
      ),
    );
  }
  gainGroup.append(el("span", { class: "control-label" }, "像素差异增益"), gainSeg);

  const zoomSeg = el("div", { class: "seg-group" });
  for (const [z, label] of [
    ["fit", "适应屏幕"],
    ["raw", "100% 原像素"],
  ]) {
    zoomSeg.append(
      el(
        "button",
        {
          type: "button",
          "data-zoom": z,
          onClick: () => {
            if (state.zoom === z) return;
            state.zoom = z;
            syncControlStates();
            // Surgically toggle CSS class ONLY — zero DOM teardown or image reload!
            viewerEl.className = state.zoom === "raw" ? "raw-mode" : "fit-mode";
          },
        },
        label,
      ),
    );
  }

  controlsWrap.append(
    el("div", { class: "control-group" }, el("span", { class: "control-label" }, "左侧（参考 / 基线）"), leftSelect),
    el("div", { class: "control-group" }, el("span", { class: "control-label" }, "右侧（候选 / 对比）"), el("div", { class: "inline-row" }, rightSelect, swapBtn)),
    el("div", { class: "control-group" }, el("span", { class: "control-label" }, "界面场景筛选"), sceneSelect),
    el("div", { class: "control-group" }, el("span", { class: "control-label" }, "查看 / 对比模式"), modeSeg),
    gainGroup,
    el("div", { class: "control-group" }, el("span", { class: "control-label" }, "画面缩放"), zoomSeg),
  );
  rightSelect.style.flex = "1";

  const infoCardsEl = el("div", { class: "info-cards" });
  const perfDeltaEl = el("div", {});
  const viewerEl = el("div", { class: "fit-mode" });

  container.append(wallSection, controlsWrap, infoCardsEl, perfDeltaEl, viewerEl);

  function syncControlStates() {
    leftSelect.value = state.leftId;
    rightSelect.value = state.rightId;
    sceneSelect.value = state.compareScene;
    gainGroup.style.display = state.mode === "diff" ? "" : "none";
    modeSeg.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b.dataset.mode === state.mode));
    gainSeg.querySelectorAll("button").forEach((b) => b.classList.toggle("active", Number(b.dataset.gain) === state.gain));
    zoomSeg.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b.dataset.zoom === state.zoom));
  }

  function renderInfoCards(leftSnap, rightSnap) {
    infoCardsEl.innerHTML = "";
    const makeCard = (snap, label, badgeCls) =>
      el(
        "div",
        { class: "snap-card" },
        el(
          "div",
          { class: "inline-row", style: { justifyContent: "space-between", marginBottom: "5px" } },
          el("strong", {}, snap.label),
          el("span", { class: `badge ${badgeCls}` }, label),
        ),
        el(
          "div",
          { style: { fontSize: "12px", color: "var(--muted)" } },
          `Commit: `,
          el("code", {}, snap.commit || "—"),
          ` · Run: `,
          el("code", {}, snap.runId || "—"),
        ),
        el("div", { style: { fontSize: "12px", color: "var(--muted)", marginTop: "2px" } }, `环境：${snap.host || snap.environment || "—"} · 时间：${fmtTime(snap.capturedAt)}`),
        snap.summary ? el("div", { style: { marginTop: "5px", fontSize: "12.5px" } }, snap.summary) : null,
        buildMetricsStrip(snap.metrics, arena3d),
      );

    if (state.mode === "gallery") {
      infoCardsEl.append(makeCard(leftSnap, "当前画廊快照", "info"));
    } else {
      infoCardsEl.append(makeCard(leftSnap, "左侧基线", "accepted"), makeCard(rightSnap, "右侧候选", "info"));
    }
  }

  function renderPerfDelta(leftSnap, rightSnap) {
    perfDeltaEl.innerHTML = "";
    if (state.mode === "gallery") return;
    const lm = leftSnap?.metrics;
    const rm = rightSnap?.metrics;
    if (!lm || !rm) return;
    const pairs = METRIC_SPECS.filter((s) => isMeasuredMetric(lm[s.key], s, arena3d) && isMeasuredMetric(rm[s.key], s, arena3d));
    if (!pairs.length) return;

    const grid = el("div", { class: "perf-delta-grid" });
    for (const spec of pairs) {
      const l = lm[spec.key];
      const r = rm[spec.key];
      const delta = r - l;
      const pct = l > 0 ? (delta / l) * 100 : null;
      const sig = Math.abs(delta) >= spec.absFloor && (pct === null || Math.abs(pct) >= spec.pctFloor);
      let cls = "neutral";
      let tag = "持平";
      if (sig && delta !== 0) {
        const good = spec.higherIsBetter ? delta > 0 : delta < 0;
        cls = good ? "improved" : "regressed";
        tag = good ? "提升" : "退化";
      }
      const sign = delta > 0 ? "+" : "";
      const dStr = spec.decimals === 0 ? Math.round(delta).toLocaleString("en-US") : delta.toFixed(spec.decimals);
      const pctStr = pct === null ? "" : ` (${delta > 0 ? "+" : ""}${pct.toFixed(1)}%)`;
      grid.append(
        el(
          "div",
          { class: "perf-item" },
          el("span", { style: { fontSize: "11px", color: "var(--muted)" } }, spec.label),
          el("span", { class: "mono", style: { fontSize: "12px" } }, `${fmtMetricVal(l, spec)} → ${fmtMetricVal(r, spec)}`),
          el("span", { class: `badge ${cls}`, style: { alignSelf: "flex-start" } }, `${tag} ${sign}${dStr}${spec.unit ? " " + spec.unit : ""}${pctStr}`),
        ),
      );
    }
    perfDeltaEl.append(grid);
  }

  let sliderCleanups = [];

  function cleanupSliders() {
    for (const fn of sliderCleanups) fn();
    sliderCleanups = [];
  }

  function buildSliderScene(leftSrc, rightSrc, leftLabel, rightLabel) {
    let pct = 50;
    const baseImg = el("img", { src: rightSrc, alt: rightLabel });
    const topImg = el("img", { src: leftSrc, alt: leftLabel });
    const overlay = el("div", { class: "slider-overlay", style: { width: "50%" } }, topImg);
    const handle = el("div", { class: "slider-handle", style: { left: "50%" } });
    const stage = el(
      "div",
      { class: "slider-stage" },
      baseImg,
      overlay,
      handle,
      el("span", { class: "slider-label left" }, leftLabel),
      el("span", { class: "slider-label right" }, rightLabel),
    );
    const range = el("input", { class: "slider-range", type: "range", min: "0", max: "100", value: "50", "aria-label": "卷帘位置" });

    const update = (nextPct) => {
      pct = Math.max(0, Math.min(100, nextPct));
      overlay.style.width = `${pct}%`;
      handle.style.left = `${pct}%`;
      range.value = String(Math.round(pct));
    };
    const syncOverlayWidth = () => {
      const w = baseImg.getBoundingClientRect().width;
      if (w > 0) topImg.style.width = `${w}px`;
    };
    baseImg.addEventListener("load", syncOverlayWidth);
    if (baseImg.complete && baseImg.naturalWidth > 0) {
      requestAnimationFrame(syncOverlayWidth);
    }
    window.addEventListener("resize", syncOverlayWidth);
    sliderCleanups.push(() => window.removeEventListener("resize", syncOverlayWidth));

    let dragging = false;
    const moveFromPointer = (clientX) => {
      const rect = stage.getBoundingClientRect();
      if (!rect.width) return;
      update(((clientX - rect.left) / rect.width) * 100);
    };
    stage.addEventListener("pointerdown", (e) => {
      dragging = true;
      stage.setPointerCapture(e.pointerId);
      moveFromPointer(e.clientX);
    });
    stage.addEventListener("pointermove", (e) => {
      if (dragging) moveFromPointer(e.clientX);
    });
    stage.addEventListener("pointerup", () => { dragging = false; });
    range.addEventListener("input", () => update(Number(range.value)));

    return el("div", { class: "slider-wrap" }, el("div", { class: "slider-scroll" }, stage), range);
  }

  function renderViewerOnly() {
    cleanupSliders();
    activeDiffJobs = [];
    const leftSnap = getSnap(state.leftId);
    const rightSnap = getSnap(state.rightId);

    const frag = document.createDocumentFragment();
    viewerEl.className = state.zoom === "raw" ? "raw-mode" : "fit-mode";

    if (state.mode === "gallery") {
      const frames = leftSnap.frames || {};
      const keys = state.compareScene === "all" ? Object.keys(frames) : [state.compareScene].filter((k) => frames[k]);
      const grid = el("div", { class: "gallery-grid" });
      for (const key of keys) {
        const src = resolveSitePath(frames[key]);
        const audit = leftSnap.sceneAudits?.[key];
        grid.append(
          el(
            "div",
            { class: "gallery-card" },
            el(
              "div",
              { class: "gallery-img-wrap", onClick: () => lightbox._open(src, `${leftSnap.label} · ${sceneName(key)}`) },
              el("img", { src, alt: sceneName(key), loading: "lazy" }),
            ),
            el(
              "div",
              { class: "gallery-meta" },
              el("div", { class: "inline-row", style: { justifyContent: "space-between" } }, el("strong", {}, sceneName(key)), audit ? statusBadge(audit.passed ? "passed" : "failed", audit.passed ? "体检通过" : `${audit.issueCount || 1} 项异常`) : null),
              el("span", { style: { color: "var(--muted)", fontSize: "11px" } }, key),
            ),
          ),
        );
      }
      frag.append(grid);
      viewerEl.replaceChildren(frag);
      return;
    }

    const targetScenes = state.compareScene === "all" ? allSceneKeys : [state.compareScene];
    for (const key of targetScenes) {
      const lRel = leftSnap.frames?.[key];
      const rRel = rightSnap.frames?.[key];
      if (!lRel && !rRel) continue;
      const lSrc = lRel ? resolveSitePath(lRel) : null;
      const rSrc = rRel ? resolveSitePath(rRel) : null;
      const statsEl = el("span", { class: "mono", style: { fontSize: "12px", color: "var(--muted)" } }, "");
      const block = el("div", { class: "scene-block" }, el("div", { class: "scene-head" }, el("span", {}, sceneName(key)), statsEl));

      if (!lSrc || !rSrc) {
        const onlySrc = lSrc || rSrc;
        const onlyLabel = lSrc ? `仅左侧存在：${leftSnap.label}` : `仅右侧存在：${rightSnap.label}`;
        block.append(
          el(
            "div",
            { class: "frame-box" },
            el("div", { class: "frame-caption" }, el("span", {}, onlyLabel)),
            el("img", { src: onlySrc, alt: sceneName(key), onClick: () => lightbox._open(onlySrc, `${onlyLabel} · ${sceneName(key)}`) }),
          ),
        );
        frag.append(block);
        continue;
      }

      if (state.mode === "sbs") {
        block.append(
          el(
            "div",
            { class: "sbs-grid" },
            el("div", { class: "frame-box" }, el("div", { class: "frame-caption" }, el("span", {}, `左：${leftSnap.label}`)), el("img", { src: lSrc, alt: leftSnap.label, onClick: () => lightbox._open(lSrc, `${leftSnap.label} · ${sceneName(key)}`) })),
            el("div", { class: "frame-box" }, el("div", { class: "frame-caption" }, el("span", {}, `右：${rightSnap.label}`)), el("img", { src: rSrc, alt: rightSnap.label, onClick: () => lightbox._open(rSrc, `${rightSnap.label} · ${sceneName(key)}`) })),
          ),
        );
      } else if (state.mode === "slider") {
        block.append(buildSliderScene(lSrc, rSrc, `左：${leftSnap.label}`, `右：${rightSnap.label}`));
      } else if (state.mode === "diff") {
        const canvas = el("canvas", {});
        const gainCaption = el("span", {}, `像素差异 (${state.gain}×)`);
        block.append(
          el(
            "div",
            { class: "diff-grid" },
            el("div", { class: "frame-box" }, el("div", { class: "frame-caption" }, el("span", {}, `左：${leftSnap.label}`)), el("img", { src: lSrc, alt: leftSnap.label })),
            el("div", { class: "frame-box" }, el("div", { class: "frame-caption" }, el("span", {}, `右：${rightSnap.label}`)), el("img", { src: rSrc, alt: rightSnap.label })),
            el("div", { class: "frame-box" }, el("div", { class: "frame-caption" }, gainCaption), canvas),
          ),
        );
        const runDiff = (gainVal) => {
          gainCaption.textContent = `像素差异 (${gainVal}×)`;
          Promise.all([loadImage(lSrc), loadImage(rSrc)])
            .then(([imgA, imgB]) => {
              const st = computeDiff(imgA, imgB, canvas, gainVal);
              statsEl.textContent = `${st.width}×${st.height} · 差异像素 ${st.diffPct}% · 平均通道差 ${st.meanDelta} · 最大差 ${st.maxChannel}`;
            })
            .catch((err) => {
              statsEl.textContent = err?.message || "像素差异计算失败";
            });
        };
        activeDiffJobs.push(runDiff);
        runDiff(state.gain);
      }

      frag.append(block);
    }
    viewerEl.replaceChildren(frag);
  }

  function renderComparator() {
    const leftSnap = getSnap(state.leftId);
    const rightSnap = getSnap(state.rightId);
    renderInfoCards(leftSnap, rightSnap);
    renderPerfDelta(leftSnap, rightSnap);
    renderViewerOnly();
  }

  syncControlStates();
  updateWallSelectionState();
  renderComparator();

  return () => {
    cleanupSliders();
    activeDiffJobs = [];
  };
}
