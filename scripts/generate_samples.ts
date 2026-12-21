import fs from "node:fs/promises";
import path from "node:path";
import { encodeRgbaPng } from "../core/schema/pngEncoder.js";
import { sha256File } from "../core/schema/validator.node.js";
import type { PresetManifest, RecipeDocument } from "../core/schema/types.js";

function drawRect(
  rgba: Uint8Array,
  imgW: number,
  imgH: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
  r: number,
  g: number,
  b: number,
  a: number
) {
  const xStart = Math.max(0, Math.floor(x0));
  const yStart = Math.max(0, Math.floor(y0));
  const xEnd = Math.min(imgW, Math.floor(x0 + w));
  const yEnd = Math.min(imgH, Math.floor(y0 + h));
  for (let y = yStart; y < yEnd; y++) {
    for (let x = xStart; x < xEnd; x++) {
      const idx = (y * imgW + x) * 4;
      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = b;
      rgba[idx + 3] = a;
    }
  }
}

function drawBorder(
  rgba: Uint8Array,
  imgW: number,
  imgH: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
  thickness: number,
  r: number,
  g: number,
  b: number,
  a = 255
) {
  drawRect(rgba, imgW, imgH, x0, y0, w, thickness, r, g, b, a);
  drawRect(rgba, imgW, imgH, x0, y0 + h - thickness, w, thickness, r, g, b, a);
  drawRect(rgba, imgW, imgH, x0, y0, thickness, h, r, g, b, a);
  drawRect(rgba, imgW, imgH, x0 + w - thickness, y0, thickness, h, r, g, b, a);
}

