import { ARENA_ACTION_MANIFEST, ARENA_CHARACTERS, arenaActions } from "./arena-actions.js";
import { el, resolveSitePath } from "./nav.js";

export async function loadArenaGallery() {
  const response = await fetch(resolveSitePath(ARENA_ACTION_MANIFEST));
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("无法读取动作图集");
  const manifest = await response.json();
  const entries = arenaActions(manifest);
  const isWgpu = manifest.renderer === "wgpu";
  const captureSource = isWgpu
    ? "Ubuntu 24.04 · ThreeRT WGPU 离屏 · Vulkan 软件驱动 · 12 fps 导出"
    : "Ubuntu 24.04 · ThreeRT CPU 软件离屏渲染 · 12 fps 导出";
  const incoming = new URL(location.href);
  const requested = incoming.searchParams.getAll("action");
  const deepLink = requested.length === 1 && ["", "#arena-action-gallery"].includes(incoming.hash)
    ? entries.find(entry => entry.id === requested[0]) : undefined;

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
    el("div", { class: "arena-gallery-tools arena-gallery-dialog-actions" }, previous, next, original, copy, play, videoLink),
    copyField, playbackNote,
    el("p", { class: "arena-gallery-provenance arena-gallery-dialog-source" }, captureSource),
    el("div", { class: "arena-gallery-dialog-media" }, image, video));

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

  const run = `https://github.com/Lovappen/tryjoy-public-ci/actions/runs/${manifest.runId}/attempts/${manifest.attempt}`;
  const node = el("section", { id: "arena-action-gallery", class: "arena-gallery", "aria-labelledby": "arena-gallery-title" },
    el("h2", { id: "arena-gallery-title" }, "全角色动作图集"),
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
    grid, dialog);
  return {
    node,
    mount() {
      if (!deepLink || !node.isConnected || location.href !== incoming.href) return;
      const index = matches.indexOf(deepLink);
      if (index < 0) return;
      trigger = grid.children[index];
      select(index);
      openedFromLink = true;
      dialog.showModal();
    },
    cleanup() {
      openedFromLink = false;
      if (dialog.open) dialog.close();
      resetMedia();
    },
  };
}
