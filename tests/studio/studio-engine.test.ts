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
  buildPanelMaskMapFromRgba,
  dilateTransparentRgbEdges,
  finalizeCutoutMaskAndDiffuse,
  findPanelZoneAtUv,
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
import {
  buildGfxTemplateSvg,
  classifyTrianglePanel,
  computeZonesFromClassifiedTriangles,
  extractClassifiedGlbUvTriangles,
} from "../../studio/src/engine/uvTemplateExport.js";
import { PAINT_FINISH_PRESETS } from "../../studio/src/components/Viewport3D.js";
import { REFERENCE_UV_ZONES } from "../../studio/src/engine/uvZones.js";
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

    // Maskless RGBA mode preserves transparent alpha=0 outside decal pixels instead of solid background paint
    const maskless = finalizeCutoutMaskAndDiffuse(rgba, 5, 5, {
      maskCutoff: 12,
      edgeBleedPx: 1,
      preserveAlpha: true,
    });
    expect(maskless.diffuseRgba[centerOff + 3]).toBe(255);
    expect(maskless.diffuseRgba[0]).toBe(0);
    expect(maskless.diffuseRgba[3]).toBe(0);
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

  it("classifies 3D GLB car panels (hood/roof/left/right) for GFX UV template generation", () => {
    const bounds = {
      xMid: 0,
      yMin: -0.2,
      ySpan: 1.2,
      frontIsNegZ: true,
      hoodEndZ: -0.5,
      trunkStartZ: 0.9,
    };
    expect(classifyTrianglePanel(0, 0.5, -1.3, 0, 0.9, -0.2, "bonnet", bounds)).toBe("hood");
    expect(classifyTrianglePanel(0, 0.95, 0.1, 0, 0.95, 0, "", bounds)).toBe("roof");
    expect(classifyTrianglePanel(-0.85, 0.4, 0, -0.95, 0.1, 0, "", bounds)).toBe("body_left");
    expect(classifyTrianglePanel(0.85, 0.4, 0, 0.95, 0.1, 0, "", bounds)).toBe("body_right");
    expect(classifyTrianglePanel(0, 0.1, -2.0, 0, 0.1, -0.9, "bumper_f", bounds)).toBe("front_bumper");

    // Build a valid minimal binary GLB with 2 triangles (left side & hood) using livery_uv2 material
    const pos = new Float32Array([
      -0.9, 0.2, -0.4,  -0.9, 0.7, 0.0,  -0.9, 0.2, 0.4,
      -0.3, 0.5, -1.6,   0.0, 0.5, -1.0,  0.3, 0.5, -1.6,
    ]);
    const uv = new Float32Array([
      0.1, 0.8,  0.2, 0.9,  0.3, 0.8,
      0.1, 0.5,  0.15, 0.6,  0.2, 0.5,
    ]);
    const idx = new Uint16Array([0, 1, 2, 3, 4, 5]);
    const binLen = pos.byteLength + uv.byteLength + idx.byteLength;
    const binBuf = new Uint8Array(Math.ceil(binLen / 4) * 4);
    binBuf.set(new Uint8Array(pos.buffer), 0);
    binBuf.set(new Uint8Array(uv.buffer), pos.byteLength);
    binBuf.set(new Uint8Array(idx.buffer), pos.byteLength + uv.byteLength);

    const gltf = {
      asset: { version: "2.0" },
      materials: [{ name: "livery_uv2" }],
      meshes: [
        {
          primitives: [
            { attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material: 0 },
          ],
        },
      ],
      accessors: [
        { bufferView: 0, componentType: 5126, count: 6, type: "VEC3" },
        { bufferView: 1, componentType: 5126, count: 6, type: "VEC2" },
        { bufferView: 2, componentType: 5123, count: 6, type: "SCALAR" },
      ],
      bufferViews: [
        { buffer: 0, byteOffset: 0, byteLength: pos.byteLength },
        { buffer: 0, byteOffset: pos.byteLength, byteLength: uv.byteLength },
        { buffer: 0, byteOffset: pos.byteLength + uv.byteLength, byteLength: idx.byteLength },
      ],
      buffers: [{ byteLength: binBuf.byteLength }],
    };
    const rawJson = new TextEncoder().encode(JSON.stringify(gltf));
    const jsonPad = Math.ceil(rawJson.length / 4) * 4;
    const jsonBytes = new Uint8Array(jsonPad).fill(0x20);
    jsonBytes.set(rawJson);

    const totalLen = 12 + 8 + jsonBytes.length + 8 + binBuf.length;
    const glb = new Uint8Array(totalLen);
    const dv = new DataView(glb.buffer);
    dv.setUint32(0, 0x46546c67, true);
    dv.setUint32(4, 2, true);
    dv.setUint32(8, totalLen, true);
    dv.setUint32(12, jsonBytes.length, true);
    dv.setUint32(16, 0x4e4f534a, true);
    glb.set(jsonBytes, 20);
    const binHdrOff = 20 + jsonBytes.length;
    dv.setUint32(binHdrOff, binBuf.length, true);
    dv.setUint32(binHdrOff + 4, 0x004e4942, true);
    glb.set(binBuf, binHdrOff + 8);

    const parsed = extractClassifiedGlbUvTriangles(glb);
    expect(parsed.triangles).toHaveLength(2);
    expect(parsed.triangles[0]?.panel).toBe("body_left");
    expect(parsed.triangles[1]?.panel).toBe("hood");

    const svgTri = buildGfxTemplateSvg({
      size: 2048,
      vehicleId: "test_car",
      label: "Test Car (v0.4.0)",
      triangles: parsed.triangles,
    });
    expect(svgTri).toContain('<g id="layer_01_grid_256px"');
    expect(svgTri).toContain('<g id="layer_02_panel_zone_tints"');
    expect(svgTri).toContain('<g id="layer_03_uv_wireframe_seams"');
    expect(svgTri).toContain('id="fill_body_left"');
    expect(svgTri).toContain('id="wire_hood"');

    const svgZones = buildGfxTemplateSvg({
      size: 2048,
      vehicleId: "reference_coupe",
      label: "Reference Coupe",
      zones: REFERENCE_UV_ZONES,
    });
    expect(svgZones).toContain('<g id="layer_02_zone_rects">');
    expect(svgZones).toContain('id="zone_hood"');

    expect(Object.keys(PAINT_FINISH_PRESETS)).toEqual([
      "glossy",
      "satin",
      "matte",
      "metallic",
    ]);
    expect(PAINT_FINISH_PRESETS.matte.roughness).toBeGreaterThan(
      PAINT_FINISH_PRESETS.glossy.roughness
    );
    expect(PAINT_FINISH_PRESETS.metallic.metalness).toBeGreaterThan(
      PAINT_FINISH_PRESETS.matte.metalness
    );

    // Raw vicerpf GLB path: shader0 material without livery_uv2 uses TEXCOORD_2 automatically
    const rawUv0 = new Float32Array(pos.length / 3 * 2).fill(5.0); // Surface UVs out of [0..1]
    const rawBin = new Uint8Array(pos.byteLength + rawUv0.byteLength + uv.byteLength + idx.byteLength);
    rawBin.set(new Uint8Array(pos.buffer), 0);
    rawBin.set(new Uint8Array(rawUv0.buffer), pos.byteLength);
    rawBin.set(new Uint8Array(uv.buffer), pos.byteLength + rawUv0.byteLength);
    rawBin.set(new Uint8Array(idx.buffer), pos.byteLength + rawUv0.byteLength + uv.byteLength);
    const rawGltf = {
      asset: { version: "2.0" },
      materials: [{ name: "vehicle_paint_shader0" }],
      meshes: [
        {
          primitives: [
            { attributes: { POSITION: 0, TEXCOORD_0: 1, TEXCOORD_2: 2 }, indices: 3, material: 0 },
          ],
        },
      ],
      accessors: [
        { bufferView: 0, componentType: 5126, count: 6, type: "VEC3" },
        { bufferView: 1, componentType: 5126, count: 6, type: "VEC2" },
        { bufferView: 2, componentType: 5126, count: 6, type: "VEC2" },
        { bufferView: 3, componentType: 5123, count: 6, type: "SCALAR" },
      ],
      bufferViews: [
        { buffer: 0, byteOffset: 0, byteLength: pos.byteLength },
        { buffer: 0, byteOffset: pos.byteLength, byteLength: rawUv0.byteLength },
        { buffer: 0, byteOffset: pos.byteLength + rawUv0.byteLength, byteLength: uv.byteLength },
        {
          buffer: 0,
          byteOffset: pos.byteLength + rawUv0.byteLength + uv.byteLength,
          byteLength: idx.byteLength,
        },
      ],
      buffers: [{ byteLength: rawBin.byteLength }],
    };
    const rawJ = new TextEncoder().encode(JSON.stringify(rawGltf));
    const rawJPad = Math.ceil(rawJ.length / 4) * 4;
    const rawJBytes = new Uint8Array(rawJPad).fill(0x20);
    rawJBytes.set(rawJ);
    const rawLen = 12 + 8 + rawJBytes.length + 8 + rawBin.length;
    const rawGlb = new Uint8Array(rawLen);
    const rdv = new DataView(rawGlb.buffer);
    rdv.setUint32(0, 0x46546c67, true);
    rdv.setUint32(4, 2, true);
    rdv.setUint32(8, rawLen, true);
    rdv.setUint32(12, rawJBytes.length, true);
    rdv.setUint32(16, 0x4e4f534a, true);
    rawGlb.set(rawJBytes, 20);
    const rBinHdr = 20 + rawJBytes.length;
    rdv.setUint32(rBinHdr, rawBin.length, true);
    rdv.setUint32(rBinHdr + 4, 0x004e4942, true);
    rawGlb.set(rawBin, rBinHdr + 8);

    const parsedRaw = extractClassifiedGlbUvTriangles(rawGlb);
    expect(parsedRaw.usedChannel).toBe("TEXCOORD_2");
    expect(parsedRaw.triangles).toHaveLength(2);

    const synthTris = Array.from({ length: 24 }, (_, k) => ({
      panel: "hood" as const,
      u0: 0.1 + (k % 2) * 0.01,
      v0: 0.12,
      u1: 0.35,
      v1: 0.12,
      u2: 0.22,
      v2: 0.38,
      forwardCoord: 1,
    }));
    const synthZones = computeZonesFromClassifiedTriangles(synthTris, REFERENCE_UV_ZONES);
    expect(synthZones.loadedZoneIds).toContain("hood");
    expect(synthZones.zones.hood.x).toBeCloseTo(0.1, 3);
    expect(synthZones.zones.hood.width).toBeCloseTo(0.25, 3);
  });

  it("extracts per-panel alpha masks and resolves clicked UV zones from heatmap colors", () => {
    // Pixel 0 = hood (#a78bfa), Pixel 1 = body_left (#38bdf8), Pixel 2 = transparent, Pixel 3 = roof (#34d399)
    const rgba = new Uint8ClampedArray([
      167, 139, 250, 120,
      56, 189, 248, 120,
      0, 0, 0, 0,
      52, 211, 153, 120,
    ]);
    const masks = buildPanelMaskMapFromRgba(rgba, 2, 2);
    expect(masks.get("hood")?.[3]).toBe(255);
    expect(masks.get("hood")?.[7]).toBe(0);
    expect(masks.get("body_left")?.[7]).toBe(255);
    expect(masks.get("roof")?.[15]).toBe(255);

    expect(findPanelZoneAtUv(0.2, 0.2, REFERENCE_UV_ZONES, [167, 139, 250, 120])).toBe("hood");
    expect(findPanelZoneAtUv(0.1, 0.1, REFERENCE_UV_ZONES, null)).toBe("body_left");
  });
});
