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

// targets/web/game_input.js
var require_game_input = __commonJS((exports, module) => {
  var BTN = Object.freeze({
    SELECT: 1,
    START: 8,
    UP: 16,
    RIGHT: 32,
    DOWN: 64,
    LEFT: 128,
    LTRIGGER: 256,
    RTRIGGER: 512,
    ZL: 1024,
    ZR: 2048,
    TRIANGLE: 4096,
    CIRCLE: 8192,
    CROSS: 16384,
    SQUARE: 32768
  });
  var KEYS = Object.freeze({
    ArrowUp: BTN.UP,
    ArrowRight: BTN.RIGHT,
    ArrowDown: BTN.DOWN,
    ArrowLeft: BTN.LEFT,
    KeyW: BTN.UP,
    KeyD: BTN.RIGHT,
    KeyS: BTN.DOWN,
    KeyA: BTN.LEFT,
    KeyZ: BTN.CROSS,
    Space: BTN.CROSS,
    KeyX: BTN.CIRCLE,
    Escape: BTN.CIRCLE,
    KeyJ: BTN.SQUARE,
    KeyK: BTN.TRIANGLE,
    KeyQ: BTN.LTRIGGER,
    KeyE: BTN.RTRIGGER,
    Enter: BTN.START,
    Tab: BTN.SELECT
  });
  var PAD_BUTTONS = [
    BTN.CROSS,
    BTN.CIRCLE,
    BTN.SQUARE,
    BTN.TRIANGLE,
    BTN.LTRIGGER,
    BTN.RTRIGGER,
    BTN.ZL,
    BTN.ZR,
    BTN.SELECT,
    BTN.START,
    0,
    0,
    BTN.UP,
    BTN.DOWN,
    BTN.LEFT,
    BTN.RIGHT
  ];
  var NEUTRAL = Object.freeze({ buttons: 0, analog: 32896, rightAnalog: 32896 });
  function axis(value, deadzone) {
    const finite = Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0;
    if (Math.abs(finite) <= deadzone)
      return 128;
    const normalized = Math.sign(finite) * (Math.abs(finite) - deadzone) / (1 - deadzone);
    return normalized < 0 ? Math.round(128 + normalized * 128) : Math.round(128 + normalized * 127);
  }

  class BrowserGameInput {
    constructor({ canvas, onChange, environment = globalThis, deadzone = 0.15 }) {
      if (!(deadzone >= 0 && deadzone < 1))
        throw new RangeError("Gamepad deadzone must be in [0, 1)");
      this.canvas = canvas;
      this.environment = environment;
      this.onChange = onChange;
      this.deadzone = deadzone;
      this.keys = new Set;
      this.value = { ...NEUTRAL };
      this.active = false;
      this.disposed = false;
      this.raf = null;
      this.originalTabIndex = canvas.getAttribute?.("tabindex") ?? null;
      if (canvas.tabIndex < 0)
        canvas.tabIndex = 0;
      this.keyDown = (event) => {
        if (!this.focused() || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || !KEYS[event.code])
          return;
        this.keys.add(event.code);
        event.preventDefault();
        this.sample();
      };
      this.keyUp = (event) => {
        if (!this.keys.delete(event.code))
          return;
        event.preventDefault();
        this.sample();
      };
      this.focus = () => {
        this.sample();
        this.poll();
      };
      this.blur = () => {
        this.keys.clear();
        this.stopPoll();
        this.publish(NEUTRAL);
      };
      this.deviceChanged = () => {
        this.sample();
        this.poll();
      };
      canvas.addEventListener("keydown", this.keyDown);
      canvas.addEventListener("focus", this.focus);
      canvas.addEventListener("blur", this.blur);
      environment.addEventListener("keyup", this.keyUp);
      environment.addEventListener("blur", this.blur);
      environment.addEventListener("focus", this.focus);
      environment.addEventListener("gamepadconnected", this.deviceChanged);
      environment.addEventListener("gamepaddisconnected", this.deviceChanged);
    }
    focused() {
      const document2 = this.environment.document;
      return this.active && !this.disposed && document2?.activeElement === this.canvas && (!document2.hasFocus || document2.hasFocus());
    }
    state() {
      return { ...this.value };
    }
    pads() {
      try {
        return Array.from(this.environment.navigator?.getGamepads?.() || []).filter((pad) => pad?.connected && pad.mapping === "standard");
      } catch (_) {
        return [];
      }
    }
    publish(value) {
      if (this.value.buttons === value.buttons && this.value.analog === value.analog && this.value.rightAnalog === value.rightAnalog)
        return;
      this.value = { ...value };
      this.onChange?.(this.state());
    }
    sample() {
      if (!this.focused()) {
        this.publish(NEUTRAL);
        return;
      }
      let buttons = 0;
      for (const key of this.keys)
        buttons |= KEYS[key] || 0;
      const pad = this.pads()[0];
      if (pad)
        for (let index = 0;index < PAD_BUTTONS.length; index++) {
          if (pad.buttons[index]?.pressed)
            buttons |= PAD_BUTTONS[index];
        }
      const packed = (offset) => pad ? axis(pad.axes[offset], this.deadzone) << 8 | axis(pad.axes[offset + 1], this.deadzone) : 32896;
      this.publish({ buttons, analog: packed(0), rightAnalog: packed(2) });
    }
    poll() {
      if (this.raf !== null || !this.focused() || !this.pads().length)
        return;
      this.raf = this.environment.requestAnimationFrame(() => {
        this.raf = null;
        this.sample();
        this.poll();
      });
    }
    stopPoll() {
      if (this.raf !== null)
        this.environment.cancelAnimationFrame(this.raf);
      this.raf = null;
    }
    setActive(value) {
      this.active = !!value;
      if (!this.active)
        this.blur();
      else {
        this.sample();
        this.poll();
      }
    }
    dispose() {
      if (this.disposed)
        return;
      this.setActive(false);
      this.disposed = true;
      this.canvas.removeEventListener("keydown", this.keyDown);
      this.canvas.removeEventListener("focus", this.focus);
      this.canvas.removeEventListener("blur", this.blur);
      for (const [name, listener] of [
        ["keyup", this.keyUp],
        ["blur", this.blur],
        ["focus", this.focus],
        ["gamepadconnected", this.deviceChanged],
        ["gamepaddisconnected", this.deviceChanged]
      ]) {
        this.environment.removeEventListener(name, listener);
      }
      if (this.originalTabIndex === null)
        this.canvas.removeAttribute?.("tabindex");
      else
        this.canvas.setAttribute?.("tabindex", this.originalTabIndex);
    }
  }
  module.exports = { BrowserGameInput, BTN };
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

// targets/web/render_worker_transport.js
var require_render_worker_transport = __commonJS((exports, module) => {
  var { WEB_GPU_HOST_REVISION } = require_gpu_options();
  var { verifyWebPackageAndPermitAdmission } = require_platform_admission();
  function errorFrom(value, fallback = "PocketJS rendering Worker failed") {
    return Object.assign(new Error(String(value?.message || value || fallback)), value?.code ? { code: String(value.code) } : {});
  }

  class PocketRenderWorkerHost {
    constructor(options) {
      if (typeof Worker !== "function" || typeof options.canvas.transferControlToOffscreen !== "function") {
        throw Object.assign(new Error("PocketJS renderWorker requires Worker and transferControlToOffscreen support"), { code: "unsupported" });
      }
      this.options = options;
      this.worker = null;
      this.pending = new Map;
      this.boundaries = new Map;
      this.nextId = 1;
      this.input = null;
      this.ready = false;
      this.disposed = false;
      this.disposeTimer = 0;
      this.disposePromise = null;
    }
    whenDisposed() {
      return this.disposePromise ?? Promise.resolve({ disposed: true, thread: "worker" });
    }
    request(type, payload, transfer = []) {
      if (!this.worker || this.disposed)
        return Promise.reject(new Error("PocketJS rendering Worker is disposed"));
      if (this.pending.size >= 64 && payload.method !== "dispose")
        return Promise.reject(Object.assign(new Error("PocketJS rendering Worker command quota reached"), { code: "busy" }));
      const id = this.nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          this.pending.delete(id);
          reject(Object.assign(new Error("PocketJS rendering Worker command timed out"), { code: "timeout" }));
        }, 20000);
        this.pending.set(id, { resolve, reject, timer });
        try {
          this.worker.postMessage({ type, id, ...payload }, transfer);
        } catch (error) {
          clearTimeout(timer);
          this.pending.delete(id);
          reject(error);
        }
      });
    }
    async start(width, height, devicePixelRatio) {
      if (this.disposed)
        throw new Error("PocketJS rendering Worker is disposed");
      if (!this.verifiedAdmission?.verified && !this.options.verifiedAdmission?.verified) {
        const config = this.options.config || {};
        this.verifiedAdmission = await verifyWebPackageAndPermitAdmission({
          appId: this.options.appId ?? config.appId,
          config,
          admission: this.options.admission ?? config.admission,
          requireSignedAdmission: this.options.requireSignedAdmission ?? config.requireSignedAdmission,
          env: this.options.env ?? config.platformEnv,
          channel: this.options.channel ?? config.platformChannel,
          sessionNonce: this.options.sessionNonce ?? config.sessionNonce,
          qjbcBytes: this.options.qjbcBytes,
          pakBytes: this.options.pakBytes,
          workerQjbcBytes: this.options.workerQjbcBytes
        });
      }
      this.worker = new Worker(this.options.workerUrl, { type: "module", name: "Pocket renderer" });
      this.worker.onmessage = (event) => this.message(event.data || {});
      this.worker.onerror = (event) => this.fail(errorFrom(event.error || event.message));
      this.worker.onmessageerror = () => this.fail(new Error("PocketJS rendering Worker message could not be decoded"));
      try {
        const canvas = this.options.canvas.transferControlToOffscreen();
        const result = await this.request("init", {
          canvas,
          width,
          height,
          devicePixelRatio,
          engineUrl: this.options.engineUrl,
          qjbcUrl: this.options.qjbcUrl,
          pakUrl: this.options.pakUrl,
          cache: this.options.cache,
          config: this.options.config,
          capabilityNames: this.options.capabilityNames
        }, [canvas]);
        if (this.disposed)
          throw new Error("PocketJS rendering Worker was disposed while mounting");
        const config = this.options.config;
        if ((config?.gpuDrawList || config?.gpuBackend && config.gpuBackend !== "canvas2d") && result?.gpuHostRevision !== WEB_GPU_HOST_REVISION) {
          throw errorFrom({ code: "unsupported", message: "PocketJS GPU rendering requires a matching render Worker bundle" });
        }
        this.ready = true;
        return result;
      } catch (error) {
        this.dispose();
        throw error;
      }
    }
    async message(message) {
      if (message.type === "reply") {
        const record = this.pending.get(message.id);
        if (!record)
          return;
        this.pending.delete(message.id);
        clearTimeout(record.timer);
        if (message.error)
          record.reject(errorFrom(message.error));
        else
          record.resolve(message.result);
        return;
      }
      if (this.disposed)
        return;
      if (message.type === "input") {
        this.input = message.value?.visible ? message.value : null;
        this.options.onInput?.(message.value);
      } else if (message.type === "error")
        this.options.onError?.(errorFrom(message.error));
      else if (message.type === "boundaryCancel") {
        this.boundaries.get(message.id)?.abort();
        this.boundaries.delete(message.id);
      } else if (message.type === "boundary") {
        if (this.boundaries.size >= 32 || this.boundaries.has(message.id)) {
          this.worker?.postMessage({ type: "boundaryResult", id: message.id, error: { code: "busy", message: "Browser boundary quota reached" } });
          return;
        }
        const controller = new AbortController;
        this.boundaries.set(message.id, controller);
        try {
          const result = await this.options.boundary(message.operation, message.params || {}, controller.signal);
          if (!this.disposed && this.boundaries.get(message.id) === controller) {
            try {
              this.worker.postMessage({ type: "boundaryResult", id: message.id, result });
            } catch (error) {
              this.worker.postMessage({
                type: "boundaryResult",
                id: message.id,
                error: { code: "invalid_result", message: String(error?.message || error) }
              });
            }
          }
        } catch (error) {
          if (!this.disposed && this.boundaries.get(message.id) === controller)
            this.worker.postMessage({
              type: "boundaryResult",
              id: message.id,
              error: { code: String(error?.code || "host_error"), message: String(error?.message || error) }
            });
        } finally {
          if (this.boundaries.get(message.id) === controller)
            this.boundaries.delete(message.id);
        }
      }
    }
    command(method, args = {}) {
      return this.request("command", { method, args });
    }
    notify(method, args = {}) {
      if (!this.ready || this.disposed)
        return;
      this.command(method, args).catch((error) => {
        if (!this.disposed)
          this.options.onError?.(error);
      });
    }
    inputFrame(contacts) {
      this.notify("inputFrame", { contacts, inputSample: this.options.sampleInput?.() || {} });
    }
    resize(width, height, devicePixelRatio) {
      const ratio = Number(devicePixelRatio);
      this.notify("resize", {
        width,
        height,
        devicePixelRatio: Number.isFinite(ratio) && ratio > 0 ? ratio : globalThis.devicePixelRatio || 1
      });
    }
    renderDrawList(words, options = {}) {
      return this.command("renderDrawList", { words, ...options });
    }
    show() {
      this.notify("show");
    }
    hide() {
      this.notify("hide");
      this.cancelBoundaries("Browser page inactive");
    }
    imeEdit(detail) {
      this.notify("imeEdit", { detail });
    }
    imeSubmit(detail) {
      this.notify("imeSubmit", { detail });
    }
    imeDismiss(detail) {
      this.notify("imeDismiss", { detail });
    }
    inspect() {
      return this.command("inspect");
    }
    stats() {
      return this.command("stats");
    }
    captureScreenshot(options = {}) {
      return this.command("captureScreenshot", options && typeof options === "object" ? options : {});
    }
    cancelBoundaries(message) {
      for (const [id, controller] of this.boundaries) {
        controller.abort();
        this.worker?.postMessage({ type: "boundaryResult", id, error: { code: "cancelled", message } });
      }
      this.boundaries.clear();
    }
    fail(error) {
      for (const record of this.pending.values()) {
        clearTimeout(record.timer);
        record.reject(error);
      }
      this.pending.clear();
      this.options.onError?.(error);
      this.dispose();
    }
    dispose() {
      if (this.disposed)
        return this.whenDisposed();
      const worker = this.worker;
      const disposalId = this.nextId;
      let resolveDisposed;
      this.disposePromise = new Promise((resolve) => {
        resolveDisposed = resolve;
      });
      const finishTerminate = () => {
        clearTimeout(this.disposeTimer);
        this.disposeTimer = 0;
        if (worker) {
          worker.onmessage = null;
          worker.onerror = null;
          worker.onmessageerror = null;
          worker.terminate();
        }
        if (this.worker === worker)
          this.worker = null;
        resolveDisposed({ disposed: true, thread: "worker" });
      };
      if (worker) {
        this.command("dispose").finally(finishTerminate).catch(() => {});
        this.disposeTimer = setTimeout(() => {
          finishTerminate();
          const record = this.pending.get(disposalId);
          if (record) {
            clearTimeout(record.timer);
            this.pending.delete(disposalId);
            record.reject(new Error("PocketJS rendering Worker terminated"));
          }
        }, 1000);
      } else {
        resolveDisposed({ disposed: true, thread: "worker" });
      }
      this.disposed = true;
      this.ready = false;
      this.input = null;
      this.cancelBoundaries("Browser host disposed");
      for (const [id, record] of this.pending) {
        if (id === disposalId && worker)
          continue;
        clearTimeout(record.timer);
        record.reject(new Error("PocketJS rendering Worker is disposed"));
        this.pending.delete(id);
      }
      return this.disposePromise;
    }
  }
  module.exports = { PocketRenderWorkerHost };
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

