export const ARENA_ACTION_MANIFEST = "data/arena-actions.json";
export const ARENA_SCENE_COMPARISON = "data/arena-scene-comparison.json";

export function arenaSceneComparison(config, gallery) {
  const renditions = {
    three: "threert-sdk",
    sdkCurves: "threert-source-curves",
    sdkExport: "threert-unity-export",
    web: "threejs-web",
    camera: "threejs-s4-camera",
    curves: "threejs-source-curves",
    s4Curves: "threejs-s4-curves",
  };
  const keys = ["galleryRunId", "galleryAttempt", "threeStartMs", "durationMs", "scene", ...Object.keys(renditions)];
  function rendition(value, suffix) {
    if (!value || Object.keys(value).length !== 4 ||
        typeof value.sourceSha !== "string" || !/^[a-f0-9]{40}$/.test(value.sourceSha) ||
        typeof value.runId !== "string" || !/^[1-9][0-9]{0,19}$/.test(value.runId) ||
        typeof value.attempt !== "string" || !/^[1-9][0-9]{0,8}$/.test(value.attempt) ||
        !Number.isSafeInteger(value.startMs) || value.startMs < 0 ||
        value.startMs + config.durationMs > 8500) {
      throw new Error("Invalid Arena Scene video rendition");
    }
    return { ...value, video: `media/arena-3d/${value.sourceSha.slice(0, 12)}-${value.runId}-${value.attempt}-luna-s4-0-${suffix}.mp4` };
  }
  if (!gallery || !config || Object.keys(config).some(key => !keys.includes(key)) ||
      config.galleryRunId !== gallery.runId || config.galleryAttempt !== gallery.attempt ||
      ![config.threeStartMs, config.durationMs].every(Number.isSafeInteger) ||
      config.threeStartMs < 0 || config.durationMs < 250 || config.threeStartMs + config.durationMs > 8500) {
    throw new Error("Invalid Arena Scene comparison manifest");
  }
  const scene = rendition(config.scene, "flutter-scene");
  const optional = Object.fromEntries(Object.entries(renditions).map(([key, suffix]) =>
    [key, Object.hasOwn(config, key) ? rendition(config[key], suffix) : undefined]));
  if ((optional.camera || optional.curves) && !optional.web) {
    throw new Error("Arena S4 experiments require the original Three.js video");
  }
  if (optional.s4Curves && !(optional.web && optional.camera && optional.curves)) {
    throw new Error("Combined Arena S4 experiment requires the original, camera, and source curves videos");
  }
  if ((optional.sdkCurves || optional.sdkExport) && !optional.three) {
    throw new Error("Arena SDK curve experiments require the baseline SDK video");
  }
  return { ...config, scene, ...optional, videos: [scene, ...Object.values(optional)].filter(Boolean).map(item => item.video) };
}

export const ARENA_CHARACTERS = [
  ["luna", "Luna"], ["kitsune", "Kitsune"], ["lilith", "Lilith"],
  ["nako", "Nako"], ["queena", "Queena"], ["stella", "Stella"],
];

export function arenaActions(manifest) {
  const { sourceSha, runId, attempt, capturedAt, renderer } = manifest ?? {};
  const hasRenderer = Object.hasOwn(manifest ?? {}, "renderer");
  const keys = Object.keys(manifest ?? {});
  if (keys.length !== (hasRenderer ? 5 : 4) ||
      keys.some(key => !["sourceSha", "runId", "attempt", "capturedAt", "renderer"].includes(key)) ||
      (hasRenderer && renderer !== "wgpu") ||
      typeof sourceSha !== "string" || !/^[a-f0-9]{40}$/.test(sourceSha) ||
      typeof runId !== "string" || !/^[1-9][0-9]{0,19}$/.test(runId) ||
      typeof attempt !== "string" || !/^[1-9][0-9]{0,8}$/.test(attempt) ||
      typeof capturedAt !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(capturedAt) ||
      !Number.isFinite(Date.parse(capturedAt)) ||
      new Date(capturedAt).toISOString() !== (capturedAt.includes(".") ? capturedAt : capturedAt.replace(/Z$/, ".000Z"))) {
    throw new Error("Invalid Arena action gallery manifest");
  }
  const prefix = `media/arena-3d/${sourceSha.slice(0, 12)}-${runId}-${attempt}`;
  const entries = [];
  for (const [character, name] of ARENA_CHARACTERS) {
    const add = (key, label, clip) => {
      const id = `${character}-${key}-${clip}`;
      const stem = `${prefix}-${id}`;
      entries.push({ id, character, name, label: `${label} · ${clip === 0 ? "循环" : `触发 ${clip}`}`, image: stem + ".png", video: stem + ".mp4" });
    };
    for (let pose = 1; pose <= 6; pose++) {
      for (const clip of [0, 1]) add(`s${pose}`, `动作 ${pose}`, clip);
    }
    if (["kitsune", "queena", "stella"].includes(character)) {
      for (const [index, label] of ["后方", "面对面", "上方"].entries()) {
        for (let tier = 1; tier <= 4; tier++) {
          for (const clip of [0, 1, 2]) add(`p${index + 1}-${tier}`, `${label} · ${tier} 档`, clip);
        }
      }
    }
  }
  return entries;
}
