import { PngHeaderInfo } from "./types.js";

const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Parses a PNG buffer's signature and IHDR chunk to extract exact pixel dimensions.
 * Pure byte-level parser usable in both Node.js and browser environments.
 */
export function parsePngHeader(bytes: Uint8Array): PngHeaderInfo {
  if (bytes.byteLength < 24) {
    throw new Error(`Invalid PNG: buffer too short (${bytes.byteLength} bytes)`);
  }

  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) {
      throw new Error("Invalid PNG: missing standard 8-byte PNG signature");
    }
  }

  const chunkType = String.fromCharCode(
    bytes[12] ?? 0,
    bytes[13] ?? 0,
    bytes[14] ?? 0,
    bytes[15] ?? 0
  );
  if (chunkType !== "IHDR") {
    throw new Error(`Invalid PNG: expected IHDR as first chunk, found '${chunkType}'`);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  const bitDepth = bytes[24] ?? 0;
  const colorType = bytes[25] ?? 0;

  if (width === 0 || height === 0) {
    throw new Error(`Invalid PNG: non-positive dimensions (${width}x${height})`);
  }

  return { width, height, bitDepth, colorType };
}
