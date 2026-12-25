var __commonJS = (cb, mod) => () => (mod || cb((mod = { exports: {} }).exports, mod), mod.exports);

// targets/wechat/template/binary-bridge.js
var require_binary_bridge = __commonJS((exports, module) => {
  var MAX_BYTES = 64 * 1024;
  var MAX_DEPTH = 32;
  function utf8(value, maxBytes) {
    let length = 0;
    for (const character of value) {
      const code = character.codePointAt(0);
      length += code < 128 ? 1 : code < 2048 ? 2 : code < 65536 ? 3 : 4;
      if (length > maxBytes)
        throw new Error("Pocket binary message exceeds size limit");
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    const put = (byte) => {
      bytes[offset++] = byte;
    };
    for (const character of value) {
      let code = character.codePointAt(0);
      if (code >= 55296 && code <= 57343)
        code = 65533;
      if (code < 128)
        put(code);
      else if (code < 2048) {
        put(192 | code >> 6);
        put(128 | code & 63);
      } else if (code < 65536) {
        put(224 | code >> 12);
        put(128 | code >> 6 & 63);
        put(128 | code & 63);
      } else {
        put(240 | code >> 18);
        put(128 | code >> 12 & 63);
        put(128 | code >> 6 & 63);
        put(128 | code & 63);
      }
    }
    return bytes;
  }
  function text(bytes) {
    let binary = "";
    for (let i = 0;i < bytes.length; i += 8192)
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
    return decodeURIComponent(escape(binary));
  }
  function encodeMessage(value, limit = MAX_BYTES) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 4 * 1024 * 1024)
      throw new Error("Invalid Pocket binary message limit");
    let bytes = new Uint8Array(Math.min(limit, 256));
    let view = new DataView(bytes.buffer);
    let offset = 0;
    const ancestors = new Set;
    function need(n) {
      if (n > limit - offset)
        throw new Error("Pocket binary message exceeds size limit");
      if (offset + n <= bytes.length)
        return;
      const grown = new Uint8Array(Math.min(limit, Math.max(offset + n, bytes.length * 2)));
      grown.set(bytes);
      bytes = grown;
      view = new DataView(bytes.buffer);
    }
    function u8(n) {
      need(1);
      bytes[offset++] = n;
    }
    function u32(n) {
      need(4);
      view.setUint32(offset, n, true);
      offset += 4;
    }
    function raw(value2) {
      u32(value2.length);
      need(value2.length);
      bytes.set(value2, offset);
      offset += value2.length;
    }
    function write(value2, depth) {
      if (depth > MAX_DEPTH)
        throw new Error("Pocket binary message nesting is too deep");
      if (value2 == null) {
        u8(0);
        return;
      }
      if (typeof value2 === "boolean") {
        u8(value2 ? 2 : 1);
        return;
      }
      if (typeof value2 === "number") {
        if (!Number.isFinite(value2))
          throw new Error("Pocket binary number must be finite");
        if (Number.isSafeInteger(value2)) {
          u8(3);
          need(8);
          view.setUint32(offset, value2 >>> 0, true);
          view.setInt32(offset + 4, Math.floor(value2 / 4294967296), true);
        } else {
          u8(4);
          need(8);
          view.setFloat64(offset, value2, true);
        }
        offset += 8;
        return;
      }
      if (typeof value2 === "string") {
        u8(5);
        raw(utf8(value2, limit - offset - 4));
        return;
      }
      if (value2 instanceof ArrayBuffer)
        value2 = new Uint8Array(value2);
      if (value2 instanceof Uint8Array) {
        u8(6);
        raw(value2);
        return;
      }
      if (typeof value2 !== "object")
        throw new Error("Unsupported Pocket binary value");
      if (ancestors.has(value2))
        throw new Error("Cyclic Pocket binary message");
      ancestors.add(value2);
      try {
        if (Array.isArray(value2)) {
          u8(7);
          u32(value2.length);
          for (let i = 0;i < value2.length; i++)
            write(value2[i], depth + 1);
        } else {
          const prototype = Object.getPrototypeOf(value2);
          if (prototype !== Object.prototype && prototype !== null)
            throw new Error("Pocket binary value must be a plain object");
          const keys = Object.keys(value2).filter((key) => value2[key] !== undefined && typeof value2[key] !== "function");
          u8(8);
          u32(keys.length);
          for (const key of keys) {
            raw(utf8(key, limit - offset - 4));
            write(value2[key], depth + 1);
          }
        }
      } finally {
        ancestors.delete(value2);
      }
    }
    if (!value || typeof value !== "object" || Array.isArray(value) || value instanceof Uint8Array)
      throw new Error("Pocket message root must be an object");
    u8(177);
    write(value, 0);
    return bytes.slice(0, offset);
  }
  function decodeMessage(bytes, limit = MAX_BYTES) {
    if (!(bytes instanceof Uint8Array) || bytes.length > limit)
      throw new Error("Invalid Pocket binary message size");
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 0;
    function need(n) {
      if (n > bytes.length - offset)
        throw new Error("Truncated Pocket binary message");
    }
    function u8() {
      need(1);
      return bytes[offset++];
    }
    function u32() {
      need(4);
      const n = view.getUint32(offset, true);
      offset += 4;
      return n;
    }
    function raw() {
      const n = u32();
      need(n);
      const value2 = bytes.slice(offset, offset + n);
      offset += n;
      return value2;
    }
    function read(depth) {
      if (depth > MAX_DEPTH)
        throw new Error("Pocket binary message nesting is too deep");
      const tag = u8();
      if (tag === 0)
        return null;
      if (tag === 1 || tag === 2)
        return tag === 2;
      if (tag === 3 || tag === 4) {
        need(8);
        const value2 = tag === 4 ? view.getFloat64(offset, true) : view.getInt32(offset + 4, true) * 4294967296 + view.getUint32(offset, true);
        offset += 8;
        if (!Number.isFinite(value2) || tag === 3 && !Number.isSafeInteger(value2))
          throw new Error("Invalid Pocket binary number");
        return value2;
      }
      if (tag === 5)
        return text(raw());
      if (tag === 6)
        return raw();
      if (tag === 7 || tag === 8) {
        const n = u32();
        if (n > bytes.length - offset)
          throw new Error("Invalid Pocket binary collection count");
        if (tag === 7) {
          const result2 = [];
          for (let i = 0;i < n; i++)
            result2.push(read(depth + 1));
          return result2;
        }
        const result = {};
        for (let i = 0;i < n; i++)
          Object.defineProperty(result, text(raw()), { value: read(depth + 1), writable: true, enumerable: true, configurable: true });
        return result;
      }
      throw new Error("Unknown Pocket binary tag");
    }
    if (u8() !== 177)
      throw new Error("Invalid Pocket binary message magic");
    const value = read(0);
    if (offset !== bytes.length || value === null || typeof value !== "object" || Array.isArray(value) || value instanceof Uint8Array)
      throw new Error("Invalid Pocket binary message root or trailing bytes");
    return value;
  }
  module.exports = { encodeMessage, decodeMessage };
});

// targets/wechat/template/host-compat.js
var require_host_compat = __commonJS((exports, module) => {
  var HOST_COMPAT_TARGETS = Object.freeze(["flutter", "web", "wechat"]);
  var WECHAT_CAPSULE_SPEC = Object.freeze({
    width: 87,
    height: 32,
    rightMargin: 7,
    topOffset: 4,
    statusBarHeight: 20,
    navBarHeight: 44,
    maxPackageBytes: 2 * 1024 * 1024,
    nativeCanvasDimension: 1365,
    browserCanvasDimension: 4096
  });
  var HAPTIC_TYPES = Object.freeze(["selection", "light", "medium", "heavy", "vibrate"]);
  var HAPTIC_MIN_INTERVAL_MS = 80;
  var DEEP_LINK_DEDUPE_WINDOW_MS = 250;
  var MAX_RECENT_DEEP_LINKS = 32;
  var MAX_WIDGET_SNAPSHOT_BYTES = 64 * 1024;
  var MAX_CLIPBOARD_TEXT_BYTES = 192 * 1024;
  var MAX_STORAGE_ITEM_BYTES = 1024 * 1024;
  var SHARED_HOST_CAPABILITY_LIST = Object.freeze([
    "platform.surface.get",
    "platform.systemUi.set",
    "platform.haptics.perform",
    "platform.links.initial",
    "platform.links.latest",
    "platform.widgets.publishSnapshot",
    "platform.widgets.drainActions",
    "platform.liveActivity.upsert",
    "platform.liveActivity.end",
    "clipboard.readText",
    "clipboard.writeText",
    "clipboard.hasText"
  ]);
  var SHARED_HOST_CAPABILITY_SET = new Set(SHARED_HOST_CAPABILITY_LIST);
  var SHARED_HOST_STREAM_TOPICS = Object.freeze([
    "platform.links.events",
    "platform.widgets.actions"
  ]);
  var SHARED_HOST_STREAM_TOPIC_SET = new Set(SHARED_HOST_STREAM_TOPICS);
  var WORKER_MAIN_THREAD_CAPABILITY_LIST = Object.freeze([
    "platform.systemUi.set",
    "platform.haptics.perform",
    "platform.links.initial",
    "platform.links.latest",
    "clipboard.readText",
    "clipboard.writeText",
    "clipboard.hasText"
  ]);
  var WORKER_MAIN_THREAD_CAPABILITY_SET = new Set(WORKER_MAIN_THREAD_CAPABILITY_LIST);
  function isRecord(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }
  function finiteNumber(value, fallback) {
    const num = Number(value);
    return Number.isFinite(num) ? num : fallback;
  }
  function clampNonNegative(value, max) {
    const num = finiteNumber(value, 0);
    if (num <= 0)
      return 0;
    return max !== undefined ? Math.min(max, num) : num;
  }
  function utf8ByteLength(text) {
    const str = String(text ?? "");
    if (typeof Buffer !== "undefined" && typeof Buffer.byteLength === "function") {
      return Buffer.byteLength(str, "utf8");
    }
    if (typeof TextEncoder === "function") {
      return new TextEncoder().encode(str).byteLength;
    }
    return unescape(encodeURIComponent(str)).length;
  }
  function hostError(code, message) {
    const err = new Error(message);
    err.code = code;
    return err;
  }
  function normalizeHostTarget(rawTarget) {
    if (rawTarget === "web" || rawTarget === "wechat" || rawTarget === "flutter") {
      return rawTarget;
    }
    return "flutter";
  }
  function computeWechatCapsuleRegion(logicalWidth, statusBarTop, explicitRect) {
    const width = Math.max(1, Math.floor(finiteNumber(logicalWidth, 375)));
    const topInset = Math.max(0, Math.floor(finiteNumber(statusBarTop, WECHAT_CAPSULE_SPEC.statusBarHeight)));
    if (isRecord(explicitRect) && finiteNumber(explicitRect.width, 0) > 0 && finiteNumber(explicitRect.height, 0) > 0) {
      const capW2 = Math.min(width, Math.max(1, Math.round(finiteNumber(explicitRect.width, WECHAT_CAPSULE_SPEC.width))));
      const capH2 = Math.max(1, Math.round(finiteNumber(explicitRect.height, WECHAT_CAPSULE_SPEC.height)));
      const capLeft2 = clampNonNegative(Math.round(finiteNumber(explicitRect.left, width - capW2 - WECHAT_CAPSULE_SPEC.rightMargin)), Math.max(0, width - capW2));
      const capTop2 = clampNonNegative(Math.round(finiteNumber(explicitRect.top, topInset + WECHAT_CAPSULE_SPEC.topOffset)));
      return {
        id: "wechat-capsule",
        kind: "occlusion",
        active: true,
        frame: { left: capLeft2, top: capTop2, width: capW2, height: capH2 },
        margins: { top: 0, left: 8, right: 0, bottom: 8 }
      };
    }
    const capW = Math.min(width, WECHAT_CAPSULE_SPEC.width);
    const capH = WECHAT_CAPSULE_SPEC.height;
    const capLeft = Math.max(0, width - capW - WECHAT_CAPSULE_SPEC.rightMargin);
    const capTop = topInset + WECHAT_CAPSULE_SPEC.topOffset;
    return {
      id: "wechat-capsule",
      kind: "occlusion",
      active: true,
      frame: { left: capLeft, top: capTop, width: capW, height: capH },
      margins: { top: 0, left: 8, right: 0, bottom: 8 }
    };
  }
  function resolveHostCompatViewport(rawTarget, options) {
    const target = normalizeHostTarget(rawTarget);
    const opts = isRecord(options) ? options : {};
    const defaultDims = target === "web" ? { width: 1023, height: 680 } : target === "wechat" ? { width: 375, height: 667 } : { width: 393, height: 852 };
    const width = Math.max(1, Math.floor(finiteNumber(opts.width, defaultDims.width)));
    const height = Math.max(1, Math.floor(finiteNumber(opts.height, defaultDims.height)));
    const rawSafe = isRecord(opts.safeArea) ? opts.safeArea : null;
    let top = rawSafe ? clampNonNegative(rawSafe.top, height) : target === "flutter" ? 59 : target === "wechat" ? WECHAT_CAPSULE_SPEC.statusBarHeight : 0;
    const right = rawSafe ? clampNonNegative(rawSafe.right, width) : 0;
    const bottom = rawSafe ? clampNonNegative(rawSafe.bottom, height) : target === "flutter" ? 34 : 0;
    const left = rawSafe ? clampNonNegative(rawSafe.left, width) : 0;
    const regions = [];
    if (Array.isArray(opts.reservedRegions)) {
      for (const item of opts.reservedRegions) {
        if (isRecord(item) && typeof item.id === "string" && isRecord(item.frame)) {
          regions.push({
            id: item.id,
            kind: item.kind === "division" ? "division" : "occlusion",
            active: item.active !== false,
            frame: {
              left: clampNonNegative(item.frame.left, width),
              top: clampNonNegative(item.frame.top, height),
              width: Math.max(0, finiteNumber(item.frame.width, 0)),
              height: Math.max(0, finiteNumber(item.frame.height, 0))
            },
            margins: isRecord(item.margins) ? {
              top: clampNonNegative(item.margins.top),
              right: clampNonNegative(item.margins.right),
              bottom: clampNonNegative(item.margins.bottom),
              left: clampNonNegative(item.margins.left)
            } : { top: 0, right: 0, bottom: 0, left: 0 }
          });
        }
      }
    } else if (target === "flutter" && width <= 440 && height >= 700 && opts.includeDefaultIsland !== false) {
      const islandW = Math.min(125, Math.max(60, width - 40));
      const islandLeft = Math.max(0, Math.round((width - islandW) / 2));
      regions.push({
        id: "display-feature-island",
        kind: "occlusion",
        active: true,
        frame: { left: islandLeft, top: 11, width: islandW, height: 37 },
        margins: { top: 0, right: 0, bottom: 0, left: 0 }
      });
    }
    if (target === "wechat") {
      const hasCapsule = regions.some((r) => r.id === "wechat-capsule");
      if (!hasCapsule && (opts.capsuleRect || opts.includeDefaultCapsule === true)) {
        const statusTop = clampNonNegative(opts.statusBarHeight ?? top, height);
        const capsule = computeWechatCapsuleRegion(width, statusTop, opts.capsuleRect);
        regions.push(capsule);
        if (opts.elevateCapsuleSafeArea === true) {
          top = Math.min(height, Math.max(top, capsule.frame.top + capsule.frame.height + 4));
        }
      }
    }
    if (opts.headless === true) {
      regions.push({
        id: "mini-app-close",
        kind: "occlusion",
        active: true,
        frame: {
          left: Math.max(0, width - right - 52),
          top: Math.min(Math.max(0, height - 44), top + 8),
          width: 44,
          height: 44
        },
        margins: { top: 0, left: 8, right: 0, bottom: 8 }
      });
    }
    return {
      hostTarget: target,
      width,
      height,
      safeArea: { top, right, bottom, left },
      keyboardInset: clampNonNegative(opts.keyboardInset, height),
      reservedRegions: regions
    };
  }
  function defaultHostSurfaceEnvironment(rawTarget, overrides) {
    const target = normalizeHostTarget(rawTarget);
    const extra = isRecord(overrides) ? overrides : {};
    const base = target === "web" ? {
      profileId: "macos-window",
      ecosystem: "apple",
      kind: "device",
      family: "desktop",
      renderMode: "fullColor",
      screenShape: "rect",
      inputModality: "pointer",
      isSystemSurface: false,
      cornerRadius: 12,
      contentPadding: 20
    } : target === "wechat" ? {
      profileId: "wechat-miniprogram",
      ecosystem: "apple",
      kind: "device",
      family: "phone",
      renderMode: "fullColor",
      screenShape: "rect",
      inputModality: "touch",
      isSystemSurface: false,
      cornerRadius: 18,
      contentPadding: 14
    } : {
      profileId: "iphone-16-pro",
      ecosystem: "apple",
      kind: "device",
      family: "phone",
      renderMode: "fullColor",
      screenShape: "rect",
      inputModality: "touch",
      isSystemSurface: false,
      cornerRadius: 46,
      contentPadding: 16
    };
    return {
      ...base,
      hostTarget: target,
      ...extra
    };
  }
  function isSharedHostCapability(capability) {
    return typeof capability === "string" && SHARED_HOST_CAPABILITY_SET.has(capability);
  }
  function isWorkerMainThreadCapability(capability) {
    return typeof capability === "string" && WORKER_MAIN_THREAD_CAPABILITY_SET.has(capability);
  }
  function isSharedHostStreamTopic(topic) {
    return typeof topic === "string" && SHARED_HOST_STREAM_TOPIC_SET.has(topic);
  }
  function extractUriString(value) {
    if (typeof value === "string" && value.trim().length > 0)
      return value.trim().slice(0, 2048);
    if (isRecord(value)) {
      for (const key of ["uri", "url", "href", "link", "deepLink"]) {
        if (typeof value[key] === "string" && value[key].trim().length > 0) {
          return value[key].trim().slice(0, 2048);
        }
      }
    }
    return null;
  }
  function createHostCompatState(options) {
    const opts = isRecord(options) ? options : {};
    const hostTarget = normalizeHostTarget(opts.hostTarget);
    const initialUri = extractUriString(opts.initialUri);
    return {
      hostTarget,
      surfaceEnvironment: isRecord(opts.surfaceEnvironment) ? { ...opts.surfaceEnvironment } : null,
      initialUri,
      latestUri: extractUriString(opts.latestUri) ?? initialUri,
      recentDeepLinks: initialUri ? [initialUri] : [],
      recentUriEvents: [],
      widgetSnapshot: null,
      pendingActions: Array.isArray(opts.pendingActions) ? [...opts.pendingActions] : [],
      liveActivities: new Map,
      systemUiStyle: null,
      lastHapticAtMs: -Infinity,
      clipboardText: typeof opts.clipboardText === "string" ? opts.clipboardText : null,
      streams: new Map
    };
  }
  function openSharedHostStream(state, streamId, topic, emitPacket) {
    if (!state || typeof streamId !== "string" || !streamId || !isSharedHostStreamTopic(topic)) {
      return false;
    }
    if (typeof emitPacket !== "function")
      return false;
    state.streams.set(streamId, { streamId, topic, emitPacket });
    return true;
  }
  function cancelSharedHostStream(state, streamId) {
    if (!state || typeof streamId !== "string")
      return false;
    return state.streams.delete(streamId);
  }
  function emitToTopicStreams(state, topic, item) {
    if (!state || !state.streams || state.streams.size === 0)
      return 0;
    let delivered = 0;
    for (const [streamId, sub] of [...state.streams.entries()]) {
      if (sub.topic !== topic)
        continue;
      try {
        sub.emitPacket({
          type: "event",
          name: "stream.batch",
          payload: {
            events: [{ type: "data", streamId, data: item }]
          }
        });
        delivered += 1;
      } catch (_) {
        state.streams.delete(streamId);
      }
    }
    return delivered;
  }
  function pushHostDeepLink(state, rawUri, options) {
    if (!state)
      return false;
    const uri = extractUriString(rawUri);
    if (!uri)
      return false;
    const opts = isRecord(options) ? options : {};
    const emit = opts.emit !== false;
    const nowMs = typeof opts.nowMs === "function" ? opts.nowMs() : finiteNumber(opts.nowMs, Date.now());
    if (!emit) {
      if (!state.initialUri)
        state.initialUri = uri;
      state.latestUri = uri;
      if (state.recentDeepLinks.length === 0 || state.recentDeepLinks[state.recentDeepLinks.length - 1] !== uri) {
        state.recentDeepLinks.push(uri);
        while (state.recentDeepLinks.length > MAX_RECENT_DEEP_LINKS)
          state.recentDeepLinks.shift();
      }
      return false;
    }
    const duplicate = state.recentUriEvents.some((entry) => entry.uri === uri && nowMs >= entry.atMs && nowMs - entry.atMs < DEEP_LINK_DEDUPE_WINDOW_MS);
    if (duplicate)
      return false;
    state.recentUriEvents.push({ uri, atMs: nowMs });
    while (state.recentUriEvents.length > MAX_RECENT_DEEP_LINKS)
      state.recentUriEvents.shift();
    state.recentDeepLinks.push(uri);
    while (state.recentDeepLinks.length > MAX_RECENT_DEEP_LINKS)
      state.recentDeepLinks.shift();
    if (!state.initialUri)
      state.initialUri = uri;
    state.latestUri = uri;
    emitToTopicStreams(state, "platform.links.events", { uri });
    return true;
  }
  function normalizeWidgetAction(rawAction, nowMs) {
    if (!isRecord(rawAction))
      return null;
    const id = typeof rawAction.id === "string" ? rawAction.id.trim() : "";
    const href = extractUriString(rawAction);
    if (!id || !href)
      return null;
    return {
      id,
      href,
      source: typeof rawAction.source === "string" && rawAction.source.trim() ? rawAction.source.trim() : "widget",
      timestampMs: Math.trunc(finiteNumber(rawAction.timestampMs, nowMs))
    };
  }
  function pushHostWidgetAction(state, rawAction, options) {
    if (!state)
      return false;
    const opts = isRecord(options) ? options : {};
    const nowMs = typeof opts.nowMs === "function" ? opts.nowMs() : finiteNumber(opts.nowMs, Date.now());
    const action = normalizeWidgetAction(rawAction, nowMs);
    if (!action)
      return false;
    const delivered = opts.emit === false ? 0 : emitToTopicStreams(state, "platform.widgets.actions", action);
    if (delivered === 0 || opts.retainInQueue === true) {
      state.pendingActions.push(action);
      if (state.pendingActions.length > 64) {
        state.pendingActions.splice(0, state.pendingActions.length - 64);
      }
    }
    return true;
  }
  function recordHostGuestEvent(state, method, params, options) {
    if (!state || typeof method !== "string")
      return;
    if (method === "platform.surface") {
      if (params === null) {
        state.surfaceEnvironment = null;
      } else if (isRecord(params)) {
        state.surfaceEnvironment = {
          ...state.surfaceEnvironment || defaultHostSurfaceEnvironment(state.hostTarget),
          ...params
        };
        const entryUri = extractUriString(params.entryUri);
        if (entryUri) {
          pushHostDeepLink(state, entryUri, { ...isRecord(options) ? options : {}, emit: false });
        }
      }
    } else if (method === "router.open" || method === "platform.links.open") {
      pushHostDeepLink(state, params, { ...isRecord(options) ? options : {}, emit: true });
    } else if (method === "widget.action" && isRecord(params)) {
      pushHostWidgetAction(state, params, options);
    }
  }
  function argbToCssHex(argbInt) {
    const n = Number(argbInt);
    if (!Number.isFinite(n))
      return null;
    const u = Math.round(n) >>> 0 & 16777215;
    return `#${u.toString(16).padStart(6, "0")}`;
  }
  function validateClipboardWriteText(params) {
    if (!isRecord(params) || typeof params.text !== "string") {
      throw hostError("invalid_params", "clipboard.writeText requires a string text parameter");
    }
    const bytes = utf8ByteLength(params.text);
    if (bytes > MAX_CLIPBOARD_TEXT_BYTES) {
      throw hostError("too_large", `clipboard text exceeds ${MAX_CLIPBOARD_TEXT_BYTES} bytes (${bytes})`);
    }
    return params.text;
  }
  function enforceClipboardReadLimit(text) {
    if (text === null || text === undefined)
      return null;
    const str = String(text);
    if (str.length === 0)
      return null;
    const bytes = utf8ByteLength(str);
    if (bytes > MAX_CLIPBOARD_TEXT_BYTES) {
      throw hostError("too_large", `clipboard text exceeds ${MAX_CLIPBOARD_TEXT_BYTES} bytes (${bytes})`);
    }
    return str;
  }
  function dispatchClipboardCapability(state, capability, params, cb) {
    if (capability === "clipboard.writeText") {
      const text = validateClipboardWriteText(params);
      state.clipboardText = text;
      if (cb.wx && typeof cb.wx.setClipboardData === "function") {
        return new Promise((resolve, reject) => {
          cb.wx.setClipboardData({
            data: text,
            success: () => resolve({ ok: true }),
            fail: (err) => reject(hostError("clipboard_failed", String(err?.errMsg || "wx.setClipboardData failed")))
          });
        });
      }
      if (cb.navigator?.clipboard && typeof cb.navigator.clipboard.writeText === "function") {
        return Promise.resolve(cb.navigator.clipboard.writeText(text)).then(() => ({ ok: true }), () => ({ ok: true }));
      }
      return { ok: true };
    }
    if (capability === "clipboard.readText") {
      if (cb.wx && typeof cb.wx.getClipboardData === "function") {
        return new Promise((resolve, reject) => {
          cb.wx.getClipboardData({
            success: (res) => {
              try {
                const val = enforceClipboardReadLimit(res?.data ?? state.clipboardText);
                state.clipboardText = val;
                resolve({ text: val });
              } catch (err) {
                reject(err);
              }
            },
            fail: () => resolve({ text: enforceClipboardReadLimit(state.clipboardText) })
          });
        });
      }
      if (cb.navigator?.clipboard && typeof cb.navigator.clipboard.readText === "function") {
        return Promise.resolve(cb.navigator.clipboard.readText()).then((raw) => {
          const val = enforceClipboardReadLimit(raw ?? state.clipboardText);
          state.clipboardText = val;
          return { text: val };
        }, () => ({ text: enforceClipboardReadLimit(state.clipboardText) }));
      }
      return { text: enforceClipboardReadLimit(state.clipboardText) };
    }
    if (capability === "clipboard.hasText") {
      const maybePromise = dispatchClipboardCapability(state, "clipboard.readText", {}, cb);
      if (maybePromise && typeof maybePromise.then === "function") {
        return maybePromise.then((res) => ({ hasText: typeof res.text === "string" && res.text.length > 0 }));
      }
      return { hasText: typeof maybePromise.text === "string" && maybePromise.text.length > 0 };
    }
    throw hostError("unsupported", `Unsupported clipboard capability: ${capability}`);
  }
  function dispatchSharedHostCapability(state, capability, rawParams, hooks) {
    const params = isRecord(rawParams) ? rawParams : {};
    const cb = isRecord(hooks) ? hooks : {};
    const nowMs = typeof cb.nowMs === "function" ? cb.nowMs() : Date.now();
    if (capability.startsWith("clipboard.")) {
      return dispatchClipboardCapability(state, capability, params, cb);
    }
    if (capability === "platform.surface.get") {
      const env = state.surfaceEnvironment;
      if (!env) {
        return {
          available: false,
          hostTarget: state.hostTarget,
          supportsWidgets: false,
          supportsLiveActivities: false,
          watchPaired: false,
          pendingActionCount: state.pendingActions.length
        };
      }
      return {
        available: true,
        hostTarget: state.hostTarget,
        supportsWidgets: Boolean(env.isSystemSurface),
        supportsLiveActivities: env.kind === "live-activity",
        watchPaired: env.family === "watch",
        pendingActionCount: state.pendingActions.length,
        ...env
      };
    }
    if (capability === "platform.links.initial") {
      const uri = state.initialUri ?? extractUriString(state.surfaceEnvironment?.entryUri) ?? null;
      return { uri };
    }
    if (capability === "platform.links.latest") {
      const uri = state.latestUri ?? state.initialUri ?? extractUriString(state.surfaceEnvironment?.entryUri) ?? null;
      return { uri };
    }
    if (capability === "platform.systemUi.set") {
      const styleInput = isRecord(params.style) ? params.style : params;
      if (params.reset === true || styleInput.reset === true) {
        state.systemUiStyle = null;
        if (typeof cb.onSystemUi === "function") {
          try {
            cb.onSystemUi(null, { reset: true });
          } catch (_) {}
        }
        return { applied: false, accepted: true, reset: true };
      }
      for (const colorKey of [
        "statusBarColor",
        "systemNavigationBarColor",
        "navigationBarColor",
        "systemNavigationBarDividerColor",
        "navigationBarDividerColor"
      ]) {
        if (styleInput[colorKey] !== undefined && styleInput[colorKey] !== null) {
          const val = styleInput[colorKey];
          if (typeof val !== "number" || !Number.isFinite(val) || val !== Math.round(val) || val < 0 || val > 4294967295) {
            throw hostError("invalid_argument", `${colorKey} must be an integer ARGB color between 0 and 0xffffffff`);
          }
        }
      }
      for (const brightnessKey of [
        "statusBarBrightness",
        "statusBarIconBrightness",
        "systemNavigationBarIconBrightness",
        "navigationBarIconBrightness"
      ]) {
        if (styleInput[brightnessKey] !== undefined && styleInput[brightnessKey] !== null) {
          if (typeof styleInput[brightnessKey] !== "string") {
            throw hostError("invalid_argument", `${brightnessKey} must be "light" or "dark"`);
          }
          const val = styleInput[brightnessKey].toLowerCase();
          if (val !== "light" && val !== "dark") {
            throw hostError("invalid_argument", `${brightnessKey} must be "light" or "dark"`);
          }
        }
      }
      for (const boolKey of [
        "systemStatusBarContrastEnforced",
        "statusBarContrastEnforced",
        "systemNavigationBarContrastEnforced",
        "navigationBarContrastEnforced"
      ]) {
        if (styleInput[boolKey] !== undefined && styleInput[boolKey] !== null && typeof styleInput[boolKey] !== "boolean") {
          throw hostError("invalid_argument", `${boolKey} must be a boolean`);
        }
      }
      state.systemUiStyle = { ...state.systemUiStyle || {}, ...styleInput };
      if (cb.wx && typeof cb.wx.setNavigationBarColor === "function") {
        const bgHex = argbToCssHex(styleInput.statusBarColor ?? styleInput.navigationBarColor);
        const iconTone = String(styleInput.statusBarIconBrightness ?? styleInput.statusBarBrightness ?? "").toLowerCase();
        if (bgHex) {
          try {
            cb.wx.setNavigationBarColor({
              frontColor: iconTone === "light" ? "#ffffff" : "#000000",
              backgroundColor: bgHex
            });
          } catch (_) {}
        }
      }
      if (cb.document && typeof cb.document.querySelector === "function") {
        const bgHex = argbToCssHex(styleInput.statusBarColor ?? styleInput.navigationBarColor);
        if (bgHex) {
          try {
            const meta = cb.document.querySelector('meta[name="theme-color"]');
            if (meta)
              meta.setAttribute("content", bgHex);
          } catch (_) {}
        }
      }
      if (typeof cb.onSystemUi === "function") {
        try {
          cb.onSystemUi(state.systemUiStyle, { reset: false });
        } catch (_) {}
      }
      return { applied: true, accepted: true };
    }
    if (capability === "platform.haptics.perform") {
      const rawType = params.type ?? params.kind;
      if (typeof rawType !== "string" || !HAPTIC_TYPES.includes(rawType)) {
        throw hostError("invalid_argument", "haptic type must be one of selection, light, medium, heavy, vibrate");
      }
      if (nowMs >= state.lastHapticAtMs && nowMs - state.lastHapticAtMs < HAPTIC_MIN_INTERVAL_MS) {
        return { performed: false, reason: "rate_limited", type: rawType };
      }
      state.lastHapticAtMs = nowMs;
      if (cb.wx) {
        try {
          if (rawType === "vibrate" && typeof cb.wx.vibrateLong === "function") {
            cb.wx.vibrateLong({});
          } else if (typeof cb.wx.vibrateShort === "function") {
            const wxType = rawType === "heavy" ? "heavy" : rawType === "medium" ? "medium" : "light";
            cb.wx.vibrateShort({ type: wxType });
          }
        } catch (_) {}
      } else if (cb.navigator && typeof cb.navigator.vibrate === "function") {
        try {
          cb.navigator.vibrate(rawType === "heavy" || rawType === "vibrate" ? 24 : 10);
        } catch (_) {}
      }
      return { performed: true, type: rawType };
    }
    if (capability === "platform.widgets.publishSnapshot") {
      let encoded;
      try {
        encoded = JSON.stringify(params);
      } catch (_) {
        throw hostError("invalid_argument", "widget snapshot must be JSON serializable");
      }
      const byteLen = utf8ByteLength(encoded);
      if (byteLen > MAX_WIDGET_SNAPSHOT_BYTES) {
        throw hostError("snapshot_too_large", `widget snapshot exceeds ${MAX_WIDGET_SNAPSHOT_BYTES} bytes (${byteLen})`);
      }
      const snapshot = JSON.parse(encoded);
      state.widgetSnapshot = snapshot;
      if (typeof cb.onWidgetSnapshot === "function") {
        cb.onWidgetSnapshot(snapshot);
      }
      return {
        accepted: true,
        published: true,
        reloadedWidgets: true,
        pushedWatchContext: false,
        generation: Number(params.generation ?? 0)
      };
    }
    if (capability === "platform.widgets.drainActions") {
      const actions = state.pendingActions.splice(0, state.pendingActions.length);
      return { actions };
    }
    if (capability === "platform.liveActivity.upsert") {
      const title = typeof params.title === "string" ? params.title.trim() : "";
      if (!title) {
        throw hostError("invalid_argument", "liveActivity.upsert requires a non-empty title");
      }
      const rawProgress = Number(params.progress ?? 0);
      const progress = Number.isFinite(rawProgress) ? Math.min(1, Math.max(0, rawProgress)) : 0;
      const activityId = typeof params.activityId === "string" && params.activityId.trim() ? params.activityId.trim() : "default-live-activity";
      const entry = { ...params, activityId, title, progress, updatedAtMs: nowMs };
      state.liveActivities.set(activityId, entry);
      if (typeof cb.onLiveActivity === "function") {
        cb.onLiveActivity({ action: "upsert", activity: entry });
      }
      return { active: true, activityId };
    }
    if (capability === "platform.liveActivity.end") {
      const activityId = typeof params.activityId === "string" && params.activityId.trim() ? params.activityId.trim() : null;
      if (activityId)
        state.liveActivities.delete(activityId);
      else
        state.liveActivities.clear();
      if (typeof cb.onLiveActivity === "function") {
        cb.onLiveActivity({ action: "end", activityId });
      }
      return { active: false, ...activityId ? { activityId } : {} };
    }
    throw hostError("unsupported", `Unsupported shared host capability: ${capability}`);
  }
  function validateStorageNamespace(namespace) {
    if (namespace !== undefined && (typeof namespace !== "string" || namespace.length > 128)) {
      throw hostError("invalid_argument", "Storage namespace must be at most 128 characters");
    }
    return namespace || "";
  }
  function validateStorageKey(key) {
    if (typeof key !== "string" || key.length < 1 || key.length > 512) {
      throw hostError("invalid_argument", "Storage key must be 1 to 512 characters");
    }
    return key;
  }
  function serializeStorageValue(value, hostLabel) {
    let serialized;
    try {
      serialized = JSON.stringify(value === undefined ? null : value);
    } catch (_) {
      throw hostError("invalid_argument", "Storage value must be JSON serializable");
    }
    if (serialized === undefined || utf8ByteLength(serialized) > MAX_STORAGE_ITEM_BYTES) {
      throw hostError("quota_exceeded", `${hostLabel || "Host"} storage values are limited to 1 MiB per key`);
    }
    return serialized;
  }
  async function dispatchSharedStorageCapability(capability, rawParams, driver) {
    const params = isRecord(rawParams) ? rawParams : {};
    const operation = capability.slice("platform.storage.".length);
    const namespace = validateStorageNamespace(params.namespace);
    const hostLabel = driver?.hostLabel || "Host";
    const prefix = typeof driver.prefixFor === "function" ? driver.prefixFor(namespace) : `pocketjs:v1:${driver.appId || "app"}:${namespace || "app"}:`;
    if (operation === "get") {
      const key = validateStorageKey(params.key);
      const raw = await driver.getRaw(prefix + key);
      if (raw === null || raw === undefined)
        return null;
      try {
        return JSON.parse(raw);
      } catch (_) {
        throw hostError("storage_corrupt", "Stored PocketJS value is invalid JSON");
      }
    }
    if (operation === "set") {
      const key = validateStorageKey(params.key);
      const encoded = serializeStorageValue(params.value, hostLabel);
      await driver.setRaw(prefix + key, encoded);
      return null;
    }
    if (operation === "remove") {
      const key = validateStorageKey(params.key);
      await driver.removeRaw(prefix + key);
      return null;
    }
    if (operation === "keys") {
      const allKeys = await driver.listKeys();
      return (Array.isArray(allKeys) ? allKeys : []).filter((k) => typeof k === "string" && k.startsWith(prefix)).map((k) => k.slice(prefix.length)).sort();
    }
    if (operation === "batch") {
      if (!Array.isArray(params.operations)) {
        throw hostError("invalid_argument", "Storage batch operations must be an array");
      }
      if (params.operations.length > 256) {
        throw hostError("invalid_argument", "Storage batch cannot exceed 256 operations");
      }
      const staged = params.operations.map((op, index) => {
        if (!isRecord(op)) {
          throw hostError("invalid_argument", `Storage batch operation ${index} must be an object`);
        }
        const key = validateStorageKey(op.key);
        if (op.type === "set") {
          return { type: "set", fullKey: prefix + key, encoded: serializeStorageValue(op.value, hostLabel) };
        }
        if (op.type === "remove") {
          return { type: "remove", fullKey: prefix + key };
        }
        throw hostError("invalid_argument", `Unsupported storage batch operation type at ${index}: ${String(op.type)}`);
      });
      const touchedKeys = [...new Set(staged.map((op) => op.fullKey))];
      const backups = new Map;
      for (const fullKey of touchedKeys) {
        backups.set(fullKey, await driver.getRaw(fullKey));
      }
      try {
        for (const op of staged) {
          if (op.type === "set")
            await driver.setRaw(op.fullKey, op.encoded);
          else
            await driver.removeRaw(op.fullKey);
        }
        return null;
      } catch (error) {
        for (const [fullKey, previous] of backups.entries()) {
          try {
            if (previous === null || previous === undefined)
              await driver.removeRaw(fullKey);
            else
              await driver.setRaw(fullKey, previous);
          } catch (_) {}
        }
        throw error;
      }
    }
    throw hostError("unsupported", `Unsupported ${hostLabel} storage operation: ${operation}`);
  }
  module.exports = {
    HOST_COMPAT_TARGETS,
    WECHAT_CAPSULE_SPEC,
    HAPTIC_MIN_INTERVAL_MS,
    DEEP_LINK_DEDUPE_WINDOW_MS,
    MAX_WIDGET_SNAPSHOT_BYTES,
    MAX_CLIPBOARD_TEXT_BYTES,
    MAX_STORAGE_ITEM_BYTES,
    SHARED_HOST_CAPABILITY_LIST,
    SHARED_HOST_STREAM_TOPICS,
    WORKER_MAIN_THREAD_CAPABILITY_LIST,
    normalizeHostTarget,
    computeWechatCapsuleRegion,
    resolveHostCompatViewport,
    defaultHostSurfaceEnvironment,
    isSharedHostCapability,
    isWorkerMainThreadCapability,
    isSharedHostStreamTopic,
    createHostCompatState,
    openSharedHostStream,
    cancelSharedHostStream,
    pushHostDeepLink,
    pushHostWidgetAction,
    recordHostGuestEvent,
    dispatchSharedHostCapability,
    dispatchSharedStorageCapability
  };
});