// targets/web/live2d_provider.js
var require_live2d_provider = __commonJS((exports, module) => {
  (function exposeLive2dProvider(root, factory) {
    if (typeof module === "object" && module.exports)
      module.exports = factory();
    else
      root.PocketLive2dProvider = factory();
  })(globalThis, function createLive2dProviderModule() {
    const LOAD = "media.live2d.model.load";
    const UPDATE = "media.live2d.model.update";
    const RELEASE = "media.live2d.model.release";
    const PMS1_MAGIC = 827542864;
    const MAX_MODELS = 4;
    const MAX_MOC_BYTES = 32 * 1024 * 1024;
    const MAX_PROVIDER_BYTES = 128 * 1024 * 1024;
    const MAX_TEXTURES = 16;
    const MAX_IDENTIFIER_LENGTH = 64;
    const MAX_VERTICES = 16384;
    const MAX_INDICES = 98304;
    const MAX_FRAME_BYTES = 3 * 1024 * 1024;
    const LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
    function error(code, message, cause) {
      const value = new Error(message, cause === undefined ? undefined : { cause });
      value.code = code;
      return value;
    }
    function ensureRecord(value, name) {
      if (value === null || typeof value !== "object" || Array.isArray(value)) {
        throw error("invalid_request", `${name} must be an object`);
      }
      return value;
    }
    function identifier(value, name) {
      if (typeof value !== "string" || value.length === 0 || value.length > MAX_IDENTIFIER_LENGTH || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value)) {
        throw error("invalid_request", `${name} must be a short non-empty identifier`);
      }
      return value;
    }
    function assetKey(value, name) {
      if (typeof value !== "string" || value.length === 0 || value.length > 256 || !/^[A-Za-z0-9._/-]+$/.test(value) || value.startsWith("/") || value.includes("://") || value.split("/").some((part) => part.length === 0 || part === "." || part === "..")) {
        throw error("invalid_request", `${name} must be a safe relative asset key`);
      }
      return value;
    }
    function arrayLike(value, name, expectedLength) {
      if (value === null || value === undefined || !Number.isSafeInteger(value.length) || value.length < 0 || expectedLength !== undefined && value.length !== expectedLength) {
        throw error("live2d_core_invalid", `Cubism Core returned an invalid ${name} array`);
      }
      return value;
    }
    function finite(value, name) {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        throw error("live2d_core_invalid", `Cubism Core returned a non-finite ${name}`);
      }
      return value;
    }
    function integer(value, name, minimum = 0) {
      if (!Number.isSafeInteger(value) || value < minimum) {
        throw error("live2d_core_invalid", `Cubism Core returned an invalid ${name}`);
      }
      return value;
    }
    function isUint8Array(value) {
      return value !== null && typeof value === "object" && Object.prototype.toString.call(value) === "[object Uint8Array]";
    }
    function bytesFromAsset(value, key) {
      if (!isUint8Array(value))
        throw error("live2d_asset_invalid", `Asset "${key}" must resolve to Uint8Array bytes`);
      if (value.byteLength === 0)
        throw error("live2d_asset_empty", `Asset "${key}" is empty`);
      if (value.byteLength > MAX_MOC_BYTES)
        throw error("live2d_resource_limit", "MOC3 asset exceeds the 32 MiB model input limit");
      const bytes = new Uint8Array(value.byteLength);
      bytes.set(value);
      return bytes;
    }
    function checkSignal(signal) {
      if (signal?.aborted)
        throw error("cancelled", "Live2D request was cancelled");
    }
    function visibleBufferBytes(mocBytes, model) {
      const parameters = model.parameters;
      const parts = model.parts;
      const drawables = model.drawables;
      let bytes = mocBytes.byteLength;
      const addView = (value) => {
        if (value && Number.isSafeInteger(value.byteLength) && value.byteLength >= 0)
          bytes += value.byteLength;
      };
      for (const value of [
        parameters.minimumValues,
        parameters.maximumValues,
        parameters.defaultValues,
        parameters.values,
        parameters.types,
        parts.opacities,
        parts.parentIndices,
        drawables.constantFlags,
        drawables.dynamicFlags,
        drawables.textureIndices,
        drawables.drawOrders,
        drawables.renderOrders,
        drawables.opacities,
        drawables.maskCounts,
        drawables.vertexCounts,
        drawables.indexCounts,
        drawables.multiplyColors,
        drawables.screenColors,
        drawables.parentPartIndices
      ]) {
        addView(value);
      }
      const drawableCount = integer(drawables.count, "drawable count");
      for (let index = 0;index < drawableCount; index++) {
        addView(drawables.masks[index]);
        addView(drawables.vertexPositions[index]);
        addView(drawables.vertexUvs[index]);
        addView(drawables.indices[index]);
      }
      return bytes;
    }
    function isFiniteNumber(value) {
      return typeof value === "number" && Number.isFinite(value);
    }
    function isNonNegativeSafeInteger(value) {
      return Number.isSafeInteger(value) && value >= 0;
    }
    function floatBytes(values, name) {
      arrayLike(values, name);
      const bytes = new Uint8Array(values.length * 4);
      const view = new DataView(bytes.buffer);
      for (let index = 0;index < values.length; index++) {
        const value = values[index];
        if (!isFiniteNumber(value))
          throw error("live2d_core_invalid", `Cubism Core returned a non-finite ${name}[${index}]`);
        view.setFloat32(index * 4, value, true);
      }
      return bytes;
    }
    function rgbaBytes(values, baseOffset, index, kind) {
      arrayLike(values, `drawable ${index} ${kind} color`);
      if (baseOffset < 0 || baseOffset + 4 > values.length) {
        throw error("live2d_core_invalid", `Cubism Core returned an invalid drawable ${index} ${kind} color array`);
      }
      const bytes = new Uint8Array(16);
      const view = new DataView(bytes.buffer);
      for (let component = 0;component < 4; component++) {
        const value = values[baseOffset + component];
        if (!isFiniteNumber(value)) {
          throw error("live2d_core_invalid", `Cubism Core returned a non-finite drawable ${index} ${kind} color[${component}]`);
        }
        view.setFloat32(component * 4, value, true);
      }
      return bytes;
    }
    function uint32Bytes(values, name) {
      arrayLike(values, name);
      const bytes = new Uint8Array(values.length * 4);
      const view = new DataView(bytes.buffer);
      for (let index = 0;index < values.length; index++) {
        const value = values[index];
        if (!isNonNegativeSafeInteger(value))
          throw error("live2d_core_invalid", `Cubism Core returned an invalid ${name}[${index}]`);
        view.setUint32(index * 4, value, true);
      }
      return bytes;
    }
    function responseIdentifier(value) {
      return identifier(value, "Core identifier");
    }
    function createLive2dProvider(options) {
      const settings = ensureRecord(options, "options");
      if (typeof settings.core !== "function")
        throw new TypeError("createLive2dProvider requires core() to load an official Cubism Web Core");
      if (typeof settings.readAsset !== "function")
        throw new TypeError("createLive2dProvider requires a packaged readAsset(key, signal) resolver");
      const maxModels = settings.maxModels ?? MAX_MODELS;
      const maxMocBytes = settings.maxMocBytes ?? MAX_MOC_BYTES;
      const maxProviderBytes = settings.maxProviderBytes ?? MAX_PROVIDER_BYTES;
      const maxTextures = settings.maxTextures ?? MAX_TEXTURES;
      if (!Number.isSafeInteger(maxModels) || maxModels < 1 || maxModels > MAX_MODELS || !Number.isSafeInteger(maxMocBytes) || maxMocBytes < 1 || maxMocBytes > MAX_MOC_BYTES || !Number.isSafeInteger(maxProviderBytes) || maxProviderBytes < 1 || maxProviderBytes > MAX_PROVIDER_BYTES || !Number.isSafeInteger(maxTextures) || maxTextures < 1 || maxTextures > MAX_TEXTURES) {
        throw new RangeError("Live2D Web limits may not exceed the native provider limits");
      }
      const models = new Map;
      const pendingLoads = new Set;
      let pendingLoadCount = 0;
      let totalBytes = 0;
      let nextModelId = 0;
      let corePromise;
      let disposed = false;
      async function getCore() {
        if (!corePromise) {
          corePromise = Promise.resolve().then(() => settings.core()).then((core) => {
            if (!core?.Moc?.fromArrayBuffer || !core?.Model?.fromMoc || typeof core?.Version?.csmGetVersion !== "function" || typeof core?.Version?.csmGetMocVersion !== "function" || core.Version.csmGetVersion() <= 0) {
              throw error("live2d_core_unavailable", "The supplied Cubism Web Core is missing required model APIs");
            }
            return core;
          }).catch((cause) => {
            corePromise = undefined;
            throw cause?.code ? cause : error("live2d_core_unavailable", "Could not initialize Cubism Web Core", cause);
          });
        }
        return corePromise;
      }
      function validateValues(value, name, { opacity = false } = {}) {
        if (!Array.isArray(value))
          throw error("invalid_request", `${name} must be an array`);
        const seen = new Set;
        return value.map((entry, index) => {
          const item = ensureRecord(entry, `${name}[${index}]`);
          const id = identifier(item.id, `${name}[${index}].id`);
          const number = finite(item.value, `${name}.${id} value`);
          if (opacity && (number < 0 || number > 1))
            throw error("invalid_request", `${name}.${id} must be between zero and one`);
          if (seen.has(id))
            throw error("invalid_request", `${name} contains duplicate id "${id}"`);
          seen.add(id);
          return { id, value: number };
        });
      }
      function validatePlacement(value) {
        if (value === undefined || value === null)
          return { dx: 0, dy: 0, scale: 1, opacity: 1 };
        const placement = ensureRecord(value, "placement");
        const dx = finite(placement.dx, "placement.dx");
        const dy = finite(placement.dy, "placement.dy");
        const scale = finite(placement.scale, "placement.scale");
        const opacity = placement.opacity === undefined ? 1 : finite(placement.opacity, "placement.opacity");
        if (scale <= 0)
          throw error("invalid_request", "placement.scale must be positive");
        return { dx, dy, scale, opacity: Math.max(0, Math.min(1, opacity)) };
      }
      function queue(slot, operation) {
        const previous = slot.tail || Promise.resolve();
        const next = previous.catch(() => {}).then(operation);
        slot.tail = next;
        next.then(() => {
          if (slot.tail === next)
            slot.tail = undefined;
        }, () => {
          if (slot.tail === next)
            slot.tail = undefined;
        });
        return next;
      }
      function destroySlot(slot) {
        if (slot.destroyed)
          return;
        slot.destroyed = true;
        let failure;
        try {
          slot.model.release();
        } catch (cause) {
          failure = cause;
        }
        try {
          slot.moc._release();
        } catch (cause) {
          failure ??= cause;
        }
        totalBytes = Math.max(0, totalBytes - slot.bytes);
        if (failure)
          throw error("live2d_model_release_failed", `Could not release model "${slot.modelId}": ${failure.message || failure}`, failure);
      }
      async function loadModel(rawParams, signal) {
        if (disposed)
          throw error("live2d_provider_disposed", "Live2D provider is disposed");
        const params = ensureRecord(rawParams, "load params");
        const requestedId = identifier(params.id, "id");
        const mocAsset = assetKey(params.mocAsset, "mocAsset");
        if (!mocAsset.toLowerCase().endsWith(".moc3"))
          throw error("invalid_request", "mocAsset must name a MOC3 asset");
        if (!Array.isArray(params.textures) || params.textures.length === 0 || params.textures.length > maxTextures) {
          throw error("invalid_request", `textures must contain between 1 and ${maxTextures} packaged asset keys`);
        }
        const textures = params.textures.map((value, index) => assetKey(value, `textures[${index}]`));
        if (models.size + pendingLoadCount >= maxModels)
          throw error("live2d_model_limit", "Live2D model limit reached");
        pendingLoadCount++;
        let moc;
        let model;
        try {
          checkSignal(signal);
          let loaded;
          try {
            loaded = await settings.readAsset(mocAsset, signal);
          } catch (cause) {
            if (signal?.aborted || cause?.name === "AbortError" || cause?.code === "cancelled")
              throw cause;
            throw cause?.code ? cause : error("live2d_asset_load_failed", `Could not load packaged MOC3 asset "${mocAsset}"`, cause);
          }
          checkSignal(signal);
          const mocBytes = bytesFromAsset(loaded, mocAsset);
          if (mocBytes.byteLength > maxMocBytes)
            throw error("live2d_resource_limit", `MOC3 asset exceeds the ${maxMocBytes}-byte model input limit`);
          const core = await getCore();
          checkSignal(signal);
          try {
            moc = core.Moc.fromArrayBuffer(mocBytes.buffer);
          } catch (cause) {
            throw error("live2d_core_create_failed", `Cubism Core rejected model "${requestedId}": ${cause.message || cause}`, cause);
          }
          if (!moc)
            throw error("live2d_core_create_failed", `Cubism Core rejected model "${requestedId}"`);
          const mocVersion = integer(core.Version.csmGetMocVersion(moc, mocBytes), "MOC version");
          if (mocVersion === 0)
            throw error("live2d_core_create_failed", "Cubism Core returned an unknown MOC version");
          try {
            model = core.Model.fromMoc(moc);
          } catch (cause) {
            throw error("live2d_core_create_failed", `Cubism Core could not create model "${requestedId}": ${cause.message || cause}`, cause);
          }
          if (!model)
            throw error("live2d_core_create_failed", `Cubism Core could not create model "${requestedId}"`);
          checkSignal(signal);
          const { parameters: p, parts: part, drawables: d, canvasinfo: canvasInfo } = model;
          if (!p || !part || !d || !canvasInfo)
            throw error("live2d_core_invalid", "Cubism Core returned incomplete model data");
          const parameterCount = integer(p.count, "parameter count");
          const partCount = integer(part.count, "part count");
          const drawableCount = integer(d.count, "drawable count");
          const parameterIds = arrayLike(p.ids, "parameter IDs", parameterCount);
          const parameterMinimums = arrayLike(p.minimumValues, "parameter minimums", parameterCount);
          const parameterMaximums = arrayLike(p.maximumValues, "parameter maximums", parameterCount);
          const parameterDefaults = arrayLike(p.defaultValues, "parameter defaults", parameterCount);
          const parameterValues = arrayLike(p.values, "parameter values", parameterCount);
          const partIds = arrayLike(part.ids, "part IDs", partCount);
          const partValues = arrayLike(part.opacities, "part opacities", partCount);
          const drawableIds = arrayLike(d.ids, "drawable IDs", drawableCount);
          const textureIndices = arrayLike(d.textureIndices, "drawable texture indices", drawableCount);
          const ids = new Map;
          const partIdIndices = new Map;
          const defaults = new Float32Array(parameterCount);
          const metadata = new Array(parameterCount);
          const partDefaults = new Float32Array(partCount);
          const parts = new Array(partCount);
          for (let index = 0;index < parameterCount; index++) {
            const id = responseIdentifier(parameterIds[index]);
            if (ids.has(id))
              throw error("live2d_core_invalid", `Cubism Core returned duplicate parameter id "${id}"`);
            const minimum = finite(parameterMinimums[index], `${id} minimum`);
            const maximum = finite(parameterMaximums[index], `${id} maximum`);
            const value = finite(parameterDefaults[index], `${id} default`);
            if (minimum > maximum || value < minimum || value > maximum)
              throw error("live2d_core_invalid", `Cubism Core returned invalid parameter bounds for "${id}"`);
            ids.set(id, index);
            defaults[index] = value;
            metadata[index] = { id, minimum, maximum, defaultValue: value };
          }
          for (let index = 0;index < partCount; index++) {
            const id = responseIdentifier(partIds[index]);
            if (partIdIndices.has(id))
              throw error("live2d_core_invalid", `Cubism Core returned duplicate part id "${id}"`);
            const value = finite(partValues[index], `${id} opacity`);
            if (value < 0 || value > 1)
              throw error("live2d_core_invalid", `Cubism Core returned invalid part opacity for "${id}"`);
            partIdIndices.set(id, index);
            partDefaults[index] = value;
            parts[index] = { id, defaultOpacity: value };
          }
          const canvas = {
            widthPixels: finite(canvasInfo.CanvasWidth, "canvas width"),
            heightPixels: finite(canvasInfo.CanvasHeight, "canvas height"),
            originXPixels: finite(canvasInfo.CanvasOriginX, "canvas origin x"),
            originYPixels: finite(canvasInfo.CanvasOriginY, "canvas origin y"),
            pixelsPerUnit: finite(canvasInfo.PixelsPerUnit, "canvas pixels per unit")
          };
          if (canvas.widthPixels <= 0 || canvas.heightPixels <= 0 || canvas.pixelsPerUnit <= 0)
            throw error("live2d_core_invalid", "Cubism Core returned an invalid model canvas");
          for (let index = 0;index < drawableCount; index++) {
            const textureIndex = integer(textureIndices[index], `drawable ${index} texture index`, -2147483647);
            const indexCount = integer(d.indexCounts[index], `drawable ${index} index count`);
            if (indexCount > 0 && textureIndex >= textures.length)
              throw error("live2d_texture_not_found", `Core drawable "${drawableIds[index]}" references texture ${textureIndex}, but only ${textures.length} textures were provided`);
          }
          const bytes = visibleBufferBytes(mocBytes, model);
          if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > maxProviderBytes || totalBytes + bytes > maxProviderBytes) {
            throw error("live2d_resource_limit", "The MOC input and Core-visible buffers would exceed the 128 MiB Web provider byte budget");
          }
          if (disposed)
            throw error("live2d_provider_disposed", "Live2D provider was disposed while a model was loading");
          const modelId = `live2d-web-${++nextModelId}`;
          const slot = {
            modelId,
            requestedId,
            moc,
            model,
            mocBytes,
            bytes,
            mocVersion,
            textures,
            parameterIds: ids,
            parameterDefaults: defaults,
            parameterMetadata: metadata,
            partIds: partIdIndices,
            partDefaults,
            parts,
            canvas,
            drawableCount,
            topology: undefined,
            tail: undefined,
            destroyed: false
          };
          models.set(modelId, slot);
          totalBytes += bytes;
          moc = undefined;
          model = undefined;
          return {
            modelId,
            drawableCount,
            mocVersion,
            nativeBytes: bytes,
            parameterCount,
            parameterDefaults: metadata.map(({ id, defaultValue }) => ({ id, value: defaultValue })),
            parameterMetadata: metadata,
            parts,
            canvas,
            textures,
            memoryAccounting: "core-visible-buffers"
          };
        } catch (cause) {
          if (model) {
            try {
              model.release();
            } catch (_) {}
          }
          if (moc) {
            try {
              moc._release();
            } catch (_) {}
          }
          throw cause;
        } finally {
          pendingLoadCount--;
        }
      }
      function makePms1(slot, drawable, index, placement, modelOpacity) {
        const positions = arrayLike(drawable.vertexPositions[index], `drawable ${index} positions`);
        const uvs = arrayLike(drawable.vertexUvs[index], `drawable ${index} UVs`);
        const indices = arrayLike(drawable.indices[index], `drawable ${index} indices`);
        const vertexCount = integer(drawable.vertexCounts[index], `drawable ${index} vertex count`);
        const indexCount = integer(drawable.indexCounts[index], `drawable ${index} index count`);
        if (positions.length !== vertexCount * 2 || uvs.length !== vertexCount * 2 || indices.length !== indexCount) {
          throw error("live2d_topology_changed", `Core drawable ${index} returned inconsistent mesh arrays`);
        }
        if (vertexCount === 0 || indexCount === 0)
          return new Uint8Array(0);
        if (vertexCount > MAX_VERTICES || indexCount < 3 || indexCount > MAX_INDICES || indexCount % 3 !== 0) {
          throw error("live2d_resource_limit", `Core drawable ${index} exceeds Pocket mesh limits`);
        }
        if (drawable.textureIndices[index] < 0 || drawable.textureIndices[index] >= slot.textures.length) {
          throw error("live2d_texture_not_found", `Core drawable ${index} references an unavailable model texture`);
        }
        const rawOpacity = drawable.opacities[index];
        if (!isFiniteNumber(rawOpacity)) {
          throw error("live2d_core_invalid", `Cubism Core returned a non-finite drawable ${index} opacity`);
        }
        const byteLength = 16 + vertexCount * 16 + indexCount * 4;
        const bytes = new Uint8Array(byteLength);
        const opacity = Math.max(0, Math.min(1, rawOpacity * modelOpacity));
        const opacityByte = Math.floor(opacity * 255 + 0.5);
        const headerColor = (opacityByte << 24 | 16777215) >>> 0;
        const originX = slot.canvas.originXPixels;
        const originY = slot.canvas.originYPixels;
        const pixelsPerUnit = slot.canvas.pixelsPerUnit;
        const dx = placement.dx;
        const dy = placement.dy;
        const scale = placement.scale;
        let u32;
        let f32;
        let view;
        if (LITTLE_ENDIAN) {
          u32 = new Uint32Array(bytes.buffer);
          f32 = new Float32Array(bytes.buffer);
          u32[0] = PMS1_MAGIC;
          u32[1] = vertexCount;
          u32[2] = indexCount;
          u32[3] = headerColor;
        } else {
          view = new DataView(bytes.buffer);
          view.setUint32(0, PMS1_MAGIC, true);
          view.setUint32(4, vertexCount, true);
          view.setUint32(8, indexCount, true);
          view.setUint32(12, headerColor, true);
        }
        let offset = 16;
        for (let vertex = 0;vertex < vertexCount; vertex++) {
          const pair = vertex * 2;
          const rawX = positions[pair];
          if (!isFiniteNumber(rawX))
            throw error("live2d_core_invalid", `Cubism Core returned a non-finite drawable ${index} x`);
          const rawY = positions[pair + 1];
          if (!isFiniteNumber(rawY))
            throw error("live2d_core_invalid", `Cubism Core returned a non-finite drawable ${index} y`);
          const placedX = dx + (originX + rawX * pixelsPerUnit) * scale;
          const placedY = dy + (originY - rawY * pixelsPerUnit) * scale;
          const rawU = uvs[pair];
          if (!isFiniteNumber(rawU))
            throw error("live2d_core_invalid", `Cubism Core returned a non-finite drawable ${index} u`);
          const rawV = uvs[pair + 1];
          if (!isFiniteNumber(rawV))
            throw error("live2d_core_invalid", `Cubism Core returned a non-finite drawable ${index} v`);
          const u = rawU;
          const v = 1 - rawV;
          if (!Number.isFinite(placedX) || Math.abs(placedX) > 1e6 || !Number.isFinite(placedY) || Math.abs(placedY) > 1e6 || !Number.isFinite(u) || Math.abs(u) > 1e6 || !Number.isFinite(v) || Math.abs(v) > 1e6) {
            throw error("live2d_mesh_invalid", `Core drawable ${index} contains out-of-range mesh coordinates`);
          }
          if (f32) {
            const word = offset >>> 2;
            f32[word] = placedX;
            f32[word + 1] = placedY;
            f32[word + 2] = u;
            f32[word + 3] = v;
          } else {
            view.setFloat32(offset, placedX, true);
            view.setFloat32(offset + 4, placedY, true);
            view.setFloat32(offset + 8, u, true);
            view.setFloat32(offset + 12, v, true);
          }
          offset += 16;
        }
        for (let item = 0;item < indexCount; item++) {
          const vertexIndex = indices[item];
          if (!isNonNegativeSafeInteger(vertexIndex)) {
            throw error("live2d_core_invalid", `Cubism Core returned an invalid drawable ${index} index ${item}`);
          }
          if (vertexIndex >= vertexCount)
            throw error("live2d_mesh_invalid", `Core drawable ${index} has an index outside its vertex range`);
          if (u32) {
            u32[offset >>> 2] = vertexIndex;
          } else {
            view.setUint32(offset, vertexIndex, true);
          }
          offset += 4;
        }
        return bytes;
      }
      function makeDrawable(slot, index, placement, cacheTopology) {
        const model = slot.model;
        const d = model.drawables;
        const vertexCount = integer(d.vertexCounts[index], `drawable ${index} vertex count`);
        const indexCount = integer(d.indexCounts[index], `drawable ${index} index count`);
        const maskCount = integer(d.maskCounts[index], `drawable ${index} mask count`);
        const id = responseIdentifier(d.ids[index]);
        const masks = arrayLike(d.masks[index], `drawable ${index} masks`, maskCount);
        const previous = cacheTopology ? slot.topology?.[index] : undefined;
        if (previous && (previous.id !== id || previous.vertexCount !== vertexCount || previous.indexCount !== indexCount || previous.maskCount !== maskCount)) {
          throw error("live2d_topology_changed", "Drawable identity or static topology changed while the model was loaded");
        }
        const meshBytes = makePms1(slot, d, index, placement, placement.opacity);
        const maskIndices = previous ? undefined : uint32Bytes(masks, `drawable ${index} masks`);
        const multiplyColorRgba = rgbaBytes(d.multiplyColors, index * 4, index, "multiply");
        const screenColorRgba = rgbaBytes(d.screenColors, index * 4, index, "screen");
        const blendModes = d.blendModes;
        const constantFlags = integer(d.constantFlags[index], `drawable ${index} constant flags`);
        let blendMode;
        if (blendModes && blendModes.length === slot.drawableCount) {
          blendMode = integer(blendModes[index], `drawable ${index} blend mode`);
          const colorBlend = blendMode & 255;
          const alphaBlend = blendMode >>> 8 & 255;
          if (![0, 3, 6, 10].includes(colorBlend) || alphaBlend !== 0 || blendMode >>> 16 !== 0) {
            throw error("live2d_blend_mode_unsupported", `Core drawable "${id}" uses unsupported Cubism color/alpha blend ${colorBlend}/${alphaBlend}`);
          }
        } else {
          const additive = (constantFlags & 1) !== 0;
          const multiplicative = (constantFlags & 2) !== 0;
          if (additive && multiplicative)
            throw error("live2d_core_invalid", `Core drawable "${id}" has conflicting legacy blend flags`);
          blendMode = additive ? 3 : multiplicative ? 6 : 0;
        }
        return {
          id,
          textureIndex: integer(d.textureIndices[index], `drawable ${index} texture index`, -2147483647),
          drawOrder: integer(d.drawOrders[index], `drawable ${index} draw order`, -2147483647),
          renderOrder: integer(d.renderOrders[index], `drawable ${index} render order`, -2147483647),
          blendMode,
          constantFlags,
          dynamicFlags: integer(d.dynamicFlags[index], `drawable ${index} dynamic flags`),
          opacity: finite(d.opacities[index], `drawable ${index} opacity`),
          meshBytes,
          ...previous ? {} : { maskIndices },
          multiplyColorRgba,
          screenColorRgba
        };
      }
      async function updateModel(rawParams, signal) {
        if (disposed)
          throw error("live2d_provider_disposed", "Live2D provider is disposed");
        const params = ensureRecord(rawParams, "update params");
        const modelId = identifier(params.modelId, "modelId");
        const slot = models.get(modelId);
        if (!slot)
          throw error("live2d_model_not_found", `modelId "${modelId}" does not identify a loaded Live2D model`);
        const parameters = validateValues(params.parameters, "parameters");
        const partOpacities = validateValues(params.partOpacities, "partOpacities", { opacity: true });
        const placement = validatePlacement(params.placement);
        if (params.cacheStaticTopology !== undefined && typeof params.cacheStaticTopology !== "boolean") {
          throw error("invalid_request", "cacheStaticTopology must be a boolean when present");
        }
        const cacheTopology = params.cacheStaticTopology === true;
        return queue(slot, async () => {
          checkSignal(signal);
          if (disposed || models.get(modelId) !== slot)
            throw error("live2d_model_not_found", `modelId "${modelId}" does not identify a loaded Live2D model`);
          const p = slot.model.parameters;
          const part = slot.model.parts;
          for (let index = 0;index < slot.parameterDefaults.length; index++)
            p.values[index] = slot.parameterDefaults[index];
          for (let index = 0;index < slot.partDefaults.length; index++)
            part.opacities[index] = slot.partDefaults[index];
          for (const entry of parameters) {
            const index = slot.parameterIds.get(entry.id);
            if (index === undefined)
              throw error("live2d_parameter_not_found", `Core parameter "${entry.id}" does not exist`);
            p.values[index] = entry.value;
          }
          for (const entry of partOpacities) {
            const index = slot.partIds.get(entry.id);
            if (index === undefined)
              throw error("live2d_parameter_not_found", `Core part "${entry.id}" does not exist`);
            part.opacities[index] = entry.value;
          }
          try {
            slot.model.update();
          } catch (cause) {
            throw error("live2d_update_failed", `Cubism Core could not update model "${modelId}": ${cause.message || cause}`, cause);
          }
          const drawables = new Array(slot.drawableCount);
          let frameBytes = 0;
          const topologies = cacheTopology && !slot.topology ? new Array(slot.drawableCount) : undefined;
          for (let index = 0;index < slot.drawableCount; index++) {
            const drawable = makeDrawable(slot, index, placement, cacheTopology);
            frameBytes += drawable.meshBytes.byteLength + drawable.multiplyColorRgba.byteLength + drawable.screenColorRgba.byteLength + (drawable.maskIndices?.byteLength || 0);
            if (frameBytes > MAX_FRAME_BYTES)
              throw error("live2d_resource_limit", "Live2D frame exceeds the 3 MiB browser response limit");
            drawables[index] = drawable;
            if (topologies)
              topologies[index] = {
                id: drawable.id,
                vertexCount: slot.model.drawables.vertexCounts[index],
                indexCount: slot.model.drawables.indexCounts[index],
                maskCount: slot.model.drawables.maskCounts[index]
              };
          }
          if (topologies)
            slot.topology = topologies;
          return { modelId, drawables, ...cacheTopology ? { topologyMode: topologies ? "full" : "cached-v1" } : {} };
        });
      }
      async function releaseModel(rawParams, internal = false) {
        if (disposed && !internal)
          throw error("live2d_provider_disposed", "Live2D provider is disposed");
        const params = ensureRecord(rawParams, "release params");
        const modelId = identifier(params.modelId, "modelId");
        const slot = models.get(modelId);
        if (!slot)
          throw error("live2d_model_not_found", `modelId "${modelId}" does not identify a loaded Live2D model`);
        return queue(slot, async () => {
          if (models.get(modelId) !== slot)
            throw error("live2d_model_not_found", `modelId "${modelId}" does not identify a loaded Live2D model`);
          models.delete(modelId);
          try {
            destroySlot(slot);
          } catch (cause) {
            throw cause;
          }
          return { modelId, released: true };
        });
      }
      async function invoke(capability, params, context = {}) {
        if (disposed)
          throw error("live2d_provider_disposed", "Live2D provider is disposed");
        checkSignal(context?.signal);
        if (capability === LOAD) {
          const pending = loadModel(params, context?.signal);
          pendingLoads.add(pending);
          try {
            return await pending;
          } finally {
            pendingLoads.delete(pending);
          }
        }
        if (capability === UPDATE)
          return updateModel(params, context?.signal);
        if (capability === RELEASE)
          return releaseModel(params);
        throw error("unsupported", `Unsupported Live2D capability "${String(capability)}"`);
      }
      async function dispose() {
        if (disposed)
          return;
        disposed = true;
        await Promise.allSettled([...pendingLoads]);
        const ids = [...models.keys()];
        const results = await Promise.allSettled(ids.map((modelId) => releaseModel({ modelId }, true)));
        const failure = results.find((result) => result.status === "rejected");
        if (failure)
          throw failure.reason;
      }
      return { invoke, dispose };
    }
    return { createLive2dProvider };
  });
});

