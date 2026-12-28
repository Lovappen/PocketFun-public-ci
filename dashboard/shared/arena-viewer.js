import { el, resolveSitePath } from "./nav.js";

const DB_NAME = "pocketfun-arena-viewer";
const EXPECTED_FILE = "luna_skin.glb";
const SOURCE_URL = "https://github.com/Lovappen/PocketFun/raw/0ed156b3ea43dc5f0e3b01fd56a533eb6b52a0ba/games/arena/assets/luna_skin.glb";
const CAMERAS = [["default", "全身"], ["s4", "S4 机位"], ["foot", "脚踝特写"]];

async function modelStorage(mode, operation) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    let blocked = false;
    request.onupgradeneeded = () => request.result.createObjectStore("models");
    request.onsuccess = () => blocked ? request.result.close() : resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => {
      blocked = true;
      reject(new Error("Arena model storage is blocked"));
    };
  });
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction("models", mode);
      const request = operation(transaction.objectStore("models"));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

function clipLabel(name) {
  const clip = /^luna-(\d+)-(default|action-(\d+))$/i.exec(name);
  return clip ? `Luna · 动作 ${clip[1]} · ${clip[2] === "default" ? "循环" : `触发 ${clip[3]}`}` : name;
}

export function createArenaViewerDialog({ previewPath } = {}) {
  const button = (label, attrs) => el("button", { type: "button", ...attrs }, label);
  const entryUrl = new URL(resolveSitePath("games/arena-3d/"));
  entryUrl.searchParams.set("viewer", "3d");
  entryUrl.hash = "arena-action-gallery";
  const entry = el("a", { class: "arena-viewer-entry", href: entryUrl.href }, "实时 3D");
  const dialog = el("dialog", { class: "arena-viewer-dialog", "aria-labelledby": "arena-viewer-title" });
  const close = button("关闭", { autofocus: "" });
  const fileInput = el("input", {
    type: "file", id: "arena-viewer-file", accept: ".glb,model/gltf-binary",
    class: "arena-viewer-file-input", "aria-label": "选择 GLB 文件",
  });
  const filePicker = el("label", { for: "arena-viewer-file", class: "arena-viewer-pick" }, "选择本地 GLB");
  const motionInput = el("input", {
    type: "file", id: "arena-viewer-motion-file", accept: ".anim",
    class: "arena-viewer-file-input", "aria-label": "选择 Unity 动画文件",
    "aria-describedby": "arena-viewer-motion-status",
  });
  const motionPicker = el("label", { for: "arena-viewer-motion-file", class: "arena-viewer-pick" }, "导入 Unity 动画");
  const originalMotion = button("A · 原 GLB", { "aria-pressed": "true" });
  const importedMotion = button("B · Unity 导出曲线", { "aria-pressed": "false" });
  const motionDownload = button("下载动画 JSON");
  const motionStatus = el("p", { id: "arena-viewer-motion-status", class: "arena-viewer-status", role: "status" });
  const motionOptions = el("div", { class: "arena-viewer-files arena-viewer-motion-options", hidden: "" },
    el("div", { class: "arena-viewer-motion-switch", role: "group", "aria-label": "动画来源对照" },
      originalMotion, importedMotion), motionDownload);
  const motionTools = el("div", { class: "arena-viewer-motion-tools", hidden: "" },
    motionInput, motionPicker, motionOptions, motionStatus);
  const remember = el("input", { type: "checkbox" });
  const clear = button("清除本地模型");
  const status = el("p", { class: "arena-viewer-status", role: "status" });
  const storageStatus = el("p", { class: "arena-viewer-status", role: "status" });
  const placeholder = el("div", { class: "arena-viewer-placeholder" },
    el("strong", {}, EXPECTED_FILE),
    el("p", {}, "选择或拖入 GLB 后即可播放。"),
    el("a", { href: SOURCE_URL, target: "_blank", rel: "noopener noreferrer" }, "从私仓下载 Luna（约 50 MB）"));
  const preview = previewPath ? el("img", { class: "arena-viewer-preview", alt: "", "aria-hidden": "true" }) : null;
  const stage = el("div", { class: "arena-viewer-stage" }, preview, placeholder);
  const clip = el("select", { "aria-label": "动画片段" });
  const play = button("播放");
  const prev = button("上一帧");
  const next = button("下一帧");
  const focus = button("循环 2.33–3.00 秒", { "aria-pressed": "false" });
  const position = el("input", { type: "range", min: "0", max: "0", step: "any", value: "0", "aria-label": "播放进度" });
  const clock = el("output", { class: "arena-viewer-clock", "aria-hidden": "true" }, "0.00 / 0.00 秒");
  const cameraButtons = new Map(CAMERAS.map(([key, label]) =>
    [key, button(label, { "aria-pressed": String(key === "default") })]));
  const controls = el("fieldset", { class: "arena-viewer-controls", "aria-label": "动画与机位控制", disabled: "", hidden: "" },
    el("label", { class: "arena-viewer-clip" }, "动画片段", clip),
    el("div", { class: "arena-viewer-transport" }, prev, play, next),
    el("div", { class: "arena-viewer-scrubber" }, position, clock),
    focus,
    el("div", { class: "arena-viewer-cameras", role: "group", "aria-label": "机位预设" }, [...cameraButtons.values()]));
  const gestures = el("p", { class: "arena-viewer-hint", hidden: "" }, "拖动旋转 · 双指或滚轮缩放");
  dialog.append(
    el("header", { class: "arena-viewer-header" },
      el("div", {}, el("h3", { id: "arena-viewer-title" }, "实时 3D"),
        el("p", {}, "Three.js WebGL")), close),
    el("div", { class: "arena-viewer-files arena-viewer-model-picker" }, fileInput, filePicker, motionTools),
    stage, gestures, controls,
    el("div", { class: "arena-viewer-files" },
      el("label", { class: "arena-viewer-remember" }, remember, "在此浏览器记住模型"), clear),
    el("p", { class: "arena-viewer-hint" }, "本地模型只在此设备读取。勾选后可在同一浏览器里再次打开。"),
    status, storageStatus);

  let engine;
  let canvas;
  let currentFile;
  let motion;
  let motionFileName;
  let preferImported = false;
  let motionRequest = 0;
  let generation = 0;
  let busy = false;
  let cachePresent = false;
  let camera = "default";
  let storageQueue = Promise.resolve();
  let storageVersion = 0;

  function syncTime() {
    const time = engine?.time ?? 0;
    const duration = engine?.duration ?? 0;
    position.value = String(time);
    clock.textContent = `${time.toFixed(2)} / ${duration.toFixed(2)} 秒`;
  }

  function isMotionClip() {
    return Boolean(engine && motion && engine.clipName.toLowerCase() === motion.name.toLowerCase());
  }

  function describeMotion() {
    if (!motion) {
      motionStatus.textContent = "选择本地 .anim，例如 Luna-4-default.anim。";
      return;
    }
    const active = isMotionClip()
      ? preferImported ? "当前显示 B · Unity 导出曲线。" : "当前显示 A · 原 GLB。"
      : `切回 ${clipLabel(motion.name)} 可使用 A/B 对照。`;
    motionStatus.textContent = `${motionFileName} · ${active}`;
  }

  function sync() {
    const duration = engine?.duration ?? 0;
    controls.disabled = controls.hidden = gestures.hidden = !engine;
    if (preview) preview.hidden = Boolean(engine);
    position.max = String(duration);
    syncTime();
    play.textContent = engine?.playing ? "暂停" : "播放";
    focus.disabled = !engine || !/^luna-4-default$/i.test(engine.clipName) || duration < 3;
    focus.setAttribute("aria-pressed", String(Boolean(engine?.focused)));
    if (engine) clip.value = engine.clipName;
    motionTools.hidden = !engine;
    motionInput.disabled = !engine;
    motionOptions.hidden = !motion;
    const canCompare = isMotionClip();
    originalMotion.disabled = importedMotion.disabled = !canCompare;
    originalMotion.setAttribute("aria-pressed", String(canCompare && !preferImported));
    importedMotion.setAttribute("aria-pressed", String(canCompare && preferImported));
    motionDownload.disabled = !motion;
    clear.disabled = !busy && !currentFile && !cachePresent && !remember.checked;
    filePicker.textContent = engine ? "更换本地 GLB" : "选择本地 GLB";
    for (const [key, control] of cameraButtons) control.setAttribute("aria-pressed", String(camera === key));
  }

  function release() {
    generation++;
    engine?.dispose();
    engine = undefined;
    canvas?.remove();
    canvas = undefined;
    currentFile = undefined;
    motion = undefined;
    motionFileName = undefined;
    preferImported = false;
    motionRequest++;
    busy = false;
    clip.replaceChildren();
    fileInput.value = "";
    motionInput.value = "";
    describeMotion();
    camera = "default";
    placeholder.hidden = false;
    stage.removeAttribute("aria-busy");
    sync();
  }

  function updateStorage(file) {
    const version = ++storageVersion;
    const save = Boolean(file);
    storageStatus.textContent = "";
    storageQueue = storageQueue.then(async () => {
      try {
        await modelStorage("readwrite", store => save ? store.put(file, EXPECTED_FILE) : store.delete(EXPECTED_FILE));
        cachePresent = save;
        if (version === storageVersion && dialog.open) {
          storageStatus.textContent = save ? "模型已保存在此浏览器。" : "已清除浏览器中的模型。";
        }
      } catch {
        if (version === storageVersion && dialog.open) {
          if (save) remember.checked = false;
          storageStatus.textContent = save ? "浏览器无法保存模型，本次仍可播放。" : "浏览器未能清除保存的模型，请重试。";
        }
      }
      sync();
    });
  }

  async function loadModel(name, readBytes, file, restored = false) {
    release();
    const request = generation;
    busy = true;
    stage.setAttribute("aria-busy", "true");
    status.textContent = `正在读取 ${name}…`;
    sync();
    const surface = el("canvas", { "aria-label": "Luna 实时 3D 画面" });
    canvas = surface;
    stage.append(surface);
    try {
      const bytes = await readBytes();
      if (request !== generation || !dialog.open) return;
      const { createArenaViewer } = await import("./arena-viewer-engine.js");
      if (request !== generation || !dialog.open) return;
      const viewer = await createArenaViewer(surface, bytes, {
        onTime: () => { if (request === generation) syncTime(); },
        onMotionError: () => { if (request === generation) resetMotion(); },
        onError: () => {
          if (request !== generation) return;
          release();
          status.textContent = "实时画面已中断。请重新选择 GLB 文件。";
        },
      });
      if (request !== generation || !dialog.open) {
        viewer.dispose();
        return;
      }
      engine = viewer;
      currentFile = file;
      placeholder.hidden = true;
      clip.replaceChildren(...viewer.clips.map(({ name }) => el("option", { value: name }, clipLabel(name))));
      status.textContent = `正在查看 ${name}`;
      if (file && remember.checked && !restored) updateStorage(file);
    } catch {
      if (request !== generation) return;
      release();
      status.textContent = "无法打开该模型。请选择将纹理和缓冲区内嵌的 GLB，并确认浏览器支持 WebGL2。";
    } finally {
      if (request === generation) {
        busy = false;
        stage.removeAttribute("aria-busy");
        sync();
      }
    }
  }

  function useFile(file) {
    if (!file) return;
    if (!/\.glb$/i.test(file.name)) {
      status.textContent = `请选择 GLB 文件，例如 ${EXPECTED_FILE}。`;
      return;
    }
    void loadModel(file.name, () => file.arrayBuffer(), file);
  }

  async function useAnimation(file) {
    if (!file || !engine) return;
    const request = ++motionRequest;
    if (!/\.anim$/i.test(file.name)) {
      motionStatus.textContent = "请选择本地 Unity .anim 文件。";
      return;
    }
    const stem = file.name.slice(0, -5).toLowerCase();
    const clipName = engine.clips.find(({ name }) => name.toLowerCase() === stem)?.name ?? engine.clipName;
    motionStatus.textContent = `正在读取 ${file.name}…`;
    try {
      const [text, { readMotion }] = await Promise.all([file.text(), import("./arena-motion.js")]);
      if (request !== motionRequest || !dialog.open || !engine) return;
      const imported = readMotion(text, clipName);
      engine.useMotion(imported);
      engine.setSourceMotion(true);
      motion = imported;
      motionFileName = file.name;
      preferImported = true;
      describeMotion();
      sync();
    } catch {
      if (request === motionRequest) {
        engine?.setSourceMotion(false);
        motion = undefined;
        preferImported = false;
        sync();
        motionStatus.textContent = "无法导入动画。请选择与当前 GLB 片段对应的 Unity .anim 文件。";
      }
    }
  }

  function resetMotion() {
    motion = undefined;
    preferImported = false;
    motionStatus.textContent = "动画曲线无效，已切回原 GLB。";
    sync();
  }

  function selectMotion(useImported) {
    if (!isMotionClip()) return;
    try {
      engine.setSourceMotion(useImported);
    } catch {
      resetMotion();
      return;
    }
    preferImported = useImported;
    describeMotion();
    sync();
  }

  function downloadMotion() {
    if (!motion) return;
    const data = {
      name: motion.name,
      duration: motion.duration,
      tracks: motion.tracks.map(({ nodePath, path, times, values, interpolation }) =>
        ({ nodePath, path, times: Array.from(times), values: Array.from(values), interpolation })),
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data) + "\n"], { type: "application/json" }));
    const link = el("a", { href: url, download: `${motion.name.replace(/[^a-z0-9._-]/gi, "_")}.json` });
    dialog.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function restoreModel() {
    const request = generation;
    try {
      await storageQueue;
      const file = await modelStorage("readonly", store => store.get(EXPECTED_FILE));
      if (request !== generation || !dialog.open || !file) return;
      cachePresent = true;
      remember.checked = true;
      await loadModel(file.name, () => file.arrayBuffer(), file, true);
    } catch {
      if (request === generation && dialog.open) storageStatus.textContent = "暂时无法读取保存的模型。你仍可选择本地 GLB。";
    }
  }

  function open() {
    if (dialog.open || !dialog.isConnected) return;
    status.textContent = "";
    storageStatus.textContent = "";
    remember.checked = false;
    sync();
    dialog.showModal();
    if (preview && !preview.hasAttribute("src")) preview.src = resolveSitePath(previewPath);
    const url = new URL(location.href);
    url.searchParams.set("viewer", "3d");
    url.hash = "arena-action-gallery";
    if (url.href !== location.href) history.replaceState(history.state, "", url);
    void restoreModel();
  }

  function closeViewer() {
    if (!dialog.open) return;
    release();
    dialog.close();
    const url = new URL(location.href);
    if (url.searchParams.get("viewer") === "3d") {
      url.searchParams.delete("viewer");
      history.replaceState(history.state, "", url);
    }
  }

  entry.addEventListener("click", event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    open();
  });
  close.addEventListener("click", closeViewer);
  dialog.addEventListener("cancel", event => {
    event.preventDefault();
    closeViewer();
  });
  fileInput.addEventListener("change", () => {
    const [file] = fileInput.files;
    fileInput.value = "";
    useFile(file);
  });
  motionInput.addEventListener("change", () => {
    const [file] = motionInput.files;
    motionInput.value = "";
    void useAnimation(file);
  });
  originalMotion.addEventListener("click", () => selectMotion(false));
  importedMotion.addEventListener("click", () => selectMotion(true));
  motionDownload.addEventListener("click", downloadMotion);
  stage.addEventListener("dragover", event => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  });
  stage.addEventListener("drop", event => {
    event.preventDefault();
    useFile(event.dataTransfer.files[0]);
  });
  remember.addEventListener("change", () => {
    if (!remember.checked || currentFile) updateStorage(remember.checked ? currentFile : undefined);
    sync();
  });
  clear.addEventListener("click", () => {
    release();
    remember.checked = false;
    status.textContent = "";
    updateStorage();
    sync();
  });
  play.addEventListener("click", () => {
    if (engine?.playing) engine.pause();
    else engine?.play();
    sync();
  });
  prev.addEventListener("click", () => { engine?.step(-1); sync(); });
  next.addEventListener("click", () => { engine?.step(1); sync(); });
  focus.addEventListener("click", () => { if (engine) engine.setFocus(!engine.focused); sync(); });
  position.addEventListener("input", () => { engine?.seek(Number(position.value)); sync(); });
  clip.addEventListener("change", () => {
    engine?.setClip(clip.value);
    if (isMotionClip()) return selectMotion(preferImported);
    describeMotion();
    sync();
  });
  for (const [key, control] of cameraButtons) control.addEventListener("click", () => {
    engine?.setCamera(key);
    camera = key;
    sync();
  });

  function openDeepLink() {
    const url = new URL(location.href);
    const viewers = url.searchParams.getAll("viewer");
    if (url.hash === "#arena-action-gallery" && viewers.length === 1 && viewers[0] === "3d") open();
  }

  function suspend() {
    release();
    if (dialog.open) dialog.close();
  }

  return {
    entry,
    dialog,
    open,
    mount() {
      window.addEventListener("pagehide", suspend);
      window.addEventListener("pageshow", openDeepLink);
      openDeepLink();
    },
    cleanup() {
      window.removeEventListener("pagehide", suspend);
      window.removeEventListener("pageshow", openDeepLink);
      suspend();
    },
  };
}