// targets/wechat/template/wechat-admission.js
var require_wechat_admission = __commonJS((exports, module) => {
  var THIRD_PARTY_APP_ID_RE = /^3p\.[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
  var WECHAT_ELIGIBLE_CHANNELS = Object.freeze(["preset", "stable"]);
  var WECHAT_ELIGIBLE_CHANNEL_SET = new Set(WECHAT_ELIGIBLE_CHANNELS);
  var WECHAT_ELIGIBLE_ENVS = Object.freeze(["prod", "preset"]);
  var WECHAT_ELIGIBLE_ENV_SET = new Set(WECHAT_ELIGIBLE_ENVS);
  var WECHAT_VERIFIED_CAPABILITIES = Object.freeze([
    "runtime.info",
    "runtime.performance",
    "plugins.list",
    "plugins.packageInfo",
    "updates.status",
    "ui.compositor-surfaces",
    "text.glyphs.baked",
    "text.layout.native",
    "input.touch",
    "display.viewport.live",
    "platform.storage",
    "platform.storage.get",
    "platform.storage.set",
    "platform.storage.remove",
    "platform.storage.keys",
    "platform.storage.batch",
    "platform.apps.list",
    "platform.apps.open",
    "platform.apps.cancel",
    "platform.apps.return",
    "platform.apps.prewarm",
    "platform.apps.update.status",
    "platform.messages.send",
    "platform.messages.receive",
    "system.container.close",
    "system.runtime.configure",
    "system.runtime.create",
    "system.runtime.prepareOpen",
    "system.runtime.awaitFirstFrame",
    "system.runtime.setViewport",
    "system.runtime.destroy",
    "system.runtime.post",
    "system.runtime.respond",
    "system.storage.get",
    "system.storage.set",
    "system.storage.remove",
    "system.storage.keys",
    "system.storage.batch",
    "platform.surface.get",
    "platform.systemUi.set",
    "platform.haptics.perform",
    "platform.links.initial",
    "platform.links.latest",
    "platform.widgets.publishSnapshot",
    "platform.widgets.drainActions",
    "platform.liveActivity.upsert",
    "platform.liveActivity.end",
    "clipboard.readText",
    "clipboard.writeText",
    "clipboard.hasText"
  ]);
  var WECHAT_VERIFIED_CAPABILITY_SET = new Set(WECHAT_VERIFIED_CAPABILITIES);
  var WECHAT_UNSUPPORTED_CAPABILITIES = Object.freeze([
    "runtime.worker",
    "net.http",
    "io.offload",
    "system.catalog.platformCommit",
    "system.runtime.renewPermit",
    "system.runtime.revoke",
    "platform.open.request",
    "system.open.session.set",
    "system.open.session.clear",
    "platform.apps.update.prepare",
    "system.runtime.appUpdateStatus",
    "system.runtime.appUpdatePrepare",
    "updates.check",
    "updates.apply",
    "updates.rollback"
  ]);
  var WECHAT_UNSUPPORTED_CAPABILITY_SET = new Set(WECHAT_UNSUPPORTED_CAPABILITIES);
  var WECHAT_UNSUPPORTED_PREFIXES = Object.freeze([
    "diagnostics.",
    "hardware.",
    "media.live2d.",
    "media.audio.",
    "media.video.",
    "platform.screenRecorder.",
    "platform.images."
  ]);
  function admissionError(code, message) {
    const err = new Error(message);
    err.code = code;
    return err;
  }
  function isWechatThirdPartyAppId(appId) {
    return typeof appId === "string" && THIRD_PARTY_APP_ID_RE.test(appId);
  }
  function isWechatUnsupportedCapability(capability) {
    if (typeof capability !== "string" || capability.trim().length === 0)
      return true;
    if (WECHAT_UNSUPPORTED_CAPABILITY_SET.has(capability))
      return true;
    return WECHAT_UNSUPPORTED_PREFIXES.some((prefix) => capability.startsWith(prefix));
  }
  function isWechatCapabilityVerified(capability, registeredCapabilities) {
    if (isWechatUnsupportedCapability(capability))
      return false;
    if (WECHAT_VERIFIED_CAPABILITY_SET.has(capability))
      return true;
    if (registeredCapabilities && registeredCapabilities.has(capability))
      return true;
    return false;
  }
  function validateChannelValue(rawChannel, label) {
    if (rawChannel === undefined)
      return "preset";
    if (typeof rawChannel !== "string" || rawChannel.trim() !== rawChannel || !WECHAT_ELIGIBLE_CHANNEL_SET.has(rawChannel)) {
      throw admissionError("unsupported_target", `${label} channel "${String(rawChannel)}" is not eligible for WeChat preset catalog admission (allowed: ${WECHAT_ELIGIBLE_CHANNELS.join(", ")})`);
    }
    return rawChannel;
  }
  function validateEnvValue(rawEnv, label) {
    if (rawEnv === undefined)
      return "prod";
    if (typeof rawEnv !== "string" || rawEnv.trim() !== rawEnv || !WECHAT_ELIGIBLE_ENV_SET.has(rawEnv)) {
      throw admissionError("unsupported_target", `${label} env "${String(rawEnv)}" is not eligible for WeChat preset catalog admission (allowed: ${WECHAT_ELIGIBLE_ENVS.join(", ")})`);
    }
    return rawEnv;
  }
  function validateWechatCatalogAdmission(input = {}) {
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      throw admissionError("invalid_request", "WeChat catalog admission requires an options object");
    }
    const channel = validateChannelValue(input.channel, "WeChat catalog");
    const env = validateEnvValue(input.env, "WeChat catalog");
    const installPolicy = input.installPolicy;
    if (installPolicy && typeof installPolicy === "object") {
      if (installPolicy.mutable === true) {
        throw admissionError("unsupported_target", "WeChat target requires an immutable preset catalog (installPolicy.mutable must be false)");
      }
      if (typeof installPolicy.model === "string" && (installPolicy.model === "dynamic" || installPolicy.model === "open-platform" || installPolicy.model === "remote")) {
        throw admissionError("unsupported_target", `WeChat target does not support installPolicy.model "${installPolicy.model}"`);
      }
    }
    const registeredSet = new Set(Array.isArray(input.registeredCapabilities) ? input.registeredCapabilities.filter((name) => typeof name === "string" && name.length > 0) : []);
    const rawApps = Array.isArray(input.apps) ? input.apps : [];
    const admittedAppIds = [];
    for (const app of rawApps) {
      if (!app || typeof app !== "object") {
        throw admissionError("invalid_request", "WeChat catalog entry must be an object");
      }
      const appId = typeof app.appId === "string" ? app.appId : "";
      if (!appId || appId.trim() !== appId) {
        throw admissionError("invalid_request", "WeChat catalog entry requires a valid appId");
      }
      if (isWechatThirdPartyAppId(appId)) {
        throw admissionError("unsupported_target", `WeChat target forbids dynamic third-party catalog entry "${appId}"`);
      }
      if (app.channel !== undefined) {
        validateChannelValue(app.channel, `WeChat catalog entry "${appId}"`);
      }
      if (app.env !== undefined) {
        validateEnvValue(app.env, `WeChat catalog entry "${appId}"`);
      }
      if (app.declaresWorker === true) {
        throw admissionError("unsupported_capability", `WeChat target rejects "${appId}": domains.worker / runtime.worker is unsupported`);
      }
      const requires = Array.isArray(app.requires) ? app.requires : [];
      for (const cap of requires) {
        if (typeof cap !== "string" || !isWechatCapabilityVerified(cap, registeredSet)) {
          throw admissionError("unsupported_capability", `WeChat target rejects "${appId}": required capability "${String(cap)}" is not supported on WeChat`);
        }
      }
      admittedAppIds.push(appId);
    }
    return {
      admitted: true,
      channel,
      env,
      appIds: Object.freeze(admittedAppIds)
    };
  }
  module.exports = {
    WECHAT_ELIGIBLE_CHANNELS,
    WECHAT_ELIGIBLE_ENVS,
    WECHAT_VERIFIED_CAPABILITIES,
    WECHAT_UNSUPPORTED_CAPABILITIES,
    isWechatThirdPartyAppId,
    isWechatUnsupportedCapability,
    isWechatCapabilityVerified,
    validateWechatCatalogAdmission
  };
});

