import type { ModManifest, RunnerKind } from "../core/schema/types.js";

export interface PlannedRunnerFile {
  kind: "diffuse" | "mask" | "manifest";
  sourceRelativePath: string;
  targetRelativePath: string;
}

export interface RunnerAdapter {
  readonly runner: RunnerKind;
  readonly displayName: string;
  readonly defaultModsSubdir: string;
  mapExportFiles(mod: ModManifest): PlannedRunnerFile[];
}

const vodkaAdapter: RunnerAdapter = {
  runner: "vodka",
  displayName: "VODKA (Xbox Series 1.0.2.1)",
  defaultModsSubdir: "vodka/mods",
  mapExportFiles(mod) {
    const baseDir = `itasha/${mod.target.vehicle_id}`;
    const files: PlannedRunnerFile[] = [
      {
        kind: "diffuse",
        sourceRelativePath: mod.files.diffuse,
        targetRelativePath: `${baseDir}/textures/${mod.target.livery_slot}_diff.png`,
      },
      {
        kind: "manifest",
        sourceRelativePath: "mod_manifest.json",
        targetRelativePath: `${baseDir}/mod_manifest.json`,
      },
    ];
    if (mod.files.mask) {
      files.push({
        kind: "mask",
        sourceRelativePath: mod.files.mask,
        targetRelativePath: `${baseDir}/textures/${mod.target.livery_slot}_mask.png`,
      });
    }
    return files;
  },
};

const larpAdapter: RunnerAdapter = {
  runner: "larp",
  displayName: "larp (Xbox Series 1.0.2.1)",
  defaultModsSubdir: "larp/mods",
  mapExportFiles(mod) {
    const baseDir = `liveries/${mod.target.vehicle_id}`;
    const files: PlannedRunnerFile[] = [
      {
        kind: "diffuse",
        sourceRelativePath: mod.files.diffuse,
        targetRelativePath: `${baseDir}/${mod.target.livery_slot}_diff.png`,
      },
      {
        kind: "manifest",
        sourceRelativePath: "mod_manifest.json",
        targetRelativePath: `${baseDir}/${mod.target.livery_slot}_manifest.json`,
      },
    ];
    if (mod.files.mask) {
      files.push({
        kind: "mask",
        sourceRelativePath: mod.files.mask,
        targetRelativePath: `${baseDir}/${mod.target.livery_slot}_mask.png`,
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
