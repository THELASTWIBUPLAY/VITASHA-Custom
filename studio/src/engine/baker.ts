import type { BlendMode, RecipeDocument, RecipeLayer, TextureResolution, UvZone } from "../../../core/schema/types.js";
import {
  computeLayerPlacements,
  REFERENCE_UV_ZONES,
  type LayerDrawPlacement,
  type UvZoneRect,
} from "./uvZones.js";

export const PANEL_RGB_PALETTE: Record<Exclude<UvZone, "full_uv">, [number, number, number]> = {
  hood: [167, 139, 250],
  roof: [52, 211, 153],
  trunk: [251, 191, 36],
  body_left: [56, 189, 248],
  body_right: [244, 114, 182],
  front_bumper: [251, 113, 133],
  rear_bumper: [96, 165, 250],
  spoiler: [20, 184, 166],
};

export interface BakeOptions {
  showUvOverlay?: boolean;
  showBleedMargin?: boolean;
  showUvHeatmap?: boolean;
  selectedLayerId?: string | null;
  zones?: Record<UvZone, UvZoneRect>;
  panelClipMasks?: Map<UvZone, CanvasImageSource>;
  uvWireframeImage?: CanvasImageSource | null;
  uvWireframeOpacity?: number;
  uvHeatmapImage?: CanvasImageSource | null;
  skipBackground?: boolean;
  maskPreview?: boolean;
  maskCutoff?: number;
}

/**
 * Classifies an RGBA heatmap buffer (color-coded by panel) into per-panel alpha masks (Uint8ClampedArray RGBA).
 */
export function buildPanelMaskMapFromRgba(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number
): Map<UvZone, Uint8ClampedArray> {
  const masks = new Map<UvZone, Uint8ClampedArray>();
  const zoneEntries = Object.entries(PANEL_RGB_PALETTE) as Array<
    [Exclude<UvZone, "full_uv">, [number, number, number]]
  >;
  const pixelCount = width * height;
  for (const [zone] of zoneEntries) {
    masks.set(zone, new Uint8ClampedArray(pixelCount * 4));
  }

  for (let i = 0; i < pixelCount; i++) {
    const off = i * 4;
    const a = rgba[off + 3] ?? 0;
    if (a < 24) continue;
    const r = rgba[off] ?? 0;
    const g = rgba[off + 1] ?? 0;
    const b = rgba[off + 2] ?? 0;

    let bestZone: Exclude<UvZone, "full_uv"> | null = null;
    let bestDist = 85 * 85 * 3;
    for (const [zone, [pr, pg, pb]] of zoneEntries) {
      const dr = r - pr;
      const dg = g - pg;
      const db = b - pb;
      const d = dr * dr + dg * dg + db * db;
      if (d < bestDist) {
        bestDist = d;
        bestZone = zone;
      }
    }
    if (bestZone) {
      const buf = masks.get(bestZone)!;
      buf[off] = 255;
      buf[off + 1] = 255;
      buf[off + 2] = 255;
      buf[off + 3] = 255;
    }
  }
  return masks;
}

/**
 * Builds cached per-panel HTMLCanvasElement cutout masks from an extracted heatmap.png image.
 */
export function buildPanelClipCanvasesFromHeatmap(
  heatmapImage: CanvasImageSource,
  size = 512
): Map<UvZone, HTMLCanvasElement> {
  const result = new Map<UvZone, HTMLCanvasElement>();
  if (typeof document === "undefined") return result;

  const srcCanvas = document.createElement("canvas");
  srcCanvas.width = size;
  srcCanvas.height = size;
  const sctx = srcCanvas.getContext("2d");
  if (!sctx) return result;
  sctx.drawImage(heatmapImage, 0, 0, size, size);
  const srcData = sctx.getImageData(0, 0, size, size);
  const rawMasks = buildPanelMaskMapFromRgba(srcData.data, size, size);

  for (const [zone, rgba] of rawMasks.entries()) {
    let hasPixels = false;
    for (let i = 3; i < rgba.length; i += 4) {
      if ((rgba[i] ?? 0) > 0) {
        hasPixels = true;
        break;
      }
    }
    if (!hasPixels) continue;

    const zCanvas = document.createElement("canvas");
    zCanvas.width = size;
    zCanvas.height = size;
    const zctx = zCanvas.getContext("2d");
    if (!zctx) continue;
    const imgData = zctx.createImageData(size, size);
    imgData.data.set(rgba);
    zctx.putImageData(imgData, 0, 0);
    result.set(zone, zCanvas);
  }
  return result;
}

