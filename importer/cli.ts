#!/usr/bin/env node
import { SUPPORTED_GAME_BUILD, SUPPORTED_RUNNERS, type RunnerKind } from "../core/schema/types.js";
import { VEHICLE_REGISTRY } from "../core/schema/vehicles.js";
import { validateExportPackage, validatePresetDirectory } from "../core/schema/validator.node.js";
import { convertExportPackageToDds, type DdsDxgiFormat } from "../core/converter/index.js";
import { importExportPackage, listBackups, listRunnerAdapters, revertBackup } from "./index.js";

function printHelp() {
  console.log(`ITASHA Custom Importer CLI (GTA 6 Xbox Series ${SUPPORTED_GAME_BUILD} - VODKA / larp)

Usage:
  npm run importer -- <command> [options]

Commands:
  import <exportDir>      Pre-flight check and stage export package (dry-run by default)
    --runner <vodka|larp> Target runner (required)
    --mods-root <path>    Target runner mods directory (required)
    --apply               Perform actual write + backup_meta.json snapshot (disables dry-run)
    --dry-run             Force dry-run mode (default)
    --build <ver>         Expected game_build (default: ${SUPPORTED_GAME_BUILD})
    --vehicle <id>        Expected vehicle_id
    --strict-registry     Reject vehicle_id not listed in VEHICLE_REGISTRY
    --dds                 Also stage converted RGBA8_SRGB .dds files into VITASHA/<mod_id>/textures/
    --backup-root <path>  Custom backup directory (default: <mods-root>/.itasha_backups)
    --json                Emit machine-readable JSON output

  revert <target>         1-click revert from backup_meta.json or runner modsRoot
    --json                Emit machine-readable JSON output

  backups <modsRoot>      List backup snapshots under <modsRoot>/.itasha_backups
    --json                Emit machine-readable JSON output

  vehicles                List registered reference vehicle profiles and livery slots
  runners                 List supported runner layouts (VODKA / larp)
  convert-dds <exportDir> Convert validated PNG export textures to DDS/DX10
    --out <dir>           Output directory for DDS files (required)
    --format <fmt>        RGBA8_SRGB (built-in) or BC7_SRGB / BC7_UNORM / BC3_SRGB (with --texconv)
    --texconv <path>      Optional path to local texconv binary for BC7/BC3 compression
    --json                Emit machine-readable JSON output
  validate-preset <dir>   Validate unpacked preset directory (manifest + recipe + checksums)
  validate-export <dir>   Validate export package (mod_manifest + PNG dimensions + checksums)
`);
}

function getFlagValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1) return undefined;
  return args[idx + 1];
}

