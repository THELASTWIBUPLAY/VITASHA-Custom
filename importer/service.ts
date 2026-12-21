import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { sha256Bytes, sha256Text } from "../core/schema/checksum.js";
import { encodePngToRgbaDds } from "../core/converter/dds.js";
import { validateTargetAgainstRegistry } from "../core/schema/vehicles.js";
import {
  SCHEMA_VERSION,
  SUPPORTED_GAME_BUILD,
  type BackupMeta,
  type BackupOperation,
  type ModManifest,
  type RunnerKind,
  type ValidationIssue,
} from "../core/schema/types.js";
import { validateBackupMeta } from "../core/schema/validator.js";
import { sha256File, validateExportPackage } from "../core/schema/validator.node.js";
import { getRunnerAdapter, type PlannedRunnerFile } from "./runners.js";

export interface PreflightOptions {
  runner: RunnerKind;
  expectedGameBuild?: string;
  expectedVehicleId?: string;
  strictRegistry?: boolean;
  includeDds?: boolean;
}

export interface PreflightReport {
  ok: boolean;
  modManifest?: ModManifest;
  plannedFiles: PlannedRunnerFile[];
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
}

export interface ImportOptions extends PreflightOptions {
  exportDir: string;
  modsRoot: string;
  backupRoot?: string;
  /** Default true for safety; must explicitly pass false to write to runner modsRoot. */
  dryRun?: boolean;
}

export interface ImportResult {
  status: "rejected" | "dry_run_ok" | "applied";
  dryRun: boolean;
  runner: RunnerKind;
  preflight: PreflightReport;
  operations: BackupOperation[];
  backupMetaPath: string | null;
  backupMeta?: BackupMeta;
}

export interface RevertResult {
  status: "reverted" | "rejected";
  backupMetaPath: string;
  restoredCount: number;
  removedCount: number;
  errors: ValidationIssue[];
  backupMeta?: BackupMeta;
}

function resolveSafePath(rootDir: string, relPath: string): string {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(resolvedRoot, relPath);
  if (
    resolvedTarget !== resolvedRoot &&
    !resolvedTarget.startsWith(resolvedRoot + path.sep)
  ) {
    throw new Error(`Unsafe path escape attempt: ${relPath}`);
  }
  return resolvedTarget;
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    const stat = await fs.stat(filePath);
    return stat.isFile();
  } catch {
    return false;
  }
}

export async function runPreflightChecks(
  exportDir: string,
  options: PreflightOptions
): Promise<PreflightReport> {
  const expectedBuild = options.expectedGameBuild ?? SUPPORTED_GAME_BUILD;
  const validation = await validateExportPackage(exportDir, {
    expectedGameBuild: expectedBuild,
    expectedVehicleId: options.expectedVehicleId,
  });

  const errors = [...validation.errors];
  const warnings = [...validation.warnings];

  if (!validation.data) {
    return {
      ok: false,
      plannedFiles: [],
      errors,
      warnings,
    };
  }

  const mod = validation.data;
  if (!mod.runner_compatibility.includes(options.runner)) {
    errors.push({
      code: "RUNNER_INCOMPATIBLE",
      path: "/runner_compatibility",
      message: `Mod '${mod.mod_id}' is not compatible with runner '${options.runner}' (supports: ${mod.runner_compatibility.join(", ")})`,
    });
  }

  if (mod.offline_only !== true) {
    errors.push({
      code: "ONLINE_MOD_REJECTED",
      path: "/offline_only",
      message: "Only offline_only=true story packages are permitted by importer",
    });
  }

  const registryCheck = validateTargetAgainstRegistry(
    mod.target,
    options.strictRegistry ?? false
  );
  errors.push(...registryCheck.errors);
  warnings.push(...registryCheck.warnings);

  const adapter = getRunnerAdapter(options.runner);
  const plannedFiles =
    errors.length === 0
      ? adapter.mapExportFiles(mod, { includeDds: options.includeDds ?? false })
      : [];

  return {
    ok: errors.length === 0,
    modManifest: mod,
    plannedFiles,
    errors,
    warnings,
  };
}

