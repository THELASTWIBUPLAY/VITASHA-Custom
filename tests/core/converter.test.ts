import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildDdsDx10Header,
  convertExportPackageToDds,
  decodePngToRgba,
  encodePngToRgbaDds,
  parseDdsHeader,
} from "../../core/converter/index.js";
import { encodeRgbaPng } from "../../core/schema/pngEncoder.js";

describe("Post-Export DDS / DX10 Texture Converter", () => {
  it("builds and parses DDS + DX10 headers for RGBA8_SRGB and BC7_SRGB", () => {
    const hdrRgba = buildDdsDx10Header(2048, 2048, "RGBA8_SRGB", 1);
    expect(hdrRgba.byteLength).toBe(148);
    expect(parseDdsHeader(hdrRgba)).toEqual({
      width: 2048,
      height: 2048,
      mipCount: 1,
      dxgiFormat: 29,
      isDx10: true,
    });

    const hdrBc7 = buildDdsDx10Header(4096, 4096, "BC7_SRGB", 4);
    expect(parseDdsHeader(hdrBc7)).toEqual({
      width: 4096,
      height: 4096,
      mipCount: 4,
      dxgiFormat: 99,
      isDx10: true,
    });
  });

  it("decodes PNG RGBA and encodes valid RGBA8_SRGB DDS payload", () => {
    const rgba = new Uint8Array(16 * 16 * 4);
    for (let i = 0; i < rgba.length; i += 4) {
      rgba[i] = 12;
      rgba[i + 1] = 200;
      rgba[i + 2] = 240;
      rgba[i + 3] = 255;
    }
    const png = encodeRgbaPng(16, 16, rgba);
    const decoded = decodePngToRgba(png);
    expect(decoded.width).toBe(16);
    expect(decoded.height).toBe(16);
    expect(decoded.rgba.slice(0, 4)).toEqual(new Uint8Array([12, 200, 240, 255]));

    const dds = encodePngToRgbaDds(png);
    expect(dds.byteLength).toBe(148 + 16 * 16 * 4);
    expect(parseDdsHeader(dds)).toMatchObject({ width: 16, height: 16, dxgiFormat: 29, isDx10: true });
  });

  it("converts validated export-valid package to DDS and rejects corrupt export packages", async () => {
    const outDir = await fs.mkdtemp(path.join(os.tmpdir(), "itasha-dds-test-"));
    try {
      const okRes = await convertExportPackageToDds({
        exportDir: path.resolve("tests/fixtures/export-valid"),
        outDir,
      });
      expect(okRes.ok).toBe(true);
      expect(okRes.converted.length).toBe(2);
      expect(okRes.ddsManifestPath).toBeDefined();
      const ddsManifest = JSON.parse(await fs.readFile(okRes.ddsManifestPath!, "utf8"));
      expect(ddsManifest.format).toBe("RGBA8_SRGB");
      expect(ddsManifest.offline_only).toBe(true);

      const badRes = await convertExportPackageToDds({
        exportDir: path.resolve("tests/fixtures/export-bad-checksum"),
        outDir: path.join(outDir, "bad"),
      });
      expect(badRes.ok).toBe(false);
      expect(badRes.errors.some((e) => e.includes("CHECKSUM_MISMATCH"))).toBe(true);

      const noTexconv = await convertExportPackageToDds({
        exportDir: path.resolve("tests/fixtures/export-valid"),
        outDir: path.join(outDir, "bc7"),
        format: "BC7_SRGB",
      });
      expect(noTexconv.ok).toBe(false);
      expect(noTexconv.errors[0]).toMatch(/requires --texconv/i);
    } finally {
      await fs.rm(outDir, { recursive: true, force: true });
    }
  });
});