function hasFlag(args: string[], flag: string): boolean {
  return args.includes(flag);
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0];

  if (!cmd || cmd === "--help" || cmd === "-h") {
    printHelp();
    process.exit(0);
  }

  const jsonMode = hasFlag(args, "--json");

  if (cmd === "validate-preset") {
    const dir = args[1];
    if (!dir) {
      console.error("Missing <dir> argument.");
      process.exit(2);
    }
    const res = await validatePresetDirectory(dir);
    if (jsonMode) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`Preset valid: ${res.valid}`);
      for (const e of res.errors) console.error(`  [ERROR] ${e.code} (${e.path}): ${e.message}`);
      for (const w of res.warnings) console.warn(`  [WARN]  ${w.code} (${w.path}): ${w.message}`);
    }
    process.exit(res.valid ? 0 : 1);
  }

  if (cmd === "validate-export") {
    const dir = args[1];
    if (!dir) {
      console.error("Missing <dir> argument.");
      process.exit(2);
    }
    const build = getFlagValue(args, "--build");
    const vehicle = getFlagValue(args, "--vehicle");
    const res = await validateExportPackage(dir, {
      expectedGameBuild: build,
      expectedVehicleId: vehicle,
    });
    if (jsonMode) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`Export valid: ${res.valid}`);
      for (const e of res.errors) console.error(`  [ERROR] ${e.code} (${e.path}): ${e.message}`);
      for (const w of res.warnings) console.warn(`  [WARN]  ${w.code} (${w.path}): ${w.message}`);
    }
    process.exit(res.valid ? 0 : 1);
  }

  if (cmd === "import") {
    const exportDir = args[1];
    const runner = getFlagValue(args, "--runner") as RunnerKind | undefined;
    const modsRoot = getFlagValue(args, "--mods-root");
    if (!exportDir || !runner || !modsRoot) {
      console.error("import requires <exportDir>, --runner <vodka|larp>, and --mods-root <path>.");
      process.exit(2);
    }
    if (!SUPPORTED_RUNNERS.includes(runner)) {
      console.error(`Invalid runner '${runner}'. Must be one of: ${SUPPORTED_RUNNERS.join(", ")}`);
      process.exit(2);
    }

    const apply = hasFlag(args, "--apply") && !hasFlag(args, "--dry-run");
    const strictRegistry = hasFlag(args, "--strict-registry");
    const includeDds = hasFlag(args, "--dds");
    const result = await importExportPackage({
      exportDir,
      runner,
      modsRoot,
      backupRoot: getFlagValue(args, "--backup-root"),
      expectedGameBuild: getFlagValue(args, "--build"),
      expectedVehicleId: getFlagValue(args, "--vehicle"),
      strictRegistry,
      includeDds,
      dryRun: !apply,
    });

    if (jsonMode) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(`Import status: ${result.status} (dryRun=${result.dryRun}, runner=${result.runner})`);
      for (const e of result.preflight.errors) {
        console.error(`  [ERROR] ${e.code} (${e.path}): ${e.message}`);
      }
      for (const op of result.operations) {
        console.log(`  [${op.action.toUpperCase()}] ${op.relative_target_path}`);
      }
      if (result.backupMetaPath) {
        console.log(`  Backup snapshot: ${result.backupMetaPath}`);
      }
    }
    process.exit(result.status === "rejected" ? 1 : 0);
  }

  if (cmd === "revert") {
    const target = args[1];
    if (!target) {
      console.error("revert requires <backupMetaPathOrModsRoot>.");
      process.exit(2);
    }
    const result = await revertBackup(target);
    if (jsonMode) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(
        `Revert status: ${result.status} (restored=${result.restoredCount}, removed=${result.removedCount})`
      );
      for (const e of result.errors) {
        console.error(`  [ERROR] ${e.code} (${e.path}): ${e.message}`);
      }
    }
    process.exit(result.status === "reverted" ? 0 : 1);
  }

  if (cmd === "backups") {
    const modsRoot = args[1];
    if (!modsRoot) {
      console.error("backups requires <modsRoot>.");
      process.exit(2);
    }
    const items = await listBackups(modsRoot);
    if (jsonMode) {
      console.log(JSON.stringify(items, null, 2));
    } else {
      console.log(`Found ${items.length} backup(s):`);
      for (const item of items) {
        console.log(
          `  ${item.meta.backup_id} | ${item.meta.runner} | reverted=${item.meta.reverted} | ${item.path}`
        );
      }
    }
    process.exit(0);
  }

  if (cmd === "vehicles") {
    if (jsonMode) {
      console.log(JSON.stringify(VEHICLE_REGISTRY, null, 2));
    } else {
      console.log(`Registered vehicles (${VEHICLE_REGISTRY.length}):`);
      for (const v of VEHICLE_REGISTRY) {
        console.log(
          `  ${v.vehicle_id} | uv=${v.uv_template_version} | slots=[${v.supported_slots.join(", ")}] | ${v.display_name}`
        );
      }
    }
    process.exit(0);
  }

  if (cmd === "runners") {
    const runners = listRunnerAdapters().map((a) => ({
      runner: a.runner,
      displayName: a.displayName,
      supportedBuild: a.supportedBuild,
      defaultModsSubdir: a.defaultModsSubdir,
      layoutPattern: a.layoutPattern,
    }));
    if (jsonMode) {
      console.log(JSON.stringify(runners, null, 2));
    } else {
      console.log("Supported runners:");
      for (const r of runners) {
        console.log(`  ${r.runner} (${r.supportedBuild}): ${r.layoutPattern}`);
      }
    }
    process.exit(0);
  }

  if (cmd === "convert-dds") {
    const exportDir = args[1];
    const outDir = getFlagValue(args, "--out");
    if (!exportDir || !outDir) {
      console.error("convert-dds requires <exportDir> and --out <dir>.");
      process.exit(2);
    }
    const format = getFlagValue(args, "--format") as DdsDxgiFormat | undefined;
    const texconvPath = getFlagValue(args, "--texconv");
    const res = await convertExportPackageToDds({
      exportDir,
      outDir,
      format,
      texconvPath,
    });
    if (jsonMode) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`DDS convert ok: ${res.ok}`);
      for (const err of res.errors) console.error(`  [ERROR] ${err}`);
      for (const c of res.converted) {
        console.log(`  ${c.outputDds} (${c.width}x${c.height}, ${c.format}) ${c.sha256}`);
      }
      if (res.ddsManifestPath) console.log(`  Manifest: ${res.ddsManifestPath}`);
    }
    process.exit(res.ok ? 0 : 1);
  }

  console.error(`Unknown command '${cmd}'. Run with --help for usage.`);
  process.exit(2);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
