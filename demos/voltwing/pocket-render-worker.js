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
  var BROWSER_CANVAS_DIMENSION = 8192;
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

// targets/web/gpu_drawlist_shaders.js
var require_gpu_drawlist_shaders = __commonJS((exports, module) => {
  var SDF_SHAPE_KIND = Object.freeze({
    RECT: 0,
    ROUNDED_RECT: 1,
    LINEAR_GRADIENT: 2,
    RADIAL_GRADIENT: 3,
    SHADOW: 4,
    CLIP_MASK: 5
  });
  var ATLAS_SAMPLE_MODE = Object.freeze({
    RGBA_TEXTURE: 0,
    GLYPH_ALPHA_MASK: 1
  });
  var SDF_INSTANCE_FLOATS = 24;
  var SDF_INSTANCE_BYTES = SDF_INSTANCE_FLOATS * 4;
  var ATLAS_INSTANCE_FLOATS = 16;
  var ATLAS_INSTANCE_BYTES = ATLAS_INSTANCE_FLOATS * 4;
  var GLSL_SDF_VERTEX = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 aRect;
layout(location = 2) in vec4 aParams;
layout(location = 3) in vec4 aColor0;
layout(location = 4) in vec4 aColor1;
layout(location = 5) in vec4 aColor2;
layout(location = 6) in vec4 aExtra;

uniform vec2 uViewport;

out vec2 vLocalPos;
out vec2 vSize;
out vec4 vParams;
out vec4 vColor0;
out vec4 vColor1;
out vec4 vColor2;
out vec4 vExtra;

void main() {
  float kind = aParams.z;
  float pad = (kind > 3.5 && kind < 4.5) ? (aParams.w * 2.5 + 2.0) : 1.0;
  vec2 expandedSize = aRect.zw + vec2(pad * 2.0);
  vec2 pos = aRect.xy - vec2(pad) + aCorner * expandedSize;
  vLocalPos = pos - aRect.xy;
  vSize = aRect.zw;
  vParams = aParams;
  vColor0 = aColor0;
  vColor1 = aColor1;
  vColor2 = aColor2;
  vExtra = aExtra;
  vec2 ndc = vec2(
    (pos.x / max(uViewport.x, 1.0)) * 2.0 - 1.0,
    1.0 - (pos.y / max(uViewport.y, 1.0)) * 2.0
  );
  gl_Position = vec4(ndc, 0.0, 1.0);
}
`;
  var GLSL_SDF_FRAGMENT = `#version 300 es
precision highp float;

in vec2 vLocalPos;
in vec2 vSize;
in vec4 vParams;
in vec4 vColor0;
in vec4 vColor1;
in vec4 vColor2;
in vec4 vExtra;

out vec4 fragColor;

float sdRoundedBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + vec2(r);
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

vec4 evalGradient(float t, vec4 c0, vec4 c1, vec4 c2, float viaPos) {
  float clamped = clamp(t, 0.0, 1.0);
  if (viaPos > 0.0 && viaPos < 1.0) {
    if (clamped <= viaPos) {
      return mix(c0, c2, clamped / viaPos);
    }
    return mix(c2, c1, (clamped - viaPos) / (1.0 - viaPos));
  }
  return mix(c0, c1, clamped);
}

void main() {
  vec2 halfSize = vSize * 0.5;
  vec2 p = vLocalPos - halfSize;
  float maxR = min(halfSize.x, halfSize.y);
  float radius = clamp(vParams.x, 0.0, maxR);
  float borderWidth = vParams.y;
  float kind = vParams.z;
  float param3 = vParams.w;
  float viaPos = vExtra.x;
  float dpr = max(vExtra.y, 1.0);
  float aa = 0.5 / dpr;

  float dist = sdRoundedBox(p, halfSize, radius);

  if (kind > 4.5) {
    // Hard SDF mask for stencil rounded-clip pass
    if (dist > 0.0) discard;
    fragColor = vec4(1.0);
    return;
  }

  if (kind > 3.5) {
    // Soft analytical drop shadow (param3 = blur sigma in logical px)
    float sigma = max(param3, 0.5);
    float coverage = 1.0 - smoothstep(-sigma, sigma * 1.5, dist);
    float alpha = vColor0.a * coverage * vExtra.z;
    if (alpha <= 0.0005) discard;
    fragColor = vec4(vColor0.rgb * alpha, alpha);
    return;
  }

  float outerCov = 1.0 - smoothstep(-aa, aa, dist);
  float coverage = outerCov;
  if (borderWidth > 0.0) {
    float bw = clamp(borderWidth, 0.0, maxR);
    vec2 innerHalf = max(halfSize - vec2(bw), vec2(0.0));
    if (innerHalf.x > 0.0 && innerHalf.y > 0.0) {
      float innerR = clamp(radius - bw, 0.0, min(innerHalf.x, innerHalf.y));
      float innerDist = sdRoundedBox(p, innerHalf, innerR);
      float innerCov = 1.0 - smoothstep(-aa, aa, innerDist);
      coverage = clamp(outerCov - innerCov, 0.0, 1.0);
    } else {
      coverage = outerCov;
    }
  }
  if (coverage <= 0.0005) discard;

  vec4 color = vColor0;
  if (kind > 1.5 && kind < 2.5) {
    // Linear gradient (contracts/spec/spec.ts GradDir): 0=ToTop, 1=ToBottom, 2=ToLeft, 3=ToRight
    vec2 uv = vLocalPos / max(vSize, vec2(1.0));
    float t = 1.0 - uv.y;
    if (param3 > 0.5 && param3 < 1.5) t = uv.y;
    else if (param3 > 1.5 && param3 < 2.5) t = 1.0 - uv.x;
    else if (param3 > 2.5) t = uv.x;
    color = evalGradient(t, vColor0, vColor1, vColor2, viaPos);
  } else if (kind > 2.5 && kind < 3.5) {
    // Radial gradient from box center
    vec2 norm = p / max(halfSize, vec2(1.0));
    float t = length(norm);
    color = evalGradient(t, vColor0, vColor1, vColor2, viaPos);
  }

  float finalAlpha = color.a * coverage * vExtra.z;
  if (finalAlpha <= 0.0005) discard;
  fragColor = vec4(color.rgb * finalAlpha, finalAlpha);
}
`;
  var GLSL_ATLAS_VERTEX = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 aRect;
layout(location = 2) in vec4 aUv;
layout(location = 3) in vec4 aTint;
layout(location = 4) in vec4 aFlags;

uniform vec2 uViewport;

out vec2 vUv;
out vec4 vTint;
out vec4 vFlags;

void main() {
  vec2 pos = aRect.xy + aCorner * aRect.zw;
  vUv = mix(aUv.xy, aUv.zw, aCorner);
  vTint = aTint;
  vFlags = aFlags;
  vec2 ndc = vec2(
    (pos.x / max(uViewport.x, 1.0)) * 2.0 - 1.0,
    1.0 - (pos.y / max(uViewport.y, 1.0)) * 2.0
  );
  gl_Position = vec4(ndc, 0.0, 1.0);
}
`;
  var GLSL_ATLAS_FRAGMENT = `#version 300 es
precision highp float;

uniform sampler2D uTexture;

in vec2 vUv;
in vec4 vTint;
in vec4 vFlags;

out vec4 fragColor;

void main() {
  vec2 uv = (vFlags.y > 0.5) ? fract(vUv) : clamp(vUv, 0.0, 1.0);
  vec4 texel = texture(uTexture, uv);
  if (vFlags.x > 0.5) {
    // Baked glyph atlas / alpha mask: coverage stored in alpha
    float cov = texel.a;
    float alpha = vTint.a * cov;
    if (alpha <= 0.0005) discard;
    fragColor = vec4(vTint.rgb * alpha, alpha);
  } else {
    vec4 outColor = texel * vTint;
    if (outColor.a <= 0.0005) discard;
    fragColor = vec4(outColor.rgb * outColor.a, outColor.a);
  }
}
`;
  var GLSL_PRESENTER_VERTEX = `#version 300 es
precision highp float;

out vec2 vUv;

void main() {
  // Fullscreen triangle (gl_VertexID 0, 1, 2)
  vec2 pos = vec2(
    (gl_VertexID == 1) ? 3.0 : -1.0,
    (gl_VertexID == 2) ? -3.0 : 1.0
  );
  vUv = vec2((pos.x + 1.0) * 0.5, (1.0 - pos.y) * 0.5);
  gl_Position = vec4(pos, 0.0, 1.0);
}
`;
  var GLSL_PRESENTER_FRAGMENT = `#version 300 es
precision highp float;

uniform sampler2D uFrame;
in vec2 vUv;
out vec4 fragColor;

void main() {
  fragColor = texture(uFrame, vUv);
}
`;
  var WGSL_SDF_SHADER = `
struct Uniforms {
  viewport: vec2<f32>,
  _pad: vec2<f32>,
};

@group(0) @binding(0) var<uniform> uGlobals: Uniforms;

struct VertexInput {
  @location(0) corner: vec2<f32>,
  @location(1) rect: vec4<f32>,
  @location(2) params: vec4<f32>,
  @location(3) color0: vec4<f32>,
  @location(4) color1: vec4<f32>,
  @location(5) color2: vec4<f32>,
  @location(6) extra: vec4<f32>,
};

struct VertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) localPos: vec2<f32>,
  @location(1) size: vec2<f32>,
  @location(2) params: vec4<f32>,
  @location(3) color0: vec4<f32>,
  @location(4) color1: vec4<f32>,
  @location(5) color2: vec4<f32>,
  @location(6) extra: vec4<f32>,
};

@vertex
fn vs_main(in: VertexInput) -> VertexOutput {
  let kind = in.params.z;
  let pad = select(1.0, in.params.w * 2.5 + 2.0, kind > 3.5 && kind < 4.5);
  let expandedSize = in.rect.zw + vec2<f32>(pad * 2.0, pad * 2.0);
  let pos = in.rect.xy - vec2<f32>(pad, pad) + in.corner * expandedSize;
  let ndc = vec2<f32>(
    (pos.x / max(uGlobals.viewport.x, 1.0)) * 2.0 - 1.0,
    1.0 - (pos.y / max(uGlobals.viewport.y, 1.0)) * 2.0
  );
  var out: VertexOutput;
  out.position = vec4<f32>(ndc, 0.0, 1.0);
  out.localPos = pos - in.rect.xy;
  out.size = in.rect.zw;
  out.params = in.params;
  out.color0 = in.color0;
  out.color1 = in.color1;
  out.color2 = in.color2;
  out.extra = in.extra;
  return out;
}

fn sdRoundedBox(p: vec2<f32>, b: vec2<f32>, r: f32) -> f32 {
  let q = abs(p) - b + vec2<f32>(r, r);
  return min(max(q.x, q.y), 0.0) + length(max(q, vec2<f32>(0.0, 0.0))) - r;
}

fn evalGradient(t: f32, c0: vec4<f32>, c1: vec4<f32>, c2: vec4<f32>, viaPos: f32) -> vec4<f32> {
  let clamped = clamp(t, 0.0, 1.0);
  if (viaPos > 0.0 && viaPos < 1.0) {
    if (clamped <= viaPos) {
      return mix(c0, c2, clamped / viaPos);
    }
    return mix(c2, c1, (clamped - viaPos) / (1.0 - viaPos));
  }
  return mix(c0, c1, clamped);
}

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
  let halfSize = in.size * 0.5;
  let p = in.localPos - halfSize;
  let maxR = min(halfSize.x, halfSize.y);
  let radius = clamp(in.params.x, 0.0, maxR);
  let borderWidth = in.params.y;
  let kind = in.params.z;
  let param3 = in.params.w;
  let viaPos = in.extra.x;
  let dpr = max(in.extra.y, 1.0);
  let aa = 0.5 / dpr;

  let dist = sdRoundedBox(p, halfSize, radius);

  if (kind > 4.5) {
    if (dist > 0.0) { discard; }
    return vec4<f32>(1.0, 1.0, 1.0, 1.0);
  }

  if (kind > 3.5) {
    let sigma = max(param3, 0.5);
    let coverage = 1.0 - smoothstep(-sigma, sigma * 1.5, dist);
    let alpha = in.color0.a * coverage * in.extra.z;
    if (alpha <= 0.0005) { discard; }
    return vec4<f32>(in.color0.rgb * alpha, alpha);
  }

  let outerCov = 1.0 - smoothstep(-aa, aa, dist);
  var coverage = outerCov;
  if (borderWidth > 0.0) {
    let bw = clamp(borderWidth, 0.0, maxR);
    let innerHalf = max(halfSize - vec2<f32>(bw, bw), vec2<f32>(0.0, 0.0));
    if (innerHalf.x > 0.0 && innerHalf.y > 0.0) {
      let innerR = clamp(radius - bw, 0.0, min(innerHalf.x, innerHalf.y));
      let innerDist = sdRoundedBox(p, innerHalf, innerR);
      let innerCov = 1.0 - smoothstep(-aa, aa, innerDist);
      coverage = clamp(outerCov - innerCov, 0.0, 1.0);
    } else {
      coverage = outerCov;
    }
  }
  if (coverage <= 0.0005) { discard; }

  var color = in.color0;
  if (kind > 1.5 && kind < 2.5) {
    // Linear gradient (contracts/spec/spec.ts GradDir): 0=ToTop, 1=ToBottom, 2=ToLeft, 3=ToRight
    let uv = in.localPos / max(in.size, vec2<f32>(1.0, 1.0));
    var t = 1.0 - uv.y;
    if (param3 > 0.5 && param3 < 1.5) { t = uv.y; }
    else if (param3 > 1.5 && param3 < 2.5) { t = 1.0 - uv.x; }
    else if (param3 > 2.5) { t = uv.x; }
    color = evalGradient(t, in.color0, in.color1, in.color2, viaPos);
  } else if (kind > 2.5 && kind < 3.5) {
    let norm = p / max(halfSize, vec2<f32>(1.0, 1.0));
    let t = length(norm);
    color = evalGradient(t, in.color0, in.color1, in.color2, viaPos);
  }

  let finalAlpha = color.a * coverage * in.extra.z;
  if (finalAlpha <= 0.0005) { discard; }
  return vec4<f32>(color.rgb * finalAlpha, finalAlpha);
}
`;
  var WGSL_ATLAS_SHADER = `
struct Uniforms {
  viewport: vec2<f32>,
  _pad: vec2<f32>,
};

@group(0) @binding(0) var<uniform> uGlobals: Uniforms;
@group(0) @binding(1) var uSampler: sampler;
@group(0) @binding(2) var uTexture: texture_2d<f32>;

struct VertexInput {
  @location(0) corner: vec2<f32>,
  @location(1) rect: vec4<f32>,
  @location(2) uvRect: vec4<f32>,
  @location(3) tint: vec4<f32>,
  @location(4) flags: vec4<f32>,
};

struct VertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) tint: vec4<f32>,
  @location(2) flags: vec4<f32>,
};

@vertex
fn vs_main(in: VertexInput) -> VertexOutput {
  let pos = in.rect.xy + in.corner * in.rect.zw;
  let ndc = vec2<f32>(
    (pos.x / max(uGlobals.viewport.x, 1.0)) * 2.0 - 1.0,
    1.0 - (pos.y / max(uGlobals.viewport.y, 1.0)) * 2.0
  );
  var out: VertexOutput;
  out.position = vec4<f32>(ndc, 0.0, 1.0);
  out.uv = mix(in.uvRect.xy, in.uvRect.zw, in.corner);
  out.tint = in.tint;
  out.flags = in.flags;
  return out;
}

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
  let uv = select(clamp(in.uv, vec2<f32>(0.0), vec2<f32>(1.0)), fract(in.uv), in.flags.y > 0.5);
  let texel = textureSample(uTexture, uSampler, uv);
  if (in.flags.x > 0.5) {
    let cov = texel.a;
    let alpha = in.tint.a * cov;
    if (alpha <= 0.0005) { discard; }
    return vec4<f32>(in.tint.rgb * alpha, alpha);
  }
  let outColor = texel * in.tint;
  if (outColor.a <= 0.0005) { discard; }
  return vec4<f32>(outColor.rgb * outColor.a, outColor.a);
}
`;
  var WGSL_PRESENTER_SHADER = `
@group(0) @binding(0) var uSampler: sampler;
@group(0) @binding(1) var uFrame: texture_2d<f32>;

struct VertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) vid: u32) -> VertexOutput {
  var pos = vec2<f32>(-1.0, 1.0);
  if (vid == 1u) { pos = vec2<f32>(3.0, 1.0); }
  else if (vid == 2u) { pos = vec2<f32>(-1.0, -3.0); }
  var out: VertexOutput;
  out.position = vec4<f32>(pos, 0.0, 1.0);
  out.uv = vec2<f32>((pos.x + 1.0) * 0.5, (1.0 - pos.y) * 0.5);
  return out;
}

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
  return textureSample(uFrame, uSampler, in.uv);
}
`;
  function smoothstep(edge0, edge1, x) {
    if (edge1 <= edge0)
      return x < edge0 ? 0 : 1;
    const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
  }
  function sdRoundedBox(px, py, bx, by, r) {
    const qx = Math.abs(px) - bx + r;
    const qy = Math.abs(py) - by + r;
    const maxQ = Math.max(qx, qy);
    const clampedX = Math.max(qx, 0);
    const clampedY = Math.max(qy, 0);
    return Math.min(maxQ, 0) + Math.hypot(clampedX, clampedY) - r;
  }
  function evalGradientColor(t, c0, c1, c2, viaPos) {
    const clamped = Math.max(0, Math.min(1, t));
    if (viaPos > 0 && viaPos < 1 && c2) {
      if (clamped <= viaPos) {
        const k2 = clamped / viaPos;
        return [
          c0[0] + (c2[0] - c0[0]) * k2,
          c0[1] + (c2[1] - c0[1]) * k2,
          c0[2] + (c2[2] - c0[2]) * k2,
          c0[3] + (c2[3] - c0[3]) * k2
        ];
      }
      const k = (clamped - viaPos) / (1 - viaPos);
      return [
        c2[0] + (c1[0] - c2[0]) * k,
        c2[1] + (c1[1] - c2[1]) * k,
        c2[2] + (c1[2] - c2[2]) * k,
        c2[3] + (c1[3] - c2[3]) * k
      ];
    }
    return [
      c0[0] + (c1[0] - c0[0]) * clamped,
      c0[1] + (c1[1] - c0[1]) * clamped,
      c0[2] + (c1[2] - c0[2]) * clamped,
      c0[3] + (c1[3] - c0[3]) * clamped
    ];
  }
  module.exports = {
    SDF_SHAPE_KIND,
    ATLAS_SAMPLE_MODE,
    SDF_INSTANCE_FLOATS,
    SDF_INSTANCE_BYTES,
    ATLAS_INSTANCE_FLOATS,
    ATLAS_INSTANCE_BYTES,
    GLSL_SDF_VERTEX,
    GLSL_SDF_FRAGMENT,
    GLSL_ATLAS_VERTEX,
    GLSL_ATLAS_FRAGMENT,
    GLSL_PRESENTER_VERTEX,
    GLSL_PRESENTER_FRAGMENT,
    WGSL_SDF_SHADER,
    WGSL_ATLAS_SHADER,
    WGSL_PRESENTER_SHADER,
    smoothstep,
    sdRoundedBox,
    evalGradientColor
  };
});

