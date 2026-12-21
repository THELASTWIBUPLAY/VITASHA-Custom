import { unzlibSync } from "fflate";
import { parsePngHeader } from "../schema/png.js";

export type DdsDxgiFormat = "RGBA8_SRGB" | "BC7_SRGB" | "BC7_UNORM" | "BC3_SRGB";

const DXGI_FORMAT_CODES: Record<DdsDxgiFormat, number> = {
  RGBA8_SRGB: 29, // DXGI_FORMAT_R8G8B8A8_UNORM_SRGB
  BC3_SRGB: 78,   // DXGI_FORMAT_BC3_UNORM_SRGB
  BC7_UNORM: 98,  // DXGI_FORMAT_BC7_UNORM
  BC7_SRGB: 99,   // DXGI_FORMAT_BC7_UNORM_SRGB
};

const DDS_MAGIC = 0x20534444; // "DDS " little-endian
const DDS_HEADER_SIZE = 124;
const DDS_DX10_SIZE = 20;
const DDSD_CAPS = 0x1;
const DDSD_HEIGHT = 0x2;
const DDSD_WIDTH = 0x4;
const DDSD_PITCH = 0x8;
const DDSD_PIXELFORMAT = 0x1000;
const DDSD_MIPMAPCOUNT = 0x20000;
const DDSD_LINEARSIZE = 0x80000;
const DDPF_FOURCC = 0x4;
const DDSCAPS_TEXTURE = 0x1000;
const DDS_RESOURCE_DIMENSION_TEXTURE2D = 3;

export interface DdsHeaderInfo {
  width: number;
  height: number;
  mipCount: number;
  dxgiFormat: number;
  isDx10: boolean;
}

/**
 * Builds a 148-byte DDS + DX10 extended header for Xbox Series / DirectX 12 texture pipelines.
 */
export function buildDdsDx10Header(
  width: number,
  height: number,
  format: DdsDxgiFormat,
  mipCount = 1
): Uint8Array {
  const buf = new Uint8Array(4 + DDS_HEADER_SIZE + DDS_DX10_SIZE);
  const view = new DataView(buf.buffer);

  view.setUint32(0, DDS_MAGIC, true);
  view.setUint32(4, DDS_HEADER_SIZE, true); // dwSize

  const isCompressed = format !== "RGBA8_SRGB";
  let flags = DDSD_CAPS | DDSD_HEIGHT | DDSD_WIDTH | DDSD_PIXELFORMAT;
  flags |= isCompressed ? DDSD_LINEARSIZE : DDSD_PITCH;
  if (mipCount > 1) flags |= DDSD_MIPMAPCOUNT;

  view.setUint32(8, flags, true); // dwFlags
  view.setUint32(12, height, true); // dwHeight
  view.setUint32(16, width, true); // dwWidth

  const pitchOrLinear = isCompressed
    ? Math.max(1, Math.floor((width + 3) / 4)) * Math.max(1, Math.floor((height + 3) / 4)) * 16
    : width * 4;
  view.setUint32(20, pitchOrLinear, true); // dwPitchOrLinearSize
  view.setUint32(24, 1, true); // dwDepth
  view.setUint32(28, mipCount, true); // dwMipMapCount

  // DDS_PIXELFORMAT at offset 76 (4 + 72)
  view.setUint32(76, 32, true); // pf.dwSize
  view.setUint32(80, DDPF_FOURCC, true); // pf.dwFlags
  // FourCC "DX10"
  buf[84] = "D".charCodeAt(0);
  buf[85] = "X".charCodeAt(0);
  buf[86] = "1".charCodeAt(0);
  buf[87] = "0".charCodeAt(0);

  // dwCaps
  view.setUint32(108, DDSCAPS_TEXTURE, true);

  // DDS_HEADER_DXT10 at offset 128
  view.setUint32(128, DXGI_FORMAT_CODES[format], true); // dxgiFormat
  view.setUint32(132, DDS_RESOURCE_DIMENSION_TEXTURE2D, true); // resourceDimension
  view.setUint32(136, 0, true); // miscFlag
  view.setUint32(140, 1, true); // arraySize
  view.setUint32(144, 0, true); // miscFlags2

  return buf;
}

