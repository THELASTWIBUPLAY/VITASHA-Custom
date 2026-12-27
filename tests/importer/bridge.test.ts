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
import {
  buildStandaloneCatalogPatches,
  buildStandaloneVehicleXmlPatches,
  generateParityHash16,
  patchMergedLightsAndVehicleInfoXml,
  reverseHex16,
} from "../../importer/standaloneSlot.js";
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

  it("exposes PNA headers, vicerpf-live-status, and injects standalone slot XML patches cleanly", async () => {
    const preflight = await fetch(`${baseUrl}/health`, {
      method: "OPTIONS",
      headers: { Origin: "http://localhost:5173" },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-private-network")).toBe("true");

    const liveStatus = await fetch(`${baseUrl}/api/vicerpf-live-status`);
    expect(liveStatus.status).toBe(200);
    const liveJson = (await liveStatus.json()) as { ok: boolean; active: boolean };
    expect(liveJson.ok).toBe(true);
    expect(liveJson.active).toBe(false);

    expect(reverseHex16("e2cfb6b812f8f892")).toBe("92f8f812b8b6cfe2");
    expect(generateParityHash16("seed-a", 0)).toMatch(/^[0-9a-f]{15}[02468ace]$/);
    expect(generateParityHash16("seed-a", 1)).toMatch(/^[0-9a-f]{15}[13579bdf]$/);

    const sampleViXml = [
      `<\_0xD25FFB01 type="_0xD25FFB01" block="3">`,
      `  <_0xB411FA7E n="4">`,
      `    <Item type="_0x44CC9D8C">`,
      `      <name>0x1F600A09</name>`,
      `      <data>0x755D5EEE</data>`,
      `    </Item>`,
      `    <Item type="_0x57C88A9C">`,
      `      <name>0x4311516B</name>`,
      `      <_0xA4A9EFD4>0x1F600A09</_0xA4A9EFD4>`,
      `    </Item>`,
      `    <Item type="_0x0CAEF606">`,
      `      <name>0x44F1BBE2</name>`,
      `      <slot>0x46268FEE</slot>`,
      `      <_0x73B59518>0x8A5D99BF</_0x73B59518>`,
      `      <_0x61E1E572 n="2">`,
      `        <Item>0x1F600A09</Item>`,
      `        <Item>0x4311516B</Item>`,
      `      </_0x61E1E572>`,
      `    </Item>`,
      `    <Item type="_0x78814510">`,
      `      <_0x381BAF1B n="1">`,
      `        <Item>0x44F1BBE2</Item>`,
      `      </_0x381BAF1B>`,
      `    </Item>`,
      `  </_0xB411FA7E>`,
      `</_0xD25FFB01>`,
    ].join("\n").replace("\\_0x", "_0x");

    const sampleVstrXml = [
      `<_0xD25FFB01 type="_0xD25FFB01" block="9">`,
      `  <_0xB411FA7E n="1">`,
      `    <Item type="_0xF14244FD">`,
      `      <_0x09BD7C2C n="32" />`,
      `    </Item>`,
      `    <Item type="_0xB07176AB">`,
      `      <name>0x755D5EEE</name>`,
      `      <_0x8AA8268C hex="1">114272e5cca20223</_0x8AA8268C>`,
      `      <_0x5985B36D hex="1">92f8f812b8b6cfe2</_0x5985B36D>`,
      `    </Item>`,
      `  </_0xB411FA7E>`,
      `</_0xD25FFB01>`,
    ].join("\n");

    const patched = buildStandaloneVehicleXmlPatches({
      vehicleInfoXmlText: sampleViXml,
      vehicleInfoStrXmlText: sampleVstrXml,
      targetHash: "7a6b5c4d3e2f1098",
      maskHash: null,
      seed: "vitasha-unit-test",
    });

    expect(patched.clonedInfostrId).toMatch(/^0x[0-9A-F]{8}$/);
    expect(patched.clonedPartId).toMatch(/^0x[0-9A-F]{8}$/);
    expect(patched.labelHash32).toMatch(/^0x[0-9A-F]{8}$/);
    expect(patched.vehicleInfoStrXml).toContain('<_0xB411FA7E n="2">');
    expect(patched.vehicleInfoStrXml).toContain('<_0x09BD7C2C n="32" />');
    expect(patched.vehicleInfoStrXml).toContain('<Item type="_0xB07176AB" new="1">');
    expect(patched.vehicleInfoStrXml).toContain("<_0x5985B36D hex=\"1\">98102f3e4d5c6b7a</_0x5985B36D>");
    expect(patched.vehicleInfoXml).toContain('<_0xB411FA7E n="7">');
    expect(patched.vehicleInfoXml).toContain('<_0x381BAF1B n="2">');
    expect(patched.vehicleInfoXml).toContain(`<Item new="1">${patched.clonedPartId}</Item>`);
    expect(patched.vehicleInfoXml).toContain(`<Item type="_0x0CAEF606" new="1">`);

    // Regression: when the donor part ID is also referenced earlier inside a preset (_0xBF340AAB, e.g. Elegy),
    // injection must target the ModKit <_0x381BAF1B> rather than the preset array.
    const presetFirstViXml = sampleViXml.replace(
      `  <_0xB411FA7E n="4">`,
      [
        `  <_0xB411FA7E n="5">`,
        `    <Item type="_0xF5E9D7DF">`,
        `      <_0xBF340AAB n="1">`,
        `        <Item>0x44F1BBE2</Item>`,
        `      </_0xBF340AAB>`,
        `    </Item>`,
      ].join("\n")
    );
    const patchedPresetCase = buildStandaloneVehicleXmlPatches({
      vehicleInfoXmlText: presetFirstViXml,
      vehicleInfoStrXmlText: sampleVstrXml,
      targetHash: "7a6b5c4d3e2f1098",
      maskHash: null,
      seed: "vitasha-elegy-regression",
    });
    expect(patchedPresetCase.vehicleInfoXml).toContain('<_0xBF340AAB n="1">');
    expect(patchedPresetCase.vehicleInfoXml).toContain('<_0x381BAF1B n="2">');
    expect(patchedPresetCase.vehicleInfoXml).not.toMatch(
      /<_0xBF340AAB[\s\S]*new="1"[\s\S]*<\/_0xBF340AAB>/
    );

    // Verify merged lights_and_vehicleinfo + catalog_sp + catalog_unlocks_sp patches cleanly preserve sorted order
    const patchedLvi = patchMergedLightsAndVehicleInfoXml({
      lightsAndVehicleInfoXmlText: presetFirstViXml.replace(
        `    <Item type="_0x78814510">`,
        `    <Item type="_0x78814510">\n      <name>0x6E011784</name>`
      ),
      donorPartId: patchedPresetCase.donorPartId,
      donorWrapId: patchedPresetCase.donorWrapId,
      donorSecId: patchedPresetCase.donorSecId,
      donorInfostrId: patchedPresetCase.donorInfostrId,
      donorItemKey: patchedPresetCase.donorItemKey,
      kitId: "0x6E011784",
      newPartId: patchedPresetCase.clonedPartId,
      newWrapId: patchedPresetCase.clonedWrapId,
      newSecId: patchedPresetCase.clonedSecId,
      newInfostrId: patchedPresetCase.clonedInfostrId,
      newItemKey32: patchedPresetCase.itemKey32,
    });
    expect(patchedLvi).toContain('<_0x381BAF1B n="2">');
    expect(patchedLvi).toContain(`<Item new="1">${patchedPresetCase.clonedPartId}</Item>`);
    expect(patchedLvi).toContain(`<_0x73B59518>${patchedPresetCase.itemKey32}</_0x73B59518>`);

    const sampleCatalogSp = [
      `<?xml version="1.0"?>`,
      `<_0x756E62E7 type="_0x756E62E7" block="15">`,
      `  <_0x5B78DB8F n="1">`,
      `    <Item type="_0x00000100">`,
      `      <_0xC53812FF n="1">`,
      `        <Item type="_0x10B1D781"><kEY>0x00000001</kEY></Item>`,
      `      </_0xC53812FF>`,
      `    </Item>`,
      `  </_0x5B78DB8F>`,
      `  <_0x0622EDA3 type="_0xEEE7C663">`,
      `    <_0xC53812FF n="2">`,
      `    <Item type="_0x00000101">`,
      `      <_0x6098A50E>0x11111111</_0x6098A50E>`,
      `      <_0x063FA3F2 type="_0x78A842AD">`,
      `        <kEY>0x11111111</kEY>`,
      `      </_0x063FA3F2>`,
      `    </Item>`,
      `    <Item type="_0x00000101">`,
      `      <_0x6098A50E>0x8A5D99BF</_0x6098A50E>`,
      `      <_0x063FA3F2 type="_0x78A842AD">`,
      `        <kEY>0x8A5D99BF</kEY>`,
      `        <_0xA56A5DFC hex="1">0123456789abcdef</_0xA56A5DFC>`,
      `        <_0x6C42F444>0x44F1BBE2</_0x6C42F444>`,
      `      </_0x063FA3F2>`,
      `    </Item>`,
      `    </_0xC53812FF>`,
      `  </_0x0622EDA3>`,
      `  <_0x50B297C8 n="1">`,
      `    <Item type="_0x00000106">`,
      `      <_0x6098A50E>0x8A5D99BF</_0x6098A50E>`,
      `      <_0x063FA3F2 type="_0xBE8D71A3">`,
      `        <kEY>0x8A5D99BF</kEY>`,
      `        <_0xC9B8217D n="2">`,
      `          <Item type="_0x102B3CF2">`,
      `            <type>0x73186832</type>`,
      `            <_0x33429E55 n="1">`,
      `              <Item>0x9AA72CDB</Item>`,
      `            </_0x33429E55>`,
      `          </Item>`,
      `          <Item type="_0x102B3CF2">`,
      `            <type>0x1E32A1BB</type>`,
      `            <_0x33429E55 n="1">`,
      `              <Item>0x9AA72CDB</Item>`,
      `            </_0x33429E55>`,
      `          </Item>`,
      `        </_0xC9B8217D>`,
      `      </_0x063FA3F2>`,
      `    </Item>`,
      `  </_0x50B297C8>`,
      `</_0x756E62E7>`,
    ].join("\n");
    const sampleUnlocks = [
      `<?xml version="1.0"?>`,
      `<_0xF06F9EE3 type="_0xF06F9EE3" block="1">`,
      `  <_0xD7010B19 type="_0x0260AC58">`,
      `    <_0xD7010B19 n="1">`,
      `      <Item>0x8A5D99BF</Item>`,
      `    </_0xD7010B19>`,
      `  </_0xD7010B19>`,
      `</_0xF06F9EE3>`,
    ].join("\n");

    const catPatched = buildStandaloneCatalogPatches({
      catalogSpXmlText: sampleCatalogSp,
      catalogUnlocksSpXmlText: sampleUnlocks,
      donorItemKey: "0x8A5D99BF",
      donorPartId: "0x44F1BBE2",
      newItemKey32: "0x8C000001",
      newPartId: patchedPresetCase.clonedPartId,
      newLabelHash32: patchedPresetCase.labelHash32,
      seed: "vitasha-elegy-regression",
    });
    expect(catPatched.catalogSpXml).toContain('<_0xC53812FF n="3">');
    expect(catPatched.catalogSpXml).toContain('<_0x50B297C8 n="2">');
    expect(catPatched.catalogSpXml).toContain(`<Item type="_0x00000101" new="1">`);
    expect(catPatched.catalogSpXml).toContain(`<_0x6C42F444>${patchedPresetCase.clonedPartId}</_0x6C42F444>`);
    expect(catPatched.catalogSpXml).toContain(`<Item>${patchedPresetCase.labelHash32}</Item>`);
    expect(catPatched.catalogUnlocksSpXml).toContain('<_0xD7010B19 n="2">');
    expect(catPatched.catalogUnlocksSpXml).toContain(`<Item new="1">0x8C000001</Item>`);
  });

  it("supports 1-click 0 GB VITASHA/ RAM install, package listing, safe removal, and disables RPF standalone endpoint", async () => {
    const vitashaRoot = path.join(tmpRoot, "vodka-vitasha");

    const depResp = await fetch(`${baseUrl}/api/vicerpf-standalone-check`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(depResp.status).toBe(410);

    const badFolderResp = await fetch(`${baseUrl}/api/vitasha-install`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        runner: "vodka",
        vitashaRoot,
        folderName: "../escape",
        targetHash: "9020be3013f8e83b",
        exportZipBase64: "AAAA",
      }),
    });
    expect(badFolderResp.status).toBe(400);

    const assetPng = encodeRgbaPng(64, 64, new Uint8Array(64 * 64 * 4).fill(210));
    const previewPng = encodeRgbaPng(64, 64, new Uint8Array(64 * 64 * 4).fill(180));
    const bakedDiff = encodeRgbaPng(512, 512, new Uint8Array(512 * 512 * 4).fill(230));
    const bakedMask = encodeRgbaPng(512, 512, new Uint8Array(512 * 512 * 4).fill(255));
    const assetSha = await sha256Bytes(assetPng);
    const built = await buildPresetAndExportPackages({
      projectId: "vitasha_import_test",
      name: "Ibuki Slot Test",
      author: "QA",
      target: {
        game_build: "1.0.2.1",
        vehicle_id: "elegy",
        livery_slot: "9020be3013f8e83b",
        uv_template_version: "1.0.0",
        texture_resolution: { width: 512, height: 512 },
        color_space: "sRGB",
      },
      runnerCompatibility: ["vodka"],
      recipe: {
        schema_version: "1.0.0",
        project_id: "vitasha_import_test",
        canvas: { aspect_ratio: 1.0, bleed_margin: 0.015, background_color: "#00000000" },
        layers: [
          {
            id: "layer_1",
            type: "image",
            name: "Decal",
            asset_ref: "assets/decal.png",
            uv_zone: "body_left",
            transform: { x: 0.5, y: 0.5, scale_x: 0.3, scale_y: 0.3, rotation_deg: 0 },
            blend: { mode: "normal", opacity: 1 },
            mirror: { enabled: false, axis: "horizontal" },
            locked: false,
            visible: true,
            asset_sha256: assetSha,
          },
        ],
      },
      assets: new Map([["assets/decal.png", assetPng]]),
      previewPng,
      bakedDiffusePng: bakedDiff,
      bakedMaskPng: bakedMask,
    });

    const badResResp = await fetch(`${baseUrl}/api/vitasha-install`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        runner: "vodka",
        vitashaRoot,
        folderName: "Mismatch Test",
        targetHash: "9020be3013f8e83b",
        expectedWidth: 2048,
        expectedHeight: 2048,
        exportZipBase64: Buffer.from(built.exportPackageZip).toString("base64"),
      }),
    });
    expect(badResResp.status).toBe(400);

    const installResp = await fetch(`${baseUrl}/api/vitasha-install`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        runner: "vodka",
        vitashaRoot,
        folderName: "Ibuki Elegy Test",
        targetHash: "9020be3013f8e83b",
        maskHash: "b96522aa8a780e8f",
        exportZipBase64: Buffer.from(built.exportPackageZip).toString("base64"),
      }),
    });
    expect(installResp.status).toBe(200);
    const installJson = (await installResp.json()) as {
      ok: boolean;
      folderName: string;
      targetHash: string;
      targetStore: string;
      maskHash: string | null;
      maskStore: string | null;
    };
    expect(installJson.ok).toBe(true);
    expect(installJson.folderName).toBe("Ibuki_Elegy_Test");
    expect(installJson.targetHash).toBe("9020be3013f8e83b");
    expect(installJson.targetStore).toBe("data/ttdb/vehicles/ttdb_vehicles_loose_1_1.ttpf");
    expect(installJson.maskHash).toBe("b96522aa8a780e8f");
    expect(installJson.maskStore).toBe("data/ttdb/vehicles/ttdb_vehicles_loose_1_1.ttpf");

    const writtenManifest = JSON.parse(
      await fs.readFile(path.join(vitashaRoot, "Ibuki_Elegy_Test", "mod_manifest.json"), "utf8")
    ) as { part_id?: string; offline_only: boolean; target_hash: string; target_store: string };
    expect(writtenManifest.part_id).toBeUndefined();
    expect(writtenManifest.offline_only).toBe(true);
    expect(writtenManifest.target_store).toBe("data/ttdb/vehicles/ttdb_vehicles_loose_1_1.ttpf");

    // Simulate a PowerShell-created UTF-8 BOM manifest and ensure /api/vitasha-packages still parses it
    const mPath = path.join(vitashaRoot, "Ibuki_Elegy_Test", "mod_manifest.json");
    const mRaw = await fs.readFile(mPath, "utf8");
    await fs.writeFile(mPath, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(mRaw, "utf8")]));

    const listResp = await fetch(
      `${baseUrl}/api/vitasha-packages?runner=vodka&vitashaRoot=${encodeURIComponent(vitashaRoot)}`
    );
    expect(listResp.status).toBe(200);
    const listJson = (await listResp.json()) as {
      ok: boolean;
      packages: Array<{ folderName: string; targetHash: string }>;
    };
    expect(listJson.packages).toHaveLength(1);
    expect(listJson.packages[0]?.folderName).toBe("Ibuki_Elegy_Test");

    const rmResp = await fetch(`${baseUrl}/api/vitasha-remove`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ runner: "vodka", vitashaRoot, folderName: "Ibuki_Elegy_Test" }),
    });
    expect(rmResp.status).toBe(200);

    const afterList = await fetch(
      `${baseUrl}/api/vitasha-packages?runner=vodka&vitashaRoot=${encodeURIComponent(vitashaRoot)}`
    );
    const afterJson = (await afterList.json()) as { packages: unknown[] };
    expect(afterJson.packages).toEqual([]);
  });
});