// targets/web/gpu_drawlist_decoder.js
var require_gpu_drawlist_decoder = __commonJS((exports, module) => {
  var { SDF_SHAPE_KIND, ATLAS_SAMPLE_MODE } = require_gpu_drawlist_shaders();
  var DRAW_LIST_VERSION = 6;
  var MAX_CLIP_DEPTH = 32;
  var DRAW_OP = Object.freeze({
    RECT: 1,
    GRAD_RECT: 2,
    GLYPH_RUN: 3,
    TEX_QUAD: 4,
    SCISSOR: 5,
    SCISSOR_POP: 6,
    TRI: 7,
    TEX_TRI: 8,
    TEXT_RUN: 9,
    SURFACE_QUAD: 10,
    MESH_LAYER_BEGIN: 11,
    MESH_MASK_BEGIN: 12,
    MESH_LAYER_RESTORE: 13,
    TEX_TRI_REPEAT: 14,
    TEX_TRI_FLOAT: 15,
    TEX_TRI_REPEAT_FLOAT: 16,
    ROUNDED_RECT: 17,
    ARC: 18,
    ROUNDED_GRADIENT: 19,
    VECTOR: 20,
    SHADOW_RECT: 21,
    RADIAL_GRADIENT: 22,
    ROUNDED_CLIP_PUSH: 23,
    ROUNDED_CLIP_POP: 24
  });
  var TEXT_RUN_FLAG_TRACKING = 1 << 16;
  var TEXT_RUN_FLAG_AFFINE = 1 << 17;
  var TEXT_RUN_FLAG_FONT_SIZE = 1 << 18;
  var TEXT_RUN_KNOWN_MASK = 65535 | TEXT_RUN_FLAG_TRACKING | TEXT_RUN_FLAG_AFFINE | TEXT_RUN_FLAG_FONT_SIZE;
  var _f32Buf = new ArrayBuffer(4);
  var _f32View = new Float32Array(_f32Buf);
  var _u32View = new Uint32Array(_f32Buf);
  function u32ToF32(bits) {
    _u32View[0] = bits >>> 0;
    return _f32View[0];
  }
  function f32ToU32(value) {
    _f32View[0] = value;
    return _u32View[0] >>> 0;
  }
  function i16FromU16(v) {
    const n = v & 65535;
    return n >= 32768 ? n - 65536 : n;
  }
  function unpackRect(xy, wh) {
    return {
      x: i16FromU16(xy & 65535),
      y: i16FromU16(xy >>> 16 & 65535),
      w: wh & 65535,
      h: wh >>> 16 & 65535
    };
  }
  function packXY(x, y) {
    const xi = Math.round(x) & 65535;
    const yi = Math.round(y) & 65535;
    return (yi << 16 | xi) >>> 0;
  }
  function packWH(w, h) {
    const wi = Math.max(0, Math.min(65535, Math.round(w))) & 65535;
    const hi = Math.max(0, Math.min(65535, Math.round(h))) & 65535;
    return (hi << 16 | wi) >>> 0;
  }
  function unpackPoint(xy) {
    return {
      x: i16FromU16(xy & 65535),
      y: i16FromU16(xy >>> 16 & 65535)
    };
  }
  function abgrToRgbaFloat(abgr) {
    const w = abgr >>> 0;
    return [
      (w & 255) / 255,
      (w >>> 8 & 255) / 255,
      (w >>> 16 & 255) / 255,
      (w >>> 24 & 255) / 255
    ];
  }
  function abgrToArgb(abgr) {
    const w = abgr >>> 0;
    const a = w >>> 24 & 255;
    const b = w >>> 16 & 255;
    const g = w >>> 8 & 255;
    const r = w & 255;
    return (a << 24 | r << 16 | g << 8 | b) >>> 0;
  }
  function rgbaToAbgr(r, g, b, a = 255) {
    return ((a & 255) << 24 | (b & 255) << 16 | (g & 255) << 8 | r & 255) >>> 0;
  }
  function intersectRect(a, b) {
    const x0 = Math.max(a.x, b.x);
    const y0 = Math.max(a.y, b.y);
    const x1 = Math.min(a.x + a.w, b.x + b.w);
    const y1 = Math.min(a.y + a.h, b.y + b.h);
    return {
      x: x0,
      y: y0,
      w: Math.max(0, x1 - x0),
      h: Math.max(0, y1 - y0)
    };
  }
  function clipsEqual(a, b) {
    return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
  }
  function roundedClipItemEqual(a, b) {
    return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h && a.radius === b.radius;
  }
  function roundedClipsEqual(a, b) {
    const aEmpty = !a || a.length === 0;
    const bEmpty = !b || b.length === 0;
    if (aEmpty && bEmpty)
      return true;
    if (aEmpty || bEmpty || a.length !== b.length)
      return false;
    for (let i = 0;i < a.length; i += 1) {
      if (!roundedClipItemEqual(a[i], b[i]))
        return false;
    }
    return true;
  }
  function decodeUtf8Words(words, startIdx, byteLen) {
    const raw = new Uint8Array(byteLen);
    let out = 0;
    const wordCount = Math.ceil(byteLen / 4);
    for (let i = 0;i < wordCount; i += 1) {
      const w = words[startIdx + i] >>> 0;
      if (out < byteLen)
        raw[out++] = w & 255;
      if (out < byteLen)
        raw[out++] = w >>> 8 & 255;
      if (out < byteLen)
        raw[out++] = w >>> 16 & 255;
      if (out < byteLen)
        raw[out++] = w >>> 24 & 255;
    }
    return new TextDecoder("utf-8", { fatal: false }).decode(raw);
  }
  function encodeUtf8Words(text) {
    const bytes = new TextEncoder().encode(String(text || ""));
    const wordCount = Math.ceil(bytes.length / 4);
    const words = new Uint32Array(wordCount);
    for (let i = 0;i < wordCount; i += 1) {
      const b0 = bytes[i * 4] || 0;
      const b1 = bytes[i * 4 + 1] || 0;
      const b2 = bytes[i * 4 + 2] || 0;
      const b3 = bytes[i * 4 + 3] || 0;
      words[i] = (b3 << 24 | b2 << 16 | b1 << 8 | b0) >>> 0;
    }
    return { byteLen: bytes.length, words };
  }
  function buildTextMaskKey({
    slot,
    scale = 1,
    align = 0,
    boxW = 0,
    fontSize = null,
    lineHeight = null,
    tracking = 0,
    text = ""
  } = {}) {
    const s = Math.max(1, Math.min(4, Math.round(Number(scale) || 1)));
    const a = Math.max(0, Math.min(2, Number(align) >>> 0));
    const bw = Number.isFinite(Number(boxW)) && Number(boxW) > 0 ? Math.round(Number(boxW) * 100) : 0;
    const fs = Number.isFinite(Number(fontSize)) && Number(fontSize) > 0 ? Math.round(Number(fontSize) * 100) : "slot";
    const lh = Number.isFinite(Number(lineHeight)) && Number(lineHeight) > 0 ? Math.round(Number(lineHeight) * 100) : "auto";
    const tr = Number.isFinite(Number(tracking)) ? Math.round(Number(tracking) * 100) : 0;
    const normalizedText = String(text || "").replace(/\r/g, "");
    return `${Number(slot) >>> 0}:${s}:${a}:${bw}:${fs}:${lh}:${tr}:${normalizedText}`;
  }
  function decodeDrawList(words, viewportWidth, viewportHeight, options = {}) {
    const src = words instanceof Uint32Array ? words : Uint32Array.from(words || []);
    const vw = Math.max(1, Math.floor(Number(viewportWidth) || 1));
    const vh = Math.max(1, Math.floor(Number(viewportHeight) || 1));
    const viewport = { x: 0, y: 0, w: vw, h: vh };
    const clipStack = [viewport];
    const roundedClipStack = [];
    const ops = [];
    let cursor = 0;
    const fail = (reason, opcode = null) => ({
      version: DRAW_LIST_VERSION,
      supported: false,
      fallbackReason: reason,
      unsupportedOpcode: opcode,
      ops,
      stats: { wordCount: src.length, decodedOps: ops.length }
    });
    while (cursor < src.length) {
      const op = src[cursor] >>> 0;
      const currentClip = clipStack[clipStack.length - 1];
      const currentRoundedClips = roundedClipStack.length ? roundedClipStack.slice() : null;
      const currentRoundedClip = currentRoundedClips ? currentRoundedClips[currentRoundedClips.length - 1] : null;
      switch (op) {
        case DRAW_OP.RECT: {
          if (cursor + 4 > src.length)
            return fail("RECT truncated", op);
          const rect = unpackRect(src[cursor + 1], src[cursor + 2]);
          const color = src[cursor + 3] >>> 0;
          cursor += 4;
          if (rect.w > 0 && rect.h > 0 && (color >>> 24 & 255) > 0 && currentClip.w > 0 && currentClip.h > 0) {
            ops.push({
              kind: "sdf",
              shapeKind: SDF_SHAPE_KIND.RECT,
              x: rect.x,
              y: rect.y,
              w: rect.w,
              h: rect.h,
              radius: 0,
              borderWidth: 0,
              param3: 0,
              color0: abgrToRgbaFloat(color),
              color1: [0, 0, 0, 0],
              color2: [0, 0, 0, 0],
              viaPos: -1,
              clip: currentClip,
              roundedClip: currentRoundedClip,
              roundedClips: currentRoundedClips
            });
          }
          break;
        }
        case DRAW_OP.GRAD_RECT: {
          if (cursor + 6 > src.length)
            return fail("GRAD_RECT truncated", op);
          const rect = unpackRect(src[cursor + 1], src[cursor + 2]);
          const from = src[cursor + 3] >>> 0;
          const to = src[cursor + 4] >>> 0;
          const direction = src[cursor + 5] >>> 0;
          cursor += 6;
          if (direction > 3)
            return fail(`GRAD_RECT unsupported direction ${direction}`, op);
          if (rect.w > 0 && rect.h > 0 && currentClip.w > 0 && currentClip.h > 0) {
            ops.push({
              kind: "sdf",
              shapeKind: SDF_SHAPE_KIND.LINEAR_GRADIENT,
              x: rect.x,
              y: rect.y,
              w: rect.w,
              h: rect.h,
              radius: 0,
              borderWidth: 0,
              param3: direction,
              color0: abgrToRgbaFloat(from),
              color1: abgrToRgbaFloat(to),
              color2: [0, 0, 0, 0],
              viaPos: -1,
              clip: currentClip,
              roundedClip: currentRoundedClip,
              roundedClips: currentRoundedClips
            });
          }
          break;
        }
        case DRAW_OP.GLYPH_RUN: {
          if (cursor + 3 > src.length)
            return fail("GLYPH_RUN truncated", op);
          const header = src[cursor + 1] >>> 0;
          const color = src[cursor + 2] >>> 0;
          if ((header & 65280) !== 0)
            return fail("GLYPH_RUN nonzero reserved bits", op);
          const fontSlot = header & 255;
          const count = header >>> 16 & 65535;
          const wordLen = 3 + count * 2;
          if (cursor + wordLen > src.length)
            return fail("GLYPH_RUN payload truncated", op);
          const glyphs = [];
          for (let i = 0;i < count; i += 1) {
            const xy = src[cursor + 3 + i * 2];
            const gidWord = src[cursor + 4 + i * 2] >>> 0;
            if ((gidWord & 4294901760) !== 0)
              return fail("GLYPH_RUN nonzero reserved gid bits", op);
            const pt = unpackPoint(xy);
            glyphs.push({ x: pt.x, y: pt.y, gid: gidWord & 65535 });
          }
          cursor += wordLen;
          if (count > 0 && (color >>> 24 & 255) > 0 && currentClip.w > 0 && currentClip.h > 0) {
            if (!options.allowBakedGlyphRuns) {
              return fail("GLYPH_RUN requires baked glyph atlas resolver", op);
            }
            ops.push({
              kind: "glyphRun",
              fontSlot,
              color: abgrToRgbaFloat(color),
              colorAbgr: color,
              glyphs,
              clip: currentClip,
              roundedClip: currentRoundedClip,
              roundedClips: currentRoundedClips
            });
          }
          break;
        }
        case DRAW_OP.TEX_QUAD: {
          if (cursor + 9 > src.length)
            return fail("TEX_QUAD truncated", op);
          const textureHandle = src[cursor + 1] | 0;
          const rect = unpackRect(src[cursor + 2], src[cursor + 3]);
          const u0 = u32ToF32(src[cursor + 4]);
          const v0 = u32ToF32(src[cursor + 5]);
          const u1 = u32ToF32(src[cursor + 6]);
          const v1 = u32ToF32(src[cursor + 7]);
          const tint = src[cursor + 8] >>> 0;
          cursor += 9;
          if (![u0, v0, u1, v1].every(Number.isFinite))
            return fail("TEX_QUAD non-finite UV", op);
          if (rect.w > 0 && rect.h > 0 && (tint >>> 24 & 255) > 0 && currentClip.w > 0 && currentClip.h > 0) {
            ops.push({
              kind: "atlas",
              textureHandle,
              sampleMode: ATLAS_SAMPLE_MODE.RGBA_TEXTURE,
              repeat: false,
              x: rect.x,
              y: rect.y,
              w: rect.w,
              h: rect.h,
              u0,
              v0,
              u1,
              v1,
              tint: abgrToRgbaFloat(tint),
              clip: currentClip,
              roundedClip: currentRoundedClip,
              roundedClips: currentRoundedClips
            });
          }
          break;
        }
        case DRAW_OP.SCISSOR: {
          if (cursor + 3 > src.length)
            return fail("SCISSOR truncated", op);
          if (clipStack.length >= MAX_CLIP_DEPTH)
            return fail("SCISSOR clip stack overflow", op);
          const rect = unpackRect(src[cursor + 1], src[cursor + 2]);
          cursor += 3;
          clipStack.push(intersectRect(currentClip, rect));
          break;
        }
        case DRAW_OP.SCISSOR_POP: {
          cursor += 1;
          if (clipStack.length <= 1)
            return fail("SCISSOR_POP underflow", op);
          clipStack.pop();
          break;
        }
        case DRAW_OP.TEXT_RUN: {
          if (cursor + 8 > src.length)
            return fail("TEXT_RUN truncated", op);
          const header = src[cursor + 1] >>> 0;
          if ((header & ~TEXT_RUN_KNOWN_MASK) !== 0)
            return fail("TEXT_RUN unknown header flag", op);
          const x = u32ToF32(src[cursor + 2]);
          const y = u32ToF32(src[cursor + 3]);
          const w = u32ToF32(src[cursor + 4]);
          const lineHeight = u32ToF32(src[cursor + 5]);
          const color = src[cursor + 6] >>> 0;
          const byteLen = src[cursor + 7] >>> 0;
          const hasTracking = (header & TEXT_RUN_FLAG_TRACKING) !== 0;
          const hasAffine = (header & TEXT_RUN_FLAG_AFFINE) !== 0;
          const hasFontSize = (header & TEXT_RUN_FLAG_FONT_SIZE) !== 0;
          let idx = cursor + 8;
          let tracking = 0;
          let affine = null;
          let fontSize = null;
          if (hasTracking) {
            if (idx + 1 > src.length)
              return fail("TEXT_RUN missing tracking", op);
            tracking = u32ToF32(src[idx++]);
            if (!Number.isFinite(tracking))
              return fail("TEXT_RUN non-finite tracking", op);
          }
          if (hasAffine) {
            if (idx + 4 > src.length)
              return fail("TEXT_RUN missing affine", op);
            affine = [u32ToF32(src[idx]), u32ToF32(src[idx + 1]), u32ToF32(src[idx + 2]), u32ToF32(src[idx + 3])];
            idx += 4;
            if (!affine.every(Number.isFinite))
              return fail("TEXT_RUN non-finite affine", op);
          }
          if (hasFontSize) {
            if (idx + 1 > src.length)
              return fail("TEXT_RUN missing fontSize", op);
            fontSize = u32ToF32(src[idx++]);
            if (!Number.isFinite(fontSize) || fontSize <= 0)
              return fail("TEXT_RUN invalid fontSize", op);
          }
          const payloadWords = Math.ceil(byteLen / 4);
          if (idx + payloadWords > src.length)
            return fail("TEXT_RUN payload truncated", op);
          const text = decodeUtf8Words(src, idx, byteLen);
          cursor = idx + payloadWords;
          if (text.length > 0 && (color >>> 24 & 255) > 0 && currentClip.w > 0 && currentClip.h > 0) {
            ops.push({
              kind: "textRun",
              fontSlot: header & 255,
              textAlign: Math.min(2, header >>> 8 & 255),
              x,
              y,
              w,
              lineHeight: Number.isFinite(lineHeight) && lineHeight > 0 ? lineHeight : null,
              color: abgrToRgbaFloat(color),
              colorAbgr: color,
              tracking,
              affine,
              fontSize,
              text,
              clip: currentClip,
              roundedClip: currentRoundedClip,
              roundedClips: currentRoundedClips
            });
          }
          break;
        }
        case DRAW_OP.ROUNDED_RECT: {
          if (cursor + 8 > src.length)
            return fail("ROUNDED_RECT truncated", op);
          const x = u32ToF32(src[cursor + 1]);
          const y = u32ToF32(src[cursor + 2]);
          const w = u32ToF32(src[cursor + 3]);
          const h = u32ToF32(src[cursor + 4]);
          const radius = u32ToF32(src[cursor + 5]);
          const borderWidth = u32ToF32(src[cursor + 6]);
          const color = src[cursor + 7] >>> 0;
          cursor += 8;
          if (![x, y, w, h, radius, borderWidth].every(Number.isFinite) || w < 0 || h < 0 || radius < 0 || borderWidth < 0) {
            return fail("ROUNDED_RECT invalid geometry", op);
          }
          if (w > 0 && h > 0 && (color >>> 24 & 255) > 0 && currentClip.w > 0 && currentClip.h > 0) {
            ops.push({
              kind: "sdf",
              shapeKind: SDF_SHAPE_KIND.ROUNDED_RECT,
              x,
              y,
              w,
              h,
              radius,
              borderWidth,
              param3: 0,
              color0: abgrToRgbaFloat(color),
              color1: [0, 0, 0, 0],
              color2: [0, 0, 0, 0],
              viaPos: -1,
              clip: currentClip,
              roundedClip: currentRoundedClip,
              roundedClips: currentRoundedClips
            });
          }
          break;
        }
        case DRAW_OP.ROUNDED_GRADIENT: {
          if (cursor + 11 > src.length)
            return fail("ROUNDED_GRADIENT truncated", op);
          const x = u32ToF32(src[cursor + 1]);
          const y = u32ToF32(src[cursor + 2]);
          const w = u32ToF32(src[cursor + 3]);
          const h = u32ToF32(src[cursor + 4]);
          const radius = u32ToF32(src[cursor + 5]);
          const from = src[cursor + 6] >>> 0;
          const to = src[cursor + 7] >>> 0;
          const direction = src[cursor + 8] >>> 0;
          const via = src[cursor + 9] >>> 0;
          const viaPosRaw = u32ToF32(src[cursor + 10]);
          cursor += 11;
          const hasVia = !Number.isNaN(viaPosRaw);
          if (![x, y, w, h, radius].every(Number.isFinite) || w <= 0 || h <= 0 || radius <= 0 || direction > 3) {
            return fail("ROUNDED_GRADIENT invalid geometry or direction", op);
          }
          if (hasVia && (!Number.isFinite(viaPosRaw) || viaPosRaw <= 0 || viaPosRaw >= 1)) {
            return fail("ROUNDED_GRADIENT invalid via stop", op);
          }
          if (currentClip.w > 0 && currentClip.h > 0) {
            ops.push({
              kind: "sdf",
              shapeKind: SDF_SHAPE_KIND.LINEAR_GRADIENT,
              x,
              y,
              w,
              h,
              radius,
              borderWidth: 0,
              param3: direction,
              color0: abgrToRgbaFloat(from),
              color1: abgrToRgbaFloat(to),
              color2: hasVia ? abgrToRgbaFloat(via) : [0, 0, 0, 0],
              viaPos: hasVia ? viaPosRaw : -1,
              clip: currentClip,
              roundedClip: currentRoundedClip,
              roundedClips: currentRoundedClips
            });
          }
          break;
        }
        case DRAW_OP.SHADOW_RECT: {
          if (cursor + 8 > src.length)
            return fail("SHADOW_RECT truncated", op);
          const x = u32ToF32(src[cursor + 1]);
          const y = u32ToF32(src[cursor + 2]);
          const w = u32ToF32(src[cursor + 3]);
          const h = u32ToF32(src[cursor + 4]);
          const radius = u32ToF32(src[cursor + 5]);
          const blurSigma = u32ToF32(src[cursor + 6]);
          const color = src[cursor + 7] >>> 0;
          cursor += 8;
          if (![x, y, w, h, radius, blurSigma].every(Number.isFinite) || w <= 0 || h <= 0 || radius < 0 || blurSigma < 0) {
            return fail("SHADOW_RECT invalid geometry", op);
          }
          if ((color >>> 24 & 255) > 0 && currentClip.w > 0 && currentClip.h > 0) {
            ops.push({
              kind: "sdf",
              shapeKind: SDF_SHAPE_KIND.SHADOW,
              x,
              y,
              w,
              h,
              radius,
              borderWidth: 0,
              param3: blurSigma,
              color0: abgrToRgbaFloat(color),
              color1: [0, 0, 0, 0],
              color2: [0, 0, 0, 0],
              viaPos: -1,
              clip: currentClip,
              roundedClip: currentRoundedClip,
              roundedClips: currentRoundedClips
            });
          }
          break;
        }
        case DRAW_OP.RADIAL_GRADIENT: {
          if (cursor + 10 > src.length)
            return fail("RADIAL_GRADIENT truncated", op);
          const x = u32ToF32(src[cursor + 1]);
          const y = u32ToF32(src[cursor + 2]);
          const w = u32ToF32(src[cursor + 3]);
          const h = u32ToF32(src[cursor + 4]);
          const radius = u32ToF32(src[cursor + 5]);
          const from = src[cursor + 6] >>> 0;
          const to = src[cursor + 7] >>> 0;
          const via = src[cursor + 8] >>> 0;
          const viaPosRaw = u32ToF32(src[cursor + 9]);
          cursor += 10;
          const hasVia = !Number.isNaN(viaPosRaw);
          if (![x, y, w, h, radius].every(Number.isFinite) || w <= 0 || h <= 0 || radius < 0) {
            return fail("RADIAL_GRADIENT invalid geometry", op);
          }
          if (hasVia && (!Number.isFinite(viaPosRaw) || viaPosRaw <= 0 || viaPosRaw >= 1)) {
            return fail("RADIAL_GRADIENT invalid via stop", op);
          }
          if (currentClip.w > 0 && currentClip.h > 0) {
            ops.push({
              kind: "sdf",
              shapeKind: SDF_SHAPE_KIND.RADIAL_GRADIENT,
              x,
              y,
              w,
              h,
              radius,
              borderWidth: 0,
              param3: 0,
              color0: abgrToRgbaFloat(from),
              color1: abgrToRgbaFloat(to),
              color2: hasVia ? abgrToRgbaFloat(via) : [0, 0, 0, 0],
              viaPos: hasVia ? viaPosRaw : -1,
              clip: currentClip,
              roundedClip: currentRoundedClip,
              roundedClips: currentRoundedClips
            });
          }
          break;
        }
        case DRAW_OP.ROUNDED_CLIP_PUSH: {
          if (cursor + 6 > src.length)
            return fail("ROUNDED_CLIP_PUSH truncated", op);
          if (roundedClipStack.length >= MAX_CLIP_DEPTH)
            return fail("ROUNDED_CLIP_PUSH stack overflow", op);
          const x = u32ToF32(src[cursor + 1]);
          const y = u32ToF32(src[cursor + 2]);
          const w = u32ToF32(src[cursor + 3]);
          const h = u32ToF32(src[cursor + 4]);
          const radius = u32ToF32(src[cursor + 5]);
          cursor += 6;
          if (![x, y, w, h, radius].every(Number.isFinite) || w < 0 || h < 0 || radius < 0) {
            return fail("ROUNDED_CLIP_PUSH invalid geometry", op);
          }
          roundedClipStack.push({ x, y, w, h, radius });
          break;
        }
        case DRAW_OP.ROUNDED_CLIP_POP: {
          cursor += 1;
          if (roundedClipStack.length === 0)
            return fail("ROUNDED_CLIP_POP underflow", op);
          roundedClipStack.pop();
          break;
        }
        case DRAW_OP.TRI:
        case DRAW_OP.TEX_TRI:
        case DRAW_OP.TEX_TRI_REPEAT:
        case DRAW_OP.TEX_TRI_FLOAT:
        case DRAW_OP.TEX_TRI_REPEAT_FLOAT:
        case DRAW_OP.SURFACE_QUAD:
        case DRAW_OP.MESH_LAYER_BEGIN:
        case DRAW_OP.MESH_MASK_BEGIN:
        case DRAW_OP.MESH_LAYER_RESTORE:
        case DRAW_OP.ARC:
        case DRAW_OP.VECTOR: {
          return fail(`DrawOp ${op} requires Stage 1 CPU+GPU Presenter fallback`, op);
        }
        default:
          return fail(`Unknown DrawOp ${op} requires Stage 1 CPU+GPU Presenter fallback`, op);
      }
    }
    if (clipStack.length !== 1 || roundedClipStack.length !== 0) {
      return fail(`Unbalanced clip stack at end of DrawList (scissor=${clipStack.length - 1}, rounded=${roundedClipStack.length})`, null);
    }
    return {
      version: DRAW_LIST_VERSION,
      supported: true,
      fallbackReason: null,
      unsupportedOpcode: null,
      ops,
      stats: {
        wordCount: src.length,
        decodedOps: ops.length
      }
    };
  }
  function compileDrawBatches(ops) {
    const batches = [];
    for (let i = 0;i < ops.length; i += 1) {
      const op = ops[i];
      const opRoundedClips = op.roundedClips || (op.roundedClip ? [op.roundedClip] : null);
      const opTopRoundedClip = opRoundedClips ? opRoundedClips[opRoundedClips.length - 1] : null;
      const prev = batches.length > 0 ? batches[batches.length - 1] : null;
      if (op.kind === "sdf") {
        if (prev && prev.type === "sdf" && clipsEqual(prev.clip, op.clip) && roundedClipsEqual(prev.roundedClips, opRoundedClips)) {
          prev.items.push(op);
        } else {
          batches.push({
            type: "sdf",
            clip: op.clip,
            roundedClip: opTopRoundedClip,
            roundedClips: opRoundedClips,
            items: [op]
          });
        }
      } else if (op.kind === "atlas") {
        if (prev && prev.type === "atlas" && prev.textureHandle === op.textureHandle && prev.sampleMode === op.sampleMode && prev.repeat === op.repeat && clipsEqual(prev.clip, op.clip) && roundedClipsEqual(prev.roundedClips, opRoundedClips)) {
          prev.items.push(op);
        } else {
          batches.push({
            type: "atlas",
            textureHandle: op.textureHandle,
            sampleMode: op.sampleMode,
            repeat: op.repeat,
            clip: op.clip,
            roundedClip: opTopRoundedClip,
            roundedClips: opRoundedClips,
            items: [op]
          });
        }
      } else if (op.kind === "glyphRun" || op.kind === "textRun") {
        batches.push({
          type: op.kind,
          clip: op.clip,
          roundedClip: opTopRoundedClip,
          roundedClips: opRoundedClips,
          items: [op]
        });
      }
    }
    return batches;
  }

  class DrawListBuilder {
    constructor() {
      this.words = [];
    }
    rect(x, y, w, h, abgr) {
      this.words.push(DRAW_OP.RECT, packXY(x, y), packWH(w, h), abgr >>> 0);
      return this;
    }
    gradRect(x, y, w, h, fromAbgr, toAbgr, direction = 0) {
      this.words.push(DRAW_OP.GRAD_RECT, packXY(x, y), packWH(w, h), fromAbgr >>> 0, toAbgr >>> 0, direction >>> 0);
      return this;
    }
    roundedRect(x, y, w, h, radius, borderWidth, abgr) {
      this.words.push(DRAW_OP.ROUNDED_RECT, f32ToU32(x), f32ToU32(y), f32ToU32(w), f32ToU32(h), f32ToU32(radius), f32ToU32(borderWidth), abgr >>> 0);
      return this;
    }
    roundedGradient(x, y, w, h, radius, fromAbgr, toAbgr, direction = 0, viaAbgr = 0, viaPos = Number.NaN) {
      this.words.push(DRAW_OP.ROUNDED_GRADIENT, f32ToU32(x), f32ToU32(y), f32ToU32(w), f32ToU32(h), f32ToU32(radius), fromAbgr >>> 0, toAbgr >>> 0, direction >>> 0, viaAbgr >>> 0, f32ToU32(viaPos));
      return this;
    }
    shadowRect(x, y, w, h, radius, blurSigma, abgr) {
      this.words.push(DRAW_OP.SHADOW_RECT, f32ToU32(x), f32ToU32(y), f32ToU32(w), f32ToU32(h), f32ToU32(radius), f32ToU32(blurSigma), abgr >>> 0);
      return this;
    }
    radialGradient(x, y, w, h, radius, fromAbgr, toAbgr, viaAbgr = 0, viaPos = Number.NaN) {
      this.words.push(DRAW_OP.RADIAL_GRADIENT, f32ToU32(x), f32ToU32(y), f32ToU32(w), f32ToU32(h), f32ToU32(radius), fromAbgr >>> 0, toAbgr >>> 0, viaAbgr >>> 0, f32ToU32(viaPos));
      return this;
    }
    texQuad(textureHandle, x, y, w, h, u0, v0, u1, v1, tintAbgr = 4294967295) {
      this.words.push(DRAW_OP.TEX_QUAD, textureHandle >>> 0, packXY(x, y), packWH(w, h), f32ToU32(u0), f32ToU32(v0), f32ToU32(u1), f32ToU32(v1), tintAbgr >>> 0);
      return this;
    }
    glyphRun(fontSlot, colorAbgr, glyphs) {
      const header = ((glyphs.length & 65535) << 16 | fontSlot & 255) >>> 0;
      this.words.push(DRAW_OP.GLYPH_RUN, header, colorAbgr >>> 0);
      for (const g of glyphs) {
        this.words.push(packXY(g.x, g.y), g.gid & 65535);
      }
      return this;
    }
    textRun(text, { x = 0, y = 0, w = 200, lineHeight = Number.NaN, colorAbgr = 4294967295, fontSlot = 2, textAlign = 0, tracking = 0, affine = null, fontSize = null } = {}) {
      let header = (fontSlot & 255 | (textAlign & 255) << 8) >>> 0;
      if (tracking !== 0)
        header |= TEXT_RUN_FLAG_TRACKING;
      if (Array.isArray(affine) && affine.length === 4)
        header |= TEXT_RUN_FLAG_AFFINE;
      if (Number.isFinite(fontSize) && fontSize > 0)
        header |= TEXT_RUN_FLAG_FONT_SIZE;
      const encoded = encodeUtf8Words(text);
      this.words.push(DRAW_OP.TEXT_RUN, header >>> 0, f32ToU32(x), f32ToU32(y), f32ToU32(w), f32ToU32(lineHeight), colorAbgr >>> 0, encoded.byteLen >>> 0);
      if (tracking !== 0)
        this.words.push(f32ToU32(tracking));
      if (Array.isArray(affine) && affine.length === 4) {
        for (let i = 0;i < 4; i += 1)
          this.words.push(f32ToU32(affine[i]));
      }
      if (Number.isFinite(fontSize) && fontSize > 0)
        this.words.push(f32ToU32(fontSize));
      for (let i = 0;i < encoded.words.length; i += 1)
        this.words.push(encoded.words[i]);
      return this;
    }
    scissor(x, y, w, h) {
      this.words.push(DRAW_OP.SCISSOR, packXY(x, y), packWH(w, h));
      return this;
    }
    scissorPop() {
      this.words.push(DRAW_OP.SCISSOR_POP);
      return this;
    }
    roundedClipPush(x, y, w, h, radius) {
      this.words.push(DRAW_OP.ROUNDED_CLIP_PUSH, f32ToU32(x), f32ToU32(y), f32ToU32(w), f32ToU32(h), f32ToU32(radius));
      return this;
    }
    roundedClipPop() {
      this.words.push(DRAW_OP.ROUNDED_CLIP_POP);
      return this;
    }
    vector(x, y, w, h, handle, tintAbgr = 4294967295, fitCode = 0) {
      this.words.push(DRAW_OP.VECTOR, f32ToU32(x), f32ToU32(y), f32ToU32(w), f32ToU32(h), handle >>> 0, tintAbgr >>> 0, fitCode >>> 0);
      return this;
    }
    build() {
      return Uint32Array.from(this.words);
    }
  }
  module.exports = {
    DRAW_LIST_VERSION,
    MAX_CLIP_DEPTH,
    DRAW_OP,
    TEXT_RUN_FLAG_TRACKING,
    TEXT_RUN_FLAG_AFFINE,
    TEXT_RUN_FLAG_FONT_SIZE,
    u32ToF32,
    f32ToU32,
    unpackRect,
    unpackPoint,
    packXY,
    packWH,
    abgrToRgbaFloat,
    abgrToArgb,
    rgbaToAbgr,
    intersectRect,
    roundedClipsEqual,
    buildTextMaskKey,
    decodeDrawList,
    compileDrawBatches,
    DrawListBuilder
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
  var buildTextMaskKey = null;
  try {
    ({ buildTextMaskKey } = require_gpu_drawlist_decoder());
  } catch (_) {
    buildTextMaskKey = null;
  }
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
        if (!af && this.gpuDrawListRenderer && typeof this.gpuDrawListRenderer.uploadTextMask === "function") {
          const rawLh = Number.isFinite(Number(run.lh)) && Number(run.lh) > 0 ? Number(run.lh) : null;
          const maskKey = typeof buildTextMaskKey === "function" ? buildTextMaskKey({
            slot,
            scale: s,
            align,
            boxW: hasBoxW ? Number(run.boxW) : 0,
            fontSize: explicitSize ? sizePx : null,
            lineHeight: rawLh,
            tracking,
            text
          }) : `${slot}:${s}:${align}:${hasBoxW ? Math.round(Number(run.boxW) * 100) : 0}:${explicitSize ? Math.round(sizePx * 100) : "slot"}:${rawLh ? Math.round(rawLh * 100) : "auto"}:${Math.round(tracking * 100)}:${text}`;
          if (!this._textMaskHandles)
            this._textMaskHandles = new Map;
          let texHandle = this._textMaskHandles.get(maskKey);
          if (texHandle === undefined) {
            this._textMaskHandleCounter = (this._textMaskHandleCounter || 1879048192) + 1;
            texHandle = this._textMaskHandleCounter;
            this._textMaskHandles.set(maskKey, texHandle);
          }
          if (!this._textMaskRevisions)
            this._textMaskRevisions = new Map;
          const rev = (this._textMaskRevisions.get(maskKey) || 0) + 1;
          this._textMaskRevisions.set(maskKey, rev);
          this.gpuDrawListRenderer.uploadTextMask(maskKey, texHandle, cropW, cropH, alpha, offsetX + cropX0, offsetY + cropY0, rev, s);
        }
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
  function readWasmDirtyRect(host) {
    if (typeof host.exports?.web_dirty_rect !== "function")
      return null;
    try {
      const raw = host.exports.web_dirty_rect(host.host);
      if (raw && typeof raw === "object" && Number.isFinite(Number(raw.x)) && Number.isFinite(Number(raw.y)) && Number.isFinite(Number(raw.width)) && Number.isFinite(Number(raw.height))) {
        return {
          x: Number(raw.x),
          y: Number(raw.y),
          width: Number(raw.width),
          height: Number(raw.height)
        };
      }
      if (raw === 0 && typeof host.exports.web_result_ptr === "function" && typeof host.exports.web_result_len === "function") {
        const ptr = host.exports.web_result_ptr(host.host);
        const len = host.exports.web_result_len(host.host);
        if (ptr && len > 0) {
          const decoded = decodeMessage(new Uint8Array(host.exports.memory.buffer, ptr, len));
          if (decoded && typeof decoded === "object" && Number.isFinite(Number(decoded.x)) && Number.isFinite(Number(decoded.y)) && Number.isFinite(Number(decoded.width)) && Number.isFinite(Number(decoded.height))) {
            return {
              x: Number(decoded.x),
              y: Number(decoded.y),
              width: Number(decoded.width),
              height: Number(decoded.height)
            };
          }
        }
      }
    } catch (_) {}
    return null;
  }
  function computeHostDirtyRect(host, view, pixelWidth, pixelHeight) {
    const currentHash = typeof host.exports?.web_draw_hash === "function" ? host.exports.web_draw_hash(host.host) : null;
    const hasSnapshot = Boolean(host.lastPresentedPixels && host.lastPresentedWidth === pixelWidth && host.lastPresentedHeight === pixelHeight);
    if (hasSnapshot && currentHash !== null && host.lastPresentedHash !== null && currentHash === host.lastPresentedHash) {
      return {
        dirtyRect: { x: 0, y: 0, width: 0, height: 0 },
        hash: currentHash
      };
    }
    const pixelCount = pixelWidth * pixelHeight;
    const currU32 = view.byteOffset % 4 === 0 ? new Uint32Array(view.buffer, view.byteOffset, pixelCount) : new Uint32Array(view.slice().buffer);
    if (!hasSnapshot) {
      host.lastPresentedPixels = new Uint32Array(currU32);
      host.lastPresentedWidth = pixelWidth;
      host.lastPresentedHeight = pixelHeight;
      return {
        dirtyRect: { x: 0, y: 0, width: pixelWidth, height: pixelHeight },
        hash: currentHash
      };
    }
    const prevU32 = host.lastPresentedPixels;
    let minX = pixelWidth;
    let minY = pixelHeight;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0;y < pixelHeight; y += 1) {
      const rowOffset = y * pixelWidth;
      for (let x = 0;x < pixelWidth; x += 1) {
        if (prevU32[rowOffset + x] !== currU32[rowOffset + x]) {
          if (x < minX)
            minX = x;
          if (x > maxX)
            maxX = x;
          if (y < minY)
            minY = y;
          if (y > maxY)
            maxY = y;
        }
      }
    }
    if (maxX < 0) {
      return {
        dirtyRect: { x: 0, y: 0, width: 0, height: 0 },
        hash: currentHash
      };
    }
    prevU32.set(currU32.subarray(minY * pixelWidth, (maxY + 1) * pixelWidth), minY * pixelWidth);
    return {
      dirtyRect: { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 },
      hash: currentHash
    };
  }
  function readWasmDrawListWords(host) {
    if (host.currentDrawListWords instanceof Uint32Array && host.currentDrawListWords.length > 0) {
      return host.currentDrawListWords;
    }
    const ex = host.exports;
    if (!ex || !host.host)
      return null;
    if (typeof ex.web_draw_list_words === "function") {
      try {
        const words = ex.web_draw_list_words(host.host);
        if (words instanceof Uint32Array && words.length > 0)
          return words;
      } catch (_) {}
    }
    const ptrFn = ex.web_drawlist_ptr || ex.web_draw_list_ptr;
    const lenFn = ex.web_drawlist_len || ex.web_draw_list_len;
    if (typeof ptrFn === "function" && typeof lenFn === "function" && ex.memory?.buffer) {
      try {
        const ptr = ptrFn(host.host) >>> 0;
        const wordCount = lenFn(host.host) >>> 0;
        if (ptr > 0 && wordCount > 0 && ptr + wordCount * 4 <= ex.memory.buffer.byteLength) {
          return new Uint32Array(ex.memory.buffer, ptr, wordCount);
        }
      } catch (_) {}
    }
    return null;
  }
  function syncHostGpuResources(host, renderer) {
    if (!renderer)
      return;
    const pak = host._pakGpuResources;
    const pakOnly = pak && pak.textures === host.gpuTextures && pak.atlases === host.bakedGlyphAtlases;
    if (pakOnly && pak.renderer === renderer)
      return;
    if (host.gpuTextures && typeof host.gpuTextures.forEach === "function") {
      host.gpuTextures.forEach((tex, handle) => {
        if (!tex || !tex.pixels)
          return;
        renderer.uploadTexture(handle, tex.width, tex.height, tex.pixels, {
          revision: tex.revision ?? 1,
          format: tex.format || "rgba8",
          repeat: tex.repeat === true,
          linear: tex.linear !== false
        });
      });
    }
    if (host.bakedGlyphAtlases && typeof host.bakedGlyphAtlases.forEach === "function") {
      host.bakedGlyphAtlases.forEach((atlas, slot) => {
        if (!atlas)
          return;
        if (atlas.pixels && atlas.textureHandle !== undefined) {
          renderer.uploadTexture(atlas.textureHandle, atlas.atlasWidth || atlas.width, atlas.atlasHeight || atlas.height, atlas.pixels, { revision: atlas.revision ?? 1, format: atlas.format || "alpha8" });
        }
        renderer.registerBakedGlyphAtlas(slot, atlas);
      });
    }
    if (pakOnly)
      pak.renderer = renderer;
  }
  var outboundAndSchedulerMethods = {
    draw() {
      if (this.headless) {
        this.system?.childFrame(this);
        return;
      }
      if (this.gpuDrawListRenderer && this.gpuDrawListRenderer.initialized && !this.system) {
        if (!this.exports)
          return;
        const pixelWidth = this.logicalWidth * this.scale;
        const pixelHeight = this.logicalHeight * this.scale;
        const expectedBytes = pixelWidth * pixelHeight * 4;
        const profile2 = this.frameProfiler?.active ? this.frameProfiler : undefined;
        syncHostGpuResources(this, this.gpuDrawListRenderer);
        const drawListWords = readWasmDrawListWords(this);
        const defaultClearColor = this.gpuDrawListRenderer.alpha ? [0, 0, 0, 0] : [0, 0, 0, 1];
        const result = this.gpuDrawListRenderer.renderFrame({
          drawListWords,
          clearColor: this.clearColor || defaultClearColor,
          fallbackWidth: pixelWidth,
          fallbackHeight: pixelHeight,
          renderFallback: () => {
            if (this._webPresentDeferred && typeof this.exports.web_present === "function") {
              const wpStart = profile2?.clock();
              this.check(this.exports.web_present(this.host), "PocketJS renderer failed to present DrawOps.");
              if (profile2)
                profile2.webPresent += profile2.clock() - wpStart;
              this._webPresentDeferred = false;
            }
            const pointer2 = this.exports.web_pixels?.(this.host);
            const length2 = this.exports.web_pixels_len?.(this.host);
            if (!pointer2 || length2 !== expectedBytes)
              return null;
            return {
              pixels: new Uint8Array(this.exports.memory.buffer, pointer2, length2),
              width: pixelWidth,
              height: pixelHeight
            };
          }
        });
        if (this._webPresentDeferred) {
          if (result?.path === "gpu-drawlist" && result?.ok && typeof this.exports.web_skip_present === "function") {
            this.check(this.exports.web_skip_present(this.host), "PocketJS renderer could not release the deferred software presentation.");
          }
          this._webPresentDeferred = false;
        }
        this.lastDrawPath = result?.path || null;
        if (profile2) {
          profile2.upload += result?.uploadMs ?? 0;
          profile2.pixelCount = pixelWidth * pixelHeight;
        }
        return;
      }
      if (this.presenter) {
        if (!this.exports)
          return;
        const pixelWidth = this.logicalWidth * this.scale;
        const pixelHeight = this.logicalHeight * this.scale;
        const expectedBytes = pixelWidth * pixelHeight * 4;
        const pointer2 = this.system ? this.system.composite() : this.exports.web_pixels(this.host);
        const length2 = this.system ? expectedBytes : this.exports.web_pixels_len(this.host);
        if (!pointer2 || length2 !== expectedBytes)
          return;
        const profile2 = this.frameProfiler?.active ? this.frameProfiler : undefined;
        const uploadStart2 = profile2?.clock();
        const view = new Uint8Array(this.exports.memory.buffer, pointer2, length2);
        let dirtyRect = this.pendingDirtyRect ?? undefined;
        this.pendingDirtyRect = null;
        let computedHash;
        if (dirtyRect === undefined && !this.system) {
          const wasmDirty = readWasmDirtyRect(this);
          if (wasmDirty) {
            dirtyRect = wasmDirty;
            this.invalidatePresentedSnapshot?.();
          } else {
            const diff = computeHostDirtyRect(this, view, pixelWidth, pixelHeight);
            dirtyRect = diff.dirtyRect;
            computedHash = diff.hash;
          }
        } else {
          this.invalidatePresentedSnapshot?.();
        }
        const presentResult = this.presenter.present(view, pixelWidth, pixelHeight, dirtyRect);
        if (presentResult && presentResult.skipped && presentResult.reason !== "empty_dirty_rect") {
          this.invalidatePresentedSnapshot?.();
        } else if (computedHash !== undefined) {
          this.lastPresentedHash = computedHash;
        }
        if (profile2) {
          profile2.upload += profile2.clock() - uploadStart2;
          profile2.pixelCount = pixelWidth * pixelHeight;
        }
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
      this.presenter = options.presenter || null;
      this.gpuDrawListRenderer = options.gpuDrawListRenderer || null;
      this.syncPakAssetsToHost = options.syncPakAssetsToHost;
      this.gpuTextures = options.gpuTextures || null;
      this.bakedGlyphAtlases = options.bakedGlyphAtlases || null;
      this.lastDrawPath = null;
      this._webPresentDeferred = false;
      this.pendingDirtyRect = null;
      this.lastPresentedPixels = null;
      this.lastPresentedWidth = 0;
      this.lastPresentedHeight = 0;
      this.lastPresentedHash = null;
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
      if (this.wx?.__pocketBrowserPreview !== true)
        return NATIVE_CANVAS_DIMENSION;
      const limit = Number(this.config?.maxBackingDimension);
      return this.config?.provider === "web" && Number.isFinite(limit) && limit >= 1 ? Math.min(BROWSER_CANVAS_DIMENSION, Math.floor(limit)) : BROWSER_CANVAS_DIMENSION;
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
      const safeW = Math.max(1, Math.floor(width));
      const safeH = Math.max(1, Math.floor(height));
      const explicit = Number(devicePixelRatio);
      const fallback = Number.isFinite(explicit) && explicit > 0 ? explicit : 1;
      const requested = this.config?.provider === "web" && fallback === explicit ? Math.min(4, Math.max(0.25, explicit)) : this.currentDevicePixelRatio(fallback);
      const maxBackingPixels = Number(this.config?.maxBackingPixels);
      const budgetScale = Number.isFinite(maxBackingPixels) && maxBackingPixels >= 1 ? Math.max(1, Math.floor(Math.sqrt(maxBackingPixels / (safeW * safeH)))) : 4;
      return Math.min(4, budgetScale, Math.max(1, Math.ceil(requested)), Math.floor(dimensionLimit / safeW), Math.floor(dimensionLimit / safeH));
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
      this.devicePixelRatio = Number.isFinite(Number(devicePixelRatio)) && Number(devicePixelRatio) > 0 ? Math.min(4, Math.max(0.25, Number(devicePixelRatio))) : this.currentDevicePixelRatio(1);
      const scale = this.pixelScale(this.logicalWidth, this.logicalHeight, this.devicePixelRatio);
      if (scale < 1)
        throw new Error(`PocketJS Canvas2D viewport exceeds the ${dimensionLimit}px surface limit.`);
      this.scale = scale;
      if (this.presenter && !this.presenter.initialized) {
        await this.presenter.init();
        if (this.disposed)
          return;
        if (this.presenter.context2d)
          this.context = this.presenter.context2d;
      }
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
        this.webNativeText = this.createWebNativeText(this.context || { canvas: this.canvas });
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
        if (this.gpuDrawListRenderer && typeof this.syncPakAssetsToHost === "function") {
          try {
            this.syncPakAssetsToHost(this, external.pak);
          } catch (_) {}
        }
      } else {
        this.check(this.exports.web_wechat_boot_index ? this.exports.web_wechat_boot_index(this.host, this.scale, this.config.index || 0) : this.exports.web_wechat_boot(this.host, this.scale), "PocketJS QuickJS guest did not boot.");
      }
      this.visible = !!this.isActive();
      this.reportViewport();
      if (!this.headless && typeof this.exports.web_present === "function") {
        this.syncTextMasks(this.scale, 0);
        this.syncTextMasks(this.scale, 1);
        if (this.gpuDrawListRenderer && this.gpuDrawListRenderer.initialized && !this.system) {
          this._webPresentDeferred = true;
          try {
            this.draw();
          } finally {
            this._webPresentDeferred = false;
          }
        } else {
          this.check(this.exports.web_present(this.host), "PocketJS renderer failed to present DrawOps.");
          this.draw();
        }
      } else {
        this.draw();
      }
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
    invalidatePresentedSnapshot() {
      this.lastPresentedPixels = null;
      this.lastPresentedWidth = 0;
      this.lastPresentedHeight = 0;
      this.lastPresentedHash = null;
    }
    configureCanvas() {
      if (this.headless)
        return;
      this.invalidatePresentedSnapshot();
      const width = this.logicalWidth * this.scale;
      const height = this.logicalHeight * this.scale;
      const dimensionLimit = this.canvasDimensionLimit();
      if (width > dimensionLimit || height > dimensionLimit)
        throw new Error(`PocketJS Canvas2D output exceeds the ${dimensionLimit}px surface limit.`);
      if (this.gpuDrawListRenderer && this.gpuDrawListRenderer.initialized) {
        this.gpuDrawListRenderer.resize(this.logicalWidth, this.logicalHeight, this.scale);
        if (this.gpuDrawListRenderer.presenter) {
          this.presenter = this.gpuDrawListRenderer.presenter;
          if (this.presenter.context2d)
            this.context = this.presenter.context2d;
        }
        this.directImageData = null;
        return;
      }
      if (this.presenter) {
        if (this.canvas.width !== width)
          this.canvas.width = width;
        if (this.canvas.height !== height)
          this.canvas.height = height;
        this.presenter.resize(width, height);
        if (this.presenter.context2d)
          this.context = this.presenter.context2d;
        this.directImageData = null;
        return;
      }
      if (this.canvas.width !== width)
        this.canvas.width = width;
      if (this.canvas.height !== height)
        this.canvas.height = height;
      if (this.imageData?.width !== width || this.imageData?.height !== height) {
        this.directImageData = null;
        this.imageData = this.context.createImageData(width, height);
      }
    }
    resize(width, height, devicePixelRatio) {
      if (!this.exports || this.disposed)
        return;
      const prevDpr = this.devicePixelRatio;
      const nextDpr = Number.isFinite(Number(devicePixelRatio)) && Number(devicePixelRatio) > 0 ? Math.min(4, Math.max(0.25, Number(devicePixelRatio))) : this.currentDevicePixelRatio(this.devicePixelRatio || this.scale || 1);
      const dprChanged = Math.abs(nextDpr - prevDpr) > 0.0001;
      const rawNextWidth = Math.max(1, Math.floor(Number(width) || this.width || this.logicalWidth || 1));
      const rawNextHeight = Math.max(1, Math.floor(Number(height) || this.height || this.logicalHeight || 1));
      let effectiveScale = this.scale || 1;
      let scaleChanged = false;
      if (typeof this.exports.web_resize_density === "function") {
        const candidateScale = this.pixelScale(rawNextWidth, rawNextHeight, nextDpr);
        if (candidateScale >= 1 && candidateScale !== effectiveScale) {
          effectiveScale = candidateScale;
          scaleChanged = true;
        }
      }
      const maxLogical = Math.max(1, Math.floor(this.canvasDimensionLimit() / effectiveScale));
      const nextWidth = Math.min(maxLogical, rawNextWidth);
      const nextHeight = Math.min(maxLogical, rawNextHeight);
      const sizeChanged = nextWidth !== this.logicalWidth || nextHeight !== this.logicalHeight;
      if (!sizeChanged && !dprChanged)
        return;
      if (scaleChanged) {
        this.check(this.exports.web_resize_density(this.host, nextWidth, nextHeight, effectiveScale), "PocketJS density resize failed.");
      } else if (sizeChanged) {
        const resizeFn = this.exports.web_resize_viewport || this.exports.web_resize;
        this.check(resizeFn.call(this.exports, this.host, nextWidth, nextHeight), "PocketJS viewport resize failed.");
      }
      this.devicePixelRatio = nextDpr;
      this.scale = effectiveScale;
      this.logicalWidth = nextWidth;
      this.width = nextWidth;
      this.logicalHeight = nextHeight;
      this.height = nextHeight;
      this.configureCanvas();
      this.stopScheduled();
      this.reportViewport();
      if (!this.headless && typeof this.exports.web_present === "function") {
        this.syncTextMasks(this.scale, 0);
        this.syncTextMasks(this.scale, 1);
        if (this.gpuDrawListRenderer && this.gpuDrawListRenderer.initialized && !this.system) {
          this._webPresentDeferred = true;
          try {
            this.draw();
          } finally {
            this._webPresentDeferred = false;
          }
        } else {
          this.check(this.exports.web_present(this.host), "PocketJS renderer failed to present DrawOps.");
          this.draw();
        }
      } else {
        this.draw();
      }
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
        if (meshPresented)
          this.invalidatePresentedSnapshot();
        if (profile) {
          profile.webPresent += profile.clock() - start;
          if (meshPresented)
            profile.pixelCount = this.canvas.width * this.canvas.height;
        }
      }
      if (!meshPresented) {
        if (typeof this.exports.web_missing_text_runs === "function") {
          const start = profile?.clock();
          this.syncTextMasks(this.scale, 0);
          this.syncTextMasks(this.scale, 1);
          if (profile)
            profile.text += profile.clock() - start;
        }
        if (this.gpuDrawListRenderer && this.gpuDrawListRenderer.initialized && !this.headless && !this.system) {
          this._webPresentDeferred = true;
          try {
            this.draw();
          } finally {
            this._webPresentDeferred = false;
          }
        } else {
          const start = profile?.clock();
          this.check(this.exports.web_present(this.host), "PocketJS renderer failed to present DrawOps.");
          if (profile)
            profile.webPresent += profile.clock() - start;
          this.draw();
        }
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
      this.invalidatePresentedSnapshot();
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
        const presenter = this.presenter;
        this.webMesh = null;
        this.presenter = null;
        this.webNativeText = null;
        try {
          webMesh?.dispose();
        } finally {
          try {
            presenter?.dispose?.();
          } finally {
            if (exports2 && host)
              exports2.web_destroy(host);
          }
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
        const presenterStats = host.presenter?.stats ? host.presenter.stats() : null;
        const gpuBackend = presenterStats?.backend ?? (host.context ? "canvas2d" : null);
        const drawListStats = host.gpuDrawListRenderer?.getStats ? host.gpuDrawListRenderer.getStats() : null;
        let hasDirectCanvasView = null;
        if (buffer) {
          const image = host.presenter?.directCanvasView?.() ?? host.directImageData;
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
          hasDirectCanvasView,
          ...gpuBackend ? { gpuBackend } : {},
          ...presenterStats ? { gpuPresenter: presenterStats } : {},
          ...host.gpuDrawListFallbackReason ? { gpuDrawListFallbackReason: host.gpuDrawListFallbackReason } : {},
          ...drawListStats ? { gpuDrawList: drawListStats, lastDrawPath: host.lastDrawPath ?? null } : {}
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
  async function captureCanvasScreenshot({ canvas, logicalWidth, logicalHeight, options = {}, onBeforeCapture = null }) {
    if (!canvas) {
      throw screenshotError("invalid_state", "Canvas surface is unavailable");
    }
    if (typeof onBeforeCapture === "function") {
      await onBeforeCapture();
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

// targets/web/gpu_options.js
var require_gpu_options = __commonJS((exports, module) => {
  var WEB_GPU_HOST_REVISION = "pocket-web-gpu-host-v1";
  var WEB_GPU_DRAW_LIST_EXPORTS = ["web_drawlist_ptr", "web_drawlist_len", "web_skip_present"];
  var BACKENDS = new Set(["auto", "webgpu", "webgl2", "canvas2d"]);
  function normalizeGpuBackend(value = "auto") {
    if (value === null || value === "")
      return "auto";
    const mode = typeof value === "string" ? value.trim().toLowerCase() : value;
    if (!BACKENDS.has(mode)) {
      throw new TypeError(`Unsupported gpuBackend "${String(value)}"; expected auto, webgpu, webgl2, or canvas2d`);
    }
    return mode;
  }
  function resolveGpuHostOptions({ gpuBackend = "auto", gpuDrawList = "auto", live2dGpuMesh = false, renderWorker = false }) {
    const requested = normalizeGpuBackend(gpuBackend);
    if (gpuDrawList !== "auto" && typeof gpuDrawList !== "boolean" && (!gpuDrawList || typeof gpuDrawList !== "object" || Array.isArray(gpuDrawList))) {
      throw new TypeError("gpuDrawList must be auto, a boolean, or an options object");
    }
    const automatic = gpuDrawList === "auto";
    const backend = live2dGpuMesh && requested === "auto" ? "canvas2d" : requested;
    const useDrawList = automatic ? backend !== "canvas2d" && !(live2dGpuMesh && !renderWorker) : gpuDrawList;
    const drawList = useDrawList ? { ...typeof gpuDrawList === "object" ? gpuDrawList : {}, backend: normalizeGpuBackend(gpuDrawList.backend ?? requested), required: !automatic } : false;
    if (drawList && (requested === "canvas2d" || drawList.backend === "canvas2d")) {
      throw new Error("gpuDrawList requires a GPU backend. Select auto, webgpu, or webgl2.");
    }
    if (live2dGpuMesh && !renderWorker && (drawList || requested !== "auto" && requested !== "canvas2d")) {
      throw new Error("The Live2D WebGL2 overlay requires a Canvas2D host. Set live2d.gpuMesh to false to select a general GPU backend.");
    }
    return { backend, drawList };
  }
  function verifyGpuDrawListExports(loaded, host, required) {
    const exports2 = (loaded.instance || loaded).exports;
    const missing = WEB_GPU_DRAW_LIST_EXPORTS.filter((name) => typeof exports2[name] !== "function");
    if (!missing.length)
      return;
    if (required)
      throw new Error(`GPU DrawList requires a matching Web engine (missing ${missing.join(", ")})`);
    host.gpuDrawListRenderer = null;
    host.gpuDrawListFallbackReason = "wasm-abi-unavailable";
  }
  module.exports = { verifyGpuDrawListExports, WEB_GPU_HOST_REVISION, WEB_GPU_DRAW_LIST_EXPORTS, normalizeGpuBackend, resolveGpuHostOptions };
});

// targets/web/gpu_presenter_common.js
var require_gpu_presenter_common = __commonJS((exports, module) => {
  var STATS_WINDOW_CAPACITY = 120;
  var GPU_USAGE_COPY_SRC = 1;
  var GPU_USAGE_COPY_DST = 2;
  var GPU_USAGE_TEXTURE_BINDING = 4;
  var GPU_USAGE_RENDER_ATTACHMENT = 16;
  var WEBGPU_PRESENT_WGSL = `
struct VertexOutput {
  @builtin(position) position: vec4<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) vertexIndex: u32) -> VertexOutput {
  let x = f32((vertexIndex << 1u) & 2u);
  let y = f32(vertexIndex & 2u);
  var out: VertexOutput;
  out.position = vec4<f32>(x * 2.0 - 1.0, 1.0 - y * 2.0, 0.0, 1.0);
  return out;
}

@group(0) @binding(0) var srcTexture: texture_2d<f32>;

@fragment
fn fs_main(@builtin(position) fragCoord: vec4<f32>) -> @location(0) vec4<f32> {
  let coord = vec2<i32>(i32(fragCoord.x), i32(fragCoord.y));
  let pixel = textureLoad(srcTexture, coord, 0);
  return vec4<f32>(pixel.rgb, 1.0);
}
`;
  var WEBGPU_PRESENT_ALPHA_WGSL = `
struct VertexOutput {
  @builtin(position) position: vec4<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) vertexIndex: u32) -> VertexOutput {
  let x = f32((vertexIndex << 1u) & 2u);
  let y = f32(vertexIndex & 2u);
  var out: VertexOutput;
  out.position = vec4<f32>(x * 2.0 - 1.0, 1.0 - y * 2.0, 0.0, 1.0);
  return out;
}

@group(0) @binding(0) var srcTexture: texture_2d<f32>;

@fragment
fn fs_main(@builtin(position) fragCoord: vec4<f32>) -> @location(0) vec4<f32> {
  let coord = vec2<i32>(i32(fragCoord.x), i32(fragCoord.y));
  let pixel = textureLoad(srcTexture, coord, 0);
  return vec4<f32>(pixel.rgb * pixel.a, pixel.a);
}
`;
  var WEBGL2_VERTEX_SHADER = `#version 300 es
void main() {
  vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}
`;
  var WEBGL2_FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_tex;
out vec4 fragColor;
void main() {
  ivec2 size = textureSize(u_tex, 0);
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  pixel.y = size.y - 1 - pixel.y;
  vec4 c = texelFetch(u_tex, pixel, 0);
  fragColor = vec4(c.rgb, 1.0);
}
`;
  var WEBGL2_FRAGMENT_ALPHA_SHADER = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_tex;
out vec4 fragColor;
void main() {
  ivec2 size = textureSize(u_tex, 0);
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  pixel.y = size.y - 1 - pixel.y;
  vec4 c = texelFetch(u_tex, pixel, 0);
  fragColor = c;
}
`;
  function defaultClock() {
    if (typeof globalThis.performance !== "undefined" && typeof globalThis.performance.now === "function") {
      return globalThis.performance.now();
    }
    return Date.now();
  }
  function normalizeDirtyRect(dirtyRect, width, height) {
    const safeW = Math.max(0, Math.floor(Number(width) || 0));
    const safeH = Math.max(0, Math.floor(Number(height) || 0));
    if (safeW <= 0 || safeH <= 0) {
      return { x: 0, y: 0, width: 0, height: 0, isFullFrame: false, empty: true };
    }
    if (dirtyRect === undefined || dirtyRect === null) {
      return { x: 0, y: 0, width: safeW, height: safeH, isFullFrame: true, empty: false };
    }
    if (typeof dirtyRect !== "object") {
      return { x: 0, y: 0, width: safeW, height: safeH, isFullFrame: true, empty: false };
    }
    const rx = Number(dirtyRect.x);
    const ry = Number(dirtyRect.y);
    const rw = Number(dirtyRect.width);
    const rh = Number(dirtyRect.height);
    if (!Number.isFinite(rx) || !Number.isFinite(ry) || !Number.isFinite(rw) || !Number.isFinite(rh)) {
      return { x: 0, y: 0, width: safeW, height: safeH, isFullFrame: true, empty: false };
    }
    if (rw <= 0 || rh <= 0) {
      return { x: 0, y: 0, width: 0, height: 0, isFullFrame: false, empty: true };
    }
    const x0 = Math.max(0, Math.min(safeW, Math.floor(rx)));
    const y0 = Math.max(0, Math.min(safeH, Math.floor(ry)));
    const x1 = Math.max(0, Math.min(safeW, Math.ceil(rx + rw)));
    const y1 = Math.max(0, Math.min(safeH, Math.ceil(ry + rh)));
    const cw = x1 - x0;
    const ch = y1 - y0;
    if (cw <= 0 || ch <= 0) {
      return { x: x0, y: y0, width: 0, height: 0, isFullFrame: false, empty: true };
    }
    return {
      x: x0,
      y: y0,
      width: cw,
      height: ch,
      isFullFrame: x0 === 0 && y0 === 0 && cw === safeW && ch === safeH,
      empty: false
    };
  }
  function summarizeWindow(samples, count) {
    if (count <= 0)
      return { mean: null, p95: null, last: null };
    let sum = 0;
    const sorted = new Array(count);
    for (let i = 0;i < count; i += 1) {
      const v = samples[i];
      sum += v;
      sorted[i] = v;
    }
    sorted.sort((a, b) => a - b);
    return {
      mean: sum / count,
      p95: sorted[Math.max(0, Math.ceil(count * 0.95) - 1)],
      last: samples[count - 1]
    };
  }
  function sliceRgbaSpan(rgbaBytes, width, rect) {
    const startByte = (rect.y * width + rect.x) * 4;
    const spanBytes = ((rect.height - 1) * width + rect.width) * 4;
    return new Uint8Array(rgbaBytes.buffer, rgbaBytes.byteOffset + startByte, spanBytes);
  }
  function compileGlShader(gl, type, source) {
    const shader = gl.createShader(type);
    if (!shader)
      throw new Error("WebGL2 shader allocation failed");
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (typeof gl.getShaderParameter === "function" && !gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = typeof gl.getShaderInfoLog === "function" ? gl.getShaderInfoLog(shader) : "shader compile error";
      gl.deleteShader?.(shader);
      throw new Error(`WebGL2 presenter shader compilation failed: ${log}`);
    }
    return shader;
  }
  function createGlProgram(gl, vertexSrc, fragmentSrc) {
    const vs = compileGlShader(gl, gl.VERTEX_SHADER, vertexSrc);
    const fs = compileGlShader(gl, gl.FRAGMENT_SHADER, fragmentSrc);
    const program = gl.createProgram();
    if (!program) {
      gl.deleteShader?.(vs);
      gl.deleteShader?.(fs);
      throw new Error("WebGL2 program allocation failed");
    }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader?.(vs);
    gl.deleteShader?.(fs);
    if (typeof gl.getProgramParameter === "function" && !gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const log = typeof gl.getProgramInfoLog === "function" ? gl.getProgramInfoLog(program) : "program link error";
      gl.deleteProgram?.(program);
      throw new Error(`WebGL2 presenter program link failed: ${log}`);
    }
    return program;
  }
  module.exports = {
    STATS_WINDOW_CAPACITY,
    GPU_USAGE_COPY_SRC,
    GPU_USAGE_COPY_DST,
    GPU_USAGE_TEXTURE_BINDING,
    GPU_USAGE_RENDER_ATTACHMENT,
    WEBGPU_PRESENT_WGSL,
    WEBGPU_PRESENT_ALPHA_WGSL,
    WEBGL2_VERTEX_SHADER,
    WEBGL2_FRAGMENT_SHADER,
    WEBGL2_FRAGMENT_ALPHA_SHADER,
    defaultClock,
    normalizeDirtyRect,
    summarizeWindow,
    sliceRgbaSpan,
    compileGlShader,
    createGlProgram
  };
});

// targets/web/gpu_presenter_attached.js
var require_gpu_presenter_attached = __commonJS((exports, module) => {
  var {
    STATS_WINDOW_CAPACITY,
    WEBGPU_PRESENT_WGSL,
    WEBGPU_PRESENT_ALPHA_WGSL,
    WEBGL2_VERTEX_SHADER,
    WEBGL2_FRAGMENT_SHADER,
    WEBGL2_FRAGMENT_ALPHA_SHADER,
    defaultClock,
    normalizeDirtyRect,
    summarizeWindow,
    createGlProgram
  } = require_gpu_presenter_common();

  class PocketGpuPresenter {
    constructor(options = {}) {
      this.backend = options.backend || "none";
      this.alpha = options.alpha === true;
      this.gl = options.gl || null;
      this.gpuDevice = options.gpuDevice || null;
      this.gpuContext = options.gpuContext || null;
      this.gpuFormat = options.gpuFormat || "bgra8unorm";
      this.canvas2d = options.canvas2d || null;
      this.clock = typeof options.clock === "function" ? options.clock : defaultClock;
      this.width = 0;
      this.height = 0;
      this.initialized = this.backend !== "none";
      this.disposed = false;
      this._needsFullUpload = true;
      this.glProgram = null;
      this.glTexture = null;
      this.glVao = null;
      this.glSamplerLoc = null;
      this.gpuPipeline = null;
      this.gpuTexture = null;
      this.gpuBindGroup = null;
      this.gpuBindGroupLayout = null;
      this.imageData = null;
      this._stats = {
        presentFrames: 0,
        uploadMsTotal: 0,
        lastUploadMs: 0,
        textureAllocations: 0,
        textureReleases: 0,
        activeTextures: 0,
        vramBytes: 0,
        presentCount: 0,
        skippedEmptyCount: 0,
        fullFrameCount: 0,
        dirtyRectCount: 0
      };
      this._uploadSamples = new Float64Array(STATS_WINDOW_CAPACITY);
      this._dirtyRatioSamples = new Float64Array(STATS_WINDOW_CAPACITY);
      this._sampleCursor = 0;
      this._sampleCount = 0;
      if (this.backend === "webgl2" && this.gl) {
        this._initWebGL2();
      } else if (this.backend === "webgpu" && this.gpuDevice) {
        this._initWebGPU();
      }
    }
    get context2d() {
      return this.canvas2d || null;
    }
    async init() {
      if (this.disposed)
        throw new Error("PocketGpuPresenter is disposed");
      this.initialized = this.backend !== "none";
      return this;
    }
    needsFullUpload() {
      return this._needsFullUpload;
    }
    _recordMetrics(uploadMs, dirtyRatio) {
      this._uploadSamples[this._sampleCursor] = uploadMs;
      this._dirtyRatioSamples[this._sampleCursor] = dirtyRatio;
      this._sampleCursor = (this._sampleCursor + 1) % STATS_WINDOW_CAPACITY;
      this._sampleCount = Math.min(this._sampleCount + 1, STATS_WINDOW_CAPACITY);
    }
    _orderedSamples(ring) {
      const out = new Float64Array(this._sampleCount);
      if (this._sampleCount < STATS_WINDOW_CAPACITY) {
        for (let i = 0;i < this._sampleCount; i += 1)
          out[i] = ring[i];
      } else {
        for (let i = 0;i < STATS_WINDOW_CAPACITY; i += 1) {
          out[i] = ring[(this._sampleCursor + i) % STATS_WINDOW_CAPACITY];
        }
      }
      return out;
    }
    _initWebGL2() {
      const gl = this.gl;
      this.glProgram = createGlProgram(gl, WEBGL2_VERTEX_SHADER, this.alpha ? WEBGL2_FRAGMENT_ALPHA_SHADER : WEBGL2_FRAGMENT_SHADER);
      this.glSamplerLoc = gl.getUniformLocation?.(this.glProgram, "u_tex") ?? null;
      if (typeof gl.createVertexArray === "function") {
        this.glVao = gl.createVertexArray();
      }
    }
    _initWebGPU() {
      const device = this.gpuDevice;
      const module2 = device.createShaderModule({
        code: this.alpha ? WEBGPU_PRESENT_ALPHA_WGSL : WEBGPU_PRESENT_WGSL
      });
      this.gpuPipeline = device.createRenderPipeline({
        layout: "auto",
        vertex: { module: module2, entryPoint: "vs_main" },
        fragment: {
          module: module2,
          entryPoint: "fs_main",
          targets: [{ format: this.gpuFormat }]
        },
        primitive: { topology: "triangle-list" }
      });
      this.gpuBindGroupLayout = this.gpuPipeline.getBindGroupLayout?.(0) || null;
    }
    _releaseTextures() {
      if (this.glTexture && this.gl) {
        this.gl.deleteTexture(this.glTexture);
        this.glTexture = null;
        this._stats.textureReleases += 1;
        this._stats.activeTextures = Math.max(0, this._stats.activeTextures - 1);
        this._stats.vramBytes = 0;
      }
      if (this.gpuTexture) {
        this.gpuTexture.destroy?.();
        this.gpuTexture = null;
        this.gpuBindGroup = null;
        this._stats.textureReleases += 1;
        this._stats.activeTextures = Math.max(0, this._stats.activeTextures - 1);
        this._stats.vramBytes = 0;
      }
      this.imageData = null;
      this.width = 0;
      this.height = 0;
      this._needsFullUpload = true;
    }
    resize(width, height) {
      if (this.disposed)
        return;
      const nextW = Math.max(1, Math.floor(Number(width) || 1));
      const nextH = Math.max(1, Math.floor(Number(height) || 1));
      if (nextW === this.width && nextH === this.height)
        return;
      this._releaseTextures();
      this.width = nextW;
      this.height = nextH;
      this._needsFullUpload = true;
    }
    _ensureWebGL2Texture(width, height) {
      const gl = this.gl;
      if (this.glTexture && this.width === width && this.height === height)
        return false;
      this._releaseTextures();
      this.width = width;
      this.height = height;
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8 ?? gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      this.glTexture = tex;
      this._stats.textureAllocations += 1;
      this._stats.activeTextures += 1;
      this._stats.vramBytes = width * height * 4;
      this._needsFullUpload = true;
      return true;
    }
    _ensureWebGPUTexture(width, height) {
      const device = this.gpuDevice;
      if (this.gpuTexture && this.width === width && this.height === height)
        return false;
      this._releaseTextures();
      this.width = width;
      this.height = height;
      const GPUTextureUsage = globalThis.GPUTextureUsage || { TEXTURE_BINDING: 4, COPY_DST: 2 };
      this.gpuTexture = device.createTexture({
        size: { width, height, depthOrArrayLayers: 1 },
        format: "rgba8unorm",
        usage: (GPUTextureUsage.TEXTURE_BINDING || 4) | (GPUTextureUsage.COPY_DST || 2)
      });
      this.gpuBindGroup = device.createBindGroup({
        layout: this.gpuBindGroupLayout || this.gpuPipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: this.gpuTexture.createView() }]
      });
      this._stats.textureAllocations += 1;
      this._stats.activeTextures += 1;
      this._stats.vramBytes = width * height * 4;
      this._needsFullUpload = true;
      return true;
    }
    presentRgba(pixels, width, height, targetWidth = width, targetHeight = height) {
      if (this.disposed)
        return { ok: false, backend: this.backend, uploadMs: 0 };
      const w = Math.max(1, Math.floor(Number(width) || 1));
      const h = Math.max(1, Math.floor(Number(height) || 1));
      const expectedLen = w * h * 4;
      if (!pixels || pixels.byteLength < expectedLen) {
        throw new Error(`PocketGpuPresenter expected ${expectedLen} RGBA bytes for ${w}x${h}`);
      }
      const bytes = pixels instanceof Uint8Array ? pixels.byteLength === expectedLen ? pixels : pixels.subarray(0, expectedLen) : new Uint8Array(pixels.buffer, pixels.byteOffset || 0, expectedLen);
      const t0 = this.clock();
      if (this.backend === "webgl2" && this.gl) {
        const gl = this.gl;
        this._ensureWebGL2Texture(w, h);
        gl.bindFramebuffer?.(gl.FRAMEBUFFER, null);
        gl.disable?.(gl.SCISSOR_TEST);
        gl.disable?.(gl.STENCIL_TEST);
        gl.disable?.(gl.BLEND);
        gl.viewport(0, 0, Math.max(1, Math.floor(targetWidth)), Math.max(1, Math.floor(targetHeight)));
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.glTexture);
        gl.pixelStorei?.(gl.UNPACK_ALIGNMENT, 4);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
        gl.useProgram(this.glProgram);
        gl.uniform1i?.(this.glSamplerLoc, 0);
        if (this.glVao)
          gl.bindVertexArray?.(this.glVao);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      } else if (this.backend === "webgpu" && this.gpuDevice && this.gpuContext) {
        const device = this.gpuDevice;
        this._ensureWebGPUTexture(w, h);
        device.queue.writeTexture({ texture: this.gpuTexture }, bytes, { bytesPerRow: w * 4, rowsPerImage: h }, { width: w, height: h, depthOrArrayLayers: 1 });
        const encoder = device.createCommandEncoder();
        const view = this.gpuContext.getCurrentTexture().createView();
        const pass = encoder.beginRenderPass({
          colorAttachments: [{
            view,
            clearValue: { r: 0, g: 0, b: 0, a: this.alpha ? 0 : 1 },
            loadOp: "clear",
            storeOp: "store"
          }]
        });
        pass.setPipeline(this.gpuPipeline);
        pass.setBindGroup(0, this.gpuBindGroup);
        pass.draw(3, 1, 0, 0);
        pass.end();
        device.queue.submit([encoder.finish()]);
      } else if (this.canvas2d) {
        if (!this.imageData || this.imageData.width !== w || this.imageData.height !== h) {
          this.imageData = this.canvas2d.createImageData(w, h);
          this.width = w;
          this.height = h;
        }
        this.imageData.data.set(bytes);
        this.canvas2d.putImageData(this.imageData, 0, 0);
      } else {
        return { ok: false, backend: "none", uploadMs: 0 };
      }
      const uploadMs = Math.max(0, this.clock() - t0);
      this._needsFullUpload = false;
      this._stats.presentFrames += 1;
      this._stats.lastUploadMs = uploadMs;
      this._stats.uploadMsTotal += uploadMs;
      return { ok: true, backend: this.backend, uploadMs, width: w, height: h };
    }
    present(rgbaBytes, frameWidth, frameHeight, dirtyRect) {
      if (this.disposed) {
        return { presented: false, skipped: true, reason: "disposed", backend: "none", dirtyAreaRatio: 0, uploadMs: 0 };
      }
      const safeW = Math.max(1, Math.floor(Number(frameWidth) || 0));
      const safeH = Math.max(1, Math.floor(Number(frameHeight) || 0));
      const requiredBytes = safeW * safeH * 4;
      if (!rgbaBytes || !rgbaBytes.buffer || rgbaBytes.byteLength < requiredBytes) {
        throw new RangeError(`present() requires at least ${requiredBytes} RGBA bytes for ${safeW}x${safeH}, got ${rgbaBytes?.byteLength ?? 0}`);
      }
      const normalized = normalizeDirtyRect(dirtyRect, safeW, safeH);
      const forceFull = this._needsFullUpload || safeW !== this.width || safeH !== this.height;
      const effective = forceFull ? { x: 0, y: 0, width: safeW, height: safeH, isFullFrame: true, empty: false } : normalized;
      if (effective.empty) {
        this._stats.skippedEmptyCount += 1;
        return {
          presented: false,
          skipped: true,
          reason: "empty_dirty_rect",
          backend: this.backend,
          dirtyRect: effective,
          dirtyAreaRatio: 0,
          uploadMs: 0
        };
      }
      const res = this.presentRgba(rgbaBytes, safeW, safeH, safeW, safeH);
      if (!res.ok) {
        return {
          presented: false,
          skipped: true,
          reason: "not_presented",
          backend: this.backend,
          dirtyRect: effective,
          dirtyAreaRatio: 0,
          uploadMs: res.uploadMs || 0
        };
      }
      const dirtyAreaRatio = effective.width * effective.height / (safeW * safeH);
      this._stats.presentCount += 1;
      if (effective.isFullFrame)
        this._stats.fullFrameCount += 1;
      else
        this._stats.dirtyRectCount += 1;
      this._recordMetrics(res.uploadMs, dirtyAreaRatio);
      return {
        presented: true,
        skipped: false,
        backend: this.backend,
        dirtyRect: effective,
        dirtyAreaRatio,
        uploadMs: res.uploadMs,
        zeroCopy: this.backend === "webgpu" || this.backend === "webgl2"
      };
    }
    redraw() {
      if (this.disposed || this._needsFullUpload)
        return false;
      if (this.backend === "webgl2" && this.gl && this.glTexture && this.width > 0 && this.height > 0) {
        const gl = this.gl;
        gl.bindFramebuffer?.(gl.FRAMEBUFFER, null);
        gl.disable?.(gl.SCISSOR_TEST);
        gl.disable?.(gl.STENCIL_TEST);
        gl.disable?.(gl.BLEND);
        gl.viewport(0, 0, this.width, this.height);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.glTexture);
        gl.useProgram(this.glProgram);
        gl.uniform1i?.(this.glSamplerLoc, 0);
        if (this.glVao)
          gl.bindVertexArray?.(this.glVao);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        return true;
      }
      if (this.backend === "webgpu" && this.gpuDevice && this.gpuContext && this.gpuTexture && this.gpuBindGroup) {
        const encoder = this.gpuDevice.createCommandEncoder();
        const view = this.gpuContext.getCurrentTexture().createView();
        const pass = encoder.beginRenderPass({
          colorAttachments: [{
            view,
            clearValue: { r: 0, g: 0, b: 0, a: this.alpha ? 0 : 1 },
            loadOp: "clear",
            storeOp: "store"
          }]
        });
        pass.setPipeline(this.gpuPipeline);
        pass.setBindGroup(0, this.gpuBindGroup);
        pass.draw(3, 1, 0, 0);
        pass.end();
        this.gpuDevice.queue.submit([encoder.finish()]);
        return true;
      }
      return Boolean(this.canvas2d);
    }
    stats() {
      const uploadSummary = summarizeWindow(this._orderedSamples(this._uploadSamples), this._sampleCount);
      const dirtySummary = summarizeWindow(this._orderedSamples(this._dirtyRatioSamples), this._sampleCount);
      return {
        backend: this.disposed ? "none" : this.backend,
        requestedBackend: this.backend,
        fallbackReason: null,
        contextLost: Boolean(this.gl?.isContextLost?.()),
        contextLossCount: 0,
        contextRestoreCount: 0,
        width: this.width,
        height: this.height,
        presentCount: this._stats.presentCount || this._stats.presentFrames,
        skippedEmptyCount: this._stats.skippedEmptyCount,
        fullFrameCount: this._stats.fullFrameCount,
        dirtyRectCount: this._stats.dirtyRectCount,
        uploadMs: uploadSummary,
        dirtyAreaRatio: {
          mean: dirtySummary.mean,
          last: dirtySummary.last
        },
        hasDirectCanvasView: false,
        disposed: this.disposed,
        presentFrames: this._stats.presentFrames,
        textureAllocations: this._stats.textureAllocations,
        textureReleases: this._stats.textureReleases,
        activeTextures: this._stats.activeTextures,
        vramBytes: this._stats.vramBytes
      };
    }
    getStats() {
      return {
        backend: this.backend,
        width: this.width,
        height: this.height,
        ...this._stats,
        meanUploadMs: this._stats.presentFrames > 0 ? this._stats.uploadMsTotal / this._stats.presentFrames : 0
      };
    }
    dispose() {
      if (this.disposed)
        return;
      this.disposed = true;
      this.initialized = false;
      this._releaseTextures();
      if (this.gl) {
        if (this.glVao)
          this.gl.deleteVertexArray?.(this.glVao);
        if (this.glProgram)
          this.gl.deleteProgram?.(this.glProgram);
      }
      this.glVao = null;
      this.glProgram = null;
      this.gpuPipeline = null;
      this.gpuBindGroupLayout = null;
      this.gl = null;
      this.gpuDevice = null;
      this.gpuContext = null;
      this.canvas2d = null;
    }
  }
  module.exports = { PocketGpuPresenter };
});

// targets/web/gpu_presenter.js
var require_gpu_presenter = __commonJS((exports, module) => {
  var { normalizeGpuBackend } = require_gpu_options();
  var { PocketGpuPresenter } = require_gpu_presenter_attached();
  var {
    STATS_WINDOW_CAPACITY,
    GPU_USAGE_COPY_SRC,
    GPU_USAGE_COPY_DST,
    GPU_USAGE_TEXTURE_BINDING,
    GPU_USAGE_RENDER_ATTACHMENT,
    WEBGPU_PRESENT_WGSL,
    WEBGPU_PRESENT_ALPHA_WGSL,
    WEBGL2_VERTEX_SHADER,
    WEBGL2_FRAGMENT_SHADER,
    WEBGL2_FRAGMENT_ALPHA_SHADER,
    defaultClock,
    normalizeDirtyRect,
    summarizeWindow,
    sliceRgbaSpan,
    compileGlShader,
    createGlProgram
  } = require_gpu_presenter_common();
  function backendFallbackChain(requestedBackend) {
    switch (requestedBackend) {
      case "canvas2d":
        return ["canvas2d"];
      case "webgl2":
        return ["webgl2", "canvas2d"];
      case "webgpu":
      case "auto":
      default:
        return ["webgpu", "webgl2", "canvas2d"];
    }
  }
  async function createWebGpuBackend({ canvas, navigator: nav, alpha, onLost, previousDevice = null, existingContext = null }) {
    const gpu = nav?.gpu;
    if (!gpu || typeof gpu.requestAdapter !== "function")
      return null;
    let adapter = null;
    let device = null;
    let context = null;
    try {
      adapter = await gpu.requestAdapter({ powerPreference: "high-performance" });
      if (!adapter || typeof adapter.requestDevice !== "function")
        return null;
      device = await adapter.requestDevice();
      if (!device)
        return null;
      if (previousDevice && device === previousDevice) {
        return null;
      }
      if (device.lost && typeof device.lost.then === "function") {
        const alreadyLost = await Promise.race([
          device.lost.then(() => true, () => true),
          Promise.resolve(false)
        ]);
        if (alreadyLost) {
          try {
            device.destroy?.();
          } catch (_) {}
          return null;
        }
      }
    } catch (_) {
      try {
        device?.destroy?.();
      } catch (__) {}
      return null;
    }
    const usage = globalThis.GPUTextureUsage || {};
    const COPY_SRC = usage.COPY_SRC ?? GPU_USAGE_COPY_SRC;
    const COPY_DST = usage.COPY_DST ?? GPU_USAGE_COPY_DST;
    const TEXTURE_BINDING = usage.TEXTURE_BINDING ?? GPU_USAGE_TEXTURE_BINDING;
    const RENDER_ATTACHMENT = usage.RENDER_ATTACHMENT ?? GPU_USAGE_RENDER_ATTACHMENT;
    const format = typeof gpu.getPreferredCanvasFormat === "function" ? gpu.getPreferredCanvasFormat() : "bgra8unorm";
    const alphaMode = alpha ? "premultiplied" : "opaque";
    const wgslCode = alpha ? WEBGPU_PRESENT_ALPHA_WGSL : WEBGPU_PRESENT_WGSL;
    let pipeline = null;
    try {
      const shaderModule = device.createShaderModule({ code: wgslCode });
      pipeline = device.createRenderPipeline({
        layout: "auto",
        vertex: { module: shaderModule, entryPoint: "vs_main" },
        fragment: {
          module: shaderModule,
          entryPoint: "fs_main",
          targets: [{ format }]
        },
        primitive: { topology: "triangle-list" }
      });
    } catch (_) {
      try {
        device.destroy?.();
      } catch (__) {}
      return null;
    }
    try {
      context = existingContext || canvas.getContext("webgpu");
      if (!context || typeof context.configure !== "function") {
        device.destroy?.();
        return null;
      }
    } catch (_) {
      try {
        device.destroy?.();
      } catch (__) {}
      return null;
    }
    let disposed = false;
    let lost = false;
    let texWidth = 0;
    let texHeight = 0;
    let srcTexture = null;
    let bindGroup = null;
    let needsFullUpload = true;
    let configured = false;
    if (device.lost && typeof device.lost.then === "function") {
      device.lost.then((info) => {
        if (disposed || lost)
          return;
        lost = true;
        onLost?.(info);
      }).catch(() => {
        if (disposed || lost)
          return;
        lost = true;
        onLost?.({ reason: "unknown", message: "WebGPU device lost" });
      });
    }
    function configureSurface(width, height) {
      if (canvas.width !== width)
        canvas.width = width;
      if (canvas.height !== height)
        canvas.height = height;
      context.configure({
        device,
        format,
        alphaMode,
        usage: RENDER_ATTACHMENT | COPY_SRC
      });
      configured = true;
    }
    function ensureResources(width, height) {
      if (srcTexture && texWidth === width && texHeight === height && configured)
        return;
      if (srcTexture) {
        try {
          srcTexture.destroy?.();
        } catch (_) {}
        srcTexture = null;
        bindGroup = null;
      }
      configureSurface(width, height);
      srcTexture = device.createTexture({
        size: [width, height, 1],
        format: "rgba8unorm",
        usage: TEXTURE_BINDING | COPY_DST
      });
      bindGroup = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: srcTexture.createView() }]
      });
      texWidth = width;
      texHeight = height;
      needsFullUpload = true;
    }
    function renderCurrentTexture() {
      if (disposed || lost || !srcTexture || !bindGroup || !configured)
        return false;
      const currentTexture = context.getCurrentTexture();
      const view = currentTexture.createView();
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginRenderPass({
        colorAttachments: [{
          view,
          loadOp: "clear",
          storeOp: "store",
          clearValue: { r: 0, g: 0, b: 0, a: alpha ? 0 : 1 }
        }]
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup);
      pass.draw(3, 1, 0, 0);
      pass.end();
      device.queue.submit([encoder.finish()]);
      return true;
    }
    return {
      name: "webgpu",
      context2d: null,
      isLost: () => lost,
      needsFullUpload: () => needsFullUpload,
      getDevice: () => device,
      getContext: () => context,
      resize(width, height) {
        if (disposed || lost)
          return;
        ensureResources(width, height);
      },
      present(rgbaBytes, width, height, rect) {
        if (disposed || lost)
          return { presented: false, skipped: true, reason: "device_lost" };
        ensureResources(width, height);
        const effectiveRect = needsFullUpload ? { x: 0, y: 0, width, height, isFullFrame: true, empty: false } : rect;
        const dataView = sliceRgbaSpan(rgbaBytes, width, effectiveRect);
        device.queue.writeTexture({ texture: srcTexture, origin: { x: effectiveRect.x, y: effectiveRect.y, z: 0 } }, dataView, { offset: 0, bytesPerRow: width * 4, rowsPerImage: effectiveRect.height }, { width: effectiveRect.width, height: effectiveRect.height, depthOrArrayLayers: 1 });
        renderCurrentTexture();
        needsFullUpload = false;
        return { presented: true, skipped: false, effectiveRect };
      },
      redraw() {
        if (disposed || lost || needsFullUpload)
          return false;
        return renderCurrentTexture();
      },
      dispose(opts = {}) {
        if (disposed)
          return;
        disposed = true;
        try {
          srcTexture?.destroy?.();
        } catch (_) {}
        srcTexture = null;
        bindGroup = null;
        configured = false;
        if (!opts.keepContext) {
          try {
            context?.unconfigure?.();
          } catch (_) {}
        }
        try {
          device?.destroy?.();
        } catch (_) {}
        context = null;
        device = null;
        pipeline = null;
        adapter = null;
      }
    };
  }
  function createWebGl2Backend({ canvas, alpha, desynchronized, onContextLost, onContextRestored }) {
    let gl = null;
    try {
      gl = canvas.getContext("webgl2", {
        alpha: Boolean(alpha),
        antialias: false,
        desynchronized: desynchronized !== false,
        powerPreference: "high-performance",
        depth: false,
        stencil: false,
        premultipliedAlpha: false,
        preserveDrawingBuffer: false
      });
    } catch (_) {
      gl = null;
    }
    if (!gl || typeof gl.texSubImage2D !== "function" || typeof gl.createProgram !== "function") {
      return null;
    }
    let disposed = false;
    let contextLost = false;
    let program = null;
    let texLocation = null;
    let vao = null;
    let texture = null;
    let pbos = [null, null];
    let pboSizes = [0, 0];
    let pboIndex = 0;
    let texWidth = 0;
    let texHeight = 0;
    let needsFullUpload = true;
    function initResources() {
      program = createGlProgram(gl, WEBGL2_VERTEX_SHADER, alpha ? WEBGL2_FRAGMENT_ALPHA_SHADER : WEBGL2_FRAGMENT_SHADER);
      texLocation = gl.getUniformLocation?.(program, "u_tex") ?? null;
      vao = typeof gl.createVertexArray === "function" ? gl.createVertexArray() : null;
      texture = gl.createTexture();
      if (!texture)
        throw new Error("Failed to allocate WebGL2 texture");
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      pbos = [gl.createBuffer(), gl.createBuffer()];
      if (!pbos[0] || !pbos[1])
        throw new Error("Failed to allocate WebGL2 double-buffered PBOs");
      pboSizes = [0, 0];
      pboIndex = 0;
      texWidth = 0;
      texHeight = 0;
      needsFullUpload = true;
    }
    function releaseResources() {
      if (!gl)
        return;
      try {
        if (pbos[0])
          gl.deleteBuffer?.(pbos[0]);
      } catch (_) {}
      try {
        if (pbos[1])
          gl.deleteBuffer?.(pbos[1]);
      } catch (_) {}
      try {
        if (texture)
          gl.deleteTexture?.(texture);
      } catch (_) {}
      try {
        if (vao)
          gl.deleteVertexArray?.(vao);
      } catch (_) {}
      try {
        if (program)
          gl.deleteProgram?.(program);
      } catch (_) {}
      pbos = [null, null];
      pboSizes = [0, 0];
      texture = null;
      vao = null;
      program = null;
      texLocation = null;
      texWidth = 0;
      texHeight = 0;
      needsFullUpload = true;
    }
    try {
      initResources();
    } catch (_) {
      releaseResources();
      return null;
    }
    const handleContextLost = (event) => {
      event?.preventDefault?.();
      if (disposed)
        return;
      contextLost = true;
      program = null;
      texLocation = null;
      vao = null;
      texture = null;
      pbos = [null, null];
      pboSizes = [0, 0];
      texWidth = 0;
      texHeight = 0;
      needsFullUpload = true;
      onContextLost?.(event);
    };
    const handleContextRestored = (event) => {
      if (disposed)
        return;
      try {
        initResources();
        contextLost = false;
        onContextRestored?.(event);
      } catch (_) {
        contextLost = true;
      }
    };
    canvas.addEventListener?.("webglcontextlost", handleContextLost, false);
    canvas.addEventListener?.("webglcontextrestored", handleContextRestored, false);
    function ensureTexture(width, height) {
      if (canvas.width !== width)
        canvas.width = width;
      if (canvas.height !== height)
        canvas.height = height;
      if (texWidth === width && texHeight === height && texture)
        return;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      texWidth = width;
      texHeight = height;
      needsFullUpload = true;
    }
    function drawQuad(width, height) {
      gl.viewport(0, 0, width, height);
      gl.disable?.(gl.BLEND);
      gl.disable?.(gl.DITHER);
      gl.useProgram(program);
      if (vao && typeof gl.bindVertexArray === "function")
        gl.bindVertexArray(vao);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      if (texLocation !== null && typeof gl.uniform1i === "function")
        gl.uniform1i(texLocation, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    return {
      name: "webgl2",
      context2d: null,
      isLost: () => contextLost || Boolean(gl?.isContextLost?.()),
      needsFullUpload: () => needsFullUpload,
      resize(width, height) {
        if (disposed || contextLost || gl?.isContextLost?.()) {
          if (canvas.width !== width)
            canvas.width = width;
          if (canvas.height !== height)
            canvas.height = height;
          needsFullUpload = true;
          return;
        }
        ensureTexture(width, height);
      },
      present(rgbaBytes, width, height, rect) {
        if (disposed || contextLost || gl?.isContextLost?.()) {
          return { presented: false, skipped: true, reason: "context_lost" };
        }
        ensureTexture(width, height);
        const effectiveRect = needsFullUpload ? { x: 0, y: 0, width, height, isFullFrame: true, empty: false } : rect;
        const view = sliceRgbaSpan(rgbaBytes, width, effectiveRect);
        const spanBytes = view.byteLength;
        const slot = pboIndex;
        pboIndex = pboIndex + 1 & 1;
        const pbo = pbos[slot];
        gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, pbo);
        if (pboSizes[slot] < spanBytes) {
          gl.bufferData(gl.PIXEL_UNPACK_BUFFER, spanBytes, gl.STREAM_DRAW);
          pboSizes[slot] = spanBytes;
        }
        gl.bufferSubData(gl.PIXEL_UNPACK_BUFFER, 0, view);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
        if (gl.UNPACK_FLIP_Y_WEBGL !== undefined)
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
        if (gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL !== undefined)
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
        const needsRowLength = effectiveRect.width !== width;
        if (gl.UNPACK_ROW_LENGTH !== undefined) {
          gl.pixelStorei(gl.UNPACK_ROW_LENGTH, needsRowLength ? width : 0);
        }
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, effectiveRect.x, effectiveRect.y, effectiveRect.width, effectiveRect.height, gl.RGBA, gl.UNSIGNED_BYTE, 0);
        if (needsRowLength && gl.UNPACK_ROW_LENGTH !== undefined) {
          gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
        }
        gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
        drawQuad(width, height);
        needsFullUpload = false;
        return { presented: true, skipped: false, effectiveRect };
      },
      redraw() {
        if (disposed || contextLost || gl?.isContextLost?.() || needsFullUpload || !texture || texWidth <= 0 || texHeight <= 0) {
          return false;
        }
        drawQuad(texWidth, texHeight);
        return true;
      },
      dispose() {
        if (disposed)
          return;
        disposed = true;
        canvas.removeEventListener?.("webglcontextlost", handleContextLost, false);
        canvas.removeEventListener?.("webglcontextrestored", handleContextRestored, false);
        releaseResources();
        gl = null;
      }
    };
  }
  function createCanvas2dBackend({ canvas, alpha, desynchronized, browserImageData }) {
    let ctx = null;
    try {
      ctx = canvas.getContext("2d", {
        alpha: Boolean(alpha),
        desynchronized: desynchronized !== false
      });
    } catch (_) {
      ctx = null;
    }
    if (!ctx) {
      try {
        ctx = canvas.getContext("2d");
      } catch (_) {
        ctx = null;
      }
    }
    if (!ctx)
      return null;
    let disposed = false;
    let imageData = null;
    let directImageData = null;
    let directCtor = browserImageData;
    let texWidth = 0;
    let texHeight = 0;
    let needsFullUpload = true;
    function ensureImageData(width, height) {
      if (canvas.width !== width)
        canvas.width = width;
      if (canvas.height !== height)
        canvas.height = height;
      if (imageData && texWidth === width && texHeight === height)
        return;
      directImageData = null;
      imageData = typeof ctx.createImageData === "function" ? ctx.createImageData(width, height) : null;
      texWidth = width;
      texHeight = height;
      needsFullUpload = true;
    }
    function tryDirectImageData(rgbaBytes, width, height) {
      if (!directCtor || !(rgbaBytes.buffer instanceof ArrayBuffer)) {
        directImageData = null;
        return null;
      }
      const expectedBytes = width * height * 4;
      const current = directImageData;
      if (current && current.data.buffer === rgbaBytes.buffer && current.data.byteOffset === rgbaBytes.byteOffset && current.data.byteLength === expectedBytes && current.width === width && current.height === height) {
        return current;
      }
      directImageData = null;
      try {
        const clamped = new Uint8ClampedArray(rgbaBytes.buffer, rgbaBytes.byteOffset, expectedBytes);
        const candidate = new directCtor(clamped, width, height);
        if (candidate.data === clamped && candidate.width === width && candidate.height === height && (!imageData || candidate.colorSpace === imageData.colorSpace)) {
          directImageData = candidate;
          return candidate;
        }
      } catch (_) {}
      directCtor = null;
      return null;
    }
    function putRect(targetImageData, rect) {
      if (rect.isFullFrame) {
        ctx.putImageData(targetImageData, 0, 0);
      } else {
        ctx.putImageData(targetImageData, 0, 0, rect.x, rect.y, rect.width, rect.height);
      }
    }
    return {
      name: "canvas2d",
      context2d: ctx,
      isLost: () => false,
      needsFullUpload: () => needsFullUpload,
      directCanvasView: () => directImageData,
      resize(width, height) {
        if (disposed)
          return;
        ensureImageData(width, height);
      },
      present(rgbaBytes, width, height, rect) {
        if (disposed || typeof ctx.putImageData !== "function") {
          return { presented: false, skipped: true, reason: "unavailable" };
        }
        ensureImageData(width, height);
        const effectiveRect = needsFullUpload ? { x: 0, y: 0, width, height, isFullFrame: true, empty: false } : rect;
        const direct = tryDirectImageData(rgbaBytes, width, height);
        if (direct) {
          try {
            putRect(direct, effectiveRect);
            needsFullUpload = false;
            return { presented: true, skipped: false, effectiveRect, zeroCopy: true };
          } catch (_) {
            directImageData = null;
            directCtor = null;
          }
        }
        if (!imageData) {
          return { presented: false, skipped: true, reason: "no_image_data" };
        }
        const expectedBytes = width * height * 4;
        const src = new Uint8ClampedArray(rgbaBytes.buffer, rgbaBytes.byteOffset, expectedBytes);
        if (effectiveRect.isFullFrame) {
          imageData.data.set(src);
        } else {
          const dst = imageData.data;
          const rowStride = width * 4;
          const copyWidth = effectiveRect.width * 4;
          for (let row = 0;row < effectiveRect.height; row += 1) {
            const offset = (effectiveRect.y + row) * rowStride + effectiveRect.x * 4;
            dst.set(src.subarray(offset, offset + copyWidth), offset);
          }
        }
        putRect(imageData, effectiveRect);
        needsFullUpload = false;
        return { presented: true, skipped: false, effectiveRect, zeroCopy: false };
      },
      redraw() {
        return !disposed && !needsFullUpload;
      },
      dispose() {
        if (disposed)
          return;
        disposed = true;
        directImageData = null;
        imageData = null;
        ctx = null;
      }
    };
  }
  function createGpuPresenter(options = {}) {
    const canvas = options.canvas;
    if (!canvas || typeof canvas.getContext !== "function") {
      throw new TypeError("createGpuPresenter requires a canvas with getContext()");
    }
    const requestedBackend = normalizeGpuBackend(options.gpuBackend);
    const alpha = options.alpha === true;
    const desynchronized = options.desynchronized !== false;
    const nav = options.navigator !== undefined ? options.navigator : globalThis.navigator;
    const clock = typeof options.clock === "function" ? options.clock : defaultClock;
    const browserImageData = options.browserImageData;
    const onBackendChange = typeof options.onBackendChange === "function" ? options.onBackendChange : null;
    const onContextLost = typeof options.onContextLost === "function" ? options.onContextLost : null;
    const onContextRestored = typeof options.onContextRestored === "function" ? options.onContextRestored : null;
    const onError = typeof options.onError === "function" ? options.onError : null;
    let impl = null;
    let initialized = false;
    let everInitialized = false;
    let initPromise = null;
    let disposed = false;
    let width = Math.max(0, Math.floor(Number(canvas.width) || 0));
    let height = Math.max(0, Math.floor(Number(canvas.height) || 0));
    let fallbackReason = null;
    let contextLossCount = 0;
    let contextRestoreCount = 0;
    let presentCount = 0;
    let skippedEmptyCount = 0;
    let fullFrameCount = 0;
    let dirtyRectCount = 0;
    const uploadSamples = new Float64Array(STATS_WINDOW_CAPACITY);
    const dirtyRatioSamples = new Float64Array(STATS_WINDOW_CAPACITY);
    let sampleCursor = 0;
    let sampleCount = 0;
    function recordMetrics(uploadMs, dirtyRatio) {
      uploadSamples[sampleCursor] = uploadMs;
      dirtyRatioSamples[sampleCursor] = dirtyRatio;
      sampleCursor = (sampleCursor + 1) % STATS_WINDOW_CAPACITY;
      sampleCount = Math.min(sampleCount + 1, STATS_WINDOW_CAPACITY);
    }
    function orderedSamples(ring) {
      const out = new Float64Array(sampleCount);
      if (sampleCount < STATS_WINDOW_CAPACITY) {
        for (let i = 0;i < sampleCount; i += 1)
          out[i] = ring[i];
      } else {
        for (let i = 0;i < STATS_WINDOW_CAPACITY; i += 1) {
          out[i] = ring[(sampleCursor + i) % STATS_WINDOW_CAPACITY];
        }
      }
      return out;
    }
    function trySyncBackend(name) {
      if (name === "webgl2") {
        return createWebGl2Backend({
          canvas,
          alpha,
          desynchronized,
          onContextLost: (event) => {
            contextLossCount += 1;
            onContextLost?.({ backend: "webgl2", event });
          },
          onContextRestored: (event) => {
            contextRestoreCount += 1;
            if (width > 0 && height > 0)
              impl?.resize(width, height);
            onContextRestored?.({ backend: "webgl2", event });
          }
        });
      }
      if (name === "canvas2d") {
        return createCanvas2dBackend({
          canvas,
          alpha,
          desynchronized,
          browserImageData
        });
      }
      return null;
    }
    async function handleWebGpuLost(info) {
      if (disposed)
        return;
      contextLossCount += 1;
      const reason = `webgpu_device_lost:${info?.reason || "unknown"}`;
      fallbackReason = reason;
      onContextLost?.({ backend: "webgpu", info });
      const previous = impl;
      const previousDevice = previous?.getDevice?.() || null;
      const existingContext = previous?.getContext?.() || null;
      impl = null;
      try {
        previous?.dispose({ keepContext: true });
      } catch (_) {}
      let recovered = null;
      try {
        recovered = await createWebGpuBackend({
          canvas,
          navigator: nav,
          alpha,
          onLost: handleWebGpuLost,
          previousDevice,
          existingContext
        });
      } catch (_) {
        recovered = null;
      }
      if (disposed) {
        try {
          recovered?.dispose?.();
        } catch (_) {}
        return;
      }
      if (recovered) {
        impl = recovered;
        fallbackReason = null;
        contextRestoreCount += 1;
        if (width > 0 && height > 0)
          impl.resize(width, height);
        onContextRestored?.({ backend: "webgpu", recovered: true, reason });
        return;
      }
      try {
        existingContext?.unconfigure?.();
      } catch (_) {}
      for (const candidate of ["webgl2", "canvas2d"]) {
        const next = trySyncBackend(candidate);
        if (next) {
          impl = next;
          contextRestoreCount += 1;
          if (width > 0 && height > 0)
            impl.resize(width, height);
          onBackendChange?.({ from: "webgpu", to: impl.name, reason });
          onContextRestored?.({ backend: impl.name, degradedFrom: "webgpu", reason });
          return;
        }
      }
      onError?.(new Error(`WebGPU device lost and no fallback backend is available (${reason})`));
    }
    function initSync() {
      if (disposed)
        throw new Error("GPU presenter is disposed");
      if (initialized)
        return presenter;
      const chain = backendFallbackChain(requestedBackend).filter((name) => name !== "webgpu");
      for (const candidate of chain) {
        const next = trySyncBackend(candidate);
        if (next) {
          impl = next;
          if (requestedBackend !== "auto" && requestedBackend !== next.name) {
            fallbackReason = `${requestedBackend}_unavailable`;
          }
          if (width > 0 && height > 0)
            impl.resize(width, height);
          initialized = true;
          everInitialized = true;
          return presenter;
        }
      }
      throw new Error(`PocketJS GPU presenter could not initialize any backend (requested: ${requestedBackend})`);
    }
    async function init() {
      if (disposed)
        throw new Error("GPU presenter is disposed");
      if (initialized)
        return presenter;
      if (initPromise)
        return initPromise;
      initPromise = (async () => {
        const chain = backendFallbackChain(requestedBackend);
        for (const candidate of chain) {
          if (disposed)
            return presenter;
          let next = null;
          if (candidate === "webgpu") {
            next = await createWebGpuBackend({
              canvas,
              navigator: nav,
              alpha,
              onLost: handleWebGpuLost
            });
            if (!next && (requestedBackend === "webgpu" || requestedBackend === "auto")) {
              fallbackReason = "webgpu_unavailable";
            }
          } else {
            next = trySyncBackend(candidate);
            if (!next && candidate === "webgl2") {
              fallbackReason = fallbackReason ? `${fallbackReason},webgl2_unavailable` : "webgl2_unavailable";
            }
          }
          if (disposed) {
            next?.dispose?.();
            return presenter;
          }
          if (next) {
            impl = next;
            if (next.name === "webgpu")
              fallbackReason = null;
            if (width > 0 && height > 0)
              impl.resize(width, height);
            initialized = true;
            everInitialized = true;
            return presenter;
          }
        }
        throw new Error(`PocketJS GPU presenter could not initialize any backend (requested: ${requestedBackend})`);
      })();
      try {
        return await initPromise;
      } finally {
        initPromise = null;
      }
    }
    const presenter = {
      get backend() {
        return impl ? impl.name : "none";
      },
      get context2d() {
        return impl?.context2d ?? null;
      },
      get initialized() {
        return initialized;
      },
      get disposed() {
        return disposed;
      },
      init,
      initSync,
      resize(nextWidth, nextHeight) {
        if (disposed)
          return;
        const safeW = Math.max(1, Math.floor(Number(nextWidth) || 1));
        const safeH = Math.max(1, Math.floor(Number(nextHeight) || 1));
        width = safeW;
        height = safeH;
        if (impl) {
          impl.resize(safeW, safeH);
        } else {
          if (canvas.width !== safeW)
            canvas.width = safeW;
          if (canvas.height !== safeH)
            canvas.height = safeH;
        }
      },
      present(rgbaBytes, frameWidth, frameHeight, dirtyRect) {
        if (disposed) {
          return { presented: false, skipped: true, reason: "disposed", backend: "none", dirtyAreaRatio: 0, uploadMs: 0 };
        }
        if (!impl) {
          if (!everInitialized) {
            initSync();
          } else {
            return {
              presented: false,
              skipped: true,
              reason: "device_lost",
              backend: "none",
              dirtyAreaRatio: 0,
              uploadMs: 0
            };
          }
        }
        const safeW = Math.max(1, Math.floor(Number(frameWidth) || 0));
        const safeH = Math.max(1, Math.floor(Number(frameHeight) || 0));
        const requiredBytes = safeW * safeH * 4;
        if (!rgbaBytes || !rgbaBytes.buffer || rgbaBytes.byteLength < requiredBytes) {
          throw new RangeError(`present() requires at least ${requiredBytes} RGBA bytes for ${safeW}x${safeH}, got ${rgbaBytes?.byteLength ?? 0}`);
        }
        const normalized = normalizeDirtyRect(dirtyRect, safeW, safeH);
        const forceFullUpload = Boolean(impl.needsFullUpload?.()) || safeW !== width || safeH !== height;
        const effectiveInput = forceFullUpload ? { x: 0, y: 0, width: safeW, height: safeH, isFullFrame: true, empty: false } : normalized;
        if (effectiveInput.empty) {
          skippedEmptyCount += 1;
          return {
            presented: false,
            skipped: true,
            reason: "empty_dirty_rect",
            backend: impl.name,
            dirtyRect: effectiveInput,
            dirtyAreaRatio: 0,
            uploadMs: 0
          };
        }
        width = safeW;
        height = safeH;
        const start = clock();
        const result = impl.present(rgbaBytes, safeW, safeH, effectiveInput);
        const elapsed = Math.max(0, clock() - start);
        if (!result || !result.presented) {
          return {
            presented: false,
            skipped: true,
            reason: result?.reason || "not_presented",
            backend: impl.name,
            dirtyRect: effectiveInput,
            dirtyAreaRatio: 0,
            uploadMs: elapsed
          };
        }
        const effective = result.effectiveRect || effectiveInput;
        const dirtyAreaRatio = effective.width * effective.height / (safeW * safeH);
        presentCount += 1;
        if (effective.isFullFrame)
          fullFrameCount += 1;
        else
          dirtyRectCount += 1;
        recordMetrics(elapsed, dirtyAreaRatio);
        return {
          presented: true,
          skipped: false,
          backend: impl.name,
          dirtyRect: effective,
          dirtyAreaRatio,
          uploadMs: elapsed,
          zeroCopy: result.zeroCopy ?? (impl.name === "webgpu" || impl.name === "webgl2")
        };
      },
      redraw() {
        if (disposed || !impl)
          return false;
        return impl.redraw();
      },
      directCanvasView() {
        return impl?.directCanvasView?.() ?? null;
      },
      stats() {
        const uploadSummary = summarizeWindow(orderedSamples(uploadSamples), sampleCount);
        const dirtySummary = summarizeWindow(orderedSamples(dirtyRatioSamples), sampleCount);
        return {
          backend: impl ? impl.name : "none",
          requestedBackend,
          fallbackReason,
          contextLost: Boolean(impl?.isLost?.()),
          contextLossCount,
          contextRestoreCount,
          width,
          height,
          presentCount,
          skippedEmptyCount,
          fullFrameCount,
          dirtyRectCount,
          uploadMs: uploadSummary,
          dirtyAreaRatio: {
            mean: dirtySummary.mean,
            last: dirtySummary.last
          },
          hasDirectCanvasView: Boolean(impl?.directCanvasView?.()),
          disposed
        };
      },
      dispose() {
        if (disposed)
          return;
        disposed = true;
        initialized = false;
        const current = impl;
        impl = null;
        try {
          current?.dispose();
        } catch (_) {}
      }
    };
    return presenter;
  }
  module.exports = {
    createGpuPresenter,
    normalizeGpuBackend,
    normalizeDirtyRect,
    backendFallbackChain,
    WEBGPU_PRESENT_WGSL,
    WEBGPU_PRESENT_ALPHA_WGSL,
    WEBGL2_VERTEX_SHADER,
    WEBGL2_FRAGMENT_SHADER,
    WEBGL2_FRAGMENT_ALPHA_SHADER,
    PocketGpuPresenter,
    compileGlShader,
    createGlProgram
  };
});

// targets/web/gpu_pak_assets.js
var require_gpu_pak_assets = __commonJS((exports, module) => {
  var PAK_MAGIC = 1263551300;
  var PAK_VERSION = 1;
  var PAK_HEADER_SIZE = 32;
  var PAK_ENTRY_SIZE = 24;
  var DCFA_MAGIC = 1095123780;
  var DCFA_HEADER_SIZE = 16;
  var IMG_FLAG_RLE = 1 << 0;
  var IMG_FLAG_LINEAR = 1 << 1;
  var BAKED_FONT_HANDLE_BASE = 1073741824;
  function toUint8Array(data) {
    if (!data)
      return null;
    if (data instanceof Uint8Array)
      return data;
    if (data instanceof ArrayBuffer)
      return new Uint8Array(data);
    if (ArrayBuffer.isView(data)) {
      return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    }
    return null;
  }
  function decodePackBits(src, offset, endOffset, expectedLen) {
    const out = new Uint8Array(expectedLen);
    let inPos = offset;
    let outPos = 0;
    while (inPos < endOffset && outPos < expectedLen) {
      const control = src[inPos++];
      if (control < 128) {
        const count = control + 1;
        if (inPos + count > endOffset || outPos + count > expectedLen)
          return null;
        out.set(src.subarray(inPos, inPos + count), outPos);
        inPos += count;
        outPos += count;
      } else {
        const count = control - 126;
        if (inPos >= endOffset || outPos + count > expectedLen)
          return null;
        const val = src[inPos++];
        out.fill(val, outPos, outPos + count);
        outPos += count;
      }
    }
    return outPos === expectedLen ? out : null;
  }
  function decodePocketImg(blob) {
    if (!blob || blob.byteLength < 8)
      return null;
    const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
    const width = view.getUint16(0, true);
    const height = view.getUint16(2, true);
    const psm = blob[4];
    const flags = blob[5];
    if (width <= 0 || height <= 0)
      return null;
    const isRle = (flags & IMG_FLAG_RLE) !== 0;
    const linear = (flags & IMG_FLAG_LINEAR) !== 0;
    const pixelCount = width * height;
    const rgba = new Uint8Array(pixelCount * 4);
    if (psm === 5) {
      const paletteOffset = 8;
      const dataOffset = paletteOffset + 1024;
      if (blob.byteLength < dataOffset)
        return null;
      const indices = isRle ? decodePackBits(blob, dataOffset, blob.byteLength, pixelCount) : blob.byteLength - dataOffset >= pixelCount ? blob.subarray(dataOffset, dataOffset + pixelCount) : null;
      if (!indices)
        return null;
      for (let i = 0;i < pixelCount; i += 1) {
        const pi = paletteOffset + indices[i] * 4;
        const o = i * 4;
        rgba[o] = blob[pi];
        rgba[o + 1] = blob[pi + 1];
        rgba[o + 2] = blob[pi + 2];
        rgba[o + 3] = blob[pi + 3];
      }
      return { width, height, linear, rgba };
    }
    const bpp = psm === 3 ? 4 : psm === 0 || psm === 2 ? 2 : 0;
    if (bpp === 0)
      return null;
    const expectedRawBytes = pixelCount * bpp;
    const raw = isRle ? decodePackBits(blob, 8, blob.byteLength, expectedRawBytes) : blob.byteLength - 8 >= expectedRawBytes ? blob.subarray(8, 8 + expectedRawBytes) : null;
    if (!raw)
      return null;
    if (psm === 3) {
      rgba.set(raw);
      return { width, height, linear, rgba };
    }
    const rawView = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    if (psm === 0) {
      for (let i = 0;i < pixelCount; i += 1) {
        const v = rawView.getUint16(i * 2, true);
        const r = v & 31;
        const g = v >>> 5 & 63;
        const b = v >>> 11 & 31;
        const o = i * 4;
        rgba[o] = r << 3 | r >>> 2;
        rgba[o + 1] = g << 2 | g >>> 4;
        rgba[o + 2] = b << 3 | b >>> 2;
        rgba[o + 3] = 255;
      }
      return { width, height, linear, rgba };
    }
    for (let i = 0;i < pixelCount; i += 1) {
      const v = rawView.getUint16(i * 2, true);
      const o = i * 4;
      rgba[o] = (v & 15) * 17;
      rgba[o + 1] = (v >>> 4 & 15) * 17;
      rgba[o + 2] = (v >>> 8 & 15) * 17;
      rgba[o + 3] = (v >>> 12 & 15) * 17;
    }
    return { width, height, linear, rgba };
  }
  function decodeDcfaFont(blob) {
    if (!blob || blob.byteLength < DCFA_HEADER_SIZE)
      return null;
    const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
    const magic = view.getUint32(0, true);
    if (magic !== DCFA_MAGIC)
      return null;
    const version = view.getUint16(4, true);
    if (version !== 2 && version !== 3)
      return null;
    const glyphCount = view.getUint16(6, true);
    const cellW = blob[8];
    const cellH = blob[9];
    const baseline = blob[10];
    const lineHeight = blob[11];
    const slot = blob[12];
    const flags = blob[13];
    const density = version === 2 ? 1 : blob[14];
    if (cellW <= 0 || cellH <= 0 || density < 1)
      return null;
    const cmapBytes = glyphCount * 8;
    const covW = cellW * density;
    const covH = cellH * density;
    const glyphCovBytes = covW * covH;
    const covStart = DCFA_HEADER_SIZE + cmapBytes;
    if (blob.byteLength < covStart + glyphCount * glyphCovBytes)
      return null;
    const gutter = glyphCount > 1 ? 1 : 0;
    const cols = Math.max(1, Math.ceil(Math.sqrt(Math.max(1, glyphCount))));
    const rows = Math.max(1, Math.ceil(Math.max(1, glyphCount) / cols));
    const atlasWidth = Math.max(1, cols * (covW + gutter));
    const atlasHeight = Math.max(1, rows * (covH + gutter));
    const alphaBytes = new Uint8Array(atlasWidth * atlasHeight);
    const glyphs = new Map;
    const byChar = new Map;
    for (let i = 0;i < glyphCount; i += 1) {
      const entryOff = DCFA_HEADER_SIZE + i * 8;
      const codepoint = view.getUint32(entryOff, true);
      const gid = view.getUint16(entryOff + 4, true);
      const advance = blob[entryOff + 6];
      const xoff = blob[entryOff + 7];
      const col = i % cols;
      const row = Math.floor(i / cols);
      const dstX = col * (covW + gutter);
      const dstY = row * (covH + gutter);
      const srcBase = covStart + i * glyphCovBytes;
      for (let y = 0;y < covH; y += 1) {
        const srcRowOff = srcBase + y * covW;
        const dstRowOff = (dstY + y) * atlasWidth + dstX;
        alphaBytes.set(blob.subarray(srcRowOff, srcRowOff + covW), dstRowOff);
      }
      const metric = {
        gid,
        codepoint,
        w: cellW,
        h: cellH,
        advance,
        bearingX: -xoff,
        bearingY: 0,
        glyphBearingX: 0,
        glyphBearingY: 0,
        u0: dstX / atlasWidth,
        v0: dstY / atlasHeight,
        u1: (dstX + covW) / atlasWidth,
        v1: (dstY + covH) / atlasHeight
      };
      glyphs.set(gid, metric);
      if (codepoint > 0 && codepoint <= 1114111) {
        try {
          byChar.set(String.fromCodePoint(codepoint), metric);
        } catch (_) {}
      }
    }
    return {
      slot,
      version,
      flags,
      density,
      cellW,
      cellH,
      baseline,
      lineHeight: lineHeight || cellH,
      atlasWidth,
      atlasHeight,
      alphaBytes,
      linear: density > 1,
      glyphs,
      byChar
    };
  }
  function unpackPakGpuAssets(pakInput, { revision = 1 } = {}) {
    const bytes = toUint8Array(pakInput);
    const textures = new Map;
    const bakedGlyphAtlases = new Map;
    if (!bytes || bytes.byteLength < PAK_HEADER_SIZE) {
      return { textures, bakedGlyphAtlases };
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const magic = view.getUint32(0, true);
    const version = view.getUint16(4, true);
    const count = view.getUint32(8, true);
    const directory = view.getUint32(12, true);
    const names = view.getUint32(16, true);
    if (magic !== PAK_MAGIC || version !== PAK_VERSION) {
      return { textures, bakedGlyphAtlases };
    }
    if (directory + count * PAK_ENTRY_SIZE > bytes.byteLength) {
      return { textures, bakedGlyphAtlases };
    }
    const decoder = new TextDecoder("utf-8", { fatal: false });
    const imgEntries = [];
    const spriteEntries = [];
    const fontEntries = [];
    for (let i = 0;i < count; i += 1) {
      const off = directory + i * PAK_ENTRY_SIZE;
      const blobOffset = view.getUint32(off + 4, true);
      const blobLength = view.getUint32(off + 8, true);
      const nameOffset = view.getUint32(off + 12, true);
      const nameLength = view.getUint16(off + 16, true);
      if (names + nameOffset + nameLength > bytes.byteLength)
        continue;
      if (blobOffset + blobLength > bytes.byteLength)
        continue;
      const name = decoder.decode(bytes.subarray(names + nameOffset, names + nameOffset + nameLength));
      const blob = bytes.subarray(blobOffset, blobOffset + blobLength);
      if (name.startsWith("ui:img.")) {
        imgEntries.push({ name, blob });
      } else if (name.startsWith("ui:sprite.")) {
        spriteEntries.push({ name, blob });
      } else if (name.startsWith("ui:font.")) {
        fontEntries.push({ name, blob });
      }
    }
    imgEntries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    spriteEntries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    let handle = 0;
    for (const entry of imgEntries) {
      const decoded = decodePocketImg(entry.blob);
      if (decoded) {
        textures.set(handle, {
          handle,
          name: entry.name,
          width: decoded.width,
          height: decoded.height,
          pixels: decoded.rgba,
          format: "rgba8",
          linear: decoded.linear,
          repeat: false,
          revision
        });
      }
      handle += 1;
    }
    for (const entry of spriteEntries) {
      const decoded = decodePocketImg(entry.blob);
      if (decoded) {
        textures.set(handle, {
          handle,
          name: entry.name,
          width: decoded.width,
          height: decoded.height,
          pixels: decoded.rgba,
          format: "rgba8",
          linear: decoded.linear,
          repeat: false,
          revision
        });
      }
      handle += 1;
    }
    for (const entry of fontEntries) {
      const font = decodeDcfaFont(entry.blob);
      if (!font)
        continue;
      const textureHandle = BAKED_FONT_HANDLE_BASE + font.slot;
      textures.set(textureHandle, {
        handle: textureHandle,
        name: entry.name,
        width: font.atlasWidth,
        height: font.atlasHeight,
        pixels: font.alphaBytes,
        format: "alpha8",
        linear: font.linear,
        repeat: false,
        revision
      });
      bakedGlyphAtlases.set(font.slot, {
        textureHandle,
        atlasWidth: font.atlasWidth,
        atlasHeight: font.atlasHeight,
        lineHeight: font.lineHeight,
        baseFontSize: font.cellH,
        density: font.density,
        glyphs: font.glyphs,
        byChar: font.byChar
      });
    }
    return { textures, bakedGlyphAtlases };
  }
  function syncPakAssetsToHost(host, pakInput, options = {}) {
    const unpacked = unpackPakGpuAssets(pakInput, options);
    if (!host)
      return unpacked;
    const previous = host._pakGpuResources;
    const pakOnly = !host.gpuTextures && !host.bakedGlyphAtlases || previous && previous.textures === host.gpuTextures && previous.atlases === host.bakedGlyphAtlases;
    if (!(host.gpuTextures instanceof Map))
      host.gpuTextures = new Map;
    if (!(host.bakedGlyphAtlases instanceof Map))
      host.bakedGlyphAtlases = new Map;
    host._pakGpuResources = pakOnly ? { textures: host.gpuTextures, atlases: host.bakedGlyphAtlases, renderer: null } : null;
    for (const [handle, tex] of unpacked.textures.entries()) {
      host.gpuTextures.set(handle, tex);
    }
    for (const [slot, atlas] of unpacked.bakedGlyphAtlases.entries()) {
      host.bakedGlyphAtlases.set(slot, atlas);
    }
    const renderer = host.gpuDrawListRenderer;
    if (!renderer || renderer.initialized === false)
      return unpacked;
    const textures = pakOnly ? host.gpuTextures : unpacked.textures;
    const atlases = pakOnly ? host.bakedGlyphAtlases : unpacked.bakedGlyphAtlases;
    for (const [handle, tex] of textures) {
      renderer.uploadTexture?.(handle, tex.width, tex.height, tex.pixels, {
        format: tex.format,
        linear: tex.linear,
        repeat: tex.repeat,
        revision: tex.revision
      });
    }
    for (const [slot, atlas] of atlases) {
      renderer.registerBakedGlyphAtlas?.(slot, atlas);
    }
    if (pakOnly)
      host._pakGpuResources.renderer = renderer;
    return unpacked;
  }
  module.exports = {
    PAK_MAGIC,
    PAK_VERSION,
    DCFA_MAGIC,
    IMG_FLAG_RLE,
    IMG_FLAG_LINEAR,
    BAKED_FONT_HANDLE_BASE,
    decodePackBits,
    decodePocketImg,
    decodeDcfaFont,
    unpackPakGpuAssets,
    syncPakAssetsToHost
  };
});

// targets/web/gpu_drawlist_renderer/geometry.js
var require_geometry = __commonJS((exports, module) => {
  var { SDF_SHAPE_KIND, SDF_INSTANCE_FLOATS, ATLAS_INSTANCE_FLOATS } = require_gpu_drawlist_shaders();
  var UNIT_QUAD_CORNERS = new Float32Array([
    0,
    0,
    1,
    0,
    0,
    1,
    0,
    1,
    1,
    0,
    1,
    1
  ]);
  var DEFAULT_MAX_TEXTURE_SIZE = 8192;
  function clampDpr(dpr) {
    const n = Number(dpr);
    if (!Number.isFinite(n) || n <= 0)
      return 1;
    return Math.max(0.25, Math.min(4, n));
  }
  function buildOrthoMatrix(logicalWidth, logicalHeight) {
    const w = Math.max(1, Number(logicalWidth) || 1);
    const h = Math.max(1, Number(logicalHeight) || 1);
    return new Float32Array([
      2 / w,
      0,
      0,
      0,
      0,
      -2 / h,
      0,
      0,
      0,
      0,
      1,
      0,
      -1,
      1,
      0,
      1
    ]);
  }
  function computePhysicalScissor(clip, backingWidth, backingHeight, dpr, backend) {
    const x0 = Math.max(0, Math.min(backingWidth, Math.floor(clip.x * dpr)));
    const y0Top = Math.max(0, Math.min(backingHeight, Math.floor(clip.y * dpr)));
    const x1 = Math.max(x0, Math.min(backingWidth, Math.ceil((clip.x + clip.w) * dpr)));
    const y1Top = Math.max(y0Top, Math.min(backingHeight, Math.ceil((clip.y + clip.h) * dpr)));
    const w = Math.max(0, x1 - x0);
    const h = Math.max(0, y1Top - y0Top);
    if (backend === "webgl2") {
      const yBottom = Math.max(0, backingHeight - y1Top);
      return { x: x0, y: yBottom, w, h };
    }
    return { x: x0, y: y0Top, w, h };
  }
  function packSdfInstances(items, dpr) {
    const out = new Float32Array(items.length * SDF_INSTANCE_FLOATS);
    for (let i = 0;i < items.length; i += 1) {
      const it = items[i];
      const o = i * SDF_INSTANCE_FLOATS;
      out[o + 0] = it.x;
      out[o + 1] = it.y;
      out[o + 2] = it.w;
      out[o + 3] = it.h;
      out[o + 4] = it.radius || 0;
      out[o + 5] = it.borderWidth || 0;
      out[o + 6] = it.shapeKind || 0;
      out[o + 7] = it.param3 || 0;
      out[o + 8] = it.color0[0];
      out[o + 9] = it.color0[1];
      out[o + 10] = it.color0[2];
      out[o + 11] = it.color0[3];
      out[o + 12] = it.color1[0];
      out[o + 13] = it.color1[1];
      out[o + 14] = it.color1[2];
      out[o + 15] = it.color1[3];
      out[o + 16] = it.color2[0];
      out[o + 17] = it.color2[1];
      out[o + 18] = it.color2[2];
      out[o + 19] = it.color2[3];
      out[o + 20] = it.viaPos ?? -1;
      out[o + 21] = dpr;
      out[o + 22] = 1;
      out[o + 23] = 0;
    }
    return out;
  }
  function packAtlasInstances(items, dpr) {
    const out = new Float32Array(items.length * ATLAS_INSTANCE_FLOATS);
    for (let i = 0;i < items.length; i += 1) {
      const it = items[i];
      const o = i * ATLAS_INSTANCE_FLOATS;
      out[o + 0] = it.x;
      out[o + 1] = it.y;
      out[o + 2] = it.w;
      out[o + 3] = it.h;
      out[o + 4] = it.u0;
      out[o + 5] = it.v0;
      out[o + 6] = it.u1;
      out[o + 7] = it.v1;
      out[o + 8] = it.tint[0];
      out[o + 9] = it.tint[1];
      out[o + 10] = it.tint[2];
      out[o + 11] = it.tint[3];
      out[o + 12] = it.sampleMode || 0;
      out[o + 13] = it.repeat ? 1 : 0;
      out[o + 14] = dpr;
      out[o + 15] = 0;
    }
    return out;
  }
  function makeClipMaskInstance(rc) {
    return {
      shapeKind: SDF_SHAPE_KIND.CLIP_MASK,
      x: rc.x,
      y: rc.y,
      w: rc.w,
      h: rc.h,
      radius: rc.radius,
      borderWidth: 0,
      param3: 0,
      color0: [1, 1, 1, 1],
      color1: [0, 0, 0, 0],
      color2: [0, 0, 0, 0],
      viaPos: -1
    };
  }
  function getBatchRoundedClips(batch) {
    if (Array.isArray(batch.roundedClips) && batch.roundedClips.length > 0) {
      return batch.roundedClips;
    }
    if (batch.roundedClip)
      return [batch.roundedClip];
    return null;
  }
  module.exports = {
    UNIT_QUAD_CORNERS,
    DEFAULT_MAX_TEXTURE_SIZE,
    clampDpr,
    buildOrthoMatrix,
    computePhysicalScissor,
    packSdfInstances,
    packAtlasInstances,
    makeClipMaskInstance,
    getBatchRoundedClips
  };
});

// targets/web/gpu_drawlist_renderer/webgl2.js
var require_webgl2 = __commonJS((exports, module) => {
  var {
    SDF_INSTANCE_BYTES,
    ATLAS_INSTANCE_BYTES,
    GLSL_SDF_VERTEX,
    GLSL_SDF_FRAGMENT,
    GLSL_ATLAS_VERTEX,
    GLSL_ATLAS_FRAGMENT
  } = require_gpu_drawlist_shaders();
  var { createGlProgram } = require_gpu_presenter();
  var {
    UNIT_QUAD_CORNERS,
    computePhysicalScissor,
    packSdfInstances,
    packAtlasInstances,
    makeClipMaskInstance,
    getBatchRoundedClips
  } = require_geometry();
  function initWebGL2Pipelines(renderer) {
    const gl = renderer.gl;
    renderer.glSdfProgram = createGlProgram(gl, GLSL_SDF_VERTEX, GLSL_SDF_FRAGMENT);
    renderer.glAtlasProgram = createGlProgram(gl, GLSL_ATLAS_VERTEX, GLSL_ATLAS_FRAGMENT);
    renderer.glSdfViewportLoc = gl.getUniformLocation(renderer.glSdfProgram, "uViewport");
    renderer.glAtlasViewportLoc = gl.getUniformLocation(renderer.glAtlasProgram, "uViewport");
    renderer.glAtlasSamplerLoc = gl.getUniformLocation(renderer.glAtlasProgram, "uTexture");
    renderer.glQuadVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, renderer.glQuadVbo);
    gl.bufferData(gl.ARRAY_BUFFER, UNIT_QUAD_CORNERS, gl.STATIC_DRAW);
    renderer.stats.activeBufferCount += 1;
    renderer.glInstanceVbo = gl.createBuffer();
    renderer.glInstanceCapacityBytes = 64 * 1024;
    gl.bindBuffer(gl.ARRAY_BUFFER, renderer.glInstanceVbo);
    gl.bufferData(gl.ARRAY_BUFFER, renderer.glInstanceCapacityBytes, gl.DYNAMIC_DRAW);
    renderer.stats.activeBufferCount += 1;
    if (typeof gl.createVertexArray === "function") {
      renderer.glSdfVao = gl.createVertexArray();
      gl.bindVertexArray(renderer.glSdfVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, renderer.glQuadVbo);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor?.(0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, renderer.glInstanceVbo);
      for (let loc = 1;loc <= 6; loc += 1) {
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, SDF_INSTANCE_BYTES, (loc - 1) * 16);
        gl.vertexAttribDivisor?.(loc, 1);
      }
      renderer.glAtlasVao = gl.createVertexArray();
      gl.bindVertexArray(renderer.glAtlasVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, renderer.glQuadVbo);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor?.(0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, renderer.glInstanceVbo);
      for (let loc = 1;loc <= 4; loc += 1) {
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, ATLAS_INSTANCE_BYTES, (loc - 1) * 16);
        gl.vertexAttribDivisor?.(loc, 1);
      }
      gl.bindVertexArray(null);
    }
  }
  function ensureWebGL2OffscreenFbo(renderer, width, height) {
    if (renderer.glOffscreenFbo && renderer.glOffscreenWidth === width && renderer.glOffscreenHeight === height) {
      return true;
    }
    renderer._releaseOffscreenTargets();
    const gl = renderer.gl;
    if (!gl || typeof gl.createFramebuffer !== "function" || typeof gl.blitFramebuffer !== "function") {
      return false;
    }
    const fbo = gl.createFramebuffer();
    const colorTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, colorTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8 ?? gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const rb = typeof gl.createRenderbuffer === "function" ? gl.createRenderbuffer() : null;
    if (!rb) {
      gl.deleteTexture?.(colorTex);
      gl.deleteFramebuffer?.(fbo);
      return false;
    }
    gl.bindRenderbuffer?.(gl.RENDERBUFFER, rb);
    gl.renderbufferStorage?.(gl.RENDERBUFFER, gl.DEPTH24_STENCIL8 ?? 35056, width, height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D?.(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, colorTex, 0);
    gl.framebufferRenderbuffer?.(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT ?? 33306, gl.RENDERBUFFER, rb);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    renderer.glOffscreenFbo = fbo;
    renderer.glOffscreenColorTex = colorTex;
    renderer.glOffscreenDepthStencilRb = rb;
    renderer.glOffscreenWidth = width;
    renderer.glOffscreenHeight = height;
    renderer.stats.activeFboCount += 1;
    renderer.stats.textureAllocations += 1;
    renderer.stats.activeTextureCount += 1;
    renderer._recomputeVramBytes();
    return true;
  }
  function ensureGlInstanceCapacity(renderer, byteLength) {
    if (byteLength <= renderer.glInstanceCapacityBytes)
      return;
    const gl = renderer.gl;
    let nextCap = Math.max(64 * 1024, renderer.glInstanceCapacityBytes);
    while (nextCap < byteLength)
      nextCap *= 2;
    gl.bindBuffer(gl.ARRAY_BUFFER, renderer.glInstanceVbo);
    gl.bufferData(gl.ARRAY_BUFFER, nextCap, gl.DYNAMIC_DRAW);
    renderer.glInstanceCapacityBytes = nextCap;
  }
  function executeWebGL2Batches(renderer, batches, clearColor) {
    const gl = renderer.gl;
    const frameUsesRoundedClips = batches.some((b) => Boolean(getBatchRoundedClips(b)));
    const defaultHasStencil = gl.getContextAttributes?.()?.stencil !== false;
    let useOffscreenFbo = false;
    if (frameUsesRoundedClips && !defaultHasStencil) {
      if (!ensureWebGL2OffscreenFbo(renderer, renderer.backingWidth, renderer.backingHeight)) {
        return { ok: false, reason: "WebGL2 context lacks stencil buffer and blitFramebuffer for rounded clip" };
      }
      useOffscreenFbo = true;
    }
    gl.bindFramebuffer?.(gl.FRAMEBUFFER, useOffscreenFbo ? renderer.glOffscreenFbo : null);
    gl.viewport(0, 0, renderer.backingWidth, renderer.backingHeight);
    gl.disable?.(gl.SCISSOR_TEST);
    gl.disable?.(gl.STENCIL_TEST);
    gl.clearColor(clearColor[0], clearColor[1], clearColor[2], clearColor[3]);
    gl.clearStencil?.(0);
    gl.clear((gl.COLOR_BUFFER_BIT || 16384) | (frameUsesRoundedClips ? gl.STENCIL_BUFFER_BIT || 1024 : 0));
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate?.(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.enable(gl.SCISSOR_TEST);
    let uploadMs = 0;
    let drawCalls = 0;
    let instances = 0;
    for (let i = 0;i < batches.length; i += 1) {
      const batch = batches[i];
      const sc = computePhysicalScissor(batch.clip, renderer.backingWidth, renderer.backingHeight, renderer.dpr, "webgl2");
      if (sc.w <= 0 || sc.h <= 0)
        continue;
      gl.scissor(sc.x, sc.y, sc.w, sc.h);
      const rcStack = getBatchRoundedClips(batch);
      if (rcStack) {
        const depth = rcStack.length;
        gl.enable?.(gl.STENCIL_TEST);
        gl.stencilMask?.(255);
        gl.clearStencil?.(0);
        gl.clear(gl.STENCIL_BUFFER_BIT || 1024);
        gl.colorMask?.(false, false, false, false);
        gl.useProgram(renderer.glSdfProgram);
        gl.uniform2f(renderer.glSdfViewportLoc, renderer.logicalWidth, renderer.logicalHeight);
        if (renderer.glSdfVao)
          gl.bindVertexArray?.(renderer.glSdfVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, renderer.glInstanceVbo);
        for (let layer = 0;layer < depth; layer += 1) {
          gl.stencilFunc?.(gl.EQUAL, layer, 255);
          gl.stencilOp?.(gl.KEEP, gl.KEEP, gl.INCR);
          const maskData = packSdfInstances([makeClipMaskInstance(rcStack[layer])], renderer.dpr);
          ensureGlInstanceCapacity(renderer, maskData.byteLength);
          gl.bufferSubData(gl.ARRAY_BUFFER, 0, maskData);
          gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, 1);
        }
        gl.colorMask?.(true, true, true, true);
        gl.stencilMask?.(0);
        gl.stencilFunc?.(gl.EQUAL, depth, 255);
        gl.stencilOp?.(gl.KEEP, gl.KEEP, gl.KEEP);
      } else {
        gl.disable?.(gl.STENCIL_TEST);
      }
      if (batch.type === "sdf") {
        const data = packSdfInstances(batch.items, renderer.dpr);
        const u0 = renderer.clock();
        ensureGlInstanceCapacity(renderer, data.byteLength);
        gl.bindBuffer(gl.ARRAY_BUFFER, renderer.glInstanceVbo);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
        uploadMs += Math.max(0, renderer.clock() - u0);
        gl.useProgram(renderer.glSdfProgram);
        gl.uniform2f(renderer.glSdfViewportLoc, renderer.logicalWidth, renderer.logicalHeight);
        if (renderer.glSdfVao)
          gl.bindVertexArray?.(renderer.glSdfVao);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, batch.items.length);
        drawCalls += 1;
        instances += batch.items.length;
      } else if (batch.type === "atlas") {
        const texEntry = renderer.textures.get(batch.textureHandle);
        if (!texEntry || !texEntry.glTex)
          continue;
        const data = packAtlasInstances(batch.items, renderer.dpr);
        const u0 = renderer.clock();
        ensureGlInstanceCapacity(renderer, data.byteLength);
        gl.bindBuffer(gl.ARRAY_BUFFER, renderer.glInstanceVbo);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
        uploadMs += Math.max(0, renderer.clock() - u0);
        gl.useProgram(renderer.glAtlasProgram);
        gl.uniform2f(renderer.glAtlasViewportLoc, renderer.logicalWidth, renderer.logicalHeight);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, texEntry.glTex);
        gl.uniform1i?.(renderer.glAtlasSamplerLoc, 0);
        if (renderer.glAtlasVao)
          gl.bindVertexArray?.(renderer.glAtlasVao);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, batch.items.length);
        drawCalls += 1;
        instances += batch.items.length;
      }
      if (rcStack) {
        gl.stencilMask?.(255);
        gl.disable?.(gl.STENCIL_TEST);
      }
    }
    if (useOffscreenFbo) {
      gl.disable?.(gl.SCISSOR_TEST);
      gl.disable?.(gl.STENCIL_TEST);
      gl.bindFramebuffer?.(gl.READ_FRAMEBUFFER ?? 36008, renderer.glOffscreenFbo);
      gl.bindFramebuffer?.(gl.DRAW_FRAMEBUFFER ?? 36009, null);
      gl.blitFramebuffer(0, 0, renderer.backingWidth, renderer.backingHeight, 0, 0, renderer.backingWidth, renderer.backingHeight, gl.COLOR_BUFFER_BIT || 16384, gl.NEAREST);
      gl.bindFramebuffer?.(gl.FRAMEBUFFER, null);
    }
    return { ok: true, uploadMs, drawCalls, instances };
  }
  function cleanupWebGL2(renderer) {
    const gl = renderer.gl;
    if (!gl)
      return;
    renderer._releaseOffscreenTargets();
    for (const entry of renderer.textures.values()) {
      if (entry.glTex) {
        gl.deleteTexture(entry.glTex);
        renderer.stats.textureReleases += 1;
      }
    }
    renderer.textures.clear();
    renderer.stats.activeTextureCount = 0;
    if (renderer.glSdfVao)
      gl.deleteVertexArray?.(renderer.glSdfVao);
    if (renderer.glAtlasVao)
      gl.deleteVertexArray?.(renderer.glAtlasVao);
    if (renderer.glQuadVbo) {
      gl.deleteBuffer?.(renderer.glQuadVbo);
      renderer.stats.activeBufferCount = Math.max(0, renderer.stats.activeBufferCount - 1);
    }
    if (renderer.glInstanceVbo) {
      gl.deleteBuffer?.(renderer.glInstanceVbo);
      renderer.stats.activeBufferCount = Math.max(0, renderer.stats.activeBufferCount - 1);
    }
    if (renderer.glSdfProgram)
      gl.deleteProgram?.(renderer.glSdfProgram);
    if (renderer.glAtlasProgram)
      gl.deleteProgram?.(renderer.glAtlasProgram);
    renderer.glSdfVao = null;
    renderer.glAtlasVao = null;
    renderer.glQuadVbo = null;
    renderer.glInstanceVbo = null;
    renderer.glSdfProgram = null;
    renderer.glAtlasProgram = null;
    renderer.gl = null;
  }
  module.exports = { initWebGL2Pipelines, executeWebGL2Batches, cleanupWebGL2 };
});