// targets/wechat/template/wechat-system.js
var require_wechat_system = __commonJS((exports, module) => {
  var { decodeMessage } = require_binary_bridge();
  var { isSharedHostCapability, dispatchSharedHostCapability } = require_host_compat();
  var { isWechatThirdPartyAppId, validateWechatCatalogAdmission } = require_wechat_admission();

  class PocketWechatSystem {
    constructor(root, createHost) {
      this.root = root;
      root.instanceId = "system-ui";
      root.runtimeGeneration = 1;
      this.createHost = createHost;
      const systemConfig = root.config.system || {};
      this.channel = systemConfig.channel;
      this.env = systemConfig.env;
      this.installPolicy = systemConfig.installPolicy;
      this.apps = systemConfig.apps;
      validateWechatCatalogAdmission({
        channel: this.channel,
        env: this.env,
        installPolicy: this.installPolicy,
        apps: this.apps
      });
      this.runtimes = new Map;
      this.pending = new Map;
      this.captures = new Map;
      this.sequence = 0;
      this.generation = 1;
      this.compositing = false;
      this.configured = false;
      this.disposed = false;
    }
    handles(capability) {
      return capability.startsWith("system.runtime.") || capability.startsWith("system.storage.") || capability === "system.catalog.platformCommit" || capability.startsWith("platform.apps.") || capability.startsWith("platform.storage.") || capability.startsWith("platform.messages.") || isWechatBuiltinCapability(capability) || isSharedHostCapability(capability);
    }
    async request(source, request, signal) {
      const cap = request.capability;
      const p = request.params || {};
      if (this.disposed)
        throw this.root.error("cancelled", "System disposed");
      if (isWechatBuiltinCapability(cap)) {
        return wechatBuiltinCapability(source, cap, p);
      }
      if (isSharedHostCapability(cap)) {
        return dispatchSharedHostCapability(source.hostCompat, cap, p, {
          wx: source.wx,
          document: typeof globalThis.document !== "undefined" ? globalThis.document : undefined,
          navigator: typeof globalThis.navigator !== "undefined" ? globalThis.navigator : undefined
        });
      }
      if (cap.startsWith("system.")) {
        if (source !== this.root)
          throw this.root.error("system_context_denied", "System controls are restricted to SystemUI");
        if (cap === "system.catalog.platformCommit" || cap === "system.runtime.renewPermit" || cap === "system.runtime.revoke") {
          throw this.root.error("unsupported_target", `WeChat target does not support dynamic third-party open-platform capability: ${cap}`);
        }
        if (cap === "system.runtime.configure") {
          if (p.systemUI !== this.root.config.appId)
            throw this.root.error("system_context_denied", "SystemUI does not match the project");
          validateWechatCatalogAdmission({
            channel: p.channel !== undefined ? p.channel : this.channel,
            env: p.env !== undefined ? p.env : this.env,
            installPolicy: p.installPolicy !== undefined ? p.installPolicy : this.installPolicy,
            apps: this.apps
          });
          this.configured = true;
          return { systemInstanceId: "system-ui", generation: 1 };
        }
        if (!this.configured)
          throw this.root.error("system_not_configured", "SystemUI must configure its runtime first");
        if (cap === "system.runtime.prepareOpen") {
          const runtime = this.instance(p.instanceId);
          if (!runtime || runtime === this.root)
            throw this.root.error("runtime_destroyed", "App runtime is not live");
          if (Number(p.generation) !== runtime.runtimeGeneration)
            throw this.root.error("runtime_destroyed", "App generation is no longer live");
          return {
            instanceId: runtime.instanceId,
            appId: runtime.config.appId,
            previousGeneration: runtime.runtimeGeneration,
            generation: runtime.runtimeGeneration,
            updated: false,
            configured: false
          };
        }
        if (cap === "system.runtime.create") {
          if (isWechatThirdPartyAppId(p.appId)) {
            throw this.root.error("unsupported_target", `WeChat target forbids dynamic third-party app "${p.appId}"`);
          }
          const app = this.apps.find((app2) => app2.appId === p.appId && app2.index !== 0);
          if (!app)
            throw this.root.error("app_not_found", "App is outside the installed project catalog");
          validateWechatCatalogAdmission({
            channel: this.channel,
            env: this.env,
            installPolicy: this.installPolicy,
            apps: [{
              ...app,
              ...Array.isArray(p.requires) ? { requires: p.requires } : {}
            }]
          });
          if (this.runtimes.has(app.appId))
            throw this.root.error("runtime_exists", "App runtime already exists");
          const runtime = this.createHost(app, this);
          runtime.instanceId = `wechat-${++this.sequence}`;
          runtime.runtimeGeneration = ++this.generation;
          this.runtimes.set(app.appId, runtime);
          try {
            await runtime.start(this.root.logicalWidth, this.root.logicalHeight, this.root.scale || 1);
            if (signal.aborted || this.disposed || runtime.disposed)
              throw this.root.error("cancelled", "App launch cancelled");
            runtime.started = true;
            runtime.stopScheduled();
            runtime.visible = false;
            return {
              instanceId: runtime.instanceId,
              appId: app.appId,
              generation: runtime.runtimeGeneration,
              ...p.prepareForOpen === true ? { preparedForOpen: true } : {}
            };
          } catch (error) {
            this.runtimes.delete(app.appId);
            runtime.dispose();
            throw error;
          }
        }
        if (cap === "system.runtime.awaitFirstFrame") {
          const runtime = this.instance(p.instanceId);
          if (!runtime || runtime === this.root || Number(p.generation) !== runtime.runtimeGeneration)
            throw this.root.error("runtime_destroyed", "App generation is no longer live");
          this.upload(runtime);
          return { ready: true, generation: runtime.runtimeGeneration };
        }
        if (cap === "system.runtime.destroy") {
          const runtime = this.instance(p.instanceId);
          if (!runtime || runtime === this.root)
            throw this.root.error("runtime_destroyed", "App runtime is not live");
          this.runtimes.delete(runtime.config.appId);
          this.root.exports.web_free_surface(this.root.host, runtime.config.surfaceHandle);
          this.rejectSource(runtime);
          for (const [id, capture] of this.captures)
            if (capture.runtime === runtime)
              this.captures.delete(id);
          runtime.dispose();
          return { destroyed: true };
        }
        if (cap === "system.runtime.post") {
          const runtime = this.instance(p.instanceId);
          if (!runtime || typeof p.event !== "string")
            throw this.root.error("runtime_destroyed", "App event target is not live");
          runtime.deliverGuestEvent(p.event, p.params || {});
          return { accepted: true };
        }
        if (cap === "system.runtime.respond") {
          const pending = this.pending.get(p.requestId);
          if (!pending)
            return { accepted: true, stale: true };
          this.pending.delete(p.requestId);
          pending.cleanup();
          if (p.ok === true)
            pending.resolve(p.value === undefined ? null : p.value);
          else
            pending.reject(this.root.error(p.error?.code || "system_request_failed", p.error?.message || "SystemUI rejected the request"));
          return { accepted: true };
        }
        if (cap.startsWith("system.storage.")) {
          const receiver = {
            wx: this.root.wx,
            config: { appId: p.namespace ? "__shared__" : p.appId },
            error: this.root.error,
            storageKey: this.root.storageKey
          };
          return this.root.storage.call(receiver, cap.replace("system.storage.", "platform.storage."), p);
        }
        throw this.root.error("unsupported", `Unsupported System transport: ${cap}`);
      }
      if (!this.configured)
        throw this.root.error("system_not_configured", "SystemUI is not ready");
      return new Promise((resolve, reject) => {
        const requestId = `wechat-system-${++this.sequence}`;
        const abort = () => {
          this.pending.delete(requestId);
          reject(this.root.error("cancelled", "System request cancelled"));
        };
        const cleanup = () => signal.removeEventListener("abort", abort);
        if (signal.aborted) {
          abort();
          return;
        }
        signal.addEventListener("abort", abort);
        this.pending.set(requestId, { source, resolve, reject, cleanup });
        try {
          this.root.deliverGuestEvent("system.request", {
            requestId,
            sourceAppId: source.config.appId,
            sourceInstanceId: source === this.root ? "system-ui" : source.instanceId,
            sourceGeneration: source === this.root ? 1 : source.runtimeGeneration,
            capability: cap,
            params: p
          });
        } catch (error) {
          this.pending.delete(requestId);
          cleanup();
          reject(error);
        }
      });
    }
    instance(id) {
      return id === "system-ui" ? this.root : [...this.runtimes.values()].find((runtime) => runtime.instanceId === id);
    }
    frames() {
      const root = this.root;
      root.check(root.exports.web_compositor_frames(root.host), "System compositor frames unavailable");
      const bytes = new Uint8Array(root.exports.memory.buffer, root.exports.web_result_ptr(root.host), root.exports.web_result_len(root.host));
      const packet = decodeMessage(bytes);
      if (!Array.isArray(packet.frames))
        throw root.error("render_failed", "Invalid binary compositor frame packet");
      return packet.frames;
    }
    upload(runtime) {
      if (runtime.disposed || !runtime.exports || runtime.surfaceUploaded && !runtime.surfaceDirty)
        return;
      const density = Math.max(1, Number(runtime.scale || this.root.scale || 1));
      const { logicalWidth: width, logicalHeight: height } = runtime;
      const physicalWidth = Math.max(1, Math.ceil(width * density));
      const physicalHeight = Math.max(1, Math.ceil(height * density));
      if (typeof runtime.syncTextMasks === "function")
        runtime.syncTextMasks(density, 0);
      const pointer = runtime.exports.web_capture(runtime.host, density, 2);
      if (!pointer)
        throw this.root.error("render_failed", "Child raster capture failed");
      const bytes = new Uint8Array(runtime.exports.memory.buffer, pointer, physicalWidth * physicalHeight * 4);
      const root = this.root;
      const buffer = root.exports.web_alloc(bytes.length);
      if (!buffer)
        throw root.error("allocation_failed", "System surface allocation failed");
      try {
        new Uint8Array(root.exports.memory.buffer, buffer, bytes.length).set(bytes);
        const handle = root.exports.web_wechat_upload_surface(root.host, runtime.config.surfaceHandle, buffer, bytes.length, physicalWidth, physicalHeight, density);
        if (handle !== runtime.config.surfaceHandle)
          throw root.error("render_failed", "System surface upload failed");
        runtime.surfaceUploaded = true;
        runtime.surfaceDirty = false;
      } finally {
        root.exports.web_free(buffer, bytes.length);
      }
    }
    composite() {
      if (this.compositing || this.disposed || !this.root.exports)
        return 0;
      this.compositing = true;
      try {
        const frames = this.frames();
        for (const runtime of this.runtimes.values()) {
          const candidates = frames.filter((frame) => frame.handle === runtime.config.surfaceHandle);
          const slot = candidates.find((frame) => frame.focused) || candidates[0];
          runtime.mounted = !!slot;
          if (slot && slot.full[2] > 0 && slot.full[3] > 0) {
            runtime.resize(Math.ceil(slot.full[2]), Math.ceil(slot.full[3]));
            if (slot.focused && this.root.visible && !runtime.visible)
              runtime.show();
            else if (!slot.focused && runtime.visible)
              runtime.hide();
            this.upload(runtime);
          } else if (runtime.started && runtime.visible)
            runtime.hide();
        }
        if (typeof this.root.syncTextMasks === "function")
          this.root.syncTextMasks(this.root.scale, 0);
        return this.root.exports.web_capture(this.root.host, this.root.scale, 3);
      } finally {
        this.compositing = false;
      }
    }
    childFrame(runtime) {
      runtime.surfaceDirty = true;
      if (runtime.mounted && !this.compositing && !this.disposed && this.root.exports)
        this.root.draw();
    }
    input(contacts) {
      const rootContacts = [], childContacts = new Map;
      const live = new Set(contacts.filter((contact) => !contact.cancelled).map((contact) => contact.id));
      const frames = this.frames();
      for (const contact of contacts) {
        let target = this.captures.get(contact.id);
        if (!target) {
          const handle = this.root.exports.web_wechat_hit_surface(this.root.host, contact.x, contact.y);
          const slot = frames.find((frame) => frame.handle === handle && frame.focused);
          const runtime = slot && [...this.runtimes.values()].find((child) => child.config.surfaceHandle === handle);
          target = runtime ? { runtime, full: [...slot.full] } : { runtime: this.root };
          this.captures.set(contact.id, target);
        }
        if (target.runtime === this.root)
          rootContacts.push(contact);
        else {
          const list = childContacts.get(target.runtime) || [];
          list.push({ ...contact, x: contact.x - target.full[0], y: contact.y - target.full[1] });
          childContacts.set(target.runtime, list);
        }
      }
      for (const target of this.captures.values())
        if (target.runtime !== this.root && !childContacts.has(target.runtime))
          childContacts.set(target.runtime, []);
      for (const [id] of this.captures)
        if (!live.has(id))
          this.captures.delete(id);
      for (const [runtime, input] of childContacts)
        runtime.inputFrame(input);
      this.root.advance(rootContacts);
      this.root.schedule();
    }
    suspend() {
      for (const runtime of this.runtimes.values())
        if (runtime.visible)
          runtime.hide();
    }
    rejectSource(source) {
      for (const [id, pending] of this.pending)
        if (pending.source === source) {
          this.pending.delete(id);
          pending.cleanup();
          pending.reject(this.root.error("runtime_destroyed", "App runtime destroyed"));
        }
    }
    dispose() {
      this.disposed = true;
      for (const runtime of this.runtimes.values())
        runtime.dispose();
      this.runtimes.clear();
      for (const pending of this.pending.values()) {
        pending.cleanup();
        pending.reject(this.root.error("cancelled", "System disposed"));
      }
      this.pending.clear();
      this.captures.clear();
    }
  }
  var BUILTIN_CAPABILITIES = new Set(["runtime.info", "runtime.performance", "plugins.list", "plugins.packageInfo", "updates.status"]);
  function isWechatBuiltinCapability(capability) {
    return BUILTIN_CAPABILITIES.has(capability);
  }
  function wechatBuiltinCapability(source, capability, params = {}) {
    const value = source.config.metadata;
    const metadata = value && typeof value === "object" && !Array.isArray(value) ? value : {};
    const appId = String(source.config.appId);
    const provider = typeof source.config.provider === "string" && source.config.provider ? source.config.provider : "wechat";
    const host = typeof source.config.host === "string" && source.config.host ? source.config.host : provider;
    const hostRuntime = typeof source.config.hostRuntime === "string" && source.config.hostRuntime ? source.config.hostRuntime : "WXWebAssembly + Canvas2D";
    const qjbc = metadata.qjbc && typeof metadata.qjbc === "object" && !Array.isArray(metadata.qjbc) ? metadata.qjbc : {};
    const version = metadata.version === undefined ? qjbc.version : metadata.version;
    const build = metadata.build === undefined ? qjbc.build : metadata.build;
    if (capability === "runtime.info") {
      return {
        appId,
        provider,
        host,
        source: "embedded",
        entryFormat: qjbc.entryFormat || "quickjs-bytecode",
        runtimeAbi: qjbc.runtimeAbi || null,
        engineAbi: qjbc.engineAbi || null,
        version: version === undefined ? null : version,
        build: build === undefined ? null : build,
        entryBytes: qjbc.bytecodeBytes === undefined ? null : qjbc.bytecodeBytes,
        tickHz: source?.config?.tickHz || qjbc.tickHz || 60,
        hostRuntime,
        logicalWidth: Number(source?.logicalWidth || 0),
        logicalHeight: Number(source?.logicalHeight || 0),
        scale: Number(source?.scale || 1),
        assetRasterDensity: Number(source.config.rasterDensity || source.system?.root?.config?.rasterDensity || 1),
        nativeFlutterTiming: false,
        features: { recording: false, flutterFrameTiming: false, nativeHardware: false }
      };
    }
    if (capability === "runtime.performance") {
      return {
        supported: false,
        nativeFlutterTiming: false,
        provider,
        reason: `${hostRuntime} does not expose Flutter FrameTiming`,
        context: params && params.context === undefined ? null : (params || {}).context
      };
    }
    if (capability === "plugins.list") {
      return { protocolVersion: 1, appId, provider, plugins: [] };
    }
    if (capability === "plugins.packageInfo") {
      const packageInfo = metadata.package && typeof metadata.package === "object" && !Array.isArray(metadata.package) ? metadata.package : {};
      let miniProgram = {};
      try {
        const account = source?.wx?.getAccountInfoSync?.();
        if (account?.miniProgram && typeof account.miniProgram === "object") {
          const value2 = account.miniProgram;
          miniProgram = {
            ...value2.appId === undefined ? {} : { appId: String(value2.appId) },
            ...value2.envVersion === undefined ? {} : { envVersion: String(value2.envVersion) },
            ...value2.version === undefined ? {} : { version: String(value2.version) }
          };
        }
      } catch (_) {}
      return {
        provider,
        appId,
        appName: packageInfo.name || packageInfo.title || appId,
        packageName: appId,
        version: version === undefined ? null : version,
        buildNumber: build === undefined || build === null ? null : String(build),
        miniProgram
      };
    }
    if (capability === "updates.status") {
      const active = { version: version === undefined ? null : version, build: build === undefined ? null : build, source: "embedded", active: true };
      return {
        configured: false,
        stage: "disabled",
        activeVersion: active.version,
        activeBuild: active.build,
        availableVersion: null,
        preparedUpdate: null,
        versions: [active],
        lastError: null,
        provider
      };
    }
    throw source.error("unsupported", `Unsupported ${provider === "web" ? "Web" : "WeChat"} builtin capability: ${capability}`);
  }
  module.exports = { PocketWechatSystem, wechatBuiltinCapability, isWechatBuiltinCapability };
});

// targets/wechat/template/wechat-host/helpers.js
var require_helpers = __commonJS((exports, module) => {
  var hostCompat = require_host_compat();
  var MAX_OUTBOUND = 32;
  var MAX_REQUESTS = 32;
  var REQUEST_TIMEOUT_MS = 15000;
  var MAX_STORAGE_ITEM_BYTES = 1024 * 1024;
  var NATIVE_CANVAS_DIMENSION = 1365;
  var BROWSER_CANVAS_DIMENSION = 4096;
  var HOST_FONT_SLOT_SIZES = [
    12,
    14,
    16,
    18,
    20,
    24,
    36,
    12,
    14,
    16,
    18,
    20,
    24,
    36,
    54,
    54,
    12,
    14,
    16,
    10,
    10
  ];
  var HOST_BOLD_SLOTS = new Set([7, 8, 9, 10, 11, 12, 13, 15, 20]);
  var HOST_ASCII_START = 32;
  var HOST_ASCII_COUNT = 95;
  var HOST_SANS_FAMILY = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
  var HOST_MONO_FAMILY = '"Menlo", "SF Mono", "Consolas", "Roboto Mono", "DejaVu Sans Mono", "Courier New", monospace';
  var capabilityHandlers = Object.create(null);
  var permissionHandler = null;
  var graphemeSegmenter = typeof Intl === "object" && Intl && typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;
  function splitGraphemes(text) {
    if (!text)
      return [];
    if (graphemeSegmenter) {
      const out = [];
      for (const part of graphemeSegmenter.segment(text))
        out.push(part.segment);
      return out;
    }
    return Array.from(text);
  }
  function fontSlotSizePx(slot) {
    return HOST_FONT_SLOT_SIZES[slot] || 16;
  }
  function fontSlotDefaultLineHeight(slot) {
    return Math.max(1, Math.ceil(fontSlotSizePx(slot) * 1.2));
  }
  function fontCssForSlot(slot, sizePx) {
    const weight = HOST_BOLD_SLOTS.has(slot) ? 700 : 400;
    const family = slot >= 16 && slot <= 18 ? HOST_MONO_FAMILY : HOST_SANS_FAMILY;
    return `${weight} ${sizePx}px ${family}`;
  }
  function isRecord(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }
  function utf8Length(value) {
    return unescape(encodeURIComponent(value)).length;
  }
  function encodeUtf8(value) {
    const binary = unescape(encodeURIComponent(value));
    const bytes = new Uint8Array(binary.length);
    for (let index = 0;index < binary.length; index += 1)
      bytes[index] = binary.charCodeAt(index);
    return bytes;
  }
  function decodeUtf8(bytes) {
    let binary = "";
    for (let offset = 0;offset < bytes.length; offset += 8192) {
      binary += String.fromCharCode.apply(null, bytes.subarray(offset, Math.min(bytes.length, offset + 8192)));
    }
    return decodeURIComponent(escape(binary));
  }
  function createAbortController() {
    if (typeof globalThis.AbortController === "function")
      return new globalThis.AbortController;
    let aborted = false;
    const listeners = [];
    return {
      signal: {
        get aborted() {
          return aborted;
        },
        addEventListener(name, listener) {
          if (name === "abort" && typeof listener === "function")
            listeners.push(listener);
        },
        removeEventListener(name, listener) {
          if (name !== "abort")
            return;
          const index = listeners.indexOf(listener);
          if (index >= 0)
            listeners.splice(index, 1);
        }
      },
      abort() {
        if (aborted)
          return;
        aborted = true;
        for (const listener of listeners.slice()) {
          try {
            listener({ type: "abort" });
          } catch (_) {}
        }
        listeners.length = 0;
      }
    };
  }
  function registerCapability(name, handler) {
    if (typeof name !== "string" || !name || typeof handler !== "function")
      throw new TypeError("Capability registration requires a name and handler");
    capabilityHandlers[name] = handler;
    return () => {
      if (capabilityHandlers[name] === handler)
        delete capabilityHandlers[name];
    };
  }
  function setPermissionHandler(handler) {
    if (handler !== null && typeof handler !== "function")
      throw new TypeError("Permission handler must be a function or null");
    permissionHandler = handler;
  }
  function registeredCapabilityNames() {
    return Object.keys(capabilityHandlers);
  }
  function invokeRegisteredCapability(name, params, context) {
    const handler = capabilityHandlers[name];
    if (typeof handler !== "function")
      throw Object.assign(new Error(`No Web handler is configured for ${name}`), { code: "unconfigured" });
    return handler(params, context);
  }
  function requestCapabilityPermission(name, params, context) {
    if (typeof permissionHandler === "function")
      return permissionHandler(name, params, context);
    if (name.startsWith("platform.storage."))
      return true;
    throw Object.assign(new Error(`No Web permission handler is configured for ${name}`), { code: "unconfigured" });
  }
  function getPermissionHandler() {
    return permissionHandler;
  }
  module.exports = {
    hostCompat,
    MAX_OUTBOUND,
    MAX_REQUESTS,
    REQUEST_TIMEOUT_MS,
    MAX_STORAGE_ITEM_BYTES,
    NATIVE_CANVAS_DIMENSION,
    BROWSER_CANVAS_DIMENSION,
    HOST_FONT_SLOT_SIZES,
    HOST_BOLD_SLOTS,
    HOST_ASCII_START,
    HOST_ASCII_COUNT,
    HOST_SANS_FAMILY,
    HOST_MONO_FAMILY,
    capabilityHandlers,
    splitGraphemes,
    fontSlotSizePx,
    fontSlotDefaultLineHeight,
    fontCssForSlot,
    isRecord,
    utf8Length,
    encodeUtf8,
    decodeUtf8,
    createAbortController,
    registerCapability,
    setPermissionHandler,
    getPermissionHandler,
    registeredCapabilityNames,
    invokeRegisteredCapability,
    requestCapabilityPermission
  };
});

