import { inflateSync } from "node:zlib";

export const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const DEFAULT_MIN_STAGE_UNIQUE_COLORS = 32;

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Decode PNG pixel data (8-bit non-interlaced grayscale/RGB/indexed/GA/RGBA)
 * and count unique RGB colors in the center 3D stage region:
 *   y in [floor(height * 0.2), floor(height * 0.6))
 *   x in [floor(width * 0.1), floor(width * 0.9))
 */
export function inspectPngStageDetail(buf, label = "image", { maxCount = 512 } = {}) {
  if (!Buffer.isBuffer(buf) || buf.byteLength < 33) {
    throw new Error(`Invalid PNG buffer for ${label}`);
  }
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error(`Invalid PNG signature for ${label}`);
  }

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let palette = null;
  const idatChunks = [];

  let offset = 8;
  while (offset + 12 <= buf.byteLength) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString("ascii", offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buf.byteLength) {
      throw new Error(`Truncated PNG chunk "${type}" in ${label}`);
    }
    if (type === "IHDR") {
      if (length < 13) throw new Error(`Invalid IHDR length in ${label}`);
      width = buf.readUInt32BE(dataStart);
      height = buf.readUInt32BE(dataStart + 4);
      bitDepth = buf[dataStart + 8];
      colorType = buf[dataStart + 9];
      interlace = buf[dataStart + 12];
    } else if (type === "PLTE") {
      palette = buf.subarray(dataStart, dataEnd);
    } else if (type === "IDAT") {
      idatChunks.push(buf.subarray(dataStart, dataEnd));
    } else if (type === "IEND") {
      break;
    }
    offset = dataEnd + 4;
  }

  if (width < 1 || height < 1 || width > 8192 || height > 8192) {
    throw new Error(`Out-of-bounds PNG dimensions (${width}x${height}) for ${label}`);
  }
  if (!idatChunks.length) {
    throw new Error(`Missing IDAT chunks in ${label}`);
  }
  if (interlace !== 0 || bitDepth !== 8) {
    throw new Error(
      `Unsupported PNG format (bitDepth=${bitDepth}, colorType=${colorType}, interlace=${interlace}) for ${label}`,
    );
  }

  const bppByType = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  const bpp = bppByType[colorType];
  if (!bpp) {
    throw new Error(`Unsupported PNG colorType=${colorType} for ${label}`);
  }
  if (colorType === 3 && !palette) {
    throw new Error(`Indexed PNG missing PLTE chunk for ${label}`);
  }

  const inflated = inflateSync(Buffer.concat(idatChunks));
  const rowBytes = width * bpp;
  const stride = 1 + rowBytes;
  if (inflated.byteLength < height * stride) {
    throw new Error(`Inflated PNG data too short for ${label}`);
  }

  const yStart = Math.floor(height * 0.2);
  const yEnd = Math.max(yStart + 1, Math.floor(height * 0.6));
  const xStart = Math.floor(width * 0.1);
  const xEnd = Math.max(xStart + 1, Math.floor(width * 0.9));

  let prevRow = new Uint8Array(rowBytes);
  let currRow = new Uint8Array(rowBytes);
  const uniqueColors = new Set();

  for (let y = 0; y < yEnd; y++) {
    const rowOffset = y * stride;
    const filterType = inflated[rowOffset];
    const srcStart = rowOffset + 1;

    if (filterType === 0) {
      for (let i = 0; i < rowBytes; i++) {
        currRow[i] = inflated[srcStart + i];
      }
    } else if (filterType === 1) {
      for (let i = 0; i < rowBytes; i++) {
        const left = i >= bpp ? currRow[i - bpp] : 0;
        currRow[i] = (inflated[srcStart + i] + left) & 0xff;
      }
    } else if (filterType === 2) {
      for (let i = 0; i < rowBytes; i++) {
        currRow[i] = (inflated[srcStart + i] + prevRow[i]) & 0xff;
      }
    } else if (filterType === 3) {
      for (let i = 0; i < rowBytes; i++) {
        const left = i >= bpp ? currRow[i - bpp] : 0;
        const up = prevRow[i];
        currRow[i] = (inflated[srcStart + i] + ((left + up) >> 1)) & 0xff;
      }
    } else if (filterType === 4) {
      for (let i = 0; i < rowBytes; i++) {
        const left = i >= bpp ? currRow[i - bpp] : 0;
        const up = prevRow[i];
        const upLeft = i >= bpp ? prevRow[i - bpp] : 0;
        currRow[i] = (inflated[srcStart + i] + paethPredictor(left, up, upLeft)) & 0xff;
      }
    } else {
      throw new Error(`Unsupported PNG scanline filter ${filterType} at row ${y} in ${label}`);
    }

    if (y >= yStart && uniqueColors.size < maxCount) {
      for (let x = xStart; x < xEnd; x++) {
        const p = x * bpp;
        let r;
        let g;
        let b;
        if (colorType === 6 || colorType === 2) {
          r = currRow[p];
          g = currRow[p + 1];
          b = currRow[p + 2];
        } else if (colorType === 0 || colorType === 4) {
          r = g = b = currRow[p];
        } else {
          const idx = currRow[p] * 3;
          r = palette[idx] ?? 0;
          g = palette[idx + 1] ?? 0;
          b = palette[idx + 2] ?? 0;
        }
        uniqueColors.add((r << 16) | (g << 8) | b);
        if (uniqueColors.size >= maxCount) break;
      }
    }

    const tmp = prevRow;
    prevRow = currRow;
    currRow = tmp;
  }

  return {
    width,
    height,
    uniqueColors: uniqueColors.size,
    region: { xStart, xEnd, yStart, yEnd },
  };
}

export function assertPngStageNotBlank(
  buf,
  label = "image",
  { minUniqueColors = DEFAULT_MIN_STAGE_UNIQUE_COLORS } = {},
) {
  const detail = inspectPngStageDetail(buf, label, { maxCount: Math.max(minUniqueColors, 512) });
  if (detail.uniqueColors < minUniqueColors) {
    throw new Error(
      `Blank or solid-color 3D stage viewport in ${label}: only ${detail.uniqueColors} unique RGB color(s) in center stage (minimum ${minUniqueColors})`,
    );
  }
  return detail;
}