// targets/web/gpu_drawlist_renderer/webgpu.js
var require_webgpu = __commonJS((exports, module) => {
  var {
    SDF_INSTANCE_BYTES,
    ATLAS_INSTANCE_BYTES,
    WGSL_SDF_SHADER,
    WGSL_ATLAS_SHADER
  } = require_gpu_drawlist_shaders();
  var { roundedClipsEqual } = require_gpu_drawlist_decoder();
  var {
    UNIT_QUAD_CORNERS,
    computePhysicalScissor,
    packSdfInstances,
    packAtlasInstances,
    makeClipMaskInstance,
    getBatchRoundedClips
  } = require_geometry();
  function initWebGPUPipelines(renderer) {
    const device = renderer.gpuDevice;
    const GPUBufferUsage = globalThis.GPUBufferUsage || {
      VERTEX: 32,
      UNIFORM: 64,
      COPY_DST: 8
    };
    const GPUShaderStage = globalThis.GPUShaderStage || {
      VERTEX: 1,
      FRAGMENT: 2
    };
    renderer.gpuSdfBindGroupLayout = device.createBindGroupLayout({
      label: "pocket-sdf-bgl",
      entries: [
        {
          binding: 0,
          visibility: (GPUShaderStage.VERTEX || 1) | (GPUShaderStage.FRAGMENT || 2),
          buffer: { type: "uniform" }
        }
      ]
    });
    renderer.gpuSdfPipelineLayout = device.createPipelineLayout({
      label: "pocket-sdf-layout",
      bindGroupLayouts: [renderer.gpuSdfBindGroupLayout]
    });
    renderer.gpuAtlasBindGroupLayout = device.createBindGroupLayout({
      label: "pocket-atlas-bgl",
      entries: [
        {
          binding: 0,
          visibility: (GPUShaderStage.VERTEX || 1) | (GPUShaderStage.FRAGMENT || 2),
          buffer: { type: "uniform" }
        },
        {
          binding: 1,
          visibility: GPUShaderStage.FRAGMENT || 2,
          sampler: { type: "filtering" }
        },
        {
          binding: 2,
          visibility: GPUShaderStage.FRAGMENT || 2,
          texture: { sampleType: "float", viewDimension: "2d" }
        }
      ]
    });
    renderer.gpuAtlasPipelineLayout = device.createPipelineLayout({
      label: "pocket-atlas-layout",
      bindGroupLayouts: [renderer.gpuAtlasBindGroupLayout]
    });
    const sdfModule = device.createShaderModule({ code: WGSL_SDF_SHADER });
    const atlasModule = device.createShaderModule({ code: WGSL_ATLAS_SHADER });
    const blend = {
      color: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
      alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" }
    };
    const sdfVertex = {
      module: sdfModule,
      entryPoint: "vs_main",
      buffers: [
        { arrayStride: 8, stepMode: "vertex", attributes: [{ shaderLocation: 0, offset: 0, format: "float32x2" }] },
        {
          arrayStride: SDF_INSTANCE_BYTES,
          stepMode: "instance",
          attributes: [
            { shaderLocation: 1, offset: 0, format: "float32x4" },
            { shaderLocation: 2, offset: 16, format: "float32x4" },
            { shaderLocation: 3, offset: 32, format: "float32x4" },
            { shaderLocation: 4, offset: 48, format: "float32x4" },
            { shaderLocation: 5, offset: 64, format: "float32x4" },
            { shaderLocation: 6, offset: 80, format: "float32x4" }
          ]
        }
      ]
    };
    const atlasVertex = {
      module: atlasModule,
      entryPoint: "vs_main",
      buffers: [
        { arrayStride: 8, stepMode: "vertex", attributes: [{ shaderLocation: 0, offset: 0, format: "float32x2" }] },
        {
          arrayStride: ATLAS_INSTANCE_BYTES,
          stepMode: "instance",
          attributes: [
            { shaderLocation: 1, offset: 0, format: "float32x4" },
            { shaderLocation: 2, offset: 16, format: "float32x4" },
            { shaderLocation: 3, offset: 32, format: "float32x4" },
            { shaderLocation: 4, offset: 48, format: "float32x4" }
          ]
        }
      ]
    };
    const stencilWriteState = {
      format: "depth24plus-stencil8",
      depthWriteEnabled: false,
      depthCompare: "always",
      stencilFront: {
        compare: "equal",
        failOp: "keep",
        depthFailOp: "keep",
        passOp: "increment-clamp"
      },
      stencilBack: {
        compare: "equal",
        failOp: "keep",
        depthFailOp: "keep",
        passOp: "increment-clamp"
      },
      stencilReadMask: 255,
      stencilWriteMask: 255
    };
    const stencilTestState = {
      format: "depth24plus-stencil8",
      depthWriteEnabled: false,
      depthCompare: "always",
      stencilFront: {
        compare: "equal",
        failOp: "keep",
        depthFailOp: "keep",
        passOp: "keep"
      },
      stencilBack: {
        compare: "equal",
        failOp: "keep",
        depthFailOp: "keep",
        passOp: "keep"
      },
      stencilReadMask: 255,
      stencilWriteMask: 0
    };
    renderer.gpuSdfPipeline = device.createRenderPipeline({
      label: "pocket-sdf",
      layout: renderer.gpuSdfPipelineLayout,
      vertex: sdfVertex,
      fragment: {
        module: sdfModule,
        entryPoint: "fs_main",
        targets: [{ format: renderer.gpuFormat, blend }]
      },
      primitive: { topology: "triangle-list" }
    });
    renderer.gpuAtlasPipeline = device.createRenderPipeline({
      label: "pocket-atlas",
      layout: renderer.gpuAtlasPipelineLayout,
      vertex: atlasVertex,
      fragment: {
        module: atlasModule,
        entryPoint: "fs_main",
        targets: [{ format: renderer.gpuFormat, blend }]
      },
      primitive: { topology: "triangle-list" }
    });
    renderer.gpuClipMaskPipeline = device.createRenderPipeline({
      label: "pocket-clip-mask",
      layout: renderer.gpuSdfPipelineLayout,
      vertex: sdfVertex,
      fragment: {
        module: sdfModule,
        entryPoint: "fs_main",
        targets: [{ format: renderer.gpuFormat, writeMask: 0 }]
      },
      depthStencil: stencilWriteState,
      primitive: { topology: "triangle-list" }
    });
    renderer.gpuSdfStencilPipeline = device.createRenderPipeline({
      label: "pocket-sdf-stencil",
      layout: renderer.gpuSdfPipelineLayout,
      vertex: sdfVertex,
      fragment: {
        module: sdfModule,
        entryPoint: "fs_main",
        targets: [{ format: renderer.gpuFormat, blend }]
      },
      depthStencil: stencilTestState,
      primitive: { topology: "triangle-list" }
    });
    renderer.gpuAtlasStencilPipeline = device.createRenderPipeline({
      label: "pocket-atlas-stencil",
      layout: renderer.gpuAtlasPipelineLayout,
      vertex: atlasVertex,
      fragment: {
        module: atlasModule,
        entryPoint: "fs_main",
        targets: [{ format: renderer.gpuFormat, blend }]
      },
      depthStencil: stencilTestState,
      primitive: { topology: "triangle-list" }
    });
    renderer.gpuUniformBuffer = device.createBuffer({
      size: 16,
      usage: (GPUBufferUsage.UNIFORM || 64) | (GPUBufferUsage.COPY_DST || 8)
    });
    renderer.stats.activeBufferCount += 1;
    renderer.gpuQuadBuffer = device.createBuffer({
      size: UNIT_QUAD_CORNERS.byteLength,
      usage: (GPUBufferUsage.VERTEX || 32) | (GPUBufferUsage.COPY_DST || 8)
    });
    device.queue.writeBuffer(renderer.gpuQuadBuffer, 0, UNIT_QUAD_CORNERS);
    renderer.stats.activeBufferCount += 1;
    renderer.gpuInstanceCapacityBytes = 64 * 1024;
    renderer.gpuInstanceBuffer = device.createBuffer({
      size: renderer.gpuInstanceCapacityBytes,
      usage: (GPUBufferUsage.VERTEX || 32) | (GPUBufferUsage.COPY_DST || 8)
    });
    renderer.stats.activeBufferCount += 1;
    renderer.gpuSamplers = {
      clamp_linear: device.createSampler({
        magFilter: "linear",
        minFilter: "linear",
        addressModeU: "clamp-to-edge",
        addressModeV: "clamp-to-edge"
      }),
      clamp_nearest: device.createSampler({
        magFilter: "nearest",
        minFilter: "nearest",
        addressModeU: "clamp-to-edge",
        addressModeV: "clamp-to-edge"
      }),
      repeat_linear: device.createSampler({
        magFilter: "linear",
        minFilter: "linear",
        addressModeU: "repeat",
        addressModeV: "repeat"
      }),
      repeat_nearest: device.createSampler({
        magFilter: "nearest",
        minFilter: "nearest",
        addressModeU: "repeat",
        addressModeV: "repeat"
      })
    };
    renderer.gpuSamplerLinear = renderer.gpuSamplers.clamp_linear;
    renderer.gpuSdfBindGroup = device.createBindGroup({
      layout: renderer.gpuSdfBindGroupLayout,
      entries: [{ binding: 0, resource: { buffer: renderer.gpuUniformBuffer } }]
    });
  }
  function ensureWebGPUStencilTexture(renderer, width, height) {
    if (renderer.gpuStencilTexture && renderer.gpuStencilWidth === width && renderer.gpuStencilHeight === height) {
      return renderer.gpuStencilTexture;
    }
    renderer._releaseOffscreenTargets();
    if (!renderer.gpuDevice)
      return null;
    const GPUTextureUsage = globalThis.GPUTextureUsage || { RENDER_ATTACHMENT: 16 };
    renderer.gpuStencilTexture = renderer.gpuDevice.createTexture({
      size: { width, height, depthOrArrayLayers: 1 },
      format: "depth24plus-stencil8",
      usage: GPUTextureUsage.RENDER_ATTACHMENT || 16
    });
    renderer.gpuStencilWidth = width;
    renderer.gpuStencilHeight = height;
    renderer.stats.textureAllocations += 1;
    renderer.stats.activeTextureCount += 1;
    renderer._recomputeVramBytes();
    return renderer.gpuStencilTexture;
  }
  function ensureGpuInstanceCapacity(renderer, byteLength) {
    if (byteLength <= renderer.gpuInstanceCapacityBytes)
      return;
    const GPUBufferUsage = globalThis.GPUBufferUsage || { VERTEX: 32, COPY_DST: 8 };
    let nextCap = Math.max(64 * 1024, renderer.gpuInstanceCapacityBytes);
    while (nextCap < byteLength)
      nextCap *= 2;
    renderer.gpuInstanceBuffer?.destroy?.();
    renderer.gpuInstanceBuffer = renderer.gpuDevice.createBuffer({
      size: nextCap,
      usage: (GPUBufferUsage.VERTEX || 32) | (GPUBufferUsage.COPY_DST || 8)
    });
    renderer.gpuInstanceCapacityBytes = nextCap;
  }
  function executeWebGPUBatches(renderer, batches, clearColor) {
    const device = renderer.gpuDevice;
    let totalBytes = 0;
    const packed = [];
    let frameUsesRoundedClips = false;
    for (let i = 0;i < batches.length; i += 1) {
      const batch = batches[i];
      const sc = computePhysicalScissor(batch.clip, renderer.backingWidth, renderer.backingHeight, renderer.dpr, "webgpu");
      if (sc.w <= 0 || sc.h <= 0)
        continue;
      const rcStack = getBatchRoundedClips(batch);
      if (rcStack)
        frameUsesRoundedClips = true;
      let maskEntries = null;
      if (rcStack) {
        maskEntries = [];
        for (let layer = 0;layer < rcStack.length; layer += 1) {
          const maskData = packSdfInstances([makeClipMaskInstance(rcStack[layer])], renderer.dpr);
          maskEntries.push({ layer, data: maskData, byteOffset: totalBytes });
          totalBytes += maskData.byteLength;
        }
      }
      if (batch.type === "sdf") {
        const data = packSdfInstances(batch.items, renderer.dpr);
        packed.push({ batch, sc, rcStack, maskEntries, data, byteOffset: totalBytes });
        totalBytes += data.byteLength;
      } else if (batch.type === "atlas") {
        const texEntry = renderer.textures.get(batch.textureHandle);
        if (!texEntry || !texEntry.gpuBindGroup)
          continue;
        const data = packAtlasInstances(batch.items, renderer.dpr);
        packed.push({ batch, sc, rcStack, maskEntries, data, byteOffset: totalBytes, bindGroup: texEntry.gpuBindGroup });
        totalBytes += data.byteLength;
      }
    }
    let stencilView = null;
    if (frameUsesRoundedClips) {
      const stencilTex = ensureWebGPUStencilTexture(renderer, renderer.backingWidth, renderer.backingHeight);
      if (!stencilTex) {
        return { ok: false, reason: "WebGPU stencil texture allocation failed for rounded clip" };
      }
      stencilView = stencilTex.createView();
    }
    const u0 = renderer.clock();
    device.queue.writeBuffer(renderer.gpuUniformBuffer, 0, new Float32Array([renderer.logicalWidth, renderer.logicalHeight, 0, 0]));
    if (totalBytes > 0) {
      ensureGpuInstanceCapacity(renderer, totalBytes);
      const combined = new Uint8Array(totalBytes);
      for (const entry of packed) {
        if (entry.maskEntries) {
          for (const me of entry.maskEntries) {
            combined.set(new Uint8Array(me.data.buffer, me.data.byteOffset, me.data.byteLength), me.byteOffset);
          }
        }
        combined.set(new Uint8Array(entry.data.buffer, entry.data.byteOffset, entry.data.byteLength), entry.byteOffset);
      }
      device.queue.writeBuffer(renderer.gpuInstanceBuffer, 0, combined);
    }
    const uploadMs = Math.max(0, renderer.clock() - u0);
    const passGroups = [];
    for (const entry of packed) {
      const prev = passGroups.length > 0 ? passGroups[passGroups.length - 1] : null;
      if (prev && roundedClipsEqual(prev.rcStack, entry.rcStack)) {
        prev.entries.push(entry);
      } else {
        passGroups.push({ rcStack: entry.rcStack, entries: [entry] });
      }
    }
    const encoder = device.createCommandEncoder();
    const colorView = renderer.gpuContext.getCurrentTexture().createView();
    let drawCalls = 0;
    let instances = 0;
    if (passGroups.length === 0) {
      const pass = encoder.beginRenderPass({
        colorAttachments: [{
          view: colorView,
          clearValue: { r: clearColor[0], g: clearColor[1], b: clearColor[2], a: clearColor[3] },
          loadOp: "clear",
          storeOp: "store"
        }]
      });
      pass.setViewport?.(0, 0, renderer.backingWidth, renderer.backingHeight, 0, 1);
      pass.end();
    } else {
      for (let gi = 0;gi < passGroups.length; gi += 1) {
        const group = passGroups[gi];
        const hasStencil = Boolean(group.rcStack && group.rcStack.length > 0);
        const passDesc = {
          colorAttachments: [{
            view: colorView,
            clearValue: { r: clearColor[0], g: clearColor[1], b: clearColor[2], a: clearColor[3] },
            loadOp: gi === 0 ? "clear" : "load",
            storeOp: "store"
          }]
        };
        if (hasStencil) {
          passDesc.depthStencilAttachment = {
            view: stencilView,
            depthLoadOp: "clear",
            depthStoreOp: "discard",
            depthClearValue: 1,
            stencilLoadOp: "clear",
            stencilStoreOp: "discard",
            stencilClearValue: 0
          };
        }
        const pass = encoder.beginRenderPass(passDesc);
        pass.setViewport?.(0, 0, renderer.backingWidth, renderer.backingHeight, 0, 1);
        if (hasStencil) {
          pass.setScissorRect?.(0, 0, renderer.backingWidth, renderer.backingHeight);
          pass.setPipeline(renderer.gpuClipMaskPipeline);
          pass.setBindGroup(0, renderer.gpuSdfBindGroup);
          pass.setVertexBuffer(0, renderer.gpuQuadBuffer);
          const firstMasks = group.entries[0].maskEntries;
          for (let layer = 0;layer < firstMasks.length; layer += 1) {
            const me = firstMasks[layer];
            pass.setStencilReference?.(layer);
            pass.setVertexBuffer(1, renderer.gpuInstanceBuffer, me.byteOffset, me.data.byteLength);
            pass.draw(6, 1, 0, 0);
          }
          pass.setStencilReference?.(group.rcStack.length);
        }
        for (const entry of group.entries) {
          pass.setScissorRect?.(entry.sc.x, entry.sc.y, entry.sc.w, entry.sc.h);
          if (entry.batch.type === "sdf") {
            pass.setPipeline(hasStencil ? renderer.gpuSdfStencilPipeline : renderer.gpuSdfPipeline);
            pass.setBindGroup(0, renderer.gpuSdfBindGroup);
          } else {
            pass.setPipeline(hasStencil ? renderer.gpuAtlasStencilPipeline : renderer.gpuAtlasPipeline);
            pass.setBindGroup(0, entry.bindGroup);
          }
          pass.setVertexBuffer(0, renderer.gpuQuadBuffer);
          pass.setVertexBuffer(1, renderer.gpuInstanceBuffer, entry.byteOffset, entry.data.byteLength);
          pass.draw(6, entry.batch.items.length, 0, 0);
          drawCalls += 1;
          instances += entry.batch.items.length;
        }
        pass.end();
      }
    }
    device.queue.submit([encoder.finish()]);
    return { ok: true, uploadMs, drawCalls, instances };
  }
  function cleanupWebGPU(renderer) {
    renderer._releaseOffscreenTargets();
    for (const entry of renderer.textures.values()) {
      if (entry.gpuTex) {
        entry.gpuTex.destroy?.();
        renderer.stats.textureReleases += 1;
      }
    }
    renderer.textures.clear();
    renderer.stats.activeTextureCount = 0;
    if (renderer.gpuUniformBuffer) {
      renderer.gpuUniformBuffer.destroy?.();
      renderer.stats.activeBufferCount = Math.max(0, renderer.stats.activeBufferCount - 1);
    }
    if (renderer.gpuQuadBuffer) {
      renderer.gpuQuadBuffer.destroy?.();
      renderer.stats.activeBufferCount = Math.max(0, renderer.stats.activeBufferCount - 1);
    }
    if (renderer.gpuInstanceBuffer) {
      renderer.gpuInstanceBuffer.destroy?.();
      renderer.stats.activeBufferCount = Math.max(0, renderer.stats.activeBufferCount - 1);
    }
    renderer.gpuUniformBuffer = null;
    renderer.gpuQuadBuffer = null;
    renderer.gpuInstanceBuffer = null;
    renderer.gpuSdfBindGroupLayout = null;
    renderer.gpuSdfPipelineLayout = null;
    renderer.gpuAtlasBindGroupLayout = null;
    renderer.gpuAtlasPipelineLayout = null;
    renderer.gpuSdfPipeline = null;
    renderer.gpuAtlasPipeline = null;
    renderer.gpuClipMaskPipeline = null;
    renderer.gpuSdfStencilPipeline = null;
    renderer.gpuAtlasStencilPipeline = null;
    renderer.gpuSamplers = null;
    renderer.gpuSamplerLinear = null;
    renderer.gpuSdfBindGroup = null;
    renderer.gpuDevice = null;
    renderer.gpuContext = null;
  }
  module.exports = { initWebGPUPipelines, executeWebGPUBatches, cleanupWebGPU };
});