/**
 * Resolves which UV panel zone sits at a normalized [0..1] UV coordinate (prefers smallest containing rect).
 */
export function findPanelZoneAtUv(
  u: number,
  v: number,
  zones: Record<UvZone, UvZoneRect> = REFERENCE_UV_ZONES,
  heatmapSampleRgba?: [number, number, number, number] | null
): UvZone | null {
  if (heatmapSampleRgba && heatmapSampleRgba[3] >= 24) {
    const [r, g, b] = heatmapSampleRgba;
    let bestZone: Exclude<UvZone, "full_uv"> | null = null;
    let bestDist = 75 * 75 * 3;
    for (const [zone, [pr, pg, pb]] of Object.entries(PANEL_RGB_PALETTE) as Array<
      [Exclude<UvZone, "full_uv">, [number, number, number]]
    >) {
      const d = (r - pr) ** 2 + (g - pg) ** 2 + (b - pb) ** 2;
      if (d < bestDist) {
        bestDist = d;
        bestZone = zone;
      }
    }
    if (bestZone) return bestZone;
  }

  let best: UvZone | null = null;
  let bestArea = Number.POSITIVE_INFINITY;
  for (const zone of Object.values(zones)) {
    if (zone.id === "full_uv") continue;
    if (u >= zone.x && u <= zone.x + zone.width && v >= zone.y && v <= zone.y + zone.height) {
      const area = zone.width * zone.height;
      if (area < bestArea) {
        bestArea = area;
        best = zone.id;
      }
    }
  }
  return best;
}

export function parseHexColorRgba(hex: string): [number, number, number, number] {
  const clean = hex.trim().replace(/^#/, "");
  if (clean.length === 6 || clean.length === 8) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    const a = clean.length === 8 ? parseInt(clean.slice(6, 8), 16) : 255;
    if ([r, g, b, a].every((n) => Number.isFinite(n))) {
      return [r, g, b, a];
    }
  }
  return [22, 25, 37, 255];
}

/**
 * Dilates opaque RGB colors outward into nearby transparent pixels (edge bleed)
 * so mipmapping and bilinear texture filtering never pull dark/colored background halos
 * across semi-transparent decal edges in-game.
 */
export function dilateTransparentRgbEdges(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  radiusPx: number
): void {
  const passes = Math.min(8, Math.max(0, Math.round(radiusPx)));
  if (passes === 0 || width <= 0 || height <= 0) return;

  const total = width * height;
  const filled = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    if ((rgba[i * 4 + 3] ?? 0) > 12) {
      filled[i] = 1;
    }
  }

  for (let pass = 0; pass < passes; pass++) {
    const newlyFilled: Array<[number, number, number, number]> = [];
    for (let y = 0; y < height; y++) {
      const rowOff = y * width;
      for (let x = 0; x < width; x++) {
        const pos = rowOff + x;
        if (filled[pos]) continue;

        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        let count = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= height) continue;
          const nRow = ny * width;
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = x + dx;
            if (nx < 0 || nx >= width) continue;
            const nPos = nRow + nx;
            if (!filled[nPos]) continue;
            const nOff = nPos * 4;
            sumR += rgba[nOff] ?? 0;
            sumG += rgba[nOff + 1] ?? 0;
            sumB += rgba[nOff + 2] ?? 0;
            count++;
          }
        }
        if (count > 0) {
          newlyFilled.push([
            pos,
            Math.round(sumR / count),
            Math.round(sumG / count),
            Math.round(sumB / count),
          ]);
        }
      }
    }
    if (newlyFilled.length === 0) break;
    for (const [pos, r, g, b] of newlyFilled) {
      const off = pos * 4;
      rgba[off] = r;
      rgba[off + 1] = g;
      rgba[off + 2] = b;
      filled[pos] = 1;
    }
  }
}

