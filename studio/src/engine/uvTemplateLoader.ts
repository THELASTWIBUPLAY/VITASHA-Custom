import { SUPPORTED_UV_ZONES, type UvZone } from "../../../core/schema/types.js";
import { REFERENCE_UV_ZONES, type UvZoneRect } from "./uvZones.js";

export interface ParsedUvZonesResult {
  vehicleId?: string;
  uvTemplateVersion?: string;
  zones: Record<UvZone, UvZoneRect>;
  loadedZoneCount: number;
}

interface RawZoneEntry {
  x?: unknown;
  y?: unknown;
  width?: unknown;
  height?: unknown;
  color?: unknown;
  label?: unknown;
}

/**
 * Parses a user-supplied uv_zones.json file (matching samples/reference-vehicle-uv/uv_zones.json)
 * and merges validated normalized (0.0..1.0) rects onto REFERENCE_UV_ZONES.
 */
export function parseUvZonesConfig(payload: unknown): ParsedUvZonesResult {
  if (!payload || typeof payload !== "object") {
    throw new Error("Invalid uv_zones.json: expected JSON object.");
  }

  const obj = payload as Record<string, unknown>;
  const rawZones = obj.zones;
  if (!rawZones || typeof rawZones !== "object") {
    throw new Error("Invalid uv_zones.json: missing 'zones' object.");
  }

  const merged: Record<UvZone, UvZoneRect> = { ...REFERENCE_UV_ZONES };
  let loadedZoneCount = 0;

  for (const [key, value] of Object.entries(rawZones as Record<string, unknown>)) {
    if (!SUPPORTED_UV_ZONES.includes(key as UvZone)) {
      continue;
    }
    const zoneId = key as UvZone;
    const entry = value as RawZoneEntry;
    const x = Number(entry?.x);
    const y = Number(entry?.y);
    const width = Number(entry?.width);
    const height = Number(entry?.height);

    if (
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(width) ||
      !Number.isFinite(height)
    ) {
      throw new Error(`Invalid numeric coordinates for UV zone '${zoneId}'.`);
    }
    if (x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > 1.001 || y + height > 1.001) {
      throw new Error(
        `UV zone '${zoneId}' rect (${x}, ${y}, ${width}, ${height}) must stay within normalized 0.0..1.0 bounds.`
      );
    }

    const base = REFERENCE_UV_ZONES[zoneId];
    merged[zoneId] = {
      id: zoneId,
      label: typeof entry.label === "string" && entry.label.trim() ? entry.label : base.label,
      x,
      y,
      width,
      height,
      color:
        typeof entry.color === "string" && /^#[0-9a-fA-F]{6}$/.test(entry.color)
          ? entry.color
          : base.color,
    };
    loadedZoneCount++;
  }

  if (loadedZoneCount === 0) {
    throw new Error("uv_zones.json did not contain any recognized UV zone keys.");
  }

  return {
    vehicleId: typeof obj.vehicle_id === "string" ? obj.vehicle_id : undefined,
    uvTemplateVersion:
      typeof obj.uv_template_version === "string" ? obj.uv_template_version : undefined,
    zones: merged,
    loadedZoneCount,
  };
}
