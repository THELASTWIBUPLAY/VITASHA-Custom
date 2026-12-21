import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { parsePngHeader } from "./png.js";
import {
  SUPPORTED_GAME_BUILD,
  type ModManifest,
  type PresetManifest,
  type RecipeDocument,
  type TextureResolution,
  type ValidationIssue,
  type ValidationResult,
} from "./types.js";
import {
  validateModManifest,
  validatePresetManifest,
  validateRecipeDocument,
} from "./validator.js";

export async function sha256File(filePath: string): Promise<string> {
  const buf = await fs.readFile(filePath);
  const hex = createHash("sha256").update(buf).digest("hex");
  return `sha256:${hex}`;
}

export async function verifyPngDimensions(
  filePath: string,
  expected: TextureResolution
): Promise<ValidationIssue | null> {
  const buf = await fs.readFile(filePath);
  try {
    const info = parsePngHeader(buf);
    if (info.width !== expected.width || info.height !== expected.height) {
      return {
        code: "TEXTURE_DIMENSION_MISMATCH",
        path: filePath,
        message: `Texture dimensions ${info.width}x${info.height} do not match expected ${expected.width}x${expected.height}`,
      };
    }
    return null;
  } catch (err) {
    return {
      code: "INVALID_PNG_HEADER",
      path: filePath,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

function resolveSafeChild(rootDir: string, relativePath: string): string | null {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(resolvedRoot, relativePath);
  if (
    resolvedTarget !== resolvedRoot &&
    !resolvedTarget.startsWith(resolvedRoot + path.sep)
  ) {
    return null;
  }
  return resolvedTarget;
}

async function readJsonFile(filePath: string): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    return { ok: true, data: JSON.parse(raw) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export interface PresetDirectoryReport {
  manifest?: PresetManifest;
  recipe?: RecipeDocument;
}

/**
 * Validates an unpacked preset directory (manifest.json, recipe.json, required_files, checksums).
 */
export async function validatePresetDirectory(
  presetDir: string
): Promise<ValidationResult<PresetDirectoryReport>> {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];

  const manifestPath = path.join(presetDir, "manifest.json");
  const manifestRead = await readJsonFile(manifestPath);
  if (!manifestRead.ok) {
    errors.push({
      code: "MANIFEST_READ_FAILED",
      path: "manifest.json",
      message: `Cannot read/parse manifest.json: ${manifestRead.error}`,
    });
    return { valid: false, errors, warnings };
  }

  const manifestResult = validatePresetManifest(manifestRead.data);
  errors.push(...manifestResult.errors);
  warnings.push(...manifestResult.warnings);
  if (!manifestResult.valid || !manifestResult.data) {
    return { valid: false, errors, warnings };
  }
  const manifest = manifestResult.data;

  // Check required files existence & checksums
  for (const relFile of manifest.required_files) {
    const safePath = resolveSafeChild(presetDir, relFile);
    if (!safePath) {
      errors.push({
        code: "UNSAFE_PATH",
        path: relFile,
        message: `Path escapes preset root: ${relFile}`,
      });
      continue;
    }

    try {
      const stat = await fs.stat(safePath);
      if (!stat.isFile()) {
        errors.push({
          code: "REQUIRED_FILE_NOT_FILE",
          path: relFile,
          message: `Required path is not a regular file: ${relFile}`,
        });
        continue;
      }
    } catch {
      errors.push({
        code: "MISSING_REQUIRED_FILE",
        path: relFile,
        message: `Missing required file: ${relFile}`,
      });
      continue;
    }

    const expectedHash = manifest.checksums[relFile];
    if (expectedHash) {
      const actualHash = await sha256File(safePath);
      if (actualHash !== expectedHash) {
        errors.push({
          code: "CHECKSUM_MISMATCH",
          path: relFile,
          message: `Checksum mismatch for '${relFile}': expected ${expectedHash}, got ${actualHash}`,
        });
      }
    }
  }

  // Validate recipe.json
  const recipePath = path.join(presetDir, "recipe.json");
  const recipeRead = await readJsonFile(recipePath);
  let recipe: RecipeDocument | undefined;
  if (!recipeRead.ok) {
    errors.push({
      code: "RECIPE_READ_FAILED",
      path: "recipe.json",
      message: `Cannot read/parse recipe.json: ${recipeRead.error}`,
    });
  } else {
    const recipeResult = validateRecipeDocument(recipeRead.data);
    errors.push(...recipeResult.errors);
    warnings.push(...recipeResult.warnings);
    if (recipeResult.data) {
      recipe = recipeResult.data;
      if (recipe.project_id !== manifest.project_id) {
        errors.push({
          code: "PROJECT_ID_MISMATCH",
          path: "recipe.json#/project_id",
          message: `recipe.project_id '${recipe.project_id}' does not match manifest.project_id '${manifest.project_id}'`,
        });
      }

      // Check every referenced asset in recipe layers exists inside presetDir
      for (const layer of recipe.layers) {
        if (layer.asset_ref) {
          const assetPath = resolveSafeChild(presetDir, layer.asset_ref);
          if (!assetPath) {
            errors.push({
              code: "UNSAFE_PATH",
              path: layer.asset_ref,
              message: `Layer '${layer.id}' asset_ref escapes preset root`,
            });
          } else {
            try {
              await fs.access(assetPath);
            } catch {
              errors.push({
                code: "MISSING_LAYER_ASSET",
                path: layer.asset_ref,
                message: `Layer '${layer.id}' references missing asset '${layer.asset_ref}'`,
              });
            }
          }
        }
      }
    }
  }

  return {
    valid: errors.length === 0,
    data: { manifest, recipe },
    errors,
    warnings,
  };
}

export interface ExportValidationOptions {
  expectedGameBuild?: string;
  expectedVehicleId?: string;
}

/**
 * Validates an Export Package directory (mod_manifest.json, diffuse/mask PNG dimensions, sha256 checksums).
 */
export async function validateExportPackage(
  exportDir: string,
  options: ExportValidationOptions = {}
): Promise<ValidationResult<ModManifest>> {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];

  const modManifestPath = path.join(exportDir, "mod_manifest.json");
  const modRead = await readJsonFile(modManifestPath);
  if (!modRead.ok) {
    errors.push({
      code: "MOD_MANIFEST_READ_FAILED",
      path: "mod_manifest.json",
      message: `Cannot read/parse mod_manifest.json: ${modRead.error}`,
    });
    return { valid: false, errors, warnings };
  }

  const schemaRes = validateModManifest(modRead.data);
  errors.push(...schemaRes.errors);
  warnings.push(...schemaRes.warnings);
  if (!schemaRes.valid || !schemaRes.data) {
    return { valid: false, errors, warnings };
  }
  const mod = schemaRes.data;

  const expectedBuild = options.expectedGameBuild ?? SUPPORTED_GAME_BUILD;
  if (mod.target.game_build !== expectedBuild) {
    errors.push({
      code: "GAME_BUILD_MISMATCH",
      path: "/target/game_build",
      message: `Package game_build '${mod.target.game_build}' does not match expected '${expectedBuild}'`,
    });
  }

  if (options.expectedVehicleId && mod.target.vehicle_id !== options.expectedVehicleId) {
    errors.push({
      code: "VEHICLE_ID_MISMATCH",
      path: "/target/vehicle_id",
      message: `Package vehicle_id '${mod.target.vehicle_id}' does not match expected '${options.expectedVehicleId}'`,
    });
  }

  const filesToCheck: Array<{ key: string; relPath: string }> = [
    { key: "diffuse", relPath: mod.files.diffuse },
  ];
  if (mod.files.mask) {
    filesToCheck.push({ key: "mask", relPath: mod.files.mask });
  }

  for (const item of filesToCheck) {
    const absPath = resolveSafeChild(exportDir, item.relPath);
    if (!absPath) {
      errors.push({
        code: "UNSAFE_PATH",
        path: item.relPath,
        message: `Texture path escapes export root: ${item.relPath}`,
      });
      continue;
    }

    try {
      const stat = await fs.stat(absPath);
      if (!stat.isFile()) {
        errors.push({
          code: "MISSING_TEXTURE_FILE",
          path: item.relPath,
          message: `Texture path is not a file: ${item.relPath}`,
        });
        continue;
      }
    } catch {
      errors.push({
        code: "MISSING_TEXTURE_FILE",
        path: item.relPath,
        message: `Missing texture file: ${item.relPath}`,
      });
      continue;
    }

    const expectedHash = mod.checksums[item.relPath];
    if (expectedHash) {
      const actualHash = await sha256File(absPath);
      if (actualHash !== expectedHash) {
        errors.push({
          code: "CHECKSUM_MISMATCH",
          path: item.relPath,
          message: `Checksum mismatch for '${item.relPath}': expected ${expectedHash}, got ${actualHash}`,
        });
      }
    }

    const dimIssue = await verifyPngDimensions(absPath, mod.target.texture_resolution);
    if (dimIssue) {
      errors.push({
        ...dimIssue,
        path: item.relPath,
      });
    }
  }

  return {
    valid: errors.length === 0,
    data: mod,
    errors,
    warnings,
  };
}