// targets/web/gpu_drawlist_renderer/assets.js
var require_assets = __commonJS((exports, module) => {
  var { ATLAS_SAMPLE_MODE } = require_gpu_drawlist_shaders();
  var { buildTextMaskKey } = require_gpu_drawlist_decoder();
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
  function defaultFontSlotSizePx(slot) {
    return HOST_FONT_SLOT_SIZES[slot] || 16;
  }
  function uploadTexture(renderer, handle, width, height, pixels, options = {}) {
    if (renderer.disposed)
      return false;
    const key = Number(handle);
    const w = Math.max(1, Math.floor(Number(width) || 1));
    const h = Math.max(1, Math.floor(Number(height) || 1));
    const revision = Number(options.revision ?? 1);
    const format = options.format === "alpha8" ? "alpha8" : "rgba8";
    const repeat = options.repeat === true;
    const linear = options.linear !== false;
    const samplerKey = `${repeat ? "repeat" : "clamp"}_${linear ? "linear" : "nearest"}`;
    const existing = renderer.textures.get(key);
    if (existing && existing.revision === revision && existing.width === w && existing.height === h && existing.format === format && existing.repeat === repeat && existing.linear === linear) {
      return false;
    }
    let rgbaBytes;
    if (format === "alpha8") {
      if (!pixels || pixels.byteLength < w * h) {
        throw new Error(`uploadTexture(alpha8) expected at least ${w * h} bytes`);
      }
      rgbaBytes = new Uint8Array(w * h * 4);
      for (let i = 0;i < w * h; i += 1) {
        const a = pixels[i] & 255;
        rgbaBytes[i * 4] = 255;
        rgbaBytes[i * 4 + 1] = 255;
        rgbaBytes[i * 4 + 2] = 255;
        rgbaBytes[i * 4 + 3] = a;
      }
    } else {
      if (!pixels || pixels.byteLength < w * h * 4) {
        throw new Error(`uploadTexture(rgba8) expected at least ${w * h * 4} bytes`);
      }
      rgbaBytes = pixels instanceof Uint8Array ? pixels.subarray(0, w * h * 4) : new Uint8Array(pixels.buffer, pixels.byteOffset || 0, w * h * 4);
    }
    if (existing) {
      renderer.releaseTexture(key);
    }
    let glTex = null;
    let gpuTex = null;
    let gpuBindGroup = null;
    if (renderer.backend === "webgl2" && renderer.gl) {
      const gl = renderer.gl;
      glTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, glTex);
      const filter = linear ? gl.LINEAR : gl.NEAREST;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
      const wrap = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
      gl.pixelStorei?.(gl.UNPACK_ALIGNMENT, 4);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8 ?? gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgbaBytes);
      renderer.stats.textureAllocations += 1;
      renderer.stats.activeTextureCount += 1;
    } else if (renderer.backend === "webgpu" && renderer.gpuDevice) {
      const GPUTextureUsage = globalThis.GPUTextureUsage || { TEXTURE_BINDING: 4, COPY_DST: 2 };
      gpuTex = renderer.gpuDevice.createTexture({
        size: { width: w, height: h, depthOrArrayLayers: 1 },
        format: "rgba8unorm",
        usage: (GPUTextureUsage.TEXTURE_BINDING || 4) | (GPUTextureUsage.COPY_DST || 2)
      });
      renderer.gpuDevice.queue.writeTexture({ texture: gpuTex }, rgbaBytes, { bytesPerRow: w * 4, rowsPerImage: h }, { width: w, height: h, depthOrArrayLayers: 1 });
      const sampler = renderer.gpuSamplers?.[samplerKey] || renderer.gpuSamplerLinear;
      gpuBindGroup = renderer.gpuDevice.createBindGroup({
        layout: renderer.gpuAtlasBindGroupLayout,
        entries: [
          { binding: 0, resource: { buffer: renderer.gpuUniformBuffer } },
          { binding: 1, resource: sampler },
          { binding: 2, resource: gpuTex.createView() }
        ]
      });
      renderer.stats.textureAllocations += 1;
      renderer.stats.activeTextureCount += 1;
    }
    const vramBytes = w * h * 4;
    renderer.textures.set(key, {
      handle: key,
      width: w,
      height: h,
      revision,
      format,
      repeat,
      linear,
      samplerKey,
      rgbaBytes: new Uint8Array(rgbaBytes),
      glTex,
      gpuTex,
      gpuBindGroup,
      vramBytes
    });
    renderer._recomputeVramBytes();
    return true;
  }
  function releaseTexture(renderer, handle) {
    const key = Number(handle);
    const entry = renderer.textures.get(key);
    if (!entry)
      return false;
    if (entry.glTex && renderer.gl) {
      renderer.gl.deleteTexture(entry.glTex);
      renderer.stats.textureReleases += 1;
      renderer.stats.activeTextureCount = Math.max(0, renderer.stats.activeTextureCount - 1);
    }
    if (entry.gpuTex) {
      entry.gpuTex.destroy?.();
      renderer.stats.textureReleases += 1;
      renderer.stats.activeTextureCount = Math.max(0, renderer.stats.activeTextureCount - 1);
    }
    renderer.textures.delete(key);
    renderer._recomputeVramBytes();
    return true;
  }
  function registerBakedGlyphAtlas(renderer, fontSlot, atlas) {
    const slot = Number(fontSlot) >>> 0;
    const glyphMap = atlas.glyphs instanceof Map ? atlas.glyphs : new Map(Object.entries(atlas.glyphs || {}).map(([k, v]) => [Number(k), v]));
    const charMap = atlas.byChar instanceof Map ? atlas.byChar : new Map(Object.entries(atlas.byChar || {}));
    const baseFontSize = Number(atlas.fontSize ?? atlas.baseFontSize) > 0 ? Number(atlas.fontSize ?? atlas.baseFontSize) : defaultFontSlotSizePx(slot);
    renderer.bakedGlyphAtlases.set(slot, {
      textureHandle: Number(atlas.textureHandle),
      atlasWidth: Number(atlas.atlasWidth) || 256,
      atlasHeight: Number(atlas.atlasHeight) || 256,
      lineHeight: Number(atlas.lineHeight) || Math.ceil(baseFontSize * 1.25),
      baseFontSize,
      glyphs: glyphMap,
      byChar: charMap
    });
  }
  function uploadTextMask(renderer, textKey, textureHandle, width, height, alphaBytes, offsetX = 0, offsetY = 0, revision = 1, scale = 1) {
    const resolvedScale = Math.max(1, Math.min(4, Number(scale) || 1));
    renderer.uploadTexture(textureHandle, width, height, alphaBytes, { format: "alpha8", revision });
    renderer.textMaskRegistry.set(String(textKey), {
      textureHandle: Number(textureHandle),
      width: Math.max(1, Math.floor(width)),
      height: Math.max(1, Math.floor(height)),
      offsetX: Number(offsetX) || 0,
      offsetY: Number(offsetY) || 0,
      scale: resolvedScale
    });
    renderer._lastTextMaskScale = resolvedScale;
  }
  function expandTextOps(renderer, ops) {
    const expanded = [];
    for (let i = 0;i < ops.length; i += 1) {
      const op = ops[i];
      if (op.kind === "glyphRun") {
        const atlas = renderer.bakedGlyphAtlases.get(op.fontSlot);
        if (!atlas || !renderer.textures.has(atlas.textureHandle)) {
          return { ok: false, reason: `Missing baked glyph atlas for font slot ${op.fontSlot}` };
        }
        for (const g of op.glyphs) {
          const metric = atlas.glyphs.get(g.gid);
          if (!metric)
            return { ok: false, reason: `Missing baked glyph gid=${g.gid} in slot ${op.fontSlot}` };
          if (metric.w <= 0 || metric.h <= 0)
            continue;
          const gxOff = metric.glyphBearingX !== undefined ? metric.glyphBearingX : metric.bearingX || 0;
          const gyOff = metric.glyphBearingY !== undefined ? metric.glyphBearingY : metric.bearingY || 0;
          expanded.push({
            kind: "atlas",
            textureHandle: atlas.textureHandle,
            sampleMode: ATLAS_SAMPLE_MODE.GLYPH_ALPHA_MASK,
            repeat: false,
            x: g.x + gxOff,
            y: g.y + gyOff,
            w: metric.w,
            h: metric.h,
            u0: metric.u0,
            v0: metric.v0,
            u1: metric.u1,
            v1: metric.v1,
            tint: op.color,
            clip: op.clip,
            roundedClip: op.roundedClip,
            roundedClips: op.roundedClips
          });
        }
      } else if (op.kind === "textRun") {
        if (op.affine) {
          return { ok: false, reason: "TEXT_RUN with affine transform falls back to CPU presenter" };
        }
        const preferredScale = Math.max(1, Math.min(4, Math.round(renderer.dpr)));
        let maskKey = buildTextMaskKey({
          slot: op.fontSlot,
          scale: preferredScale,
          align: op.textAlign,
          boxW: op.w,
          fontSize: op.fontSize,
          lineHeight: op.lineHeight,
          tracking: op.tracking,
          text: op.text
        });
        let mask = renderer.textMaskRegistry.get(maskKey);
        if (!mask && renderer._lastTextMaskScale && renderer._lastTextMaskScale !== preferredScale) {
          maskKey = buildTextMaskKey({
            slot: op.fontSlot,
            scale: renderer._lastTextMaskScale,
            align: op.textAlign,
            boxW: op.w,
            fontSize: op.fontSize,
            lineHeight: op.lineHeight,
            tracking: op.tracking,
            text: op.text
          });
          mask = renderer.textMaskRegistry.get(maskKey);
        }
        if (mask && renderer.textures.has(mask.textureHandle)) {
          const invScale = 1 / Math.max(1, Number(mask.scale) || renderer.dpr || 1);
          expanded.push({
            kind: "atlas",
            textureHandle: mask.textureHandle,
            sampleMode: ATLAS_SAMPLE_MODE.GLYPH_ALPHA_MASK,
            repeat: false,
            x: op.x + mask.offsetX * invScale,
            y: op.y + mask.offsetY * invScale,
            w: mask.width * invScale,
            h: mask.height * invScale,
            u0: 0,
            v0: 0,
            u1: 1,
            v1: 1,
            tint: op.color,
            clip: op.clip,
            roundedClip: op.roundedClip,
            roundedClips: op.roundedClips
          });
          continue;
        }
        const atlas = renderer.bakedGlyphAtlases.get(op.fontSlot);
        if (!atlas || !renderer.textures.has(atlas.textureHandle)) {
          return { ok: false, reason: `TEXT_RUN slot ${op.fontSlot} has no baked glyph atlas or mask` };
        }
        const baseSize = atlas.baseFontSize || defaultFontSlotSizePx(op.fontSlot);
        const scale = op.fontSize && op.fontSize > 0 && baseSize > 0 ? op.fontSize / baseSize : 1;
        const lines = op.text.split(`
`);
        const lh = op.lineHeight || atlas.lineHeight * scale;
        const tracking = op.tracking || 0;
        for (let lineIdx = 0;lineIdx < lines.length; lineIdx += 1) {
          const line = lines[lineIdx];
          const chars = Array.from(line);
          let lineW = 0;
          const metrics = [];
          for (const ch of chars) {
            const metric = atlas.byChar.get(ch) ?? atlas.glyphs.get(ch.codePointAt(0));
            if (!metric)
              return { ok: false, reason: `Missing baked glyph for char "${ch}" in slot ${op.fontSlot}` };
            metrics.push(metric);
            lineW += (metric.advance ?? metric.w) * scale;
          }
          if (metrics.length > 1) {
            lineW += (metrics.length - 1) * tracking;
          }
          let penX = op.x;
          if (op.textAlign === 1)
            penX += Math.max(0, (op.w - lineW) * 0.5);
          else if (op.textAlign === 2)
            penX += Math.max(0, op.w - lineW);
          const lineY = op.y + lineIdx * lh;
          for (let ci = 0;ci < metrics.length; ci += 1) {
            const metric = metrics[ci];
            if (metric.w > 0 && metric.h > 0) {
              expanded.push({
                kind: "atlas",
                textureHandle: atlas.textureHandle,
                sampleMode: ATLAS_SAMPLE_MODE.GLYPH_ALPHA_MASK,
                repeat: false,
                x: penX + (metric.bearingX || 0) * scale,
                y: lineY + (metric.bearingY || 0) * scale,
                w: metric.w * scale,
                h: metric.h * scale,
                u0: metric.u0,
                v0: metric.v0,
                u1: metric.u1,
                v1: metric.v1,
                tint: op.color,
                clip: op.clip,
                roundedClip: op.roundedClip,
                roundedClips: op.roundedClips
              });
            }
            penX += (metric.advance ?? metric.w) * scale + (ci + 1 < metrics.length ? tracking : 0);
          }
        }
      } else if (op.kind === "atlas") {
        if (!renderer.textures.has(op.textureHandle)) {
          return { ok: false, reason: `Missing texture handle ${op.textureHandle}` };
        }
        expanded.push(op);
      } else {
        expanded.push(op);
      }
    }
    return { ok: true, ops: expanded };
  }
  module.exports = {
    defaultFontSlotSizePx,
    uploadTexture,
    releaseTexture,
    registerBakedGlyphAtlas,
    uploadTextMask,
    expandTextOps
  };
});

