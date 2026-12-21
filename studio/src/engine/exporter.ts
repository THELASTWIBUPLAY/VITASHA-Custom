import { zipSync, strToU8 } from "fflate";
import { sha256Bytes, sha256Text } from "../../../core/schema/checksum.js";
import {
  SCHEMA_VERSION,
  type AiAssetExportMetadata,
  type ModManifest,
  type PresetManifest,
  type RecipeDocument,
  type RunnerKind,
  type TargetSpec,
} from "../../../core/schema/types.js";
import {
  validateModManifest,
  validatePresetManifest,
  validateRecipeDocument,
} from "../../../core/schema/validator.js";

export interface BuildPackagesInput {
  projectId: string;
  name: string;
  author: string;
  description?: string;
  target: TargetSpec;
  runnerCompatibility: RunnerKind[];
  recipe: RecipeDocument;
  assets: Map<string, Uint8Array>;
  previewPng: Uint8Array;
  bakedDiffusePng: Uint8Array;
  bakedMaskPng?: Uint8Array;
}

export interface BuiltPackagesOutput {
  presetManifest: PresetManifest;
  modManifest: ModManifest;
  g6decalZip: Uint8Array;
  exportPackageZip: Uint8Array;
  fileChecksums: Record<string, string>;
}

/**
 * Packages both:
 * 1. Source Preset (.g6decal ZIP): manifest.json, recipe.json, preview.png, assets/*
 * 2. Export Package (ZIP): mod_manifest.json, textures/<slot>_diff.png, optional textures/<slot>_mask.png
 * Validates every schema and computes sha256 digests before returning.
 */
export async function buildPresetAndExportPackages(
  input: BuildPackagesInput
): Promise<BuiltPackagesOutput> {
  const recipeCheck = validateRecipeDocument(input.recipe);
  if (!recipeCheck.valid) {
    throw new Error(
      `Invalid recipe before export: ${recipeCheck.errors.map((e) => e.message).join("; ")}`
    );
  }

  const recipeJsonStr = JSON.stringify(input.recipe, null, 2) + "\n";
  const recipeSha = await sha256Text(recipeJsonStr);
  const previewSha = await sha256Bytes(input.previewPng);

  const requiredFiles: string[] = ["manifest.json", "recipe.json", "preview.png"];
  const presetChecksums: Record<string, string> = {
    "recipe.json": recipeSha,
    "preview.png": previewSha,
  };

  const g6decalEntries: Record<string, Uint8Array> = {
    "recipe.json": strToU8(recipeJsonStr),
    "preview.png": input.previewPng,
  };

  for (const [assetRef, bytes] of input.assets.entries()) {
    const cleanRef = assetRef.replace(/^\/+/, "");
    requiredFiles.push(cleanRef);
    presetChecksums[cleanRef] = await sha256Bytes(bytes);
    g6decalEntries[cleanRef] = bytes;
  }

  const presetManifest: PresetManifest = {
    schema_version: SCHEMA_VERSION,
    project_id: input.projectId,
    name: input.name,
    author: input.author,
    offline_only: true,
    description: input.description,
    created_at: new Date().toISOString(),
    target: input.target,
    runner_compatibility: input.runnerCompatibility,
    required_files: requiredFiles,
    checksums: presetChecksums,
  };

  const presetCheck = validatePresetManifest(presetManifest);
  if (!presetCheck.valid) {
    throw new Error(
      `Generated preset manifest failed schema validation: ${presetCheck.errors
        .map((e) => e.message)
        .join("; ")}`
    );
  }

  g6decalEntries["manifest.json"] = strToU8(JSON.stringify(presetManifest, null, 2) + "\n");

  // Build Export Package (strictly separated from source preset)
  const diffRelPath = `textures/${input.target.livery_slot}_diff.png`;
  const diffSha = await sha256Bytes(input.bakedDiffusePng);
  const modChecksums: Record<string, string> = {
    [diffRelPath]: diffSha,
  };
  const exportEntries: Record<string, Uint8Array> = {
    [diffRelPath]: input.bakedDiffusePng,
  };

  let maskRelPath: string | undefined;
  if (input.bakedMaskPng) {
    maskRelPath = `textures/${input.target.livery_slot}_mask.png`;
    modChecksums[maskRelPath] = await sha256Bytes(input.bakedMaskPng);
    exportEntries[maskRelPath] = input.bakedMaskPng;
  }

  const aiAssetsMeta: AiAssetExportMetadata[] = input.recipe.layers
    .filter((l) => l.ai_assisted && l.asset_sha256)
    .map((l) => ({
      layer_id: l.id,
      asset_sha256: l.asset_sha256!,
      ai_assisted: true,
      prompt_hash: l.prompt_hash,
      mask_ref: l.mask_ref,
      provider_id: l.provider_id,
    }));

  const modManifest: ModManifest = {
    schema_version: SCHEMA_VERSION,
    mod_id: `${input.projectId}_${input.target.livery_slot}`,
    source_project_id: input.projectId,
    name: input.name,
    author: input.author,
    offline_only: true,
    target: input.target,
    runner_compatibility: input.runnerCompatibility,
    files: {
      diffuse: diffRelPath,
      ...(maskRelPath ? { mask: maskRelPath } : {}),
    },
    checksums: modChecksums,
    exported_at: new Date().toISOString(),
    recipe_sha256: recipeSha,
    ...(aiAssetsMeta.length > 0 ? { ai_assets_metadata: aiAssetsMeta } : {}),
  };

  const modCheck = validateModManifest(modManifest);
  if (!modCheck.valid) {
    throw new Error(
      `Generated mod_manifest.json failed schema validation: ${modCheck.errors
        .map((e) => e.message)
        .join("; ")}`
    );
  }

  exportEntries["mod_manifest.json"] = strToU8(JSON.stringify(modManifest, null, 2) + "\n");

  return {
    presetManifest,
    modManifest,
    g6decalZip: zipSync(g6decalEntries, { level: 6 }),
    exportPackageZip: zipSync(exportEntries, { level: 6 }),
    fileChecksums: { ...presetChecksums, ...modChecksums },
  };
}
