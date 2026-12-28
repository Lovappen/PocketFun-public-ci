const TRANSFORMS = [
  ["m_RotationCurves", "rotation", { x: 1, y: -1, z: -1, w: 1 }],
  ["m_PositionCurves", "translation", { x: -1, y: 1, z: 1 }],
  ["m_ScaleCurves", "scale", { x: 1, y: 1, z: 1 }],
];

function number(text) {
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text) ||
      !Number.isFinite(Number(text))) throw new Error(`Invalid Unity curve number: ${text}`);
  return Number(text) || 0;
}

function vector(text, axes) {
  const fields = new Map();
  if (!text.startsWith("{") || !text.endsWith("}")) throw new Error("Invalid Unity curve vector");
  for (const entry of text.slice(1, -1).split(",")) {
    const match = /^\s*([xyzw]):\s*(\S+)\s*$/.exec(entry);
    if (!match || !Object.hasOwn(axes, match[1]) || fields.has(match[1])) {
      throw new Error("Invalid Unity curve vector component");
    }
    fields.set(match[1], number(match[2]));
  }
  if (fields.size !== Object.keys(axes).length) throw new Error("Incomplete Unity curve vector");
  return Object.entries(axes).map(([axis, sign]) => fields.get(axis) * sign || 0);
}

function sections(sourceText) {
  const text = sourceText.replace(/\r\n?/g, "\n");
  if ([...text.matchAll(/^AnimationClip:[ \t]*$/gm)].length !== 1) {
    throw new Error("Expected a single Unity AnimationClip");
  }
  const headings = [...text.matchAll(/^  (\w+):[ \t]*(.*)$/gm)];
  const fields = new Map();
  for (const [index, heading] of headings.entries()) {
    const [, name, inline] = heading;
    if (fields.has(name)) throw new Error(`Duplicate Unity field: ${name}`);
    const start = heading.index + heading[0].length;
    const end = headings[index + 1]?.index ?? text.length;
    fields.set(name, (inline + text.slice(start, end)).trim());
  }
  return fields;
}

function reader(section, label) {
  const lines = section.split("\n").map(line => line.trim()).filter(Boolean);
  let index = 0;
  return {
    get done() { return index === lines.length; },
    peek: () => lines[index],
    take(field) {
      const line = lines[index++];
      if (!line?.startsWith(field + ":")) throw new Error(`Expected ${field} in ${label}`);
      let value = line.slice(field.length + 1).trim();
      if (value.startsWith("{") && !value.endsWith("}")) {
        while (index < lines.length && !value.endsWith("}")) value += " " + lines[index++];
      }
      return value;
    },
    expect(line) {
      if (lines[index++] !== line) throw new Error(`Expected ${line} in ${label}`);
    },
    path() {
      const parts = [this.take("path")];
      while (index < lines.length && !lines[index].startsWith("- ") && !/^\w+:/.test(lines[index])) {
        parts.push(lines[index++]);
      }
      const nodePath = parts.join(" ");
      if (!nodePath || nodePath.split("/").some(name => !name)) {
        throw new Error(`Invalid node path in ${label}`);
      }
      return nodePath;
    },
  };
}

function readTrack(input, path, axes, start, stop) {
  input.expect("serializedVersion: 2");
  input.expect("m_Curve:");
  const times = [], values = [];
  while (input.peek() === "- serializedVersion: 3") {
    input.expect("- serializedVersion: 3");
    const time = number(input.take("time"));
    if (time < start || time > stop || (times.length && time - start <= times.at(-1))) {
      throw new Error(`Invalid Unity ${path} key times`);
    }
    const value = vector(input.take("value"), axes);
    const inSlope = vector(input.take("inSlope"), axes);
    const outSlope = vector(input.take("outSlope"), axes);
    input.expect("tangentMode: 0");
    input.expect("weightedMode: 0");
    vector(input.take("inWeight"), axes);
    vector(input.take("outWeight"), axes);
    if (path === "rotation") {
      const length = Math.hypot(...value);
      if (Math.abs(length - 1) > 0.002) throw new Error("Invalid Unity rotation quaternion");
      for (let i = 0; i < value.length; i++) value[i] /= length;
    }
    times.push(time - start);
    values.push(...inSlope, ...value, ...outSlope);
  }
  input.expect("m_PreInfinity: 2");
  input.expect("m_PostInfinity: 2");
  input.expect("m_RotationOrder: 4");
  if (!times.length || times[0] !== 0 || times.at(-1) !== stop - start) {
    throw new Error(`Unity ${path} curve does not cover the clip duration`);
  }
  const nodePath = input.path();
  return { path, nodePath, times, values, interpolation: "CUBICSPLINE" };
}

