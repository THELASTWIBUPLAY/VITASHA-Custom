import fs from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseUvZonesConfig } from "../../studio/src/engine/uvTemplateLoader.js";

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