// targets/web/gpu_drawlist_renderer/reference.js
var require_reference = __commonJS((exports, module) => {
  var {
    SDF_SHAPE_KIND,
    ATLAS_SAMPLE_MODE,
    smoothstep,
    sdRoundedBox,
    evalGradientColor
  } = require_gpu_drawlist_shaders();
  var { decodeDrawList } = require_gpu_drawlist_decoder();
  var { clampDpr } = require_geometry();
  var { defaultFontSlotSizePx } = require_assets();
  function blendPremultipliedOver(dst, idx, pR, pG, pB, sa) {
    if (sa <= 0.0005)
      return;
    const dr = dst[idx] / 255;
    const dg = dst[idx + 1] / 255;
    const db = dst[idx + 2] / 255;
    const da = dst[idx + 3] / 255;
    const inv = 1 - sa;
    const outA = sa + da * inv;
    if (outA <= 0.000001)
      return;
    const outR = (pR + dr * da * inv) / outA;
    const outG = (pG + dg * da * inv) / outA;
    const outB = (pB + db * da * inv) / outA;
    dst[idx] = Math.max(0, Math.min(255, Math.round(outR * 255)));
    dst[idx + 1] = Math.max(0, Math.min(255, Math.round(outG * 255)));
    dst[idx + 2] = Math.max(0, Math.min(255, Math.round(outB * 255)));
    dst[idx + 3] = Math.max(0, Math.min(255, Math.round(outA * 255)));
  }
  function sampleTextureBilinear(tex, u, v, repeat) {
    let uu = repeat ? u - Math.floor(u) : Math.max(0, Math.min(1, u));
    let vv = repeat ? v - Math.floor(v) : Math.max(0, Math.min(1, v));
    const fx = uu * tex.width - 0.5;
    const fy = vv * tex.height - 0.5;
    const x0 = Math.max(0, Math.min(tex.width - 1, Math.floor(fx)));
    const y0 = Math.max(0, Math.min(tex.height - 1, Math.floor(fy)));
    const x1 = Math.max(0, Math.min(tex.width - 1, x0 + 1));
    const y1 = Math.max(0, Math.min(tex.height - 1, y0 + 1));
    const tx = Math.max(0, Math.min(1, fx - x0));
    const ty = Math.max(0, Math.min(1, fy - y0));
    const i00 = (y0 * tex.width + x0) * 4;
    const i10 = (y0 * tex.width + x1) * 4;
    const i01 = (y1 * tex.width + x0) * 4;
    const i11 = (y1 * tex.width + x1) * 4;
    const b = tex.rgbaBytes;
    const out = [0, 0, 0, 0];
    for (let c = 0;c < 4; c += 1) {
      const top = b[i00 + c] + (b[i10 + c] - b[i00 + c]) * tx;
      const bot = b[i01 + c] + (b[i11 + c] - b[i01 + c]) * tx;
      out[c] = (top + (bot - top) * ty) / 255;
    }
    return out;
  }
  function rasterizeDrawListReference(words, logicalWidth, logicalHeight, {
    dpr = 1,
    clearColor = [0, 0, 0, 1],
    textures = new Map,
    bakedGlyphAtlases = new Map
  } = {}) {
    const ratio = clampDpr(dpr);
    const bw = Math.max(1, Math.round(logicalWidth * ratio));
    const bh = Math.max(1, Math.round(logicalHeight * ratio));
    const rgba = new Uint8Array(bw * bh * 4);
    const cr = Math.round(clearColor[0] * 255);
    const cg = Math.round(clearColor[1] * 255);
    const cb = Math.round(clearColor[2] * 255);
    const ca = Math.round(clearColor[3] * 255);
    for (let i = 0;i < bw * bh; i += 1) {
      rgba[i * 4] = cr;
      rgba[i * 4 + 1] = cg;
      rgba[i * 4 + 2] = cb;
      rgba[i * 4 + 3] = ca;
    }
    const decoded = decodeDrawList(words, logicalWidth, logicalHeight, { allowBakedGlyphRuns: true });
    if (!decoded.supported) {
      return { width: bw, height: bh, rgba, supported: false, fallbackReason: decoded.fallbackReason };
    }
    const ops = [];
    for (const op of decoded.ops) {
      if (op.kind === "glyphRun") {
        const atlas = bakedGlyphAtlases.get(op.fontSlot);
        if (!atlas)
          continue;
        for (const g of op.glyphs) {
          const m = atlas.glyphs.get(g.gid);
          if (!m || m.w <= 0 || m.h <= 0)
            continue;
          const gxOff = m.glyphBearingX !== undefined ? m.glyphBearingX : m.bearingX || 0;
          const gyOff = m.glyphBearingY !== undefined ? m.glyphBearingY : m.bearingY || 0;
          ops.push({
            kind: "atlas",
            textureHandle: atlas.textureHandle,
            sampleMode: ATLAS_SAMPLE_MODE.GLYPH_ALPHA_MASK,
            repeat: false,
            x: g.x + gxOff,
            y: g.y + gyOff,
            w: m.w,
            h: m.h,
            u0: m.u0,
            v0: m.v0,
            u1: m.u1,
            v1: m.v1,
            tint: op.color,
            clip: op.clip,
            roundedClips: op.roundedClips
          });
        }
      } else if (op.kind === "textRun") {
        const atlas = bakedGlyphAtlases.get(op.fontSlot);
        if (!atlas)
          continue;
        const baseSize = Number(atlas.baseFontSize ?? atlas.fontSize) || defaultFontSlotSizePx(op.fontSlot);
        const scale = op.fontSize && op.fontSize > 0 && baseSize > 0 ? op.fontSize / baseSize : 1;
        const lines = op.text.split(`
`);
        const lh = op.lineHeight || (atlas.lineHeight || 20) * scale;
        const tracking = op.tracking || 0;
        for (let lineIdx = 0;lineIdx < lines.length; lineIdx += 1) {
          const chars = Array.from(lines[lineIdx]);
          const metrics = [];
          let lineW = 0;
          for (const ch of chars) {
            const m = atlas.byChar?.get(ch) ?? atlas.glyphs.get(ch.codePointAt(0));
            if (!m)
              continue;
            metrics.push(m);
            lineW += (m.advance ?? m.w) * scale;
          }
          if (metrics.length > 1)
            lineW += (metrics.length - 1) * tracking;
          let penX = op.x;
          if (op.textAlign === 1)
            penX += Math.max(0, (op.w - lineW) * 0.5);
          else if (op.textAlign === 2)
            penX += Math.max(0, op.w - lineW);
          const lineY = op.y + lineIdx * lh;
          for (let ci = 0;ci < metrics.length; ci += 1) {
            const m = metrics[ci];
            if (m.w > 0 && m.h > 0) {
              ops.push({
                kind: "atlas",
                textureHandle: atlas.textureHandle,
                sampleMode: ATLAS_SAMPLE_MODE.GLYPH_ALPHA_MASK,
                repeat: false,
                x: penX + (m.bearingX || 0) * scale,
                y: lineY + (m.bearingY || 0) * scale,
                w: m.w * scale,
                h: m.h * scale,
                u0: m.u0,
                v0: m.v0,
                u1: m.u1,
                v1: m.v1,
                tint: op.color,
                clip: op.clip,
                roundedClips: op.roundedClips
              });
            }
            penX += (m.advance ?? m.w) * scale + (ci + 1 < metrics.length ? tracking : 0);
          }
        }
      } else {
        ops.push(op);
      }
    }
    const aa = 0.5 / ratio;
    for (const op of ops) {
      const clipX0 = Math.max(0, Math.floor(op.clip.x * ratio));
      const clipY0 = Math.max(0, Math.floor(op.clip.y * ratio));
      const clipX1 = Math.min(bw, Math.ceil((op.clip.x + op.clip.w) * ratio));
      const clipY1 = Math.min(bh, Math.ceil((op.clip.y + op.clip.h) * ratio));
      if (clipX1 <= clipX0 || clipY1 <= clipY0)
        continue;
      const rcStack = Array.isArray(op.roundedClips) && op.roundedClips.length > 0 ? op.roundedClips : op.roundedClip ? [op.roundedClip] : null;
      const passesRoundedClip = (lx, ly) => {
        if (!rcStack)
          return true;
        for (let i = 0;i < rcStack.length; i += 1) {
          const rc = rcStack[i];
          const rHalfW = rc.w * 0.5;
          const rHalfH = rc.h * 0.5;
          const d = sdRoundedBox(lx - (rc.x + rHalfW), ly - (rc.y + rHalfH), rHalfW, rHalfH, Math.min(rc.radius, Math.min(rHalfW, rHalfH)));
          if (d > 0)
            return false;
        }
        return true;
      };
      if (op.kind === "sdf") {
        const pad = op.shapeKind === SDF_SHAPE_KIND.SHADOW ? op.param3 * 2.5 + 2 : 1;
        const x0 = Math.max(clipX0, Math.floor((op.x - pad) * ratio));
        const y0 = Math.max(clipY0, Math.floor((op.y - pad) * ratio));
        const x1 = Math.min(clipX1, Math.ceil((op.x + op.w + pad) * ratio));
        const y1 = Math.min(clipY1, Math.ceil((op.y + op.h + pad) * ratio));
        const halfW = op.w * 0.5;
        const halfH = op.h * 0.5;
        const radius = Math.max(0, Math.min(op.radius || 0, Math.min(halfW, halfH)));
        for (let py = y0;py < y1; py += 1) {
          const ly = (py + 0.5) / ratio;
          const localY = ly - op.y;
          const pY = localY - halfH;
          for (let px = x0;px < x1; px += 1) {
            const lx = (px + 0.5) / ratio;
            if (!passesRoundedClip(lx, ly))
              continue;
            const localX = lx - op.x;
            const pX = localX - halfW;
            const dist = sdRoundedBox(pX, pY, halfW, halfH, radius);
            let coverage = 0;
            let color = op.color0;
            if (op.shapeKind === SDF_SHAPE_KIND.SHADOW) {
              const sigma = Math.max(op.param3 || 0.5, 0.5);
              coverage = 1 - smoothstep(-sigma, sigma * 1.5, dist);
            } else {
              const outerCov = 1 - smoothstep(-aa, aa, dist);
              coverage = outerCov;
              if (op.borderWidth > 0) {
                const maxHalf = Math.min(halfW, halfH);
                const bw2 = Math.max(0, Math.min(op.borderWidth, maxHalf));
                const innerHalfW = Math.max(0, halfW - bw2);
                const innerHalfH = Math.max(0, halfH - bw2);
                if (innerHalfW > 0 && innerHalfH > 0) {
                  const innerR = Math.max(0, Math.min(radius - bw2, Math.min(innerHalfW, innerHalfH)));
                  const innerDist = sdRoundedBox(pX, pY, innerHalfW, innerHalfH, innerR);
                  const innerCov = 1 - smoothstep(-aa, aa, innerDist);
                  coverage = Math.max(0, Math.min(1, outerCov - innerCov));
                } else {
                  coverage = outerCov;
                }
              }
              if (coverage <= 0.0005)
                continue;
              if (op.shapeKind === SDF_SHAPE_KIND.LINEAR_GRADIENT) {
                const uvX = localX / Math.max(op.w, 1);
                const uvY = localY / Math.max(op.h, 1);
                let t = 1 - uvY;
                if (op.param3 === 1)
                  t = uvY;
                else if (op.param3 === 2)
                  t = 1 - uvX;
                else if (op.param3 === 3)
                  t = uvX;
                color = evalGradientColor(t, op.color0, op.color1, op.color2, op.viaPos);
              } else if (op.shapeKind === SDF_SHAPE_KIND.RADIAL_GRADIENT) {
                const t = Math.hypot(pX / Math.max(halfW, 1), pY / Math.max(halfH, 1));
                color = evalGradientColor(t, op.color0, op.color1, op.color2, op.viaPos);
              }
            }
            const alpha = color[3] * coverage;
            if (alpha > 0.0005) {
              const idx = (py * bw + px) * 4;
              blendPremultipliedOver(rgba, idx, color[0] * alpha, color[1] * alpha, color[2] * alpha, alpha);
            }
          }
        }
      } else if (op.kind === "atlas") {
        const tex = textures.get(op.textureHandle);
        if (!tex)
          continue;
        const x0 = Math.max(clipX0, Math.floor(op.x * ratio));
        const y0 = Math.max(clipY0, Math.floor(op.y * ratio));
        const x1 = Math.min(clipX1, Math.ceil((op.x + op.w) * ratio));
        const y1 = Math.min(clipY1, Math.ceil((op.y + op.h) * ratio));
        for (let py = y0;py < y1; py += 1) {
          const ly = (py + 0.5) / ratio;
          const vy = (ly - op.y) / Math.max(op.h, 0.000001);
          const v = op.v0 + (op.v1 - op.v0) * vy;
          for (let px = x0;px < x1; px += 1) {
            const lx = (px + 0.5) / ratio;
            if (!passesRoundedClip(lx, ly))
              continue;
            const vx = (lx - op.x) / Math.max(op.w, 0.000001);
            const u = op.u0 + (op.u1 - op.u0) * vx;
            const texel = sampleTextureBilinear(tex, u, v, op.repeat);
            const idx = (py * bw + px) * 4;
            if (op.sampleMode === ATLAS_SAMPLE_MODE.GLYPH_ALPHA_MASK) {
              const cov = Math.max(texel[3], texel[0]);
              const alpha = op.tint[3] * cov;
              if (alpha > 0.0005) {
                blendPremultipliedOver(rgba, idx, op.tint[0] * alpha, op.tint[1] * alpha, op.tint[2] * alpha, alpha);
              }
            } else {
              const alpha = texel[3] * op.tint[3];
              if (alpha > 0.0005) {
                blendPremultipliedOver(rgba, idx, texel[0] * op.tint[0] * alpha, texel[1] * op.tint[1] * alpha, texel[2] * op.tint[2] * alpha, alpha);
              }
            }
          }
        }
      }
    }
    return { width: bw, height: bh, rgba, supported: true, fallbackReason: null };
  }
  function computeRgbaSsim(rgbaA, rgbaB, width, height) {
    const n = width * height;
    if (n <= 0 || rgbaA.length < n * 4 || rgbaB.length < n * 4)
      return 0;
    let sumA = 0;
    let sumB = 0;
    const lumA = new Float64Array(n);
    const lumB = new Float64Array(n);
    for (let i = 0;i < n; i += 1) {
      const o = i * 4;
      const a = 0.2126 * rgbaA[o] + 0.7152 * rgbaA[o + 1] + 0.0722 * rgbaA[o + 2];
      const b = 0.2126 * rgbaB[o] + 0.7152 * rgbaB[o + 1] + 0.0722 * rgbaB[o + 2];
      lumA[i] = a;
      lumB[i] = b;
      sumA += a;
      sumB += b;
    }
    const meanA = sumA / n;
    const meanB = sumB / n;
    let varA = 0;
    let varB = 0;
    let covAB = 0;
    for (let i = 0;i < n; i += 1) {
      const da = lumA[i] - meanA;
      const db = lumB[i] - meanB;
      varA += da * da;
      varB += db * db;
      covAB += da * db;
    }
    const denomN = Math.max(1, n - 1);
    varA /= denomN;
    varB /= denomN;
    covAB /= denomN;
    const C1 = (0.01 * 255) ** 2;
    const C2 = (0.03 * 255) ** 2;
    const num = (2 * meanA * meanB + C1) * (2 * covAB + C2);
    const den = (meanA * meanA + meanB * meanB + C1) * (varA + varB + C2);
    return den === 0 ? 1 : num / den;
  }
  module.exports = { rasterizeDrawListReference, computeRgbaSsim };
});