// targets/web/live2d_browser.js
var require_live2d_browser = __commonJS((exports, module) => {
  var { createLive2dProvider } = require_live2d_provider();
  var live2dCapabilities = ["media.live2d.model.load", "media.live2d.model.update", "media.live2d.model.release"];
  var coreScripts = new Map;
  function loadCubismCore(url) {
    const absolute = new URL(url, document.baseURI).href;
    if (coreScripts.has(absolute))
      return coreScripts.get(absolute);
    const pending = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = absolute;
      const timer = setTimeout(() => finish(new Error("Cubism Web Core initialization timed out")), 20000);
      let poll;
      const finish = (error, core) => {
        clearTimeout(timer);
        clearTimeout(poll);
        script.onload = script.onerror = null;
        if (error) {
          script.remove();
          reject(error);
        } else
          resolve(core);
      };
      script.onerror = () => finish(new Error(`Could not load Cubism Web Core: ${absolute}`));
      script.onload = () => {
        const ready = () => {
          try {
            const core = globalThis.Live2DCubismCore;
            if (!core?.Moc || !core?.Model || !core?.Version?.csmGetVersion())
              throw new Error("Core is not ready");
            finish(null, core);
          } catch (_) {
            poll = setTimeout(ready, 16);
          }
        };
        ready();
      };
      document.head.appendChild(script);
    });
    coreScripts.set(absolute, pending);
    pending.catch(() => {
      if (coreScripts.get(absolute) === pending)
        coreScripts.delete(absolute);
    });
    return pending;
  }
  function safeAsset(value) {
    return typeof value === "string" && value.length > 0 && value.length <= 1024 && !/[\\\x00-\x1f%?#:]/.test(value) && !value.startsWith("/") && value.split("/").every((part) => part && part !== "." && part !== "..");
  }
  function createBrowserLive2d(config, baseUrl) {
    if (!config)
      return null;
    if (typeof config.coreUrl !== "string" || !config.coreUrl)
      throw new Error("Live2D requires a trusted Cubism Web coreUrl");
    if (!config.assets || typeof config.assets !== "object" || Array.isArray(config.assets))
      throw new Error("Live2D requires a packaged asset allowlist");
    const assets = new Map;
    const base = new URL(baseUrl, document.baseURI);
    for (const [key, path] of Object.entries(config.assets)) {
      if (!safeAsset(key) || typeof path !== "string" || !path || path.length > 8192)
        throw new Error("Live2D asset allowlist contains an unsafe path");
      const url = new URL(path, base);
      if (url.origin !== base.origin || url.username || url.password || url.hash)
        throw new Error("Live2D model assets must share their package origin");
      assets.set(key, url.href);
    }
    return createLive2dProvider({
      core: () => loadCubismCore(new URL(config.coreUrl, base).href),
      readAsset: async (key, signal) => {
        const url = assets.get(key);
        if (!url)
          throw Object.assign(new Error(`Live2D asset is not packaged: ${key}`), { code: "permission_denied" });
        const response = await fetch(url, { signal });
        if (!response.ok)
          throw new Error(`Live2D model HTTP ${response.status}`);
        const limit = 32 * 1024 * 1024;
        if (Number(response.headers.get("content-length")) > limit)
          throw new Error("Live2D model exceeds 32 MiB");
        const reader = response.body?.getReader();
        if (!reader)
          throw new Error("Live2D model response has no body");
        const chunks = [];
        let length = 0;
        try {
          for (;; ) {
            const { value, done } = await reader.read();
            if (done)
              break;
            length += value.byteLength;
            if (length > limit)
              throw new Error("Live2D model exceeds 32 MiB");
            chunks.push(value);
          }
        } finally {
          await reader.cancel().catch(() => {});
          reader.releaseLock();
        }
        const bytes = new Uint8Array(length);
        let offset = 0;
        for (const chunk of chunks) {
          bytes.set(chunk, offset);
          offset += chunk.byteLength;
        }
        return bytes;
      }
    });
  }
  module.exports = { createBrowserLive2d, live2dCapabilities, loadCubismCore };
});

// packages/pocket_live2d/src/web_mesh_compositor.js
var meshVertex = `#version 300 es
layout(location = 0) in vec2 position;
layout(location = 1) in vec2 uv;
layout(location = 2) in float alpha;
uniform vec2 origin;
uniform vec2 size;
out vec2 atlasUv;
out float opacity;
void main() {
  vec2 ndc = (position - origin) * 2.0 / size - 1.0;
  gl_Position = vec4(ndc.x, -ndc.y, 0.0, 1.0);
  atlasUv = uv;
  opacity = alpha;
}`;
var meshFragment = `#version 300 es
precision highp float;
in vec2 atlasUv;
in float opacity;
uniform sampler2D atlas;
uniform vec3 tintScale;
uniform vec3 tintOffset;
out vec4 color;
void main() {
  vec4 sampleColor = texture(atlas, atlasUv);
  vec3 tinted = floor(clamp(sampleColor.rgb * tintScale + tintOffset, 0.0, 1.0)
    * 255.0 + 0.5) / 255.0;
  float alpha = floor(clamp(sampleColor.a * opacity, 0.0, 1.0) * 255.0 + 0.5) / 255.0;
  color = vec4(tinted * alpha, alpha);
}`;
var compositeVertex = `#version 300 es
void main() {
  vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;
var compositeFragment = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D content;
uniform sampler2D mask;
uniform sampler2D backdrop;
uniform ivec2 origin;
uniform int maskMode;
uniform bool multiplyBlend;
out vec4 color;
void main() {
  ivec2 pixel = ivec2(gl_FragCoord.xy) - origin;
  ivec4 source = ivec4(round(texelFetch(content, pixel, 0) * 255.0));
  if (maskMode != 0) {
    int coverage = int(round(texelFetch(mask, pixel, 0).a * 255.0));
    if (maskMode == 2) coverage = 255 - coverage;
    source = (source * coverage + 127) / 255;
  }
  if (source.a == 0) discard;
  if (!multiplyBlend) {
    color = vec4(source) / 255.0;
    return;
  }

  // The pinned rasterizer rounds each of these three terms independently.
  ivec4 destination = ivec4(round(texelFetch(backdrop, pixel, 0) * 255.0));
  ivec3 sourceStraight = min(ivec3(255), (source.rgb * 255 + source.a / 2) / source.a);
  ivec3 destinationStraight = min(ivec3(255),
    (destination.rgb * 255 + destination.a / 2) / max(destination.a, 1));
  ivec3 blended = (sourceStraight * destinationStraight + 127) / 255;
  ivec3 overlap = (blended * source.a * destination.a + 32512) / 65025;
  ivec3 sourceOnly = (source.rgb * (255 - destination.a) + 127) / 255;
  ivec3 destinationOnly = (destination.rgb * (255 - source.a) + 127) / 255;
  int alpha = source.a + (destination.a * (255 - source.a) + 127) / 255;
  color = vec4(ivec4(min(ivec3(255), overlap + sourceOnly + destinationOnly), alpha)) / 255.0;
}`;
function makeProgram(gl, vertexSource, fragmentSource, uniformNames) {
  const shaders = [];
  const program = gl.createProgram();
  if (!program)
    throw new Error("Could not allocate Live2D mesh program");
  try {
    for (const [type, source] of [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]]) {
      const shader = gl.createShader(type);
      if (!shader)
        throw new Error("Could not allocate Live2D mesh shader");
      shaders.push(shader);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        throw new Error(`Could not compile Live2D mesh shader: ${gl.getShaderInfoLog(shader)}`);
      }
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(`Could not link Live2D mesh program: ${gl.getProgramInfoLog(program)}`);
    }
    return {
      program,
      uniforms: Object.fromEntries(uniformNames.map((name) => [name, gl.getUniformLocation(program, name)]))
    };
  } catch (error) {
    gl.deleteProgram(program);
    throw error;
  } finally {
    for (const shader of shaders)
      gl.deleteShader(shader);
  }
}
function captureState(gl, capabilities) {
  const get = (parameter) => gl.getParameter(parameter);
  const activeTexture = get(gl.ACTIVE_TEXTURE);
  const textures = [];
  for (let unit = 0;unit < 3; unit++) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    textures.push([get(gl.TEXTURE_BINDING_2D), get(gl.SAMPLER_BINDING)]);
  }
  gl.activeTexture(activeTexture);
  const drawFramebuffer = get(gl.DRAW_FRAMEBUFFER_BINDING);
  const readFramebuffer = get(gl.READ_FRAMEBUFFER_BINDING);
  const viewport = get(gl.VIEWPORT);
  const scissor = get(gl.SCISSOR_BOX);
  const program = get(gl.CURRENT_PROGRAM);
  const vao = get(gl.VERTEX_ARRAY_BINDING);
  const arrayBuffer = get(gl.ARRAY_BUFFER_BINDING);
  const unpackBuffer = get(gl.PIXEL_UNPACK_BUFFER_BINDING);
  const colorMask = get(gl.COLOR_WRITEMASK);
  const blendFunction = [gl.BLEND_SRC_RGB, gl.BLEND_DST_RGB, gl.BLEND_SRC_ALPHA, gl.BLEND_DST_ALPHA].map(get);
  const blendEquation = [gl.BLEND_EQUATION_RGB, gl.BLEND_EQUATION_ALPHA].map(get);
  const enabled = capabilities.map((capability) => gl.isEnabled(capability));
  return {
    drawFramebuffer,
    viewport,
    restore() {
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, drawFramebuffer);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, readFramebuffer);
      gl.viewport(...viewport);
      gl.scissor(...scissor);
      gl.useProgram(program);
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, arrayBuffer);
      gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, unpackBuffer);
      gl.colorMask(...colorMask);
      gl.blendFuncSeparate(...blendFunction);
      gl.blendEquationSeparate(...blendEquation);
      capabilities.forEach((capability, index) => {
        if (enabled[index])
          gl.enable(capability);
        else
          gl.disable(capability);
      });
      textures.forEach(([texture, sampler], unit) => {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.bindSampler(unit, sampler);
      });
      gl.activeTexture(activeTexture);
    }
  };
}
function validRect(rect) {
  return rect && [rect.x, rect.y, rect.width, rect.height].every(Number.isSafeInteger) && rect.width >= 0 && rect.height >= 0;
}
function intersect(a, b) {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x),
    height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y)
  };
}
function createLive2dWebMeshCompositor(gl) {
  if (typeof gl?.createVertexArray !== "function" || gl.isContextLost()) {
    throw new Error("Live2D mesh compositing requires a live WebGL2 context");
  }
  const cleanup = [];
  const own = (resource, deleteResource) => {
    if (!resource)
      throw new Error("Could not allocate a Live2D mesh resource");
    cleanup.push(() => deleteResource.call(gl, resource));
    return resource;
  };
  function dispose() {
    while (cleanup.length)
      cleanup.pop()();
  }
  try {
    let sampler = function(repeat, linear) {
      const key = (repeat ? 2 : 0) + (linear ? 1 : 0);
      if (!samplers.has(key)) {
        const handle = own(gl.createSampler(), gl.deleteSampler);
        const wrap = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
        const filter = linear ? gl.LINEAR : gl.NEAREST;
        gl.samplerParameteri(handle, gl.TEXTURE_WRAP_S, wrap);
        gl.samplerParameteri(handle, gl.TEXTURE_WRAP_T, wrap);
        gl.samplerParameteri(handle, gl.TEXTURE_MIN_FILTER, filter);
        gl.samplerParameteri(handle, gl.TEXTURE_MAG_FILTER, filter);
        samplers.set(key, handle);
      }
      return samplers.get(key);
    }, surface = function(name, width, height) {
      const target = scratch[name] ??= {
        texture: own(gl.createTexture(), gl.deleteTexture),
        framebuffer: own(gl.createFramebuffer(), gl.deleteFramebuffer),
        width: 0,
        height: 0
      };
      if (target.width >= width && target.height >= height)
        return target;
      const nextWidth = width;
      const nextHeight = height;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, target.texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, nextWidth, nextHeight, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, target.framebuffer);
      gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.texture, 0);
      if (gl.checkFramebufferStatus(gl.DRAW_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        throw new Error("Could not allocate complete Live2D mesh framebuffer");
      }
      target.width = nextWidth;
      target.height = nextHeight;
      return target;
    }, drawPass = function(target, draws, bounds, clip, tint) {
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, target.framebuffer);
      gl.viewport(0, 0, bounds.width, bounds.height);
      gl.scissor(0, 0, bounds.width, bounds.height);
      gl.clearBufferfv(gl.COLOR, 0, transparent);
      if (!clip.width || !clip.height)
        return;
      gl.useProgram(mesh.program);
      gl.uniform2f(mesh.uniforms.origin, bounds.x, bounds.y);
      gl.uniform2f(mesh.uniforms.size, bounds.width, bounds.height);
      gl.uniform1i(mesh.uniforms.atlas, 0);
      gl.uniform3f(mesh.uniforms.tintScale, tint[0] * (1 - tint[3]), tint[1] * (1 - tint[4]), tint[2] * (1 - tint[5]));
      gl.uniform3f(mesh.uniforms.tintOffset, tint[0] * tint[3], tint[1] * tint[4], tint[2] * tint[5]);
      gl.activeTexture(gl.TEXTURE0);
      for (const draw of draws) {
        if (!draw.vertices.length)
          continue;
        const visible = draw.clip ? intersect(clip, draw.clip) : clip;
        if (!visible.width || !visible.height)
          continue;
        gl.scissor(visible.x - bounds.x, bounds.y + bounds.height - visible.y - visible.height, visible.width, visible.height);
        gl.bindTexture(gl.TEXTURE_2D, draw.texture);
        gl.bindSampler(0, sampler(draw.repeat ?? true, draw.linear ?? true));
        if (draw.vertices.byteLength > vertexCapacity) {
          vertexCapacity = Math.max(draw.vertices.byteLength, vertexCapacity * 2);
          gl.bufferData(gl.ARRAY_BUFFER, vertexCapacity, gl.STREAM_DRAW);
        }
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, draw.vertices);
        gl.drawArrays(gl.TRIANGLES, 0, draw.vertices.length / 5);
      }
    }, validateLayer = function({ bounds, content, mask, blend = 0, tint = identityTint }, width, height, textures) {
      if (!validRect(bounds) || !bounds.width || !bounds.height || bounds.width > maxDimension || bounds.height > maxDimension || bounds.x < 0 || bounds.y < 0 || bounds.x + bounds.width > width || bounds.y + bounds.height > height || !Number.isInteger(blend) || blend < 0 || blend > 3 || tint?.length !== 6 || !Array.from(tint).every(Number.isFinite) || mask?.bounds && !validRect(mask.bounds)) {
        throw new Error("Invalid Live2D mesh layer");
      }
      function validateDraws(draws) {
        if (!Array.isArray(draws) || !draws.every((draw) => {
          if (!(draw?.vertices instanceof Float32Array) || draw.vertices.length % 15 !== 0 || draw.clip && !validRect(draw.clip))
            return false;
          if (!draw.vertices.length || textures.has(draw.texture))
            return true;
          if (!gl.isTexture(draw.texture))
            return false;
          textures.add(draw.texture);
          return true;
        })) {
          throw new Error("Invalid Live2D mesh draw");
        }
      }
      validateDraws(content);
      if (mask)
        validateDraws(mask.draws);
      return { bounds, content, mask, blend, tint };
    }, replayLayer = function({ bounds, content, mask, blend, tint }, drawFramebuffer, height) {
      const x = bounds.x;
      const y = height - bounds.y - bounds.height;
      gl.enable(gl.SCISSOR_TEST);
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.FUNC_ADD);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      const layerTarget = surface("content", bounds.width, bounds.height);
      drawPass(layerTarget, content, bounds, bounds, tint);
      let maskTarget;
      if (mask) {
        maskTarget = surface("mask", bounds.width, bounds.height);
        const maskClip = mask.bounds ? intersect(bounds, mask.bounds) : bounds;
        drawPass(maskTarget, mask.draws, bounds, maskClip, identityTint);
      }
      gl.disable(gl.SCISSOR_TEST);
      let backdrop;
      if (blend === 2) {
        backdrop = surface("backdrop", bounds.width, bounds.height);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, backdrop.framebuffer);
        gl.blitFramebuffer(x, y, x + bounds.width, y + bounds.height, 0, 0, bounds.width, bounds.height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
        gl.disable(gl.BLEND);
      } else if (blend === 1) {
        gl.blendFunc(gl.ONE, gl.ONE);
      } else if (blend === 3) {
        gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_COLOR, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      }
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, drawFramebuffer);
      gl.viewport(x, y, bounds.width, bounds.height);
      gl.useProgram(composite.program);
      gl.uniform2i(composite.uniforms.origin, x, y);
      gl.uniform1i(composite.uniforms.maskMode, mask ? mask.inverted ? 2 : 1 : 0);
      gl.uniform1i(composite.uniforms.multiplyBlend, blend === 2 ? 1 : 0);
      for (const [unit, name, target] of [
        [0, "content", layerTarget],
        [1, "mask", maskTarget ?? layerTarget],
        [2, "backdrop", backdrop ?? layerTarget]
      ]) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, target.texture);
        gl.bindSampler(unit, sampler(false, false));
        gl.uniform1i(composite.uniforms[name], unit);
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }, drawLayers = function(layers) {
      if (!cleanup.length || gl.isContextLost())
        throw new Error("Live2D mesh compositor is unavailable");
      if (gl.getParameter(gl.TRANSFORM_FEEDBACK_ACTIVE)) {
        throw new Error("Live2D mesh compositing does not support active transform feedback");
      }
      const state = captureState(gl, capabilities);
      let previousReadBuffer;
      try {
        const [viewportX, viewportY, width, height] = state.viewport;
        if (viewportX || viewportY)
          throw new Error("Unsupported Live2D mesh destination viewport");
        const textures = new Set;
        const visibleLayers = layers.map((layer) => validateLayer(layer, width, height, textures)).filter(({ content }) => content.some((draw) => draw.vertices.length));
        if (!visibleLayers.length)
          return false;
        const drawBuffer = gl.getParameter(gl.DRAW_BUFFER0) ?? (state.drawFramebuffer ? gl.NONE : gl.BACK);
        if (drawBuffer === gl.NONE || gl.checkFramebufferStatus(gl.DRAW_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
          throw new Error("Live2D mesh destination is incomplete");
        }
        if (state.drawFramebuffer) {
          for (let index = 1;index < maxDrawBuffers; index++) {
            if (gl.getParameter(gl.DRAW_BUFFER0 + index) !== gl.NONE) {
              throw new Error("Live2D mesh compositing requires a single active draw buffer");
            }
          }
        }
        for (const capability of capabilities)
          gl.disable(capability);
        gl.colorMask(true, true, true, true);
        gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        if (!configured) {
          for (const [location, size, offset] of [[0, 2, 0], [1, 2, 8], [2, 1, 16]]) {
            gl.enableVertexAttribArray(location);
            gl.vertexAttribPointer(location, size, gl.FLOAT, false, 20, offset);
          }
          configured = true;
        }
        if (visibleLayers.some(({ blend }) => blend === 2)) {
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, state.drawFramebuffer);
          previousReadBuffer = gl.getParameter(gl.READ_BUFFER);
          if (previousReadBuffer !== drawBuffer)
            gl.readBuffer(drawBuffer);
        }
        for (const layer of visibleLayers)
          replayLayer(layer, state.drawFramebuffer, height);
        if (gl.isContextLost())
          throw new Error("WebGL2 context lost during Live2D mesh compositing");
        return true;
      } finally {
        if (previousReadBuffer !== undefined)
          gl.readBuffer(previousReadBuffer);
        state.restore();
      }
    };
    const mesh = makeProgram(gl, meshVertex, meshFragment, ["origin", "size", "atlas", "tintScale", "tintOffset"]);
    own(mesh.program, gl.deleteProgram);
    const composite = makeProgram(gl, compositeVertex, compositeFragment, ["origin", "content", "mask", "backdrop", "maskMode", "multiplyBlend"]);
    own(composite.program, gl.deleteProgram);
    const vao = own(gl.createVertexArray(), gl.deleteVertexArray);
    const vbo = own(gl.createBuffer(), gl.deleteBuffer);
    let vertexCapacity = 0;
    let configured = false;
    const maxDimension = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const maxDrawBuffers = gl.getParameter(gl.MAX_DRAW_BUFFERS);
    const capabilities = [
      gl.BLEND,
      gl.SCISSOR_TEST,
      gl.CULL_FACE,
      gl.DEPTH_TEST,
      gl.STENCIL_TEST,
      gl.DITHER,
      gl.POLYGON_OFFSET_FILL,
      gl.SAMPLE_ALPHA_TO_COVERAGE,
      gl.SAMPLE_COVERAGE,
      gl.RASTERIZER_DISCARD
    ];
    const identityTint = [1, 1, 1, 0, 0, 0];
    const transparent = new Float32Array(4);
    const scratch = {};
    const samplers = new Map;
    return { drawLayer: (layer) => drawLayers([layer]), drawLayers, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}

// packages/pocket_live2d/src/web_live2d_mesh_binding.js
var LayerBegin = 11;
var MaskBegin = 12;
var LayerRestore = 13;
var Triangle = 15;
var RepeatTriangle = 16;
function rectangle(xy, wh, scale, width, height) {
  const x = (xy << 16 >> 16) * scale;
  const y = (xy >> 16) * scale;
  return clippedRectangle(x, y, x + (wh & 65535) * scale, y + (wh >>> 16) * scale, width, height);
}
function clippedRectangle(left, top, right, bottom, width, height) {
  const x = Math.max(0, Math.min(width, left));
  const y = Math.max(0, Math.min(height, top));
  return {
    x,
    y,
    width: Math.max(0, Math.min(width, right) - x),
    height: Math.max(0, Math.min(height, bottom) - y)
  };
}
function parseMesh(buffer, pointer, length, width, height, scale, vertices) {
  const words = new Uint32Array(buffer, pointer, length);
  const floats = new Float32Array(buffer, pointer, length);
  const layers = [];
  let group;
  let plain;
  let batch;
  let atlas;
  let vertexEnd = 0;
  function flushPlain() {
    if (!plain)
      return;
    plain.bounds = clippedRectangle(Math.floor(plain.left), Math.floor(plain.top), Math.ceil(plain.right), Math.ceil(plain.bottom), width, height);
    if (plain.bounds.width && plain.bounds.height)
      layers.push(plain);
    plain = undefined;
    batch = undefined;
  }
  for (let index = 0;index < words.length; ) {
    const opcode = words[index];
    if (opcode === LayerBegin) {
      if (group || index + 10 > length)
        return;
      flushPlain();
      const blend = words[index + 3];
      const tint = Array.from(floats.subarray(index + 4, index + 10));
      if (blend > 3 || tint.some((value) => !Number.isFinite(value) || value < 0 || value > 1))
        return;
      group = {
        bounds: rectangle(words[index + 1], words[index + 2], scale, width, height),
        blend,
        tint,
        content: []
      };
      index += 10;
    } else if (opcode === MaskBegin) {
      if (!group || group.mask || !group.content.length || index + 4 > length || words[index + 1] > 1)
        return;
      group.mask = {
        inverted: words[index + 1] === 1,
        bounds: rectangle(words[index + 2], words[index + 3], scale, width, height),
        draws: []
      };
      batch = undefined;
      index += 4;
    } else if (opcode === LayerRestore) {
      if (!group || !group.content.length)
        return;
      if (group.bounds.width && group.bounds.height)
        layers.push(group);
      group = undefined;
      batch = undefined;
      index++;
    } else if (opcode === Triangle || opcode === RepeatTriangle) {
      if (index + 15 > length)
        return;
      atlas ??= words[index + 1];
      const color = words[index + 14];
      if (words[index + 1] !== atlas || (color & 16777215) !== 16777215)
        return;
      if (!group && !plain) {
        plain = { content: [], left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
      }
      const repeat = opcode === RepeatTriangle;
      if (!batch || batch.repeat !== repeat) {
        batch = { start: vertexEnd, end: vertexEnd, repeat };
        (group?.mask?.draws ?? group?.content ?? plain.content).push(batch);
      }
      const alpha = (color >>> 24) / 255;
      for (let offset = index + 2;offset < index + 14; offset += 4) {
        const x = Math.fround(floats[offset] * scale);
        const y = Math.fround(floats[offset + 1] * scale);
        const u = floats[offset + 2];
        const v = floats[offset + 3];
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(u) || !Number.isFinite(v))
          return;
        vertices[vertexEnd++] = x;
        vertices[vertexEnd++] = y;
        vertices[vertexEnd++] = u;
        vertices[vertexEnd++] = v;
        vertices[vertexEnd++] = alpha;
        if (plain) {
          plain.left = Math.min(plain.left, x);
          plain.top = Math.min(plain.top, y);
          plain.right = Math.max(plain.right, x);
          plain.bottom = Math.max(plain.bottom, y);
        }
      }
      batch.end = vertexEnd;
      index += 15;
    } else {
      return;
    }
  }
  if (group || atlas === undefined)
    return;
  flushPlain();
  return layers;
}
function makeBlit(gl) {
  const program = gl.createProgram();
  if (!program)
    throw new Error("Could not allocate Live2D blit program");
  const shaders = [];
  try {
    for (const [type, source] of [[gl.VERTEX_SHADER, `#version 300 es
void main() {
  vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`], [gl.FRAGMENT_SHADER, `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D image;
out vec4 color;
void main() {
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  pixel.y = textureSize(image, 0).y - 1 - pixel.y;
  color = texelFetch(image, pixel, 0);
}`]]) {
      const shader = gl.createShader(type);
      if (!shader)
        throw new Error("Could not allocate Live2D blit shader");
      shaders.push(shader);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
        throw new Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS))
      throw new Error(gl.getProgramInfoLog(program));
    return program;
  } catch (error) {
    gl.deleteProgram(program);
    throw error;
  } finally {
    for (const shader of shaders)
      gl.deleteShader(shader);
  }
}
function createRenderer(gl) {
  const blit = makeBlit(gl);
  const image = gl.getUniformLocation(blit, "image");
  const slots = [];
  let compositor;
  try {
    compositor = createLive2dWebMeshCompositor(gl);
    for (let index = 0;index < 3; index++) {
      const texture = gl.createTexture();
      if (!texture)
        throw new Error("Could not allocate Live2D frame texture");
      slots.push({ texture });
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    }
  } catch (error) {
    for (const { texture } of slots)
      gl.deleteTexture(texture);
    compositor?.dispose();
    gl.deleteProgram(blit);
    throw error;
  }
  function upload(slot, buffer, pointer, width, height, revision) {
    if (slot.width === width && slot.height === height && slot.revision === revision)
      return;
    const pixels = new Uint8Array(buffer, pointer, width * height * 4);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, slot.texture);
    if (slot.width === width && slot.height === height) {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    }
    if (gl.getError() !== gl.NO_ERROR)
      throw new Error("Could not upload Live2D frame texture");
    Object.assign(slot, { width, height, revision });
  }
  function drawImage(slot, blend) {
    if (blend) {
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.FUNC_ADD);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    } else {
      gl.disable(gl.BLEND);
    }
    gl.useProgram(blit);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindSampler(0, null);
    gl.bindTexture(gl.TEXTURE_2D, slot.texture);
    gl.uniform1i(image, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  return {
    maxDimension: gl.getParameter(gl.MAX_TEXTURE_SIZE),
    dispose() {
      for (const { texture } of slots)
        gl.deleteTexture(texture);
      compositor.dispose();
      gl.deleteProgram(blit);
    },
    draw(buffer, width, height, layers, vertices, atlas, background, foreground, linear) {
      for (const [index, parameters] of [atlas, background, foreground].entries()) {
        upload(slots[index], buffer, ...parameters);
      }
      for (const layer of layers) {
        for (const draws of [layer.content, layer.mask?.draws ?? []]) {
          for (const draw of draws) {
            draw.vertices = vertices.subarray(draw.start, draw.end);
            draw.texture = slots[0].texture;
            draw.linear = linear;
          }
        }
      }
      gl.viewport(0, 0, width, height);
      gl.disable(gl.DITHER);
      drawImage(slots[1], false);
      if (layers.length)
        compositor.drawLayers(layers);
      drawImage(slots[2], true);
      return gl.getError() === gl.NO_ERROR && !gl.isContextLost();
    }
  };
}
function createWebLive2dMeshBinding(context) {
  let canvas;
  let gl;
  try {
    canvas = context.canvas.ownerDocument?.createElement("canvas");
    gl = canvas?.getContext("webgl2", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
      failIfMajorPerformanceCaveat: true
    });
    if (!gl)
      return null;
    const debug = gl.getExtension("WEBGL_debug_renderer_info");
    if (debug && /swiftshader|llvmpipe|softpipe|software rasterizer|microsoft basic render driver/i.test(String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)))) {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
      return null;
    }
  } catch {
    return null;
  }
  let renderer;
  let disposed = false;
  let unavailable = false;
  let vertices = new Float32Array(0);
  const contextLost = (event) => {
    event.preventDefault();
    renderer = undefined;
  };
  canvas.addEventListener("webglcontextlost", contextLost);
  function available() {
    if (disposed || unavailable)
      return false;
    if (gl.isContextLost()) {
      renderer = undefined;
      return false;
    }
    try {
      renderer ??= createRenderer(gl);
      return true;
    } catch {
      if (!gl.isContextLost())
        unavailable = true;
      return false;
    }
  }
  return {
    available,
    dispose() {
      if (disposed)
        return;
      disposed = true;
      canvas.removeEventListener("webglcontextlost", contextLost);
      try {
        renderer?.dispose();
        gl.getExtension("WEBGL_lose_context")?.loseContext();
      } finally {
        renderer = undefined;
        vertices = new Float32Array(0);
        gl = null;
        canvas = null;
      }
    },
    frame(memory, width, height, scale, wordsPtr, wordsLen, texPtr, texWidth, texHeight, texRevision, linear, bgPtr, fgPtr, bgRevision, fgRevision) {
      try {
        if (!available() || ![width, height, texWidth, texHeight, scale, wordsLen].every((value) => Number.isSafeInteger(value) && value > 0) || context.canvas.width !== width || context.canvas.height !== height || Math.max(width, height, texWidth, texHeight) > renderer.maxDimension)
          return 0;
        const buffer = memory.buffer;
        for (const [ptr, length] of [
          [wordsPtr, wordsLen * 4],
          [texPtr, texWidth * texHeight * 4],
          [bgPtr, width * height * 4],
          [fgPtr, width * height * 4]
        ]) {
          if (!Number.isSafeInteger(ptr) || ptr <= 0 || !Number.isSafeInteger(length) || ptr + length > buffer.byteLength)
            return 0;
        }
        if (wordsLen > vertices.length) {
          vertices = new Float32Array(Math.max(wordsLen, vertices.length * 2));
        }
        const layers = parseMesh(buffer, wordsPtr, wordsLen, width, height, scale, vertices);
        if (!layers)
          return 0;
        if (canvas.width !== width)
          canvas.width = width;
        if (canvas.height !== height)
          canvas.height = height;
        if (gl.drawingBufferWidth !== width || gl.drawingBufferHeight !== height)
          return 0;
        if (!renderer.draw(buffer, width, height, layers, vertices, [texPtr, texWidth, texHeight, texRevision], [bgPtr, width, height, bgRevision], [fgPtr, width, height, fgRevision], !!linear))
          return 0;
        context.save();
        try {
          context.resetTransform();
          context.globalAlpha = 1;
          context.globalCompositeOperation = "copy";
          context.filter = "none";
          context.shadowColor = "transparent";
          context.drawImage(canvas, 0, 0);
        } finally {
          context.restore();
        }
        return 1;
      } catch {
        return 0;
      }
    }
  };
}