export async function importExportPackage(options: ImportOptions): Promise<ImportResult> {
  const dryRun = options.dryRun ?? true; // Safe dry-run by default!
  const exportDir = path.resolve(options.exportDir);
  const modsRoot = path.resolve(options.modsRoot);

  const preflight = await runPreflightChecks(exportDir, {
    runner: options.runner,
    expectedGameBuild: options.expectedGameBuild,
    expectedVehicleId: options.expectedVehicleId,
    strictRegistry: options.strictRegistry,
    includeDds: options.includeDds,
  });

  if (!preflight.ok || !preflight.modManifest) {
    return {
      status: "rejected",
      dryRun,
      runner: options.runner,
      preflight,
      operations: [],
      backupMetaPath: null,
    };
  }

  const mod = preflight.modManifest;
  const operations: BackupOperation[] = [];
  const ddsCache = new Map<string, Uint8Array>();

  for (const filePlan of preflight.plannedFiles) {
    const dstPath = resolveSafePath(modsRoot, filePlan.targetRelativePath);
    let installedSha: string;
    if (filePlan.generatedContent !== undefined) {
      installedSha = await sha256Text(filePlan.generatedContent);
    } else if (filePlan.convertPngToDdsFrom) {
      const srcPngPath = resolveSafePath(exportDir, filePlan.convertPngToDdsFrom);
      const pngBytes = await fs.readFile(srcPngPath);
      const ddsBytes = encodePngToRgbaDds(pngBytes, "RGBA8_SRGB");
      ddsCache.set(filePlan.targetRelativePath, ddsBytes);
      installedSha = await sha256Bytes(ddsBytes);
    } else if (filePlan.sourceRelativePath) {
      const srcPath = resolveSafePath(exportDir, filePlan.sourceRelativePath);
      installedSha = await sha256File(srcPath);
    } else {
      throw new Error(`Invalid file plan for '${filePlan.targetRelativePath}': no source or content`);
    }

    const exists = await fileExists(dstPath);

    if (exists) {
      const prevSha = await sha256File(dstPath);
      operations.push({
        action: "overwrote",
        relative_target_path: filePlan.targetRelativePath,
        previous_sha256: prevSha,
        installed_sha256: installedSha,
      });
    } else {
      operations.push({
        action: "created",
        relative_target_path: filePlan.targetRelativePath,
        installed_sha256: installedSha,
      });
    }
  }

  if (dryRun) {
    return {
      status: "dry_run_ok",
      dryRun: true,
      runner: options.runner,
      preflight,
      operations,
      backupMetaPath: null,
    };
  }

  // Apply mode: snapshot backup_meta.json and existing files BEFORE overwriting target!
  const backupId = `${options.runner}_${mod.target.vehicle_id}_${mod.target.livery_slot}_${Date.now()}_${randomUUID().slice(0, 8)}`;
  const backupRoot = options.backupRoot
    ? path.resolve(options.backupRoot)
    : path.join(modsRoot, ".itasha_backups");
  const backupDir = path.join(backupRoot, backupId);
  const backupFilesDir = path.join(backupDir, "files");
  await fs.mkdir(backupFilesDir, { recursive: true });

  for (const op of operations) {
    if (op.action === "overwrote") {
      const existingTarget = resolveSafePath(modsRoot, op.relative_target_path);
      const snapshotTarget = resolveSafePath(backupFilesDir, op.relative_target_path);
      await fs.mkdir(path.dirname(snapshotTarget), { recursive: true });
      await fs.copyFile(existingTarget, snapshotTarget);
      op.backup_file_path = snapshotTarget;
    }
  }

  const backupMeta: BackupMeta = {
    schema_version: SCHEMA_VERSION,
    backup_id: backupId,
    created_at: new Date().toISOString(),
    runner: options.runner,
    game_build: mod.target.game_build,
    mod_id: mod.mod_id,
    vehicle_id: mod.target.vehicle_id,
    livery_slot: mod.target.livery_slot,
    target_mods_root: modsRoot,
    backup_dir: backupDir,
    operations,
    reverted: false,
  };

  const backupMetaPath = path.join(backupDir, "backup_meta.json");
  await fs.writeFile(backupMetaPath, JSON.stringify(backupMeta, null, 2) + "\n", "utf8");

  // Stage files into target runner modsRoot
  for (let i = 0; i < preflight.plannedFiles.length; i++) {
    const filePlan = preflight.plannedFiles[i];
    const op = operations[i];
    if (!filePlan || !op) continue;

    const dstPath = resolveSafePath(modsRoot, filePlan.targetRelativePath);
    await fs.mkdir(path.dirname(dstPath), { recursive: true });
    if (filePlan.generatedContent !== undefined) {
      await fs.writeFile(dstPath, filePlan.generatedContent, "utf8");
    } else if (filePlan.convertPngToDdsFrom) {
      const ddsBytes = ddsCache.get(filePlan.targetRelativePath);
      if (!ddsBytes) {
        throw new Error(`Missing prepared DDS buffer for '${filePlan.targetRelativePath}'`);
      }
      await fs.writeFile(dstPath, ddsBytes);
    } else if (filePlan.sourceRelativePath) {
      const srcPath = resolveSafePath(exportDir, filePlan.sourceRelativePath);
      await fs.copyFile(srcPath, dstPath);
    }

    // Post-write integrity check
    const writtenHash = await sha256File(dstPath);
    if (writtenHash !== op.installed_sha256) {
      throw new Error(
        `Post-install verification failed for '${filePlan.targetRelativePath}': expected ${op.installed_sha256}, got ${writtenHash}`
      );
    }
  }

  return {
    status: "applied",
    dryRun: false,
    runner: options.runner,
    preflight,
    operations,
    backupMetaPath,
    backupMeta,
  };
}