// targets/web/gpu_drawlist_renderer.js
var require_gpu_drawlist_renderer = __commonJS((exports, module) => {
  var { decodeDrawList, compileDrawBatches } = require_gpu_drawlist_decoder();
  var { PocketGpuPresenter } = require_gpu_presenter();
  var {
    DEFAULT_MAX_TEXTURE_SIZE,
    clampDpr,
    buildOrthoMatrix,
    computePhysicalScissor,
    packSdfInstances,
    packAtlasInstances
  } = require_geometry();
  var { initWebGL2Pipelines, executeWebGL2Batches, cleanupWebGL2 } = require_webgl2();
  var { initWebGPUPipelines, executeWebGPUBatches, cleanupWebGPU } = require_webgpu();
  var {
    uploadTexture,
    releaseTexture,
    registerBakedGlyphAtlas,
    uploadTextMask,
    expandTextOps
  } = require_assets();
  var { rasterizeDrawListReference, computeRgbaSsim } = require_reference();
  async function validateWebGPUInitialization(device, initialize) {
    if (typeof device.pushErrorScope !== "function" || typeof device.popErrorScope !== "function") {
      return initialize();
    }
    device.pushErrorScope("validation");
    let result;
    let error;
    try {
      result = initialize();
    } finally {
      error = await device.popErrorScope();
    }
    if (error)
      throw new Error(error.message);
    return result;
  }

  class PocketGpuDrawListRenderer {
    constructor(options = {}) {
      if (!options.canvas || typeof options.canvas.getContext !== "function") {
        throw new TypeError("PocketGpuDrawListRenderer requires a Canvas or OffscreenCanvas");
      }
      this.canvas = options.canvas;
      const requestedBackend = typeof options.backend === "string" ? options.backend.toLowerCase() : "auto";
      this.preferWebGPU = requestedBackend === "webgl2" || requestedBackend === "canvas2d" ? false : options.preferWebGPU !== false;
      this.allowWebGL2 = requestedBackend === "canvas2d" ? false : options.allowWebGL2 !== false;
      this.injectedGpuDevice = options.gpuDevice || null;
      this.injectedGpuContext = options.gpuContext || null;
      this.injectedGpuFormat = options.gpuFormat || "bgra8unorm";
      this.alpha = options.alpha === true;
      this.preserveDrawingBuffer = options.preserveDrawingBuffer === true;
      this.clock = typeof options.clock === "function" ? options.clock : () => performance.now();
      this.navigatorObj = options.navigator || globalThis.navigator || null;
      this.backend = "none";
      this.initialized = false;
      this.disposed = false;
      this.logicalWidth = Math.max(1, Math.floor(Number(options.width) || this.canvas.width || 1));
      this.logicalHeight = Math.max(1, Math.floor(Number(options.height) || this.canvas.height || 1));
      this.dpr = clampDpr(options.devicePixelRatio ?? 1);
      this.maxTextureSize = DEFAULT_MAX_TEXTURE_SIZE;
      this.backingWidth = 1;
      this.backingHeight = 1;
      this.projectionMatrix = buildOrthoMatrix(this.logicalWidth, this.logicalHeight);
      this.gl = null;
      this.glSdfProgram = null;
      this.glAtlasProgram = null;
      this.glSdfViewportLoc = null;
      this.glAtlasViewportLoc = null;
      this.glAtlasSamplerLoc = null;
      this.glQuadVbo = null;
      this.glInstanceVbo = null;
      this.glInstanceCapacityBytes = 0;
      this.glSdfVao = null;
      this.glAtlasVao = null;
      this.glOffscreenFbo = null;
      this.glOffscreenColorTex = null;
      this.glOffscreenDepthStencilRb = null;
      this.glOffscreenWidth = 0;
      this.glOffscreenHeight = 0;
      this.gpuDevice = null;
      this.gpuContext = null;
      this.gpuFormat = "bgra8unorm";
      this.gpuSdfBindGroupLayout = null;
      this.gpuSdfPipelineLayout = null;
      this.gpuAtlasBindGroupLayout = null;
      this.gpuAtlasPipelineLayout = null;
      this.gpuSdfPipeline = null;
      this.gpuAtlasPipeline = null;
      this.gpuClipMaskPipeline = null;
      this.gpuSdfStencilPipeline = null;
      this.gpuAtlasStencilPipeline = null;
      this._lastTextMaskScale = null;
      this.gpuUniformBuffer = null;
      this.gpuQuadBuffer = null;
      this.gpuInstanceBuffer = null;
      this.gpuInstanceCapacityBytes = 0;
      this.gpuSamplers = null;
      this.gpuSamplerLinear = null;
      this.gpuSdfBindGroup = null;
      this.gpuStencilTexture = null;
      this.gpuStencilWidth = 0;
      this.gpuStencilHeight = 0;
      this.presenter = null;
      this.drawListInitializationError = null;
      this._lastFrame = null;
      this.textures = new Map;
      this.bakedGlyphAtlases = new Map;
      this.textMaskRegistry = new Map;
      this.stats = {
        backend: "none",
        gpuFrames: 0,
        fallbackFrames: 0,
        lastFallbackReason: null,
        totalDrawCalls: 0,
        totalInstances: 0,
        lastDrawCalls: 0,
        lastInstances: 0,
        lastBatchCount: 0,
        lastDecodeMs: 0,
        lastBatchMs: 0,
        lastUploadMs: 0,
        lastGpuSubmitMs: 0,
        lastFrameMs: 0,
        resizeCount: 0,
        textureAllocations: 0,
        textureReleases: 0,
        activeTextureCount: 0,
        activeFboCount: 0,
        activeBufferCount: 0,
        vramBytes: 0
      };
    }
    async init() {
      if (this.disposed)
        throw new Error("PocketGpuDrawListRenderer is disposed");
      if (this.initialized)
        return this.getStatus();
      if (this.preferWebGPU && (this.injectedGpuDevice || this.navigatorObj?.gpu?.requestAdapter)) {
        await this._initWebGPU();
      }
      if (this.backend === "none" && this.allowWebGL2) {
        this._initWebGL2();
      }
      if (this.backend === "none") {
        const ctx2d = this.canvas.getContext("2d", { alpha: true });
        this.backend = ctx2d ? "canvas2d-fallback" : "none";
        if (ctx2d) {
          this.presenter = new PocketGpuPresenter({
            backend: "canvas2d",
            canvas2d: ctx2d,
            alpha: this.alpha,
            clock: this.clock
          });
        }
      }
      this.stats.backend = this.backend;
      this.initialized = true;
      this.resize(this.logicalWidth, this.logicalHeight, this.dpr, { force: true });
      return this.getStatus();
    }
    async _initWebGPU() {
      let presenter = null;
      try {
        const device = this.injectedGpuDevice || await (await this.navigatorObj.gpu.requestAdapter())?.requestDevice?.();
        if (!device)
          return;
        const format = this.injectedGpuDevice ? this.injectedGpuFormat : this.navigatorObj?.gpu?.getPreferredCanvasFormat?.() || "bgra8unorm";
        this.gpuDevice = device;
        this.gpuFormat = format;
        presenter = await validateWebGPUInitialization(device, () => new PocketGpuPresenter({
          backend: "webgpu",
          gpuDevice: device,
          gpuFormat: format,
          alpha: this.alpha,
          clock: this.clock
        }));
        let backend = "webgpu";
        try {
          await validateWebGPUInitialization(device, () => initWebGPUPipelines(this));
        } catch (error) {
          this.drawListInitializationError = `WebGPU DrawList initialization failed: ${error.message}`;
          cleanupWebGPU(this);
          backend = "webgpu-fallback";
        }
        const context = this.injectedGpuContext || this.canvas.getContext("webgpu");
        if (!context) {
          presenter.dispose();
          cleanupWebGPU(this);
          return;
        }
        this.gpuDevice = device;
        this.gpuContext = context;
        this.maxTextureSize = Number(device.limits?.maxTextureDimension2D) || DEFAULT_MAX_TEXTURE_SIZE;
        presenter.gpuContext = context;
        this.presenter = presenter;
        this.backend = backend;
      } catch (_) {
        presenter?.dispose();
        cleanupWebGPU(this);
      }
    }
    _initWebGL2() {
      const gl = this.canvas.getContext("webgl2", {
        alpha: true,
        premultipliedAlpha: true,
        stencil: true,
        depth: false,
        antialias: false,
        preserveDrawingBuffer: this.preserveDrawingBuffer
      });
      if (!gl)
        return;
      this.gl = gl;
      this.maxTextureSize = Number(gl.getParameter?.(gl.MAX_TEXTURE_SIZE)) || DEFAULT_MAX_TEXTURE_SIZE;
      this.presenter = new PocketGpuPresenter({
        backend: "webgl2",
        gl,
        alpha: this.alpha,
        clock: this.clock
      });
      try {
        initWebGL2Pipelines(this);
        this.backend = "webgl2";
      } catch (error) {
        this.drawListInitializationError = `WebGL2 DrawList initialization failed: ${error.message}`;
        cleanupWebGL2(this);
        this.backend = "webgl2-fallback";
      }
    }
    _releaseOffscreenTargets() {
      if (this.gl) {
        if (this.glOffscreenFbo) {
          this.gl.deleteFramebuffer?.(this.glOffscreenFbo);
          this.glOffscreenFbo = null;
          this.stats.activeFboCount = Math.max(0, this.stats.activeFboCount - 1);
        }
        if (this.glOffscreenColorTex) {
          this.gl.deleteTexture?.(this.glOffscreenColorTex);
          this.glOffscreenColorTex = null;
          this.stats.textureReleases += 1;
          this.stats.activeTextureCount = Math.max(0, this.stats.activeTextureCount - 1);
        }
        if (this.glOffscreenDepthStencilRb) {
          this.gl.deleteRenderbuffer?.(this.glOffscreenDepthStencilRb);
          this.glOffscreenDepthStencilRb = null;
        }
        this.glOffscreenWidth = 0;
        this.glOffscreenHeight = 0;
      }
      if (this.gpuStencilTexture) {
        this.gpuStencilTexture.destroy?.();
        this.gpuStencilTexture = null;
        this.gpuStencilWidth = 0;
        this.gpuStencilHeight = 0;
        this.stats.textureReleases += 1;
        this.stats.activeTextureCount = Math.max(0, this.stats.activeTextureCount - 1);
      }
      this._recomputeVramBytes();
    }
    _recomputeVramBytes() {
      let bytes = 0;
      for (const entry of this.textures.values()) {
        bytes += entry.vramBytes || 0;
      }
      if (this.glOffscreenColorTex) {
        bytes += this.glOffscreenWidth * this.glOffscreenHeight * 4;
      }
      if (this.glOffscreenDepthStencilRb) {
        bytes += this.glOffscreenWidth * this.glOffscreenHeight * 4;
      }
      if (this.gpuStencilTexture) {
        bytes += this.gpuStencilWidth * this.gpuStencilHeight * 4;
      }
      if (this.presenter) {
        const pStats = typeof this.presenter.getStats === "function" ? this.presenter.getStats() : typeof this.presenter.stats === "function" ? this.presenter.stats() : this.presenter.stats;
        bytes += pStats?.vramBytes || 0;
      }
      this.stats.vramBytes = bytes;
    }
    resize(logicalWidth, logicalHeight, devicePixelRatio = this.dpr, { force = false } = {}) {
      if (this.disposed)
        return this.getViewportState();
      const nextLogicalW = Math.max(1, Math.floor(Number(logicalWidth) || this.logicalWidth || 1));
      const nextLogicalH = Math.max(1, Math.floor(Number(logicalHeight) || this.logicalHeight || 1));
      const nextDpr = clampDpr(devicePixelRatio);
      const maxDim = Math.max(1, this.maxTextureSize || DEFAULT_MAX_TEXTURE_SIZE);
      const nextBackingW = Math.max(1, Math.min(maxDim, Math.round(nextLogicalW * nextDpr)));
      const nextBackingH = Math.max(1, Math.min(maxDim, Math.round(nextLogicalH * nextDpr)));
      const changed = force || nextLogicalW !== this.logicalWidth || nextLogicalH !== this.logicalHeight || nextDpr !== this.dpr || nextBackingW !== this.backingWidth || nextBackingH !== this.backingHeight;
      if (!changed)
        return this.getViewportState();
      this.logicalWidth = nextLogicalW;
      this.logicalHeight = nextLogicalH;
      this.dpr = nextDpr;
      this.backingWidth = nextBackingW;
      this.backingHeight = nextBackingH;
      this.projectionMatrix = buildOrthoMatrix(nextLogicalW, nextLogicalH);
      if (this.canvas.width !== nextBackingW)
        this.canvas.width = nextBackingW;
      if (this.canvas.height !== nextBackingH)
        this.canvas.height = nextBackingH;
      if (this.backend === "webgl2" && this.gl) {
        this.gl.viewport(0, 0, nextBackingW, nextBackingH);
      } else if (this.gpuDevice && this.gpuContext) {
        this.gpuContext.configure?.({
          device: this.gpuDevice,
          format: this.gpuFormat,
          alphaMode: "premultiplied"
        });
        if (this.gpuUniformBuffer) {
          this.gpuDevice.queue.writeBuffer(this.gpuUniformBuffer, 0, new Float32Array([nextLogicalW, nextLogicalH, 0, 0]));
        }
      }
      if (this.glOffscreenFbo || this.gpuStencilTexture) {
        this._releaseOffscreenTargets();
      }
      this.presenter?.resize(nextBackingW, nextBackingH);
      this.stats.resizeCount += 1;
      this._recomputeVramBytes();
      return this.getViewportState();
    }
    getViewportState() {
      return {
        logicalWidth: this.logicalWidth,
        logicalHeight: this.logicalHeight,
        dpr: this.dpr,
        backingWidth: this.backingWidth,
        backingHeight: this.backingHeight,
        projectionMatrix: new Float32Array(this.projectionMatrix)
      };
    }
    uploadTexture(handle, width, height, pixels, options = {}) {
      return uploadTexture(this, handle, width, height, pixels, options);
    }
    releaseTexture(handle) {
      return releaseTexture(this, handle);
    }
    registerBakedGlyphAtlas(fontSlot, atlas) {
      return registerBakedGlyphAtlas(this, fontSlot, atlas);
    }
    uploadTextMask(textKey, textureHandle, width, height, alphaBytes, offsetX = 0, offsetY = 0, revision = 1, scale = 1) {
      return uploadTextMask(this, textKey, textureHandle, width, height, alphaBytes, offsetX, offsetY, revision, scale);
    }
    _expandTextOps(ops) {
      return expandTextOps(this, ops);
    }
    renderFrame({
      drawListWords,
      clearColor = [0, 0, 0, 0],
      fallbackPixels = null,
      fallbackWidth = this.backingWidth,
      fallbackHeight = this.backingHeight,
      renderFallback = null
    } = {}) {
      if (this.disposed)
        throw new Error("PocketGpuDrawListRenderer is disposed");
      const frameStart = this.clock();
      const doFallback = (reason) => {
        let pixels = fallbackPixels;
        let fw = fallbackWidth;
        let fh = fallbackHeight;
        if (!pixels && typeof renderFallback === "function") {
          const res = renderFallback();
          if (res && res.pixels) {
            pixels = res.pixels;
            fw = res.width || fw;
            fh = res.height || fh;
          }
        }
        let presentRes = { ok: false, uploadMs: 0 };
        if (pixels && this.presenter) {
          presentRes = this.presenter.presentRgba(pixels, fw, fh, this.backingWidth, this.backingHeight);
        }
        const totalMs2 = Math.max(0, this.clock() - frameStart);
        this.stats.fallbackFrames += 1;
        this.stats.lastFallbackReason = reason;
        this.stats.lastUploadMs = presentRes.uploadMs || 0;
        this.stats.lastFrameMs = totalMs2;
        this.stats.lastDrawCalls = presentRes.ok ? 1 : 0;
        this.stats.lastInstances = 0;
        this.stats.lastBatchCount = 0;
        this._lastFrame = presentRes.ok ? { path: "fallback-presenter" } : null;
        return {
          path: "fallback-presenter",
          backend: this.backend,
          ok: presentRes.ok,
          fallbackReason: reason,
          uploadMs: presentRes.uploadMs || 0,
          frameMs: totalMs2
        };
      };
      if (this.backend !== "webgl2" && this.backend !== "webgpu") {
        return doFallback(this.drawListInitializationError || `GPU DrawList backend unavailable (${this.backend})`);
      }
      if (!drawListWords || drawListWords.length === 0) {
        return doFallback("Empty DrawList");
      }
      const decodeStart = this.clock();
      const decoded = decodeDrawList(drawListWords, this.logicalWidth, this.logicalHeight, {
        allowBakedGlyphRuns: true
      });
      const decodeMs = Math.max(0, this.clock() - decodeStart);
      if (!decoded.supported) {
        this.stats.lastDecodeMs = decodeMs;
        return doFallback(decoded.fallbackReason || `Unsupported DrawOp ${decoded.unsupportedOpcode}`);
      }
      const batchStart = this.clock();
      const expanded = this._expandTextOps(decoded.ops);
      if (!expanded.ok) {
        this.stats.lastDecodeMs = decodeMs;
        return doFallback(expanded.reason);
      }
      const batches = compileDrawBatches(expanded.ops);
      const batchMs = Math.max(0, this.clock() - batchStart);
      const submitStart = this.clock();
      const exec = this.backend === "webgpu" ? executeWebGPUBatches(this, batches, clearColor) : executeWebGL2Batches(this, batches, clearColor);
      if (!exec || exec.ok === false) {
        return doFallback(exec?.reason || "GPU batch execution failed");
      }
      const gpuSubmitMs = Math.max(0, this.clock() - submitStart - exec.uploadMs);
      const totalMs = Math.max(0, this.clock() - frameStart);
      this._lastFrame = {
        path: "gpu-drawlist",
        batches,
        clearColor: [...clearColor]
      };
      this.stats.gpuFrames += 1;
      this.stats.lastFallbackReason = null;
      this.stats.totalDrawCalls += exec.drawCalls;
      this.stats.totalInstances += exec.instances;
      this.stats.lastDrawCalls = exec.drawCalls;
      this.stats.lastInstances = exec.instances;
      this.stats.lastBatchCount = batches.length;
      this.stats.lastDecodeMs = decodeMs;
      this.stats.lastBatchMs = batchMs;
      this.stats.lastUploadMs = exec.uploadMs;
      this.stats.lastGpuSubmitMs = gpuSubmitMs;
      this.stats.lastFrameMs = totalMs;
      return {
        path: "gpu-drawlist",
        backend: this.backend,
        ok: true,
        fallbackReason: null,
        drawCalls: exec.drawCalls,
        instances: exec.instances,
        batchCount: batches.length,
        decodeMs,
        batchMs,
        uploadMs: exec.uploadMs,
        gpuSubmitMs,
        frameMs: totalMs
      };
    }
    redrawLastFrame() {
      if (this.disposed || !this._lastFrame)
        return false;
      if (this._lastFrame.path === "gpu-drawlist") {
        if (this.backend === "webgpu" && this.gpuDevice && this.gpuContext) {
          const res = executeWebGPUBatches(this, this._lastFrame.batches, this._lastFrame.clearColor);
          return Boolean(res && res.ok !== false);
        }
        if (this.backend === "webgl2" && this.gl) {
          const res = executeWebGL2Batches(this, this._lastFrame.batches, this._lastFrame.clearColor);
          return Boolean(res && res.ok !== false);
        }
        return false;
      }
      if (this._lastFrame.path === "fallback-presenter") {
        return Boolean(this.presenter?.redraw?.());
      }
      return false;
    }
    renderDrawList(drawListWords, options = {}) {
      return this.renderFrame({ drawListWords, ...options });
    }
    getStatus() {
      return {
        initialized: this.initialized,
        disposed: this.disposed,
        backend: this.backend,
        logicalWidth: this.logicalWidth,
        logicalHeight: this.logicalHeight,
        dpr: this.dpr,
        backingWidth: this.backingWidth,
        backingHeight: this.backingHeight,
        maxTextureSize: this.maxTextureSize,
        stats: { ...this.stats },
        presenter: this.presenter ? this.presenter.getStats() : null
      };
    }
    getStats() {
      return this.getStatus();
    }
    dispose() {
      if (this.disposed)
        return;
      this.disposed = true;
      this._lastFrame = null;
      this.presenter?.dispose();
      this.presenter = null;
      cleanupWebGL2(this);
      cleanupWebGPU(this);
      this.bakedGlyphAtlases.clear();
      this.textMaskRegistry.clear();
      this._recomputeVramBytes();
    }
  }
  function createGpuDrawListRenderer(options = {}) {
    return new PocketGpuDrawListRenderer(options);
  }
  module.exports = {
    PocketGpuDrawListRenderer,
    createGpuDrawListRenderer,
    buildOrthoMatrix,
    computePhysicalScissor,
    packSdfInstances,
    packAtlasInstances,
    rasterizeDrawListReference,
    computeRgbaSsim
  };
});