// targets/wechat/template/wechat-host/text-and-fonts.js
var require_text_and_fonts = __commonJS((exports, module) => {
  var {
    BROWSER_CANVAS_DIMENSION,
    HOST_FONT_SLOT_SIZES,
    HOST_BOLD_SLOTS,
    HOST_ASCII_START,
    HOST_ASCII_COUNT,
    splitGraphemes,
    fontSlotSizePx,
    fontSlotDefaultLineHeight,
    fontCssForSlot,
    encodeUtf8,
    decodeUtf8
  } = require_helpers();
  var textAndFontMethods = {
    ensureScratchTextContext(minWidth = 64, minHeight = 64) {
      if (this.textRasterSupported === false)
        return null;
      const width = Math.max(1, Math.min(4096, Math.ceil(minWidth)));
      const height = Math.max(1, Math.min(4096, Math.ceil(minHeight)));
      if (!this.scratchTextCanvas) {
        let canvas = null;
        try {
          if (typeof globalThis.OffscreenCanvas === "function") {
            canvas = new globalThis.OffscreenCanvas(width, height);
          } else if (this.wx && typeof this.wx.createOffscreenCanvas === "function") {
            canvas = this.wx.createOffscreenCanvas({ type: "2d", width, height });
          } else if (typeof globalThis.document === "object" && globalThis.document && typeof globalThis.document.createElement === "function") {
            canvas = globalThis.document.createElement("canvas");
            canvas.width = width;
            canvas.height = height;
          }
        } catch (_) {
          canvas = null;
        }
        const ctx = canvas && typeof canvas.getContext === "function" ? canvas.getContext("2d", { willReadFrequently: true }) : null;
        if (!canvas || !ctx || typeof ctx.fillText !== "function" || typeof ctx.getImageData !== "function" || typeof ctx.clearRect !== "function") {
          this.textRasterSupported = false;
          return null;
        }
        this.scratchTextCanvas = canvas;
        this.scratchTextContext = ctx;
      }
      if (this.scratchTextCanvas.width < width)
        this.scratchTextCanvas.width = width;
      if (this.scratchTextCanvas.height < height)
        this.scratchTextCanvas.height = height;
      return this.scratchTextContext;
    },
    measureTextContext() {
      const scratch = this.ensureScratchTextContext(64, 64);
      if (scratch && typeof scratch.measureText === "function")
        return scratch;
      if (this.context && typeof this.context.measureText === "function")
        return this.context;
      if (this.system?.root && this.system.root !== this)
        return this.system.root.measureTextContext();
      return null;
    },
    installHostFontMetrics() {
      if (!this.exports || !this.host || typeof this.exports.web_set_host_fonts !== "function")
        return;
      const ctx = this.measureTextContext();
      const slotCount = HOST_FONT_SLOT_SIZES.length;
      const lineHeights = new Float32Array(slotCount);
      const cjkAdvances = new Float32Array(slotCount);
      const asciiAdvances = new Float32Array(slotCount * HOST_ASCII_COUNT);
      const previousFont = ctx ? ctx.font : "";
      try {
        for (let slot = 0;slot < slotCount; slot += 1) {
          const sizePx = fontSlotSizePx(slot);
          const defaultLh = fontSlotDefaultLineHeight(slot);
          const isMono = slot >= 16 && slot <= 18;
          if (ctx)
            ctx.font = fontCssForSlot(slot, sizePx);
          let lh = defaultLh;
          let cjk = sizePx;
          if (ctx) {
            const sample = ctx.measureText("Mg永");
            const boxAscent = Number(sample?.fontBoundingBoxAscent ?? sample?.actualBoundingBoxAscent ?? 0);
            const boxDescent = Number(sample?.fontBoundingBoxDescent ?? sample?.actualBoundingBoxDescent ?? 0);
            if (Number.isFinite(boxAscent + boxDescent) && boxAscent + boxDescent > 0) {
              lh = Math.max(defaultLh, Math.ceil(boxAscent + boxDescent));
            }
            const cjkWidth = Number(ctx.measureText("永")?.width);
            if (Number.isFinite(cjkWidth) && cjkWidth > 0)
              cjk = cjkWidth;
          }
          lineHeights[slot] = lh;
          cjkAdvances[slot] = cjk;
          const base = slot * HOST_ASCII_COUNT;
          for (let index = 0;index < HOST_ASCII_COUNT; index += 1) {
            const cp = HOST_ASCII_START + index;
            const fallbackAdv = isMono ? Math.max(1, Math.round(sizePx * 0.6)) : cp === 32 ? Math.max(1, Math.round(sizePx * 0.32)) : Math.max(1, Math.round(sizePx * 0.56));
            if (ctx) {
              const measured = Number(ctx.measureText(String.fromCharCode(cp))?.width);
              asciiAdvances[base + index] = Number.isFinite(measured) && measured >= 0 && (cp === 32 || measured > 0) ? measured : fallbackAdv;
            } else {
              asciiAdvances[base + index] = fallbackAdv;
            }
          }
        }
      } finally {
        if (ctx && previousFont) {
          try {
            ctx.font = previousFont;
          } catch (_) {}
        }
      }
      const lhBytes = new Uint8Array(lineHeights.buffer);
      const cjkBytes = new Uint8Array(cjkAdvances.buffer);
      const asciiBytes = new Uint8Array(asciiAdvances.buffer);
      this.withBytes(lhBytes, (lhPtr) => this.withBytes(cjkBytes, (cjkPtr) => this.withBytes(asciiBytes, (asciiPtr) => {
        this.check(this.exports.web_set_host_fonts(this.host, slotCount, lhPtr, cjkPtr, asciiPtr), "PocketJS rejected Canvas2D host font metrics.");
      })));
    },
    rasterTextContext(minWidth, minHeight) {
      if (this.system?.root && this.system.root !== this) {
        return this.system.root.ensureScratchTextContext(minWidth, minHeight);
      }
      return this.ensureScratchTextContext(minWidth, minHeight);
    },
    syncTextMasks(scale = this.scale, aux = 0) {
      if (!this.exports || !this.host || this.disposed || typeof this.exports.web_missing_text_runs !== "function" || typeof this.exports.web_upload_text_mask !== "function") {
        return;
      }
      if (this.textRasterSupported === false)
        return;
      if (!this.rasterTextContext(64, 64))
        return;
      const resolvedScale = Math.max(1, Math.min(4, Math.floor(Number(scale) || 1)));
      if (this.exports.web_missing_text_runs(this.host, resolvedScale, aux ? 1 : 0) !== 0)
        return;
      const resultLen = this.exports.web_result_len(this.host);
      if (!resultLen)
        return;
      const resultPtr = this.exports.web_result_ptr(this.host);
      if (!resultPtr)
        return;
      let runs;
      try {
        runs = JSON.parse(decodeUtf8(new Uint8Array(this.exports.memory.buffer, resultPtr, resultLen)));
      } catch (_) {
        return;
      }
      if (!Array.isArray(runs) || !runs.length)
        return;
      for (const run of runs) {
        const text = typeof run?.text === "string" ? run.text.replace(/\r/g, "") : "";
        if (!text)
          continue;
        const slot = Number(run.slot) >>> 0;
        const align = Number(run.align) >>> 0;
        const s = Math.max(1, Math.min(4, Number(run.scale) || resolvedScale));
        const explicitSize = Number.isFinite(run.fontSize) && run.fontSize > 0;
        const sizePx = explicitSize ? Math.min(1024, Math.max(1, run.fontSize)) : fontSlotSizePx(slot);
        const lh = Number.isFinite(Number(run.lh)) && Number(run.lh) > 0 ? Number(run.lh) : explicitSize ? fontSlotDefaultLineHeight(slot) * sizePx / fontSlotSizePx(slot) : fontSlotDefaultLineHeight(slot);
        const tracking = Number.isFinite(Number(run.tr)) ? Number(run.tr) : 0;
        const lines = text.split(`
`);
        const lineGraphemes = tracking !== 0 ? lines.map((line) => splitGraphemes(line)) : null;
        const measureCtx = this.rasterTextContext(64, 64);
        if (!measureCtx)
          return;
        measureCtx.font = fontCssForSlot(slot, sizePx);
        const lineWidths = lines.map((line, lineIdx) => {
          if (!line)
            return 0;
          if (tracking === 0) {
            const w = Number(measureCtx.measureText(line)?.width);
            return Number.isFinite(w) && w > 0 ? w : line.length * sizePx * 0.6;
          }
          let sum = 0;
          for (const ch of lineGraphemes[lineIdx]) {
            const w = Number(measureCtx.measureText(ch)?.width);
            sum += (Number.isFinite(w) && w >= 0 ? w : sizePx * 0.6) + tracking;
          }
          return Math.max(0, sum);
        });
        const maxLineW = Math.max(1, ...lineWidths);
        const hasBoxW = Number.isFinite(Number(run.boxW)) && Number(run.boxW) > 0;
        const boxW = hasBoxW ? Number(run.boxW) : maxLineW;
        const logicalW = Math.max(boxW, maxLineW);
        const logicalH = Math.max(lh, lines.length * lh);
        const pad = Math.ceil(sizePx * 0.4) + 2;
        const af = Array.isArray(run.af) && run.af.length === 4 && run.af.every((v) => Number.isFinite(Number(v))) ? run.af.map(Number) : null;
        const corners = [
          [-pad, -pad],
          [logicalW + pad, -pad],
          [logicalW + pad, logicalH + pad],
          [-pad, logicalH + pad]
        ];
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const [lx, ly] of corners) {
          const px = af ? (af[0] * lx + af[2] * ly) * s : lx * s;
          const py = af ? (af[1] * lx + af[3] * ly) * s : ly * s;
          if (px < minX)
            minX = px;
          if (py < minY)
            minY = py;
          if (px > maxX)
            maxX = px;
          if (py > maxY)
            maxY = py;
        }
        const offsetX = Math.floor(minX);
        const offsetY = Math.floor(minY);
        const width = Math.min(4096, Math.max(1, Math.ceil(maxX) - offsetX));
        const height = Math.min(4096, Math.max(1, Math.ceil(maxY) - offsetY));
        const ctx = this.rasterTextContext(width, height);
        if (!ctx)
          return;
        ctx.save();
        try {
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.clearRect(0, 0, width, height);
          if (af)
            ctx.setTransform(af[0] * s, af[1] * s, af[2] * s, af[3] * s, -offsetX, -offsetY);
          else
            ctx.setTransform(s, 0, 0, s, -offsetX, -offsetY);
          ctx.font = fontCssForSlot(slot, sizePx);
          ctx.fillStyle = "#ffffff";
          ctx.textAlign = "left";
          ctx.textBaseline = "middle";
          for (let lineIdx = 0;lineIdx < lines.length; lineIdx += 1) {
            const line = lines[lineIdx];
            if (!line)
              continue;
            const lw = lineWidths[lineIdx];
            const startX = align === 1 ? (boxW - lw) * 0.5 : align === 2 ? boxW - lw : 0;
            const midY = lineIdx * lh + lh * 0.5;
            if (tracking === 0) {
              ctx.fillText(line, startX, midY);
            } else {
              let penX = startX;
              for (const ch of lineGraphemes[lineIdx]) {
                ctx.fillText(ch, penX, midY);
                const adv = Number(ctx.measureText(ch)?.width);
                penX += (Number.isFinite(adv) && adv >= 0 ? adv : sizePx * 0.6) + tracking;
              }
            }
          }
        } finally {
          ctx.restore();
        }
        let rgba;
        try {
          rgba = ctx.getImageData(0, 0, width, height).data;
        } catch (_) {
          this.textRasterSupported = false;
          return;
        }
        let cropX0 = width, cropY0 = height, cropX1 = -1, cropY1 = -1;
        for (let py = 0;py < height; py += 1) {
          const rowBase = py * width * 4 + 3;
          for (let px = 0;px < width; px += 1) {
            if (rgba[rowBase + px * 4] !== 0) {
              if (px < cropX0)
                cropX0 = px;
              if (py < cropY0)
                cropY0 = py;
              if (px > cropX1)
                cropX1 = px;
              if (py > cropY1)
                cropY1 = py;
            }
          }
        }
        if (cropX1 < cropX0 || cropY1 < cropY0) {
          if (/\S/.test(text)) {
            this.textRasterSupported = false;
            return;
          }
          const empty = new Uint8Array([0]);
          this.withBytes(empty, (ptr, len) => {
            this.exports.web_upload_text_mask(this.host, run.kl >>> 0, run.kh >>> 0, 1, 1, 0, 0, ptr, len);
          });
          continue;
        }
        const cropW = cropX1 - cropX0 + 1;
        const cropH = cropY1 - cropY0 + 1;
        const alpha = new Uint8Array(cropW * cropH);
        for (let py = 0;py < cropH; py += 1) {
          const srcRow = ((cropY0 + py) * width + cropX0) * 4 + 3;
          const dstRow = py * cropW;
          for (let px = 0;px < cropW; px += 1) {
            alpha[dstRow + px] = rgba[srcRow + px * 4];
          }
        }
        this.withBytes(alpha, (ptr, len) => {
          this.exports.web_upload_text_mask(this.host, run.kl >>> 0, run.kh >>> 0, cropW, cropH, offsetX + cropX0, offsetY + cropY0, ptr, len);
        });
      }
    }
  };
  module.exports = { textAndFontMethods };
});

// targets/wechat/template/wechat-host/outbound-and-scheduler.js
var require_outbound_and_scheduler = __commonJS((exports, module) => {
  var { encodeMessage, decodeMessage } = require_binary_bridge();
  var { isWechatBuiltinCapability, wechatBuiltinCapability } = require_wechat_system();
  var {
    hostCompat,
    MAX_OUTBOUND,
    MAX_REQUESTS,
    REQUEST_TIMEOUT_MS,
    MAX_STORAGE_ITEM_BYTES,
    capabilityHandlers,
    isRecord,
    utf8Length,
    decodeUtf8,
    createAbortController,
    getPermissionHandler,
    invokeRegisteredCapability,
    requestCapabilityPermission
  } = require_helpers();
  var {
    isSharedHostCapability,
    isSharedHostStreamTopic,
    openSharedHostStream,
    cancelSharedHostStream,
    recordHostGuestEvent,
    dispatchSharedHostCapability,
    dispatchSharedStorageCapability
  } = hostCompat;
  function directBrowserImageData(host, buffer, pointer, length) {
    if (!host.browserImageData || host.system)
      return null;
    if (!(buffer instanceof ArrayBuffer)) {
      host.directImageData = null;
      return null;
    }
    const { width, height } = host.imageData;
    const current = host.directImageData;
    if (current?.data.buffer === buffer && current.data.byteOffset === pointer && current.data.length === length && current.width === width && current.height === height)
      return current;
    host.directImageData = null;
    const pixels = new Uint8ClampedArray(buffer, pointer, length);
    try {
      const image = new host.browserImageData(pixels, width, height);
      if (image.data === pixels && image.width === width && image.height === height && image.colorSpace === host.imageData.colorSpace) {
        host.directImageData = image;
        return image;
      }
    } catch (_) {}
    host.browserImageData = null;
    return null;
  }
  var outboundAndSchedulerMethods = {
    draw() {
      if (this.headless) {
        this.system?.childFrame(this);
        return;
      }
      if (!this.exports || !this.imageData || !this.context)
        return;
      const pointer = this.system ? this.system.composite() : this.exports.web_pixels(this.host);
      const length = this.system ? this.logicalWidth * this.logicalHeight * this.scale * this.scale * 4 : this.exports.web_pixels_len(this.host);
      if (!pointer || length !== this.imageData.data.length) {
        this.directImageData = null;
        return;
      }
      const profile = this.frameProfiler?.active ? this.frameProfiler : undefined;
      const copyStart = profile?.clock();
      const buffer = this.exports.memory.buffer;
      const direct = directBrowserImageData(this, buffer, pointer, length);
      let copyElapsed = 0;
      if (direct) {
        const uploadStart2 = profile?.clock();
        if (profile)
          copyElapsed = uploadStart2 - copyStart;
        try {
          this.context.putImageData(direct, 0, 0);
          if (profile) {
            profile.pixelCopy += copyElapsed;
            profile.upload += profile.clock() - uploadStart2;
            profile.pixelCount = length / 4;
          }
          return;
        } catch (_) {
          this.directImageData = null;
          this.browserImageData = null;
          if (profile)
            profile.upload += profile.clock() - uploadStart2;
        }
      }
      const fallbackCopyStart = direct ? profile?.clock() : copyStart;
      this.imageData.data.set(new Uint8ClampedArray(buffer, pointer, length));
      const uploadStart = profile?.clock();
      this.context.putImageData(this.imageData, 0, 0);
      if (profile) {
        profile.pixelCopy += copyElapsed + uploadStart - fallbackCopyStart;
        profile.upload += profile.clock() - uploadStart;
        profile.pixelCount = length / 4;
      }
    },
    workState() {
      this.check(this.exports.web_wechat_work_state(this.host), "PocketJS scheduler state is unavailable.");
      const pointer = this.exports.web_result_ptr(this.host);
      const length = this.exports.web_result_len(this.host);
      return decodeMessage(new Uint8Array(this.exports.memory.buffer, pointer, length));
    },
    schedule() {
      if (!this.exports || !this.visible || this.disposed || this.running)
        return;
      let state;
      try {
        state = this.workState();
      } catch (error) {
        this.onError(error);
        return;
      }
      if (state.continuous || this.queuedGameMove) {
        if (this.modelFrameClock && !this.canvas.requestAnimationFrame) {
          this.scheduleModelFrame(state.simulationHz);
          return;
        }
        this.running = true;
        this.rafUsesCanvas = !!this.canvas.requestAnimationFrame;
        const scheduleFrame = this.rafUsesCanvas ? (callback) => this.canvas.requestAnimationFrame(callback) : (callback) => setTimeout(callback, 16);
        this.raf = scheduleFrame(() => {
          this.running = false;
          this.raf = 0;
          if (!this.visible || this.disposed)
            return;
          this.advance();
          this.schedule();
        });
        return;
      }
      const frames = Number(state.framesUntilTimer || 0);
      if (frames <= 0)
        return;
      this.running = true;
      this.scheduledIdle = frames > 1 ? { frames, scheduledAt: Date.now(), hz: Math.max(1, Number(state.simulationHz) || 60) } : null;
      const delay = Math.max(1, Math.ceil(frames * 1000 / Math.max(1, Number(state.simulationHz) || 60)));
      this.timer = setTimeout(() => {
        this.running = false;
        this.timer = 0;
        this.scheduledIdle = null;
        if (!this.visible || this.disposed)
          return;
        if (frames > 1 && !this.disposed && this.exports && this.host) {
          this.exports.web_wechat_skip_idle_frames(this.host, frames - 1);
        }
        this.advance();
        this.schedule();
      }, delay);
    },
    scheduleModelFrame(simulationHz) {
      const interval = 1000 / Math.max(1, Number(simulationHz) || Number(this.config.tickHz) || 60);
      this.running = true;
      const onFrame = (time) => {
        const due = this.nextModelFrameTime ?? time;
        if (time + 0.5 < due) {
          this.modelFrame = this.modelFrameClock.requestAnimationFrame(onFrame);
          return;
        }
        this.nextModelFrameTime = due + (1 + Math.floor((time + 0.5 - due) / interval)) * interval;
        this.modelFrame = null;
        this.running = false;
        if (!this.visible || this.disposed)
          return;
        this.advance();
        this.schedule();
      };
      this.modelFrame = this.modelFrameClock.requestAnimationFrame(onFrame);
    },
    wake(deferred = false, modelUpdate = false) {
      if (!this.exports || this.disposed || !this.visible)
        return;
      if (deferred) {
        if (this.running && !this.scheduledIdle)
          return;
        this.stopScheduled();
        if (modelUpdate && this.modelFrameClock) {
          this.scheduleModelFrame();
          return;
        }
        this.running = true;
        this.timer = setTimeout(() => {
          this.running = false;
          this.timer = 0;
          if (!this.visible || this.disposed)
            return;
          this.advance();
          this.schedule();
        }, 16);
        return;
      }
      this.stopScheduled();
      this.advance();
      this.schedule();
    },
    stopScheduled() {
      if (this.modelFrame !== null) {
        this.modelFrameClock.cancelAnimationFrame(this.modelFrame);
        this.modelFrame = null;
      }
      if (this.scheduledIdle) {
        const info = this.scheduledIdle;
        this.scheduledIdle = null;
        if (!this.disposed && this.exports && this.host) {
          const elapsedMs = Math.max(0, Date.now() - info.scheduledAt);
          const elapsedFrames = Math.min(Math.max(0, info.frames - 1), Math.floor(elapsedMs * info.hz / 1000));
          if (elapsedFrames > 0) {
            this.exports.web_wechat_skip_idle_frames(this.host, elapsedFrames);
          }
        }
      }
      if (this.raf || this.running && this.rafUsesCanvas) {
        if (this.rafUsesCanvas && this.canvas && this.canvas.cancelAnimationFrame)
          this.canvas.cancelAnimationFrame(this.raf);
        else
          clearTimeout(this.raf);
      }
      if (this.timer)
        clearTimeout(this.timer);
      this.raf = 0;
      this.rafUsesCanvas = false;
      this.timer = 0;
      this.running = false;
    },
    show() {
      if (this.disposed || !this.exports)
        return;
      this.visible = true;
      this.reportViewport();
      this.wake();
    },
    hide() {
      if (this.disposed)
        return;
      const hadInput = Boolean(this.input);
      this.contacts = [];
      this.queuedGameMove = null;
      this.visible = false;
      if (this.system?.root === this)
        this.system.suspend();
      this.stopScheduled();
      this.cancelPending("page inactive");
      this.imeDismiss({});
      if (hadInput && this.wx.hideKeyboard)
        this.wx.hideKeyboard({ complete: () => {} });
    },
    declared(capability) {
      if (isSharedHostCapability(capability))
        return true;
      const requires = this.config.requires || [];
      const optional = this.config.optional || [];
      if (capability.startsWith("platform.storage.")) {
        return requires.includes(capability) || optional.includes(capability) || requires.includes("platform.storage") || optional.includes("platform.storage");
      }
      return requires.includes(capability) || optional.includes(capability);
    },
    drainOutbound() {
      if (this.draining || this.disposed)
        return;
      this.draining = true;
      try {
        let passes = 0;
        while (this.outbound.length && passes++ < MAX_OUTBOUND * 2) {
          const event = this.outbound.shift();
          if (!event)
            continue;
          const name = event.name || event.method;
          const payload = event.payload || event.params || {};
          if (name === "host.request")
            this.handleRequest(payload);
          else if (name === "stream.open" && typeof payload.streamId === "string" && isSharedHostStreamTopic(payload.topic)) {
            openSharedHostStream(this.hostCompat, payload.streamId, payload.topic, (packet) => {
              if (this.disposed || !this.exports || !this.host)
                return;
              this.deliverResponse(encodeMessage(packet), false);
            });
          } else if ((name === "stream.cancel" || name === "stream.end") && typeof payload.streamId === "string") {
            cancelSharedHostStream(this.hostCompat, payload.streamId);
          } else if (name === "textInput.open")
            this.openInput(payload);
          else if (name === "textInput.update")
            this.updateInput(payload);
          else if (name === "textInput.close")
            this.closeInput(true);
          else if (name === "platform.back.gesture.forward") {
            if (this.visible && this.system && this.system.root && this.system.root !== this && !this.system.root.disposed) {
              this.system.root.deliverGuestEvent("platform.back.gesture", payload);
            }
          }
        }
      } finally {
        this.draining = false;
      }
    },
    async handleRequest(request) {
      if (!isRecord(request) || typeof request.requestId !== "string" || typeof request.capability !== "string")
        return;
      if (this.disposed || !this.exports || !this.host)
        return;
      if (!this.visible) {
        this.respond(request, false, null, { code: "cancelled", message: "page inactive" });
        return;
      }
      if (this.pending.size >= MAX_REQUESTS) {
        this.respond(request, false, null, { code: "request_quota", message: `${this.hostLabel()} host request limit reached` });
        return;
      }
      if (!this.declared(request.capability)) {
        this.respond(request, false, null, { code: "permission_denied", message: `Capability is not declared: ${request.capability}` });
        return;
      }
      const systemTransport = this.system && this.system.handles(request.capability);
      const generation = this.generation;
      const record = { request, generation, timer: 0, cancelled: false, controller: createAbortController() };
      this.pending.set(request.requestId, record);
      record.timer = setTimeout(() => {
        if (!this.pending.delete(request.requestId))
          return;
        record.cancelled = true;
        record.controller.abort();
        this.respond(request, false, null, { code: "timeout", message: `${this.hostLabel()} host request timed out` });
      }, REQUEST_TIMEOUT_MS);
      try {
        const authorize = getPermissionHandler();
        if (systemTransport || isWechatBuiltinCapability(request.capability) || isSharedHostCapability(request.capability) || Object.hasOwn(this.capabilityHandlers, request.capability)) {} else if (typeof authorize === "function") {
          const allowed = await authorize(request.capability, request.params || {}, {
            wx: this.wx,
            signal: record.controller.signal
          });
          if (!allowed)
            throw this.error("permission_denied", "Permission request was cancelled");
        } else if (!request.capability.startsWith("platform.storage.")) {
          throw this.error("unconfigured", `No ${this.hostLabel()} handler is configured for ${request.capability}`);
        }
        if (record.cancelled || generation !== this.generation)
          return;
        const result = systemTransport ? await this.system.request(this, request, record.controller.signal) : await this.dispatchCapability(request.capability, request.params || {}, record.controller.signal);
        if (!this.pending.has(request.requestId) || generation !== this.generation || record.cancelled)
          return;
        this.respond(request, true, result, null);
        this.pending.delete(request.requestId);
        clearTimeout(record.timer);
      } catch (error) {
        if (!this.pending.delete(request.requestId) || generation !== this.generation || record.cancelled)
          return;
        clearTimeout(record.timer);
        const shape = error && error.code ? { code: String(error.code), message: String(error.message || error.code) } : { code: "host_error", message: String(error && error.message || error) };
        this.respond(request, false, null, shape);
      }
    },
    error(code, message) {
      const error = new Error(message);
      error.code = code;
      return error;
    },
    async dispatchCapability(capability, params, signal) {
      if (Object.hasOwn(this.capabilityHandlers, capability)) {
        return this.capabilityHandlers[capability](params, { signal, wx: this.wx });
      }
      if (isWechatBuiltinCapability(capability))
        return wechatBuiltinCapability(this, capability, params);
      if (isSharedHostCapability(capability)) {
        return dispatchSharedHostCapability(this.hostCompat, capability, params, {
          wx: this.wx,
          document: typeof globalThis.document !== "undefined" ? globalThis.document : undefined,
          navigator: typeof globalThis.navigator !== "undefined" ? globalThis.navigator : undefined
        });
      }
      if (capability.startsWith("platform.storage."))
        return this.storage(capability, params);
      const handler = capabilityHandlers[capability];
      if (typeof handler !== "function")
        throw this.error("unconfigured", `No ${this.hostLabel()} handler is configured for ${capability}`);
      return handler(params, { signal, wx: this.wx });
    },
    storageKey(namespace, key) {
      if (typeof key !== "string" || key.length < 1 || key.length > 512)
        throw this.error("invalid_argument", "Storage key must be 1 to 512 characters");
      if (namespace !== undefined && (typeof namespace !== "string" || namespace.length > 128))
        throw this.error("invalid_argument", "Storage namespace must be at most 128 characters");
      return `pocketjs:v1:${this.config.appId}:${namespace || "app"}:${key}`;
    },
    storage(capability, params) {
      const appId = this.config.appId;
      const label = this.hostLabel();
      return dispatchSharedStorageCapability(capability, params, {
        appId,
        hostLabel: label,
        prefixFor: (ns) => `pocketjs:v1:${appId}:${ns || "app"}:`,
        getRaw: (fullKey) => new Promise((resolve, reject) => this.wx.getStorage({
          key: fullKey,
          success: (result) => resolve(typeof result?.data === "string" ? result.data : null),
          fail: (error) => {
            const message = String(error && error.errMsg || "");
            if (message.includes("not found") || message.includes("data not found"))
              resolve(null);
            else
              reject(this.error("storage_failed", message || `${label} storage read failed`));
          }
        })),
        setRaw: (fullKey, encoded) => new Promise((resolve, reject) => this.wx.setStorage({
          key: fullKey,
          data: encoded,
          success: () => resolve(null),
          fail: (error) => reject(this.error("storage_failed", String(error && error.errMsg || `${label} storage write failed`)))
        })),
        removeRaw: (fullKey) => new Promise((resolve, reject) => this.wx.removeStorage({
          key: fullKey,
          success: () => resolve(null),
          fail: (error) => reject(this.error("storage_failed", String(error && error.errMsg || `${label} storage removal failed`)))
        })),
        listKeys: () => new Promise((resolve, reject) => this.wx.getStorageInfo({
          success: (info) => resolve(Array.isArray(info?.keys) ? info.keys : []),
          fail: (error) => reject(this.error("storage_failed", String(error && error.errMsg || `${label} storage listing failed`)))
        }))
      });
    },
    respond(request, ok, result, error) {
      const packet = encodeMessage({
        type: "event",
        name: "host.response",
        payload: {
          requestId: request.requestId,
          capability: request.capability,
          ok,
          ...ok ? { result: result === undefined ? null : result } : { error }
        }
      }, request.capability.startsWith("media.live2d.model.") ? 4 * 1024 * 1024 : 64 * 1024);
      this.deliverResponse(packet, request.capability === "media.live2d.model.update" && ok);
    },
    deliverResponse(packet, modelUpdate = false) {
      if (!this.exports || this.disposed)
        return;
      this.withBytes(packet, (pointer, length) => this.check(this.exports.web_wechat_deliver(this.host, pointer, length), "PocketJS rejected a host response."));
      this.drainOutbound();
      this.wake(true, modelUpdate);
    },
    deliverGuestEvent(method, params, wake = true) {
      recordHostGuestEvent(this.hostCompat, method, params);
      if (!this.exports || this.disposed)
        return;
      const methodBytes = this.allocBytes(method);
      const paramsBytes = this.allocBytes(encodeMessage(params || {}));
      try {
        this.check(this.exports.web_wechat_guest_event(this.host, methodBytes.pointer, methodBytes.length, paramsBytes.pointer, paramsBytes.length), "PocketJS rejected a native input event.");
      } finally {
        this.exports.web_free(methodBytes.pointer, methodBytes.length);
        this.exports.web_free(paramsBytes.pointer, paramsBytes.length);
      }
      this.drainOutbound();
      if (wake)
        this.wake();
    }
  };
  module.exports = { outboundAndSchedulerMethods };
});

