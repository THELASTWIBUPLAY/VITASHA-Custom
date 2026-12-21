import { encodeRgbaPng } from "../../../core/schema/pngEncoder.js";
import type { UvZoneRect } from "./uvZones.js";

/**
 * Generates a deterministic grayscale/RGBA PNG mask for a UV zone + bleed margin.
 * White (255,255,255,255) marks the editable UV island; black (0,0,0,255) protects outside areas.
 */
export function generateZoneMaskPng(
  zone: UvZoneRect,
  bleedMargin = 0.015,
  size = 256
): Uint8Array {
  const w = Math.max(32, Math.min(2048, Math.round(size)));
  const h = w;
  const rgba = new Uint8Array(w * h * 4);

  const x0 = Math.max(0, Math.floor((zone.x - bleedMargin) * w));
  const y0 = Math.max(0, Math.floor((zone.y - bleedMargin) * h));
  const x1 = Math.min(w, Math.ceil((zone.x + zone.width + bleedMargin) * w));
  const y1 = Math.min(h, Math.ceil((zone.y + zone.height + bleedMargin) * h));

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const inside = x >= x0 && x < x1 && y >= y0 && y < y1;
      const v = inside ? 255 : 0;
      rgba[idx] = v;
      rgba[idx + 1] = v;
      rgba[idx + 2] = v;
      rgba[idx + 3] = 255;
    }
  }

  return encodeRgbaPng(w, h, rgba);
}
