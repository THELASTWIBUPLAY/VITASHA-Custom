import type { RecipeLayer, UvZone } from "../../../core/schema/types.js";

export interface UvZoneRect {
  id: UvZone;
  label: string;
  /** Normalized top-left X (0..1) */
  x: number;
  /** Normalized top-left Y (0..1) */
  y: number;
  /** Normalized width (0..1) */
  width: number;
  /** Normalized height (0..1) */
  height: number;
  color: string;
  /** Optional clockwise rotation in degrees (0, 90, 180, -90/270) for planar 3D UV projection */
  rotation_deg?: number;
  flip_x?: boolean;
  flip_y?: boolean;
}

export const REFERENCE_UV_ZONES: Record<UvZone, UvZoneRect> = {
  body_left: { id: "body_left", label: "Body Left", x: 0.04, y: 0.06, width: 0.44, height: 0.28, color: "#38bdf8" },
  body_right: { id: "body_right", label: "Body Right", x: 0.52, y: 0.06, width: 0.44, height: 0.28, color: "#f472b6" },
  hood: { id: "hood", label: "Hood", x: 0.06, y: 0.38, width: 0.38, height: 0.26, color: "#a78bfa" },
  roof: { id: "roof", label: "Roof", x: 0.48, y: 0.38, width: 0.26, height: 0.26, color: "#34d399" },
  trunk: { id: "trunk", label: "Trunk", x: 0.77, y: 0.38, width: 0.18, height: 0.26, color: "#fbbf24" },
  front_bumper: { id: "front_bumper", label: "Front Bumper", x: 0.06, y: 0.68, width: 0.38, height: 0.14, color: "#fb7185" },
  rear_bumper: { id: "rear_bumper", label: "Rear Bumper", x: 0.48, y: 0.68, width: 0.38, height: 0.14, color: "#60a5fa" },
  spoiler: { id: "spoiler", label: "Spoiler", x: 0.06, y: 0.85, width: 0.8, height: 0.1, color: "#c084fc" },
  full_uv: { id: "full_uv", label: "Full UV Canvas", x: 0.0, y: 0.0, width: 1.0, height: 1.0, color: "#94a3b8" },
};

export interface LayerDrawPlacement {
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  rotationDeg: number;
  flipX: boolean;
  flipY: boolean;
  zone: UvZone;
}

export function getSymmetricPartnerZone(zone: UvZone): UvZone {
  if (zone === "body_left") return "body_right";
  if (zone === "body_right") return "body_left";
  return zone;
}

/**
 * Computes primary and optional mirrored placement in normalized 0..1 coordinates.
 * Handles symmetric mirroring across body_left <-> body_right as well as intra-zone mirroring.
 */
