import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  encodeRgbaPng,
  parsePngHeader,
  sha256Bytes,
  sha256Text,
  validateModManifest,
  validatePresetManifest,
  validateRecipeDocument,
} from "../../core/schema/index.js";
import {
  sha256File,
  validateExportPackage,
  validatePresetDirectory,
  verifyPngDimensions,
} from "../../core/schema/validator.node.js";

describe("Core Schema, Checksum & PNG Validators", () => {
  it("validates samples/valid-preset end-to-end", async () => {
    const validDir = path.resolve("samples/valid-preset");
    const result = await validatePresetDirectory(validDir);

    expect(result.errors).toEqual([]);
    expect(result.valid).toBe(true);
    expect(result.data?.manifest?.target.game_build).toBe("1.0.2.1");
    expect(result.data?.recipe?.layers.length).toBe(2);
  });

  it("rejects samples/invalid-preset with detailed diagnostics", async () => {
    const invalidDir = path.resolve("samples/invalid-preset");
    const result = await validatePresetDirectory(invalidDir);

    expect(result.valid).toBe(false);
    const codes = result.errors.map((e) => e.code);
    expect(codes).toContain("MISSING_REQUIRED_FILE");
    expect(codes).toContain("CHECKSUM_MISMATCH");
    expect(codes).toContain("SCHEMA_MAXIMUM");
    expect(result.warnings.some((w) => w.code === "UNSUPPORTED_GAME_BUILD")).toBe(true);
  });

  it("computes consistent sha256 digests across bytes, text, and files", async () => {
    const textHash = await sha256Text("itasha-custom");
    const bytesHash = await sha256Bytes(new TextEncoder().encode("itasha-custom"));
    expect(textHash).toBe(bytesHash);
    expect(textHash).toMatch(/^sha256:[a-f0-9]{64}$/);

    const uvPath = path.resolve("samples/reference-vehicle-uv/uv_template_2048.png");
    const fileHash = await sha256File(uvPath);
    expect(fileHash).toMatch(/^sha256:[a-f0-9]{64}$/);
  });

  it("parses PNG IHDR dimensions and detects mismatches or corrupt headers", async () => {
    const uvPath = path.resolve("samples/reference-vehicle-uv/uv_template_2048.png");
    const bytes = await fs.readFile(uvPath);
    const hdr = parsePngHeader(bytes);
    expect(hdr.width).toBe(2048);
    expect(hdr.height).toBe(2048);

    const okDim = await verifyPngDimensions(uvPath, { width: 2048, height: 2048 });
    expect(okDim).toBeNull();

    const wrongDim = await verifyPngDimensions(uvPath, { width: 4096, height: 4096 });
    expect(wrongDim?.code).toBe("TEXTURE_DIMENSION_MISMATCH");

    expect(() => parsePngHeader(new Uint8Array([1, 2, 3, 4]))).toThrow(/buffer too short/i);
    expect(() => parsePngHeader(new Uint8Array(32))).toThrow(/PNG signature/i);
  });

  it("rejects duplicate layer ids and missing asset_ref in recipe", () => {
    const res = validateRecipeDocument({
      schema_version: "1.0.0",
      project_id: "test_proj",
      canvas: { aspect_ratio: 1.0, bleed_margin: 0.01, background_color: "#000000ff" },
      layers: [
        {
          id: "dup",
          type: "image",
          name: "A",
          asset_ref: null,
          uv_zone: "hood",
          transform: { x: 0.5, y: 0.5, scale_x: 0.2, scale_y: 0.2, rotation_deg: 0 },
          blend: { mode: "normal", opacity: 1 },
          mirror: { enabled: false, axis: "horizontal" },
          locked: false,
          visible: true,
        },
        {
          id: "dup",
          type: "fill",
          name: "B",
          asset_ref: null,
          uv_zone: "roof",
          transform: { x: 0.5, y: 0.5, scale_x: 1, scale_y: 1, rotation_deg: 0 },
          blend: { mode: "normal", opacity: 1 },
          mirror: { enabled: false, axis: "horizontal" },
          locked: false,
          visible: true,
        },
      ],
    });

    expect(res.valid).toBe(false);
    expect(res.errors.map((e) => e.code)).toContain("DUPLICATE_LAYER_ID");
    expect(res.errors.map((e) => e.code)).toContain("MISSING_ASSET_REF");
  });

  it("rejects unsafe path traversal in preset manifest", () => {
    const res = validatePresetManifest({
      schema_version: "1.0.0",
      project_id: "safe_check",
      name: "Traversal Test",
      author: "QA",
      target: {
        game_build: "1.0.2.1",
        vehicle_id: "sample_coupe_01",
        livery_slot: "livery_01",
        uv_template_version: "1.0.0",
        texture_resolution: { width: 2048, height: 2048 },
        color_space: "sRGB",
      },
      runner_compatibility: ["vodka"],
      required_files: ["../secret.json"],
      checksums: { "../secret.json": "sha256:" + "a".repeat(64) },
    });

    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.code === "UNSAFE_PATH")).toBe(true);
  });

  it("validates a complete Export Package and detects slot mismatch or tampered PNG", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "itasha-export-test-"));
    try {
      const texDir = path.join(tmpDir, "textures");
      await fs.mkdir(texDir, { recursive: true });

      const pngBytes = encodeRgbaPng(512, 512, new Uint8Array(512 * 512 * 4).fill(255));
      const diffRel = "textures/livery_01_diff.png";
      const diffPath = path.join(tmpDir, diffRel);
      await fs.writeFile(diffPath, pngBytes);
      const diffHash = await sha256File(diffPath);

      const modManifest = {
        schema_version: "1.0.0" as const,
        mod_id: "mod_test_01",
        source_project_id: "sample_sakura_coupe_01",
        name: "Test Mod",
        author: "QA",
        offline_only: true as const,
        target: {
          game_build: "1.0.2.1",
          vehicle_id: "sample_coupe_01",
          livery_slot: "livery_01",
          uv_template_version: "1.0.0",
          texture_resolution: { width: 512, height: 512 },
          color_space: "sRGB" as const,
        },
        runner_compatibility: ["vodka" as const, "larp" as const],
        files: { diffuse: diffRel },
        checksums: { [diffRel]: diffHash },
        exported_at: "2026-12-21T02:00:00.000Z",
      };
      await fs.writeFile(
        path.join(tmpDir, "mod_manifest.json"),
        JSON.stringify(modManifest, null, 2)
      );

      const okRes = await validateExportPackage(tmpDir);
      expect(okRes.valid).toBe(true);
      expect(okRes.errors).toEqual([]);

      // Slot mismatch check
      const badSlot = validateModManifest({
        ...modManifest,
        files: { diffuse: "textures/livery_02_diff.png" },
      });
      expect(badSlot.valid).toBe(false);
      expect(badSlot.errors.map((e) => e.code)).toContain("SLOT_DIFFUSE_PATH_MISMATCH");

      // Tamper PNG bytes -> checksum mismatch
      const tampered = new Uint8Array(pngBytes);
      const tamperIdx = tampered.length - 10;
      tampered[tamperIdx] = (tampered[tamperIdx] ?? 0) ^ 0xff;
      await fs.writeFile(diffPath, tampered);
      const tamperedRes = await validateExportPackage(tmpDir);
      expect(tamperedRes.valid).toBe(false);
      expect(tamperedRes.errors.map((e) => e.code)).toContain("CHECKSUM_MISMATCH");
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("accepts clip_to_zone boolean flag on RecipeLayer schema", () => {
    const res = validateRecipeDocument({
      schema_version: "1.0.0",
      project_id: "clip_zone_proj",
      canvas: { aspect_ratio: 1.0, bleed_margin: 0.015, background_color: "#111827ff" },
      layers: [
        {
          id: "hood_clip",
          type: "vector",
          name: "Clipped Stripe",
          asset_ref: "assets/stripe.png",
          uv_zone: "hood",
          transform: { x: 0.25, y: 0.5, scale_x: 0.2, scale_y: 0.2, rotation_deg: 0 },
          blend: { mode: "normal", opacity: 1 },
          mirror: { enabled: false, axis: "horizontal" },
          clip_to_zone: true,
          locked: false,
          visible: true,
        },
      ],
    });
    expect(res.valid).toBe(true);
    expect(res.errors).toEqual([]);
  });
});