/**
 * Given transparent decal-only RGBA bytes, computes:
 * - cleaned grayscale cutout mask RGBA (0 = in-game paint shows through, 255 = opaque decal)
 * - anti-fringed diffuse RGBA (RGB edge dilation + paint fill outside the dilated collar)
 */
export function finalizeCutoutMaskAndDiffuse(
  layerRgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  options: {
    maskCutoff?: number;
    edgeBleedPx?: number;
    paintBgHex?: string;
    fillTransparentPaint?: boolean;
    preserveAlpha?: boolean;
  } = {}
): {
  diffuseRgba: Uint8ClampedArray;
  maskRgba: Uint8ClampedArray;
  decalPixelCount: number;
  totalPixels: number;
} {
  const cutoff = Math.min(254, Math.max(0, Math.round(options.maskCutoff ?? 12)));
  const edgeBleedPx = options.edgeBleedPx ?? 3;
  const preserveAlpha = options.preserveAlpha ?? false;
  const fillTransparentPaint = preserveAlpha ? false : (options.fillTransparentPaint ?? true);
  const [bgR, bgG, bgB] = parseHexColorRgba(options.paintBgHex ?? "#161925ff");

  const totalPixels = width * height;
  const diffuseRgba = new Uint8ClampedArray(layerRgba.length);
  diffuseRgba.set(layerRgba);

  const maskRgba = new Uint8ClampedArray(totalPixels * 4);
  let decalPixelCount = 0;

  // Threshold faint semi-transparent dust below cutoff before dilating clean edges
  for (let i = 0; i < totalPixels; i++) {
    const off = i * 4;
    const rawA = diffuseRgba[off + 3] ?? 0;
    const cleanA = rawA <= cutoff ? 0 : rawA;
    diffuseRgba[off + 3] = cleanA;

    maskRgba[off] = cleanA;
    maskRgba[off + 1] = cleanA;
    maskRgba[off + 2] = cleanA;
    maskRgba[off + 3] = 255;
    if (cleanA > 0) decalPixelCount++;
  }

  // Dilate decal RGB outward before flattening alpha so mipmaps have zero background halo
  dilateTransparentRgbEdges(diffuseRgba, width, height, edgeBleedPx);

  for (let i = 0; i < totalPixels; i++) {
    const off = i * 4;
    const hasRgb = (diffuseRgba[off + 3] ?? 0) > 0;
    if (!hasRgb) {
      const dilatedAlready =
        edgeBleedPx > 0 &&
        ((diffuseRgba[off] ?? 0) !== (layerRgba[off] ?? 0) ||
          (diffuseRgba[off + 1] ?? 0) !== (layerRgba[off + 1] ?? 0) ||
          (diffuseRgba[off + 2] ?? 0) !== (layerRgba[off + 2] ?? 0));
      if (!dilatedAlready && fillTransparentPaint) {
        diffuseRgba[off] = bgR;
        diffuseRgba[off + 1] = bgG;
        diffuseRgba[off + 2] = bgB;
      } else if (!dilatedAlready && preserveAlpha) {
        diffuseRgba[off] = 0;
        diffuseRgba[off + 1] = 0;
        diffuseRgba[off + 2] = 0;
      }
    }
    if (!preserveAlpha) {
      diffuseRgba[off + 3] = 255;
    }
  }

  return { diffuseRgba, maskRgba, decalPixelCount, totalPixels };
}

export function mapBlendMode(mode: BlendMode): GlobalCompositeOperation {
  switch (mode) {
    case "normal":
      return "source-over";
    case "multiply":
      return "multiply";
    case "screen":
      return "screen";
    case "overlay":
      return "overlay";
    case "soft_light":
      return "soft-light";
    case "darken":
      return "darken";
    case "lighten":
      return "lighten";
  }
}