// targets/web/native_text.js
var fontSizes = [12, 14, 16, 18, 20, 24, 36, 12, 14, 16, 18, 20, 24, 36, 54, 54, 12, 14, 16, 10, 10];
var proportional = "system-ui, -apple-system, sans-serif";
var monospace = "ui-monospace, SFMono-Regular, Menlo, Consolas, 'DejaVu Sans Mono', monospace";
var trackingFlag = 1 << 16;
var affineFlag = 1 << 17;
function createWebNativeText(output) {
  const canvas = output.canvas.ownerDocument.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context)
    return null;
  const decoder = new TextDecoder;
  const hasLetterSpacing = typeof context.letterSpacing === "string";
  const lineHeights = new Map;
  function setFont(slot, tracking) {
    const size = fontSizes[slot] ?? 14;
    const weight = slot >= 7 && slot <= 13 || slot === 15 || slot === 20 ? 700 : 400;
    context.font = `${weight} ${size}px ${slot >= 16 && slot <= 18 ? monospace : proportional}`;
    context.textBaseline = "middle";
    context.textAlign = "left";
    if (hasLetterSpacing)
      context.letterSpacing = `${tracking}px`;
    return size;
  }
  function effectiveLineHeight(slot, size, override) {
    if (Number.isFinite(override))
      return override;
    if (!lineHeights.has(slot)) {
      const sample = context.measureText("Mg汉");
      const measured = sample.fontBoundingBoxAscent + sample.fontBoundingBoxDescent;
      lineHeights.set(slot, Math.max(size, Math.ceil(measured > 0 ? measured : size * 1.2)));
    }
    return lineHeights.get(slot);
  }
  function glyphRuns(line, tracking) {
    const chars = tracking && !hasLetterSpacing ? Array.from(line) : [line];
    let width = 0;
    const glyphs = chars.map((value) => {
      const metrics = context.measureText(value);
      const glyph = { value, x: width, metrics };
      width += metrics.width + (tracking && !hasLetterSpacing ? tracking : 0);
      return glyph;
    });
    return { width: Math.max(0, width), glyphs };
  }
  function readText(memory, ptr, length) {
    return decoder.decode(new Uint8Array(memory.buffer, ptr, length));
  }
  return {
    measure(memory, ptr, length, slot, tracking, lineHeight, outPtr) {
      const lines = readText(memory, ptr, length).split(`
`);
      const size = setFont(slot, tracking);
      let width = 0;
      for (const line of lines)
        width = Math.max(width, glyphRuns(line, tracking).width);
      const output2 = new Float32Array(memory.buffer, outPtr, 2);
      output2[0] = width;
      output2[1] = effectiveLineHeight(slot, size, lineHeight) * lines.length;
      return 1;
    },
    raster(memory, ptr, count, scale, clipLeft, clipTop, clipRight, clipBottom, maskPtr, maskCapacity, rectPtr) {
      if (count < 8 || clipLeft >= clipRight || clipTop >= clipBottom)
        return 0;
      const words = new Uint32Array(memory.buffer, ptr, count);
      const floats = new Float32Array(memory.buffer, ptr, count);
      const header = words[1];
      const slot = header & 255;
      const align = header >>> 8 & 255;
      const [x, y, boxWidth, lineHeight] = floats.subarray(2, 6);
      let index = 8;
      const tracking = header & trackingFlag ? floats[index++] : 0;
      const affine = header & affineFlag ? floats.subarray(index, index + 4) : [1, 0, 0, 1];
      if (header & affineFlag)
        index += 4;
      const [a, b, c, d] = affine;
      if (index * 4 + words[7] > count * 4 || affine.length !== 4 || ![x, y, boxWidth, tracking, a, b, c, d].every(Number.isFinite))
        return 0;
      const size = setFont(slot, tracking);
      const step = effectiveLineHeight(slot, size, lineHeight);
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      const runs = [];
      const lines = readText(memory, ptr + index * 4, words[7]).split(`
`);
      for (const [lineIndex, line] of lines.entries()) {
        if (!line)
          continue;
        const { width: width2, glyphs } = glyphRuns(line, tracking);
        const offset = align === 1 ? (boxWidth - width2) / 2 : align === 2 ? boxWidth - width2 : 0;
        const midY = lineIndex * step + step * 0.5;
        for (const glyph of glyphs) {
          const left2 = offset + glyph.x;
          const m = glyph.metrics;
          const boxLeft = Number.isFinite(m.actualBoundingBoxLeft) ? m.actualBoundingBoxLeft : size;
          const boxRight = Number.isFinite(m.actualBoundingBoxRight) ? m.actualBoundingBoxRight : m.width + size;
          const boxAscent = Number.isFinite(m.actualBoundingBoxAscent) ? m.actualBoundingBoxAscent : size;
          const boxDescent = Number.isFinite(m.actualBoundingBoxDescent) ? m.actualBoundingBoxDescent : size;
          const xs = [left2 - boxLeft, left2 + boxRight];
          const ys = [midY - boxAscent, midY + boxDescent];
          for (const u of xs) {
            for (const v of ys) {
              const px = (x + a * u + c * v) * scale;
              const py = (y + b * u + d * v) * scale;
              minX = Math.min(minX, px);
              maxX = Math.max(maxX, px);
              minY = Math.min(minY, py);
              maxY = Math.max(maxY, py);
            }
          }
          runs.push({ value: glyph.value, left: left2, top: midY });
        }
      }
      if (!runs.length)
        return 0;
      const left = Math.max(clipLeft, Math.floor(minX) - 1);
      const top = Math.max(clipTop, Math.floor(minY) - 1);
      const right = Math.min(clipRight, Math.ceil(maxX) + 1);
      const bottom = Math.min(clipBottom, Math.ceil(maxY) + 1);
      const width = right - left;
      const height = bottom - top;
      if (!(width > 0 && height > 0))
        return 0;
      if (width * height > maskCapacity)
        return -width * height;
      if (canvas.width !== width)
        canvas.width = width;
      if (canvas.height !== height)
        canvas.height = height;
      context.resetTransform();
      context.clearRect(0, 0, width, height);
      setFont(slot, tracking);
      context.setTransform(a * scale, b * scale, c * scale, d * scale, x * scale - left, y * scale - top);
      context.fillStyle = "#fff";
      for (const run of runs)
        context.fillText(run.value, run.left, run.top);
      const rgba = context.getImageData(0, 0, width, height).data;
      const mask = new Uint8Array(memory.buffer, maskPtr, width * height);
      for (let i = 0;i < mask.length; i++)
        mask[i] = rgba[i * 4 + 3];
      new Int32Array(memory.buffer, rectPtr, 4).set([left, top, right, bottom]);
      return 1;
    }
  };
}

// targets/web/threert_pk3g_decoder.js
var PK3G_MAGIC = "PK3G";
var PK3G_VERSION = 1;
var PK3G_HEADER_BYTES = 112;
var PK3G_LIGHT_BYTES = 48;
var PK3G_JOINT_BYTES = 64;
var PK3G_TEXTURE_HEADER_BYTES = 24;
var PK3G_MESH_HEADER_BYTES = 144;
var PK3G_FLAG_CLEAR_COLOR = 1;
var PK3G_FLAG_SRGB_OUTPUT = 4;
var PK3G_TEX_FLAG_REPEAT = 1;
var PK3G_TEX_FLAG_SRGB = 2;
var PK3G_TEX_FLAG_CACHED_ONLY = 4;
var PK3G_MESH_FLAG_HAS_NORMALS = 1;
var PK3G_MESH_FLAG_HAS_UVS = 2;
var PK3G_MESH_FLAG_SKINNED_LBS4 = 4;
var PK3G_MAT_FLAG_DOUBLE_SIDED = 1;
var PK3G_MAT_FLAG_TRANSPARENT = 2;
var PK3G_MAT_FLAG_TEXTURE_REPEAT = 4;
var PK3G_MATERIAL_LAYER_NAMES = Object.freeze([
  "default",
  "skin",
  "cloth",
  "hair",
  "accessory"
]);
function align4(n) {
  return n + 3 & ~3;
}
function normalizePacketBytes(input) {
  if (input instanceof Uint8Array)
    return input;
  if (input instanceof ArrayBuffer)
    return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  if (Array.isArray(input)) {
    return Uint8Array.from(input);
  }
  if (typeof input === "string") {
    if (typeof globalThis.atob === "function") {
      const bin = globalThis.atob(input);
      const out = new Uint8Array(bin.length);
      for (let i = 0;i < bin.length; i += 1)
        out[i] = bin.charCodeAt(i);
      return out;
    }
    if (typeof globalThis.Buffer === "function") {
      const buf = globalThis.Buffer.from(input, "base64");
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    }
  }
  throw new TypeError("PK3G packet must be a Uint8Array, ArrayBuffer, byte array, or base64 string");
}
function readF32Array(dv, offset, count) {
  const out = new Float32Array(count);
  for (let i = 0;i < count; i += 1) {
    out[i] = dv.getFloat32(offset + i * 4, true);
  }
  return out;
}
function readU32Array(dv, offset, count) {
  const out = new Uint32Array(count);
  for (let i = 0;i < count; i += 1) {
    out[i] = dv.getUint32(offset + i * 4, true);
  }
  return out;
}
function readU16Array(dv, offset, count) {
  const out = new Uint16Array(count);
  for (let i = 0;i < count; i += 1) {
    out[i] = dv.getUint16(offset + i * 2, true);
  }
  return out;
}
function decodePk3gPacket(rawInput) {
  const bytes = normalizePacketBytes(rawInput);
  if (bytes.byteLength < PK3G_HEADER_BYTES) {
    throw new RangeError(`PK3G decode: packet shorter than ${PK3G_HEADER_BYTES}-byte header`);
  }
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (magic !== PK3G_MAGIC) {
    throw new Error(`PK3G decode: invalid magic "${magic}"`);
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = dv.getUint16(4, true);
  if (version !== PK3G_VERSION) {
    throw new Error(`PK3G decode: unsupported version ${version}`);
  }
  const flags = dv.getUint16(6, true);
  const viewportWidth = dv.getUint32(8, true);
  const viewportHeight = dv.getUint32(12, true);
  if (viewportWidth === 0 || viewportHeight === 0) {
    throw new RangeError("PK3G decode: viewport dimensions must be positive");
  }
  const viewProj = readF32Array(dv, 16, 16);
  const near = dv.getFloat32(80, true);
  const bgColor = [dv.getFloat32(84, true), dv.getFloat32(88, true), dv.getFloat32(92, true)];
  const lightCount = dv.getUint32(96, true);
  const jointCount = dv.getUint32(100, true);
  const textureCount = dv.getUint32(104, true);
  const meshCount = dv.getUint32(108, true);
  let off = PK3G_HEADER_BYTES;
  const ensureBytes = (need, label) => {
    if (off + need > bytes.byteLength) {
      throw new RangeError(`PK3G decode: truncated ${label} at offset ${off} (need ${need}, len ${bytes.byteLength})`);
    }
  };
  ensureBytes(lightCount * PK3G_LIGHT_BYTES, "lights");
  const lights = new Array(lightCount);
  for (let li = 0;li < lightCount; li += 1) {
    lights[li] = {
      px: dv.getFloat32(off, true),
      py: dv.getFloat32(off + 4, true),
      pz: dv.getFloat32(off + 8, true),
      dx: dv.getFloat32(off + 12, true),
      dy: dv.getFloat32(off + 16, true),
      dz: dv.getFloat32(off + 20, true),
      r: dv.getFloat32(off + 24, true),
      g: dv.getFloat32(off + 28, true),
      b: dv.getFloat32(off + 32, true),
      weight: dv.getFloat32(off + 36, true),
      rangeSq: dv.getFloat32(off + 40, true),
      directional: (dv.getUint32(off + 44, true) & 1) !== 0
    };
    off += PK3G_LIGHT_BYTES;
  }
  ensureBytes(jointCount * PK3G_JOINT_BYTES, "joint matrices");
  const jointMatrices = readF32Array(dv, off, jointCount * 16);
  off += jointCount * PK3G_JOINT_BYTES;
  const textures = new Array(textureCount);
  for (let ti = 0;ti < textureCount; ti += 1) {
    ensureBytes(PK3G_TEXTURE_HEADER_BYTES, `texture[${ti}] header`);
    const handle = dv.getUint32(off, true);
    const revision = dv.getUint32(off + 4, true);
    const width = dv.getUint32(off + 8, true);
    const height = dv.getUint32(off + 12, true);
    const texFlags = dv.getUint32(off + 16, true);
    const byteLength = dv.getUint32(off + 20, true);
    off += PK3G_TEXTURE_HEADER_BYTES;
    const cachedOnly = (texFlags & PK3G_TEX_FLAG_CACHED_ONLY) !== 0;
    let pixels = null;
    if (!cachedOnly && byteLength > 0) {
      const padded = align4(byteLength);
      ensureBytes(padded, `texture[${ti}] pixels`);
      pixels = bytes.subarray(off, off + byteLength);
      off += padded;
    }
    textures[ti] = {
      handle,
      revision,
      width,
      height,
      repeat: (texFlags & PK3G_TEX_FLAG_REPEAT) !== 0,
      srgb: (texFlags & PK3G_TEX_FLAG_SRGB) !== 0,
      cachedOnly,
      pixels
    };
  }
  const meshes = new Array(meshCount);
  for (let mi = 0;mi < meshCount; mi += 1) {
    ensureBytes(PK3G_MESH_HEADER_BYTES, `mesh[${mi}] header`);
    const vertexCount = dv.getUint32(off, true);
    const indexCount = dv.getUint32(off + 4, true);
    const meshFlags = dv.getUint32(off + 8, true);
    const jointPaletteOffset = dv.getUint32(off + 12, true);
    const worldMatrix = readF32Array(dv, off + 16, 16);
    const layerCode = dv.getUint32(off + 80, true);
    const matFlags = dv.getUint32(off + 84, true);
    const material = {
      layerCode,
      layer: PK3G_MATERIAL_LAYER_NAMES[layerCode] || "default",
      doubleSided: (matFlags & PK3G_MAT_FLAG_DOUBLE_SIDED) !== 0,
      transparent: (matFlags & PK3G_MAT_FLAG_TRANSPARENT) !== 0,
      textureRepeat: (matFlags & PK3G_MAT_FLAG_TEXTURE_REPEAT) !== 0,
      baseColor: [dv.getFloat32(off + 88, true), dv.getFloat32(off + 92, true), dv.getFloat32(off + 96, true)],
      emissive: [dv.getFloat32(off + 100, true), dv.getFloat32(off + 104, true), dv.getFloat32(off + 108, true)],
      opacity: dv.getFloat32(off + 112, true),
      alphaCutoff: dv.getFloat32(off + 116, true),
      polygonOffsetFactor: dv.getFloat32(off + 120, true),
      polygonOffsetUnits: dv.getFloat32(off + 124, true),
      textureHandle: dv.getUint32(off + 128, true),
      roughness: dv.getFloat32(off + 132, true),
      metallic: dv.getFloat32(off + 136, true)
    };
    off += PK3G_MESH_HEADER_BYTES;
    const posBytes = vertexCount * 12;
    ensureBytes(posBytes, `mesh[${mi}] positions`);
    const positions = readF32Array(dv, off, vertexCount * 3);
    off += posBytes;
    let normals = null;
    if ((meshFlags & PK3G_MESH_FLAG_HAS_NORMALS) !== 0) {
      ensureBytes(vertexCount * 12, `mesh[${mi}] normals`);
      normals = readF32Array(dv, off, vertexCount * 3);
      off += vertexCount * 12;
    }
    let uvs = null;
    if ((meshFlags & PK3G_MESH_FLAG_HAS_UVS) !== 0) {
      ensureBytes(vertexCount * 8, `mesh[${mi}] uvs`);
      uvs = readF32Array(dv, off, vertexCount * 2);
      off += vertexCount * 8;
    }
    let indices = null;
    if (indexCount > 0) {
      ensureBytes(indexCount * 4, `mesh[${mi}] indices`);
      indices = readU32Array(dv, off, indexCount);
      off += indexCount * 4;
    }
    let jointIndices = null;
    let jointWeights = null;
    const skinned = (meshFlags & PK3G_MESH_FLAG_SKINNED_LBS4) !== 0;
    if (skinned) {
      const jiBytes = align4(vertexCount * 8);
      ensureBytes(jiBytes + vertexCount * 16, `mesh[${mi}] skinning`);
      jointIndices = readU16Array(dv, off, vertexCount * 4);
      off += jiBytes;
      jointWeights = readF32Array(dv, off, vertexCount * 4);
      off += vertexCount * 16;
    }
    meshes[mi] = {
      vertexCount,
      indexCount,
      meshFlags,
      skinned,
      jointPaletteOffset,
      worldMatrix,
      material,
      positions,
      normals,
      uvs,
      indices,
      jointIndices,
      jointWeights
    };
  }
  return {
    version,
    flags,
    viewportWidth,
    viewportHeight,
    viewProj,
    near,
    bgColor,
    lights,
    jointMatrices,
    jointCount,
    textures,
    meshes
  };
}
var WEIGHT_EPSILON = 0.0000001;
var WEIGHT_RENORM_TOL = 0.00001;
var NORMAL_LEN_SQ_EPS = 0.000000000001;
function skinLbs4Buffer(bindPositions, bindNormals, jointIndices, jointWeights, jointMatrices, paletteOffset = 0) {
  const vertexCount = Math.floor(bindPositions.length / 3);
  const outPositions = new Float32Array(bindPositions.length);
  const skinNormals = bindNormals !== null && bindNormals !== undefined;
  const outNormals = skinNormals ? new Float32Array(bindNormals.length) : null;
  const baseFloatOffset = Math.max(0, Math.floor(paletteOffset)) * 16;
  const totalJoints = Math.floor(Math.max(0, jointMatrices.length - baseFloatOffset) / 16);
  for (let v = 0;v < vertexCount; v += 1) {
    const pOff = v * 3;
    const iOff = v * 4;
    const px = bindPositions[pOff];
    const py = bindPositions[pOff + 1];
    const pz = bindPositions[pOff + 2];
    const bnx = skinNormals ? bindNormals[pOff] : 0;
    const bny = skinNormals ? bindNormals[pOff + 1] : 0;
    const bnz = skinNormals ? bindNormals[pOff + 2] : 0;
    let sx = 0, sy = 0, sz = 0;
    let nxAcc = 0, nyAcc = 0, nzAcc = 0;
    let wSum = 0;
    for (let slot = 0;slot < 4; slot += 1) {
      const w = jointWeights[iOff + slot];
      if (!Number.isFinite(w) || Math.abs(w) <= WEIGHT_EPSILON)
        continue;
      const joint = jointIndices[iOff + slot];
      if (joint >= totalJoints)
        continue;
      const mOff = baseFloatOffset + joint * 16;
      const m0 = jointMatrices[mOff], m1 = jointMatrices[mOff + 1], m2 = jointMatrices[mOff + 2];
      const m4 = jointMatrices[mOff + 4], m5 = jointMatrices[mOff + 5], m6 = jointMatrices[mOff + 6];
      const m8 = jointMatrices[mOff + 8], m9 = jointMatrices[mOff + 9], m10 = jointMatrices[mOff + 10];
      const m12 = jointMatrices[mOff + 12], m13 = jointMatrices[mOff + 13], m14 = jointMatrices[mOff + 14];
      sx += (m0 * px + m4 * py + m8 * pz + m12) * w;
      sy += (m1 * px + m5 * py + m9 * pz + m13) * w;
      sz += (m2 * px + m6 * py + m10 * pz + m14) * w;
      wSum += w;
      if (skinNormals) {
        nxAcc += (m0 * bnx + m4 * bny + m8 * bnz) * w;
        nyAcc += (m1 * bnx + m5 * bny + m9 * bnz) * w;
        nzAcc += (m2 * bnx + m6 * bny + m10 * bnz) * w;
      }
    }
    if (Math.abs(wSum) <= WEIGHT_EPSILON || !Number.isFinite(wSum)) {
      outPositions[pOff] = px;
      outPositions[pOff + 1] = py;
      outPositions[pOff + 2] = pz;
      if (skinNormals && outNormals) {
        const lenSq = bnx * bnx + bny * bny + bnz * bnz;
        if (lenSq > NORMAL_LEN_SQ_EPS && Number.isFinite(lenSq)) {
          const inv = 1 / Math.sqrt(lenSq);
          outNormals[pOff] = bnx * inv;
          outNormals[pOff + 1] = bny * inv;
          outNormals[pOff + 2] = bnz * inv;
        }
      }
      continue;
    }
    if (Math.abs(wSum - 1) > WEIGHT_RENORM_TOL) {
      const invW = 1 / wSum;
      sx *= invW;
      sy *= invW;
      sz *= invW;
      if (skinNormals) {
        nxAcc *= invW;
        nyAcc *= invW;
        nzAcc *= invW;
      }
    }
    outPositions[pOff] = sx;
    outPositions[pOff + 1] = sy;
    outPositions[pOff + 2] = sz;
    if (skinNormals && outNormals) {
      const lenSq = nxAcc * nxAcc + nyAcc * nyAcc + nzAcc * nzAcc;
      if (lenSq > NORMAL_LEN_SQ_EPS && Number.isFinite(lenSq)) {
        const inv = 1 / Math.sqrt(lenSq);
        outNormals[pOff] = nxAcc * inv;
        outNormals[pOff + 1] = nyAcc * inv;
        outNormals[pOff + 2] = nzAcc * inv;
      }
    }
  }
  return { positions: outPositions, normals: outNormals, vertexCount };
}

// targets/web/threert_render_quality.js
var DEFAULT_WEB_RENDER_QUALITY = "high";
var WEB_RENDER_QUALITY_PRESETS = Object.freeze({
  low: Object.freeze({
    tier: "low",
    resolutionScale: 0.65,
    shadows: false,
    shadowMapSize: 512,
    toneMapping: "none",
    toneMappingExposure: 1,
    maxDynamicLights: 2,
    studioLighting: true
  }),
  medium: Object.freeze({
    tier: "medium",
    resolutionScale: 0.85,
    shadows: true,
    shadowMapSize: 1024,
    toneMapping: "aces",
    toneMappingExposure: 1,
    maxDynamicLights: 4,
    studioLighting: true
  }),
  high: Object.freeze({
    tier: "high",
    resolutionScale: 1,
    shadows: true,
    shadowMapSize: 2048,
    toneMapping: "aces",
    toneMappingExposure: 1,
    maxDynamicLights: 8,
    studioLighting: true
  }),
  ultra: Object.freeze({
    tier: "ultra",
    resolutionScale: 1.25,
    shadows: true,
    shadowMapSize: 4096,
    toneMapping: "aces",
    toneMappingExposure: 1,
    maxDynamicLights: 16,
    studioLighting: true
  })
});
var VALID_TONE_MAPPINGS = new Set(["none", "linear", "reinhard", "aces"]);
function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}
function resolveWebRenderQualityProfile(input, baseProfile = WEB_RENDER_QUALITY_PRESETS.high) {
  const fallback = baseProfile && typeof baseProfile === "object" ? baseProfile : WEB_RENDER_QUALITY_PRESETS.high;
  if (input === undefined || input === null) {
    return { ...fallback };
  }
  if (typeof input === "string") {
    const key = input.trim().toLowerCase();
    if (!Object.hasOwn(WEB_RENDER_QUALITY_PRESETS, key)) {
      throw new RangeError(`Unknown Web render quality tier "${input}". Expected "low" | "medium" | "high" | "ultra".`);
    }
    return { ...WEB_RENDER_QUALITY_PRESETS[key] };
  }
  if (typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("setRenderQuality expects a tier string or quality profile object.");
  }
  let seed = fallback;
  if (input.tier !== undefined) {
    const key = String(input.tier).trim().toLowerCase();
    if (!Object.hasOwn(WEB_RENDER_QUALITY_PRESETS, key)) {
      throw new RangeError(`Unknown Web render quality tier "${String(input.tier)}". Expected "low" | "medium" | "high" | "ultra".`);
    }
    seed = WEB_RENDER_QUALITY_PRESETS[key];
  }
  let resolutionScale = seed.resolutionScale;
  if (input.resolutionScale !== undefined) {
    const n = Number(input.resolutionScale);
    if (!Number.isFinite(n) || n <= 0) {
      throw new RangeError(`Invalid resolutionScale "${String(input.resolutionScale)}". Must be a positive finite number.`);
    }
    resolutionScale = clamp(n, 0.25, 2);
  }
  let shadowMapSize = seed.shadowMapSize;
  if (input.shadowMapSize !== undefined) {
    const n = Math.floor(Number(input.shadowMapSize));
    if (!Number.isFinite(n) || n < 128) {
      throw new RangeError(`Invalid shadowMapSize "${String(input.shadowMapSize)}". Must be >= 128.`);
    }
    shadowMapSize = clamp(n, 128, 8192);
  }
  let toneMapping = seed.toneMapping;
  if (input.toneMapping !== undefined) {
    const tm = String(input.toneMapping).trim().toLowerCase();
    if (!VALID_TONE_MAPPINGS.has(tm)) {
      throw new RangeError(`Unknown toneMapping "${String(input.toneMapping)}". Expected "none" | "linear" | "reinhard" | "aces".`);
    }
    toneMapping = tm;
  }
  let toneMappingExposure = seed.toneMappingExposure;
  if (input.toneMappingExposure !== undefined) {
    const n = Number(input.toneMappingExposure);
    if (!Number.isFinite(n) || n <= 0) {
      throw new RangeError(`Invalid toneMappingExposure "${String(input.toneMappingExposure)}".`);
    }
    toneMappingExposure = clamp(n, 0.1, 8);
  }
  let maxDynamicLights = seed.maxDynamicLights;
  if (input.maxDynamicLights !== undefined) {
    const n = Math.floor(Number(input.maxDynamicLights));
    if (!Number.isFinite(n) || n < 0) {
      throw new RangeError(`Invalid maxDynamicLights "${String(input.maxDynamicLights)}".`);
    }
    maxDynamicLights = clamp(n, 0, 64);
  }
  return {
    tier: seed.tier,
    resolutionScale,
    shadows: input.shadows !== undefined ? Boolean(input.shadows) : seed.shadows,
    shadowMapSize,
    toneMapping,
    toneMappingExposure,
    maxDynamicLights,
    studioLighting: input.studioLighting !== undefined ? Boolean(input.studioLighting) : seed.studioLighting
  };
}
function resolveThreeToneMappingConstant(THREE, mode) {
  if (!THREE || typeof THREE !== "object")
    return;
  switch (mode) {
    case "aces":
      return THREE.ACESFilmicToneMapping;
    case "reinhard":
      return THREE.ReinhardToneMapping;
    case "linear":
      return THREE.LinearToneMapping;
    case "none":
      return THREE.NoToneMapping;
    default:
      return THREE.ACESFilmicToneMapping;
  }
}
function applyLightShadowConfig(light, profile) {
  if (!light || typeof light !== "object")
    return;
  const enableShadow = Boolean(profile.shadows);
  light.castShadow = enableShadow;
  if (light.shadow && typeof light.shadow === "object") {
    const size = profile.shadowMapSize;
    if (light.shadow.mapSize) {
      const prevW = light.shadow.mapSize.width ?? light.shadow.mapSize.x;
      const prevH = light.shadow.mapSize.height ?? light.shadow.mapSize.y;
      if (typeof light.shadow.mapSize.set === "function") {
        light.shadow.mapSize.set(size, size);
      } else {
        light.shadow.mapSize.width = size;
        light.shadow.mapSize.height = size;
      }
      if ((prevW !== size || prevH !== size) && light.shadow.map) {
        light.shadow.map.dispose?.();
        light.shadow.map = null;
      }
    }
    light.shadow.needsUpdate = true;
  }
}
function applyRenderQualityToThreeRenderer(renderer, THREE, profile, baseDpr, options = {}) {
  if (!renderer || !profile)
    return { effectivePixelRatio: baseDpr || 1 };
  const safeDpr = Math.max(0.5, Math.min(4, Number(baseDpr) || 1));
  const effectivePixelRatio = clamp(safeDpr * profile.resolutionScale, 0.25, 4);
  renderer.setPixelRatio?.(effectivePixelRatio);
  if (renderer.shadowMap && typeof renderer.shadowMap === "object") {
    renderer.shadowMap.enabled = Boolean(profile.shadows);
    if (profile.shadows && THREE?.PCFSoftShadowMap !== undefined) {
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    }
    renderer.shadowMap.needsUpdate = true;
  }
  const tmConstant = resolveThreeToneMappingConstant(THREE, profile.toneMapping);
  if (tmConstant !== undefined) {
    renderer.toneMapping = tmConstant;
  }
  renderer.toneMappingExposure = profile.toneMappingExposure;
  if (options.studioGroup) {
    options.studioGroup.visible = Boolean(profile.studioLighting);
    if (Array.isArray(options.studioGroup.children)) {
      for (const child of options.studioGroup.children) {
        if (child?.isDirectionalLight || child?.name === "pocket-threert-studio-key") {
          applyLightShadowConfig(child, profile);
        }
      }
    }
  }
  return { effectivePixelRatio };
}