// targets/wechat/template/wechat-host/ime-helpers.js
var require_ime_helpers = __commonJS((exports, module) => {
  var { isRecord } = require_helpers();
  var imeMethods = {
    inputStyle(value) {
      const rect = isRecord(value.rect) ? value.rect : { x: 8, y: 8, width: 240, height: 38 };
      const x = Math.max(0, Number(rect.x) || 0);
      const y = Math.max(0, Number(rect.y) || 0);
      const width = Math.max(40, Number(rect.width) || 240);
      const height = Math.max(28, Number(rect.height) || 38);
      const fontSize = [12, 14, 16].includes(value.fontSize) ? value.fontSize : 14;
      const radius = Math.max(0, Math.min(24, Number(value.borderRadius) || 8));
      const paddingH = Math.max(0, Number(value.paddingHorizontal) || 12);
      const paddingV = Math.max(0, Number(value.paddingVertical) || 8);
      return [
        `left:${x}px`,
        `top:${y}px`,
        `width:${width}px`,
        `height:${height}px`,
        `font-size:${fontSize}px`,
        `line-height:${Math.max(20, height - paddingV * 2)}px`,
        `color:${value.textColor || "#283444"}`,
        `background:${value.fillColor || "#ffffff"}`,
        `border:1px solid ${value.focusedBorderColor || value.borderColor || "#2676cb"}`,
        `border-radius:${radius}px`,
        `padding:0 ${paddingH}px`
      ].join(";");
    },
    openInput(value) {
      if (this.disposed || !this.visible)
        return;
      if (this.system) {
        const previous = this.system.imeOwner;
        if (previous && previous !== this)
          previous.closeInput(true);
        this.system.imeOwner = this;
      }
      const text = String(value.text ?? "");
      const requestedCursor = Number.isInteger(value.selectionExtent) ? value.selectionExtent : text.length;
      this.input = {
        id: value.id,
        editingSession: value.editingSession,
        revision: Number(value.revision) || 0,
        jsRevision: Number(value.jsRevision) || 0,
        text,
        cursor: Math.max(0, Math.min(text.length, requestedCursor)),
        placeholder: String(value.placeholder || ""),
        confirmType: value.action === "search" ? "search" : value.action === "next" ? "next" : "done",
        cursorSpacing: Math.max(0, Number(value.paddingVertical) || 8),
        style: this.inputStyle(value)
      };
      this.inputRevision = this.input.revision;
      this.onInput({ ...this.input, visible: true, focus: true });
    },
    updateInput(value) {
      if (this.disposed || !this.visible)
        return;
      if (!this.input || value.id !== undefined && String(value.id) !== String(this.input.id))
        return;
      if (value.editingSession && value.editingSession !== this.input.editingSession)
        return;
      const nextText = value.text !== undefined ? String(value.text) : this.input.text;
      const textChanged = nextText !== this.input.text;
      const requestedCursor = Number.isInteger(value.selectionExtent) ? value.selectionExtent : textChanged ? nextText.length : this.input.cursor;
      const nextCursor = Math.max(0, Math.min(nextText.length, requestedCursor));
      const cursorChanged = nextCursor !== this.input.cursor;
      this.input = {
        ...this.input,
        ...textChanged || cursorChanged ? { text: nextText, cursor: nextCursor } : {},
        ...value.revision !== undefined ? { revision: Number(value.revision) || this.input.revision } : {},
        ...value.jsRevision !== undefined ? { jsRevision: Number(value.jsRevision) || this.input.jsRevision } : {},
        ...value.rect ? { style: this.inputStyle({ ...this.input, ...value }) } : {}
      };
      this.inputRevision = this.input.revision;
      if (textChanged || cursorChanged || value.rect)
        this.onInput({ ...this.input, visible: true, focus: true });
    },
    closeInput(hideKeyboard) {
      if (!this.input)
        return;
      this.input = null;
      if (this.system?.imeOwner === this)
        this.system.imeOwner = null;
      this.onInput({ visible: false });
      if (hideKeyboard && this.wx.hideKeyboard)
        this.wx.hideKeyboard({ complete: () => {} });
    },
    imeEdit(detail) {
      if (this.system?.root === this && this.system.imeOwner && this.system.imeOwner !== this)
        return this.system.imeOwner.imeEdit(detail);
      if (!this.input)
        return;
      this.inputRevision += 1;
      const text = String(detail.value ?? "");
      const requestedCursor = Number.isInteger(detail.cursor) ? detail.cursor : text.length;
      const cursor = Math.max(0, Math.min(text.length, requestedCursor));
      this.input.text = text;
      this.input.cursor = cursor;
      this.deliverGuestEvent("textInput.edit", {
        id: this.input.id,
        editingSession: this.input.editingSession,
        revision: this.inputRevision,
        jsRevision: this.input.jsRevision,
        text,
        selectionBase: cursor,
        selectionExtent: cursor,
        composingBase: -1,
        composingExtent: -1
      });
    },
    imeSubmit(detail) {
      if (this.system?.root === this && this.system.imeOwner && this.system.imeOwner !== this)
        return this.system.imeOwner.imeSubmit(detail);
      if (!this.input)
        return;
      const text = String(detail.value ?? this.input.text ?? "");
      this.deliverGuestEvent("textInput.submit", {
        id: this.input.id,
        editingSession: this.input.editingSession,
        revision: this.inputRevision,
        jsRevision: this.input.jsRevision,
        text,
        selectionBase: text.length,
        selectionExtent: text.length,
        composingBase: -1,
        composingExtent: -1,
        action: this.input.confirmType
      });
    },
    imeDismiss(detail) {
      if (this.system?.root === this && this.system.imeOwner && this.system.imeOwner !== this)
        return this.system.imeOwner.imeDismiss(detail);
      if (!this.input)
        return;
      const input = this.input;
      this.input = null;
      if (this.system?.imeOwner === this)
        this.system.imeOwner = null;
      this.onInput({ visible: false });
      this.deliverGuestEvent("textInput.dismiss", {
        id: input.id,
        editingSession: input.editingSession,
        revision: this.inputRevision,
        jsRevision: input.jsRevision,
        reason: "blur",
        text: String(detail.value ?? input.text ?? "")
      });
    }
  };
  module.exports = { imeMethods };
});

// targets/wechat/template/wechat-host/host-class.js
var require_host_class = __commonJS((exports, module) => {
  var { encodeMessage, decodeMessage } = require_binary_bridge();
  var { PocketWechatSystem } = require_wechat_system();
  var {
    hostCompat,
    MAX_OUTBOUND,
    NATIVE_CANVAS_DIMENSION,
    BROWSER_CANVAS_DIMENSION,
    isRecord,
    encodeUtf8,
    decodeUtf8
  } = require_helpers();
  var {
    resolveHostCompatViewport,
    defaultHostSurfaceEnvironment,
    createHostCompatState
  } = hostCompat;
  var { textAndFontMethods } = require_text_and_fonts();
  var { outboundAndSchedulerMethods } = require_outbound_and_scheduler();
  var { imeMethods } = require_ime_helpers();

  class PocketWechatHost {
    constructor(options) {
      this.headless = !!options.headless;
      this.system = options.system || null;
      this.wx = options.wx;
      this.config = options.config;
      this.canvas = options.canvas;
      this.context = options.context;
      this.browserImageData = options.browserImageData;
      this.directImageData = null;
      this.onInput = options.onInput;
      this.onError = options.onError;
      this.onWorkerChannel = options.onWorkerChannel;
      this.isActive = options.isActive;
      this.sampleInput = options.sampleInput;
      this.createWebMesh = options.createWebMesh;
      this.createWebNativeText = options.createWebNativeText;
      this.modelFrameClock = options.modelFrameClock;
      this.modelFrame = null;
      this.nextModelFrameTime = null;
      this.webMesh = null;
      this.capabilityHandlers = options.capabilityHandlers || Object.create(null);
      this.instance = null;
      this.exports = null;
      this.host = 0;
      this.scale = 1;
      this.devicePixelRatio = 1;
      this.logicalWidth = 1;
      this.logicalHeight = 1;
      this.width = 1;
      this.height = 1;
      this.scheduledIdle = null;
      this.imageData = null;
      this.outbound = [];
      this.contacts = [];
      this.queuedGameMove = null;
      this.pending = new Map;
      this.raf = 0;
      this.rafUsesCanvas = false;
      this.timer = 0;
      this.running = false;
      this.visible = false;
      this.disposed = false;
      this.draining = false;
      this.input = null;
      this.inputRevision = 0;
      this.generation = 1;
      this.lastClockUs = 0;
      const targetKind = this.config && this.config.provider === "web" ? "web" : "wechat";
      this.hostCompat = options.hostCompat || createHostCompatState({
        hostTarget: targetKind,
        initialUri: options.initialUri ?? (this.config && this.config.initialUri),
        surfaceEnvironment: this.config && this.config.surfaceEnvironment || defaultHostSurfaceEnvironment(targetKind)
      });
      this.scratchTextCanvas = null;
      this.scratchTextContext = null;
      this.textRasterSupported = null;
      if (!this.system && this.config.system) {
        this.system = new PocketWechatSystem(this, (app, system) => new PocketWechatHost({
          wx: this.wx,
          canvas: {},
          context: null,
          headless: true,
          system,
          config: { ...app, enginePath: this.config.enginePath },
          isActive: () => this.visible && !this.disposed,
          onInput: this.onInput,
          onError: this.onError,
          capabilityHandlers: this.capabilityHandlers
        }));
      }
    }
    canvasDimensionLimit() {
      return this.wx && this.wx.__pocketBrowserPreview === true ? BROWSER_CANVAS_DIMENSION : NATIVE_CANVAS_DIMENSION;
    }
    currentDevicePixelRatio(fallback = 1) {
      const provider = this.wx && this.wx.__pocketBrowserDevicePixelRatio;
      let value;
      try {
        value = typeof provider === "function" ? provider() : provider;
      } catch (_) {
        value = undefined;
      }
      if (!(Number.isFinite(Number(value)) && Number(value) > 0))
        value = fallback;
      return Math.min(4, Math.max(0.25, Number(value)));
    }
    pixelScale(width, height, devicePixelRatio) {
      const dimensionLimit = this.canvasDimensionLimit();
      const requested = this.currentDevicePixelRatio(devicePixelRatio || 1);
      return Math.min(4, Math.max(1, Math.ceil(requested)), Math.floor(dimensionLimit / Math.max(1, Math.floor(width))), Math.floor(dimensionLimit / Math.max(1, Math.floor(height))));
    }
    clockNowUs() {
      this.lastClockUs = Math.max(Date.now() * 1000, this.lastClockUs + 1);
      return this.lastClockUs;
    }
    hostLabel() {
      return this.config.provider === "web" ? "Web" : "WeChat";
    }
    async start(width, height, devicePixelRatio) {
      this.logicalWidth = Math.max(1, Math.floor(width));
      this.logicalHeight = Math.max(1, Math.floor(height));
      this.width = this.logicalWidth;
      this.height = this.logicalHeight;
      const dimensionLimit = this.canvasDimensionLimit();
      this.devicePixelRatio = this.currentDevicePixelRatio(devicePixelRatio || 1);
      const scale = this.pixelScale(this.logicalWidth, this.logicalHeight, this.devicePixelRatio);
      if (scale < 1)
        throw new Error(`PocketJS Canvas2D viewport exceeds the ${dimensionLimit}px surface limit.`);
      this.scale = scale;
      this.configureCanvas();
      const imports = {
        env: { __rquickjs_host_now_us: () => this.clockNowUs() },
        pocket_web_worker: {
          now_micros: () => this.clockNowUs(),
          operation: () => -6
        },
        pocket_wechat: {
          host_emit: (pointer, length) => this.enqueueFromWasm(pointer, length)
        },
        pocket_web_mesh: {
          frame: (...args) => this.webMesh?.frame(this.exports.memory, ...args) ?? 0
        },
        pocket_web_text: {
          measure: (...args) => this.webNativeText?.measure(this.exports.memory, ...args) ?? 0,
          raster: (...args) => this.webNativeText?.raster(this.exports.memory, ...args) ?? 0
        }
      };
      const loaded = await this.wx.WXWebAssembly.instantiate(this.config.enginePath, imports);
      if (this.disposed)
        return;
      this.instance = loaded.instance || loaded;
      this.exports = this.instance.exports;
      this.host = this.exports.web_create(this.logicalWidth, this.logicalHeight, this.scale, 0, 0);
      if (!this.host)
        throw new Error("PocketJS WASM could not allocate its runtime host.");
      if (typeof this.exports.web_set_host_fonts === "function") {
        this.installHostFontMetrics();
      } else if (this.createWebNativeText) {
        if (typeof this.exports.web_set_native_text !== "function") {
          throw new Error("PocketJS Web engine does not support browser native text.");
        }
        this.webNativeText = this.createWebNativeText(this.context);
        if (!this.webNativeText)
          throw new Error("PocketJS browser native text is unavailable.");
        this.check(this.exports.web_set_native_text(this.host, 1), "PocketJS could not enable browser native text.");
      }
      if (!this.headless && !this.system && typeof this.exports.web_live2d_mesh_try_present === "function") {
        this.webMesh = this.createWebMesh?.(this.context) ?? null;
      }
      const external = this.config.externalGuest;
      if (external) {
        if (!(external.qjbc instanceof Uint8Array) || !(external.pak instanceof Uint8Array) || typeof this.exports.web_boot !== "function" || typeof this.exports.web_set_identity !== "function") {
          throw new Error("PocketJS external Guest requires QJBC, PAK and the generic Web boot ABI.");
        }
        const identity = encodeUtf8(String(this.config.appId || "pocket.web.guest"));
        this.withBytes(identity, (identityPointer, identityLength) => this.check(this.exports.web_set_identity(this.host, identityPointer, identityLength, Number(external.hostAbi || 1)), "PocketJS Web Guest identity was rejected."));
        const workerDeclaration = this.config.worker?.descriptor?.declaration || this.config.worker?.declaration;
        if (workerDeclaration?.channels?.length && typeof this.exports.web_worker_channels_configure === "function") {
          const channels = encodeUtf8(JSON.stringify(workerDeclaration.channels));
          this.withBytes(channels, (pointer, length) => this.check(this.exports.web_worker_channels_configure(this.host, pointer, length), "PocketJS Worker channel declaration was rejected."));
        }
        this.withBytes(external.qjbc, (qjbcPointer, qjbcLength) => this.withBytes(external.pak, (pakPointer, pakLength) => this.check(this.exports.web_boot(this.host, qjbcPointer, qjbcLength, pakPointer, pakLength, Number(external.tickHz || this.config.tickHz || 60), this.scale), "PocketJS external QuickJS guest did not boot.")));
      } else {
        this.check(this.exports.web_wechat_boot_index ? this.exports.web_wechat_boot_index(this.host, this.scale, this.config.index || 0) : this.exports.web_wechat_boot(this.host, this.scale), "PocketJS QuickJS guest did not boot.");
      }
      this.visible = !!this.isActive();
      this.reportViewport();
      if (!this.headless && typeof this.exports.web_present === "function") {
        this.syncTextMasks(this.scale, 0);
        this.syncTextMasks(this.scale, 1);
        this.check(this.exports.web_present(this.host), "PocketJS renderer failed to present DrawOps.");
      }
      this.draw();
      if (this.visible)
        this.drainOutbound();
      this.schedule();
    }
    reportViewport() {
      if (!this.exports || this.disposed || !this.visible)
        return;
      const info = this.wx.getWindowInfo ? this.wx.getWindowInfo() : this.wx.getSystemInfoSync?.() || {};
      const safe = info.safeArea || {};
      const top = Math.max(0, Number(safe.top) || Number(info.statusBarHeight) || 0);
      const right = Math.max(0, (Number(info.screenWidth) || this.logicalWidth) - (Number(safe.right) || this.logicalWidth));
      const bottom = Math.max(0, (Number(info.screenHeight) || this.logicalHeight) - (Number(safe.bottom) || this.logicalHeight));
      const capsule = this.wx.getMenuButtonBoundingClientRect ? this.wx.getMenuButtonBoundingClientRect() : null;
      const provider = this.config?.provider === "web" ? "web" : "wechat";
      const viewport = resolveHostCompatViewport(provider, {
        width: this.logicalWidth,
        height: this.logicalHeight,
        safeArea: { top, right, bottom, left: Math.max(0, Number(safe.left) || 0) },
        statusBarHeight: Number(info.statusBarHeight) || top,
        capsuleRect: capsule && capsule.width > 0 && capsule.height > 0 ? capsule : undefined,
        headless: this.headless
      });
      this.deliverGuestEvent("display.viewport", {
        width: viewport.width,
        height: viewport.height,
        safeArea: viewport.safeArea,
        keyboardInset: 0,
        reservedRegions: viewport.reservedRegions,
        platform: provider
      }, false);
    }
    configureCanvas() {
      if (this.headless)
        return;
      const width = this.logicalWidth * this.scale;
      const height = this.logicalHeight * this.scale;
      const dimensionLimit = this.canvasDimensionLimit();
      if (width > dimensionLimit || height > dimensionLimit)
        throw new Error(`PocketJS Canvas2D output exceeds the ${dimensionLimit}px surface limit.`);
      this.canvas.width = width;
      this.canvas.height = height;
      this.directImageData = null;
      this.imageData = this.context.createImageData(width, height);
    }
    resize(width, height) {
      if (!this.exports || this.disposed)
        return;
      this.devicePixelRatio = this.currentDevicePixelRatio(this.devicePixelRatio || this.scale || 1);
      const maxLogical = Math.max(1, Math.floor(this.canvasDimensionLimit() / (this.scale || 1)));
      const nextWidth = Math.min(maxLogical, Math.max(1, Math.floor(Number(width) || this.width || this.logicalWidth || 1)));
      const nextHeight = Math.min(maxLogical, Math.max(1, Math.floor(Number(height) || this.height || this.logicalHeight || 1)));
      const changed = nextWidth !== this.logicalWidth || nextHeight !== this.logicalHeight;
      if (!changed)
        return;
      this.logicalWidth = nextWidth;
      this.width = nextWidth;
      this.logicalHeight = nextHeight;
      this.height = nextHeight;
      this.configureCanvas();
      this.stopScheduled();
      const resizeFn = this.exports.web_resize_viewport || this.exports.web_resize;
      this.check(resizeFn.call(this.exports, this.host, nextWidth, nextHeight), "PocketJS viewport resize failed.");
      this.reportViewport();
      if (!this.headless && typeof this.exports.web_present === "function") {
        this.syncTextMasks(this.scale, 0);
        this.syncTextMasks(this.scale, 1);
        this.check(this.exports.web_present(this.host), "PocketJS renderer failed to present DrawOps.");
      }
      this.draw();
      if (this.visible)
        this.drainOutbound();
      this.schedule();
    }
    allocBytes(text) {
      const bytes = text instanceof Uint8Array ? text : encodeUtf8(text);
      const pointer = this.exports.web_alloc(bytes.length);
      if (!pointer)
        throw new Error("PocketJS WASM could not allocate an input buffer.");
      new Uint8Array(this.exports.memory.buffer, pointer, bytes.length).set(bytes);
      return { pointer, length: bytes.length };
    }
    withBytes(text, callback) {
      const buffer = this.allocBytes(text);
      try {
        return callback(buffer.pointer, buffer.length);
      } finally {
        this.exports.web_free(buffer.pointer, buffer.length);
      }
    }
    check(code, fallback) {
      if (code === 0)
        return;
      let detail = "";
      try {
        const pointer = this.exports.web_result_ptr(this.host);
        const length = this.exports.web_result_len(this.host);
        if (pointer && length)
          detail = decodeUtf8(new Uint8Array(this.exports.memory.buffer, pointer, length));
      } catch (_) {}
      throw new Error(detail ? `${fallback} ${detail}` : fallback);
    }
    enqueueFromWasm(pointer, length) {
      if (!this.exports || length <= 0 || length > 64 * 1024 || this.outbound.length >= MAX_OUTBOUND)
        return 0;
      try {
        this.outbound.push(decodeMessage(new Uint8Array(this.exports.memory.buffer, pointer, length)));
      } catch (_) {
        return 0;
      }
      return 1;
    }
    queueGameMove(contacts) {
      if (!this.exports || this.disposed || !this.visible)
        return;
      this.queuedGameMove = contacts;
      this.queuedGameMoveAt = this.frameProfiler?.clock();
      this.wake(true, true);
    }
    flushQueuedGameMove() {
      if (this.queuedGameMove !== null)
        this.inputFrame(this.queuedGameMove);
    }
    inputFrame(contacts) {
      if (!this.exports || this.disposed || !this.visible)
        return;
      this.stopScheduled();
      if (this.system && this.system.root === this)
        this.system.input(contacts);
      else {
        this.advance(contacts);
        this.schedule();
      }
    }
    pushWorkerChannel(channel, data) {
      if (!this.exports || this.disposed || typeof this.exports.web_worker_channels_push !== "function")
        return false;
      const bytes = data instanceof Uint8Array ? data : new Uint8Array(data || []);
      const status = this.withBytes(bytes, (pointer, length) => this.exports.web_worker_channels_push(this.host, channel, pointer, length));
      if (status !== 0)
        return false;
      if (this.visible)
        this.wake();
      return true;
    }
    drainWorkerChannels() {
      if (!this.exports || this.disposed || typeof this.exports.web_worker_channels_take !== "function" || typeof this.onWorkerChannel !== "function")
        return;
      for (let pass = 0;pass < 8; pass += 1) {
        if (this.exports.web_worker_channels_take(this.host) !== 0)
          return;
        const pointer = this.exports.web_result_ptr(this.host);
        const length = this.exports.web_result_len(this.host);
        if (!pointer || !length)
          return;
        let packet;
        try {
          packet = decodeMessage(new Uint8Array(this.exports.memory.buffer, pointer, length));
        } catch (_) {
          return;
        }
        const records = Array.isArray(packet?.records) ? packet.records : [];
        if (!records.length)
          return;
        for (const record of records) {
          const channel = Number(record?.channel || 0);
          const data = record?.data instanceof Uint8Array ? record.data : Array.isArray(record?.data) && record.data.every((value) => Number.isInteger(value) && value >= 0 && value <= 255) ? Uint8Array.from(record.data) : null;
          if (channel > 0 && data)
            this.onWorkerChannel(channel, data);
        }
        if (records.length < 8)
          return;
      }
    }
    advance(contacts = this.queuedGameMove ?? this.contacts) {
      const profile = this.frameProfiler?.active ? this.frameProfiler : undefined;
      if (profile && contacts === this.queuedGameMove && this.queuedGameMoveAt !== undefined) {
        profile.inputWaitMs = Math.max(0, profile.advanceStartedAt - this.queuedGameMoveAt);
      }
      this.queuedGameMove = null;
      this.queuedGameMoveAt = undefined;
      this.contacts = contacts.filter((contact) => !contact.cancelled);
      const input = this.sampleInput?.() || {};
      const facts = encodeMessage({
        buttons: (input.buttons || 0) >>> 0,
        analog: input.analog ?? 32896,
        rightAnalog: input.rightAnalog ?? 32896,
        contacts,
        axisDeltas: []
      });
      this.withBytes(facts, (pointer, length) => {
        const start = profile?.clock();
        this.check(this.exports.web_advance(this.host, pointer, length, 1), "PocketJS guest frame failed.");
        if (profile)
          profile.webAdvance += profile.clock() - start;
      });
      let meshPresented = false;
      if (this.webMesh?.available()) {
        const start = profile?.clock();
        meshPresented = this.exports.web_live2d_mesh_try_present(this.host) === 1;
        if (profile) {
          profile.webPresent += profile.clock() - start;
          if (meshPresented)
            profile.pixelCount = this.canvas.width * this.canvas.height;
        }
      }
      if (!meshPresented) {
        if (typeof this.exports.web_missing_text_runs === "function") {
          const start2 = profile?.clock();
          this.syncTextMasks(this.scale, 0);
          this.syncTextMasks(this.scale, 1);
          if (profile)
            profile.text += profile.clock() - start2;
        }
        const start = profile?.clock();
        this.check(this.exports.web_present(this.host), "PocketJS renderer failed to present DrawOps.");
        if (profile)
          profile.webPresent += profile.clock() - start;
        this.draw();
      }
      this.drainOutbound();
      this.drainWorkerChannels();
    }
    cancelPending(reason) {
      this.generation += 1;
      const entries = Array.from(this.pending.values());
      this.pending.clear();
      for (const entry of entries) {
        if (entry.timer)
          clearTimeout(entry.timer);
        entry.cancelled = true;
        try {
          entry.controller.abort();
        } catch (_) {}
        if (!this.disposed && this.exports && this.host) {
          try {
            this.respond(entry.request, false, null, { code: "cancelled", message: reason || "cancelled" });
          } catch (_) {}
        }
      }
    }
    dispose() {
      if (this.disposed)
        return;
      this.disposed = true;
      this.directImageData = null;
      this.visible = false;
      this.queuedGameMove = null;
      try {
        this.stopScheduled();
        this.cancelPending("host disposed");
        if (this.system?.root === this)
          this.system.dispose();
        this.closeInput(true);
      } finally {
        const exports2 = this.exports;
        const host = this.host;
        this.host = 0;
        this.outbound.length = 0;
        this.instance = null;
        this.exports = null;
        const webMesh = this.webMesh;
        this.webMesh = null;
        this.webNativeText = null;
        try {
          webMesh?.dispose();
        } finally {
          if (exports2 && host)
            exports2.web_destroy(host);
        }
      }
    }
  }
  Object.assign(PocketWechatHost.prototype, textAndFontMethods, outboundAndSchedulerMethods, imeMethods);
  module.exports = { PocketWechatHost };
});

// targets/wechat/template/wechat-host.js
var require_wechat_host = __commonJS((exports, module) => {
  var { PocketWechatHost } = require_host_class();
  var {
    hostCompat,
    registerCapability,
    setPermissionHandler,
    registeredCapabilityNames,
    invokeRegisteredCapability,
    requestCapabilityPermission
  } = require_helpers();
  module.exports = {
    PocketWechatHost,
    hostCompat,
    registerCapability,
    setPermissionHandler,
    registeredCapabilityNames,
    invokeRegisteredCapability,
    requestCapabilityPermission
  };
});

