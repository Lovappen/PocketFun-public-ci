import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

const DEFAULT_CLIP = "Luna-4-default";
const FRAME_RATE = 12;
const REFERENCE_ASPECT = 540 / 960;
const FOCUS_START = 28 / FRAME_RATE;
const FOCUS_END = 36 / FRAME_RATE;
const FOOT_FRAME = 31 / FRAME_RATE;
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/avif"]);

function validateGlb(bytes) {
  if (!(bytes instanceof ArrayBuffer) || bytes.byteLength < 20) {
    throw new Error("请选择资源已内嵌的 GLB 文件。");
  }
  const view = new DataView(bytes);
  const jsonLength = view.getUint32(12, true);
  if (view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2 ||
      view.getUint32(8, true) !== bytes.byteLength || view.getUint32(16, true) !== 0x4e4f534a ||
      jsonLength % 4 !== 0 || jsonLength > bytes.byteLength - 20) {
    throw new Error("文件不是有效的 GLB 2.0。");
  }
  let binaryLength = -1;
  for (let offset = 20 + jsonLength; offset < bytes.byteLength;) {
    if (offset + 8 > bytes.byteLength) throw new Error("GLB 文件不完整。");
    const length = view.getUint32(offset, true);
    const type = view.getUint32(offset + 4, true);
    if (length % 4 !== 0 || length > bytes.byteLength - offset - 8 ||
        type === 0x4e4f534a || (type === 0x004e4942 && binaryLength !== -1)) {
      throw new Error("GLB 文件结构无效。");
    }
    if (type === 0x004e4942) binaryLength = length;
    offset += 8 + length;
  }
  let document;
  try {
    document = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(bytes, 20, jsonLength)));
  } catch {
    throw new Error("无法读取 GLB 文件结构。");
  }
  if (document?.asset?.version !== "2.0") throw new Error("文件不是有效的 GLB 2.0。");

  // Reject URI references before a loader can resolve them. Only embedded
  // raster images are accepted and the loader creates their own blob URLs.
  const pending = [document];
  while (pending.length) {
    for (const [key, value] of Object.entries(pending.pop())) {
      if (key.toLowerCase() === "uri") throw new Error("GLB 引用了外部资源。请上传资源已内嵌的文件。");
      if (value && typeof value === "object") pending.push(value);
    }
  }
  const buffers = document.buffers ?? [];
  if (!Array.isArray(buffers) || buffers.length > 1 ||
      buffers.some(buffer => !Number.isInteger(buffer?.byteLength) || buffer.byteLength < 0 ||
        binaryLength < buffer.byteLength || binaryLength - buffer.byteLength > 3)) {
    throw new Error("GLB 的模型数据不完整。");
  }
  const images = document.images ?? [];
  if (!Array.isArray(images) || images.some(image =>
    !IMAGE_TYPES.has(image?.mimeType) || !Number.isInteger(image.bufferView) || image.bufferView < 0)) {
    throw new Error("GLB 贴图须内嵌为 PNG、JPEG、WebP 或 AVIF。");
  }
}

function disposeModel(scenes) {
  const geometries = new Set(), materials = new Set(), textures = new Set();
  const skeletons = new Set(), images = new Set();
  for (const scene of scenes) scene.traverse(node => {
    if (node.geometry) geometries.add(node.geometry);
    if (node.skeleton) skeletons.add(node.skeleton);
    if (node.material) for (const material of [node.material].flat()) materials.add(material);
  });
  for (const material of materials) {
    for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
    material.dispose();
  }
  for (const texture of textures) {
    if (texture.image?.close) images.add(texture.image);
    texture.dispose();
  }
  for (const image of images) image.close();
  for (const geometry of geometries) geometry.dispose();
  for (const skeleton of skeletons) skeleton.dispose();
}