async function pruneEmptyParents(startDir: string, stopAtRoot: string): Promise<void> {
  const resolvedRoot = path.resolve(stopAtRoot);
  let current = path.resolve(startDir);
  while (current !== resolvedRoot && current.startsWith(resolvedRoot + path.sep)) {
    const entries = await fs.readdir(current);
    if (entries.length > 0) break;
    await fs.rmdir(current);
    current = path.dirname(current);
  }
}

export async function listBackups(modsRoot: string): Promise<Array<{ path: string; meta: BackupMeta }>> {
  const backupRoot = path.join(path.resolve(modsRoot), ".itasha_backups");
  try {
    const dirs = await fs.readdir(backupRoot, { withFileTypes: true });
    const items: Array<{ path: string; meta: BackupMeta }> = [];
    for (const entry of dirs) {
      if (!entry.isDirectory()) continue;
      const metaPath = path.join(backupRoot, entry.name, "backup_meta.json");
      try {
        const raw = await fs.readFile(metaPath, "utf8");
        const parsed = JSON.parse(raw);
        const check = validateBackupMeta(parsed);
        if (check.valid && check.data) {
          items.push({ path: metaPath, meta: check.data });
        }
      } catch {
        // Ignore malformed backup entries
      }
    }
    items.sort((a, b) => b.meta.created_at.localeCompare(a.meta.created_at));
    return items;
  } catch {
    return [];
  }
}

/**
 * 1-click revert using either a direct backup_meta.json path or a runner modsRoot (picks latest un-reverted backup).
 */
