/**
 * Core data contracts and constants for ITASHA Custom Studio & Importer.
 * Target platform: GTA 6 Xbox Series build 1.0.2.1 (offline story only)
 * Supported runners: VODKA, larp
 */

export const SCHEMA_VERSION = "1.0.0" as const;
export const SUPPORTED_GAME_BUILD = "1.0.2.1" as const;
export const SUPPORTED_RUNNERS = ["vodka", "larp"] as const;

export type RunnerKind = (typeof SUPPORTED_RUNNERS)[number];
export type ColorSpace = "sRGB" | "Linear";

export const SUPPORTED_UV_ZONES = [
  "body_left",
  "body_right",
  "hood",
  "roof",
  "trunk",
  "front_bumper",
  "rear_bumper",
  "spoiler",
  "full_uv",
] as const;

export type UvZone = (typeof SUPPORTED_UV_ZONES)[number];

export type LayerType = "image" | "vector" | "fill" | "ai_generated";

export type BlendMode =
  | "normal"
  | "multiply"
  | "screen"
  | "overlay"
  | "soft_light"
  | "darken"
  | "lighten";

export type MirrorAxis = "horizontal" | "vertical";

export interface TextureResolution {
  width: number;
  height: number;
}

export interface TargetSpec {
  game_build: string;
  vehicle_id: string;
  livery_slot: string;
  uv_template_version: string;
  texture_resolution: TextureResolution;
  color_space: ColorSpace;
}

/**
 * Preset / Source Project (.g6decal ZIP) manifest.json
 */
export interface PresetManifest {
  schema_version: "1.0.0";
  project_id: string;
  name: string;
  author: string;
  offline_only?: true;
  description?: string;
  tags?: string[];
  created_at?: string;
  updated_at?: string;
  license?: string;
  target: TargetSpec;
  runner_compatibility: RunnerKind[];
  required_files: string[];
  checksums: Record<string, string>;
}

export interface RecipeCanvas {
  aspect_ratio: number;
  bleed_margin: number;
  background_color: string;
}

export interface LayerTransform {
  /** Normalized X coordinate (0.0..1.0) */
  x: number;
  /** Normalized Y coordinate (0.0..1.0) */
  y: number;
  /** Normalized width scale relative to canvas */
  scale_x: number;
  /** Normalized height scale relative to canvas */
  scale_y: number;
  /** Rotation in degrees (-360..360) */
  rotation_deg: number;
  anchor?: "center" | "top_left";
  flip_x?: boolean;
  flip_y?: boolean;
}

export interface LayerBlend {
  mode: BlendMode;
  opacity: number;
}

export interface LayerMirror {
  enabled: boolean;
  axis: MirrorAxis;
  target_zone?: UvZone;
}

export interface RecipeLayer {
  id: string;
  type: LayerType;
  name: string;
  asset_ref: string | null;
  uv_zone: UvZone;
  transform: LayerTransform;
  blend: LayerBlend;
  mirror: LayerMirror;
  locked: boolean;
  visible: boolean;
  fill_color?: string;
  /** Clips rendered pixels to the assigned UV panel silhouette / zone bounds */
  clip_to_zone?: boolean;
  /** Optional BYOK AI provenance metadata */
  ai_assisted?: boolean;
  prompt_hash?: string;
  mask_ref?: string;
  provider_id?: string;
  asset_sha256?: string;
}

/**
 * Resolution-independent normalized layer stack recipe.json
 */
export interface RecipeDocument {
  schema_version: "1.0.0";
  project_id: string;
  canvas: RecipeCanvas;
  layers: RecipeLayer[];
}

export interface AiAssetExportMetadata {
  layer_id: string;
  asset_sha256: string;
  ai_assisted: boolean;
  prompt_hash?: string;
  mask_ref?: string;
  provider_id?: string;
}

/**
 * Export Package mod_manifest.json consumed by VODKA / larp importer.
 */
export interface ModManifest {
  schema_version: "1.0.0";
  mod_id: string;
  source_project_id: string;
  name: string;
  author: string;
  offline_only: true;
  target: TargetSpec;
  runner_compatibility: RunnerKind[];
  files: {
    diffuse: string;
    mask?: string;
  };
  checksums: Record<string, string>;
  exported_at: string;
  recipe_sha256?: string;
  ai_assets_metadata?: AiAssetExportMetadata[];
}

export interface BackupOperation {
  action: "overwrote" | "created";
  relative_target_path: string;
  backup_file_path?: string;
  previous_sha256?: string;
  installed_sha256: string;
}

/**
 * Snapshot created by Importer before modifying runner mods directory.
 */
export interface BackupMeta {
  schema_version: "1.0.0";
  backup_id: string;
  created_at: string;
  runner: RunnerKind;
  game_build: string;
  mod_id: string;
  vehicle_id: string;
  livery_slot: string;
  target_mods_root: string;
  backup_dir: string;
  operations: BackupOperation[];
  reverted: boolean;
  reverted_at?: string;
}

export interface ValidationIssue {
  code: string;
  path: string;
  message: string;
}

export interface ValidationResult<T = unknown> {
  valid: boolean;
  data?: T;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
}

export interface PngHeaderInfo {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
}
