import { describe, expect, it } from "vitest";
import { decodePngToRgba } from "../../core/converter/dds.js";
import { parsePngHeader } from "../../core/schema/png.js";
import { generateZoneMaskPng } from "../../studio/src/engine/uvMask.js";
import { REFERENCE_UV_ZONES } from "../../studio/src/engine/uvZones.js";

describe("Studio Auto UV Zone Mask Generator", () => {
  it("generates a valid PNG mask highlighting the target UV zone and bleed margin", () => {
    const hood = REFERENCE_UV_ZONES.hood; // x: 0.06..0.44, y: 0.38..0.64
    const png = generateZoneMaskPng(hood, 0.015, 128);
    const hdr = parsePngHeader(png);
    expect(hdr.width).toBe(128);
    expect(hdr.height).toBe(128);

    const { rgba } = decodePngToRgba(png);

    // Center of hood (0.25, 0.51) -> pixel (32, 65) should be white (255)
    const insideIdx = (65 * 128 + 32) * 4;
    expect(rgba[insideIdx]).toBe(255);
    expect(rgba[insideIdx + 3]).toBe(255);

    // Top-right corner (0.95, 0.02) -> pixel (121, 2) outside hood should be black (0)
    const outsideIdx = (2 * 128 + 121) * 4;
    expect(rgba[outsideIdx]).toBe(0);
    expect(rgba[outsideIdx + 3]).toBe(255);
  });
});