function setS4View(camera, target) {
  camera.position.set(0, 1.4, 1.63);
  camera.rotation.set(THREE.MathUtils.degToRad(-16), 0, 0);
  camera.getWorldDirection(target).multiplyScalar(1.63 / -target.z).add(camera.position);
}

const TRACK_PATH = { quaternion: "rotation", position: "translation", scale: "scale" };

function motionPath(path) {
  return path.split("/").map(part => part.replace(/[^a-z0-9]/gi, "").toLowerCase()).join("/");
}

class MotionInterpolant extends THREE.Interpolant {
  copySampleValue_(index) {
    const size = this.valueSize;
    const start = (index * 3 + 1) * size;
    for (let i = 0; i < size; i++) this.resultBuffer[i] = this.sampleValues[start + i];
    return this.resultBuffer;
  }

  interpolate_(right, start, time, end) {
    const size = this.valueSize;
    const span = end - start;
    const t = (time - start) / span, t2 = t * t, t3 = t2 * t;
    const from = (right * 3 - 2) * size;
    const to = (right * 3 + 1) * size;
    const values = this.sampleValues;
    const result = this.resultBuffer;
    for (let i = 0; i < size; i++) {
      result[i] = (2 * t3 - 3 * t2 + 1) * values[from + i] +
        (t3 - 2 * t2 + t) * span * values[from + size + i] +
        (-2 * t3 + 3 * t2) * values[to + i] +
        (t3 - t2) * span * values[to - size + i];
    }
    if (size === 4) {
      const length = Math.hypot(result[0], result[1], result[2], result[3]);
      if (!(length > 1e-8)) throw new Error("源动作曲线产生了无效的旋转。");
      for (let i = 0; i < size; i++) result[i] /= length;
    }
    return result;
  }
}

function posesMatch(a, b, rotation, tolerance) {
  if (rotation) {
    const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
    const length = Math.hypot(a[0], a[1], a[2], a[3]) * Math.hypot(b[0], b[1], b[2], b[3]);
    return length > 0 && 2 * Math.acos(Math.min(1, Math.abs(dot) / length)) <= tolerance;
  }
  return a.every((value, index) => Math.abs(value - b[index]) <= tolerance);
}

