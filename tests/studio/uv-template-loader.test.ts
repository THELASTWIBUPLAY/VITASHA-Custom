import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseUvZonesConfig } from "../../studio/src/engine/uvTemplateLoader.js";

import {
  REFERENCE_UV_ZONES,
  fitAllLayersToZones,
  fitTransformInZone,
  moveLayerToZone,
  remapLayerBetweenZones,
} from "../../studio/src/engine/uvZones.js";
import type { RecipeLayer } from "../../core/schema/types.js";

describe("Studio Local UV Template Loader", () => {
  it("loads samples/reference-vehicle-uv/uv_zones.json cleanly", async () => {
    const raw = JSON.parse(
      await fs.readFile(path.resolve("samples/reference-vehicle-uv/uv_zones.json"), "utf8")
    );
    const parsed = parseUvZonesConfig(raw);
    expect(parsed.vehicleId).toBe("sample_coupe_01");
    expect(parsed.uvTemplateVersion).toBe("1.0.0");
    expect(parsed.loadedZoneCount).toBe(8);
    expect(parsed.zones.body_left.width).toBeCloseTo(0.44, 5);
  });

  it("supports rotation_deg metadata and bare zone-keyed JSON maps", () => {
    const parsed = parseUvZonesConfig({
      body_left: { x: 0.1, y: 0.7, width: 0.85, height: 0.28 },
      body_right: { x: 0.1, y: 0.18, width: 0.85, height: 0.28, rotation_deg: 180 },
    });
    expect(parsed.loadedZoneCount).toBe(2);
    expect(parsed.zones.body_right.rotation_deg).toBe(180);
  });

  it("relocates layers when switching UV zones or loading updated uv_zones.json and fits without stretch", () => {
    const fit = fitTransformInZone(REFERENCE_UV_ZONES.body_left, 1.0, 0.85);
    expect(fit.scale_x).toBeCloseTo(fit.scale_y, 3);

    const sampleLayer: RecipeLayer = {
      id: "decal_1",
      type: "image",
      name: "Catgirl",
      asset_ref: "assets/catgirl.png",
      uv_zone: "body_left",
      transform: { ...fit, rotation_deg: 0, anchor: "center" },
      blend: { mode: "normal", opacity: 1 },
      mirror: { enabled: true, axis: "horizontal", target_zone: "body_right" },
      locked: false,
      visible: true,
    };

    const movedToHood = moveLayerToZone(sampleLayer, "hood", REFERENCE_UV_ZONES);
    expect(movedToHood.uv_zone).toBe("hood");
    expect(movedToHood.transform.x).toBeCloseTo(
      REFERENCE_UV_ZONES.hood.x + REFERENCE_UV_ZONES.hood.width / 2,
      3
    );
    expect(movedToHood.transform.y).toBeCloseTo(
      REFERENCE_UV_ZONES.hood.y + REFERENCE_UV_ZONES.hood.height / 2,
      3
    );

    const nextZones = parseUvZonesConfig({
      body_left: { x: 0.1, y: 0.7, width: 0.85, height: 0.28 },
    }).zones;
    const remapped = remapLayerBetweenZones(sampleLayer, REFERENCE_UV_ZONES, nextZones);
    expect(remapped.transform.y).toBeGreaterThan(0.7);

    const fitted = fitAllLayersToZones(
      [movedToHood],
      nextZones,
      () => 1.0,
      ["body_left", "full_uv"]
    );
    expect(fitted[0]?.uv_zone).toBe("body_left");
    expect(fitted[0]?.transform.y).toBeGreaterThan(0.7);
    expect(fitted[0]?.mirror.target_zone).toBe("body_right");
  });

  it("rejects out-of-bounds normalized coordinates and malformed objects", () => {
    expect(() => parseUvZonesConfig(null)).toThrow(/expected JSON object/i);
    expect(() =>
      parseUvZonesConfig({
        zones: {
          hood: { x: 0.8, y: 0.5, width: 0.5, height: 0.2 },
        },
      })
    ).toThrow(/normalized 0\.0\.\.1\.0 bounds/i);
  });
});
