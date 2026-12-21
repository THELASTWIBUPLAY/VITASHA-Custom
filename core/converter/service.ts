import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { sha256File, validateExportPackage } from "../schema/validator.node.js";
import { encodePngToRgbaDds, parseDdsHeader, type DdsDxgiFormat } from "./dds.js";

const execFileAsync = promisify(execFile);

export interface ConvertDdsOptions {
  exportDir: string;
  outDir: string;
  format?: DdsDxgiFormat;
  /** Optional path to user's local texconv binary for BC7/BC3 hardware compression. */
  texconvPath?: string;
}

export interface ConvertedTextureRecord {
  kind: "diffuse" | "mask";
  sourcePng: string;
  outputDds: string;
  width: number;
  height: number;
  format: DdsDxgiFormat;
  sha256: string;
}

export interface ConvertDdsResult {
  ok: boolean;
  errors: string[];
  ddsManifestPath?: string;
  converted: ConvertedTextureRecord[];
}

/**
 * Post-export converter pipeline:
 * 1. Pre-validates exportDir (mod_manifest.json + PNG dimensions + sha256).
 * 2. Converts PNG textures to DDS/DX10 (built-in RGBA8_SRGB or user-supplied external texconv for BC7/BC3).
 * 3. Writes dds_manifest.json with output sha256 checksums.
 */
export async function convertExportPackageToDds(
  options: ConvertDdsOptions
): Promise<ConvertDdsResult> {
  const exportDir = path.resolve(options.exportDir);
  const outDir = path.resolve(options.outDir);
  const format: DdsDxgiFormat = options.format ?? (options.texconvPath ? "BC7_SRGB" : "RGBA8_SRGB");

  if (format !== "RGBA8_SRGB" && !options.texconvPath) {
    return {
      ok: false,
      errors: [
        `Compressed format '${format}' requires --texconv <path-to-texconv>. Omit --format or use 'RGBA8_SRGB' for pure built-in DDS packaging.`,
      ],
      converted: [],
    };
  }

  const validation = await validateExportPackage(exportDir);
  if (!validation.valid || !validation.data) {
    return {
      ok: false,
      errors: validation.errors.map((e) => `${e.code} (${e.path}): ${e.message}`),
      converted: [],
    };
  }

  const mod = validation.data;
  const texOutDir = path.join(outDir, "textures");
  await fs.mkdir(texOutDir, { recursive: true });

  const inputs: Array<{ kind: "diffuse" | "mask"; relPath: string }> = [
    { kind: "diffuse", relPath: mod.files.diffuse },
  ];
  if (mod.files.mask) {
    inputs.push({ kind: "mask", relPath: mod.files.mask });
  }

  const converted: ConvertedTextureRecord[] = [];

  for (const item of inputs) {
    const srcPngPath = path.join(exportDir, item.relPath);
    const outRelDds = item.relPath.replace(/\.png$/i, ".dds");
    const outDdsPath = path.join(outDir, outRelDds);
    await fs.mkdir(path.dirname(outDdsPath), { recursive: true });

    if (options.texconvPath) {
      const dxgiArg = format === "BC7_SRGB" ? "BC7_UNORM_SRGB" : format === "BC3_SRGB" ? "BC3_UNORM_SRGB" : "BC7_UNORM";
      await execFileAsync(options.texconvPath, [
        "-f",
        dxgiArg,
        "-y",
        "-dx10",
        "-o",
        path.dirname(outDdsPath),
        srcPngPath,
      ]);
    } else {
      const pngBytes = await fs.readFile(srcPngPath);
      const ddsBytes = encodePngToRgbaDds(pngBytes, "RGBA8_SRGB");
      await fs.writeFile(outDdsPath, ddsBytes);
    }

    const ddsHeader = parseDdsHeader(await fs.readFile(outDdsPath));
    const ddsHash = await sha256File(outDdsPath);

    converted.push({
      kind: item.kind,
      sourcePng: item.relPath,
      outputDds: outRelDds,
      width: ddsHeader.width,
      height: ddsHeader.height,
      format,
      sha256: ddsHash,
    });
  }

  const ddsManifestPath = path.join(outDir, "dds_manifest.json");
  const ddsManifest = {
    schema_version: "1.0.0",
    source_mod_id: mod.mod_id,
    game_build: mod.target.game_build,
    vehicle_id: mod.target.vehicle_id,
    livery_slot: mod.target.livery_slot,
    offline_only: true,
    format,
    converter: options.texconvPath ? "external-texconv" : "builtin-rgba8-dds",
    textures: converted,
    generated_at: new Date().toISOString(),
  };
  await fs.writeFile(ddsManifestPath, JSON.stringify(ddsManifest, null, 2) + "\n", "utf8");

  return {
    ok: true,
    errors: [],
    ddsManifestPath,
    converted,
  };
}
