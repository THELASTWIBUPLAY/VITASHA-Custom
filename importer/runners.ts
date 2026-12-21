import { SUPPORTED_GAME_BUILD, type ModManifest, type RunnerKind } from "../core/schema/types.js";

export interface PlannedRunnerFile {
  kind: "diffuse" | "mask" | "manifest" | "descriptor";
  sourceRelativePath?: string;
  generatedContent?: string;
  targetRelativePath: string;
}

export interface RunnerAdapter {
  readonly runner: RunnerKind;
  readonly displayName: string;
  readonly supportedBuild: string;
  readonly defaultModsSubdir: string;
  readonly layoutPattern: string;
  mapExportFiles(mod: ModManifest): PlannedRunnerFile[];
}

const vodkaAdapter: RunnerAdapter = {
  runner: "vodka",
  displayName: "VODKA (Xbox Series 1.0.2.1)",
  supportedBuild: SUPPORTED_GAME_BUILD,
  defaultModsSubdir: "vodka/mods",
  layoutPattern: "itasha/<vehicle_id>/textures/<livery_slot>_diff.png",
  mapExportFiles(mod) {
    const baseDir = `itasha/${mod.target.vehicle_id}`;
    const diffTarget = `${baseDir}/textures/${mod.target.livery_slot}_diff.png`;
    const maskTarget = mod.files.mask
      ? `${baseDir}/textures/${mod.target.livery_slot}_mask.png`
      : undefined;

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
        diffuse: `textures/${mod.target.livery_slot}_diff.png`,
        ...(maskTarget ? { mask: `textures/${mod.target.livery_slot}_mask.png` } : {}),
      },
      source_checksums: mod.checksums,
    };

    const files: PlannedRunnerFile[] = [
      {
        kind: "diffuse",
        sourceRelativePath: mod.files.diffuse,
        targetRelativePath: diffTarget,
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
    if (mod.files.mask && maskTarget) {
      files.push({
        kind: "mask",
        sourceRelativePath: mod.files.mask,
        targetRelativePath: maskTarget,
      });
    }
    return files;
  },
};

const larpAdapter: RunnerAdapter = {
  runner: "larp",
  displayName: "larp (Xbox Series 1.0.2.1)",
  supportedBuild: SUPPORTED_GAME_BUILD,
  defaultModsSubdir: "larp/mods",
  layoutPattern: "liveries/<vehicle_id>/<livery_slot>_diff.png",
  mapExportFiles(mod) {
    const baseDir = `liveries/${mod.target.vehicle_id}`;
    const diffTarget = `${baseDir}/${mod.target.livery_slot}_diff.png`;
    const maskTarget = mod.files.mask
      ? `${baseDir}/${mod.target.livery_slot}_mask.png`
      : undefined;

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
        diffuse: `${mod.target.livery_slot}_diff.png`,
        ...(maskTarget ? { mask: `${mod.target.livery_slot}_mask.png` } : {}),
      },
      source_checksums: mod.checksums,
    };

    const files: PlannedRunnerFile[] = [
      {
        kind: "diffuse",
        sourceRelativePath: mod.files.diffuse,
        targetRelativePath: diffTarget,
      },
      {
        kind: "manifest",
        sourceRelativePath: "mod_manifest.json",
        targetRelativePath: `${baseDir}/${mod.target.livery_slot}_manifest.json`,
      },
      {
        kind: "descriptor",
        generatedContent: JSON.stringify(descriptor, null, 2) + "\n",
        targetRelativePath: `${baseDir}/larp_slot_${mod.target.livery_slot}.json`,
      },
    ];
    if (mod.files.mask && maskTarget) {
      files.push({
        kind: "mask",
        sourceRelativePath: mod.files.mask,
        targetRelativePath: maskTarget,
      });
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