// targets/web/threert_threejs_bridge.js
var DEFAULT_THREE_VERSION = "r187";
var DEFAULT_THREE_WEBGPU_URL = "https://esm.sh/three@0.187.0/webgpu";
var DEFAULT_THREE_WEBGL_URL = "https://esm.sh/three@0.187.0";
var MATERIAL_LAYER_ORDER = Object.freeze({
  default: 0,
  skin: 10,
  cloth: 20,
  hair: 30,
  accessory: 40
});
function defaultDynamicImport(specifier) {
  return import(specifier);
}
function clamp2(v, min, max) {
  return Math.min(max, Math.max(min, v));
}
function normalizeColorRgb(rgb, fallback = [1, 1, 1]) {
  if (!Array.isArray(rgb) || rgb.length < 3)
    return fallback;
  return [
    Number.isFinite(Number(rgb[0])) ? Number(rgb[0]) : fallback[0],
    Number.isFinite(Number(rgb[1])) ? Number(rgb[1]) : fallback[1],
    Number.isFinite(Number(rgb[2])) ? Number(rgb[2]) : fallback[2]
  ];
}
async function detectBrowserThreeCapabilities(options = {}) {
  const env = options.env || globalThis;
  const nav = env.navigator || null;
  let webgpuSupported = false;
  let webgpuAdapterInfo = null;
  let webgpuReason = "navigator.gpu unavailable";
  if (options.disableWebGpu !== true && nav && nav.gpu && typeof nav.gpu.requestAdapter === "function") {
    try {
      const adapter = await nav.gpu.requestAdapter({ powerPreference: "high-performance" });
      if (adapter) {
        webgpuSupported = true;
        webgpuAdapterInfo = adapter.info || null;
        webgpuReason = "WebGPU adapter acquired";
      } else {
        webgpuReason = "navigator.gpu.requestAdapter returned null";
      }
    } catch (error) {
      webgpuReason = `WebGPU probe failed: ${error?.message || String(error)}`;
    }
  } else if (options.disableWebGpu === true) {
    webgpuReason = "WebGPU disabled by host configuration";
  }
  let webgl2Supported = false;
  let webgl2Reason = "WebGL2 unavailable";
  if (options.disableWebGl2 !== true) {
    const probeCanvas = options.probeCanvas || (env.document?.createElement ? env.document.createElement("canvas") : null);
    if (probeCanvas && typeof probeCanvas.getContext === "function") {
      try {
        const gl = probeCanvas.getContext("webgl2", {
          alpha: true,
          antialias: true,
          depth: true,
          premultipliedAlpha: true
        });
        if (gl) {
          webgl2Supported = true;
          webgl2Reason = "WebGL2 context available";
          gl.getExtension?.("WEBGL_lose_context")?.loseContext?.();
        }
      } catch (error) {
        webgl2Reason = `WebGL2 probe failed: ${error?.message || String(error)}`;
      }
    } else if (options.threeModule?.WebGLRenderer || env.__pocketThreeModule?.WebGLRenderer || env.THREE?.WebGLRenderer) {
      webgl2Supported = true;
      webgl2Reason = "Injected Three.js WebGLRenderer available";
    }
  } else {
    webgl2Reason = "WebGL2 disabled by host configuration";
  }
  const hybridRequested = options.preferHybrid !== false;
  const preferredTier = webgpuSupported ? hybridRequested ? "hybrid" : "webgpu" : webgl2Supported ? "webgl-threejs" : "none";
  return {
    webgpuSupported,
    webgl2Supported,
    hybridRequested,
    webgpuAdapterInfo,
    webgpuReason,
    webgl2Reason,
    preferredTier
  };
}
async function resolveThreeModule(options, wantWebGpu) {
  const env = options.env || globalThis;
  const loader = typeof options.importModule === "function" ? options.importModule : defaultDynamicImport;
  if (options.threeModule)
    return options.threeModule;
  if (wantWebGpu && options.threeWebGpuModule)
    return options.threeWebGpuModule;
  if (env.__pocketThreeWebGpuModule && wantWebGpu)
    return env.__pocketThreeWebGpuModule;
  if (env.__pocketThreeModule)
    return env.__pocketThreeModule;
  if (env.THREE)
    return env.THREE;
  const url = wantWebGpu ? options.threeWebGpuUrl || DEFAULT_THREE_WEBGPU_URL : options.threeUrl || DEFAULT_THREE_WEBGL_URL;
  if (!url || options.allowRemoteImport === false)
    return null;
  try {
    return await loader(url);
  } catch (_) {
    return null;
  }
}
async function resolveHybridActivator(options, threeMod) {
  const env = options.env || globalThis;
  const loader = typeof options.importModule === "function" ? options.importModule : defaultDynamicImport;
  const candidates = [
    options.hybridModule,
    env.__threertHybridModule,
    threeMod
  ];
  for (const mod of candidates) {
    if (!mod || typeof mod !== "object")
      continue;
    const fn = mod.enableHybridRayTracing || mod.enableRayTracing;
    if (typeof fn === "function")
      return fn;
  }
  if (options.hybridUrl && options.allowRemoteImport !== false) {
    try {
      const mod = await loader(options.hybridUrl);
      const fn = mod?.enableHybridRayTracing || mod?.enableRayTracing;
      if (typeof fn === "function")
        return fn;
    } catch (_) {
      return null;
    }
  }
  return null;
}
function buildStudioLights(THREE, root) {
  const group = new THREE.Group;
  group.name = "pocket-threert-studio-rig";
  if (typeof THREE.HemisphereLight === "function") {
    const hemi = new THREE.HemisphereLight(16185855, 2764605, 0.72);
    group.add(hemi);
  } else if (typeof THREE.AmbientLight === "function") {
    const amb = new THREE.AmbientLight(14477045, 0.55);
    group.add(amb);
  }
  if (typeof THREE.DirectionalLight === "function") {
    const key = new THREE.DirectionalLight(16775150, 1.35);
    key.name = "pocket-threert-studio-key";
    key.isDirectionalLight = true;
    key.position?.set?.(2.6, 4.2, 3.6);
    group.add(key);
    const fill = new THREE.DirectionalLight(13623551, 0.55);
    fill.name = "pocket-threert-studio-fill";
    fill.position?.set?.(-3, 2, 2.2);
    group.add(fill);
    const rim = new THREE.DirectionalLight(14479103, 0.85);
    rim.name = "pocket-threert-studio-rim";
    rim.position?.set?.(-1.2, 2.8, -3.5);
    group.add(rim);
  }
  root.add(group);
  return group;
}
function applyMaterialLayerStyling(mat, desc, THREE) {
  const layer = desc.layer || "default";
  const baseColor = normalizeColorRgb(desc.baseColor, [0.85, 0.85, 0.85]);
  const emissive = normalizeColorRgb(desc.emissive, [0, 0, 0]);
  let roughness = clamp2(Number.isFinite(desc.roughness) ? desc.roughness : 0.5, 0.04, 1);
  let metalness = clamp2(Number.isFinite(desc.metallic) ? desc.metallic : 0, 0, 1);
  if (layer === "skin") {
    roughness = Math.max(roughness, 0.44);
    metalness = Math.min(metalness, 0.05);
  } else if (layer === "cloth") {
    roughness = Math.max(roughness, 0.58);
    metalness = Math.min(metalness, 0.15);
  } else if (layer === "hair") {
    roughness = clamp2(roughness, 0.24, 0.52);
    metalness = Math.min(metalness, 0.12);
  } else if (layer === "accessory") {
    roughness = clamp2(roughness, 0.08, 0.85);
  }
  mat.color?.setRGB?.(baseColor[0], baseColor[1], baseColor[2]);
  if (mat.emissive?.setRGB) {
    const lift = layer === "skin" ? 0.025 : 0;
    mat.emissive.setRGB(emissive[0] + baseColor[0] * lift, emissive[1] + baseColor[1] * lift, emissive[2] + baseColor[2] * lift);
  }
  mat.roughness = roughness;
  mat.metalness = metalness;
  mat.opacity = clamp2(Number.isFinite(desc.opacity) ? desc.opacity : 1, 0, 1);
  mat.transparent = Boolean(desc.transparent || mat.opacity < 0.999);
  mat.depthWrite = !mat.transparent;
  mat.alphaTest = Number.isFinite(desc.alphaCutoff) ? Math.max(0, desc.alphaCutoff) : 0;
  if (THREE.DoubleSide !== undefined && THREE.FrontSide !== undefined) {
    mat.side = desc.doubleSided === false ? THREE.FrontSide : THREE.DoubleSide;
  }
  const hasPolyOffset = Boolean(desc.polygonOffsetFactor || desc.polygonOffsetUnits);
  mat.polygonOffset = hasPolyOffset;
  if (hasPolyOffset) {
    mat.polygonOffsetFactor = Number(desc.polygonOffsetFactor || 0);
    mat.polygonOffsetUnits = Number(desc.polygonOffsetUnits || 0);
  }
  mat.needsUpdate = true;
}
function estimateWorldDepth(worldMatrix, viewProj) {
  const wx = worldMatrix[12] || 0;
  const wy = worldMatrix[13] || 0;
  const wz = worldMatrix[14] || 0;
  const cw = viewProj[3] * wx + viewProj[7] * wy + viewProj[11] * wz + viewProj[15];
  const cz = viewProj[2] * wx + viewProj[6] * wy + viewProj[10] * wz + viewProj[14];
  return Math.abs(cw) > 0.000001 ? cz / cw : cz;
}
async function createThreeJsWebBackend(options = {}) {
  const env = options.env || globalThis;
  const canvas = options.canvas;
  const width = Math.max(1, Math.floor(Number(options.width) || 320));
  const height = Math.max(1, Math.floor(Number(options.height) || 180));
  const dpr = Math.max(1, Math.min(3, Number(options.devicePixelRatio) || 1));
  const transparent = options.transparent !== false;
  const studioLighting = options.studioLighting !== false;
  const acesToneMapping = options.acesToneMapping !== false;
  let renderQuality = resolveWebRenderQualityProfile(options.renderQuality ?? DEFAULT_WEB_RENDER_QUALITY);
  if (options.acesToneMapping === false && (!options.renderQuality || typeof options.renderQuality === "string")) {
    renderQuality = { ...renderQuality, toneMapping: "none" };
  }
  if (Number.isFinite(options.toneMappingExposure) && (!options.renderQuality || typeof options.renderQuality === "string")) {
    renderQuality = resolveWebRenderQualityProfile({ toneMappingExposure: options.toneMappingExposure }, renderQuality);
  }
  if (options.studioLighting === false && (!options.renderQuality || typeof options.renderQuality === "string")) {
    renderQuality = { ...renderQuality, studioLighting: false };
  }
  const caps = await detectBrowserThreeCapabilities(options);
  let THREE = null;
  let renderer = null;
  let hybridHandle = null;
  let tier = "none";
  let rendererKind = "none";
  let degradedFallback = false;
  let fallbackReason = null;
  if (caps.webgpuSupported) {
    const webgpuMod = await resolveThreeModule(options, true);
    if (webgpuMod && typeof webgpuMod.WebGPURenderer === "function") {
      try {
        const candidate = new webgpuMod.WebGPURenderer({
          canvas,
          alpha: transparent,
          antialias: true,
          powerPreference: "high-performance"
        });
        if (typeof candidate.init === "function") {
          await candidate.init();
        }
        THREE = webgpuMod;
        renderer = candidate;
        tier = "webgpu";
        rendererKind = "webgpu";
        if (caps.hybridRequested) {
          const activateHybrid = await resolveHybridActivator(options, webgpuMod);
          if (typeof activateHybrid === "function") {
            try {
              const handle = activateHybrid(candidate, {
                ...options.hybridOptions || {},
                globalEnv: env
              });
              if (handle && handle.available !== false) {
                hybridHandle = handle;
                tier = "hybrid";
                rendererKind = "webgpu-hybrid";
              }
            } catch (_) {}
          } else if (env.__threertHybrid && env.__threertHybrid.available !== false) {
            tier = "hybrid";
            rendererKind = "webgpu-hybrid";
          }
        }
      } catch (error) {
        fallbackReason = `WebGPURenderer init failed: ${error?.message || String(error)}`;
        renderer = null;
      }
    } else {
      fallbackReason = "Three.js WebGPURenderer export unavailable";
    }
  } else {
    fallbackReason = caps.webgpuReason;
  }
  if (!renderer && caps.webgl2Supported) {
    const webglMod = THREE || await resolveThreeModule(options, false);
    if (webglMod && typeof webglMod.WebGLRenderer === "function") {
      try {
        const candidate = new webglMod.WebGLRenderer({
          canvas,
          alpha: transparent,
          antialias: true,
          premultipliedAlpha: true,
          preserveDrawingBuffer: options.preserveDrawingBuffer === true,
          powerPreference: "high-performance"
        });
        THREE = webglMod;
        renderer = candidate;
        tier = "webgl-threejs";
        rendererKind = "webgl2";
        degradedFallback = true;
      } catch (error) {
        fallbackReason = `WebGLRenderer init failed: ${error?.message || String(error)}`;
        renderer = null;
      }
    } else {
      fallbackReason = "Three.js WebGLRenderer export unavailable";
    }
  }
  if (!renderer || !THREE) {
    return {
      available: false,
      tier: "none",
      backendId: "none",
      rendererKind: "none",
      threeVersion: options.threeVersion || DEFAULT_THREE_VERSION,
      hybridEnabled: false,
      degradedFallback: true,
      fallbackReason: fallbackReason || caps.webgl2Reason,
      capabilities: caps,
      resize() {},
      setRenderQuality(nextQuality) {
        renderQuality = resolveWebRenderQualityProfile(nextQuality, renderQuality);
        return { ...renderQuality };
      },
      getRenderQuality() {
        return { ...renderQuality };
      },
      submitPk3gPacket() {
        return { ok: false, activeBackend: "none", activeBackendCode: 0, usedCpuFallback: true };
      },
      renderDirectScene() {
        return { ok: false, activeBackend: "none", activeBackendCode: 0, usedCpuFallback: true };
      },
      getStatus() {
        return {
          available: false,
          tier: "none",
          backendId: "none",
          rendererKind: "none",
          threeVersion: options.threeVersion || DEFAULT_THREE_VERSION,
          hybridEnabled: false,
          degradedFallback: true,
          fallbackReason: fallbackReason || caps.webgl2Reason,
          renderQuality: { ...renderQuality }
        };
      },
      dispose() {}
    };
  }
  if (THREE.SRGBColorSpace !== undefined) {
    renderer.outputColorSpace = THREE.SRGBColorSpace;
  }
  renderer.setSize?.(width, height, false);
  renderer.setClearColor?.(0, transparent ? 0 : 1);
  const scene = new THREE.Scene;
  const camera = new THREE.PerspectiveCamera(45, width / Math.max(1, height), 0.1, 1000);
  camera.matrixAutoUpdate = false;
  const studioGroup = buildStudioLights(THREE, scene);
  const dynamicLightGroup = new THREE.Group;
  dynamicLightGroup.name = "pocket-threert-dynamic-lights";
  const meshGroup = new THREE.Group;
  meshGroup.name = "pocket-threert-meshes";
  scene.add(dynamicLightGroup);
  scene.add(meshGroup);
  const textureCache = new Map;
  const meshPool = [];
  let currentWidth = width;
  let currentHeight = height;
  let currentBaseDpr = dpr;
  let lastDynamicLights = [];
  let frameIndex = 0;
  let disposed = false;
  applyRenderQualityToThreeRenderer(renderer, THREE, renderQuality, currentBaseDpr, { studioGroup });
  function clearGroupChildren(group) {
    if (!group || !Array.isArray(group.children))
      return;
    while (group.children.length > 0) {
      const child = group.children[group.children.length - 1];
      group.remove(child);
    }
  }
  function syncTextures(textures) {
    let cachedCount = textureCache.size;
    for (const tex of textures) {
      const existing = textureCache.get(tex.handle);
      if (existing && existing.revision === tex.revision && existing.width === tex.width && existing.height === tex.height) {
        continue;
      }
      if (tex.cachedOnly || !tex.pixels)
        continue;
      existing?.texture?.dispose?.();
      const copy = new Uint8Array(tex.pixels);
      const dataTex = new THREE.DataTexture(copy, tex.width, tex.height, THREE.RGBAFormat);
      dataTex.flipY = false;
      if (tex.srgb && THREE.SRGBColorSpace !== undefined) {
        dataTex.colorSpace = THREE.SRGBColorSpace;
      }
      if (THREE.RepeatWrapping !== undefined && THREE.ClampToEdgeWrapping !== undefined) {
        const wrap = tex.repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
        dataTex.wrapS = wrap;
        dataTex.wrapT = wrap;
      }
      dataTex.needsUpdate = true;
      textureCache.set(tex.handle, {
        revision: tex.revision,
        width: tex.width,
        height: tex.height,
        texture: dataTex
      });
      cachedCount = textureCache.size;
    }
    return cachedCount;
  }
  function syncLights(lights) {
    lastDynamicLights = Array.isArray(lights) ? lights : [];
    clearGroupChildren(dynamicLightGroup);
    if (lastDynamicLights.length === 0 || renderQuality.maxDynamicLights <= 0)
      return;
    const limit = Math.min(lastDynamicLights.length, renderQuality.maxDynamicLights);
    for (let i = 0;i < limit; i += 1) {
      const l = lastDynamicLights[i];
      const intensity = Math.max(0.05, Number(l.weight || 1));
      let node = null;
      if (l.directional && typeof THREE.DirectionalLight === "function") {
        node = new THREE.DirectionalLight(16777215, intensity);
        node.color?.setRGB?.(l.r, l.g, l.b);
        node.position?.set?.(l.dx * 10, l.dy * 10, l.dz * 10);
        applyLightShadowConfig(node, renderQuality);
      } else if (typeof THREE.PointLight === "function") {
        const dist = Number.isFinite(l.rangeSq) && l.rangeSq > 0 && l.rangeSq < 1000000000000 ? Math.sqrt(l.rangeSq) : 0;
        node = new THREE.PointLight(16777215, intensity, dist);
        node.color?.setRGB?.(l.r, l.g, l.b);
        node.position?.set?.(l.px, l.py, l.pz);
      }
      if (node)
        dynamicLightGroup.add(node);
    }
  }
  function acquirePooledMesh(slotIndex) {
    if (meshPool[slotIndex])
      return meshPool[slotIndex];
    const geometry = new THREE.BufferGeometry;
    const material = new THREE.MeshStandardMaterial({ color: 16777215, roughness: 0.5, metalness: 0 });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.matrixAutoUpdate = false;
    mesh.frustumCulled = false;
    const entry = { mesh, geometry, material };
    meshPool[slotIndex] = entry;
    return entry;
  }
  function resize(nextWidth, nextHeight, nextDpr = currentBaseDpr) {
    if (disposed)
      return;
    currentWidth = Math.max(1, Math.floor(Number(nextWidth) || currentWidth));
    currentHeight = Math.max(1, Math.floor(Number(nextHeight) || currentHeight));
    currentBaseDpr = Math.max(0.5, Math.min(4, Number(nextDpr) || currentBaseDpr));
    camera.aspect = currentWidth / Math.max(1, currentHeight);
    applyRenderQualityToThreeRenderer(renderer, THREE, renderQuality, currentBaseDpr, { studioGroup });
    renderer.setSize?.(currentWidth, currentHeight, false);
  }
  function setRenderQuality(tierOrProfile) {
    if (disposed)
      throw new Error("ThreeJsWebBackend has been disposed");
    renderQuality = resolveWebRenderQualityProfile(tierOrProfile, renderQuality);
    applyRenderQualityToThreeRenderer(renderer, THREE, renderQuality, currentBaseDpr, { studioGroup });
    if (lastDynamicLights.length > 0) {
      syncLights(lastDynamicLights);
    }
    return { ...renderQuality };
  }
  function getRenderQuality() {
    return { ...renderQuality };
  }
  function submitPk3gPacket(packetBytes) {
    if (disposed)
      throw new Error("ThreeJsWebBackend has been disposed");
    const packet = decodePk3gPacket(packetBytes);
    if (packet.viewportWidth !== currentWidth || packet.viewportHeight !== currentHeight) {
      resize(packet.viewportWidth, packet.viewportHeight);
    }
    if ((packet.flags & PK3G_FLAG_SRGB_OUTPUT) !== 0 && THREE.SRGBColorSpace !== undefined) {
      renderer.outputColorSpace = THREE.SRGBColorSpace;
    }
    if ((packet.flags & PK3G_FLAG_CLEAR_COLOR) !== 0) {
      if (transparent) {
        renderer.setClearColor?.(0, 0);
      } else {
        const bg = new THREE.Color(packet.bgColor[0], packet.bgColor[1], packet.bgColor[2]);
        renderer.setClearColor?.(bg, 1);
      }
    }
    camera.matrixWorld?.identity?.();
    camera.matrixWorldInverse?.identity?.();
    camera.projectionMatrix?.fromArray?.(packet.viewProj);
    if (camera.projectionMatrixInverse?.copy && camera.projectionMatrix) {
      try {
        camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert?.();
      } catch (_) {}
    }
    const texturesCached = syncTextures(packet.textures);
    syncLights(packet.lights);
    clearGroupChildren(meshGroup);
    let skinnedVertices = 0;
    let trianglesSubmitted = 0;
    let transparentTriangles = 0;
    const indexedMeshes = packet.meshes.map((m, idx) => ({
      mesh: m,
      idx,
      depth: estimateWorldDepth(m.worldMatrix, packet.viewProj)
    }));
    indexedMeshes.sort((a, b) => {
      const aTrans = a.mesh.material.transparent || a.mesh.material.opacity < 0.999 ? 1 : 0;
      const bTrans = b.mesh.material.transparent || b.mesh.material.opacity < 0.999 ? 1 : 0;
      if (aTrans !== bTrans)
        return aTrans - bTrans;
      if (aTrans === 1)
        return b.depth - a.depth;
      const aLayer = MATERIAL_LAYER_ORDER[a.mesh.material.layer] ?? 0;
      const bLayer = MATERIAL_LAYER_ORDER[b.mesh.material.layer] ?? 0;
      return aLayer - bLayer || a.idx - b.idx;
    });
    for (let i = 0;i < indexedMeshes.length; i += 1) {
      const m = indexedMeshes[i].mesh;
      const entry = acquirePooledMesh(i);
      let posAttr = m.positions;
      let normAttr = m.normals;
      if (m.skinned && m.jointIndices && m.jointWeights && packet.jointCount > 0) {
        const skinned = skinLbs4Buffer(m.positions, m.normals, m.jointIndices, m.jointWeights, packet.jointMatrices, m.jointPaletteOffset);
        posAttr = skinned.positions;
        normAttr = skinned.normals;
        skinnedVertices += skinned.vertexCount;
      }
      entry.geometry.setAttribute("position", new THREE.BufferAttribute(posAttr, 3));
      if (normAttr) {
        entry.geometry.setAttribute("normal", new THREE.BufferAttribute(normAttr, 3));
      } else {
        entry.geometry.deleteAttribute?.("normal");
        entry.geometry.computeVertexNormals?.();
      }
      if (m.uvs) {
        entry.geometry.setAttribute("uv", new THREE.BufferAttribute(m.uvs, 2));
      } else {
        entry.geometry.deleteAttribute?.("uv");
      }
      if (m.indices && m.indices.length > 0) {
        entry.geometry.setIndex(new THREE.BufferAttribute(m.indices, 1));
      } else {
        entry.geometry.setIndex?.(null);
      }
      applyMaterialLayerStyling(entry.material, m.material, THREE);
      if (m.material.textureHandle > 0 && textureCache.has(m.material.textureHandle)) {
        entry.material.map = textureCache.get(m.material.textureHandle).texture;
      } else {
        entry.material.map = null;
      }
      entry.material.needsUpdate = true;
      entry.mesh.matrix?.fromArray?.(m.worldMatrix);
      entry.mesh.matrixWorld?.fromArray?.(m.worldMatrix);
      const baseOrder = MATERIAL_LAYER_ORDER[m.material.layer] ?? 0;
      entry.mesh.renderOrder = entry.material.transparent ? 100 + baseOrder + i : baseOrder;
      meshGroup.add(entry.mesh);
      const tris = m.indices ? Math.floor(m.indices.length / 3) : Math.floor(m.vertexCount / 3);
      trianglesSubmitted += tris;
      if (entry.material.transparent)
        transparentTriangles += tris;
    }
    frameIndex += 1;
    renderer.render(scene, camera);
    const activeBackendCode = tier === "webgl-threejs" ? 4 : 2;
    return {
      ok: true,
      activeBackend: tier,
      activeBackendCode,
      rendererKind,
      threeVersion: options.threeVersion || DEFAULT_THREE_VERSION,
      hybridEnabled: tier === "hybrid",
      degradedFallback,
      usedCpuFallback: false,
      frameIndex,
      fenceValue: frameIndex,
      width: currentWidth,
      height: currentHeight,
      drawCalls: indexedMeshes.length,
      skinnedVertices,
      trianglesSubmitted,
      trianglesRasterized: trianglesSubmitted,
      transparentTriangles,
      texturesCached,
      pixelsWritten: 0
    };
  }
  function renderDirectScene(snapshot) {
    if (disposed)
      throw new Error("ThreeJsWebBackend has been disposed");
    if (!snapshot || typeof snapshot !== "object") {
      throw new TypeError("renderDirectScene requires a scene snapshot object");
    }
    if (snapshot.packetBytes) {
      return submitPk3gPacket(snapshot.packetBytes);
    }
    const w = Math.max(1, Math.floor(Number(snapshot.width) || currentWidth));
    const h = Math.max(1, Math.floor(Number(snapshot.height) || currentHeight));
    if (w !== currentWidth || h !== currentHeight)
      resize(w, h);
    if (Array.isArray(snapshot.camera?.viewProj) || snapshot.camera?.viewProj instanceof Float32Array) {
      camera.matrixWorld?.identity?.();
      camera.matrixWorldInverse?.identity?.();
      camera.projectionMatrix?.fromArray?.(snapshot.camera.viewProj);
    } else if (snapshot.camera) {
      camera.fov = Number(snapshot.camera.fov || 45);
      camera.aspect = w / Math.max(1, h);
      camera.near = Number(snapshot.camera.near || 0.1);
      camera.far = Number(snapshot.camera.far || 1000);
      camera.updateProjectionMatrix?.();
      if (snapshot.camera.matrixWorld) {
        camera.matrixWorld?.fromArray?.(snapshot.camera.matrixWorld);
        camera.matrixWorldInverse?.copy?.(camera.matrixWorld)?.invert?.();
      }
    }
    syncLights(snapshot.lights || []);
    clearGroupChildren(meshGroup);
    const meshes = Array.isArray(snapshot.meshes) ? snapshot.meshes : [];
    let trianglesSubmitted = 0;
    for (let i = 0;i < meshes.length; i += 1) {
      const m = meshes[i];
      const entry = acquirePooledMesh(i);
      const pos = m.positions instanceof Float32Array ? m.positions : Float32Array.from(m.positions || []);
      entry.geometry.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      if (m.normals) {
        const norm = m.normals instanceof Float32Array ? m.normals : Float32Array.from(m.normals);
        entry.geometry.setAttribute("normal", new THREE.BufferAttribute(norm, 3));
      } else {
        entry.geometry.computeVertexNormals?.();
      }
      if (m.uvs) {
        const uv = m.uvs instanceof Float32Array ? m.uvs : Float32Array.from(m.uvs);
        entry.geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
      }
      if (m.indices && m.indices.length > 0) {
        const idx = m.indices instanceof Uint32Array ? m.indices : Uint32Array.from(m.indices);
        entry.geometry.setIndex(new THREE.BufferAttribute(idx, 1));
        trianglesSubmitted += Math.floor(idx.length / 3);
      } else {
        entry.geometry.setIndex?.(null);
        trianglesSubmitted += Math.floor(pos.length / 9);
      }
      applyMaterialLayerStyling(entry.material, m.material || {}, THREE);
      if (m.worldMatrix) {
        entry.mesh.matrix?.fromArray?.(m.worldMatrix);
        entry.mesh.matrixWorld?.fromArray?.(m.worldMatrix);
      }
      meshGroup.add(entry.mesh);
    }
    frameIndex += 1;
    renderer.render(scene, camera);
    return {
      ok: true,
      activeBackend: tier,
      activeBackendCode: tier === "webgl-threejs" ? 4 : 2,
      rendererKind,
      threeVersion: options.threeVersion || DEFAULT_THREE_VERSION,
      hybridEnabled: tier === "hybrid",
      degradedFallback,
      usedCpuFallback: false,
      frameIndex,
      fenceValue: frameIndex,
      width: currentWidth,
      height: currentHeight,
      drawCalls: meshes.length,
      skinnedVertices: 0,
      trianglesSubmitted,
      trianglesRasterized: trianglesSubmitted,
      transparentTriangles: 0,
      texturesCached: textureCache.size,
      pixelsWritten: 0
    };
  }
  function getStatus() {
    return {
      available: !disposed,
      tier,
      backendId: tier,
      rendererKind,
      threeVersion: options.threeVersion || DEFAULT_THREE_VERSION,
      hybridEnabled: tier === "hybrid",
      degradedFallback,
      fallbackReason,
      width: currentWidth,
      height: currentHeight,
      frameIndex,
      texturesCached: textureCache.size,
      studioLighting: renderQuality.studioLighting,
      acesToneMapping: renderQuality.toneMapping === "aces",
      renderQuality: { ...renderQuality }
    };
  }
  function dispose() {
    if (disposed)
      return;
    disposed = true;
    clearGroupChildren(meshGroup);
    clearGroupChildren(dynamicLightGroup);
    for (const entry of meshPool) {
      entry.geometry?.dispose?.();
      entry.material?.dispose?.();
    }
    meshPool.length = 0;
    for (const entry of textureCache.values()) {
      entry.texture?.dispose?.();
    }
    textureCache.clear();
    hybridHandle?.dispose?.();
    hybridHandle = null;
    renderer?.dispose?.();
    renderer = null;
  }
  return {
    available: true,
    tier,
    backendId: tier,
    rendererKind,
    threeVersion: options.threeVersion || DEFAULT_THREE_VERSION,
    hybridEnabled: tier === "hybrid",
    degradedFallback,
    fallbackReason,
    capabilities: caps,
    resize,
    setRenderQuality,
    getRenderQuality,
    submitPk3gPacket,
    renderDirectScene,
    getStatus,
    dispose
  };
}