function checkVisibilityCurve(section, start, stop) {
  if (section === "[]") return;
  const input = reader(section, "m_FloatCurves");
  const paths = new Set();
  // Always-on visibility bindings can be left in the existing model state.
  while (!input.done) {
    input.expect("- serializedVersion: 2");
    input.expect("curve:");
    input.expect("serializedVersion: 2");
    input.expect("m_Curve:");
    for (const expectedTime of [start, stop]) {
      input.expect("- serializedVersion: 3");
      if (number(input.take("time")) !== expectedTime) throw new Error("Unexpected visibility key time");
      input.expect("value: 1");
      input.expect("inSlope: Infinity");
      input.expect("outSlope: Infinity");
      input.expect("tangentMode: 103");
      input.expect("weightedMode: 0");
      input.expect("inWeight: 0");
      input.expect("outWeight: 0");
    }
    input.expect("m_PreInfinity: 2");
    input.expect("m_PostInfinity: 2");
    input.expect("m_RotationOrder: 4");
    input.expect("attribute: m_IsActive");
    const path = input.path();
    if (paths.has(path)) throw new Error(`Duplicate visibility binding: ${path}`);
    paths.add(path);
    input.expect("classID: 1");
    input.expect("script: {fileID: 0}");
    input.expect("flags: 16");
  }
}

export function exportUnityMotion(sourceText, clipName) {
  const fields = sections(sourceText);
  if (!clipName || fields.get("m_Name") !== clipName) throw new Error("Unity clip name does not match");
  if (fields.get("m_Compressed") !== "0") throw new Error("Compressed Unity animations are unsupported");
  // Editor curves duplicate the authored transforms and are never runtime inputs.
  const recognized = new Set([
    ...TRANSFORMS.map(([field]) => field), "m_FloatCurves", "m_CompressedRotationCurves",
    "m_EulerCurves", "m_PPtrCurves", "m_EditorCurves", "m_EulerEditorCurves", "m_HasMotionFloatCurves",
  ]);
  for (const field of fields.keys()) {
    if (field.endsWith("Curves") && !recognized.has(field)) {
      throw new Error(`Unrecognized Unity curve section: ${field}`);
    }
  }
  for (const field of ["m_CompressedRotationCurves", "m_EulerCurves", "m_PPtrCurves"]) {
    if (fields.get(field) !== "[]") throw new Error(`Unsupported Unity runtime section: ${field}`);
  }
  if (fields.get("m_HasMotionFloatCurves") !== "0") throw new Error("Unsupported Unity motion float curves");

  const settings = fields.get("m_AnimationClipSettings") ?? "";
  const start = number(/^\s*m_StartTime:\s*(\S+)\s*$/m.exec(settings)?.[1] ?? "");
  const stop = number(/^\s*m_StopTime:\s*(\S+)\s*$/m.exec(settings)?.[1] ?? "");
  if (start < 0 || stop <= start) throw new Error("Invalid Unity clip duration");
  if (!/^\s*m_HasAdditiveReferencePose:\s*0\s*$/m.test(settings) ||
      !/^\s*m_Mirror:\s*0\s*$/m.test(settings)) throw new Error("Unsupported Unity clip settings");
  checkVisibilityCurve(fields.get("m_FloatCurves") ?? "", start, stop);

  const tracks = [];
  for (const [section, path, axes] of TRANSFORMS) {
    const body = fields.get(section);
    if (body === "[]") continue;
    if (!body) throw new Error(`Missing Unity runtime section: ${section}`);
    const input = reader(body, section);
    const paths = new Set();
    while (!input.done) {
      input.expect("- curve:");
      const track = readTrack(input, path, axes, start, stop);
      if (paths.has(track.nodePath)) throw new Error(`Duplicate Unity ${path} track: ${track.nodePath}`);
      paths.add(track.nodePath);
      tracks.push(track);
    }
  }
  if (!tracks.length) throw new Error("Unity clip has no runtime transform curves");
  return { name: clipName, duration: stop - start, tracks };
}

export const readMotion = exportUnityMotion;
