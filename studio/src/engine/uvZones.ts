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
  const primary: LayerDrawPlacement = {
    x: layer.transform.x,
    y: layer.transform.y,
    scaleX: layer.transform.scale_x,
    scaleY: layer.transform.scale_y,
    rotationDeg: layer.transform.rotation_deg,
    flipX: false,
    flipY: false,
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

  const mirrored: LayerDrawPlacement = {
    x: Math.min(1, Math.max(0, dstZone.x + mirroredRelX * dstZone.width)),
    y: Math.min(1, Math.max(0, dstZone.y + mirroredRelY * dstZone.height)),
    scaleX: layer.transform.scale_x * (dstZone.width / Math.max(1e-6, srcZone.width)),
    scaleY: layer.transform.scale_y * (dstZone.height / Math.max(1e-6, srcZone.height)),
    rotationDeg: -layer.transform.rotation_deg,
    flipX: layer.mirror.axis === "horizontal",
    flipY: layer.mirror.axis === "vertical",
    zone: targetZoneId,
  };

  return [primary, mirrored];
}