// targets/web/threert_web_host.js
var THREERT_EXTERNAL_TEXTURE_CHANNEL = "pocket_flutter/external_texture";
var THREERT_WEB_CAPABILITIES = Object.freeze([
  "threert.webHost.status",
  "threert.webHost.createSurface",
  "threert.webHost.resizeSurface",
  "threert.webHost.submitFrame",
  "threert.webHost.renderScene",
  "threert.webHost.setViewport",
  "threert.webHost.setRenderQuality",
  "threert.webHost.getRenderQuality",
  "threert.webHost.destroySurface",
  "threert.externalTexture.invoke"
]);
function normalizeWebThreeRTConfig(raw) {
  if (!raw || raw === false || raw === "off")
    return null;
  if (raw === true || raw === "threejs" || raw === "auto") {
    return {
      enabled: true,
      mode: raw === true ? "threejs" : raw,
      renderer: "threejs",
      preferHybrid: true,
      fallback: "webgl2",
      threeVersion: DEFAULT_THREE_VERSION,
      transparent: true,
      studioLighting: true,
      acesToneMapping: true
    };
  }
  if (typeof raw !== "object" || Array.isArray(raw))
    return null;
  if (raw.enabled === false || raw.mode === "off" || raw.renderer === "off")
    return null;
  return {
    enabled: true,
    mode: typeof raw.mode === "string" ? raw.mode : "auto",
    renderer: typeof raw.renderer === "string" ? raw.renderer : "threejs",
    preferHybrid: raw.preferHybrid !== false,
    fallback: typeof raw.fallback === "string" ? raw.fallback : "webgl2",
    threeVersion: typeof raw.threeVersion === "string" && raw.threeVersion ? raw.threeVersion : DEFAULT_THREE_VERSION,
    threeWebGpuUrl: typeof raw.threeWebGpuUrl === "string" ? raw.threeWebGpuUrl : undefined,
    threeUrl: typeof raw.threeUrl === "string" ? raw.threeUrl : undefined,
    hybridUrl: typeof raw.hybridUrl === "string" ? raw.hybridUrl : undefined,
    transparent: raw.transparent !== false,
    studioLighting: raw.studioLighting !== false,
    acesToneMapping: raw.acesToneMapping !== false,
    renderQuality: raw.renderQuality !== undefined ? raw.renderQuality : DEFAULT_WEB_RENDER_QUALITY,
    disableWebGpu: raw.disableWebGpu === true,
    disableWebGl2: raw.disableWebGl2 === true,
    allowRemoteImport: raw.allowRemoteImport !== false,
    preserveDrawingBuffer: raw.preserveDrawingBuffer === true,
    hybridOptions: raw.hybridOptions && typeof raw.hybridOptions === "object" ? raw.hybridOptions : undefined
  };
}
function wireBackendCodeForTier(tier) {
  if (tier === "hybrid" || tier === "webgpu")
    return 2;
  if (tier === "webgl-threejs")
    return 4;
  return 0;
}
function wireExternalBackendNameForTier(tier) {
  if (tier === "hybrid" || tier === "webgpu")
    return "webgpu";
  if (tier === "webgl-threejs")
    return "opengl";
  return "none";
}
function createUnderlayCanvas(hudCanvas, env) {
  const doc = hudCanvas?.ownerDocument || env.document;
  if (!doc || typeof doc.createElement !== "function")
    return null;
  const canvas3d = doc.createElement("canvas");
  canvas3d.setAttribute?.("data-pocket-threert", "canvas");
  canvas3d.setAttribute?.("aria-hidden", "true");
  if (canvas3d.style) {
    canvas3d.style.position = "absolute";
    canvas3d.style.left = "0px";
    canvas3d.style.top = "0px";
    canvas3d.style.width = "100%";
    canvas3d.style.height = "100%";
    canvas3d.style.pointerEvents = "none";
    canvas3d.style.background = "transparent";
    canvas3d.style.zIndex = "0";
    canvas3d.style.display = "block";
  }
  const parent = hudCanvas?.parentElement || hudCanvas?.parentNode || null;
  if (parent) {
    if (parent.style && (!parent.style.position || parent.style.position === "static")) {
      parent.style.position = "relative";
    }
    if (hudCanvas.style) {
      if (!hudCanvas.style.position || hudCanvas.style.position === "static") {
        hudCanvas.style.position = "relative";
      }
      if (!hudCanvas.style.zIndex) {
        hudCanvas.style.zIndex = "1";
      }
      if (!hudCanvas.style.background && !hudCanvas.style.backgroundColor) {
        hudCanvas.style.background = "transparent";
      }
    }
    if (typeof parent.insertBefore === "function") {
      parent.insertBefore(canvas3d, hudCanvas);
    } else if (typeof parent.appendChild === "function") {
      parent.appendChild(canvas3d);
    }
  }
  return canvas3d;
}
function createThreeRTWebHost(options = {}) {
  const env = options.env || globalThis;
  const config = normalizeWebThreeRTConfig(options.config);
  if (!config)
    return null;
  const hudCanvas = options.hudCanvas || null;
  let canvas3d = options.canvas || createUnderlayCanvas(hudCanvas, env);
  let ownsCanvas = !options.canvas && Boolean(canvas3d);
  let backend = null;
  let initPromise = null;
  let disposed = false;
  let visible = true;
  let nextSurfaceId = 1;
  const surfaces = new Map;
  let viewportRect = null;
  let currentWidth = Math.max(1, Math.floor(Number(options.width || hudCanvas?.clientWidth || hudCanvas?.width || 320)));
  let currentHeight = Math.max(1, Math.floor(Number(options.height || hudCanvas?.clientHeight || hudCanvas?.height || 180)));
  let currentDpr = Math.max(1, Number(options.devicePixelRatio || env.devicePixelRatio || 1));
  let renderQuality = resolveWebRenderQualityProfile(options.renderQuality ?? config.renderQuality ?? DEFAULT_WEB_RENDER_QUALITY);
  const previousGlobals = new Map;
  function setTrackedGlobal(key, value) {
    if (!previousGlobals.has(key)) {
      previousGlobals.set(key, { existed: Object.hasOwn(env, key), value: env[key] });
    }
    env[key] = value;
  }
  function restoreTrackedGlobals() {
    for (const [key, prev] of previousGlobals.entries()) {
      if (prev.existed)
        env[key] = prev.value;
      else
        delete env[key];
    }
    previousGlobals.clear();
  }
  function applyViewportLayout() {
    if (!canvas3d || !canvas3d.style)
      return;
    if (viewportRect) {
      canvas3d.style.left = `${Math.round(viewportRect.x || 0)}px`;
      canvas3d.style.top = `${Math.round(viewportRect.y || 0)}px`;
      canvas3d.style.width = `${Math.max(1, Math.round(viewportRect.width || currentWidth))}px`;
      canvas3d.style.height = `${Math.max(1, Math.round(viewportRect.height || currentHeight))}px`;
    } else {
      canvas3d.style.left = "0px";
      canvas3d.style.top = "0px";
      canvas3d.style.width = `${currentWidth}px`;
      canvas3d.style.height = `${currentHeight}px`;
    }
    canvas3d.style.display = visible ? "block" : "none";
  }
  function createSurface(desc = {}) {
    if (disposed)
      throw new Error("ThreeRTWebHost is disposed");
    const w = Math.max(1, Math.floor(Number(desc.width) || currentWidth));
    const h = Math.max(1, Math.floor(Number(desc.height) || currentHeight));
    const surfaceId = nextSurfaceId++;
    surfaces.set(surfaceId, {
      surfaceId,
      textureId: surfaceId,
      width: w,
      height: h,
      frameIndex: 0
    });
    if (backend?.available) {
      backend.resize(w, h, currentDpr);
    }
    return surfaceId;
  }
  function resizeSurface(surfaceId, width, height) {
    if (disposed)
      return false;
    const entry = surfaces.get(Number(surfaceId));
    if (!entry)
      return false;
    entry.width = Math.max(1, Math.floor(Number(width) || entry.width));
    entry.height = Math.max(1, Math.floor(Number(height) || entry.height));
    currentWidth = entry.width;
    currentHeight = entry.height;
    applyViewportLayout();
    backend?.resize?.(entry.width, entry.height, currentDpr);
    return true;
  }
  function destroySurface(surfaceId) {
    return surfaces.delete(Number(surfaceId));
  }
  function submitFrame(surfaceId, packetBytes) {
    if (disposed) {
      return { ok: false, activeBackend: "none", activeBackendCode: 0, usedCpuFallback: true };
    }
    const entry = surfaces.get(Number(surfaceId));
    if (!entry || !backend?.available) {
      return {
        ok: false,
        activeBackend: "none",
        activeBackendCode: 0,
        usedCpuFallback: true,
        frameIndex: 0,
        fenceValue: 0,
        width: entry?.width || currentWidth,
        height: entry?.height || currentHeight,
        drawCalls: 0,
        skinnedVertices: 0,
        trianglesSubmitted: 0,
        trianglesRasterized: 0,
        transparentTriangles: 0,
        texturesCached: 0,
        pixelsWritten: 0
      };
    }
    const result = backend.submitPk3gPacket(packetBytes);
    entry.frameIndex = result.frameIndex;
    return result;
  }
  function renderScene(snapshot) {
    if (disposed || !backend?.available) {
      return { ok: false, activeBackend: "none", activeBackendCode: 0, usedCpuFallback: true };
    }
    return backend.renderDirectScene(snapshot);
  }
  function setViewportRect(rect) {
    if (!rect) {
      viewportRect = null;
    } else {
      viewportRect = {
        x: Number(rect.x || rect.left || 0),
        y: Number(rect.y || rect.top || 0),
        width: Math.max(1, Number(rect.width || currentWidth)),
        height: Math.max(1, Number(rect.height || currentHeight))
      };
      currentWidth = Math.floor(viewportRect.width);
      currentHeight = Math.floor(viewportRect.height);
      backend?.resize?.(currentWidth, currentHeight, currentDpr);
    }
    applyViewportLayout();
    return viewportRect ? { ...viewportRect } : { x: 0, y: 0, width: currentWidth, height: currentHeight };
  }
  function setRenderQuality(tierOrProfile) {
    if (disposed)
      throw new Error("ThreeRTWebHost is disposed");
    renderQuality = resolveWebRenderQualityProfile(tierOrProfile, renderQuality);
    if (backend?.setRenderQuality) {
      renderQuality = backend.setRenderQuality(renderQuality);
    }
    return { ...renderQuality };
  }
  function getRenderQuality() {
    if (backend?.getRenderQuality) {
      renderQuality = backend.getRenderQuality();
    }
    return { ...renderQuality };
  }
  function getStatus() {
    const base = backend ? backend.getStatus() : {
      available: false,
      tier: "none",
      backendId: "none",
      rendererKind: "none",
      threeVersion: config.threeVersion,
      hybridEnabled: false,
      degradedFallback: true,
      fallbackReason: "ThreeRTWebHost not initialized"
    };
    return {
      ...base,
      mode: config.mode,
      channel: THREERT_EXTERNAL_TEXTURE_CHANNEL,
      surfaceCount: surfaces.size,
      viewportRect: viewportRect ? { ...viewportRect } : { x: 0, y: 0, width: currentWidth, height: currentHeight },
      renderQuality: getRenderQuality(),
      visible,
      disposed
    };
  }
  function invokeExternalTexture(method, params = {}) {
    const tier = backend?.available ? backend.tier : "none";
    const wireName = wireExternalBackendNameForTier(tier);
    const wireCode = wireBackendCodeForTier(tier);
    if (method === "getBackend") {
      return {
        backend: wireName,
        backendCode: wireCode,
        webBackend: tier,
        rendererKind: backend?.rendererKind || "none",
        threeVersion: backend?.threeVersion || config.threeVersion,
        hybridEnabled: tier === "hybrid",
        degradedFallback: backend ? backend.degradedFallback : true,
        webHost: true
      };
    }
    if (method === "createTexture") {
      if (!backend?.available) {
        return {
          textureId: -1,
          surfaceId: 0,
          width: Math.max(1, Math.floor(Number(params.width) || currentWidth)),
          height: Math.max(1, Math.floor(Number(params.height) || currentHeight)),
          backend: "none",
          backendCode: 0,
          nativeHandle: 0
        };
      }
      const id = createSurface(params);
      const entry = surfaces.get(id);
      return {
        textureId: id,
        surfaceId: id,
        width: entry.width,
        height: entry.height,
        backend: wireName,
        backendCode: wireCode,
        webBackend: tier,
        nativeHandle: 0
      };
    }
    if (method === "resizeTexture") {
      const id = Number(params.textureId ?? params.surfaceId ?? 0);
      const ok = resizeSurface(id, params.width, params.height);
      const entry = surfaces.get(id);
      return {
        ok,
        textureId: id,
        surfaceId: id,
        width: entry?.width || currentWidth,
        height: entry?.height || currentHeight,
        backend: ok ? wireName : "none",
        backendCode: ok ? wireCode : 0,
        webBackend: ok ? tier : "none"
      };
    }
    if (method === "submitFrame") {
      const id = Number(params.textureId ?? params.surfaceId ?? 0);
      const pkt = params.packet ?? params.packetBytes ?? params.bytes;
      return submitFrame(id, pkt);
    }
    if (method === "disposeTexture") {
      const id = Number(params.textureId ?? params.surfaceId ?? 0);
      return { ok: destroySurface(id) };
    }
    if (method === "setRenderQuality") {
      const input = params && typeof params === "object" && "quality" in params ? params.quality : params;
      return { ok: true, renderQuality: setRenderQuality(input) };
    }
    if (method === "getRenderQuality") {
      return { ok: true, renderQuality: getRenderQuality() };
    }
    throw Object.assign(new Error(`Unsupported external texture method: ${String(method)}`), {
      code: "unsupported"
    });
  }
  function invokeCapability(capability, params = {}) {
    switch (capability) {
      case "threert.webHost.status":
        return getStatus();
      case "threert.webHost.createSurface":
        return { surfaceId: createSurface(params), status: getStatus() };
      case "threert.webHost.resizeSurface":
        return { ok: resizeSurface(params.surfaceId, params.width, params.height) };
      case "threert.webHost.submitFrame":
        return submitFrame(params.surfaceId, params.packet ?? params.packetBytes);
      case "threert.webHost.renderScene":
        return renderScene(params);
      case "threert.webHost.setViewport":
        return setViewportRect(params);
      case "threert.webHost.setRenderQuality":
        return setRenderQuality(params && typeof params === "object" && "quality" in params ? params.quality : params);
      case "threert.webHost.getRenderQuality":
        return getRenderQuality();
      case "threert.webHost.destroySurface":
        return { ok: destroySurface(params.surfaceId) };
      case "threert.externalTexture.invoke":
        return invokeExternalTexture(params.method, params.params || {});
      default:
        throw Object.assign(new Error(`Unsupported ThreeRT web capability: ${capability}`), {
          code: "unsupported"
        });
    }
  }
  function exposeGlobals() {
    if (disposed)
      return;
    const status = getStatus();
    const publicBridge = {
      version: 1,
      channel: THREERT_EXTERNAL_TEXTURE_CHANNEL,
      get available() {
        return Boolean(backend?.available && !disposed);
      },
      get tier() {
        return backend?.available ? backend.tier : "none";
      },
      get backend() {
        return backend?.available ? backend.tier : "none";
      },
      get rendererKind() {
        return backend?.rendererKind || "none";
      },
      get threeVersion() {
        return backend?.threeVersion || config.threeVersion;
      },
      get hybridEnabled() {
        return Boolean(backend?.hybridEnabled);
      },
      get degradedFallback() {
        return backend ? backend.degradedFallback : true;
      },
      get canvas() {
        return canvas3d;
      },
      createSurface,
      resizeSurface,
      submitFrame,
      renderScene,
      setViewportRect,
      setRenderQuality,
      getRenderQuality,
      destroySurface,
      invokeExternalTexture,
      getStatus,
      dispose
    };
    setTrackedGlobal("__threertWebHost", publicBridge);
    if (status.available && (status.tier === "hybrid" || status.tier === "webgpu")) {
      setTrackedGlobal("__threertGpuCanvas", canvas3d || { webgpu: true, width: currentWidth, height: currentHeight });
    }
    if (status.available && status.tier === "hybrid") {
      setTrackedGlobal("__threertHybrid", {
        available: true,
        backend: "webgpu-hybrid",
        threeVersion: status.threeVersion,
        trace() {}
      });
    }
  }
  async function init() {
    if (disposed)
      return getStatus();
    if (backend)
      return getStatus();
    if (initPromise)
      return initPromise;
    initPromise = (async () => {
      try {
        applyViewportLayout();
        backend = await createThreeJsWebBackend({
          env,
          canvas: canvas3d,
          width: currentWidth,
          height: currentHeight,
          devicePixelRatio: currentDpr,
          transparent: config.transparent,
          studioLighting: config.studioLighting,
          acesToneMapping: config.acesToneMapping,
          renderQuality,
          preferHybrid: config.preferHybrid,
          threeVersion: config.threeVersion,
          threeWebGpuUrl: config.threeWebGpuUrl,
          threeUrl: config.threeUrl,
          hybridUrl: config.hybridUrl,
          disableWebGpu: config.disableWebGpu,
          disableWebGl2: config.disableWebGl2,
          allowRemoteImport: config.allowRemoteImport,
          preserveDrawingBuffer: config.preserveDrawingBuffer,
          hybridOptions: config.hybridOptions,
          threeModule: options.threeModule,
          threeWebGpuModule: options.threeWebGpuModule,
          hybridModule: options.hybridModule,
          importModule: options.importModule,
          probeCanvas: options.probeCanvas
        });
      } catch (error) {
        options.onError?.(error);
        backend = {
          available: false,
          tier: "none",
          backendId: "none",
          rendererKind: "none",
          threeVersion: config.threeVersion,
          hybridEnabled: false,
          degradedFallback: true,
          fallbackReason: error?.message || String(error),
          resize() {},
          setRenderQuality(nextQuality) {
            renderQuality = resolveWebRenderQualityProfile(nextQuality, renderQuality);
            return { ...renderQuality };
          },
          getRenderQuality() {
            return { ...renderQuality };
          },
          submitPk3gPacket() {
            return { ok: false, activeBackend: "none", activeBackendCode: 0, usedCpuFallback: true };
          },
          renderDirectScene() {
            return { ok: false, activeBackend: "none", activeBackendCode: 0, usedCpuFallback: true };
          },
          getStatus() {
            return {
              available: false,
              tier: "none",
              backendId: "none",
              rendererKind: "none",
              threeVersion: config.threeVersion,
              hybridEnabled: false,
              degradedFallback: true,
              fallbackReason: error?.message || String(error)
            };
          },
          dispose() {}
        };
      }
      if (!disposed) {
        exposeGlobals();
      } else {
        backend?.dispose?.();
      }
      return getStatus();
    })();
    try {
      return await initPromise;
    } finally {
      initPromise = null;
    }
  }
  function resize(width, height, dpr = currentDpr) {
    if (disposed)
      return;
    currentWidth = Math.max(1, Math.floor(Number(width) || currentWidth));
    currentHeight = Math.max(1, Math.floor(Number(height) || currentHeight));
    currentDpr = Math.max(1, Number(dpr) || currentDpr);
    if (!viewportRect)
      applyViewportLayout();
    backend?.resize?.(viewportRect ? viewportRect.width : currentWidth, viewportRect ? viewportRect.height : currentHeight, currentDpr);
  }
  function setVisible(nextVisible) {
    if (disposed)
      return;
    visible = Boolean(nextVisible);
    applyViewportLayout();
  }
  function dispose() {
    if (disposed)
      return;
    disposed = true;
    visible = false;
    surfaces.clear();
    try {
      backend?.dispose?.();
    } finally {
      backend = null;
      restoreTrackedGlobals();
      if (ownsCanvas && canvas3d) {
        canvas3d.remove?.();
      }
      canvas3d = null;
      ownsCanvas = false;
    }
  }
  return {
    config,
    channel: THREERT_EXTERNAL_TEXTURE_CHANNEL,
    get canvas() {
      return canvas3d;
    },
    get available() {
      return Boolean(backend?.available && !disposed);
    },
    get disposed() {
      return disposed;
    },
    init,
    resize,
    setVisible,
    setViewportRect,
    setRenderQuality,
    getRenderQuality,
    createSurface,
    resizeSurface,
    submitFrame,
    renderScene,
    destroySurface,
    invokeExternalTexture,
    invokeCapability,
    getStatus,
    dispose
  };
}

