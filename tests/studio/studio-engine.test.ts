import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { encodeRgbaPng } from "../../core/schema/pngEncoder.js";
import { sha256Bytes } from "../../core/schema/checksum.js";
import { validateExportPackage, validatePresetDirectory } from "../../core/schema/validator.node.js";
import { importExportPackage, revertBackup } from "../../importer/index.js";
import { computeLayerPlacements } from "../../studio/src/engine/uvZones.js";
import { buildPresetAndExportPackages } from "../../studio/src/engine/exporter.js";
import {
  dilateTransparentRgbEdges,
  finalizeCutoutMaskAndDiffuse,
} from "../../studio/src/engine/baker.js";
import {
  createHistory,
  pushHistory,
  redoHistory,
  undoHistory,
} from "../../studio/src/engine/history.js";
import {
  deleteStudioPreset,
  listStudioPresets,
  saveStudioPreset,
} from "../../studio/src/engine/presets.js";
import type { RecipeDocument, RecipeLayer } from "../../core/schema/types.js";

describe("Studio Engine: UV Symmetry Mirror & Package Exporter", () => {
  it("computes symmetric mirror placement across body_left <-> body_right", () => {
    const layer: RecipeLayer = {
      id: "side_logo",
      type: "image",
      name: "Side Logo",
      asset_ref: "assets/logo.png",
      uv_zone: "body_left",
      transform: { x: 0.15, y: 0.2, scale_x: 0.2, scale_y: 0.1, rotation_deg: 12 },
      blend: { mode: "normal", opacity: 1 },
      mirror: { enabled: true, axis: "horizontal", target_zone: "body_right" },
      locked: false,
      visible: true,
    };

    const placements = computeLayerPlacements(layer);
    expect(placements.length).toBe(2);
    const [left, right] = placements;
    expect(left?.zone).toBe("body_left");
    expect(right?.zone).toBe("body_right");
    expect(right?.flipX).toBe(true);
    expect(right?.rotationDeg).toBe(-12);
    // Relative X inside body_left (0.04..0.48) is (0.15-0.04)/0.44 = 0.25 -> mirrored 0.75 in body_right (0.52..0.96) = 0.85
    expect(right?.x).toBeCloseTo(0.85, 5);
    expect(right?.y).toBeCloseTo(0.2, 5);
  });

  it("packages .g6decal and export zip that pass preset validator, export validator, and importer end-to-end", async () => {
    const assetPng = encodeRgbaPng(128, 128, new Uint8Array(128 * 128 * 4).fill(200));
    const previewPng = encodeRgbaPng(256, 256, new Uint8Array(256 * 256 * 4).fill(180));
    const bakedDiffusePng = encodeRgbaPng(2048, 2048, new Uint8Array(2048 * 2048 * 4).fill(220));
    const bakedMaskPng = encodeRgbaPng(2048, 2048, new Uint8Array(2048 * 2048 * 4).fill(255));
    const assetSha = await sha256Bytes(assetPng);

    const recipe: RecipeDocument = {
      schema_version: "1.0.0",
      project_id: "studio_e2e_proj",
      canvas: { aspect_ratio: 1.0, bleed_margin: 0.015, background_color: "#111827ff" },
      layers: [
        {
          id: "ai_decal_01",
          type: "ai_generated",
          name: "AI Decal",
          asset_ref: "assets/ai_decal.png",
          uv_zone: "hood",
          transform: { x: 0.25, y: 0.5, scale_x: 0.2, scale_y: 0.2, rotation_deg: 0 },
          blend: { mode: "normal", opacity: 1 },
          mirror: { enabled: false, axis: "horizontal" },
          locked: false,
          visible: true,
          ai_assisted: true,
          prompt_hash: "sha256:" + "b".repeat(64),
          provider_id: "mock-local",
          asset_sha256: assetSha,
        },
      ],
    };

    const built = await buildPresetAndExportPackages({
      projectId: "studio_e2e_proj",
      name: "Studio E2E Test",
      author: "QA",
      target: {
        game_build: "1.0.2.1",
        vehicle_id: "sample_coupe_01",
        livery_slot: "livery_01",
        uv_template_version: "1.0.0",
        texture_resolution: { width: 2048, height: 2048 },
        color_space: "sRGB",
      },
      runnerCompatibility: ["vodka", "larp"],
      recipe,
      assets: new Map([["assets/ai_decal.png", assetPng]]),
      previewPng,
      bakedDiffusePng,
      bakedMaskPng,
    });

    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "itasha-studio-e2e-"));
    try {
      const presetDir = path.join(tmpRoot, "unpacked-preset");
      const exportDir = path.join(tmpRoot, "unpacked-export");
      const vodkaMods = path.join(tmpRoot, "vodka-mods");
      await fs.mkdir(vodkaMods, { recursive: true });

      for (const [rel, bytes] of Object.entries(unzipSync(built.g6decalZip))) {
        const dst = path.join(presetDir, rel);
        await fs.mkdir(path.dirname(dst), { recursive: true });
        await fs.writeFile(dst, bytes);
      }

      for (const [rel, bytes] of Object.entries(unzipSync(built.exportPackageZip))) {
        const dst = path.join(exportDir, rel);
        await fs.mkdir(path.dirname(dst), { recursive: true });
        await fs.writeFile(dst, bytes);
      }

      const presetRes = await validatePresetDirectory(presetDir);
      expect(presetRes.valid).toBe(true);

      const exportRes = await validateExportPackage(exportDir);
      expect(exportRes.valid).toBe(true);
      expect(exportRes.data?.ai_assets_metadata?.length).toBe(1);

      const importRes = await importExportPackage({
        exportDir,
        runner: "vodka",
        modsRoot: vodkaMods,
        dryRun: false,
      });
      expect(importRes.status).toBe("applied");

      const revRes = await revertBackup(vodkaMods);
      expect(revRes.status).toBe("reverted");
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it("propagates per-layer flip_x/flip_y cleanly across primary and mirrored placements", () => {
    const layer: RecipeLayer = {
      id: "flipped_layer",
      type: "image",
      name: "Flipped",
      asset_ref: "assets/logo.png",
      uv_zone: "body_left",
      transform: { x: 0.2, y: 0.2, scale_x: 0.15, scale_y: 0.15, rotation_deg: 0, flip_x: true, flip_y: true },
      blend: { mode: "normal", opacity: 1 },
      mirror: { enabled: true, axis: "horizontal", target_zone: "body_right" },
      locked: false,
      visible: true,
    };
    const [primary, mirrored] = computeLayerPlacements(layer);
    expect(primary?.flipX).toBe(true);
    expect(primary?.flipY).toBe(true);
    expect(mirrored?.flipX).toBe(false);
    expect(mirrored?.flipY).toBe(true);
  });

  it("dilates transparent decal edges and generates clean anti-fringed diffuse + cutout mask", () => {
    // 5x5 RGBA: center pixel opaque yellow (250, 210, 20, 255), (1,1) noisy alpha 5, rest transparent (0,0,0,0)
    const rgba = new Uint8ClampedArray(5 * 5 * 4);
    const centerOff = (2 * 5 + 2) * 4;
    rgba[centerOff] = 250;
    rgba[centerOff + 1] = 210;
    rgba[centerOff + 2] = 20;
    rgba[centerOff + 3] = 255;

    const noiseOff = (1 * 5 + 1) * 4;
    rgba[noiseOff] = 255;
    rgba[noiseOff + 1] = 255;
    rgba[noiseOff + 2] = 255;
    rgba[noiseOff + 3] = 5;

    const { diffuseRgba, maskRgba, decalPixelCount } = finalizeCutoutMaskAndDiffuse(rgba, 5, 5, {
      maskCutoff: 12,
      edgeBleedPx: 1,
      paintBgHex: "#6b21a8ff",
      fillTransparentPaint: true,
    });

    // Only center pixel passed cutoff
    expect(decalPixelCount).toBe(1);
    expect(maskRgba[centerOff]).toBe(255);
    expect(maskRgba[noiseOff]).toBe(0);

    // Adjacent neighbor (2, 1) within 1px bleed should receive dilated yellow RGB rather than purple paint
    const neighborOff = (1 * 5 + 2) * 4;
    expect(diffuseRgba[neighborOff]).toBe(250);
    expect(diffuseRgba[neighborOff + 1]).toBe(210);
    expect(diffuseRgba[neighborOff + 2]).toBe(20);
    expect(diffuseRgba[neighborOff + 3]).toBe(255);

    // Far corner (0, 0) outside 1px bleed falls back to body paint color #6b21a8
    expect(diffuseRgba[0]).toBe(0x6b);
    expect(diffuseRgba[1]).toBe(0x21);
    expect(diffuseRgba[2]).toBe(0xa8);
    expect(diffuseRgba[3]).toBe(255);

    // Direct dilation helper preserves source opaque pixel
    const clone = new Uint8ClampedArray(rgba);
    dilateTransparentRgbEdges(clone, 5, 5, 1);
    expect(clone[centerOff]).toBe(250);
  });

  it("manages coalesced undo/redo history and preset CRUD cleanly", async () => {
    let h = createHistory({ v: 0 });
    h = pushHistory(h, { v: 1 }, { coalesceKey: "drag", now: 100 });
    h = pushHistory(h, { v: 2 }, { coalesceKey: "drag", now: 250 });
    expect(h.past.length).toBe(1);
    expect(h.present.v).toBe(2);

    h = undoHistory(h);
    expect(h.present.v).toBe(0);
    h = redoHistory(h);
    expect(h.present.v).toBe(2);

    const sampleAsset = encodeRgbaPng(4, 4, new Uint8Array(4 * 4 * 4).fill(200));
    await saveStudioPreset({
      id: "preset_unit_1",
      name: "Unit Preset",
      savedAt: "2026-12-25T06:30:00.000Z",
      projectId: "proj_unit",
      author: "QA",
      vehicleId: "sultan",
      vehicleLabel: "Sultan",
      liverySlot: "livery_01",
      resolutionSize: 2048,
      layerCount: 0,
      recipe: {
        schema_version: "1.0.0",
        project_id: "proj_unit",
        canvas: { aspect_ratio: 1, bleed_margin: 0.015, background_color: "#161925ff" },
        layers: [],
      },
      assets: [{ ref: "assets/u.png", bytes: sampleAsset }],
    });
    const list = await listStudioPresets();
    expect(list.some((p) => p.id === "preset_unit_1")).toBe(true);
    await deleteStudioPreset("preset_unit_1");
    expect((await listStudioPresets()).some((p) => p.id === "preset_unit_1")).toBe(false);
  });
});