export function computeLayerPlacements(
  layer: RecipeLayer,
  zones: Record<UvZone, UvZoneRect> = REFERENCE_UV_ZONES
): LayerDrawPlacement[] {
  const baseFlipX = Boolean(layer.transform.flip_x);
  const baseFlipY = Boolean(layer.transform.flip_y);

  const primary: LayerDrawPlacement = {
    x: layer.transform.x,
    y: layer.transform.y,
    scaleX: layer.transform.scale_x,
    scaleY: layer.transform.scale_y,
    rotationDeg: layer.transform.rotation_deg,
    flipX: baseFlipX,
    flipY: baseFlipY,
    zone: layer.uv_zone,
  };

  if (!layer.mirror.enabled) {
    return [primary];
  }

  const srcZone = zones[layer.uv_zone];
  const targetZoneId = layer.mirror.target_zone ?? getSymmetricPartnerZone(layer.uv_zone);
  const dstZone = zones[targetZoneId];

  const relX = (layer.transform.x - srcZone.x) / Math.max(1e-6, srcZone.width);
  const relY = (layer.transform.y - srcZone.y) / Math.max(1e-6, srcZone.height);

  const mirroredRelX = layer.mirror.axis === "horizontal" ? 1 - relX : relX;
  const mirroredRelY = layer.mirror.axis === "vertical" ? 1 - relY : relY;

  const isoScale = Math.min(
    dstZone.width / Math.max(1e-6, srcZone.width),
    dstZone.height / Math.max(1e-6, srcZone.height)
  );
  const mirrored: LayerDrawPlacement = {
    x: Math.min(1, Math.max(0, dstZone.x + mirroredRelX * dstZone.width)),
    y: Math.min(1, Math.max(0, dstZone.y + mirroredRelY * dstZone.height)),
    scaleX: layer.transform.scale_x * isoScale,
    scaleY: layer.transform.scale_y * isoScale,
    rotationDeg: -layer.transform.rotation_deg,
    flipX: layer.mirror.axis === "horizontal" ? !baseFlipX : baseFlipX,
    flipY: layer.mirror.axis === "vertical" ? !baseFlipY : baseFlipY,
    zone: targetZoneId,
  };

  return [primary, mirrored];
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/**
 * Computes centered position and aspect-preserving scale inside a target UV zone.
 */
export function fitTransformInZone(
  zone: UvZoneRect,
  imageAspect?: number,
  fillRatio = 0.85
): { x: number; y: number; scale_x: number; scale_y: number } {
  const maxW = Math.max(0.02, zone.width * fillRatio);
  const maxH = Math.max(0.02, zone.height * fillRatio);
  let scaleX = maxW;
  let scaleY = maxH;

  if (imageAspect && Number.isFinite(imageAspect) && imageAspect > 0) {
    scaleY = scaleX / imageAspect;
    if (scaleY > maxH) {
      scaleY = maxH;
      scaleX = scaleY * imageAspect;
    }
  }

  return {
    x: Number(clamp(zone.x + zone.width / 2, 0, 1).toFixed(4)),
    y: Number(clamp(zone.y + zone.height / 2, 0, 1).toFixed(4)),
    scale_x: Number(clamp(scaleX, 0.02, 1).toFixed(4)),
    scale_y: Number(clamp(scaleY, 0.02, 1).toFixed(4)),
  };
}

/**
 * Moves a layer to a new UV zone, relocating its center and preventing zone overflow.
 */
export function moveLayerToZone(
  layer: RecipeLayer,
  nextZoneId: UvZone,
  zones: Record<UvZone, UvZoneRect>
): RecipeLayer {
  const dst = zones[nextZoneId];
  let scaleX = layer.transform.scale_x;
  let scaleY = layer.transform.scale_y;

  if (nextZoneId !== "full_uv" && dst.width > 0 && dst.height > 0) {
    const shrink = Math.min(
      1,
      (dst.width * 0.92) / Math.max(0.001, scaleX),
      (dst.height * 0.92) / Math.max(0.001, scaleY)
    );
    if (shrink < 1) {
      scaleX = Number(clamp(scaleX * shrink, 0.02, 1).toFixed(4));
      scaleY = Number(clamp(scaleY * shrink, 0.02, 1).toFixed(4));
    }
  }

  const nextMirror = layer.mirror.enabled
    ? { ...layer.mirror, target_zone: getSymmetricPartnerZone(nextZoneId) }
    : layer.mirror;

  return {
    ...layer,
    uv_zone: nextZoneId,
    transform: {
      ...layer.transform,
      x: Number(clamp(dst.x + dst.width / 2, 0, 1).toFixed(4)),
      y: Number(clamp(dst.y + dst.height / 2, 0, 1).toFixed(4)),
      scale_x: scaleX,
      scale_y: scaleY,
    },
    mirror: nextMirror,
  };
}

/**
 * Remaps existing layers when loading a new uv_zones.json so each layer moves into its new rect.
 */
export function remapLayerBetweenZones(
  layer: RecipeLayer,
  prevZones: Record<UvZone, UvZoneRect>,
  nextZones: Record<UvZone, UvZoneRect>
): RecipeLayer {
  if (layer.uv_zone === "full_uv") {
    return layer;
  }
  const src = prevZones[layer.uv_zone];
  const dst = nextZones[layer.uv_zone];
  const relX = clamp((layer.transform.x - src.x) / Math.max(1e-5, src.width), 0.1, 0.9);
  const relY = clamp((layer.transform.y - src.y) / Math.max(1e-5, src.height), 0.1, 0.9);
  const isoRatio = Math.min(
    dst.width / Math.max(1e-5, src.width),
    dst.height / Math.max(1e-5, src.height)
  );

  return {
    ...layer,
    transform: {
      ...layer.transform,
      x: Number(clamp(dst.x + relX * dst.width, 0, 1).toFixed(4)),
      y: Number(clamp(dst.y + relY * dst.height, 0, 1).toFixed(4)),
      scale_x: Number(clamp(layer.transform.scale_x * isoRatio, 0.02, 1).toFixed(4)),
      scale_y: Number(clamp(layer.transform.scale_y * isoRatio, 0.02, 1).toFixed(4)),
    },
  };
}

/**
 * Fits all unlocked panel layers cleanly inside their active UV zones (or fallback available zone).
 */
export function fitAllLayersToZones(
  layers: RecipeLayer[],
  zones: Record<UvZone, UvZoneRect>,
  getAspect?: (assetRef: string | null) => number | undefined,
  availableZoneIds?: UvZone[]
): RecipeLayer[] {
  const fallbackZoneId: UvZone =
    availableZoneIds?.find((id) => id !== "full_uv") ?? "body_left";

  return layers.map((layer) => {
    if (layer.locked || layer.uv_zone === "full_uv") {
      return layer;
    }
    const targetZoneId =
      availableZoneIds && availableZoneIds.length > 0 && !availableZoneIds.includes(layer.uv_zone)
        ? fallbackZoneId
        : layer.uv_zone;
    const dst = zones[targetZoneId] ?? zones.full_uv;
    const aspect = getAspect ? getAspect(layer.asset_ref) : undefined;
    const fit = fitTransformInZone(dst, aspect, 0.82);
    return {
      ...layer,
      uv_zone: targetZoneId,
      transform: {
        ...layer.transform,
        ...fit,
      },
      mirror: layer.mirror.enabled
        ? { ...layer.mirror, target_zone: getSymmetricPartnerZone(targetZoneId) }
        : layer.mirror,
    };
  });
}
