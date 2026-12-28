#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { ARENA_ACTION_MANIFEST, arenaActions } from "../dashboard/shared/arena-actions.js";

const { values } = parseArgs({
  options: Object.fromEntries(["source", "pages-data", "source-sha", "run-id", "attempt", "captured-at"]
    .map(name => [name, { type: "string" }])),
});
const { source, "pages-data": pagesData, "source-sha": sourceSha, "run-id": runId, attempt, "captured-at": capturedAt } = values;
if (!source || !pagesData) throw new Error("Pass --source and --pages-data");
const manifest = { sourceSha, runId, attempt, capturedAt };
const entries = arenaActions(manifest);
const input = resolve(source);
const root = resolve(pagesData);
const expected = new Map(entries.flatMap(({ id, image, video }) => [[id + ".png", image], [id + ".mp4", video]]));
const names = readdirSync(input);
if (names.length !== expected.size || names.some(name => !expected.has(name))) {
  throw new Error("Expected exactly the 360 flat gallery files named <action-id>.png or <action-id>.mp4");
}
let bytes = 0;
for (const name of names) {
  const file = lstatSync(join(input, name));
  if (!file.isFile() || file.size <= 16 || file.size > (name.endsWith(".png") ? 2 : 4) * 1024 * 1024) throw new Error(`Invalid gallery source: ${name}`);
  bytes += file.size;
  const media = readFileSync(join(input, name));
  if (name.endsWith(".png")) {
    if (!media.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")) ||
        media.length < 24 || media.toString("ascii", 12, 16) !== "IHDR" ||
        media.readUInt32BE(16) !== 540 || media.readUInt32BE(20) !== 960) {
      throw new Error(`Invalid gallery PNG: ${name}`);
    }
  } else {
    if (media.toString("ascii", 4, 8) !== "ftyp") throw new Error(`Invalid MP4 header: ${name}`);
    const info = JSON.parse(execFileSync("ffprobe", [
      "-v", "error", "-protocol_whitelist", "file", "-f", "mov", "-show_entries", "stream=codec_type,codec_name,width,height,pix_fmt:format=duration",
      "-of", "json", join(input, name),
    ], { encoding: "utf8", timeout: 5000, maxBuffer: 65536 }));
    const [stream] = info.streams;
    const duration = Number(info.format?.duration);
    if (info.streams.length !== 1 || stream.codec_type !== "video" || stream.codec_name !== "h264" ||
        stream.pix_fmt !== "yuv420p" || stream.width !== 360 || stream.height !== 640 || !(duration > 0 && duration <= 8.5)) {
      throw new Error(`Invalid gallery video format: ${name}`);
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