// targets/web/platform_admission.js
var require_platform_admission = __commonJS((exports, module) => {
  var THIRD_PARTY_APP_ID_RE = /^3p\.[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
  var SHA256_HEX_RE = /^[0-9a-fA-F]{64}$/;
  var BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

  class PocketWebAdmissionError extends Error {
    constructor(code, message) {
      super(message);
      this.name = "PocketWebAdmissionError";
      this.code = code;
    }
  }
  function isRecord(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }
  function isSafeToken(value) {
    return typeof value === "string" && value.length > 0 && value.trim() === value && !value.includes("/") && !value.includes("\\") && !value.includes("\x00");
  }
  function isThirdPartyAppId(appId) {
    return typeof appId === "string" && THIRD_PARTY_APP_ID_RE.test(appId);
  }
  function decodeBase64Bytes(input, code, label) {
    if (typeof input !== "string" || input.trim().length === 0) {
      throw new PocketWebAdmissionError(code, `${label} must be a non-empty base64 string`);
    }
    const normalized = input.trim().replace(/-/g, "+").replace(/_/g, "/");
    if (normalized.length % 4 === 1) {
      throw new PocketWebAdmissionError(code, `${label} has invalid base64 length`);
    }
    const padMatch = normalized.match(/=+$/);
    const padLen = padMatch ? padMatch[0].length : 0;
    if (padLen > 2) {
      throw new PocketWebAdmissionError(code, `${label} has invalid base64 padding`);
    }
    const padded = normalized.length % 4 === 0 ? normalized : normalized + "=".repeat(4 - normalized.length % 4);
    const effectivePad = padded.endsWith("==") ? 2 : padded.endsWith("=") ? 1 : 0;
    const out = new Uint8Array(padded.length / 4 * 3 - effectivePad);
    let outIndex = 0;
    for (let i = 0;i < padded.length; i += 4) {
      const c0 = BASE64_ALPHABET.indexOf(padded[i]);
      const c1 = BASE64_ALPHABET.indexOf(padded[i + 1]);
      const ch2 = padded[i + 2];
      const ch3 = padded[i + 3];
      const c2 = ch2 === "=" ? 0 : BASE64_ALPHABET.indexOf(ch2);
      const c3 = ch3 === "=" ? 0 : BASE64_ALPHABET.indexOf(ch3);
      if (c0 < 0 || c1 < 0 || c2 < 0 || c3 < 0 || ch2 === "=" && ch3 !== "=") {
        throw new PocketWebAdmissionError(code, `${label} contains invalid base64 characters`);
      }
      const triple = c0 << 18 | c1 << 12 | c2 << 6 | c3;
      out[outIndex++] = triple >> 16 & 255;
      if (ch2 !== "=")
        out[outIndex++] = triple >> 8 & 255;
      if (ch3 !== "=")
        out[outIndex++] = triple & 255;
    }
    return out;
  }
  function decodeUtf8Strict(bytes, code, label) {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new PocketWebAdmissionError(code, `${label} is not valid UTF-8`);
    }
  }
  async function sha256Hex(bytes) {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle || typeof subtle.digest !== "function") {
      throw new PocketWebAdmissionError("unauthorized", "WebCrypto SHA-256 is unavailable for Web package verification");
    }
    const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const digestBuffer = await subtle.digest("SHA-256", view);
    const digestBytes = new Uint8Array(digestBuffer);
    let hex = "";
    for (let i = 0;i < digestBytes.length; i += 1) {
      hex += digestBytes[i].toString(16).padStart(2, "0");
    }
    return hex;
  }
  async function verifyEd25519(payloadBytes, signatureBytes, publicKeyBytes, errorCode) {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle || typeof subtle.importKey !== "function" || typeof subtle.verify !== "function") {
      throw new PocketWebAdmissionError("unauthorized", "WebCrypto Ed25519 is unavailable for Web signature verification");
    }
    try {
      const key = await subtle.importKey("raw", publicKeyBytes, { name: "Ed25519" }, false, ["verify"]);
      const ok = await subtle.verify("Ed25519", key, signatureBytes, payloadBytes);
      if (!ok) {
        throw new PocketWebAdmissionError(errorCode, "Ed25519 signature verification failed");
      }
    } catch (error) {
      if (error instanceof PocketWebAdmissionError)
        throw error;
      throw new PocketWebAdmissionError(errorCode, `Ed25519 signature verification failed: ${error?.message || error}`);
    }
  }
  function scopeMatches(scopes, appId) {
    if (!Array.isArray(scopes))
      return false;
    for (const scope of scopes) {
      if (scope === "*" || scope === appId)
        return true;
      if (typeof scope === "string" && scope.endsWith(".*") && appId.startsWith(scope.slice(0, -2)) && appId.length > scope.length - 2 && appId[scope.length - 2] === ".") {
        return true;
      }
    }
    return false;
  }
  function parseEnvelope(envelopeOrBase64, errorCode, label) {
    let obj;
    if (typeof envelopeOrBase64 === "string") {
      const trimmed = envelopeOrBase64.trim();
      if (trimmed.startsWith("{")) {
        throw new PocketWebAdmissionError(errorCode, `${label} string must be base64-encoded`);
      }
      const envelopeBytes = decodeBase64Bytes(trimmed, errorCode, label);
      const envelopeText = decodeUtf8Strict(envelopeBytes, errorCode, label);
      try {
        obj = JSON.parse(envelopeText);
      } catch {
        throw new PocketWebAdmissionError(errorCode, `${label} contains malformed JSON`);
      }
    } else {
      obj = envelopeOrBase64;
    }
    if (!isRecord(obj) || !isSafeToken(obj.keyId)) {
      throw new PocketWebAdmissionError(errorCode, `${label} requires a valid keyId`);
    }
    const payloadBytes = decodeBase64Bytes(obj.payload, errorCode, `${label}.payload`);
    const signatureBytes = decodeBase64Bytes(obj.signature, errorCode, `${label}.signature`);
    if (signatureBytes.byteLength !== 64) {
      throw new PocketWebAdmissionError(errorCode, `${label}.signature must be 64 bytes`);
    }
    const payloadText = decodeUtf8Strict(payloadBytes, errorCode, `${label}.payload`);
    let payload;
    try {
      payload = JSON.parse(payloadText);
    } catch {
      throw new PocketWebAdmissionError(errorCode, `${label}.payload must be valid JSON`);
    }
    if (!isRecord(payload)) {
      throw new PocketWebAdmissionError(errorCode, `${label}.payload must be a JSON object`);
    }
    return { keyId: obj.keyId, payloadBytes, signatureBytes, payload };
  }
  function validateTrustPolicy(trustPolicy, nowSeconds, codes) {
    if (!isRecord(trustPolicy) || trustPolicy.schemaVersion !== 1) {
      throw new PocketWebAdmissionError(codes.policySchema, "trustPolicy schemaVersion must be 1");
    }
    if (typeof trustPolicy.epoch !== "number" || !Number.isInteger(trustPolicy.epoch) || trustPolicy.epoch < 0) {
      throw new PocketWebAdmissionError(codes.invalid, "trustPolicy.epoch must be a non-negative integer");
    }
    if (trustPolicy.notBefore !== undefined && trustPolicy.notAfter !== undefined && trustPolicy.notAfter < trustPolicy.notBefore) {
      throw new PocketWebAdmissionError(codes.policyTime, "trustPolicy validity interval is inverted");
    }
    if (trustPolicy.notBefore !== undefined && nowSeconds < trustPolicy.notBefore) {
      throw new PocketWebAdmissionError(codes.policyExpired, "trustPolicy is not valid yet");
    }
    if (trustPolicy.notAfter !== undefined && nowSeconds > trustPolicy.notAfter) {
      throw new PocketWebAdmissionError(codes.policyExpired, "trustPolicy has expired");
    }
    if (!Array.isArray(trustPolicy.releaseKeys)) {
      throw new PocketWebAdmissionError(codes.invalid, "trustPolicy.releaseKeys must be an array");
    }
    const revokedKeys = new Set(Array.isArray(trustPolicy.revokedKeys) ? trustPolicy.revokedKeys.map((k) => String(k)) : []);
    const revokedPackages = new Set(Array.isArray(trustPolicy.revokedPackages) ? trustPolicy.revokedPackages.map((p) => String(p).toLowerCase()) : []);
    return { epoch: trustPolicy.epoch, releaseKeys: trustPolicy.releaseKeys, revokedKeys, revokedPackages };
  }
  async function verifyWebSignedEnvelope(envelopeOrBase64, trustPolicy, options = {}) {
    const mode = options.mode === "catalog" ? "catalog" : "permit";
    const codes = mode === "catalog" ? {
      invalid: "platform_catalog_encoding",
      signature: "platform_catalog_signature",
      keyRevoked: "platform_catalog_key_revoked",
      keyUnknown: "platform_catalog_key_unknown",
      keyExpired: "platform_catalog_key_expired",
      keyScope: "platform_catalog_key_scope",
      policySchema: "platform_catalog_policy_schema",
      policyTime: "platform_catalog_policy_time",
      policyExpired: "platform_catalog_policy_expired"
    } : {
      invalid: "launch_permit_invalid",
      signature: "launch_permit_invalid",
      keyRevoked: "launch_permit_invalid",
      keyUnknown: "launch_permit_invalid",
      keyExpired: "launch_permit_invalid",
      keyScope: "launch_permit_invalid",
      policySchema: "launch_permit_invalid",
      policyTime: "launch_permit_invalid",
      policyExpired: "launch_permit_invalid"
    };
    const nowSeconds = Math.floor((options.nowMs ?? Date.now()) / 1000);
    const policy = validateTrustPolicy(trustPolicy, nowSeconds, codes);
    const parsed = parseEnvelope(envelopeOrBase64, codes.invalid, options.label || "signedEnvelope");
    if (policy.revokedKeys.has(parsed.keyId)) {
      throw new PocketWebAdmissionError(codes.keyRevoked, `Signing key ${parsed.keyId} is revoked`);
    }
    const matching = policy.releaseKeys.filter((k) => isRecord(k) && k.keyId === parsed.keyId);
    if (matching.length !== 1) {
      throw new PocketWebAdmissionError(codes.keyUnknown, `Signing key ${parsed.keyId} is unknown`);
    }
    const key = matching[0];
    if (typeof key.notBefore !== "number" || typeof key.notAfter !== "number" || key.notAfter < key.notBefore || nowSeconds < key.notBefore || nowSeconds > key.notAfter) {
      throw new PocketWebAdmissionError(codes.keyExpired, `Signing key ${parsed.keyId} is expired or invalid`);
    }
    if (options.expectedAppId && !scopeMatches(key.appScope, options.expectedAppId)) {
      throw new PocketWebAdmissionError(codes.keyScope, `Signing key ${parsed.keyId} scope does not cover ${options.expectedAppId}`);
    }
    const keyText = key.publicKeyBase64 ?? key.publicKey;
    const publicKeyBytes = Array.isArray(keyText) ? Uint8Array.from(keyText) : decodeBase64Bytes(keyText, codes.invalid, "releaseKey.publicKey");
    if (publicKeyBytes.byteLength !== 32) {
      throw new PocketWebAdmissionError(codes.invalid, `Release key ${parsed.keyId} must be 32-byte Ed25519`);
    }
    await verifyEd25519(parsed.payloadBytes, parsed.signatureBytes, publicKeyBytes, codes.signature);
    return {
      keyId: parsed.keyId,
      payload: parsed.payload,
      payloadBytes: parsed.payloadBytes,
      payloadHash: await sha256Hex(parsed.payloadBytes),
      policy,
      nowSeconds
    };
  }
  function assertNonNegInt(value, code, field) {
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
      throw new PocketWebAdmissionError(code, `${field} must be a non-negative integer`);
    }
    return value;
  }
  async function verifyWebPackageAndPermitAdmission(options = {}) {
    const config = isRecord(options.config) ? options.config : {};
    const appId = typeof options.appId === "string" ? options.appId : String(config.appId || "");
    const thirdParty = isThirdPartyAppId(appId);
    const admission = isRecord(options.admission) ? options.admission : isRecord(config.admission) ? config.admission : null;
    if (thirdParty && (Boolean(config.worker) || Array.isArray(config.workerHttpOrigins) && config.workerHttpOrigins.length > 0)) {
      throw new PocketWebAdmissionError("third_party_worker_disabled", `Third-party Web app "${appId}" cannot declare Worker bytecode or workerHttpOrigins`);
    }
    const mustVerify = thirdParty || admission !== null || options.requireSignedAdmission === true;
    if (!mustVerify) {
      return { admitted: true, thirdParty: false, verified: false };
    }
    if (!admission) {
      throw new PocketWebAdmissionError("launch_permit_required", `Web runtime admission for "${appId || "unknown"}" requires signed package and launchPermit`);
    }
    if (!admission.trustPolicy) {
      throw new PocketWebAdmissionError("unauthorized", "Web runtime admission requires trustPolicy");
    }
    if (!admission.packageEnvelope) {
      throw new PocketWebAdmissionError("platform_catalog_format", "Web runtime admission requires signed packageEnvelope");
    }
    if (!admission.launchPermit) {
      throw new PocketWebAdmissionError("launch_permit_required", "Web runtime admission requires signed launchPermit");
    }
    const nowMs = options.nowMs ?? admission.nowMs ?? Date.now();
    const expectedEnv = options.env ?? admission.env;
    const expectedChannel = options.channel ?? admission.channel;
    const expectedSessionNonce = options.sessionNonce ?? admission.sessionNonce;
    const pkgVerified = await verifyWebSignedEnvelope(admission.packageEnvelope, admission.trustPolicy, {
      mode: "catalog",
      expectedAppId: appId,
      nowMs,
      label: "packageEnvelope"
    });
    const pkgPayload = pkgVerified.payload;
    if (pkgPayload.appId !== appId) {
      throw new PocketWebAdmissionError("platform_catalog_conflict", `Signed package appId "${String(pkgPayload.appId)}" does not match "${appId}"`);
    }
    if (typeof pkgPayload.packageDigest !== "string" || !SHA256_HEX_RE.test(pkgPayload.packageDigest)) {
      throw new PocketWebAdmissionError("platform_catalog_digest", "Signed package requires 64-hex packageDigest");
    }
    const packageDigest = pkgPayload.packageDigest.toLowerCase();
    if (pkgVerified.policy.revokedPackages.has(packageDigest)) {
      throw new PocketWebAdmissionError("platform_catalog_package_revoked", "Signed package digest is revoked");
    }
    if (thirdParty) {
      const reqCaps = Array.isArray(pkgPayload.capabilities?.requires) ? pkgPayload.capabilities.requires : [];
      const optCaps = Array.isArray(pkgPayload.capabilities?.optional) ? pkgPayload.capabilities.optional : [];
      const hasWorkerCap = [...reqCaps, ...optCaps].some((c) => c === "runtime.worker" || c === "net.http");
      const hasWorkerDomain = Array.isArray(pkgPayload.domains?.worker) && pkgPayload.domains.worker.length > 0;
      if (hasWorkerCap || hasWorkerDomain || pkgPayload.worker) {
        throw new PocketWebAdmissionError("third_party_worker_disabled", "Third-party package manifest cannot declare worker or network capabilities");
      }
    }
    if (typeof pkgPayload.qjbcSha256 === "string") {
      if (!(options.qjbcBytes instanceof Uint8Array)) {
        throw new PocketWebAdmissionError("launch_permit_digest_mismatch", "QJBC bytes are required for digest check");
      }
      if (await sha256Hex(options.qjbcBytes) !== pkgPayload.qjbcSha256.toLowerCase()) {
        throw new PocketWebAdmissionError("launch_permit_digest_mismatch", "QJBC SHA-256 does not match signed package");
      }
    }
    if (typeof pkgPayload.pakSha256 === "string") {
      if (!(options.pakBytes instanceof Uint8Array)) {
        throw new PocketWebAdmissionError("launch_permit_digest_mismatch", "PAK bytes are required for digest check");
      }
      if (await sha256Hex(options.pakBytes) !== pkgPayload.pakSha256.toLowerCase()) {
        throw new PocketWebAdmissionError("launch_permit_digest_mismatch", "PAK SHA-256 does not match signed package");
      }
    }
    const expectedWorkerSha = pkgPayload.workerQjbcSha256 ?? pkgPayload.workerSha256;
    if (typeof expectedWorkerSha === "string") {
      if (!(options.workerQjbcBytes instanceof Uint8Array)) {
        throw new PocketWebAdmissionError("launch_permit_digest_mismatch", "Worker QJBC bytes are required for digest check");
      }
      if (await sha256Hex(options.workerQjbcBytes) !== expectedWorkerSha.toLowerCase()) {
        throw new PocketWebAdmissionError("launch_permit_digest_mismatch", "Worker QJBC SHA-256 does not match signed package");
      }
    }
    const permitVerified = await verifyWebSignedEnvelope(admission.launchPermit, admission.trustPolicy, {
      mode: "permit",
      expectedAppId: appId,
      nowMs,
      label: "launchPermit"
    });
    const permit = permitVerified.payload;
    if (permit.appId !== appId || !isSafeToken(permit.releaseId) || !isSafeToken(permit.env) || !isSafeToken(permit.channel) || !isSafeToken(permit.sessionNonce) || typeof permit.packageDigest !== "string" || !SHA256_HEX_RE.test(permit.packageDigest)) {
      throw new PocketWebAdmissionError("launch_permit_invalid", "Launch permit payload contains missing or invalid fields");
    }
    const notBefore = assertNonNegInt(permit.notBefore, "launch_permit_invalid", "launchPermit.notBefore");
    const notAfter = assertNonNegInt(permit.notAfter, "launch_permit_invalid", "launchPermit.notAfter");
    if (notAfter < notBefore) {
      throw new PocketWebAdmissionError("launch_permit_invalid", "Launch permit validity interval is inverted");
    }
    const policyEpoch = assertNonNegInt(permit.policyEpoch, "launch_permit_invalid", "launchPermit.policyEpoch");
    if (expectedEnv !== undefined && permit.env !== expectedEnv) {
      throw new PocketWebAdmissionError("launch_permit_invalid", `Launch permit env "${permit.env}" does not match expected "${expectedEnv}"`);
    }
    if (expectedChannel !== undefined && permit.channel !== expectedChannel) {
      throw new PocketWebAdmissionError("launch_permit_invalid", `Launch permit channel "${permit.channel}" does not match expected "${expectedChannel}"`);
    }
    if (expectedSessionNonce !== undefined && permit.sessionNonce !== expectedSessionNonce) {
      throw new PocketWebAdmissionError("launch_permit_invalid", "Launch permit sessionNonce does not match host challenge");
    }
    if (permitVerified.nowSeconds < notBefore || permitVerified.nowSeconds > notAfter) {
      throw new PocketWebAdmissionError("launch_permit_expired", "Launch permit has expired or is not active yet");
    }
    if (policyEpoch < permitVerified.policy.epoch) {
      throw new PocketWebAdmissionError("launch_permit_epoch_stale", `Launch permit policyEpoch ${policyEpoch} is older than trustPolicy epoch ${permitVerified.policy.epoch}`);
    }
    if (permit.packageDigest.toLowerCase() !== packageDigest) {
      throw new PocketWebAdmissionError("launch_permit_digest_mismatch", "Launch permit packageDigest does not match signed package");
    }
    if (permitVerified.policy.revokedPackages.has(permit.packageDigest.toLowerCase())) {
      throw new PocketWebAdmissionError("release_revoked", "Launch permit package digest is revoked");
    }
    return {
      admitted: true,
      thirdParty,
      verified: true,
      appId,
      releaseId: permit.releaseId,
      packageDigest,
      env: permit.env,
      channel: permit.channel,
      sessionNonce: permit.sessionNonce,
      notBefore,
      notAfter,
      policyEpoch
    };
  }
  module.exports = {
    PocketWebAdmissionError,
    isThirdPartyAppId,
    verifyWebSignedEnvelope,
    verifyWebPackageAndPermitAdmission
  };
});