export async function revertBackup(targetPath: string): Promise<RevertResult> {
  const resolved = path.resolve(targetPath);
  let backupMetaPath = resolved;

  try {
    const stat = await fs.stat(resolved);
    if (stat.isDirectory()) {
      const directMeta = path.join(resolved, "backup_meta.json");
      if (await fileExists(directMeta)) {
        backupMetaPath = directMeta;
      } else {
        const backups = await listBackups(resolved);
        const active = backups.find((b) => !b.meta.reverted);
        if (!active) {
          return {
            status: "rejected",
            backupMetaPath: resolved,
            restoredCount: 0,
            removedCount: 0,
            errors: [
              {
                code: "NO_ACTIVE_BACKUP",
                path: resolved,
                message: "No un-reverted backup_meta.json found to revert",
              },
            ],
          };
        }
        backupMetaPath = active.path;
      }
    }
  } catch (err) {
    return {
      status: "rejected",
      backupMetaPath,
      restoredCount: 0,
      removedCount: 0,
      errors: [
        {
          code: "BACKUP_NOT_FOUND",
          path: backupMetaPath,
          message: err instanceof Error ? err.message : String(err),
        },
      ],
    };
  }

  let rawJson: unknown;
  try {
    rawJson = JSON.parse(await fs.readFile(backupMetaPath, "utf8"));
  } catch (err) {
    return {
      status: "rejected",
      backupMetaPath,
      restoredCount: 0,
      removedCount: 0,
      errors: [
        {
          code: "BACKUP_META_PARSE_ERROR",
          path: backupMetaPath,
          message: err instanceof Error ? err.message : String(err),
        },
      ],
    };
  }

  const check = validateBackupMeta(rawJson);
  if (!check.valid || !check.data) {
    return {
      status: "rejected",
      backupMetaPath,
      restoredCount: 0,
      removedCount: 0,
      errors: check.errors,
    };
  }

  const meta = check.data;
  if (meta.reverted) {
    return {
      status: "rejected",
      backupMetaPath,
      restoredCount: 0,
      removedCount: 0,
      errors: [
        {
          code: "ALREADY_REVERTED",
          path: backupMetaPath,
          message: `Backup '${meta.backup_id}' was already reverted at ${meta.reverted_at ?? "unknown"}`,
        },
      ],
      backupMeta: meta,
    };
  }

  let restoredCount = 0;
  let removedCount = 0;
  const errors: ValidationIssue[] = [];

  for (const op of [...meta.operations].reverse()) {
    const targetFile = resolveSafePath(meta.target_mods_root, op.relative_target_path);
    if (op.action === "overwrote") {
      if (!op.backup_file_path || !(await fileExists(op.backup_file_path))) {
        errors.push({
          code: "MISSING_BACKUP_SNAPSHOT",
          path: op.backup_file_path ?? op.relative_target_path,
          message: `Missing snapshot file for overwritten target '${op.relative_target_path}'`,
        });
        continue;
      }
      if (op.previous_sha256) {
        const snapHash = await sha256File(op.backup_file_path);
        if (snapHash !== op.previous_sha256) {
          errors.push({
            code: "CORRUPT_BACKUP_SNAPSHOT",
            path: op.backup_file_path,
            message: `Backup snapshot checksum mismatch for '${op.relative_target_path}'`,
          });
          continue;
        }
      }
      await fs.mkdir(path.dirname(targetFile), { recursive: true });
      await fs.copyFile(op.backup_file_path, targetFile);
      restoredCount++;
    } else if (op.action === "created") {
      if (await fileExists(targetFile)) {
        await fs.unlink(targetFile);
        await pruneEmptyParents(path.dirname(targetFile), meta.target_mods_root);
        removedCount++;
      }
    }
  }

  if (errors.length > 0) {
    return {
      status: "rejected",
      backupMetaPath,
      restoredCount,
      removedCount,
      errors,
      backupMeta: meta,
    };
  }

  const updatedMeta: BackupMeta = {
    ...meta,
    reverted: true,
    reverted_at: new Date().toISOString(),
  };
  await fs.writeFile(backupMetaPath, JSON.stringify(updatedMeta, null, 2) + "\n", "utf8");

  return {
    status: "reverted",
    backupMetaPath,
    restoredCount,
    removedCount,
    errors: [],
    backupMeta: updatedMeta,
  };
}
