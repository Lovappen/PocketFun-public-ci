import { ARENA_ACTION_MANIFEST, ARENA_SCENE_COMPARISON, ARENA_CHARACTERS, arenaActions, arenaSceneComparison } from "./arena-actions.js";
import { el, resolveSitePath } from "./nav.js";
import { createArenaViewerDialog } from "./arena-viewer.js";

export async function loadArenaGallery() {
  const response = await fetch(resolveSitePath(ARENA_ACTION_MANIFEST));
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("无法读取动作图集");
  const manifest = await response.json();
  const entries = arenaActions(manifest);
  let comparison;
  try {
    const response = await fetch(resolveSitePath(ARENA_SCENE_COMPARISON));
    if (response.ok) comparison = arenaSceneComparison(await response.json(), manifest);
  } catch {
    // A comparison never blocks the main gallery.
  }
  const isWgpu = manifest.renderer === "wgpu";
  const captureSource = isWgpu
    ? "Ubuntu 24.04 · ThreeRT WGPU 离屏 · Vulkan 软件驱动 · 12 fps 导出"
    : "Ubuntu 24.04 · ThreeRT CPU 软件离屏渲染 · 12 fps 导出";
  const incoming = new URL(location.href);
  const requested = incoming.searchParams.getAll("action");
  const deepLink = requested.length === 1 && ["", "#arena-action-gallery"].includes(incoming.hash)
    ? entries.find(entry => entry.id === requested[0]) : undefined;
  const webCamera = "Three.js WebGL · 原机位";
  const s4Camera = "Three.js · S4 近似机位";
  const sourceCurves = "7 条原旋转曲线切线近似";
  const cameraDescription = `${s4Camera} · 原 GLB（非 Unity 录屏）`;
  const curvesDescription = `Three.js · ${sourceCurves}（非 Unity 录屏）`;
  const s4CurvesDescription = `${s4Camera} · ${sourceCurves}（非 Unity 录屏）`;
  const sdkLabel = "ThreeRT CPU 软件离屏 · SDK 实验版";
  const comparisonModes = comparison ? new Map([
    ["scene", { rendition: comparison.scene, label: "Flutter Scene", description: "Flutter Scene WebGL2 · SwiftShader" }],
    ["threejs", { rendition: comparison.web, label: "Three.js WebGL" }],
    ["camera", { rendition: comparison.camera, left: comparison.web, leftLabel: webCamera,
      label: s4Camera, description: cameraDescription }],
    ["curves", { rendition: comparison.curves, left: comparison.web, leftLabel: webCamera,
      label: "Three.js · 原旋转切线近似", description: curvesDescription }],
    ["s4curves", { rendition: comparison.s4Curves, left: comparison.camera, leftLabel: cameraDescription,
      label: "S4 近似机位 · 对照切线", description: s4CurvesDescription }],
    ["curveview", { rendition: comparison.s4Curves, left: comparison.curves,
      leftLabel: `${webCamera} · ${sourceCurves}（非 Unity 录屏）`,
      label: "原旋转切线近似 · 对照机位", description: s4CurvesDescription }],
    ["sdkcurves", { rendition: comparison.sdkCurves, left: comparison.three, leftLabel: sdkLabel,
      label: "ThreeRT · SDK 原曲线对照", description: `${sdkLabel} · SDK 按 7 条原曲线采样（非 Unity 录屏）` }],
    ["sdkexport", { rendition: comparison.sdkExport, left: comparison.three, leftLabel: `${sdkLabel} · 原 GLB · 同机位`,
      label: "ThreeRT · Unity 全片段曲线对照",
      description: "ThreeRT CPU 软件离屏 · QA 播放 · Unity .anim 全片段位置、旋转与缩放曲线 · 同机位（非 Unity 录屏）" }],
  ].filter(([, mode]) => mode.rendition)) : new Map();
  const requestedComparison = incoming.searchParams.getAll("compare");
  const deepComparison = deepLink?.id === "luna-s4-0" && requestedComparison.length === 1
    && comparisonModes.has(requestedComparison[0]) ? requestedComparison[0] : undefined;

  function actionUrl(id) {
    const url = new URL(resolveSitePath("games/arena-3d/"));
    url.searchParams.set("action", id);
    url.hash = "arena-action-gallery";
    return url.href;
  }

  const character = el("select", { "aria-label": "角色" },
    el("option", { value: "" }, "全部角色"),
    ...ARENA_CHARACTERS.map(([id, name]) => el("option", { value: id }, name)));
  const action = el("select", { "aria-label": "动作" });
  const grid = el("div", { class: "arena-gallery-grid" });
  const count = el("span", { "aria-live": "polite" });
  const dialog = el("dialog", { class: "arena-gallery-dialog", "aria-labelledby": "arena-action-title" });
  const title = el("h3", { id: "arena-action-title" });
  const image = el("img", { width: 540, height: 960 });
  const video = el("video", { controls: "", muted: "", playsinline: "", preload: "none", hidden: "" });
  const original = el("a", { target: "_blank", rel: "noopener" }, "打开原图");
  const copy = el("button", { type: "button", "aria-label": "复制动作链接" }, "复制动作链接");
  const copyField = el("input", { type: "text", inputmode: "url", readonly: "", hidden: "", dir: "ltr", "aria-label": "动作链接" });
  const play = el("button", { type: "button" }, "播放短视频");
  const videoLink = el("a", { target: "_blank", rel: "noopener", hidden: "" }, "直接打开 MP4");
  const playbackNote = el("p", { role: "status", class: "arena-gallery-provenance" });
  const dialogSource = el("p", { class: "arena-gallery-provenance arena-gallery-dialog-source" }, captureSource);
  const compareButton = el("button", { type: "button" }, "视频对照");
  compareButton.hidden = true;
  const paired = el("div", { class: "arena-scene-pair" });
  paired.hidden = true;
  const pairVideos = ["ThreeRT", "Flutter Scene"].map(label =>
    el("video", { muted: "", playsinline: "", preload: "none", "aria-label": label }));
  if (comparison) {
    const seconds = ms => (ms / 1000).toFixed(2);
    const interval = offset => `${seconds(offset)}–${seconds(offset + comparison.durationMs)} 秒`;
    function sourceLink(source) {
      return el("a", {
        href: `https://github.com/Lovappen/tryjoy-public-ci/actions/runs/${source.runId}/attempts/${source.attempt}`,
        title: source.sourceSha,
      }, "采集记录");
    }
    const baseline = el("p", {});
    const reference = el("p", {});
    const variant = comparison.three
      ? el("select", { "aria-label": "ThreeRT 版本" },
        el("option", { value: "original" }, "图集原版"),
        el("option", { value: "sdk" }, "SDK 实验版"))
      : null;
    const rightVariant = comparisonModes.size > 1
      ? el("select", { "aria-label": "右侧对照来源" },
        ...Array.from(comparisonModes, ([value, mode]) => el("option", { value }, mode.label)))
      : null;
    paired.append(
      el("div", {}, ...(variant ? [variant] : []), baseline, pairVideos[0]),
      el("div", {}, ...(rightVariant ? [rightVariant] : []), reference, pairVideos[1]));
    const toggle = el("button", { type: "button" }, "同步播放");
    const focus = el("button", { type: "button", "aria-pressed": "false" }, "循环 2.33–3.00 秒");
    const frameDuration = 1 / 12;
    const focusStart = 28 * frameDuration;
    // Match the eight sampled poses, frames 28 through 35 inclusive.
    const focusEnd = 36 * frameDuration;
    const offsets = [comparison.threeStartMs / 1000, comparison.scene.startMs / 1000];
    const length = comparison.durationMs / 1000;
    let epoch = 0;
    let starting = false;
    let playing = false;
    let focused = false;
    let clock;
    let validInterval = true;
    const stop = () => {
      epoch++;
      starting = playing = false;
      cancelAnimationFrame(clock);
      for (const clip of pairVideos) clip.pause();
      toggle.textContent = "同步播放";
    };
    const synchronize = () => {
      if (!playing) return;
      const elapsed = pairVideos[0].currentTime - offsets[0];
      if (focused && elapsed >= focusEnd) {
        for (const [index, clip] of pairVideos.entries()) clip.currentTime = offsets[index] + focusStart;
      } else if (elapsed >= length) { stop(); return; }
      else if (Math.abs(pairVideos[1].currentTime - offsets[1] - elapsed) >= frameDuration) {
        pairVideos[1].currentTime = offsets[1] + elapsed;
      }
      clock = requestAnimationFrame(synchronize);
    };
    for (const [index, clip] of pairVideos.entries()) {
      clip.addEventListener("ended", stop);
      clip.addEventListener("loadedmetadata", () => {
        if (paired.hidden) return;
        if (Number.isFinite(clip.duration) && clip.duration + 0.035 >= offsets[index] + length) return;
        validInterval = false;
        stop();
        playbackNote.textContent = "短片未覆盖配置的对照时间段。";
      });
      clip.addEventListener("error", () => {
        if (paired.hidden) return;
        stop();
        playbackNote.textContent = "此浏览器无法播放对照短片。";
      });
    }
    toggle.addEventListener("click", async () => {
      if (!validInterval) return;
      if (playing || starting) { stop(); return; }
      const request = ++epoch;
      starting = true;
      toggle.textContent = "暂停对照";
      try {
        if (pairVideos[0].currentTime < offsets[0] ||
            pairVideos[0].currentTime - offsets[0] >= length - 0.10) {
          for (const [index, clip] of pairVideos.entries()) clip.currentTime = offsets[index] + (focused ? focusStart : 0);
        }
        await Promise.all(pairVideos.map(clip => clip.play()));
        if (request !== epoch) return;
        starting = false;
        playing = true;
        synchronize();
      } catch {
        if (request !== epoch) return;
        stop();
        playbackNote.textContent = "此浏览器无法播放对照短片。";
      }
    });
    paired.append(toggle);
    if (length >= focusEnd) {
      paired.append(focus);
      focus.addEventListener("click", () => {
        stop();
        focused = !focused;
        focus.setAttribute("aria-pressed", String(focused));
        for (const [index, clip] of pairVideos.entries()) clip.currentTime = offsets[index] + (focused ? focusStart : 0);
        toggle.click();
      });
    }
    function setupPair() {
      stop();
      focused = false;
      validInterval = true;
      playbackNote.textContent = "";
      focus.setAttribute("aria-pressed", "false");
      const corrected = variant?.value === "sdk" ? comparison.three : undefined;
      const mode = comparisonModes.get(rightVariant?.value ?? "scene");
      const right = mode.rendition;
      const left = mode.left ?? corrected;
      const start = left?.startMs ?? comparison.threeStartMs;
      if (variant) variant.hidden = Boolean(mode.left);
      function videoUrl(path, cacheVersion) {
        const url = new URL(resolveSitePath(path));
        if (cacheVersion) url.searchParams.set("v", cacheVersion);
        return url.href;
      }
      offsets[0] = start / 1000;
      offsets[1] = right.startMs / 1000;
      const leftLabel = mode.leftLabel ?? (corrected ? sdkLabel : undefined);
      const leftSource = leftLabel ? `${leftLabel} · 12 fps 导出` : captureSource;
      baseline.replaceChildren(`${leftSource} · ${interval(start)} · `, sourceLink(left ?? manifest));
      pairVideos[0].setAttribute("aria-label", leftLabel ?? "ThreeRT");
      pairVideos[0].src = videoUrl(left?.video ?? current.video, mode.left?.runId);
      const rightLabel = mode.description ?? mode.label;
      reference.replaceChildren(`${rightLabel} · 12 fps 导出 · ${interval(right.startMs)} · `, sourceLink(right));
      pairVideos[1].setAttribute("aria-label", rightLabel);
      pairVideos[1].src = videoUrl(right.video, right === comparison.scene ? undefined : right.runId);
      for (const [index, clip] of pairVideos.entries()) {
        clip.muted = true;
        clip.currentTime = offsets[index];
      }
    }
    variant?.addEventListener("change", setupPair);
    rightVariant?.addEventListener("change", () => {
      if (openedFromLink && location.href === incoming.href) {
        incoming.searchParams.set("compare", rightVariant.value);
        history.replaceState(history.state, "", incoming);
      }
      setupPair();
    });
    compareButton.addEventListener("click", () => {
      if (!paired.hidden) { resetMedia(); return; }
      resetMedia();
      if (variant) variant.value = "original";
      if (rightVariant) rightVariant.value = openedFromLink && incoming.searchParams.has("compare") ? deepComparison ?? "scene" : "scene";
      paired.hidden = false;
      dialogSource.hidden = true;
      setupPair();
      image.hidden = true;
      compareButton.textContent = "关闭对照";
    });
    paired.addEventListener("reset", () => {
      stop();
      for (const clip of pairVideos) {
        clip.removeAttribute("src");
        clip.load();
      }
    });
  }
  const close = el("button", { type: "submit" }, "关闭");
  const previous = el("button", { type: "button" }, "上一条");
  const next = el("button", { type: "button" }, "下一条");
  let matches = [];
  let current;
  let trigger;
  let videoRequest = 0;
  let openedFromLink = false;

  copy.addEventListener("click", async () => {
    const entry = current;
    const url = actionUrl(entry.id);
    try {
      await navigator.clipboard.writeText(url);
      if (dialog.open && current === entry) copy.textContent = "已复制";
    } catch {
      if (!dialog.open || current !== entry) return;
      copyField.value = url;
      copyField.hidden = false;
      copyField.focus({ preventScroll: true });
      copyField.setSelectionRange(0, url.length);
      copy.textContent = "手动复制";
    }
  });
  function resetMedia() {
    videoRequest++;
    dialogSource.hidden = false;
    if (!paired.hidden) {
      paired.hidden = true;
      paired.dispatchEvent(new Event("reset"));
      if (openedFromLink && location.href === incoming.href) {
        incoming.searchParams.delete("compare");
        history.replaceState(history.state, "", incoming);
      }
    }
    compareButton.textContent = "视频对照";
    playbackNote.textContent = "";
    videoLink.hidden = true;
    video.pause();
    video.removeAttribute("src");
    video.load();
    video.hidden = true;
    image.hidden = false;
    play.textContent = "播放短视频";
  }
  play.addEventListener("click", () => {
    if (!copyField.hidden) {
      copyField.setSelectionRange(0, 0);
      copyField.hidden = true;
      copy.textContent = "复制动作链接";
    }
    if (!video.hidden) { resetMedia(); return; }
    if (!paired.hidden) resetMedia();
    video.poster = resolveSitePath(current.image);
    video.src = resolveSitePath(current.video);
    video.hidden = false;
    image.hidden = true;
    play.textContent = "查看截图";
    const request = ++videoRequest;
    const url = video.src;
    void video.play().catch(error => {
      if (request !== videoRequest || error.name === "AbortError") return;
      resetMedia();
      playbackNote.textContent = "浏览器暂时无法播放此短片。";
      videoLink.href = url;
      videoLink.hidden = false;
    });
  });
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    resetMedia();
    if (openedFromLink) {
      openedFromLink = false;
      if (location.href === incoming.href) {
        incoming.searchParams.delete("action");
        incoming.searchParams.delete("compare");
        history.replaceState(history.state, "", incoming);
      }
    }
    if (trigger?.isConnected) trigger.focus();
  });
  function select(index) {
    const entry = matches[index];
    if (!entry) return;
    resetMedia();
    current = entry;
    compareButton.hidden = !comparison || entry.id !== "luna-s4-0";
    copy.textContent = "复制动作链接";
    copyField.hidden = true;
    previous.disabled = index === 0;
    next.disabled = index === matches.length - 1;
    const label = `${entry.name} · ${entry.label}`;
    title.textContent = label;
    image.src = resolveSitePath(entry.image);
    image.alt = label;
    original.href = image.src;
  }
  function step(offset) { select(matches.indexOf(current) + offset); }
  previous.addEventListener("click", () => step(-1));
  next.addEventListener("click", () => step(1));
  dialog.addEventListener("keydown", event => {
    if (event.target === video || event.target === copyField || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    step(event.key === "ArrowLeft" ? -1 : 1);
  });
  dialog.append(el("div", { class: "arena-gallery-dialog-head" }, title, el("form", { method: "dialog" }, close)),
    el("div", { class: "arena-gallery-tools arena-gallery-dialog-actions" }, previous, next, original, copy, play, compareButton, videoLink),
    copyField, playbackNote,
    dialogSource,
    el("div", { class: "arena-gallery-dialog-media" }, image, video, paired));

  function shown() {
    return entries.filter(entry => !character.value || entry.character === character.value);
  }
  function render() {
    matches = shown().filter(entry => !action.value || entry.label === action.value);
    count.textContent = `显示 ${matches.length} 条`;
    grid.replaceChildren(...matches.map((entry, index) => {
      const label = `${entry.name} · ${entry.label}`;
      const button = el("button", { type: "button", class: "arena-gallery-card" },
        el("img", { src: resolveSitePath(entry.image), alt: "", loading: "lazy", width: 540, height: 960 }),
        el("span", { class: "arena-gallery-caption" }, el("span", {}, label),
          el("span", { class: "arena-gallery-play-mark", "aria-hidden": "true" }, "▶")));
      button.addEventListener("click", () => {
        trigger = button;
        select(index);
        dialog.showModal();
      });
      return button;
    }));
  }
  function updateActions() {
    const previous = action.value;
    const labels = [...new Set(shown().map(entry => entry.label))];
    action.replaceChildren(el("option", { value: "" }, "全部动作"),
      ...labels.map(label => el("option", { value: label }, label)));
    if (labels.includes(previous)) action.value = previous;
    render();
  }
  character.addEventListener("change", updateActions);
  action.addEventListener("change", render);
  character.value = deepLink?.character ?? "luna";
  updateActions();

  const viewer = createArenaViewerDialog({ previewPath: entries.find(entry => entry.id === "luna-s4-0")?.image });
  const run = `https://github.com/Lovappen/tryjoy-public-ci/actions/runs/${manifest.runId}/attempts/${manifest.attempt}`;
  const node = el("section", { id: "arena-action-gallery", class: "arena-gallery", "aria-labelledby": "arena-gallery-title" },
    el("div", { class: "arena-gallery-heading" },
      el("h2", { id: "arena-gallery-title" }, "全角色动作图集"), viewer.entry),
    el("p", {}, `${ARENA_CHARACTERS.length} 个角色 · ${entries.length}/180 条完成（每条含截图和短片）`),
    el("p", { class: "arena-gallery-provenance" }, captureSource),
    el("p", {}, isWgpu ? "保留场景背景。" : "使用中性背景，隐藏场景与粒子特效。",
      " 使用原始角色与动作，每个动作选用一个固定全身机位，尽量减少遮挡。"),
    el("p", {}, "每段短片展示一个完整动作周期，超过 8 秒的动作会加速播放。各平台 APP 实测截图与运行帧率见跨端对照。"),
    el("p", { class: "arena-gallery-provenance" }, "来源 ", el("code", { title: manifest.sourceSha }, manifest.sourceSha.slice(0, 12)),
      el("button", { type: "button", title: manifest.sourceSha, onClick: async event => {
        const button = event.currentTarget;
        try { await navigator.clipboard.writeText(manifest.sourceSha); button.textContent = "已复制"; }
        catch { button.textContent = manifest.sourceSha; }
      } }, "复制 SHA"),
      " · ", el("a", { href: run }, `CI ${manifest.runId}`), " · ", el("time", { datetime: manifest.capturedAt }, manifest.capturedAt)),
    el("div", { class: "arena-gallery-tools" }, el("label", {}, "角色", character),
      el("label", {}, "动作", action), count, el("a", { href: "#sec-visual" }, "查看跨端对照")),
    grid, dialog, viewer.dialog);
  return {
    node,
    openViewer: viewer.open,
    mount() {
      viewer.mount();
      if (viewer.dialog.open) return;
      if (!deepLink || !node.isConnected || location.href !== incoming.href) return;
      const index = matches.indexOf(deepLink);
      if (index < 0) return;
      trigger = grid.children[index];
      select(index);
      openedFromLink = true;
      dialog.showModal();
      if (deepComparison) compareButton.click();
    },
    cleanup() {
      viewer.cleanup();
      openedFromLink = false;
      if (dialog.open) dialog.close();
      resetMedia();
    },
  };
}