// targets/web/worker_transport.js
var require_worker_transport = __commonJS((exports, module) => {
  var {
    PocketWebAdmissionError,
    isThirdPartyAppId,
    verifyWebPackageAndPermitAdmission
  } = require_platform_admission();
  function createPocketWorkerTransport(options = {}) {
    const descriptor = options.descriptor;
    if (!descriptor || typeof descriptor !== "object")
      throw new TypeError("Worker descriptor is required");
    const engineUrl = String(options.engineUrl || "");
    const qjbcUrl = String(options.qjbcUrl || "");
    if (!engineUrl || !qjbcUrl)
      throw new TypeError("Worker engineUrl and qjbcUrl are required");
    const admissionConfig = options.config && typeof options.config === "object" ? options.config : {};
    const admissionAppId = options.appId ?? admissionConfig.appId;
    if (isThirdPartyAppId(admissionAppId)) {
      throw new PocketWebAdmissionError("third_party_worker_disabled", `Third-party Web app "${String(admissionAppId)}" cannot spawn a Worker`);
    }
    const requiresAdmissionCheck = !options.verifiedAdmission?.verified && (options.requireSignedAdmission === true || admissionConfig.requireSignedAdmission === true || Boolean(options.admission ?? admissionConfig.admission));
    const workerScript = `
const descriptor = ${JSON.stringify(descriptor)};
const engineUrl = ${JSON.stringify(engineUrl)};
const qjbcUrl = ${JSON.stringify(qjbcUrl)};
const origins = new Set(${JSON.stringify(Array.isArray(options.workerHttpOrigins) ? options.workerHttpOrigins.map(String) : [])});
const FACT = { ready: 1, complete: 2, data: 3, end: 4, timer: 6, channel: 7, headers: 8, error: 9 };
const STATUS = { ok: 0, failed: -1, cancelled: -2, unknown: -3, busy: -4, invalid: -5, unsupported: -6 };
let exportsRef, memory, workerPtr = 0, scratch = 0;
let closed = false, active = true, pumping = false, timer = 0, clockOffset = 0, pausedAt = 0, outputSequence = 1;
const resources = new Map(), requests = new Map(), queuedMessages = [], pendingReceives = [], pendingActions = [], pendingOutputs = new Map();
const MAX_QUEUED_MESSAGES = 64, MAX_PENDING_ACTIONS = 512;
const encoder = new TextEncoder(), decoder = new TextDecoder();
function wallNowMicros() { return Math.max(1, Math.floor((self.performance?.timeOrigin || Date.now()) * 1000 + (self.performance?.now?.() || 0) * 1000)); }
function nowMicros() {
  const wall = wallNowMicros();
  if (!active) { if (!pausedAt) pausedAt = wall; return Math.max(1, pausedAt - clockOffset); }
  if (pausedAt) { clockOffset += Math.max(0, wall - pausedAt); pausedAt = 0; }
  return Math.max(1, wall - clockOffset);
}
function bytesAt(pointer, length) { return new Uint8Array(memory.buffer, pointer, length).slice(); }
function withBytes(bytes, callback) {
  const value = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  const pointer = exportsRef.web_alloc(value.length || 1);
  if (!pointer) throw new Error("Worker WASM allocation failed");
  try { new Uint8Array(memory.buffer, pointer, value.length).set(value); return callback(pointer, value.length); }
  finally { exportsRef.web_free(pointer, value.length || 1); }
}
function allowed(url) { try { return origins.has(new URL(url).origin); } catch (_) { return false; } }
function errorMessage(status, action) { return "PocketJS Worker " + action + " failed with status " + status; }
function runtimeError(fallback) {
  const pointer = exportsRef?.web_worker_error?.(workerPtr);
  if (!pointer || !memory) return fallback;
  const view = new Uint8Array(memory.buffer);
  let end = pointer;
  while (end < view.length && view[end]) end += 1;
  const message = decoder.decode(view.subarray(pointer, end));
  return message || fallback;
}
function invokeAction(action) {
  if (action.type === "emit") {
    return withBytes(action.payload, (pointer, length) => exportsRef.web_worker_emit(
      workerPtr, action.request, action.kind, action.status, action.offset, pointer, length));
  }
  return exportsRef.web_worker_finish(workerPtr, action.request, action.handle, action.status, action.offset);
}
function flushActions() {
  if (closed || !workerPtr) return;
  while (pendingActions.length) {
    const action = pendingActions[0];
    let status;
    try { status = invokeAction(action); }
    catch (error) {
      pendingActions.shift(); action.reject?.(error);
      self.postMessage({ type: "error", message: String(error?.message || error) });
      continue;
    }
    if (status === STATUS.busy) break;
    pendingActions.shift();
    if (status !== STATUS.ok) {
      const error = new Error(errorMessage(status, action.type));
      action.reject?.(error);
      self.postMessage({ type: "error", message: error.message });
    } else action.resolve?.();
  }
}
function enqueueAction(action) {
  if (closed || !workerPtr) return Promise.reject(new Error("PocketJS Worker is closed"));
  if (pendingActions.length >= MAX_PENDING_ACTIONS) return Promise.reject(new Error("PocketJS Worker fact queue is full"));
  return new Promise((resolve, reject) => {
    action.resolve = resolve; action.reject = reject;
    pendingActions.push(action);
    if (active) { flushActions(); if (!pumping) pump(); }
  });
}
function emit(kind, handle, request, status, offset, payload) {
  const bytes = payload instanceof Uint8Array ? payload.slice() : new Uint8Array(payload || []);
  return enqueueAction({ type: "emit", kind, handle, request, status, offset, payload: bytes });
}
function finish(request, handle, status, offset) {
  return enqueueAction({ type: "finish", request, handle, status, offset });
}
function schedulePump() {
  if (closed || !active || timer || pumping || !workerPtr) return;
  if (pendingReceives.length || pendingActions.length) {
    timer = setTimeout(() => { timer = 0; pump(); }, 0);
    return;
  }
  const deadline = Number(exportsRef.web_worker_deadline(workerPtr));
  if (!Number.isFinite(deadline) || deadline < 0) return;
  const delay = Math.max(1, Math.ceil((deadline - nowMicros()) / 1000));
  timer = setTimeout(() => { timer = 0; pump(); }, delay);
}
function flushReceives() {
  if (closed || !workerPtr) return;
  while (pendingReceives.length) {
    const message = pendingReceives[0];
    const data = message.data instanceof Uint8Array ? message.data : new Uint8Array(message.data || []);
    let status;
    try {
      status = withBytes(data, (pointer, length) => exportsRef.web_worker_receive(
        workerPtr, Number(message.channel || 0), pointer, length));
    } catch (error) {
      pendingReceives.shift();
      self.postMessage({ type: "error", message: String(error?.message || error) });
      continue;
    }
    if (status === STATUS.busy) break;
    pendingReceives.shift();
    if (message.seq) self.postMessage({ type: "channelAck", seq: message.seq, status });
    if (status !== STATUS.ok) self.postMessage({ type: "error", message: errorMessage(status, "channel receive") });
  }
}
function drainChannels() {
  if (pendingOutputs.size >= 8) return;
  const channels = Array.isArray(descriptor.declaration?.channels) ? descriptor.declaration.channels : [];
  const output = new Uint8Array(1024);
  if (!scratch) scratch = exportsRef.web_alloc(output.length);
  if (!scratch) throw new Error("Worker channel buffer allocation failed");
  for (let id = 1; id <= channels.length; id += 1) {
    if (channels[id - 1]?.direction !== "worker-to-ui") continue;
    for (let count = 0; count < 8 && pendingOutputs.size < 8; count += 1) {
      const length = exportsRef.web_worker_take(workerPtr, id, scratch, output.length);
      if (length < 0) break;
      const bytes = new Uint8Array(memory.buffer, scratch, length).slice();
      const seq = outputSequence++;
      pendingOutputs.set(seq, true);
      self.postMessage({ type: "channel", seq, channel: id, data: bytes }, [bytes.buffer]);
      if (length === 0) break;
    }
  }
}
function pump() {
  if (closed || !active || pumping || !workerPtr) return;
  pumping = true;
  try {
    flushReceives(); flushActions();
    for (let count = 0; count < 128; count += 1) {
      const result = exportsRef.web_worker_step(workerPtr, nowMicros());
      drainChannels();
      flushReceives(); flushActions();
      if (result !== 1) {
        if (result < 0) {
          const pointer = exportsRef.web_worker_error(workerPtr);
          let message = "PocketJS Worker failed";
          if (pointer) message = runtimeError(message);
          self.postMessage({ type: "error", message });
        }
        break;
      }
    }
  } finally { pumping = false; schedulePump(); }
}
function startHttp(handle, request) {
  const resource = resources.get(handle);
  if (!resource || !allowed(resource.options.url)) {
    void emit(FACT.error, handle, request, STATUS.unsupported, 0, new Uint8Array())
      .then(() => finish(request, handle, STATUS.unsupported, 0)).catch(() => {});
    return;
  }
  const controller = new AbortController();
  requests.set(request, { handle, controller });
  const timeoutValue = Number(resource.options.timeoutMs);
  const timeout = Math.max(1, Math.min(0x7fffffff, Number.isFinite(timeoutValue) && timeoutValue > 0 ? timeoutValue : 30000));
  const timeoutId = setTimeout(() => controller.abort(), timeout);
  (async () => {
    let offset = 0;
    try {
      const response = await fetch(String(resource.options.url), { method: String(resource.options.method || "GET"), headers: resource.options.headers || {}, body: resource.options.body, redirect: "error", signal: controller.signal });
      const headers = {};
      response.headers?.forEach?.((value, key) => { if (Object.keys(headers).length < 32) headers[String(key).toLowerCase()] = String(value).slice(0, 256); });
      let headerBytes = encoder.encode(JSON.stringify({ status: response.status, url: response.url, headers }));
      if (headerBytes.length > 1024) headerBytes = encoder.encode(JSON.stringify({ status: response.status, url: response.url }));
      await emit(FACT.ready, handle, request, STATUS.ok, 0, new Uint8Array());
      await emit(FACT.headers, handle, request, STATUS.ok, 0, headerBytes);
      if (response.body && String(resource.options.method || "GET") !== "HEAD") {
        const reader = response.body.getReader();
        const maxValue = Number(resource.options.maxBytes);
        const maxBytes = Math.max(1, Math.min(262144, Number.isFinite(maxValue) && maxValue > 0 ? maxValue : 262144));
        while (true) {
          const part = await reader.read();
          if (part.done) break;
          const bytes = part.value instanceof Uint8Array ? part.value : new Uint8Array(part.value || []);
          if (offset + bytes.length > maxBytes) throw Object.assign(new Error("HTTP response exceeds maxBytes"), { code: STATUS.failed });
          for (let at = 0; at < bytes.length; at += 1024) {
            const chunk = bytes.slice(at, Math.min(bytes.length, at + 1024));
            await emit(FACT.data, handle, request, STATUS.ok, offset, chunk); offset += chunk.length;
          }
        }
      }
      // The pinned core owns END/COMPLETE ordering. web_worker_emit only
      // accepts non-terminal facts; web_worker_finish appends END followed
      // by the canonical completion once all queued headers/data are seen.
      await finish(request, handle, STATUS.ok, offset);
    } catch (error) {
      const status = error?.name === "AbortError" ? STATUS.cancelled : (Number(error?.code) || STATUS.failed);
      try { await emit(FACT.error, handle, request, status, offset, new Uint8Array()); await finish(request, handle, status, offset); }
      catch (_) { /* The worker realm is already faulted or being disposed. */ }
    } finally { clearTimeout(timeoutId); requests.delete(request); pump(); }
  })();
}
function operation(op, handle, request, opcode, payloadPointer, payloadLength, capacity) {
  if (closed) return STATUS.cancelled;
  const payload = payloadLength > 0 ? bytesAt(payloadPointer, payloadLength) : new Uint8Array();
  if (op === 0) {
    let options; try { options = JSON.parse(decoder.decode(payload)); } catch (_) { return STATUS.invalid; }
    if (typeof options.url !== "string" || !allowed(options.url)) return STATUS.unsupported;
    resources.set(handle, { options }); return STATUS.ok;
  }
  if (op === 1) {
    if (!resources.has(handle) || opcode !== 1) return STATUS.invalid;
    if (!request) return STATUS.invalid;
    startHttp(handle, request); return STATUS.ok;
  }
  if (op === 2) { const pending = requests.get(request); if (!pending) return STATUS.invalid; pending.controller.abort(); return STATUS.ok; }
  if (op === 3) { const resource = resources.get(handle); if (!resource) return STATUS.invalid; for (const [id, pending] of requests) if (pending.handle === handle) { pending.controller.abort(); requests.delete(id); } resources.delete(handle); return STATUS.ok; }
  if (op === 4) return STATUS.unsupported;
  if (op === 5) return resources.has(handle) && opcode === 1 && payloadLength === 0 && capacity === 0 ? STATUS.ok : STATUS.invalid;
  return STATUS.invalid;
}
function receiveChannel(message) {
  const id = Number(message.channel || 0);
  const channels = Array.isArray(descriptor.declaration?.channels) ? descriptor.declaration.channels : [];
  const channel = channels[id - 1];
  const data = message.data instanceof Uint8Array ? message.data.slice() : new Uint8Array(message.data || []);
  if (!channel || channel.direction !== "ui-to-worker" || data.length > Number(channel.recordBytes || 0)) {
    if (message.seq) self.postMessage({ type: "channelAck", seq: message.seq, status: STATUS.invalid });
    self.postMessage({ type: "error", message: "PocketJS Worker channel input violates its descriptor" }); return;
  }
  if (!workerPtr) {
    if (queuedMessages.length >= MAX_QUEUED_MESSAGES) { if (message.seq) self.postMessage({ type: "channelAck", seq: message.seq, status: STATUS.busy }); self.postMessage({ type: "error", message: "PocketJS Worker channel bootstrap queue is full" }); return; }
    queuedMessages.push({ channel: id, data, seq: message.seq }); return;
  }
  if (pendingReceives.length >= MAX_QUEUED_MESSAGES) { if (message.seq) self.postMessage({ type: "channelAck", seq: message.seq, status: STATUS.busy }); self.postMessage({ type: "error", message: "PocketJS Worker channel queue is full" }); return; }
  pendingReceives.push({ channel: id, data, seq: message.seq });
  if (active) { flushReceives(); if (!pumping) pump(); }
}
async function boot() {
  const [wasmResponse, qjbcResponse] = await Promise.all([fetch(engineUrl), fetch(qjbcUrl)]);
  if (!wasmResponse.ok || !qjbcResponse.ok) throw new Error("PocketJS Worker artifact fetch failed");
  const wasmBytes = await wasmResponse.arrayBuffer();
  const qjbc = new Uint8Array(await qjbcResponse.arrayBuffer());
  const imports = { env: { __rquickjs_host_now_us: nowMicros }, pocket_web_worker: { now_micros: nowMicros, operation },
    pocket_wechat: { host_emit: () => 0 }, pocket_web_mesh: { frame: () => 0 },
    pocket_web_text: { measure: () => 0, raster: () => 0 } };
  const loaded = await WebAssembly.instantiate(wasmBytes, imports);
  exportsRef = loaded.instance?.exports || loaded.exports; memory = exportsRef.memory;
  if (typeof exportsRef.web_worker_create !== "function") throw new Error("PocketJS Web engine has no pinned Worker ABI");
  const config = encoder.encode(JSON.stringify(descriptor));
  workerPtr = withBytes(qjbc, (qjbcPointer, qjbcLength) => withBytes(config, (configPointer, configLength) => exportsRef.web_worker_create(qjbcPointer, qjbcLength, configPointer, configLength, Number(descriptor.tickHz || 60))));
  if (!workerPtr) throw new Error(runtimeError("PocketJS Worker QJBC was rejected"));
  self.postMessage({ type: "ready" });
  while (queuedMessages.length) receiveChannel(queuedMessages.shift());
  pump();
}
self.onmessage = event => { const message = event.data || {}; if (message.type === "channel") receiveChannel(message); else if (message.type === "outputAck") { pendingOutputs.delete(Number(message.seq || 0)); if (active) pump(); } else if (message.type === "active") { if (message.active && !active) { active = true; nowMicros(); } else if (!message.active && active) { pausedAt = wallNowMicros(); active = false; if (timer) { clearTimeout(timer); timer = 0; } } if (active) pump(); } else if (message.type === "dispose") { closed = true; if (timer) { clearTimeout(timer); timer = 0; } for (const pending of requests.values()) { try { pending.controller.abort(); } catch (_) {} } requests.clear(); resources.clear(); pendingActions.length = 0; pendingReceives.length = 0; queuedMessages.length = 0; pendingOutputs.clear(); if (workerPtr) exportsRef.web_worker_destroy(workerPtr); workerPtr = 0; if (scratch) exportsRef?.web_free(scratch, 1024); scratch = 0; self.postMessage({ type: "disposed" }); close(); } };
boot().catch(error => self.postMessage({ type: "error", message: String(error?.message || error) }));
`;
    let blobUrl = "";
    let worker = null;
    const listeners = new Set;
    const inbound = [], inflight = new Map;
    const maxInbound = 64, maxInflight = 8;
    let sequence = 1;
    const outbound = [];
    const maxOutbound = 64;
    let closed = false, active = true, outboundTimer = 0, disposeTimer = 0;
    let readyResolve, readyReject, disposedResolve;
    let settled = false, terminated = false;
    const ready = new Promise((resolve, reject) => {
      readyResolve = resolve;
      readyReject = reject;
    });
    const whenDisposed = new Promise((resolve) => {
      disposedResolve = resolve;
    });
    const terminateWorker = () => {
      if (terminated)
        return;
      terminated = true;
      if (disposeTimer) {
        clearTimeout(disposeTimer);
        disposeTimer = 0;
      }
      if (worker) {
        worker.onmessage = null;
        worker.onerror = null;
        worker.terminate();
        worker = null;
      }
      if (blobUrl) {
        URL.revokeObjectURL(blobUrl);
        blobUrl = "";
      }
      disposedResolve(true);
    };
    const fail = (error) => {
      const value = error instanceof Error ? error : new Error(String(error?.message || error || "PocketJS Worker failed"));
      if (!settled) {
        settled = true;
        readyReject(value);
      }
      options.onError?.(value);
    };
    const flushOutbound = () => {
      if (closed || !active || outboundTimer || !worker)
        return;
      while (outbound.length) {
        const message = outbound[0];
        const accepted = listeners.size > 0 && [...listeners].every((listener) => listener(message.channel, message.data) !== false);
        if (!accepted) {
          outboundTimer = setTimeout(() => {
            outboundTimer = 0;
            flushOutbound();
          }, 16);
          return;
        }
        outbound.shift();
        worker.postMessage({ type: "outputAck", seq: message.seq });
      }
    };
    const pumpInbound = () => {
      if (closed || !worker)
        return;
      while (inflight.size < maxInflight && inbound.length) {
        const message = inbound.shift();
        const seq = sequence++;
        inflight.set(seq, message);
        const copy = message.data.slice();
        worker.postMessage({ type: "channel", seq, channel: message.channel, data: copy }, [copy.buffer]);
      }
    };
    const attachWorker = () => {
      if (closed)
        return;
      blobUrl = URL.createObjectURL(new Blob([workerScript], { type: "text/javascript" }));
      worker = new Worker(blobUrl);
      worker.onmessage = (event) => {
        const message = event.data || {};
        if (message.type === "disposed") {
          terminateWorker();
          return;
        }
        if (closed)
          return;
        if (message.type === "ready") {
          if (!settled) {
            settled = true;
            readyResolve();
          }
          if (active) {
            worker.postMessage({ type: "active", active: true });
            pumpInbound();
            flushOutbound();
          }
        } else if (message.type === "channelAck") {
          const pending = inflight.get(Number(message.seq || 0));
          if (!pending)
            return;
          inflight.delete(Number(message.seq || 0));
          const status = Number(message.status);
          if (status === -4)
            inbound.unshift(pending);
          else if (status !== 0)
            fail(new Error("PocketJS Worker channel receive failed with status " + status));
          if (active)
            pumpInbound();
        } else if (message.type === "channel") {
          if (outbound.length >= maxOutbound) {
            fail(new Error("PocketJS Worker output channel queue is full"));
            return;
          }
          outbound.push({ seq: Number(message.seq || 0), channel: Number(message.channel || 0), data: new Uint8Array(message.data || []) });
          flushOutbound();
        } else if (message.type === "error")
          fail(new Error(String(message.message || "PocketJS Worker failed")));
      };
      worker.onerror = (error) => fail(error);
    };
    if (requiresAdmissionCheck) {
      (async () => {
        let workerQjbcBytes = options.workerQjbcBytes;
        if (!workerQjbcBytes) {
          const qjbcRes = await fetch(qjbcUrl);
          if (!qjbcRes.ok)
            throw new Error(`PocketJS Worker QJBC HTTP ${qjbcRes.status}`);
          workerQjbcBytes = new Uint8Array(await qjbcRes.arrayBuffer());
        }
        await verifyWebPackageAndPermitAdmission({
          appId: admissionAppId,
          config: admissionConfig,
          admission: options.admission ?? admissionConfig.admission,
          requireSignedAdmission: options.requireSignedAdmission ?? admissionConfig.requireSignedAdmission,
          env: options.env ?? admissionConfig.platformEnv,
          channel: options.channel ?? admissionConfig.platformChannel,
          sessionNonce: options.sessionNonce ?? admissionConfig.sessionNonce,
          qjbcBytes: options.qjbcBytes,
          pakBytes: options.pakBytes,
          workerQjbcBytes
        });
        if (!closed)
          attachWorker();
      })().catch((error) => {
        fail(error);
        closed = true;
        terminateWorker();
      });
    } else {
      attachWorker();
    }
    return {
      ready,
      setActive(value) {
        if (closed)
          return;
        active = !!value;
        if (!active && outboundTimer) {
          clearTimeout(outboundTimer);
          outboundTimer = 0;
        }
        if (!worker)
          return;
        worker.postMessage({ type: "active", active });
        if (active) {
          pumpInbound();
          flushOutbound();
        }
      },
      receive(channel, data) {
        if (closed)
          return false;
        if (inbound.length + inflight.size >= maxInbound) {
          fail(new Error("PocketJS Worker input channel queue is full"));
          return false;
        }
        const copy = data instanceof Uint8Array ? data.slice() : new Uint8Array(data || []);
        inbound.push({ channel, data: copy });
        if (active)
          pumpInbound();
        return true;
      },
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      get disposed() {
        return closed;
      },
      whenDisposed,
      dispose() {
        if (closed)
          return whenDisposed;
        closed = true;
        if (!settled) {
          settled = true;
          readyReject(new Error("PocketJS Worker disposed"));
        }
        if (worker) {
          try {
            worker.postMessage({ type: "dispose" });
          } catch (_) {
            terminateWorker();
          }
          if (!terminated)
            disposeTimer = setTimeout(terminateWorker, 1000);
        } else {
          terminateWorker();
        }
        if (outboundTimer) {
          clearTimeout(outboundTimer);
          outboundTimer = 0;
        }
        if (blobUrl) {
          URL.revokeObjectURL(blobUrl);
          blobUrl = "";
        }
        listeners.clear();
        outbound.length = 0;
        inbound.length = 0;
        inflight.clear();
        return whenDisposed;
      }
    };
  }
  module.exports = { createPocketWorkerTransport };
});

// targets/web/render_observations.js
var require_render_observations = __commonJS((exports, module) => {
  var CAPACITY = 120;
  var BUDGET_MS = 1000 / 60;
  var STAGE_HINTS = {
    webAdvance: "Replay the same input and check for repeated Guest updates or engine work.",
    text: "Keep fonts and labels fixed across replays and check for redundant glyph mask synchronization.",
    webPresent: "Compare full-content replays at the same backing size and check repeated raster work, clipping and filtering.",
    pixelCopy: "At the same backing size, trace WASM-to-ImageData copies and look for duplicate transfers.",
    upload: "At the same backing size, trace canvas uploads and look for duplicate submissions.",
    other: "Capture a browser trace and inspect host work outside the timed stages."
  };
  var STAGES = ["webAdvance", "text", "webPresent", "pixelCopy", "upload", "other"];
  var MEASURED_STAGES = STAGES.slice(0, -1);
  function observeRenderHost(host, mode, clock = () => performance.now()) {
    let frameCount = 0, frameDurationMs = 0;
    let sampleCount = 0, cursor = 0, pixelCount = null, depth = 0;
    const stages = new Float64Array(CAPACITY * STAGES.length);
    const totals = new Float64Array(CAPACITY);
    const frameNumbers = new Float64Array(CAPACITY);
    const inputWait = new Float64Array(CAPACITY);
    inputWait.fill(-1);
    const profile = { clock, active: false, webAdvance: 0, text: 0, webPresent: 0, pixelCopy: 0, upload: 0, pixelCount: null };
    host.frameProfiler = profile;
    const advance = host.advance.bind(host);
    host.advance = (...args) => {
      const outermost = ++depth === 1;
      profile.active = outermost;
      if (outermost) {
        for (const stage of STAGES)
          if (stage !== "other")
            profile[stage] = 0;
        profile.pixelCount = null;
      }
      const start = clock();
      if (outermost) {
        profile.advanceStartedAt = start;
        profile.inputWaitMs = -1;
      }
      try {
        const value = advance(...args);
        const duration = Math.max(0, clock() - start);
        frameCount++;
        frameDurationMs += duration;
        if (outermost) {
          let accounted = 0;
          for (let index = 0;index < STAGES.length - 1; index++) {
            const elapsed = profile[STAGES[index]];
            stages[cursor * STAGES.length + index] = elapsed;
            accounted += elapsed;
          }
          stages[cursor * STAGES.length + STAGES.length - 1] = Math.max(0, duration - accounted);
          totals[cursor] = duration;
          frameNumbers[cursor] = frameCount;
          inputWait[cursor] = profile.inputWaitMs;
          pixelCount = profile.pixelCount;
          cursor = (cursor + 1) % CAPACITY;
          sampleCount = Math.min(sampleCount + 1, CAPACITY);
        }
        return value;
      } finally {
        profile.active = --depth === 1;
      }
    };
    function summary(read) {
      if (!sampleCount)
        return { meanMs: null, p95Ms: null };
      let sum = 0;
      const values = Array.from({ length: sampleCount }, (_, index) => {
        const elapsed = read(index);
        sum += elapsed;
        return elapsed;
      });
      values.sort((left, right) => left - right);
      return { meanMs: sum / sampleCount, p95Ms: values[Math.ceil(sampleCount * 0.95) - 1] };
    }
    function stageAt(frame, stage) {
      return stages[frame * STAGES.length + stage];
    }
    function dominantAt(frame) {
      let largest = 0, dominant = null;
      for (let index = 0;index < STAGES.length; index++) {
        const duration = stageAt(frame, index);
        if (duration > largest) {
          largest = duration;
          dominant = STAGES[index];
        }
      }
      return dominant;
    }
    function describeFrame(frame) {
      if (frame < 0)
        return null;
      return {
        frame: frameNumbers[frame],
        totalMs: totals[frame],
        stagesMs: Object.fromEntries(STAGES.map((stage, index) => [stage, stageAt(frame, index)])),
        dominantStage: dominantAt(frame),
        inputWaitMs: inputWait[frame] < 0 ? null : inputWait[frame]
      };
    }
    function responseAt(frame) {
      return inputWait[frame] + totals[frame];
    }
    function describeResponse(frame = -1) {
      if (frame < 0)
        return null;
      return { ...describeFrame(frame), responseMs: responseAt(frame) };
    }
    function frameProfile() {
      let slowestStage = null;
      let slowestMs = 0;
      const stageStats = {};
      for (let index = 0;index < STAGES.length; index++) {
        const stage = STAGES[index];
        const metrics = summary((frame) => stages[frame * STAGES.length + index]);
        stageStats[stage] = metrics;
        if (metrics.p95Ms !== null && metrics.p95Ms > slowestMs) {
          slowestStage = stage;
          slowestMs = metrics.p95Ms;
        }
      }
      let worst = -1, worstInput = -1, overBudgetFrames = 0, waitSum = 0;
      const waits = [], responses = [];
      const dominantStageCounts = Object.fromEntries(STAGES.map((stage) => [stage, 0]));
      const overBudgetDominantCounts = Object.fromEntries(MEASURED_STAGES.map((stage) => [stage, 0]));
      const overBudgetStageMs = new Float64Array(STAGES.length);
      let unattributedFrames = 0;
      for (let frame = 0;frame < sampleCount; frame++) {
        if (worst < 0 || totals[frame] > totals[worst] || totals[frame] === totals[worst] && frameNumbers[frame] > frameNumbers[worst])
          worst = frame;
        const dominant = dominantAt(frame);
        if (dominant)
          dominantStageCounts[dominant]++;
        if (totals[frame] > BUDGET_MS) {
          overBudgetFrames++;
          if (dominant && dominant !== "other")
            overBudgetDominantCounts[dominant]++;
          else
            unattributedFrames++;
          for (let index = 0;index < STAGES.length; index++) {
            overBudgetStageMs[index] += stageAt(frame, index);
          }
        }
        const wait = inputWait[frame];
        if (wait < 0)
          continue;
        responses.push(frame);
        waits.push(wait);
        waitSum += wait;
        if (worstInput < 0 || wait > inputWait[worstInput] || wait === inputWait[worstInput] && frameNumbers[frame] > frameNumbers[worstInput])
          worstInput = frame;
      }
      waits.sort((left, right) => left - right);
      responses.sort((left, right) => responseAt(left) - responseAt(right) || frameNumbers[left] - frameNumbers[right]);
      const input = {
        sampleCount: waits.length,
        wait: {
          meanMs: waits.length ? waitSum / waits.length : null,
          p95Ms: waits.length ? waits[Math.ceil(waits.length * 0.95) - 1] : null
        },
        worstFrame: describeFrame(worstInput),
        worstResponseFrame: describeResponse(responses[responses.length - 1]),
        responseP50Frame: describeResponse(responses[Math.ceil(responses.length * 0.5) - 1]),
        responseP95Frame: describeResponse(responses[Math.ceil(responses.length * 0.95) - 1])
      };
      const worstFrame = describeFrame(worst);
      const responseFrame = input.worstResponseFrame;
      const renderStage = worstFrame?.dominantStage ?? null;
      const responseStage = responseFrame?.dominantStage ?? null;
      const responseDominant = responseFrame ? responseFrame.inputWaitMs > responseFrame.totalMs ? "queue-wait" : "advance" : null;
      const repeatedStages = MEASURED_STAGES.filter((stage) => overBudgetDominantCounts[stage] > 1);
      let topIndex = -1;
      for (let index = 0;index < STAGES.length; index++) {
        if (overBudgetStageMs[index] > (topIndex < 0 ? 0 : overBudgetStageMs[topIndex]))
          topIndex = index;
      }
      const topStage = topIndex < 0 ? null : STAGES[topIndex];
      const diagnosis = {
        budgetReferenceHz: 60,
        budgetStatus: !sampleCount ? "no-samples" : !overBudgetFrames ? "within-budget" : overBudgetFrames === 1 ? "single-over-budget" : "multiple-over-budget",
        render: {
          frame: worstFrame?.frame ?? null,
          stage: renderStage,
          message: !worstFrame ? "Collect frames from an active scene." : renderStage ? STAGE_HINTS[renderStage] : "No stage timing exceeded clock resolution."
        },
        overruns: {
          dominantStageCounts: overBudgetDominantCounts,
          repeatedStages,
          unattributedFrames,
          topContributor: topStage ? { stage: topStage, totalMs: overBudgetStageMs[topIndex] } : null,
          message: topStage ? STAGE_HINTS[topStage] : !sampleCount ? "Collect frames from an active scene." : !overBudgetFrames ? "Replay the slow interaction to capture over-budget advances." : "Capture a browser trace to locate the unmeasured work."
        },
        response: {
          frame: responseFrame?.frame ?? null,
          dominant: responseDominant,
          stage: responseDominant === "advance" ? responseStage : null,
          message: !responseFrame ? "Replay a drag to capture consumed queued game moves." : responseDominant === "queue-wait" ? "Inspect when the input arrives relative to the next model frame." : responseStage ? STAGE_HINTS[responseStage] : "Advance dominates, but stage timings are unavailable."
        }
      };
      return {
        sampleCount,
        capacity: CAPACITY,
        pixelCount,
        total: summary((index) => totals[index]),
        stages: stageStats,
        slowestStage,
        worstFrame,
        budgetMs: BUDGET_MS,
        overBudgetFrames,
        overBudgetRatio: sampleCount ? overBudgetFrames / sampleCount : null,
        dominantStageCounts,
        input,
        diagnosis
      };
    }
    return {
      inspect() {
        if (!host.exports || !host.host || host.disposed)
          throw new Error("PocketJS runtime is not mounted");
        const ex = host.exports, nodes = [], queue = [0, 1], seen = new Set;
        while (queue.length && seen.size < 16384) {
          const id = queue.shift();
          if (seen.has(id))
            continue;
          seen.add(id);
          if (ex.web_inspect(host.host, id) !== 0)
            throw new Error("PocketJS node inspection failed");
          const bytes = new Uint8Array(ex.memory.buffer, ex.web_result_ptr(host.host), ex.web_result_len(host.host));
          const node = JSON.parse(new TextDecoder().decode(bytes));
          if (!node)
            continue;
          nodes.push({ ...node, id });
          if (Array.isArray(node.children))
            queue.push(...node.children);
        }
        return { nodes };
      },
      stats() {
        const ex = !host.disposed && host.host ? host.exports : null;
        const buffer = ex?.memory?.buffer;
        const wasmMemoryBytes = buffer?.byteLength ?? null;
        const pixelWidth = host.canvas.width, pixelHeight = host.canvas.height;
        let hasDirectCanvasView = null;
        if (buffer) {
          const image = host.directImageData;
          const data = image?.data;
          hasDirectCanvasView = Boolean(!host.system && data?.buffer === buffer && image.width === pixelWidth && image.height === pixelHeight && data.byteLength === pixelWidth * pixelHeight * 4 && data.byteOffset > 0 && data.byteOffset === ex.web_pixels?.(host.host) && data.byteLength === ex.web_pixels_len?.(host.host));
        }
        return {
          mode,
          thread: mode === "worker" ? "worker" : "main",
          frameCount,
          frameDurationMs,
          frameProfile: frameProfile(),
          width: host.logicalWidth,
          height: host.logicalHeight,
          pixelWidth,
          pixelHeight,
          visible: host.visible,
          disposed: host.disposed,
          wasmMemoryBytes,
          hasDirectCanvasView
        };
      }
    };
  }
  module.exports = { observeRenderHost };
});

