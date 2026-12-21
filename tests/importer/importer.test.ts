import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sha256File } from "../../core/schema/validator.node.js";
import { importExportPackage, listBackups, revertBackup } from "../../importer/index.js";

const execFileAsync = promisify(execFile);

async function copyDir(src: string, dst: string) {
  await fs.mkdir(dst, { recursive: true });
  const entries = await fs.readdir(src, { withFileTypes: true });
  for (const entry of entries) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      await copyDir(s, d);
    } else {
      await fs.copyFile(s, d);
    }
  }
}

describe("Importer Pipeline: Pre-flight, Dry-Run, Backup Snapshot & 1-Click Revert", () => {
  let tmpRoot: string;
  let vodkaMods: string;
  let larpMods: string;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "itasha-importer-test-"));
    vodkaMods = path.join(tmpRoot, "vodka-mods");
    larpMods = path.join(tmpRoot, "larp-mods");
    await copyDir(path.resolve("tests/fixtures/mock-runner-mods/vodka"), vodkaMods);
    await copyDir(path.resolve("tests/fixtures/mock-runner-mods/larp"), larpMods);
  });

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it("defaults to dry-run and does not mutate runner mods directory or create backups", async () => {
    const existingDiff = path.join(
      vodkaMods,
      "VITASHA/fixture_valid_01/textures/livery_01_diff.png"
    );
    const beforeHash = await sha256File(existingDiff);

    const res = await importExportPackage({
      exportDir: path.resolve("tests/fixtures/export-valid"),
      runner: "vodka",
      modsRoot: vodkaMods,
      includeDds: true,
    });

    expect(res.status).toBe("dry_run_ok");
    expect(res.dryRun).toBe(true);
    expect(res.backupMetaPath).toBeNull();
    expect(res.operations.length).toBe(6);
    expect(res.operations.find((o) => o.relative_target_path.endsWith("_diff.png"))?.action).toBe(
      "overwrote"
    );
    expect(
      res.operations.some((o) => o.relative_target_path.endsWith("vodka_slot_livery_01.json"))
    ).toBe(true);
    expect(
      res.operations.some((o) => o.relative_target_path.endsWith("livery_01_diff.dds"))
    ).toBe(true);

    const afterHash = await sha256File(existingDiff);
    expect(afterHash).toBe(beforeHash);
    expect(await listBackups(vodkaMods)).toEqual([]);
  });

  it("stages files (including .dds) on apply, writes backup_meta.json, reverts 1-click, and blocks double revert", async () => {
    const existingDiff = path.join(
      vodkaMods,
      "VITASHA/fixture_valid_01/textures/livery_01_diff.png"
    );
    const originalHash = await sha256File(existingDiff);
    const newDiffSrc = path.resolve("tests/fixtures/export-valid/textures/livery_01_diff.png");
    const newDiffHash = await sha256File(newDiffSrc);

    const applyRes = await importExportPackage({
      exportDir: path.resolve("tests/fixtures/export-valid"),
      runner: "vodka",
      modsRoot: vodkaMods,
      includeDds: true,
      dryRun: false,
    });

    expect(applyRes.status).toBe("applied");
    expect(applyRes.backupMetaPath).not.toBeNull();
    expect(applyRes.backupMeta?.reverted).toBe(false);
    expect(await sha256File(existingDiff)).toBe(newDiffHash);

    const maskDest = path.join(
      vodkaMods,
      "VITASHA/fixture_valid_01/textures/livery_01_mask.png"
    );
    const diffDdsDest = path.join(
      vodkaMods,
      "VITASHA/fixture_valid_01/textures/livery_01_diff.dds"
    );
    const descriptorDest = path.join(
      vodkaMods,
      "VITASHA/fixture_valid_01/vodka_slot_livery_01.json"
    );
    await expect(fs.stat(maskDest)).resolves.toBeDefined();
    await expect(fs.stat(diffDdsDest)).resolves.toBeDefined();
    const descriptorJson = JSON.parse(await fs.readFile(descriptorDest, "utf8"));
    expect(descriptorJson.runner).toBe("vodka");
    expect(descriptorJson.offline_only).toBe(true);
    expect(descriptorJson.textures.diffuse_dds).toBe("textures/livery_01_diff.dds");

    // 1-click revert using modsRoot
    const revertRes = await revertBackup(vodkaMods);
    expect(revertRes.status).toBe("reverted");
    expect(revertRes.restoredCount).toBe(1);
    expect(revertRes.removedCount).toBe(5);
    expect(revertRes.backupMeta?.reverted).toBe(true);
    expect(await sha256File(existingDiff)).toBe(originalHash);
    await expect(fs.stat(maskDest)).rejects.toThrow();
    await expect(fs.stat(diffDdsDest)).rejects.toThrow();
    await expect(fs.stat(descriptorDest)).rejects.toThrow();

    // Double-revert guard
    const secondRevert = await revertBackup(applyRes.backupMetaPath!);
    expect(secondRevert.status).toBe("rejected");
    expect(secondRevert.errors.map((e) => e.code)).toContain("ALREADY_REVERTED");
  });

  it("supports larp runner staging and 1-click revert", async () => {
    const existingLarpDiff = path.join(
      larpMods,
      "VITASHA/fixture_valid_01/textures/livery_01_diff.png"
    );
    const originalHash = await sha256File(existingLarpDiff);

    const res = await importExportPackage({
      exportDir: path.resolve("tests/fixtures/export-valid"),
      runner: "larp",
      modsRoot: larpMods,
      dryRun: false,
    });

    expect(res.status).toBe("applied");
    expect(res.backupMeta?.runner).toBe("larp");

    const larpDescriptor = path.join(
      larpMods,
      "VITASHA/fixture_valid_01/larp_slot_livery_01.json"
    );
    const larpJson = JSON.parse(await fs.readFile(larpDescriptor, "utf8"));
    expect(larpJson.runner).toBe("larp");
    expect(larpJson.offline_story_only).toBe(true);

    const rev = await revertBackup(res.backupMetaPath!);
    expect(rev.status).toBe("reverted");
    expect(await sha256File(existingLarpDiff)).toBe(originalHash);
    await expect(fs.stat(larpDescriptor)).rejects.toThrow();
  });

  it("rejects corrupt checksum, build mismatch, missing file, bad dimensions, and incompatible runner", async () => {
    const cases: Array<{ fixture: string; runner: "vodka" | "larp"; expectedCode: string }> = [
      { fixture: "export-bad-checksum", runner: "vodka", expectedCode: "CHECKSUM_MISMATCH" },
      { fixture: "export-bad-build", runner: "vodka", expectedCode: "GAME_BUILD_MISMATCH" },
      { fixture: "export-missing-file", runner: "vodka", expectedCode: "MISSING_TEXTURE_FILE" },
      { fixture: "export-bad-dimensions", runner: "vodka", expectedCode: "TEXTURE_DIMENSION_MISMATCH" },
      { fixture: "export-vodka-only", runner: "larp", expectedCode: "RUNNER_INCOMPATIBLE" },
    ];

    for (const c of cases) {
      const res = await importExportPackage({
        exportDir: path.resolve("tests/fixtures", c.fixture),
        runner: c.runner,
        modsRoot: c.runner === "vodka" ? vodkaMods : larpMods,
        dryRun: false,
      });

      expect(res.status).toBe("rejected");
      expect(res.backupMetaPath).toBeNull();
      expect(res.preflight.errors.map((e) => e.code)).toContain(c.expectedCode);
    }
  });

  it("runs importer CLI in dry-run, --apply, and revert modes cleanly", async () => {
    const cliPath = path.resolve("importer/cli.ts");
    const tsxCli = path.resolve("node_modules/tsx/dist/cli.mjs");
    const exportDir = path.resolve("tests/fixtures/export-valid");

    const dry = await execFileAsync(process.execPath, [
      tsxCli,
      cliPath,
      "import",
      exportDir,
      "--runner",
      "vodka",
      "--mods-root",
      vodkaMods,
      "--json",
    ]);
    const dryParsed = JSON.parse(dry.stdout);
    expect(dryParsed.status).toBe("dry_run_ok");
    expect(dryParsed.dryRun).toBe(true);

    const applied = await execFileAsync(process.execPath, [
      tsxCli,
      cliPath,
      "import",
      exportDir,
      "--runner",
      "vodka",
      "--mods-root",
      vodkaMods,
      "--apply",
      "--json",
    ]);
    const appliedParsed = JSON.parse(applied.stdout);
    expect(appliedParsed.status).toBe("applied");

    const reverted = await execFileAsync(process.execPath, [
      tsxCli,
      cliPath,
      "revert",
      vodkaMods,
      "--json",
    ]);
    const revertedParsed = JSON.parse(reverted.stdout);
    expect(revertedParsed.status).toBe("reverted");
  });
});