// targets/web/render_worker.js
var require_render_worker = __commonJS((exports, module) => {
  var { PocketWechatHost, hostCompat, registerCapability, setPermissionHandler } = require_wechat_host();
  var { createPocketWorkerTransport } = require_worker_transport();
  var { observeRenderHost } = require_render_observations();
  var { captureCanvasScreenshot } = require_screenshot_capture();
  var { isThirdPartyAppId, verifyWebPackageAndPermitAdmission } = require_platform_admission();
  var { createGpuPresenter } = require_gpu_presenter();
  var { syncPakAssetsToHost } = require_gpu_pak_assets();
  var { WEB_GPU_HOST_REVISION, verifyGpuDrawListExports } = require_gpu_options();
  var { createGpuDrawListRenderer } = require_gpu_drawlist_renderer();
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
        const loaded = await WebAssembly.instantiate(await response.arrayBuffer(), imports);
        const required = state.gpuDrawListRequired;
        if (state.host.gpuDrawListRenderer || required)
          verifyGpuDrawListExports(loaded, state.host, required);
        return loaded;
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
      try {
        state.gpuDrawListRenderer?.dispose();
      } catch (_) {}
      try {
        state.presenter?.dispose();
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
    const rawConfig = message.config && typeof message.config === "object" ? message.config : {};
    const initWidth = Math.max(1, Math.floor(Number(message.width) || message.canvas.width || 1));
    const initHeight = Math.max(1, Math.floor(Number(message.height) || message.canvas.height || 1));
    const initDpr = Math.max(0.25, Math.min(4, Number(message.devicePixelRatio) || 1));
    let gpuDrawListRenderer = null;
    let presenter = null;
    if (rawConfig.gpuDrawList) {
      const drawListOptions = typeof rawConfig.gpuDrawList === "object" ? rawConfig.gpuDrawList : {};
      gpuDrawListRenderer = createGpuDrawListRenderer({
        ...drawListOptions,
        canvas: message.canvas,
        backend: drawListOptions.backend || rawConfig.gpuBackend || "auto",
        alpha: Boolean(rawConfig.alpha),
        width: initWidth,
        height: initHeight,
        devicePixelRatio: 1
      });
      await gpuDrawListRenderer.init();
      presenter = gpuDrawListRenderer.presenter;
      if (!presenter) {
        gpuDrawListRenderer.dispose();
        throw fail("unsupported", "PocketJS could not initialize a DrawList presentation context");
      }
    } else {
      presenter = createGpuPresenter({
        canvas: message.canvas,
        gpuBackend: rawConfig.gpuBackend || "auto",
        alpha: Boolean(rawConfig.alpha),
        browserImageData: globalThis.ImageData,
        onError: (error) => post({ type: "error", error: errorShape(error) }),
        onContextRestored: () => {
          if (session && !session.disposed && session.host) {
            session.host.invalidatePresentedSnapshot?.();
            session.host.draw();
          }
        }
      });
      try {
        await presenter.init();
      } catch (error) {
        presenter.dispose();
        throw fail("unsupported", String(error?.message || "Render worker requires WebGPU, WebGL2, or OffscreenCanvas 2D context"));
      }
    }
    const state = {
      canvas: message.canvas,
      context: presenter.context2d,
      presenter,
      gpuDrawListRenderer,
      gpuDrawListRequired: rawConfig.gpuDrawList?.required === true,
      engineUrl: absoluteUrl(message.engineUrl, fallback),
      qjbcUrl: absoluteUrl(message.qjbcUrl, fallback),
      pakUrl: absoluteUrl(message.pakUrl, fallback),
      cache: message.cache,
      width: initWidth,
      height: initHeight,
      devicePixelRatio: initDpr,
      active: true,
      disposed: false,
      inputSample: {},
      workerTransport: null,
      host: null,
      observation: null,
      unregister: []
    };
    if (Boolean(state.qjbcUrl) !== Boolean(state.pakUrl)) {
      presenter.dispose();
      throw fail("invalid_argument", "Render worker requires both qjbcUrl and pakUrl");
    }
    const config = { ...rawConfig, provider: "web", host: "web", hostRuntime: "WebAssembly + OffscreenCanvas", enginePath: state.engineUrl };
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
      presenter: state.presenter,
      browserImageData: globalThis.ImageData,
      syncPakAssetsToHost,
      capabilityHandlers: workerCapabilityOverrides,
      modelFrameClock: typeof globalThis.requestAnimationFrame === "function" && typeof globalThis.cancelAnimationFrame === "function" ? globalThis : undefined,
      onInput: (value) => post({ type: "input", value }),
      onError: (error) => post({ type: "error", error: errorShape(error) }),
      isActive: () => state.active && !state.disposed,
      sampleInput: () => state.inputSample,
      onWorkerChannel: (channel, data) => state.workerTransport?.receive(channel, data)
    });
    state.host = host;
    if (state.gpuDrawListRenderer) {
      if (presenter.backend === "canvas2d")
        host.gpuDrawListFallbackReason = "gpu-unavailable";
      else
        host.gpuDrawListRenderer = state.gpuDrawListRenderer;
    }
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
      return { thread: "worker", width: state.width, height: state.height, scale: host.scale, worker: Boolean(state.workerTransport), gpuBackend: state.presenter.backend, gpuHostRevision: WEB_GPU_HOST_REVISION };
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
        host.resize(width, height, state.devicePixelRatio);
        state.width = host.logicalWidth;
        state.height = host.logicalHeight;
        return currentState(state);
      }
      case "renderDrawList": {
        if (!state.host.gpuDrawListRenderer) {
          throw fail("unsupported", "Render worker has no active GPU DrawList backend");
        }
        return state.host.gpuDrawListRenderer.renderDrawList(args.words, args);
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
          options: args,
          onBeforeCapture: () => {
            if (state.gpuDrawListRenderer?.redrawLastFrame?.())
              return true;
            return Boolean(state.presenter?.redraw?.());
          }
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