export function parseDdsHeader(bytes: Uint8Array): DdsHeaderInfo {
  if (bytes.byteLength < 128) {
    throw new Error(`Invalid DDS: buffer too short (${bytes.byteLength} bytes)`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== DDS_MAGIC) {
    throw new Error("Invalid DDS: missing 'DDS ' magic bytes");
  }
  const height = view.getUint32(12, true);
  const width = view.getUint32(16, true);
  const mipCount = Math.max(1, view.getUint32(28, true));
  const fourCc = String.fromCharCode(
    bytes[84] ?? 0,
    bytes[85] ?? 0,
    bytes[86] ?? 0,
    bytes[87] ?? 0
  );
  const isDx10 = fourCc === "DX10" && bytes.byteLength >= 148;
  const dxgiFormat = isDx10 ? view.getUint32(128, true) : 0;

  return { width, height, mipCount, dxgiFormat, isDx10 };
}

/**
 * Decodes an 8-bit RGBA/RGB PNG produced by ITASHA Studio / PNG encoder into raw RGBA8 bytes.
 */
export function decodePngToRgba(pngBytes: Uint8Array): { width: number; height: number; rgba: Uint8Array } {
  const hdr = parsePngHeader(pngBytes);
  if (hdr.bitDepth !== 8 || (hdr.colorType !== 6 && hdr.colorType !== 2)) {
    throw new Error(
      `Unsupported PNG pixel layout for built-in DDS packaging (bitDepth=${hdr.bitDepth}, colorType=${hdr.colorType}). Use external texconv for exotic formats.`
    );
  }

  const view = new DataView(pngBytes.buffer, pngBytes.byteOffset, pngBytes.byteLength);
  let pos = 8;
  const idatChunks: Uint8Array[] = [];

  while (pos + 8 <= pngBytes.byteLength) {
    const len = view.getUint32(pos, false);
    const type = String.fromCharCode(
      pngBytes[pos + 4] ?? 0,
      pngBytes[pos + 5] ?? 0,
      pngBytes[pos + 6] ?? 0,
      pngBytes[pos + 7] ?? 0
    );
    const dataStart = pos + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > pngBytes.byteLength) break;

    if (type === "IDAT") {
      idatChunks.push(pngBytes.subarray(dataStart, dataEnd));
    } else if (type === "IEND") {
      break;
    }
    pos = dataEnd + 4;
  }

  const totalIdat = idatChunks.reduce((acc, c) => acc + c.byteLength, 0);
  const merged = new Uint8Array(totalIdat);
  let offset = 0;
  for (const chunk of idatChunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const raw = unzlibSync(merged);
  const bpp = hdr.colorType === 6 ? 4 : 3;
  const stride = hdr.width * bpp;
  const rgba = new Uint8Array(hdr.width * hdr.height * 4);

  const paeth = (a: number, b: number, c: number) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    if (pa <= pb && pa <= pc) return a;
    if (pb <= pc) return b;
    return c;
  };

  const prevRow = new Uint8Array(stride);
  const currRow = new Uint8Array(stride);

  for (let y = 0; y < hdr.height; y++) {
    const rowStart = y * (1 + stride);
    const filter = raw[rowStart] ?? 0;
    for (let i = 0; i < stride; i++) {
      const x = raw[rowStart + 1 + i] ?? 0;
      const a = i >= bpp ? (currRow[i - bpp] ?? 0) : 0;
      const b = prevRow[i] ?? 0;
      const c = i >= bpp ? (prevRow[i - bpp] ?? 0) : 0;

      let recon = x;
      if (filter === 1) recon = (x + a) & 0xff;
      else if (filter === 2) recon = (x + b) & 0xff;
      else if (filter === 3) recon = (x + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) recon = (x + paeth(a, b, c)) & 0xff;

      currRow[i] = recon;
    }

    for (let x = 0; x < hdr.width; x++) {
      const dstIdx = (y * hdr.width + x) * 4;
      const srcIdx = x * bpp;
      rgba[dstIdx] = currRow[srcIdx] ?? 0;
      rgba[dstIdx + 1] = currRow[srcIdx + 1] ?? 0;
      rgba[dstIdx + 2] = currRow[srcIdx + 2] ?? 0;
      rgba[dstIdx + 3] = bpp === 4 ? (currRow[srcIdx + 3] ?? 255) : 255;
    }

    prevRow.set(currRow);
  }

  return { width: hdr.width, height: hdr.height, rgba };
}

export function encodePngToRgbaDds(pngBytes: Uint8Array, format: "RGBA8_SRGB" = "RGBA8_SRGB"): Uint8Array {
  const { width, height, rgba } = decodePngToRgba(pngBytes);
  const header = buildDdsDx10Header(width, height, format, 1);
  const out = new Uint8Array(header.byteLength + rgba.byteLength);
  out.set(header, 0);
  out.set(rgba, header.byteLength);
  return out;
}
