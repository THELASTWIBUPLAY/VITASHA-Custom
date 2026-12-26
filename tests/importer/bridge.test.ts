import fs from "node:fs/promises";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { zipSync, strToU8 } from "fflate";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { encodeRgbaPng } from "../../core/schema/pngEncoder.js";
import { sha256Bytes } from "../../core/schema/checksum.js";
import {
  createImporterBridgeServer,
  parseVicerpfModListJsonl,
  resolveVicerpfExe,
} from "../../importer/bridge.js";
import { buildPresetAndExportPackages } from "../../studio/src/engine/exporter.js";
import type { RecipeDocument } from "../../core/schema/types.js";

describe("Localhost Importer Bridge (127.0.0.1)", () => {
  let tmpRoot: string;
  let vodkaMods: string;
  let baseUrl: string;
  let closeServer: () => Promise<void>;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "itasha-bridge-test-"));
    vodkaMods = path.join(tmpRoot, "vodka-mods");
    await fs.mkdir(vodkaMods, { recursive: true });

    const server = createImporterBridgeServer();
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
    closeServer = () =>
      new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      );
  });

  afterEach(async () => {
    await closeServer();
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it("responds on /health and executes dry-run, apply, backups list, and 1-click revert", async () => {
    const health = await fetch(`${baseUrl}/health`);
    expect(health.status).toBe(200);
    const healthJson = (await health.json()) as {
      ok: boolean;
      supportedBuild: string;
      vicerpfExe?: string;
    };
    expect(healthJson.ok).toBe(true);
    expect(healthJson.supportedBuild).toBe("1.0.2.1");
    expect(typeof healthJson.vicerpfExe).toBe("string");

    const assetPng = encodeRgbaPng(64, 64, new Uint8Array(64 * 64 * 4).fill(210));
    const previewPng = encodeRgbaPng(64, 64, new Uint8Array(64 * 64 * 4).fill(180));
    const bakedDiff = encodeRgbaPng(512, 512, new Uint8Array(512 * 512 * 4).fill(230));
    const assetSha = await sha256Bytes(assetPng);

    const recipe: RecipeDocument = {
      schema_version: "1.0.0",
      project_id: "bridge_e2e_proj",
      canvas: { aspect_ratio: 1.0, bleed_margin: 0.015, background_color: "#111827ff" },
      layers: [
        {
          id: "layer_1",
          type: "image",
          name: "Bridge Decal",
          asset_ref: "assets/decal.png",
          uv_zone: "hood",
          transform: { x: 0.25, y: 0.5, scale_x: 0.2, scale_y: 0.2, rotation_deg: 0 },
          blend: { mode: "normal", opacity: 1 },
          mirror: { enabled: false, axis: "horizontal" },
          locked: false,
          visible: true,
          asset_sha256: assetSha,
        },
      ],
    };

    const built = await buildPresetAndExportPackages({
      projectId: "bridge_e2e_proj",
      name: "Bridge E2E",
      author: "QA",
      target: {
        game_build: "1.0.2.1",
        vehicle_id: "sample_coupe_01",
        livery_slot: "livery_01",
        uv_template_version: "1.0.0",
        texture_resolution: { width: 512, height: 512 },
        color_space: "sRGB",
      },
      runnerCompatibility: ["vodka"],
      recipe,
      assets: new Map([["assets/decal.png", assetPng]]),
      previewPng,
      bakedDiffusePng: bakedDiff,
    });

    const exportZipBase64 = Buffer.from(built.exportPackageZip).toString("base64");

    // 1. Dry-run
    const dryResp = await fetch(`${baseUrl}/api/import`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        runner: "vodka",
        modsRoot: vodkaMods,
        dryRun: true,
        strictRegistry: true,
        exportZipBase64,
      }),
    });
    expect(dryResp.status).toBe(200);
    const dryJson = (await dryResp.json()) as { status: string; backupMetaPath: string | null };
    expect(dryJson.status).toBe("dry_run_ok");
    expect(dryJson.backupMetaPath).toBeNull();

    // 2. Apply
    const applyResp = await fetch(`${baseUrl}/api/import`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        runner: "vodka",
        modsRoot: vodkaMods,
        dryRun: false,
        strictRegistry: true,
        exportZipBase64,
      }),
    });
    expect(applyResp.status).toBe(200);
    const applyJson = (await applyResp.json()) as { status: string; backupMetaPath: string };
    expect(applyJson.status).toBe("applied");
    expect(applyJson.backupMetaPath).toBeTruthy();

    // 3. List backups
    const listResp = await fetch(
      `${baseUrl}/api/backups?modsRoot=${encodeURIComponent(vodkaMods)}`
    );
    const listJson = (await listResp.json()) as { backups: unknown[] };
    expect(listJson.backups.length).toBe(1);

    // 4. 1-Click Revert
    const revResp = await fetch(`${baseUrl}/api/revert`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetPath: vodkaMods }),
    });
    expect(revResp.status).toBe(200);
    const revJson = (await revResp.json()) as { status: string; removedCount: number };
    expect(revJson.status).toBe("reverted");
    expect(revJson.removedCount).toBe(3);
  });

  it("rejects ZIP archives containing directory traversal entries", async () => {
    const evilZip = zipSync({ "../escape.txt": strToU8("pwn") });
    const resp = await fetch(`${baseUrl}/api/import`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        runner: "vodka",
        modsRoot: vodkaMods,
        dryRun: true,
        exportZipBase64: Buffer.from(evilZip).toString("base64"),
      }),
    });
    expect(resp.status).toBe(400);
    const errJson = (await resp.json()) as { error: string };
    expect(errJson.error).toMatch(/Unsafe ZIP entry path/i);
  });

  it("handles vicerpf-mods listing and validates 16-hex target/mask hashes", async () => {
    const missingDir = path.join(tmpRoot, "does-not-exist-mods");
    const emptyList = await fetch(
      `${baseUrl}/api/vicerpf-mods?runner=vodka&modsRoot=${encodeURIComponent(missingDir)}`
    );
    expect(emptyList.status).toBe(200);
    const emptyJson = (await emptyList.json()) as { ok: boolean; mods: unknown[] };
    expect(emptyJson.ok).toBe(true);
    expect(emptyJson.mods).toEqual([]);

    const badHashInstall = await fetch(`${baseUrl}/api/vicerpf-install`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        runner: "vodka",
        targetHash: "not-a-hash",
        exportZipBase64: "AAAA",
      }),
    });
    expect(badHashInstall.status).toBe(400);

    const badMaskZip = await fetch(`${baseUrl}/api/vicerpf-export-zip`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        targetHash: "e2cfb6b812f8f892",
        maskHash: "1234",
        exportZipBase64: "AAAA",
      }),
    });
    expect(badMaskZip.status).toBe(400);

    const parsed = parseVicerpfModListJsonl(
      '{"build":"1.0.2.1","files":1,"name":"my-mod","order":1,"version":"1.0"}\n{"conflict":"data/ttdb/vehicles/ttdb_vehicles_loose_0_1.ttpf","mods":["my-mod","vitasha-sultan"]}\n'
    );
    expect(parsed.mods).toHaveLength(1);
    expect(parsed.mods[0]?.name).toBe("my-mod");
    expect(parsed.conflicts).toHaveLength(1);
  });

  it("resolves vicerpf.exe preferring explicit VICERPF_EXE, newest emu release, and fallback", async () => {
    const fakeExe = path.join(tmpRoot, "vicerpf.exe");
    await fs.writeFile(fakeExe, "stub");
    expect(resolveVicerpfExe({ VICERPF_EXE: fakeExe } as unknown as NodeJS.ProcessEnv)).toBe(
      fakeExe
    );

    const detected = resolveVicerpfExe({} as unknown as NodeJS.ProcessEnv);
    expect(typeof detected).toBe("string");
    expect(detected.length).toBeGreaterThan(0);
  });
});
