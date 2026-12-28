#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { crc32 } from "node:zlib";
import { ARENA_ACTION_MANIFEST, arenaActions } from "../dashboard/shared/arena-actions.js";

const { values } = parseArgs({
  options: Object.fromEntries(["source", "pages-data", "source-sha", "run-id", "attempt", "captured-at", "renderer"]
    .map(name => [name, { type: "string" }])),
});
const { source, "pages-data": pagesData, "source-sha": sourceSha, "run-id": runId, attempt, "captured-at": capturedAt, renderer } = values;
if (!source || !pagesData) throw new Error("Pass --source and --pages-data");
const manifest = { sourceSha, runId, attempt, capturedAt };
if (renderer !== undefined) manifest.renderer = renderer;
const entries = arenaActions(manifest);
const input = resolve(source);
const root = resolve(pagesData);
const expected = new Map(entries.flatMap(({ id, image, video }) => [[id + ".png", image], [id + ".mp4", video]]));
const names = readdirSync(input);
if (names.length !== expected.size || names.some(name => !expected.has(name))) {
  throw new Error("Expected exactly the 360 flat gallery files named <action-id>.png or <action-id>.mp4");
}
function verifyPngChunks(media) {
  let hasImageData = false;
  for (let offset = 8; offset + 12 <= media.length;) {
    const length = media.readUInt32BE(offset);
    const end = offset + 12 + length;
    if (end > media.length) return false;
    const type = media.toString("ascii", offset + 4, offset + 8);
    if (crc32(media.subarray(offset + 4, end - 4)) !== media.readUInt32BE(end - 4)) return false;
    if (type === "acTL") return false;
    if (type === "IDAT") hasImageData = true;
    if (type === "IEND") return hasImageData && length === 0 && end === media.length;
    offset = end;
  }
  return false;
}

function verifyMp4Boxes(media) {
  let movie = false;
  let payload = false;
  for (let offset = 0; offset < media.length;) {
    if (offset + 8 > media.length) return false;
    const type = media.toString("ascii", offset + 4, offset + 8);
    let size = media.readUInt32BE(offset);
    let header = 8;
    if (size === 1) {
      header = 16;
      if (offset + header > media.length) return false;
      const extended = media.readBigUInt64BE(offset + 8);
      if (extended > BigInt(media.length - offset)) return false;
      size = Number(extended);
    } else if (size === 0) {
      size = media.length - offset;
    }
    if (size < header || size > media.length - offset) return false;
    if (type === "moov" && size > header) movie = true;
    if (type === "mdat" && size > header) payload = true;
    offset += size;
  }
  return movie && payload;
}

function inspectMedia(tool, args, message, timeout = 5000) {
  try {
    return execFileSync(tool, args, {
      encoding: "utf8", timeout, killSignal: "SIGKILL", maxBuffer: 128 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    // Child errors can include paths and decoder output. Expose only the gate result.
    throw new Error(message);
  }
}

function decodeFrames(file, format, message) {
  const input = format === "png"
    ? ["-f", "image2", "-pattern_type", "none", "-c:v", "png"] : ["-f", "mov", "-enable_drefs", "0"];
  const frames = inspectMedia("ffmpeg", [
    "-hide_banner", "-nostdin", "-loglevel", "error", "-xerror", "-max_alloc", "33554432",
    "-filter_threads", "1", "-protocol_whitelist", "file", "-err_detect", "crccheck+explode",
    "-threads", "1", ...input, "-i", file,
    "-map", "0:v:0", "-an", "-sn", "-dn", "-fps_mode", "passthrough", "-c:v", "rawvideo", "-threads", "1", "-f", "framecrc", "-",
  ], message, 10000);
  return frames.split("\n").filter(line => /^0,/.test(line)).length;
}

let bytes = 0;
for (const name of names) {
  const path = join(input, name);
  const file = lstatSync(path);
  if (!file.isFile() || file.size <= 16 || file.size > (name.endsWith(".png") ? 2 : 4) * 1024 * 1024) throw new Error(`Invalid gallery source: ${name}`);
  bytes += file.size;
  const media = readFileSync(path);
  if (name.endsWith(".png")) {
    if (!media.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")) ||
        media.length < 33 || media.readUInt32BE(8) !== 13 || media.toString("ascii", 12, 16) !== "IHDR" ||
        media.readUInt32BE(16) !== 540 || media.readUInt32BE(20) !== 960 || !verifyPngChunks(media)) {
      throw new Error(`Invalid gallery PNG: ${name}`);
    }
    const decodeError = `Gallery PNG did not decode: ${name}`;
    if (decodeFrames(path, "png", decodeError) !== 1) throw new Error(decodeError);
  } else {
    if (media.toString("ascii", 4, 8) !== "ftyp" || !verifyMp4Boxes(media)) throw new Error(`Invalid MP4 container: ${name}`);
    const metadataError = `Gallery MP4 metadata could not be read: ${name}`;
    const metadata = inspectMedia("ffprobe", [
      "-v", "error", "-max_alloc", "33554432", "-protocol_whitelist", "file", "-f", "mov", "-enable_drefs", "0",
      "-show_entries", "stream=codec_type,codec_name,width,height,pix_fmt,nb_frames:format=duration", "-of", "json", path,
    ], metadataError);
    let info;
    try {
      info = JSON.parse(metadata);
    } catch {
      throw new Error(metadataError);
    }
    const [stream] = Array.isArray(info?.streams) ? info.streams : [];
    const duration = Number(info?.format?.duration);
    if (info?.streams?.length !== 1 || !stream || stream.codec_type !== "video" || stream.codec_name !== "h264" ||
        stream.pix_fmt !== "yuv420p" || stream.width !== 360 || stream.height !== 640 || !(duration > 0 && duration <= 8.5)) {
      throw new Error(`Invalid gallery video format: ${name}`);
    }
    const decodeError = `Gallery MP4 did not fully decode: ${name}`;
    const frames = decodeFrames(path, "mp4", decodeError);
    if (frames < 1 || (stream.nb_frames && stream.nb_frames !== "N/A" && frames !== Number(stream.nb_frames))) {
      throw new Error(decodeError);
    }
  }
}
if (bytes > 256 * 1024 * 1024) throw new Error("Arena gallery exceeds 256 MiB");

mkdirSync(root, { recursive: true });
for (const dir of ["data", "media", "media/arena-3d"]) {
  const directory = join(root, dir);
  if (!existsSync(directory)) mkdirSync(directory);
  if (!lstatSync(directory).isDirectory()) throw new Error(`Unsafe gallery output directory: ${dir}`);
}
const manifestFile = join(root, ARENA_ACTION_MANIFEST);
const previous = existsSync(manifestFile)
  ? arenaActions(JSON.parse(readFileSync(manifestFile, "utf8"))) : [];
const next = new Set(expected.values());
for (const [name, relative] of expected) {
  const output = join(root, relative);
  const temporary = output + `.tmp-${process.pid}`;
  copyFileSync(join(input, name), temporary, constants.COPYFILE_EXCL);
  renameSync(temporary, output);
}
const temporary = join(dirname(manifestFile), `arena-actions-${process.pid}.tmp`);
writeFileSync(temporary, JSON.stringify(manifest) + "\n", { flag: "wx" });
renameSync(temporary, manifestFile);
for (const { image, video } of previous) {
  for (const relative of [image, video]) {
    if (!next.has(relative)) rmSync(join(root, relative), { force: true });
  }
}
console.log(`Imported ${entries.length} Arena actions. Assemble and validate before publishing.`);