// targets/web/browser_runtime.js
var {
  PocketWechatHost,
  registerCapability,
  setPermissionHandler,
  registeredCapabilityNames,
  invokeRegisteredCapability,
  requestCapabilityPermission
} = require_wechat_host();
var hostCompat = require_host_compat();
var {
  defaultHostSurfaceEnvironment,
  isSharedHostCapability,
  createHostCompatState,
  dispatchSharedHostCapability
} = hostCompat;
var { BrowserGameInput } = require_game_input();
var { createPocketWorkerTransport } = require_worker_transport();
var { PocketRenderWorkerHost } = require_render_worker_transport();
var { observeRenderHost } = require_render_observations();
var { captureCanvasScreenshot } = require_screenshot_capture();
var { PocketGpuPresenter, createGpuPresenter } = require_gpu_presenter();
var { syncPakAssetsToHost } = require_gpu_pak_assets();
var { WEB_GPU_HOST_REVISION, resolveGpuHostOptions, verifyGpuDrawListExports } = require_gpu_options();
var { PocketGpuDrawListRenderer, createGpuDrawListRenderer } = require_gpu_drawlist_renderer();
var { createBrowserLive2d, live2dCapabilities } = require_live2d_browser();
var { isThirdPartyAppId, verifyWebPackageAndPermitAdmission } = require_platform_admission();
function numberOr(value, fallback) {
  return Number.isFinite(Number(value)) ? Number(value) : fallback;
}
function browserInitialDeepLink() {
  try {
    const href = globalThis.location?.href;
    if (!href)
      return null;
    const parsed = new URL(href);
    const paramUri = parsed.searchParams.get("pocketUri") || parsed.searchParams.get("openUri");
    if (paramUri && paramUri.trim())
      return paramUri.trim();
    if (parsed.hash && parsed.hash.startsWith("#/"))
      return parsed.hash.slice(1);
  } catch {}
  return null;
}
function browserStorage() {
  const store = globalThis.localStorage;
  if (!store)
    throw Object.assign(new Error("localStorage is unavailable"), { code: "unsupported" });
  return store;
}
function createBrowserWx(runtime) {
  const wx = {
    __pocketBrowserPreview: true,
    __pocketBrowserDevicePixelRatio: () => runtime.effectiveDevicePixelRatio(),
    WXWebAssembly: {
      instantiate: async (_path, imports) => {
        const response = await fetch(runtime.engineUrl, { cache: runtime.cache ?? "no-store" });
        if (!response.ok)
          throw new Error(`PocketJS WASM HTTP ${response.status}`);
        const loaded = await WebAssembly.instantiate(await response.arrayBuffer(), imports);
        if (runtime.host.gpuDrawListRenderer || runtime.gpuDrawListConfig?.required) {
          verifyGpuDrawListExports(loaded, runtime.host, runtime.gpuDrawListConfig.required);
        }
        return loaded;
      }
    },
    getWindowInfo: () => {
      const width = runtime.width();
      const height = runtime.height();
      return {
        windowWidth: width,
        windowHeight: height,
        screenWidth: width,
        screenHeight: height,
        pixelRatio: runtime.effectiveDevicePixelRatio(width, height),
        safeArea: { left: 0, top: 0, right: width, bottom: height }
      };
    },
    getSystemInfoSync: () => wx.getWindowInfo(),
    hideKeyboard: ({ complete } = {}) => {
      if (typeof complete === "function")
        complete();
    },
    getStorage: ({ key, success, fail } = {}) => {
      try {
        const value = browserStorage().getItem(String(key));
        if (value === null)
          fail?.({ errMsg: "data not found" });
        else
          success?.({ data: value });
      } catch (error) {
        fail?.({ errMsg: String(error?.message || error) });
      }
    },
    setStorage: ({ key, data, success, fail } = {}) => {
      try {
        browserStorage().setItem(String(key), String(data));
        success?.();
      } catch (error) {
        fail?.({ errMsg: String(error?.message || error) });
      }
    },
    removeStorage: ({ key, success, fail } = {}) => {
      try {
        browserStorage().removeItem(String(key));
        success?.();
      } catch (error) {
        fail?.({ errMsg: String(error?.message || error) });
      }
    },
    getStorageInfo: ({ success, fail } = {}) => {
      try {
        const store = browserStorage();
        const keys = [];
        for (let index = 0;index < store.length; index += 1) {
          const key = store.key(index);
          if (key !== null)
            keys.push(key);
        }
        success?.({ keys, currentSize: 0, limitSize: 0 });
      } catch (error) {
        fail?.({ errMsg: String(error?.message || error) });
      }
    }
  };
  return wx;
}