function drawPlacement(
  ctx: CanvasRenderingContext2D,
  layer: RecipeLayer,
  placement: LayerDrawPlacement,
  img: CanvasImageSource | undefined,
  width: number,
  height: number
) {
  const cx = placement.x * width;
  const cy = placement.y * height;
  const drawW = placement.scaleX * width;
  const drawH = placement.scaleY * height;

  ctx.save();
  ctx.globalAlpha = layer.blend.opacity;
  ctx.globalCompositeOperation = mapBlendMode(layer.blend.mode);
  ctx.translate(cx, cy);
  ctx.rotate((placement.rotationDeg * Math.PI) / 180);
  ctx.scale(placement.flipX ? -1 : 1, placement.flipY ? -1 : 1);

  if (layer.type === "fill") {
    ctx.fillStyle = layer.fill_color ?? "#ec4899";
    ctx.fillRect(-drawW / 2, -drawH / 2, drawW, drawH);
  } else if (img) {
    ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
  } else {
    ctx.fillStyle = "rgba(236, 72, 153, 0.35)";
    ctx.strokeStyle = "#f472b6";
    ctx.lineWidth = Math.max(2, width * 0.002);
    ctx.fillRect(-drawW / 2, -drawH / 2, drawW, drawH);
    ctx.strokeRect(-drawW / 2, -drawH / 2, drawW, drawH);
  }
  ctx.restore();
}

/**
 * Renders the normalized recipe onto a 2D canvas at any target resolution (2048x2048, 4096x4096, etc.),
 * applying bleed margin padding around UV zones and symmetric mirroring.
 */
