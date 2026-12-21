import fs from "node:fs/promises";
import path from "node:path";
import { encodeRgbaPng } from "../core/schema/pngEncoder.js";
import { sha256File } from "../core/schema/validator.node.js";
import type { ModManifest } from "../core/schema/types.js";

async function writeExportFixture(
  dir: string,
  options: {
    modId: string;
    gameBuild: string;
    runners: Array<"vodka" | "larp">;
    corruptDiffuse?: boolean;
    omitDiffuse?: boolean;
    wrongDimensions?: boolean;
  }
) {
  const texDir = path.join(dir, "textures");
  await fs.mkdir(texDir, { recursive: true });

  const diffRel = "textures/livery_01_diff.png";
  const maskRel = "textures/livery_01_mask.png";
  const diffPath = path.join(dir, diffRel);
  const maskPath = path.join(dir, maskRel);

  const imgW = options.wrongDimensions ? 256 : 512;
  const imgH = options.wrongDimensions ? 256 : 512;

  const diffRgba = new Uint8Array(imgW * imgH * 4);
  for (let i = 0; i < diffRgba.length; i += 4) {
    diffRgba[i] = 240;
    diffRgba[i + 1] = 80;
    diffRgba[i + 2] = 160;
    diffRgba[i + 3] = 255;
  }
  const diffPng = encodeRgbaPng(imgW, imgH, diffRgba);

  const maskRgba = new Uint8Array(512 * 512 * 4);
  maskRgba.fill(255);
  const maskPng = encodeRgbaPng(512, 512, maskRgba);

  await fs.writeFile(diffPath, diffPng);
  await fs.writeFile(maskPath, maskPng);

  const diffHash = await sha256File(diffPath);
  const maskHash = await sha256File(maskPath);

  const manifest: ModManifest = {
    schema_version: "1.0.0",
    mod_id: options.modId,
    source_project_id: "sample_sakura_coupe_01",
    name: `Fixture Mod ${options.modId}`,
    author: "QA Fixtures",
    offline_only: true,
    target: {
      game_build: options.gameBuild,
      vehicle_id: "sample_coupe_01",
      livery_slot: "livery_01",
      uv_template_version: "1.0.0",
      texture_resolution: { width: 512, height: 512 },
      color_space: "sRGB",
    },
    runner_compatibility: options.runners,
    files: {
      diffuse: diffRel,
      mask: maskRel,
    },
    checksums: {
      [diffRel]: diffHash,
      [maskRel]: maskHash,
    },
    exported_at: "2026-12-21T02:00:00.000Z",
  };

  await fs.writeFile(
    path.join(dir, "mod_manifest.json"),
    JSON.stringify(manifest, null, 2) + "\n",
    "utf8"
  );

  if (options.corruptDiffuse) {
    const tampered = new Uint8Array(diffPng);
    const idx = tampered.length - 12;
    tampered[idx] = (tampered[idx] ?? 0) ^ 0xff;
    await fs.writeFile(diffPath, tampered);
  }

  if (options.omitDiffuse) {
    await fs.unlink(diffPath);
  }
}

async function main() {
  const fixturesRoot = path.resolve("tests/fixtures");
  await fs.rm(fixturesRoot, { recursive: true, force: true });

  await writeExportFixture(path.join(fixturesRoot, "export-valid"), {
    modId: "fixture_valid_01",
    gameBuild: "1.0.2.1",
    runners: ["vodka", "larp"],
  });

  await writeExportFixture(path.join(fixturesRoot, "export-bad-checksum"), {
    modId: "fixture_bad_checksum",
    gameBuild: "1.0.2.1",
    runners: ["vodka", "larp"],
    corruptDiffuse: true,
  });

  await writeExportFixture(path.join(fixturesRoot, "export-bad-build"), {
    modId: "fixture_bad_build",
    gameBuild: "1.0.1.9",
    runners: ["vodka", "larp"],
  });

  await writeExportFixture(path.join(fixturesRoot, "export-missing-file"), {
    modId: "fixture_missing_file",
    gameBuild: "1.0.2.1",
    runners: ["vodka", "larp"],
    omitDiffuse: true,
  });

  await writeExportFixture(path.join(fixturesRoot, "export-bad-dimensions"), {
    modId: "fixture_bad_dimensions",
    gameBuild: "1.0.2.1",
    runners: ["vodka", "larp"],
    wrongDimensions: true,
  });

  await writeExportFixture(path.join(fixturesRoot, "export-vodka-only"), {
    modId: "fixture_vodka_only",
    gameBuild: "1.0.2.1",
    runners: ["vodka"],
  });

  // Mock runner mods directories with pre-existing files to test snapshot & rollback
  const stockRgba = new Uint8Array(512 * 512 * 4);
  for (let i = 0; i < stockRgba.length; i += 4) {
    stockRgba[i] = 40;
    stockRgba[i + 1] = 45;
    stockRgba[i + 2] = 55;
    stockRgba[i + 3] = 255;
  }
  const stockPng = encodeRgbaPng(512, 512, stockRgba);

  const vodkaExisting = path.join(
    fixturesRoot,
    "mock-runner-mods/vodka/VITASHA/fixture_valid_01/textures/livery_01_diff.png"
  );
  await fs.mkdir(path.dirname(vodkaExisting), { recursive: true });
  await fs.writeFile(vodkaExisting, stockPng);

  const larpExisting = path.join(
    fixturesRoot,
    "mock-runner-mods/larp/VITASHA/fixture_valid_01/textures/livery_01_diff.png"
  );
  await fs.mkdir(path.dirname(larpExisting), { recursive: true });
  await fs.writeFile(larpExisting, stockPng);

  console.log("Generated importer fixtures successfully.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