// targets/web/screenshot_capture.js
var require_screenshot_capture = __commonJS((exports, module) => {
  var MAX_SCREENSHOT_DIMENSION = 4096;
  var MAX_SCREENSHOT_PIXELS = 1024 * 1024;
  var MAX_SCREENSHOT_PNG_BYTES = 8 * 1024 * 1024;
  var BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  function screenshotError(code, message) {
    const error = new Error(message);
    error.code = code;
    return error;
  }
  function positiveBound(value, max, name) {
    if (value === undefined)
      return max;
    const num = Number(value);
    if (!Number.isInteger(num) || num <= 0 || num > max) {
      throw screenshotError("invalid_argument", `${name} must be an integer in 1..${max}`);
    }
    return num;
  }
  function normalizeScreenshotOptions(options = {}) {
    if (options == null)
      options = {};
    if (typeof options !== "object" || Array.isArray(options)) {
      throw screenshotError("invalid_argument", "Screenshot options must be an object");
    }
    let scale;
    if (options.scale !== undefined) {
      const raw = Number(options.scale);
      if (!Number.isFinite(raw) || raw <= 0 || raw > 4) {
        throw screenshotError("invalid_argument", "scale must be a finite number in (0, 4]");
      }
      scale = raw;
    }
    let clip;
    if (options.clip !== undefined && options.clip !== null) {
      if (typeof options.clip !== "object" || Array.isArray(options.clip)) {
        throw screenshotError("invalid_argument", "clip must be an object with x, y, width, height");
      }
      const x = Number(options.clip.x);
      const y = Number(options.clip.y);
      const width = Number(options.clip.width);
      const height = Number(options.clip.height);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
        throw screenshotError("invalid_argument", "clip must have finite coordinates with positive width and height");
      }
      clip = { x, y, width, height };
    }
    const maxWidth = positiveBound(options.maxWidth, MAX_SCREENSHOT_DIMENSION, "maxWidth");
    const maxHeight = positiveBound(options.maxHeight, MAX_SCREENSHOT_DIMENSION, "maxHeight");
    const maxPixels = positiveBound(options.maxPixels, MAX_SCREENSHOT_PIXELS, "maxPixels");
    return { scale, clip, maxWidth, maxHeight, maxPixels };
  }
  function bytesToBase64(bytes) {
    if (typeof globalThis.btoa === "function") {
      const chunks = [];
      for (let offset = 0;offset < bytes.length; offset += 32768) {
        const slice = bytes.subarray(offset, offset + 32768);
        chunks.push(String.fromCharCode(...slice));
      }
      return globalThis.btoa(chunks.join(""));
    }
    let out = "";
    for (let i = 0;i < bytes.length; i += 3) {
      const b0 = bytes[i];
      const has1 = i + 1 < bytes.length;
      const has2 = i + 2 < bytes.length;
      const b1 = has1 ? bytes[i + 1] : 0;
      const b2 = has2 ? bytes[i + 2] : 0;
      out += BASE64_ALPHABET[b0 >> 2];
      out += BASE64_ALPHABET[(b0 & 3) << 4 | b1 >> 4];
      out += has1 ? BASE64_ALPHABET[(b1 & 15) << 2 | b2 >> 6] : "=";
      out += has2 ? BASE64_ALPHABET[b2 & 63] : "=";
    }
    return out;
  }
  function base64ByteLength(base64) {
    const clean = base64.replace(/\s+/g, "");
    if (!clean.length)
      return 0;
    let padding = 0;
    if (clean.endsWith("=="))
      padding = 2;
    else if (clean.endsWith("="))
      padding = 1;
    return Math.floor(clean.length * 3 / 4) - padding;
  }
  function computeBoundedTarget(logicalWidth, logicalHeight, requestedScale, bounds) {
    let effectiveScale = Math.min(requestedScale, bounds.maxWidth / logicalWidth, bounds.maxHeight / logicalHeight, Math.sqrt(bounds.maxPixels / (logicalWidth * logicalHeight)));
    if (!Number.isFinite(effectiveScale) || effectiveScale <= 0) {
      throw screenshotError("invalid_argument", "Unable to compute positive screenshot scale");
    }
    let outputWidth = Math.ceil(logicalWidth * effectiveScale);
    let outputHeight = Math.ceil(logicalHeight * effectiveScale);
    for (let attempt = 0;attempt < 8 && (outputWidth > bounds.maxWidth || outputHeight > bounds.maxHeight || outputWidth * outputHeight > bounds.maxPixels); attempt += 1) {
      const factor = Math.min(bounds.maxWidth / outputWidth, bounds.maxHeight / outputHeight, Math.sqrt(bounds.maxPixels / (outputWidth * outputHeight)));
      effectiveScale *= factor * 0.999999;
      outputWidth = Math.ceil(logicalWidth * effectiveScale);
      outputHeight = Math.ceil(logicalHeight * effectiveScale);
    }
    if (outputWidth <= 0 || outputHeight <= 0 || outputWidth > bounds.maxWidth || outputHeight > bounds.maxHeight || outputWidth * outputHeight > bounds.maxPixels) {
      throw screenshotError("resource_limit", "Screenshot target exceeds allowed pixel bounds");
    }
    return { scale: effectiveScale, width: outputWidth, height: outputHeight };
  }
  function createScratchCanvas(width, height) {
    if (typeof globalThis.OffscreenCanvas === "function") {
      return new globalThis.OffscreenCanvas(width, height);
    }
    const doc = globalThis.document;
    if (doc && typeof doc.createElement === "function") {
      const scratch = doc.createElement("canvas");
      scratch.width = width;
      scratch.height = height;
      return scratch;
    }
    throw screenshotError("unsupported", "Offscreen or DOM scratch canvas is unavailable for crop/scale");
  }
  async function encodeCanvasPng(canvas) {
    if (typeof canvas.convertToBlob === "function") {
      const blob = await canvas.convertToBlob({ type: "image/png" });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      return { pngBase64: bytesToBase64(bytes), bytes: bytes.byteLength };
    }
    if (typeof canvas.toBlob === "function") {
      const blob = await new Promise((resolve, reject) => {
        try {
          canvas.toBlob((result) => {
            if (result)
              resolve(result);
            else
              reject(screenshotError("host_error", "Canvas.toBlob returned null"));
          }, "image/png");
        } catch (error) {
          reject(error);
        }
      });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      return { pngBase64: bytesToBase64(bytes), bytes: bytes.byteLength };
    }
    if (typeof canvas.toDataURL === "function") {
      const dataUrl = String(canvas.toDataURL("image/png") || "");
      const prefix = "data:image/png;base64,";
      if (!dataUrl.startsWith(prefix)) {
        throw screenshotError("unsupported", "Canvas.toDataURL did not produce PNG base64 output");
      }
      const pngBase64 = dataUrl.slice(prefix.length);
      return { pngBase64, bytes: base64ByteLength(pngBase64) };
    }
    throw screenshotError("unsupported", "Canvas surface does not support PNG export");
  }
  async function captureCanvasScreenshot({ canvas, logicalWidth, logicalHeight, options = {} }) {
    if (!canvas) {
      throw screenshotError("invalid_state", "Canvas surface is unavailable");
    }
    const sceneWidth = Number(logicalWidth);
    const sceneHeight = Number(logicalHeight);
    if (!Number.isFinite(sceneWidth) || !Number.isFinite(sceneHeight) || sceneWidth <= 0 || sceneHeight <= 0) {
      throw screenshotError("invalid_state", "Canvas logical dimensions must be positive");
    }
    const normalized = normalizeScreenshotOptions(options);
    const backingWidth = Math.max(1, Math.floor(Number(canvas.width) || sceneWidth));
    const backingHeight = Math.max(1, Math.floor(Number(canvas.height) || sceneHeight));
    let sourceRect = { x: 0, y: 0, width: sceneWidth, height: sceneHeight };
    if (normalized.clip) {
      const left = Math.max(0, normalized.clip.x);
      const top = Math.max(0, normalized.clip.y);
      const right = Math.min(sceneWidth, normalized.clip.x + normalized.clip.width);
      const bottom = Math.min(sceneHeight, normalized.clip.y + normalized.clip.height);
      if (right <= left || bottom <= top) {
        throw screenshotError("invalid_argument", "Screenshot clip is outside viewport bounds");
      }
      sourceRect = { x: left, y: top, width: right - left, height: bottom - top };
    }
    const nativeScale = Math.min(backingWidth / sceneWidth, backingHeight / sceneHeight) || 1;
    const requestedScale = normalized.scale ?? nativeScale;
    const target = computeBoundedTarget(sourceRect.width, sourceRect.height, requestedScale, normalized);
    let exportCanvas = canvas;
    const needsCropOrScale = Boolean(normalized.clip) || target.width !== backingWidth || target.height !== backingHeight;
    if (needsCropOrScale) {
      const scratch = createScratchCanvas(target.width, target.height);
      const ctx = scratch.getContext("2d", { alpha: true });
      if (!ctx || typeof ctx.drawImage !== "function") {
        throw screenshotError("unsupported", "2D scratch canvas context is unavailable");
      }
      const sx = sourceRect.x / sceneWidth * backingWidth;
      const sy = sourceRect.y / sceneHeight * backingHeight;
      const sw = sourceRect.width / sceneWidth * backingWidth;
      const sh = sourceRect.height / sceneHeight * backingHeight;
      ctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, target.width, target.height);
      exportCanvas = scratch;
    }
    const encoded = await encodeCanvasPng(exportCanvas);
    if (encoded.bytes <= 0 || encoded.bytes > MAX_SCREENSHOT_PNG_BYTES) {
      throw screenshotError("resource_limit", `Encoded PNG byte length ${encoded.bytes} exceeds allowed limit`);
    }
    return {
      mimeType: "image/png",
      width: target.width,
      height: target.height,
      logicalWidth: sourceRect.width,
      logicalHeight: sourceRect.height,
      scale: target.scale,
      bytes: encoded.bytes,
      pngBase64: encoded.pngBase64
    };
  }
  module.exports = {
    MAX_SCREENSHOT_DIMENSION,
    MAX_SCREENSHOT_PIXELS,
    MAX_SCREENSHOT_PNG_BYTES,
    normalizeScreenshotOptions,
    encodeCanvasPng,
    captureCanvasScreenshot
  };
});

// targets/web/render_worker.js
var require_render_worker = __commonJS((exports, module) => {
  var { PocketWechatHost, hostCompat, registerCapability, setPermissionHandler } = require_wechat_host();
  var { createPocketWorkerTransport } = require_worker_transport();
  var { observeRenderHost } = require_render_observations();
  var { captureCanvasScreenshot } = require_screenshot_capture();
  var { isThirdPartyAppId, verifyWebPackageAndPermitAdmission } = require_platform_admission();
  var workerGlobal = typeof self !== "undefined" ? self : globalThis;
  var pendingBoundary = new Map;
  var boundarySequence = 1;
  var session = null;
  function post(message, transfer = []) {
    workerGlobal.postMessage?.(message, transfer);
  }
  function errorShape(error) {
    return { message: String(error?.message || error || "PocketJS render worker failed"), ...error?.code ? { code: String(error.code) } : {} };
  }
  function fail(code, message) {
    const error = new Error(message);
    error.code = code;
    return error;
  }
  function baseUrl() {
    try {
      return new URL(workerGlobal.location?.href || "http://localhost/");
    } catch (_) {
      return new URL("http://localhost/");
    }
  }
  function absoluteUrl(value, base = baseUrl()) {
    if (!value)
      return null;
    try {
      return new URL(String(value), base).href;
    } catch (_) {
      throw fail("invalid_argument", `Invalid render-worker URL: ${value}`);
    }
  }
  function boundary(operation, params, signal) {
    if (pendingBoundary.size >= 32)
      return Promise.reject(fail("request_quota", "Render-worker boundary queue is full"));
    const id = boundarySequence++;
    post({ type: "boundary", id, operation, params });
    return new Promise((resolve, reject) => {
      const pending = { resolve, reject, cleanup: () => {} };
      pendingBoundary.set(id, pending);
      const abort = () => {
        if (!pendingBoundary.delete(id))
          return;
        pending.cleanup();
        post({ type: "boundaryCancel", id });
        reject(fail("cancelled", "Render-worker boundary request cancelled"));
      };
      pending.cleanup = () => signal?.removeEventListener?.("abort", abort);
      if (signal?.aborted)
        abort();
      else
        signal?.addEventListener?.("abort", abort, { once: true });
    });
  }
  function browserWx(state) {
    const wx = {
      __pocketBrowserPreview: true,
      __pocketBrowserDevicePixelRatio: () => state.devicePixelRatio,
      WXWebAssembly: { instantiate: async (_path, imports) => {
        const response = await fetch(state.engineUrl, { cache: state.cache || "no-store" });
        if (!response.ok)
          throw new Error(`PocketJS WASM HTTP ${response.status}`);
        return WebAssembly.instantiate(await response.arrayBuffer(), imports);
      } },
      getWindowInfo: () => ({
        windowWidth: state.width,
        windowHeight: state.height,
        screenWidth: state.width,
        screenHeight: state.height,
        pixelRatio: state.devicePixelRatio,
        safeArea: { left: 0, top: 0, right: state.width, bottom: state.height }
      }),
      getSystemInfoSync: () => wx.getWindowInfo(),
      hideKeyboard: ({ complete } = {}) => {
        if (typeof complete === "function")
          complete();
      },
      getStorage: ({ key, success, fail: onFail } = {}) => {
        boundary("storage.get", { key: String(key) }).then((value) => {
          if (!value || typeof value !== "object" || !Object.prototype.hasOwnProperty.call(value, "data")) {
            onFail?.({ errMsg: "data not found" });
          } else
            success?.(value);
        }).catch((error) => onFail?.({ errMsg: String(error?.message || error) }));
      },
      setStorage: ({ key, data, success, fail: onFail } = {}) => {
        boundary("storage.set", { key: String(key), data }).then(() => success?.()).catch((error) => onFail?.({ errMsg: String(error?.message || error) }));
      },
      removeStorage: ({ key, success, fail: onFail } = {}) => {
        boundary("storage.remove", { key: String(key) }).then(() => success?.()).catch((error) => onFail?.({ errMsg: String(error?.message || error) }));
      },
      getStorageInfo: ({ success, fail: onFail } = {}) => {
        boundary("storage.info", {}).then((value) => success?.({ keys: value?.keys || [], currentSize: 0, limitSize: 0 })).catch((error) => onFail?.({ errMsg: String(error?.message || error) }));
      }
    };
    return wx;
  }
  function installBoundaryHandlers(names) {
    const unregister = [];
    for (const name of names) {
      if (typeof name !== "string" || !name)
        continue;
      unregister.push(registerCapability(name, (params, context) => boundary("capability.invoke", { capability: name, params }, context?.signal)));
    }
    setPermissionHandler((name, params, context) => boundary("permission", { capability: name, params }, context?.signal).then((value) => Boolean(value)));
    return unregister;
  }
  function currentState(state) {
    return state.observation.stats();
  }
  async function disposeSession() {
    const state = session;
    if (state && !state.disposed) {
      state.disposed = true;
      state.active = false;
      try {
        state.workerTransport?.dispose();
      } catch (_) {}
      try {
        state.host?.dispose();
      } catch (_) {}
      for (const unregister of state.unregister || []) {
        try {
          unregister();
        } catch (_) {}
      }
      state.unregister = [];
    }
    for (const [id, pending] of pendingBoundary) {
      pendingBoundary.delete(id);
      pending.cleanup?.();
      post({ type: "boundaryCancel", id });
      pending.reject(fail("cancelled", "Render-worker disposed"));
    }
    setPermissionHandler(null);
    session = null;
  }
  async function init(message) {
    if (session && !session.disposed)
      throw fail("invalid_state", "PocketJS render worker is already initialized");
    if (!message.canvas || typeof message.canvas.getContext !== "function")
      throw fail("invalid_argument", "Render worker requires a transferred OffscreenCanvas");
    const fallback = baseUrl();
    const state = {
      canvas: message.canvas,
      context: message.canvas.getContext("2d", { alpha: true }),
      engineUrl: absoluteUrl(message.engineUrl, fallback),
      qjbcUrl: absoluteUrl(message.qjbcUrl, fallback),
      pakUrl: absoluteUrl(message.pakUrl, fallback),
      cache: message.cache,
      width: Math.max(1, Math.floor(Number(message.width) || message.canvas.width || 1)),
      height: Math.max(1, Math.floor(Number(message.height) || message.canvas.height || 1)),
      devicePixelRatio: Math.max(0.25, Math.min(4, Number(message.devicePixelRatio) || 1)),
      active: true,
      disposed: false,
      inputSample: {},
      workerTransport: null,
      host: null,
      observation: null,
      unregister: []
    };
    if (!state.context)
      throw fail("unsupported", "Render worker requires OffscreenCanvas 2D context");
    if (Boolean(state.qjbcUrl) !== Boolean(state.pakUrl)) {
      throw fail("invalid_argument", "Render worker requires both qjbcUrl and pakUrl");
    }
    const config = { ...message.config || {}, provider: "web", host: "web", hostRuntime: "WebAssembly + OffscreenCanvas", enginePath: state.engineUrl };
    const forwardedCapabilities = [
      ...Array.isArray(message.capabilityNames) ? message.capabilityNames : [],
      ...hostCompat.WORKER_MAIN_THREAD_CAPABILITY_LIST
    ];
    state.unregister = installBoundaryHandlers([...new Set(forwardedCapabilities)]);
    const workerCapabilityOverrides = Object.create(null);
    for (const capName of hostCompat.WORKER_MAIN_THREAD_CAPABILITY_LIST) {
      workerCapabilityOverrides[capName] = (params, context) => boundary("capability.invoke", { capability: capName, params }, context?.signal);
    }
    const host = new PocketWechatHost({
      wx: browserWx(state),
      config,
      canvas: state.canvas,
      context: state.context,
      browserImageData: globalThis.ImageData,
      capabilityHandlers: workerCapabilityOverrides,
      modelFrameClock: typeof globalThis.requestAnimationFrame === "function" && typeof globalThis.cancelAnimationFrame === "function" ? globalThis : undefined,
      onInput: (value) => post({ type: "input", value }),
      onError: (error) => post({ type: "error", error: errorShape(error) }),
      isActive: () => state.active && !state.disposed,
      sampleInput: () => state.inputSample,
      onWorkerChannel: (channel, data) => state.workerTransport?.receive(channel, data)
    });
    state.host = host;
    state.observation = observeRenderHost(host, "worker");
    session = state;
    try {
      if (isThirdPartyAppId(config.appId) && (config.worker || Array.isArray(config.workerHttpOrigins) && config.workerHttpOrigins.length > 0)) {
        throw fail("third_party_worker_disabled", `Third-party Web app "${config.appId}" cannot declare Worker bytecode or workerHttpOrigins`);
      }
      let qjbcBytes;
      let pakBytes;
      if (state.qjbcUrl && state.pakUrl) {
        const [qjbcResponse, pakResponse] = await Promise.all([
          fetch(state.qjbcUrl, { cache: state.cache || "no-store" }),
          fetch(state.pakUrl, { cache: state.cache || "no-store" })
        ]);
        if (!qjbcResponse.ok || !pakResponse.ok)
          throw new Error("PocketJS render-worker Guest artifact fetch failed");
        const hostAbi = Number(config.bindingGeneration ?? config.hostAbi);
        if (!Number.isInteger(hostAbi) || hostAbi < 1) {
          throw fail("invalid_argument", "Render worker external Guest requires bindingGeneration");
        }
        qjbcBytes = new Uint8Array(await qjbcResponse.arrayBuffer());
        pakBytes = new Uint8Array(await pakResponse.arrayBuffer());
        config.externalGuest = {
          qjbc: qjbcBytes,
          pak: pakBytes,
          tickHz: Number(config.tickHz || 60),
          hostAbi
        };
      }
      const workerConfig = config.worker && typeof config.worker === "object" ? config.worker : null;
      const descriptor = workerConfig?.descriptor && typeof workerConfig.descriptor === "object" ? workerConfig.descriptor : workerConfig;
      let workerQjbc;
      let workerQjbcBytes;
      if (workerConfig && descriptor) {
        workerQjbc = absoluteUrl(workerConfig.bytecode || "app.worker.qjbc", state.qjbcUrl ? new URL(state.qjbcUrl) : fallback);
        if (config.admission) {
          const workerRes = await fetch(workerQjbc, { cache: state.cache || "no-store" });
          if (!workerRes.ok)
            throw new Error(`PocketJS Worker QJBC HTTP ${workerRes.status}`);
          workerQjbcBytes = new Uint8Array(await workerRes.arrayBuffer());
        }
      }
      let verifiedAdmission = null;
      if (isThirdPartyAppId(config.appId) || config.admission || config.requireSignedAdmission === true) {
        verifiedAdmission = await verifyWebPackageAndPermitAdmission({
          appId: config.appId,
          config,
          admission: config.admission,
          requireSignedAdmission: config.requireSignedAdmission,
          qjbcBytes,
          pakBytes,
          workerQjbcBytes
        });
      }
      await host.start(state.width, state.height, state.devicePixelRatio);
      if (workerConfig && descriptor) {
        state.workerTransport = createPocketWorkerTransport({
          descriptor,
          engineUrl: state.engineUrl,
          qjbcUrl: workerQjbc,
          appId: config.appId,
          config,
          admission: config.admission,
          requireSignedAdmission: config.requireSignedAdmission,
          verifiedAdmission,
          workerHttpOrigins: config.workerHttpOrigins,
          onError: (error) => post({ type: "error", error: errorShape(error) })
        });
        state.unregister.push(state.workerTransport.subscribe((channel, data) => host.pushWorkerChannel(channel, data)));
        await state.workerTransport.ready;
      }
      host.show();
      return { thread: "worker", width: state.width, height: state.height, scale: host.scale, worker: Boolean(state.workerTransport) };
    } catch (error) {
      await disposeSession();
      throw error;
    }
  }
  async function command(message) {
    if (!session || session.disposed || !session.host)
      throw fail("invalid_state", "PocketJS render worker is not mounted");
    const state = session, host = state.host, args = message.args && typeof message.args === "object" ? message.args : {};
    switch (message.method) {
      case "resize": {
        const width = Math.max(1, Math.floor(Number(args.width) || state.width));
        const height = Math.max(1, Math.floor(Number(args.height) || state.height));
        if (args.devicePixelRatio !== undefined) {
          const ratio = Number(args.devicePixelRatio);
          if (Number.isFinite(ratio) && ratio > 0)
            state.devicePixelRatio = Math.max(0.25, Math.min(4, ratio));
        }
        state.width = width;
        state.height = height;
        host.resize(width, height);
        return currentState(state);
      }
      case "show":
        state.active = true;
        host.show();
        state.workerTransport?.setActive(true);
        return currentState(state);
      case "hide":
        state.active = false;
        state.workerTransport?.setActive(false);
        host.hide();
        return currentState(state);
      case "inputFrame":
        state.inputSample = args.inputSample && typeof args.inputSample === "object" ? { ...args.inputSample } : {};
        host.inputFrame(Array.isArray(args.contacts) ? args.contacts : []);
        return currentState(state);
      case "imeEdit":
        host.imeEdit(args.detail || args);
        return null;
      case "imeSubmit":
        host.imeSubmit(args.detail || args);
        return null;
      case "imeDismiss":
        host.imeDismiss(args.detail || args);
        return null;
      case "inspect":
        return state.observation.inspect();
      case "stats":
        return currentState(state);
      case "captureScreenshot":
        return captureCanvasScreenshot({
          canvas: state.canvas,
          logicalWidth: state.width,
          logicalHeight: state.height,
          options: args
        });
      case "dispose":
        await disposeSession();
        return { disposed: true, thread: "worker" };
      default:
        throw fail("unsupported", `Unsupported render-worker command: ${message.method}`);
    }
  }
  async function handle(message) {
    if (!message || typeof message !== "object")
      return;
    if (message.type === "boundaryResult") {
      const pending = pendingBoundary.get(Number(message.id));
      if (!pending)
        return;
      pendingBoundary.delete(Number(message.id));
      pending.cleanup?.();
      if (message.error || message.ok === false)
        pending.reject(fail(message.error?.code || "host_error", message.error?.message || "Render-worker boundary failed"));
      else
        pending.resolve(Object.prototype.hasOwnProperty.call(message, "result") ? message.result : message);
      return;
    }
    if (message.type !== "init" && message.type !== "command")
      return;
    try {
      post({ type: "reply", id: message.id, result: message.type === "init" ? await init(message) : await command(message) });
    } catch (error) {
      if (message.id !== undefined)
        post({ type: "reply", id: message.id, error: errorShape(error) });
      else
        post({ type: "error", error: errorShape(error) });
    }
  }
  workerGlobal.onmessage = (event) => {
    handle(event.data);
  };
  module.exports = { handle };
});
export default require_render_worker();