export function renderRecipeTo2dCanvas(
  canvas: HTMLCanvasElement,
  recipe: RecipeDocument,
  imagesByAssetRef: Map<string, CanvasImageSource>,
  resolution: TextureResolution,
  options: BakeOptions = {}
): void {
  if (canvas.width !== resolution.width) canvas.width = resolution.width;
  if (canvas.height !== resolution.height) canvas.height = resolution.height;

  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const w = resolution.width;
  const h = resolution.height;
  const activeZones = options.zones ?? REFERENCE_UV_ZONES;
  ctx.clearRect(0, 0, w, h);

  // Base canvas background
  if (!options.skipBackground && !options.maskPreview) {
    ctx.fillStyle = recipe.canvas.background_color;
    ctx.fillRect(0, 0, w, h);
  }

  // Optional local UV wireframe/reference image underneath layers (editor only, off during final bake)
  if (options.uvWireframeImage && options.showUvOverlay && !options.maskPreview) {
    ctx.save();
    ctx.globalAlpha = options.uvWireframeOpacity ?? 0.45;
    ctx.drawImage(options.uvWireframeImage, 0, 0, w, h);
    ctx.restore();
  }

  // Render layers in bottom-to-top order
  const scratchCanvas =
    typeof document !== "undefined" ? document.createElement("canvas") : null;
  if (scratchCanvas) {
    scratchCanvas.width = w;
    scratchCanvas.height = h;
  }
  const scratchCtx = scratchCanvas ? scratchCanvas.getContext("2d") : null;

  for (const layer of recipe.layers) {
    if (!layer.visible) continue;
    const img = layer.asset_ref ? imagesByAssetRef.get(layer.asset_ref) : undefined;
    const placements = computeLayerPlacements(layer, activeZones);
    for (const p of placements) {
      if (layer.clip_to_zone && p.zone !== "full_uv") {
        const maskImg = options.panelClipMasks?.get(p.zone);
        if (maskImg && scratchCanvas && scratchCtx) {
          scratchCtx.clearRect(0, 0, w, h);
          drawPlacement(scratchCtx, { ...layer, blend: { ...layer.blend, mode: "normal" } }, p, img, w, h);
          scratchCtx.save();
          scratchCtx.globalCompositeOperation = "destination-in";
          scratchCtx.drawImage(maskImg, 0, 0, w, h);
          scratchCtx.restore();

          ctx.save();
          ctx.globalCompositeOperation = mapBlendMode(layer.blend.mode);
          ctx.drawImage(scratchCanvas, 0, 0, w, h);
          ctx.restore();
          continue;
        }
        const clipZone = activeZones[p.zone];
        if (clipZone) {
          const pad = recipe.canvas.bleed_margin * 0.5;
          const cx0 = Math.max(0, (clipZone.x - pad) * w);
          const cy0 = Math.max(0, (clipZone.y - pad) * h);
          const cw = Math.min(w - cx0, (clipZone.width + pad * 2) * w);
          const ch = Math.min(h - cy0, (clipZone.height + pad * 2) * h);
          ctx.save();
          ctx.beginPath();
          ctx.rect(cx0, cy0, cw, ch);
          ctx.clip();
          drawPlacement(ctx, layer, p, img, w, h);
          ctx.restore();
          continue;
        }
      }
      drawPlacement(ctx, layer, p, img, w, h);
    }
  }

  if (options.maskPreview) {
    const imgData = ctx.getImageData(0, 0, w, h);
    const { maskRgba } = finalizeCutoutMaskAndDiffuse(imgData.data, w, h, {
      maskCutoff: options.maskCutoff ?? 12,
      edgeBleedPx: 0,
      fillTransparentPaint: false,
    });
    imgData.data.set(maskRgba);
    ctx.putImageData(imgData, 0, 0);
  }

  // Optional UV & Bleed Margin overlay (editor/3D seam check only, off during final bake)
  if (options.uvHeatmapImage && options.showUvHeatmap) {
    ctx.save();
    ctx.globalAlpha = 0.65;
    ctx.drawImage(options.uvHeatmapImage, 0, 0, w, h);
    ctx.restore();
  }

  if (options.showUvOverlay || options.showBleedMargin) {
    const bleed = recipe.canvas.bleed_margin;
    for (const zone of Object.values(activeZones)) {
      if (zone.id === "full_uv") continue;
      const zx = zone.x * w;
      const zy = zone.y * h;
      const zw = zone.width * w;
      const zh = zone.height * h;

      if (options.showBleedMargin && bleed > 0) {
        const bx = Math.max(0, (zone.x - bleed) * w);
        const by = Math.max(0, (zone.y - bleed) * h);
        const bw = Math.min(w - bx, (zone.width + bleed * 2) * w);
        const bh = Math.min(h - by, (zone.height + bleed * 2) * h);
        ctx.save();
        ctx.strokeStyle = "rgba(250, 204, 21, 0.7)";
        ctx.setLineDash([Math.max(6, w * 0.005), Math.max(4, w * 0.004)]);
        ctx.lineWidth = Math.max(1.5, w * 0.0015);
        ctx.strokeRect(bx, by, bw, bh);
        ctx.restore();
      }

      if (options.showUvOverlay) {
        ctx.save();
        ctx.strokeStyle = zone.color;
        ctx.lineWidth = Math.max(2, w * 0.002);
        ctx.strokeRect(zx, zy, zw, zh);
        ctx.fillStyle = zone.color;
        ctx.font = `bold ${Math.max(12, Math.round(w * 0.014))}px monospace`;
        ctx.fillText(zone.label.toUpperCase(), zx + w * 0.006, zy + h * 0.018);
        ctx.restore();
      }
    }
  }

  // Selection bounding box highlight in editor
  if (options.selectedLayerId) {
    const selected = recipe.layers.find((l) => l.id === options.selectedLayerId);
    if (selected) {
      const [primary] = computeLayerPlacements(selected, activeZones);
      if (primary) {
        ctx.save();
        ctx.translate(primary.x * w, primary.y * h);
        ctx.rotate((primary.rotationDeg * Math.PI) / 180);
        const sw = primary.scaleX * w;
        const sh = primary.scaleY * h;
        ctx.strokeStyle = "#38bdf8";
        ctx.lineWidth = Math.max(2, w * 0.0025);
        ctx.setLineDash([8, 4]);
        ctx.strokeRect(-sw / 2, -sh / 2, sw, sh);
        ctx.restore();
      }
    }
  }
}

export async function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error("Canvas PNG encoding returned null blob"));
    }, "image/png");
  });
  return new Uint8Array(await blob.arrayBuffer());
}