class PocketWebRuntime {
  constructor(options = {}) {
    if (!options.canvas || typeof options.canvas.getContext !== "function") {
      throw new TypeError("PocketWebRuntime requires an HTMLCanvasElement or compatible Canvas2D surface");
    }
    if (!options.engineUrl)
      throw new TypeError("PocketWebRuntime requires engineUrl");
    this.canvas = options.canvas;
    const initialRect = typeof this.canvas.getBoundingClientRect === "function" ? this.canvas.getBoundingClientRect() : null;
    this._fallbackLogicalWidth = Math.max(1, Math.floor((initialRect && Number.isFinite(initialRect.width) && initialRect.width > 0 ? initialRect.width : 0) || (Number.isFinite(this.canvas.clientWidth) && this.canvas.clientWidth > 0 ? this.canvas.clientWidth : 0) || (Number.isFinite(this.canvas.width) && this.canvas.width > 0 ? this.canvas.width : 0) || 1));
    this._fallbackLogicalHeight = Math.max(1, Math.floor((initialRect && Number.isFinite(initialRect.height) && initialRect.height > 0 ? initialRect.height : 0) || (Number.isFinite(this.canvas.clientHeight) && this.canvas.clientHeight > 0 ? this.canvas.clientHeight : 0) || (Number.isFinite(this.canvas.height) && this.canvas.height > 0 ? this.canvas.height : 0) || 1));
    this.engineUrl = String(options.engineUrl);
    const configured = options.config && typeof options.config === "object" ? options.config : {};
    this.qjbcUrl = options.qjbcUrl ? String(options.qjbcUrl) : configured.qjbcUrl ? String(configured.qjbcUrl) : null;
    this.pakUrl = options.pakUrl ? String(options.pakUrl) : configured.pakUrl ? String(configured.pakUrl) : null;
    this.cache = options.cache;
    const initialUri = options.initialUri ?? configured.initialUri ?? browserInitialDeepLink();
    this.renderWorker = options.renderWorker ?? configured.renderWorker ?? false;
    if (typeof this.renderWorker !== "boolean")
      throw new TypeError("renderWorker must be a boolean host option");
    const { backend: effectiveGpuBackend, drawList } = resolveGpuHostOptions({
      gpuBackend: options.gpuBackend ?? configured.gpuBackend,
      gpuDrawList: options.gpuDrawList ?? configured.gpuDrawList,
      live2dGpuMesh: configured.live2d?.gpuMesh === true,
      renderWorker: this.renderWorker
    });
    const rawMaxDpr = options.maxDevicePixelRatio ?? configured.maxDevicePixelRatio ?? 2;
    this.maxDevicePixelRatio = Number.isFinite(Number(rawMaxDpr)) && Number(rawMaxDpr) > 0 ? Math.min(4, Math.max(0.25, Number(rawMaxDpr))) : 2;
    const rawMaxPixels = options.maxBackingPixels ?? configured.maxBackingPixels ?? 4096 * 4096;
    this.maxBackingPixels = Number.isFinite(Number(rawMaxPixels)) && Number(rawMaxPixels) >= 1 ? Math.floor(Number(rawMaxPixels)) : 4096 * 4096;
    const rawMaxDim = options.maxBackingDimension ?? configured.maxBackingDimension ?? 8192;
    this.maxBackingDimension = Number.isFinite(Number(rawMaxDim)) && Number(rawMaxDim) >= 1 ? Math.floor(Number(rawMaxDim)) : 8192;
    const threertConfig = normalizeWebThreeRTConfig(options.threert ?? configured.threert);
    this.presenterAlpha = Boolean(options.alpha ?? configured.alpha ?? Boolean(threertConfig));
    this.gpuDrawListConfig = drawList;
    this.config = {
      ...options.config || {},
      provider: "web",
      host: "web",
      hostRuntime: "WebAssembly + browser presentation",
      enginePath: "engine/pocketjs.wasm",
      gpuBackend: effectiveGpuBackend,
      maxDevicePixelRatio: this.maxDevicePixelRatio,
      maxBackingPixels: this.maxBackingPixels,
      maxBackingDimension: this.maxBackingDimension,
      alpha: this.presenterAlpha,
      gpuDrawList: this.gpuDrawListConfig,
      ...initialUri ? { initialUri } : {}
    };
    this.hostCompat = createHostCompatState({
      hostTarget: "web",
      initialUri,
      surfaceEnvironment: this.config.surfaceEnvironment || defaultHostSurfaceEnvironment("web")
    });
    this.inputElement = options.inputElement || null;
    this.ownsInputElement = false;
    this.disposed = false;
    this.disposePromise = null;
    this.active = false;
    this.mounted = false;
    this.mountPromise = null;
    this.admission = options.admission ?? configured.admission ?? null;
    this.requireSignedAdmission = options.requireSignedAdmission === true || configured.requireSignedAdmission === true;
    this.platformEnv = options.platformEnv ?? configured.platformEnv;
    this.platformChannel = options.platformChannel ?? configured.platformChannel;
    this.sessionNonce = options.sessionNonce ?? configured.sessionNonce;
    this.verifiedAdmission = null;
    this.screenshotInFlight = false;
    this.pointers = new Map;
    this.pointerFrame = null;
    this.resizeObserver = null;
    this.dprMediaQuery = null;
    this.dprMediaListener = null;
    this.resizeRafId = null;
    this.resizeTimerId = null;
    this._lastViewportWidth = 0;
    this._lastViewportHeight = 0;
    this._lastViewportDpr = 0;
    if (this.renderWorker && this.config.nativeText === true)
      throw new Error("Browser native text requires main-thread rendering");
    this.onError = options.onError;
    this.gpuDrawListRenderer = null;
    const useMainCanvas2d = !this.renderWorker && effectiveGpuBackend === "canvas2d";
    this.presenter = this.renderWorker || useMainCanvas2d || this.gpuDrawListConfig ? null : createGpuPresenter({
      canvas: this.canvas,
      gpuBackend: effectiveGpuBackend,
      alpha: this.presenterAlpha,
      browserImageData: globalThis.ImageData,
      onError: (error) => this.onError?.(error),
      onContextRestored: () => {
        if (!this.disposed && this.host?.exports) {
          this.host.invalidatePresentedSnapshot?.();
          this.host.draw();
        }
      }
    });
    this.context = useMainCanvas2d ? this.canvas.getContext("2d", { alpha: true }) : null;
    if (useMainCanvas2d && !this.context)
      throw new Error("PocketJS requires a Canvas2D context");
    this.workerTransport = null;
    this.workerTransportUnsubscribe = null;
    this.gameInput = options.gameInput === true || this.config.gameInput === true ? new BrowserGameInput({ canvas: this.canvas, onChange: () => {
      if (this.active && !this.disposed)
        this.host?.inputFrame([...this.pointers.values()]);
    } }) : null;
    this.wx = createBrowserWx(this);
    const runtimeBase = globalThis.document?.baseURI || globalThis.location?.href || "http:" + "//localhost/";
    this.live2d = createBrowserLive2d(this.config.live2d, this.qjbcUrl ? new URL(this.qjbcUrl, runtimeBase).href : runtimeBase);
    this.threertHost = threertConfig ? createThreeRTWebHost({
      hudCanvas: this.canvas,
      config: threertConfig,
      width: this.width(),
      height: this.height(),
      devicePixelRatio: this.effectiveDevicePixelRatio(),
      threeModule: options.threeModule,
      threeWebGpuModule: options.threeWebGpuModule,
      hybridModule: options.hybridModule,
      importModule: options.importModule,
      onError: (error) => this.onError?.(error)
    }) : null;
    this.capabilityHandlers = Object.create(null);
    this.allowScreenshot = options.allowScreenshot === true || this.config.allowScreenshot === true;
    if (this.allowScreenshot) {
      this.capabilityHandlers["platform.screenshot"] = (params) => this.captureScreenshot(params);
    }
    if (this.live2d)
      for (const name of live2dCapabilities) {
        this.capabilityHandlers[name] = (params, context) => this.live2d.invoke(name, params, context);
      }
    if (this.threertHost)
      for (const name of THREERT_WEB_CAPABILITIES) {
        this.capabilityHandlers[name] = (params) => this.threertHost.invokeCapability(name, params);
      }
    const hostOptions = {
      wx: this.wx,
      config: this.config,
      canvas: this.canvas,
      context: this.context,
      hostCompat: this.hostCompat,
      onInput: (value) => this.updateInput(value),
      onError: (error) => this.onError?.(error),
      isActive: () => this.active && !this.disposed,
      sampleInput: () => this.gameInput?.state(),
      onWorkerChannel: (channel, data) => this.workerTransport?.receive(channel, data),
      capabilityHandlers: this.capabilityHandlers
    };
    if (this.renderWorker) {
      const base = globalThis.document?.baseURI || globalThis.location?.href || "http:" + "//localhost/";
      const absolute = (value) => value ? new URL(value, base).href : null;
      try {
        this.host = new PocketRenderWorkerHost({
          ...hostOptions,
          workerUrl: absolute(options.renderWorkerUrl) || new URL("./pocket-render-worker.js", import.meta.url).href,
          engineUrl: absolute(this.engineUrl),
          qjbcUrl: absolute(this.qjbcUrl),
          pakUrl: absolute(this.pakUrl),
          cache: this.cache,
          capabilityNames: [...new Set([
            ...Object.keys(this.capabilityHandlers),
            ...registeredCapabilityNames(),
            ...hostCompat.WORKER_MAIN_THREAD_CAPABILITY_LIST,
            ...this.config.requires || [],
            ...this.config.optional || []
          ])],
          boundary: (operation, params, signal) => this.browserBoundary(operation, params, signal)
        });
      } catch (error) {
        this.gameInput?.dispose();
        throw error;
      }
    } else {
      if (this.gpuDrawListConfig) {
        this.gpuDrawListRenderer = createGpuDrawListRenderer({
          ...this.gpuDrawListConfig,
          canvas: this.canvas,
          alpha: this.presenterAlpha,
          width: this.width(),
          height: this.height(),
          devicePixelRatio: 1
        });
      }
      this.host = new PocketWechatHost({
        ...hostOptions,
        presenter: this.presenter,
        syncPakAssetsToHost,
        browserImageData: globalThis.ImageData,
        createWebMesh: this.config.live2d?.gpuMesh === true ? createWebLive2dMeshBinding : undefined,
        createWebNativeText: this.config.nativeText === true ? createWebNativeText : undefined,
        modelFrameClock: typeof globalThis.requestAnimationFrame === "function" && typeof globalThis.cancelAnimationFrame === "function" ? globalThis : undefined
      });
      if (this.gpuDrawListRenderer) {
        this.host.gpuDrawListRenderer = this.gpuDrawListRenderer;
      }
      this.observations = observeRenderHost(this.host, "main");
    }
    this.coalesceGameMoves = !this.renderWorker && !!this.gameInput && !this.config.live2d && !!this.host.modelFrameClock;
    this.handleResize = () => this.scheduleViewportResize();
    this.handleVisibility = () => {
      if (globalThis.document?.visibilityState === "hidden")
        this.hide();
      else
        this.show();
    };
    this.handlePointer = (event) => this.pointer(event);
    this.handleKey = (event) => {
      if (event.key === "Enter")
        this.host.imeSubmit({ value: this.inputElement?.value || "" });
      if (event.key === "Escape")
        this.host.imeDismiss({ value: this.inputElement?.value || "" });
    };
  }
  width() {
    const rect = typeof this.canvas.getBoundingClientRect === "function" ? this.canvas.getBoundingClientRect() : null;
    if (rect && Number.isFinite(rect.width) && rect.width > 0) {
      return Math.max(1, Math.floor(rect.width));
    }
    if (Number.isFinite(this.canvas.clientWidth) && this.canvas.clientWidth > 0) {
      return Math.max(1, Math.floor(this.canvas.clientWidth));
    }
    return this._fallbackLogicalWidth;
  }
  height() {
    const rect = typeof this.canvas.getBoundingClientRect === "function" ? this.canvas.getBoundingClientRect() : null;
    if (rect && Number.isFinite(rect.height) && rect.height > 0) {
      return Math.max(1, Math.floor(rect.height));
    }
    if (Number.isFinite(this.canvas.clientHeight) && this.canvas.clientHeight > 0) {
      return Math.max(1, Math.floor(this.canvas.clientHeight));
    }
    return this._fallbackLogicalHeight;
  }
  effectiveDevicePixelRatio(width = this.width(), height = this.height()) {
    const raw = numberOr(globalThis.devicePixelRatio, 1);
    const clamped = Math.max(0.25, Math.min(this.maxDevicePixelRatio, raw > 0 ? raw : 1));
    const safeW = Math.max(1, Math.floor(Number(width) || 1));
    const safeH = Math.max(1, Math.floor(Number(height) || 1));
    const budgetDpr = Math.sqrt(this.maxBackingPixels / (safeW * safeH));
    const edgeDpr = Math.min(this.maxBackingDimension / safeW, this.maxBackingDimension / safeH);
    return Math.max(0.25, Math.min(clamped, budgetDpr, edgeDpr));
  }
  syncViewportNow() {
    if (this.disposed)
      return;
    const w = this.width();
    const h = this.height();
    const dpr = this.effectiveDevicePixelRatio(w, h);
    if (w === this._lastViewportWidth && h === this._lastViewportHeight && Math.abs(dpr - this._lastViewportDpr) <= 0.0001) {
      return;
    }
    this.host.resize(w, h, dpr);
    this.threertHost?.resize(w, h, dpr);
    this._lastViewportWidth = w;
    this._lastViewportHeight = h;
    this._lastViewportDpr = dpr;
  }
  scheduleViewportResize() {
    if (this.disposed)
      return;
    if (this.resizeRafId !== null || this.resizeTimerId !== null)
      return;
    if (typeof globalThis.requestAnimationFrame === "function") {
      this.resizeRafId = globalThis.requestAnimationFrame(() => {
        this.resizeRafId = null;
        this.syncViewportNow();
      });
    } else {
      this.resizeTimerId = setTimeout(() => {
        this.resizeTimerId = null;
        this.syncViewportNow();
      }, 16);
    }
  }
  unwatchDevicePixelRatio() {
    if (!this.dprMediaQuery || !this.dprMediaListener) {
      this.dprMediaQuery = null;
      this.dprMediaListener = null;
      return;
    }
    try {
      if (typeof this.dprMediaQuery.removeEventListener === "function") {
        this.dprMediaQuery.removeEventListener("change", this.dprMediaListener);
      } else if (typeof this.dprMediaQuery.removeListener === "function") {
        this.dprMediaQuery.removeListener(this.dprMediaListener);
      }
    } catch (_) {}
    this.dprMediaQuery = null;
    this.dprMediaListener = null;
  }
  watchDevicePixelRatio() {
    this.unwatchDevicePixelRatio();
    if (this.disposed || typeof globalThis.matchMedia !== "function")
      return;
    const dpr = numberOr(globalThis.devicePixelRatio, 1);
    try {
      const query = globalThis.matchMedia(`(resolution: ${dpr}dppx)`);
      if (!query)
        return;
      const onChange = () => {
        if (this.disposed)
          return;
        this.watchDevicePixelRatio();
        this.scheduleViewportResize();
      };
      if (typeof query.addEventListener === "function") {
        query.addEventListener("change", onChange, { once: true });
      } else if (typeof query.addListener === "function") {
        query.addListener(onChange);
      } else {
        return;
      }
      this.dprMediaQuery = query;
      this.dprMediaListener = onChange;
    } catch (_) {}
  }
  setupViewportObservers() {
    globalThis.addEventListener?.("resize", this.handleResize);
    if (typeof globalThis.ResizeObserver === "function") {
      try {
        this.resizeObserver = new globalThis.ResizeObserver(() => this.scheduleViewportResize());
        this.resizeObserver.observe(this.canvas);
      } catch (_) {
        this.resizeObserver = null;
      }
    }
    this.watchDevicePixelRatio();
  }
  teardownViewportObservers() {
    if (this.resizeRafId !== null) {
      globalThis.cancelAnimationFrame?.(this.resizeRafId);
      this.resizeRafId = null;
    }
    if (this.resizeTimerId !== null) {
      clearTimeout(this.resizeTimerId);
      this.resizeTimerId = null;
    }
    try {
      this.resizeObserver?.disconnect?.();
    } catch (_) {}
    this.resizeObserver = null;
    this.unwatchDevicePixelRatio();
    globalThis.removeEventListener?.("resize", this.handleResize);
  }
  async browserBoundary(operation, params, signal) {
    if (this.disposed || signal?.aborted)
      throw Object.assign(new Error("Browser host is disposed"), { code: "cancelled" });
    if (this.capabilityHandlers && params?.capability && Object.hasOwn(this.capabilityHandlers, params.capability)) {
      if (operation === "permission")
        return true;
      if (operation === "capability.invoke")
        return this.capabilityHandlers[params.capability](params.params || {}, { signal });
    }
    if (params?.capability && isSharedHostCapability(params.capability)) {
      if (operation === "permission")
        return true;
      if (operation === "capability.invoke") {
        return dispatchSharedHostCapability(this.hostCompat, params.capability, params.params || {}, {
          document: typeof globalThis.document !== "undefined" ? globalThis.document : undefined,
          navigator: typeof globalThis.navigator !== "undefined" ? globalThis.navigator : undefined
        });
      }
    }
    if (params?.capability === "platform.screenshot" && !this.allowScreenshot) {
      if (operation === "permission")
        return false;
      if (operation === "capability.invoke") {
        throw Object.assign(new Error("Web screenshot capture is not enabled on this host"), { code: "permission_denied" });
      }
    }
    if (operation === "permission")
      return requestCapabilityPermission(params.capability, params.params || {}, { signal, wx: this.wx });
    if (operation === "capability.invoke")
      return invokeRegisteredCapability(params.capability, params.params || {}, { signal, wx: this.wx });
    const store = browserStorage();
    if (operation === "storage.get") {
      const data = store.getItem(String(params.key));
      if (data === null)
        throw Object.assign(new Error("data not found"), { code: "not_found" });
      return { data };
    }
    if (operation === "storage.set") {
      store.setItem(String(params.key), String(params.data));
      return {};
    }
    if (operation === "storage.remove") {
      store.removeItem(String(params.key));
      return {};
    }
    if (operation === "storage.info") {
      const keys = [];
      for (let index = 0;index < store.length; index++) {
        const key = store.key(index);
        if (key !== null)
          keys.push(key);
      }
      return { keys, currentSize: 0, limitSize: 0 };
    }
    throw Object.assign(new Error(`Unsupported browser boundary: ${operation}`), { code: "unsupported" });
  }
  async inspect() {
    return this.renderWorker ? this.host.inspect() : this.observations.inspect();
  }
  async stats() {
    const base = this.renderWorker ? await this.host.stats() : this.observations.stats();
    const extras = {};
    if (this.threertHost)
      extras.threert = this.threertHost.getStatus();
    return Object.keys(extras).length > 0 ? { ...base, ...extras } : base;
  }
  externalScreenshotSurfaces() {
    const surfaces = [];
    if (this.inputElement && this.inputElement.style?.display === "block")
      surfaces.push("domInputOverlay");
    if (!this.renderWorker && this.config.live2d?.gpuMesh === true)
      surfaces.push("webglLive2dMesh");
    if (this.threertHost?.available)
      surfaces.push("threertWebCanvas");
    return surfaces;
  }
  async captureScreenshot(options = {}) {
    if (this.disposed)
      throw Object.assign(new Error("PocketWebRuntime is disposed"), { code: "invalid_state" });
    if (this.screenshotInFlight)
      throw Object.assign(new Error("A screenshot capture is already in progress"), { code: "busy" });
    const externalSurfaces = this.externalScreenshotSurfaces();
    if (externalSurfaces.length > 0) {
      throw Object.assign(new Error(`Web Canvas2D screenshot cannot include external overlays/surfaces: ${externalSurfaces.join(", ")}`), { code: "unsupported" });
    }
    this.screenshotInFlight = true;
    try {
      if (this.renderWorker)
        return await this.host.captureScreenshot(options);
      return await captureCanvasScreenshot({
        canvas: this.canvas,
        logicalWidth: this.width(),
        logicalHeight: this.height(),
        options,
        onBeforeCapture: () => {
          if (this.gpuDrawListRenderer?.redrawLastFrame?.())
            return true;
          return Boolean(this.presenter?.redraw?.());
        }
      });
    } finally {
      this.screenshotInFlight = false;
    }
  }
  ensureInputElement() {
    if (this.inputElement)
      return this.inputElement;
    const parent = this.canvas.parentElement || document.body;
    if (getComputedStyle(parent).position === "static")
      parent.style.position = "relative";
    const input = document.createElement("input");
    input.autocomplete = "off";
    input.spellcheck = false;
    input.style.position = "absolute";
    input.style.display = "none";
    input.style.zIndex = "10";
    input.addEventListener("input", () => this.host.imeEdit({ value: input.value, cursor: input.selectionStart ?? input.value.length }));
    input.addEventListener("blur", () => this.host.imeDismiss({ value: input.value }));
    input.addEventListener("keydown", this.handleKey);
    parent.appendChild(input);
    this.inputElement = input;
    this.ownsInputElement = true;
    return input;
  }
  updateInput(value) {
    const input = this.ensureInputElement();
    if (!value?.visible) {
      input.style.display = "none";
      return;
    }
    input.value = String(value.text || "");
    input.placeholder = String(value.placeholder || "");
    input.style.cssText = `${value.style || ""};position:absolute;z-index:10;display:block;box-sizing:border-box;`;
    input.focus({ preventScroll: true });
    const cursor = Math.max(0, Math.min(input.value.length, Number(value.cursor) || input.value.length));
    input.setSelectionRange(cursor, cursor);
  }
  pointer(event) {
    if (this.disposed)
      return;
    const moving = event.type === "pointermove";
    if (this.coalesceGameMoves) {
      if (!this.active)
        return;
      if (!moving && (event.type === "pointerdown" || this.pointers.has(event.pointerId))) {
        this.host.flushQueuedGameMove();
      }
    }
    if (!moving && this.pointerFrame !== null) {
      this.cancelPointerFrame();
      this.host.inputFrame([...this.pointers.values()]);
    }
    const rect = this.canvas.getBoundingClientRect();
    const logicalW = !this.renderWorker && this.host?.logicalWidth > 0 ? this.host.logicalWidth : this.width();
    const logicalH = !this.renderWorker && this.host?.logicalHeight > 0 ? this.host.logicalHeight : this.height();
    const scaleX = logicalW / Math.max(1, rect.width), scaleY = logicalH / Math.max(1, rect.height);
    const contact = {
      surface: 0,
      id: Number(event.pointerId || 0) >>> 0,
      x: (event.clientX - rect.left) * scaleX,
      y: (event.clientY - rect.top) * scaleY,
      cancelled: event.type === "pointercancel"
    };
    if (event.type === "pointerdown") {
      if ((!this.inputElement || this.inputElement.style.display === "none") && this.canvas.focus)
        this.canvas.focus({ preventScroll: true });
      this.pointers.set(event.pointerId, contact);
      this.canvas.setPointerCapture?.(event.pointerId);
    } else if (moving) {
      if (!this.pointers.has(event.pointerId))
        return;
      this.pointers.set(event.pointerId, contact);
    } else {
      if (!this.pointers.has(event.pointerId))
        return;
      this.pointers.delete(event.pointerId);
    }
    if (moving && !this.renderWorker && this.config.live2d?.gpuMesh === true) {
      if (this.pointerFrame === null && this.active) {
        this.pointerFrame = requestAnimationFrame(() => {
          this.pointerFrame = null;
          this.host.inputFrame([...this.pointers.values()]);
        });
      }
      event.preventDefault();
      return;
    }
    const contacts = [...this.pointers.values()];
    if (event.type === "pointercancel")
      contacts.push(contact);
    if (moving && this.coalesceGameMoves)
      this.host.queueGameMove(contacts);
    else
      this.host.inputFrame(contacts);
    event.preventDefault();
  }
  cancelPointerFrame() {
    if (this.pointerFrame === null)
      return;
    cancelAnimationFrame(this.pointerFrame);
    this.pointerFrame = null;
  }
  async mount() {
    if (this.disposed)
      throw new Error("PocketWebRuntime is disposed");
    if (this.mounted)
      return this;
    if (this.mountPromise)
      return this.mountPromise;
    this.mountPromise = this.mountRuntime();
    try {
      return await this.mountPromise;
    } catch (error) {
      this.dispose();
      throw error;
    } finally {
      this.mountPromise = null;
    }
  }
  async mountRuntime() {
    const workerConfig = this.config.worker && typeof this.config.worker === "object" ? this.config.worker : null;
    const workerDescriptor = workerConfig?.descriptor && typeof workerConfig.descriptor === "object" ? workerConfig.descriptor : workerConfig;
    const mustAdmit = isThirdPartyAppId(this.config.appId) || this.admission !== null || this.requireSignedAdmission;
    if (mustAdmit) {
      if (isThirdPartyAppId(this.config.appId) && (workerConfig || Array.isArray(this.config.workerHttpOrigins) && this.config.workerHttpOrigins.length > 0)) {
        await verifyWebPackageAndPermitAdmission({
          appId: this.config.appId,
          config: this.config,
          admission: this.admission,
          requireSignedAdmission: this.requireSignedAdmission
        });
      }
      if (!this.admission || !this.admission.trustPolicy || !this.admission.packageEnvelope || !this.admission.launchPermit) {
        await verifyWebPackageAndPermitAdmission({
          appId: this.config.appId,
          config: this.config,
          admission: this.admission,
          requireSignedAdmission: this.requireSignedAdmission
        });
      }
    }
    let qjbcBytes;
    let pakBytes;
    if ((!this.renderWorker || mustAdmit) && (this.qjbcUrl || this.pakUrl)) {
      if (!this.qjbcUrl || !this.pakUrl)
        throw new Error("PocketWebRuntime requires both qjbcUrl and pakUrl");
      const [qjbcResponse, pakResponse] = await Promise.all([
        fetch(this.qjbcUrl, { cache: this.cache ?? "no-store" }),
        fetch(this.pakUrl, { cache: this.cache ?? "no-store" })
      ]);
      if (!qjbcResponse.ok)
        throw new Error(`PocketJS QJBC HTTP ${qjbcResponse.status}`);
      if (!pakResponse.ok)
        throw new Error(`PocketJS PAK HTTP ${pakResponse.status}`);
      const hostAbi = Number(this.config.bindingGeneration ?? this.config.hostAbi);
      if (!Number.isInteger(hostAbi) || hostAbi < 1) {
        throw new Error("PocketWebRuntime external Guest requires config.bindingGeneration");
      }
      qjbcBytes = new Uint8Array(await qjbcResponse.arrayBuffer());
      pakBytes = new Uint8Array(await pakResponse.arrayBuffer());
      if (!this.renderWorker) {
        this.config.externalGuest = {
          qjbc: qjbcBytes,
          pak: pakBytes,
          tickHz: Number(this.config.tickHz || 60),
          hostAbi
        };
      }
    }
    const base = globalThis.location?.href || globalThis.document?.baseURI || "http://localhost/";
    const qjbcBase = this.qjbcUrl ? new URL(this.qjbcUrl, base) : new URL(base);
    const workerQjbcUrl = workerConfig && workerDescriptor ? new URL(String(workerConfig.bytecode || "app.worker.qjbc"), qjbcBase).href : null;
    let workerQjbcBytes;
    if (mustAdmit && workerQjbcUrl) {
      const workerResponse = await fetch(workerQjbcUrl, { cache: this.cache ?? "no-store" });
      if (!workerResponse.ok)
        throw new Error(`PocketJS Worker QJBC HTTP ${workerResponse.status}`);
      workerQjbcBytes = new Uint8Array(await workerResponse.arrayBuffer());
    }
    if (mustAdmit) {
      this.verifiedAdmission = await verifyWebPackageAndPermitAdmission({
        appId: this.config.appId,
        config: this.config,
        admission: this.admission,
        requireSignedAdmission: this.requireSignedAdmission,
        env: this.platformEnv,
        channel: this.platformChannel,
        sessionNonce: this.sessionNonce,
        qjbcBytes,
        pakBytes,
        workerQjbcBytes
      });
      if (this.renderWorker && this.admission && !this.config.admission) {
        this.config.admission = this.admission;
      }
      if (this.renderWorker && this.host) {
        this.host.verifiedAdmission = this.verifiedAdmission;
      }
    }
    this.active = true;
    if (this.presenter && !this.presenter.initialized) {
      await this.presenter.init();
      this.context = this.presenter.context2d;
      if (this.host && this.context)
        this.host.context = this.context;
    }
    const initialWidth = this.width();
    const initialHeight = this.height();
    const initialDpr = this.effectiveDevicePixelRatio(initialWidth, initialHeight);
    this._lastViewportWidth = initialWidth;
    this._lastViewportHeight = initialHeight;
    this._lastViewportDpr = initialDpr;
    if (this.gpuDrawListRenderer && !this.gpuDrawListRenderer.initialized) {
      await this.gpuDrawListRenderer.init();
      this.presenter = this.gpuDrawListRenderer.presenter;
      if (!this.presenter)
        throw new Error("PocketJS could not initialize a DrawList presentation context");
      this.context = this.presenter.context2d ?? null;
      this.host.presenter = this.presenter;
      if (this.context)
        this.host.context = this.context;
      if (this.presenter.backend === "canvas2d") {
        this.host.gpuDrawListRenderer = null;
        this.host.gpuDrawListFallbackReason = "gpu-unavailable";
      }
    }
    if (this.threertHost) {
      await this.threertHost.init();
      this.threertHost.resize(initialWidth, initialHeight, initialDpr);
    }
    this.setupViewportObservers();
    globalThis.addEventListener?.("visibilitychange", this.handleVisibility);
    for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel"])
      this.canvas.addEventListener(type, this.handlePointer, { passive: false });
    await this.host.start(initialWidth, initialHeight, initialDpr);
    if (!this.renderWorker && workerConfig && workerDescriptor) {
      const engineUrl = new URL(this.engineUrl, base).href;
      this.workerTransport = createPocketWorkerTransport({
        descriptor: workerDescriptor,
        engineUrl,
        qjbcUrl: workerQjbcUrl,
        appId: this.config.appId,
        config: this.config,
        admission: this.admission,
        requireSignedAdmission: this.requireSignedAdmission,
        verifiedAdmission: this.verifiedAdmission,
        workerHttpOrigins: this.config.workerHttpOrigins,
        onError: (error) => this.onError?.(error)
      });
      this.workerTransportUnsubscribe = this.workerTransport.subscribe((channel, data) => this.host.pushWorkerChannel(channel, data));
      try {
        await this.workerTransport.ready;
      } catch (error) {
        this.dispose();
        throw error;
      }
    }
    this.mounted = true;
    this.host.show();
    this.workerTransport?.setActive(true);
    this.gameInput?.setActive(true);
    return this;
  }
  show() {
    if (!this.disposed) {
      this.active = true;
      this.threertHost?.setVisible(true);
      this.host.show();
      this.workerTransport?.setActive(true);
      this.gameInput?.setActive(true);
    }
  }
  hide() {
    if (this.disposed)
      return;
    this.cancelPointerFrame();
    if (!this.coalesceGameMoves)
      this.gameInput?.setActive(false);
    this.active = false;
    this.threertHost?.setVisible(false);
    if (this.coalesceGameMoves) {
      this.pointers.clear();
      this.gameInput?.setActive(false);
    }
    this.workerTransport?.setActive(false);
    this.host.hide();
  }
  whenDisposed() {
    return this.disposePromise ?? Promise.resolve();
  }
  dispose() {
    if (this.disposed)
      return this.whenDisposed();
    this.disposed = true;
    this.active = false;
    this.cancelPointerFrame();
    this.teardownViewportObservers();
    const released = this.live2d?.dispose().catch((error) => this.onError?.(error));
    this.live2d = null;
    try {
      this.gpuDrawListRenderer?.dispose?.();
    } catch (_) {}
    this.gpuDrawListRenderer = null;
    this.threertHost?.dispose();
    this.threertHost = null;
    globalThis.removeEventListener?.("visibilitychange", this.handleVisibility);
    for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel"])
      this.canvas.removeEventListener(type, this.handlePointer);
    this.pointers.clear();
    this.gameInput?.dispose();
    this.gameInput = null;
    this.workerTransportUnsubscribe?.();
    this.workerTransportUnsubscribe = null;
    const workerDisposed = this.workerTransport?.dispose();
    this.workerTransport = null;
    const hostDisposed = this.host?.dispose?.();
    try {
      this.presenter?.dispose?.();
    } catch (_) {}
    this.presenter = null;
    this.context = null;
    if (this.ownsInputElement)
      this.inputElement?.remove();
    this.disposePromise = Promise.allSettled([released, workerDisposed, hostDisposed]).then(() => {
      return;
    });
    return this.disposePromise;
  }
}
export {
  verifyWebPackageAndPermitAdmission,
  setPermissionHandler,
  registerCapability,
  isThirdPartyAppId,
  hostCompat,
  createThreeRTWebHost,
  createGpuPresenter,
  createGpuDrawListRenderer,
  WEB_GPU_HOST_REVISION,
  PocketWebRuntime,
  PocketGpuPresenter,
  PocketGpuDrawListRenderer
};
