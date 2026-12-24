import type { BlendMode, RecipeDocument, RecipeLayer, TextureResolution, UvZone } from "../../../core/schema/types.js";
import {
  computeLayerPlacements,
  REFERENCE_UV_ZONES,
  type LayerDrawPlacement,
  type UvZoneRect,
} from "./uvZones.js";

export interface BakeOptions {
  showUvOverlay?: boolean;
  showBleedMargin?: boolean;
  showUvHeatmap?: boolean;
  selectedLayerId?: string | null;
  zones?: Record<UvZone, UvZoneRect>;
  uvWireframeImage?: CanvasImageSource | null;
  uvWireframeOpacity?: number;
  uvHeatmapImage?: CanvasImageSource | null;
  skipBackground?: boolean;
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
  if (!options.skipBackground) {
    ctx.fillStyle = recipe.canvas.background_color;
    ctx.fillRect(0, 0, w, h);
  }

  // Optional local UV wireframe/reference image underneath layers (editor only, off during final bake)
  if (options.uvWireframeImage && options.showUvOverlay) {
    ctx.save();
    ctx.globalAlpha = options.uvWireframeOpacity ?? 0.45;
    ctx.drawImage(options.uvWireframeImage, 0, 0, w, h);
    ctx.restore();
  }

  // Render layers in bottom-to-top order
  for (const layer of recipe.layers) {
    if (!layer.visible) continue;
    const img = layer.asset_ref ? imagesByAssetRef.get(layer.asset_ref) : undefined;
    const placements = computeLayerPlacements(layer, activeZones);
    for (const p of placements) {
      drawPlacement(ctx, layer, p, img, w, h);
    }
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
