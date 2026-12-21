import Ajv, { type ErrorObject, type ValidateFunction } from "ajv";
import addFormats from "ajv-formats";
import manifestSchema from "./manifest.schema.json" with { type: "json" };
import recipeSchema from "./recipe.schema.json" with { type: "json" };
import modManifestSchema from "./mod_manifest.schema.json" with { type: "json" };
import backupMetaSchema from "./backup_meta.schema.json" with { type: "json" };
import {
  SUPPORTED_GAME_BUILD,
  type BackupMeta,
  type ModManifest,
  type PresetManifest,
  type RecipeDocument,
  type ValidationIssue,
  type ValidationResult,
} from "./types.js";

const ajv = new Ajv({ allErrors: true, strict: false });
addFormats(ajv);

const validateManifestFn = ajv.compile<PresetManifest>(manifestSchema);
const validateRecipeFn = ajv.compile<RecipeDocument>(recipeSchema);
const validateModManifestFn = ajv.compile<ModManifest>(modManifestSchema);
const validateBackupMetaFn = ajv.compile<BackupMeta>(backupMetaSchema);

function mapAjvErrors(errors: ErrorObject[] | null | undefined): ValidationIssue[] {
  if (!errors || errors.length === 0) return [];
  return errors.map((err) => ({
    code: `SCHEMA_${(err.keyword ?? "INVALID").toUpperCase()}`,
    path: err.instancePath || "/",
    message: err.message ?? "Schema validation error",
  }));
}

function runSchemaCheck<T>(
  validator: ValidateFunction<T>,
  payload: unknown
): ValidationResult<T> {
  const valid = validator(payload);
  return {
    valid: Boolean(valid),
    data: valid ? (payload as T) : undefined,
    errors: mapAjvErrors(validator.errors),
    warnings: [],
  };
}

export function validatePresetManifest(payload: unknown): ValidationResult<PresetManifest> {
  const result = runSchemaCheck(validateManifestFn, payload);
  if (!result.valid || !result.data) {
    return result;
  }

  const manifest = result.data;

  // Semantic checks beyond JSON Schema
  for (const reqFile of manifest.required_files) {
    if (reqFile.startsWith("/") || reqFile.includes("..")) {
      result.errors.push({
        code: "UNSAFE_PATH",
        path: `/required_files`,
        message: `Required file path must be relative without '..': ${reqFile}`,
      });
    }
    if (reqFile !== "manifest.json" && !manifest.checksums[reqFile]) {
      result.errors.push({
        code: "MISSING_REQUIRED_CHECKSUM",
        path: `/checksums`,
        message: `Checksum entry missing for required file '${reqFile}'`,
      });
    }
  }

  for (const fileKey of Object.keys(manifest.checksums)) {
    if (fileKey.startsWith("/") || fileKey.includes("..")) {
      result.errors.push({
        code: "UNSAFE_PATH",
        path: `/checksums/${fileKey}`,
        message: `Checksum file path must be relative without '..': ${fileKey}`,
      });
    }
  }

  if (manifest.target.game_build !== SUPPORTED_GAME_BUILD) {
    result.warnings.push({
      code: "UNSUPPORTED_GAME_BUILD",
      path: "/target/game_build",
      message: `Target game_build '${manifest.target.game_build}' differs from supported build '${SUPPORTED_GAME_BUILD}'`,
    });
  }

  result.valid = result.errors.length === 0;
  return result;
}

export function validateRecipeDocument(payload: unknown): ValidationResult<RecipeDocument> {
  const result = runSchemaCheck(validateRecipeFn, payload);
  if (!result.valid || !result.data) {
    return result;
  }

  const recipe = result.data;
  const seenIds = new Set<string>();

  for (let i = 0; i < recipe.layers.length; i++) {
    const layer = recipe.layers[i];
    if (!layer) continue;

    if (seenIds.has(layer.id)) {
      result.errors.push({
        code: "DUPLICATE_LAYER_ID",
        path: `/layers/${i}/id`,
        message: `Duplicate layer id '${layer.id}'`,
      });
    }
    seenIds.add(layer.id);

    if (layer.type !== "fill" && !layer.asset_ref) {
      result.errors.push({
        code: "MISSING_ASSET_REF",
        path: `/layers/${i}/asset_ref`,
        message: `Layer '${layer.id}' of type '${layer.type}' requires non-null asset_ref`,
      });
    }

    if (layer.asset_ref && layer.asset_ref.includes("..")) {
      result.errors.push({
        code: "UNSAFE_PATH",
        path: `/layers/${i}/asset_ref`,
        message: `Layer asset_ref cannot contain '..': ${layer.asset_ref}`,
      });
    }

    if (layer.mirror.enabled && layer.mirror.target_zone === layer.uv_zone) {
      result.warnings.push({
        code: "MIRROR_SAME_ZONE",
        path: `/layers/${i}/mirror/target_zone`,
        message: `Layer '${layer.id}' mirrors onto the same zone '${layer.uv_zone}'`,
      });
    }

    if (layer.ai_assisted && !layer.prompt_hash) {
      result.warnings.push({
        code: "AI_MISSING_PROMPT_HASH",
        path: `/layers/${i}/prompt_hash`,
        message: `AI-assisted layer '${layer.id}' is recommended to include prompt_hash for provenance`,
      });
    }
  }

  result.valid = result.errors.length === 0;
  return result;
}

export function validateModManifest(payload: unknown): ValidationResult<ModManifest> {
  const result = runSchemaCheck(validateModManifestFn, payload);
  if (!result.valid || !result.data) {
    return result;
  }

  const mod = result.data;
  const expectedDiffPath = `textures/${mod.target.livery_slot}_diff.png`;
  if (mod.files.diffuse !== expectedDiffPath) {
    result.errors.push({
      code: "SLOT_DIFFUSE_PATH_MISMATCH",
      path: "/files/diffuse",
      message: `Expected diffuse path '${expectedDiffPath}' for livery_slot '${mod.target.livery_slot}', got '${mod.files.diffuse}'`,
    });
  }

  if (!mod.checksums[mod.files.diffuse]) {
    result.errors.push({
      code: "MISSING_DIFFUSE_CHECKSUM",
      path: "/checksums",
      message: `Missing checksum for diffuse texture '${mod.files.diffuse}'`,
    });
  }

  if (mod.files.mask) {
    const expectedMaskPath = `textures/${mod.target.livery_slot}_mask.png`;
    if (mod.files.mask !== expectedMaskPath) {
      result.errors.push({
        code: "SLOT_MASK_PATH_MISMATCH",
        path: "/files/mask",
        message: `Expected mask path '${expectedMaskPath}' for livery_slot '${mod.target.livery_slot}', got '${mod.files.mask}'`,
      });
    }
    if (!mod.checksums[mod.files.mask]) {
      result.errors.push({
        code: "MISSING_MASK_CHECKSUM",
        path: "/checksums",
        message: `Missing checksum for mask texture '${mod.files.mask}'`,
      });
    }
  }

  result.valid = result.errors.length === 0;
  return result;
}

export function validateBackupMeta(payload: unknown): ValidationResult<BackupMeta> {
  return runSchemaCheck(validateBackupMetaFn, payload);
}