function prepareSourceMotion(model, original, motion) {
  const mismatch = () => new Error("源动作与此 GLB 的骨骼、关键帧或时长不匹配。");
  if (Math.abs(original.duration - motion.duration) > 1e-4 || !Array.isArray(motion.tracks)) {
    throw mismatch();
  }
  const source = new Map();
  for (const track of motion.tracks) {
    if (typeof track.nodePath !== "string" || !track.nodePath || track.interpolation !== "CUBICSPLINE" ||
        !["rotation", "translation", "scale"].includes(track.path)) throw mismatch();
    const key = track.path + ":" + motionPath(track.nodePath);
    if (source.has(key)) throw mismatch();
    source.set(key, track);
  }
  const { associations, json } = model.parser;
  let replaced = 0;
  const tracks = original.tracks.map(track => {
    const binding = THREE.PropertyBinding.parseTrackName(track.name);
    const property = TRACK_PATH[binding.propertyName];
    if (!property) return track;
    const rotation = property === "rotation";
    const size = rotation ? 4 : 3;
    const originalValues = track.createInterpolant(new Float32Array(size));
    const first = originalValues.evaluate(track.times[0]).slice();
    const active = track.times.some(time => !posesMatch(
      first, originalValues.evaluate(time), rotation, rotation ? 3e-5 : 1e-5));
    if (!active) return track;

    const node = THREE.PropertyBinding.findNode(model.scene, binding.nodeName);
    if (!node) throw mismatch();
    const ancestors = [];
    for (let parent = node; parent && parent !== model.scene; parent = parent.parent) {
      const index = associations.get(parent)?.nodes;
      ancestors.push(json.nodes[index]?.name ?? parent.name);
    }
    const nodePath = motionPath(ancestors.reverse().join("/"));
    const access = path => source.get(property + ":" + path);
    const match = access(nodePath) ?? access(nodePath.replace(/^rootnode\//, ""));
    if (!match || !Array.isArray(match.times) || !Array.isArray(match.values) ||
        match.times.length !== track.times.length || match.values.length !== track.times.length * size * 3 ||
        !match.values.every(Number.isFinite)) throw mismatch();
    for (const [index, time] of match.times.entries()) {
      if (!Number.isFinite(time) || Math.abs(time - track.times[index]) > 1e-4) throw mismatch();
      const from = (index * 3 + 1) * size;
      if (!posesMatch(match.values.slice(from, from + size),
        originalValues.evaluate(track.times[index]), rotation, rotation ? 0.001 : 1e-4)) throw mismatch();
    }

    const Track = rotation ? THREE.QuaternionKeyframeTrack : THREE.VectorKeyframeTrack;
    const replacement = new Track(track.name, match.times, match.values);
    replacement.getValueSize = () => size;
    replacement.createInterpolant = result =>
      new MotionInterpolant(replacement.times, replacement.values, size, result);
    replaced++;
    return replacement;
  });
  if (!replaced) throw mismatch();
  return new THREE.AnimationClip(original.name, original.duration, tracks);
}

export async function createArenaViewer(canvas, fileBytes, { onTime, onError } = {}) {
  validateGlb(fileBytes);
  const manager = new THREE.LoadingManager();
  manager.setURLModifier(url => {
    if (url.startsWith("blob:")) return url;
    throw new Error("GLB 引用了外部资源。");
  });
  let model;
  try {
    model = await new GLTFLoader(manager).parseAsync(fileBytes, "");
  } catch (error) {
    throw new Error("无法读取 GLB 模型。请确认文件完整且使用了支持的格式。", { cause: error });
  }
  const clips = model.animations.filter(clip => Number.isFinite(clip.duration) && clip.duration > 0);
  let clip = clips.find(candidate => candidate.name === DEFAULT_CLIP) ?? clips[0];
  let renderer, controls, observer, environment, mixer;
  let action, pendingFrame, previous, cameraPreset = "default", sourceClip;
  let sourceEnabled = false;
  let seconds = 0, playing = true, focused = false, disposed = false, contextLost = false;
  let previousWidth = 0, previousHeight = 0, previousRatio = 0;
  const originalTouchAction = canvas.style.touchAction;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(13, REFERENCE_ASPECT, 0.01, 100);
  const feet = new Map();
  let screenLeftFoot;

  function notifyTime() {
    onTime?.(seconds);
  }

  function sample(time) {
    action.enabled = true;
    action.paused = false;
    mixer.setTime(time);
  }

  function measure() {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return false;
    const ratio = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(2_000_000 / (width * height)));
    if (width !== previousWidth || height !== previousHeight || ratio !== previousRatio) {
      renderer.setPixelRatio(ratio);
      renderer.setSize(width, height, false);
      previousWidth = width;
      previousHeight = height;
      previousRatio = ratio;
    }
    camera.aspect = width / height;
    const fov = { default: 13, s4: 60, foot: 34 }[cameraPreset];
    const aspectScale = Math.max(1, REFERENCE_ASPECT / camera.aspect);
    const adapted = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(fov / 2)) * aspectScale));
    if (camera.fov !== adapted || camera.aspect !== camera.userData.lastAspect) {
      camera.fov = adapted;
      camera.updateProjectionMatrix();
      camera.userData.lastAspect = camera.aspect;
    }
    return true;
  }

  function interval() {
    return focused ? [FOCUS_START, FOCUS_END] : [0, clip.duration];
  }

  function queue() {
    if (pendingFrame === undefined && !disposed && !contextLost) {
      pendingFrame = requestAnimationFrame(draw);
    }
  }

  function draw(now) {
    pendingFrame = undefined;
    if (disposed || contextLost) return;
    try {
      if (playing && previous !== undefined) {
        const [start, end] = interval();
        const elapsed = Math.min(0.1, Math.max(0, (now - previous) / 1000));
        seconds = start + THREE.MathUtils.euclideanModulo(seconds - start + elapsed, end - start);
        sample(seconds);
      }
      previous = playing ? now : undefined;
      if (measure()) renderer.render(scene, camera);
      notifyTime();
      if (playing) queue();
    } catch (error) {
      playing = false;
      onError?.(new Error("3D 画面无法继续渲染。请重新打开查看器。", { cause: error }));
    }
  }

  function stopFrame() {
    if (pendingFrame !== undefined) cancelAnimationFrame(pendingFrame);
    pendingFrame = undefined;
    previous = undefined;
  }

  function onContextLost(event) {
    event.preventDefault();
    contextLost = true;
    playing = false;
    stopFrame();
    onError?.(new Error("3D 渲染已中断。请重新打开查看器。"));
  }

  function chooseScreenLeftFoot() {
    const s4Clip = clips.find(candidate => candidate.name === DEFAULT_CLIP);
    if (!s4Clip || feet.size < 2) return [...feet.values()][0];
    const projection = new THREE.PerspectiveCamera(60, REFERENCE_ASPECT, 0.01, 100);
    setS4View(projection, new THREE.Vector3());
    projection.updateMatrixWorld(true);
    sample(FOOT_FRAME);
    scene.updateMatrixWorld(true);
    const projected = [...feet.values()].map(foot => ({
      foot,
      point: (foot.toe ?? foot.ankle).getWorldPosition(new THREE.Vector3()).project(projection),
    }));
    sample(seconds);
    const lower = projected.filter(({ point }) =>
      Math.abs(point.x) <= 1 && point.y >= -1 && point.y < 0 && Math.abs(point.z) < 1);
    return (lower.length ? lower : projected).sort((a, b) => a.point.x - b.point.x)[0].foot;
  }

  function setCamera(preset) {
    if (disposed || !["default", "s4", "foot"].includes(preset)) return;
    cameraPreset = preset;
    if (preset === "s4") {
      setS4View(camera, controls.target);
    } else if (preset === "foot" && screenLeftFoot) {
      scene.updateMatrixWorld(true);
      const { ankle, toe } = screenLeftFoot;
      (ankle ?? toe).getWorldPosition(controls.target);
      if (ankle && toe) controls.target.lerp(toe.getWorldPosition(new THREE.Vector3()), 0.55);
      camera.position.copy(controls.target).add(new THREE.Vector3(-0.28, 0.20, 0.53));
    } else {
      if (preset === "foot") cameraPreset = "default";
      camera.position.set(-5.04, 3.72, 6);
      controls.target.set(0, 0.84, 0);
    }
    controls.update();
    queue();
  }

  function seek(time) {
    if (disposed || !Number.isFinite(time)) return;
    const [start, end] = interval();
    seconds = THREE.MathUtils.clamp(time, start, end);
    sample(seconds);
    previous = undefined;
    notifyTime();
    queue();
  }

  function selectAction(animation) {
    action?.stop();
    action = mixer.clipAction(animation).reset().setLoop(THREE.LoopOnce, 1);
    action.clampWhenFinished = true;
    action.play();
  }

  function changeClip(next) {
    clip = next;
    focused = false;
    selectAction(sourceEnabled && sourceClip.name === clip.name ? sourceClip : clip);
    seconds = 0;
    sample(seconds);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    playing = false;
    stopFrame();
    observer?.disconnect();
    controls?.dispose();
    canvas.style.touchAction = originalTouchAction;
    canvas.removeEventListener("webglcontextlost", onContextLost);
    mixer?.stopAllAction();
    mixer?.uncacheRoot(model.scene);
    sourceClip = undefined;
    disposeModel(model.scenes);
    environment?.dispose();
    renderer?.dispose();
    scene.clear();
  }

  try {
    if (!clip) throw new Error("GLB 没有可播放的动画。");
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    } catch (error) {
      throw new Error("当前浏览器无法启动 3D 渲染。", { cause: error });
    }
    scene.background = new THREE.Color(0xeeeeee);
    const generator = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    try {
      environment = generator.fromScene(room);
      scene.environment = environment.texture;
    } finally {
      room.dispose();
      generator.dispose();
    }
    scene.add(model.scene);
    mixer = new THREE.AnimationMixer(model.scene);
    changeClip(clip);
    model.scene.traverse(node => {
      if (!node.isBone) return;
      const match = /^bip001([lr])(foot|toe0)$/.exec(node.name.replace(/[^a-z0-9]/gi, "").toLowerCase());
      if (!match) return;
      if (!feet.has(match[1])) feet.set(match[1], {});
      feet.get(match[1])[match[2] === "foot" ? "ankle" : "toe"] = node;
    });
    screenLeftFoot = chooseScreenLeftFoot();
    controls = new OrbitControls(camera, canvas);
    controls.enableDamping = false;
    controls.addEventListener("change", queue);
    canvas.addEventListener("webglcontextlost", onContextLost);
    observer = new ResizeObserver(queue);
    observer.observe(canvas);
    setCamera("default");
  } catch (error) {
    dispose();
    throw error;
  }

  return {
    clips: clips.map(({ name, duration }) => ({ name, duration })),
    get clipName() { return clip.name; },
    get duration() { return clip.duration; },
    get time() { return seconds; },
    get playing() { return playing; },
    get focused() { return focused; },
    play() {
      if (disposed || contextLost || playing) return;
      playing = true;
      previous = undefined;
      notifyTime();
      queue();
    },
    pause() {
      if (disposed || !playing) return;
      playing = false;
      stopFrame();
      notifyTime();
      queue();
    },
    seek,
    step(deltaFrames) {
      if (disposed || !Number.isFinite(deltaFrames)) return;
      playing = false;
      stopFrame();
      seek(seconds + deltaFrames / FRAME_RATE);
    },
    setFocus(value) {
      if (disposed) return;
      focused = Boolean(value) && clip.name === DEFAULT_CLIP && clip.duration >= FOCUS_END;
      const [start, end] = interval();
      seek(focused && (seconds < start || seconds >= end) ? start : seconds);
    },
    setCamera,
    useMotion(motion) {
      if (disposed) return;
      const target = clips.find(candidate => candidate.name === motion?.name);
      if (!target || !Number.isFinite(motion.duration)) {
        throw new Error("此 GLB 中没有同名、有效的原始动作。");
      }
      const next = prepareSourceMotion(model, target, motion);
      const oldSource = sourceClip;
      const selectingNewClip = target !== clip;
      clip = target;
      sourceClip = next;
      if (selectingNewClip) focused = false;
      seconds = Math.min(seconds, target.duration);
      selectAction(sourceEnabled ? sourceClip : clip);
      if (oldSource) mixer.uncacheClip(oldSource);
      sample(seconds);
      previous = undefined;
      notifyTime();
      queue();
    },
    setSourceMotion(enabled) {
      if (disposed) return;
      const useSource = Boolean(enabled);
      if (useSource && sourceClip?.name !== clip.name) throw new Error("请先导入当前动作的源曲线。");
      if (useSource === sourceEnabled) return;
      sourceEnabled = useSource;
      selectAction(useSource ? sourceClip : clip);
      sample(seconds);
      previous = undefined;
      notifyTime();
      queue();
    },
    setClip(name) {
      if (disposed || name === clip.name) return;
      const next = clips.find(candidate => candidate.name === name);
      if (!next) return;
      if (sourceClip?.name !== next.name) sourceEnabled = false;
      changeClip(next);
      previous = undefined;
      notifyTime();
      queue();
    },
    dispose,
  };
}
