import { SUPPORTED_GAME_BUILD, type ModManifest, type RunnerKind } from "../core/schema/types.js";

export interface PlannedRunnerFile {
  kind: "diffuse" | "mask" | "manifest" | "descriptor" | "diffuse_dds" | "mask_dds";
  sourceRelativePath?: string;
  generatedContent?: string;
  convertPngToDdsFrom?: string;
  targetRelativePath: string;
}

export interface RunnerMapOptions {
  includeDds?: boolean;
}

export interface RunnerAdapter {
  readonly runner: RunnerKind;
  readonly displayName: string;
  readonly supportedBuild: string;
  readonly defaultModsSubdir: string;
  readonly layoutPattern: string;
  mapExportFiles(mod: ModManifest, options?: RunnerMapOptions): PlannedRunnerFile[];
}

function sanitizeModFolder(modId: string): string {
  return modId.replace(/[^a-zA-Z0-9_-]/g, "_");
}

const vodkaAdapter: RunnerAdapter = {
  runner: "vodka",
  displayName: "VODKA (Xbox Series 1.0.2.1)",
  supportedBuild: SUPPORTED_GAME_BUILD,
  defaultModsSubdir: "vodka/mods",
  layoutPattern: "VITASHA/<mod_id>/textures/<livery_slot>_diff.png",
  mapExportFiles(mod, options = {}) {
    const baseDir = `VITASHA/${sanitizeModFolder(mod.mod_id)}`;
    const diffRel = `textures/${mod.target.livery_slot}_diff.png`;
    const maskRel = mod.files.mask ? `textures/${mod.target.livery_slot}_mask.png` : undefined;
    const diffDdsRel = `textures/${mod.target.livery_slot}_diff.dds`;
    const maskDdsRel = mod.files.mask ? `textures/${mod.target.livery_slot}_mask.dds` : undefined;

    const descriptor = {
      schema_version: "1.0.0",
      runner: "vodka",
      game_build: mod.target.game_build,
      offline_only: true,
      mod_id: mod.mod_id,
      vehicle_id: mod.target.vehicle_id,
      livery_slot: mod.target.livery_slot,
      uv_template_version: mod.target.uv_template_version,
      texture_resolution: mod.target.texture_resolution,
      color_space: mod.target.color_space,
      textures: {
        diffuse: diffRel,
        ...(maskRel ? { mask: maskRel } : {}),
        ...(options.includeDds ? { diffuse_dds: diffDdsRel } : {}),
        ...(options.includeDds && maskDdsRel ? { mask_dds: maskDdsRel } : {}),
      },
      source_checksums: mod.checksums,
    };

    const files: PlannedRunnerFile[] = [
      {
        kind: "diffuse",
        sourceRelativePath: mod.files.diffuse,
        targetRelativePath: `${baseDir}/${diffRel}`,
      },
      {
        kind: "manifest",
        sourceRelativePath: "mod_manifest.json",
        targetRelativePath: `${baseDir}/mod_manifest.json`,
      },
      {
        kind: "descriptor",
        generatedContent: JSON.stringify(descriptor, null, 2) + "\n",
        targetRelativePath: `${baseDir}/vodka_slot_${mod.target.livery_slot}.json`,
      },
    ];

    if (mod.files.mask && maskRel) {
      files.push({
        kind: "mask",
        sourceRelativePath: mod.files.mask,
        targetRelativePath: `${baseDir}/${maskRel}`,
      });
    }

    if (options.includeDds) {
      files.push({
        kind: "diffuse_dds",
        convertPngToDdsFrom: mod.files.diffuse,
        targetRelativePath: `${baseDir}/${diffDdsRel}`,
      });
      if (mod.files.mask && maskDdsRel) {
        files.push({
          kind: "mask_dds",
          convertPngToDdsFrom: mod.files.mask,
          targetRelativePath: `${baseDir}/${maskDdsRel}`,
        });
      }
    }

    return files;
  },
};

const larpAdapter: RunnerAdapter = {
  runner: "larp",
  displayName: "larp (Xbox Series 1.0.2.1)",
  supportedBuild: SUPPORTED_GAME_BUILD,
  defaultModsSubdir: "larp/mods",
  layoutPattern: "VITASHA/<mod_id>/textures/<livery_slot>_diff.png",
  mapExportFiles(mod, options = {}) {
    const baseDir = `VITASHA/${sanitizeModFolder(mod.mod_id)}`;
    const diffRel = `textures/${mod.target.livery_slot}_diff.png`;
    const maskRel = mod.files.mask ? `textures/${mod.target.livery_slot}_mask.png` : undefined;
    const diffDdsRel = `textures/${mod.target.livery_slot}_diff.dds`;
    const maskDdsRel = mod.files.mask ? `textures/${mod.target.livery_slot}_mask.dds` : undefined;

    const descriptor = {
      schema_version: "1.0.0",
      runner: "larp",
      build_target: mod.target.game_build,
      offline_story_only: true,
      entry_id: mod.mod_id,
      vehicle: mod.target.vehicle_id,
      slot: mod.target.livery_slot,
      uv_template_version: mod.target.uv_template_version,
      resolution: mod.target.texture_resolution,
      color_space: mod.target.color_space,
      assets: {
        diffuse: diffRel,
        ...(maskRel ? { mask: maskRel } : {}),
        ...(options.includeDds ? { diffuse_dds: diffDdsRel } : {}),
        ...(options.includeDds && maskDdsRel ? { mask_dds: maskDdsRel } : {}),
      },
      source_checksums: mod.checksums,
    };

    const files: PlannedRunnerFile[] = [
      {
        kind: "diffuse",
        sourceRelativePath: mod.files.diffuse,
        targetRelativePath: `${baseDir}/${diffRel}`,
      },
      {
        kind: "manifest",
        sourceRelativePath: "mod_manifest.json",
        targetRelativePath: `${baseDir}/mod_manifest.json`,
      },
      {
        kind: "descriptor",
        generatedContent: JSON.stringify(descriptor, null, 2) + "\n",
        targetRelativePath: `${baseDir}/larp_slot_${mod.target.livery_slot}.json`,
      },
    ];

    if (mod.files.mask && maskRel) {
      files.push({
        kind: "mask",
        sourceRelativePath: mod.files.mask,
        targetRelativePath: `${baseDir}/${maskRel}`,
      });
    }

    if (options.includeDds) {
      files.push({
        kind: "diffuse_dds",
        convertPngToDdsFrom: mod.files.diffuse,
        targetRelativePath: `${baseDir}/${diffDdsRel}`,
      });
      if (mod.files.mask && maskDdsRel) {
        files.push({
          kind: "mask_dds",
          convertPngToDdsFrom: mod.files.mask,
          targetRelativePath: `${baseDir}/${maskDdsRel}`,
        });
      }
    }

    return files;
  },
};

const ADAPTERS: Record<RunnerKind, RunnerAdapter> = {
  vodka: vodkaAdapter,
  larp: larpAdapter,
};

export function getRunnerAdapter(runner: RunnerKind): RunnerAdapter {
  const adapter = ADAPTERS[runner];
  if (!adapter) {
    throw new Error(`Unsupported runner '${runner}'. Expected 'vodka' or 'larp'.`);
  }
  return adapter;
}

export function listRunnerAdapters(): RunnerAdapter[] {
  return [vodkaAdapter, larpAdapter];
}