async function main() {
  const root = process.cwd();

  // 1. Reference Vehicle UV (synthetic dummy template, zero original game assets)
  const uvDir = path.join(root, "samples", "reference-vehicle-uv");
  await fs.mkdir(uvDir, { recursive: true });

  const uvZones = {
    schema_version: "1.0.0",
    vehicle_id: "sample_coupe_01",
    display_name: "ITASHA Reference Coupe 01 (Synthetic UV)",
    uv_template_version: "1.0.0",
    recommended_resolutions: [2048, 4096],
    offline_only: true,
    note: "Synthetic geometric UV layout for testing and studio preview. Contains zero original game assets.",
    zones: {
      body_left: { x: 0.04, y: 0.06, width: 0.44, height: 0.28, color: "#38bdf8" },
      body_right: { x: 0.52, y: 0.06, width: 0.44, height: 0.28, color: "#f472b6" },
      hood: { x: 0.06, y: 0.38, width: 0.38, height: 0.26, color: "#a78bfa" },
      roof: { x: 0.48, y: 0.38, width: 0.26, height: 0.26, color: "#34d399" },
      trunk: { x: 0.77, y: 0.38, width: 0.18, height: 0.26, color: "#fbbf24" },
      front_bumper: { x: 0.06, y: 0.68, width: 0.38, height: 0.14, color: "#fb7185" },
      rear_bumper: { x: 0.48, y: 0.68, width: 0.38, height: 0.14, color: "#60a5fa" },
      spoiler: { x: 0.06, y: 0.85, width: 0.80, height: 0.10, color: "#c084fc" },
    },
  };
  await fs.writeFile(
    path.join(uvDir, "uv_zones.json"),
    JSON.stringify(uvZones, null, 2) + "\n",
    "utf8"
  );

  // Create synthetic 2048x2048 UV reference template PNG
  const uvW = 2048;
  const uvH = 2048;
  const uvRgba = new Uint8Array(uvW * uvH * 4);
  drawRect(uvRgba, uvW, uvH, 0, 0, uvW, uvH, 18, 22, 32, 255);
  for (const z of Object.values(uvZones.zones)) {
    const hex = z.color.slice(1);
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    drawRect(uvRgba, uvW, uvH, z.x * uvW, z.y * uvH, z.width * uvW, z.height * uvH, r, g, b, 45);
    drawBorder(uvRgba, uvW, uvH, z.x * uvW, z.y * uvH, z.width * uvW, z.height * uvH, 6, r, g, b, 255);
  }
  await fs.writeFile(path.join(uvDir, "uv_template_2048.png"), encodeRgbaPng(uvW, uvH, uvRgba));

  // 2. Valid Sample Preset
  const validDir = path.join(root, "samples", "valid-preset");
  const validAssetsDir = path.join(validDir, "assets");
  await fs.mkdir(validAssetsDir, { recursive: true });

  // preview.png (512x512)
  const prevRgba = new Uint8Array(512 * 512 * 4);
  drawRect(prevRgba, 512, 512, 0, 0, 512, 512, 22, 26, 40, 255);
  drawRect(prevRgba, 512, 512, 40, 140, 432, 232, 236, 72, 153, 255);
  drawRect(prevRgba, 512, 512, 80, 180, 352, 152, 56, 189, 248, 255);
  await fs.writeFile(path.join(validDir, "preview.png"), encodeRgbaPng(512, 512, prevRgba));

  // assets/decal_hero.png (256x256 synthetic anime/geometric decal)
  const heroRgba = new Uint8Array(256 * 256 * 4);
  drawRect(heroRgba, 256, 256, 16, 16, 224, 224, 244, 114, 182, 235);
  drawRect(heroRgba, 256, 256, 48, 48, 160, 160, 255, 255, 255, 255);
  drawRect(heroRgba, 256, 256, 80, 80, 96, 96, 56, 189, 248, 255);
  await fs.writeFile(
    path.join(validAssetsDir, "decal_hero.png"),
    encodeRgbaPng(256, 256, heroRgba)
  );

  // assets/stripe_accent.png (256x128 synthetic racing stripe)
  const stripeRgba = new Uint8Array(256 * 128 * 4);
  drawRect(stripeRgba, 256, 128, 0, 20, 256, 36, 250, 204, 21, 255);
  drawRect(stripeRgba, 256, 128, 0, 72, 256, 24, 34, 211, 238, 255);
  await fs.writeFile(
    path.join(validAssetsDir, "stripe_accent.png"),
    encodeRgbaPng(256, 128, stripeRgba)
  );

  // assets/uv_mask_hood.png (128x128 mask)
  const maskRgba = new Uint8Array(128 * 128 * 4);
  drawRect(maskRgba, 128, 128, 16, 16, 96, 96, 255, 255, 255, 255);
  await fs.writeFile(
    path.join(validAssetsDir, "uv_mask_hood.png"),
    encodeRgbaPng(128, 128, maskRgba)
  );

  const heroHash = await sha256File(path.join(validAssetsDir, "decal_hero.png"));
  const stripeHash = await sha256File(path.join(validAssetsDir, "stripe_accent.png"));
  const maskHash = await sha256File(path.join(validAssetsDir, "uv_mask_hood.png"));

  const validRecipe: RecipeDocument = {
    schema_version: "1.0.0",
    project_id: "sample_sakura_coupe_01",
    canvas: {
      aspect_ratio: 1.0,
      bleed_margin: 0.015,
      background_color: "#161925ff",
    },
    layers: [
      {
        id: "layer_base_stripe",
        type: "image",
        name: "Side Speed Stripe",
        asset_ref: "assets/stripe_accent.png",
        uv_zone: "body_left",
        transform: {
          x: 0.26,
          y: 0.2,
          scale_x: 0.38,
          scale_y: 0.14,
          rotation_deg: -4,
          anchor: "center",
        },
        blend: { mode: "normal", opacity: 0.95 },
        mirror: { enabled: true, axis: "horizontal", target_zone: "body_right" },
        locked: false,
        visible: true,
        asset_sha256: stripeHash,
      },
      {
        id: "layer_hood_ai_decal",
        type: "ai_generated",
        name: "Hood Hero Emblem (BYOK)",
        asset_ref: "assets/decal_hero.png",
        uv_zone: "hood",
        transform: {
          x: 0.25,
          y: 0.51,
          scale_x: 0.24,
          scale_y: 0.24,
          rotation_deg: 0,
          anchor: "center",
        },
        blend: { mode: "normal", opacity: 1.0 },
        mirror: { enabled: false, axis: "horizontal" },
        locked: false,
        visible: true,
        ai_assisted: true,
        prompt_hash: "sha256:" + "a".repeat(64),
        mask_ref: "assets/uv_mask_hood.png",
        provider_id: "mock-byok",
        asset_sha256: heroHash,
      },
    ],
  };

  const recipePath = path.join(validDir, "recipe.json");
  await fs.writeFile(recipePath, JSON.stringify(validRecipe, null, 2) + "\n", "utf8");

  const validManifest: PresetManifest = {
    schema_version: "1.0.0",
    project_id: "sample_sakura_coupe_01",
    name: "Sakura Reference ITASHA",
    author: "ITASHA Studio Team",
    offline_only: true,
    description: "Valid reference preset using synthetic UV layers (no original game assets).",
    tags: ["itasha", "reference", "offline"],
    created_at: "2026-12-21T02:00:00.000Z",
    target: {
      game_build: "1.0.2.1",
      vehicle_id: "sample_coupe_01",
      livery_slot: "livery_01",
      uv_template_version: "1.0.0",
      texture_resolution: { width: 2048, height: 2048 },
      color_space: "sRGB",
    },
    runner_compatibility: ["vodka", "larp"],
    required_files: [
      "manifest.json",
      "recipe.json",
      "preview.png",
      "assets/decal_hero.png",
      "assets/stripe_accent.png",
      "assets/uv_mask_hood.png",
    ],
    checksums: {
      "recipe.json": await sha256File(recipePath),
      "preview.png": await sha256File(path.join(validDir, "preview.png")),
      "assets/decal_hero.png": heroHash,
      "assets/stripe_accent.png": stripeHash,
      "assets/uv_mask_hood.png": maskHash,
    },
  };

  await fs.writeFile(
    path.join(validDir, "manifest.json"),
    JSON.stringify(validManifest, null, 2) + "\n",
    "utf8"
  );

  // 3. Invalid Sample Preset (for negative tests: missing file, corrupted checksum, out-of-range normalized coords)
  const invalidDir = path.join(root, "samples", "invalid-preset");
  await fs.mkdir(invalidDir, { recursive: true });

  const invalidManifest = {
    schema_version: "1.0.0",
    project_id: "broken_sample_01",
    name: "Broken Preset Sample",
    author: "QA",
    offline_only: true,
    target: {
      game_build: "0.9.0.0",
      vehicle_id: "sample_coupe_01",
      livery_slot: "livery_01",
      uv_template_version: "1.0.0",
      texture_resolution: { width: 2048, height: 2048 },
      color_space: "sRGB",
    },
    runner_compatibility: ["vodka"],
    required_files: ["manifest.json", "recipe.json", "preview.png", "assets/missing_decal.png"],
    checksums: {
      "recipe.json": "sha256:" + "0".repeat(64),
      "preview.png": "sha256:" + "0".repeat(64),
      "assets/missing_decal.png": "sha256:" + "0".repeat(64),
    },
  };

  const invalidRecipe = {
    schema_version: "1.0.0",
    project_id: "different_project_id",
    canvas: {
      aspect_ratio: 1.0,
      bleed_margin: 0.02,
      background_color: "#000000",
    },
    layers: [
      {
        id: "bad_layer",
        type: "image",
        name: "Out Of Bounds Layer",
        asset_ref: "assets/missing_decal.png",
        uv_zone: "body_left",
        transform: {
          x: 1.5, // INVALID: > 1.0 normalized coordinate
          y: 0.5,
          scale_x: 0.5,
          scale_y: 0.5,
          rotation_deg: 0,
        },
        blend: { mode: "normal", opacity: 1.0 },
        mirror: { enabled: false, axis: "horizontal" },
        locked: false,
        visible: true,
      },
    ],
  };

  await fs.writeFile(
    path.join(invalidDir, "manifest.json"),
    JSON.stringify(invalidManifest, null, 2) + "\n",
    "utf8"
  );
  await fs.writeFile(
    path.join(invalidDir, "recipe.json"),
    JSON.stringify(invalidRecipe, null, 2) + "\n",
    "utf8"
  );

  console.log("Generated samples successfully.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
