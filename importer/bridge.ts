import { execFile } from "node:child_process";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { deflateSync } from "node:zlib";
import { unzipSync } from "fflate";
import { decodePngToRgba } from "../core/converter/dds.js";

const execFileAsync = promisify(execFile);

function parseSemverTuple(name: string): [number, number, number] {
  const m = /v?(\d+)\.(\d+)\.(\d+)/i.exec(name);
  if (!m) return [0, 0, 0];
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function compareSemverDesc(a: string, b: string): number {
  const pa = parseSemverTuple(a);
  const pb = parseSemverTuple(b);
  for (let i = 0; i < 3; i++) {
    if (pb[i]! !== pa[i]!) return pb[i]! - pa[i]!;
  }
  return b.localeCompare(a);
}

/**
 * Resolves the newest available `vicerpf` executable without locking to a single version:
 *   1. `VICERPF_EXE` environment variable
 *   2. Newest `C:\Games\gta6-emu\vicerpf-*\**\vicerpf.exe` (by semver descending)
 *   3. `%LOCALAPPDATA%\ViceHook\vicerpf\vicerpf.exe`
 *   4. `"vicerpf"` on system `PATH`
 */
export function resolveVicerpfExe(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env.VICERPF_EXE?.trim();
  if (explicit) return explicit;

  const emuRoot = "C:\\Games\\gta6-emu";
  try {
    if (fsSync.existsSync(emuRoot)) {
      const dirs = fsSync
        .readdirSync(emuRoot, { withFileTypes: true })
        .filter((d) => d.isDirectory() && /^vicerpf/i.test(d.name))
        .map((d) => d.name)
        .sort(compareSemverDesc);

      for (const dirName of dirs) {
        const direct = path.join(emuRoot, dirName, "vicerpf.exe");
        if (fsSync.existsSync(direct)) return direct;
        const nested = path.join(emuRoot, dirName, dirName, "vicerpf.exe");
        if (fsSync.existsSync(nested)) return nested;
      }
    }
  } catch {
    // Ignore permission/read errors cleanly
  }

  const localVh = path.join(
    env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"),
    "ViceHook",
    "vicerpf",
    "vicerpf.exe"
  );
  if (fsSync.existsSync(localVh)) return localVh;

  return "vicerpf";
}

const DEFAULT_GAME_DIR =
  process.env.GTA6_GAME_DIR ?? "C:\\Games\\GTA6.Xbox.v1.0.2.1-CYBERLEEK";

const DEFAULT_STOCK_LIVERY_HASH: Record<string, string> = {
  sultan: "e2cfb6b812f8f892",
  elegy: "9020be3013f8e83b",
  akane: "9d7415f7ddac4c1c",
};

const COMPANION_MASK_TARGET: Record<string, { store: string; hash: string }> = {
  e2cfb6b812f8f892: { store: "ttdb_vehicles_loose_1_1.ttpf", hash: "2302a2cce5724211" },
  "9020be3013f8e83b": { store: "ttdb_vehicles_loose_1_1.ttpf", hash: "b96522aa8a780e8f" },
  "9d7415f7ddac4c1c": { store: "ttdb_vehicles_loose_0_1.ttpf", hash: "d88fa86c2a641bbc" },
};

function storeForHash(texHash: string): string {
  const lsb = parseInt(texHash.slice(-2), 16);
  return `ttdb_vehicles_loose_${lsb & 1}_1.ttpf`;
}

function resolveVicerpfModsRoot(runner: RunnerKind, rawModsRoot: unknown): string {
  const trimmed = typeof rawModsRoot === "string" ? rawModsRoot.trim() : "";
  if (trimmed && path.isAbsolute(trimmed)) return trimmed;
  return runner === "vodka"
    ? path.join(os.homedir(), "AppData", "Local", "VODKA", "mods")
    : path.join(os.homedir(), "AppData", "Local", "larp", "mods");
}

async function pathExistsDir(dirPath: string): Promise<boolean> {
  try {
    return (await fs.stat(dirPath)).isDirectory();
  } catch {
    return false;
  }
}

export interface ParsedVicerpfList {
  mods: Array<Record<string, unknown>>;
  conflicts: Array<Record<string, unknown>>;
}

export function parseVicerpfModListJsonl(stdout: string): ParsedVicerpfList {
  const mods: Array<Record<string, unknown>> = [];
  const conflicts: Array<Record<string, unknown>> = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith("{")) continue;
    try {
      const obj = JSON.parse(line) as Record<string, unknown>;
      if (typeof obj.name === "string" && obj.name.length > 0 && obj.conflict === undefined) {
        mods.push(obj);
      } else {
        conflicts.push(obj);
      }
    } catch {
      // Skip non-JSON lines cleanly
    }
  }
  return { mods, conflicts };
}

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]!;
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

/** Creates a valid RGBA PNG from raw RGBA bytes. */
function encodeRgbaPng(width: number, height: number, rgba: Uint8Array): Buffer {
  const rowSize = 1 + width * 4;
  const raw = Buffer.alloc(rowSize * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * rowSize;
    raw[rowOff] = 0;
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), rowOff + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const idat = deflateSync(raw, { level: 6 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makePngChunk("IHDR", ihdr),
    makePngChunk("IDAT", idat),
    makePngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Converts Studio grayscale mask.png (0=car paint, 255=decal) to GTA VI livery mask (R=128..255, B=24..0). */
function buildGtaLiveryMaskPng(studioMaskPng?: Uint8Array): Buffer {
  if (!studioMaskPng) {
    const solid = new Uint8Array(2048 * 2048 * 4);
    for (let i = 0; i < solid.length; i += 4) {
      solid[i] = 255;
      solid[i + 3] = 255;
    }
    return encodeRgbaPng(2048, 2048, solid);
  }
  const decoded = decodePngToRgba(studioMaskPng);
  const out = new Uint8Array(decoded.width * decoded.height * 4);
  for (let i = 0; i < decoded.width * decoded.height; i++) {
    const val = decoded.rgba[i * 4] ?? 0;
    out[i * 4] = Math.round(128 + (val / 255) * 127);
    out[i * 4 + 1] = 0;
    out[i * 4 + 2] = val > 12 ? 0 : 24;
    out[i * 4 + 3] = 255;
  }
  return encodeRgbaPng(decoded.width, decoded.height, out);
}
import {
  SUPPORTED_GAME_BUILD,
  SUPPORTED_RUNNERS,
  type RunnerKind,
} from "../core/schema/types.js";
import { importExportPackage, listBackups, revertBackup } from "./service.js";

const DEFAULT_PORT = 47832;
const MAX_BODY_BYTES = 64 * 1024 * 1024; // 64 MB max for 4096x4096 PNG export ZIPs

function isAllowedOrigin(origin: string | undefined): string | null {
  if (!origin) return null;
  try {
    const u = new URL(origin);
    if (
      (u.protocol === "http:" || u.protocol === "https:") &&
      (u.hostname === "localhost" || u.hostname === "127.0.0.1")
    ) {
      return origin;
    }
  } catch {
    return null;
  }
  return null;
}

function sendJson(
  res: http.ServerResponse,
  statusCode: number,
  payload: unknown,
  allowedOrigin: string | null
) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    ...(allowedOrigin ? { "Access-Control-Allow-Origin": allowedOrigin } : {}),
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    Vary: "Origin",
  });
  res.end(body);
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
      throw new Error("Request payload exceeds 64 MB limit.");
    }
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Expected JSON object body.");
  }
  return parsed as Record<string, unknown>;
}

function resolveSafeZipEntry(rootDir: string, entryPath: string): string {
  const normalized = entryPath.replace(/\\/g, "/");
  if (normalized.startsWith("/") || normalized.includes("..")) {
    throw new Error(`Unsafe ZIP entry path rejected: ${entryPath}`);
  }
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(resolvedRoot, normalized);
  if (
    resolvedTarget !== resolvedRoot &&
    !resolvedTarget.startsWith(resolvedRoot + path.sep)
  ) {
    throw new Error(`ZIP entry escapes temp root: ${entryPath}`);
  }
  return resolvedTarget;
}

/**
 * Creates a localhost-only (127.0.0.1) HTTP bridge allowing Studio UI to invoke
 * dry-run, --apply, backup listing, and 1-click revert without ever handling BYOK API keys.
 */
interface PreparedVicerpfMod {
  modName: string;
  vehicleId: string;
  targetHash: string;
  targetStore: string;
  maskHash: string | null;
  maskStore: string | null;
  tmpRoot: string;
  modDir: string;
}

async function stageVicerpfModFolder(
  body: Record<string, unknown>,
  vicerpfExe: string,
  gameDir: string
): Promise<PreparedVicerpfMod> {
  const exportZipBase64 =
    typeof body.exportZipBase64 === "string" ? body.exportZipBase64 : "";
  const rawHash = typeof body.targetHash === "string" ? body.targetHash.trim().toLowerCase() : "";
  const rawMaskHash = typeof body.maskHash === "string" ? body.maskHash.trim().toLowerCase() : "";
  const rawModName = typeof body.modName === "string" ? body.modName.trim() : "";

  if (!exportZipBase64) {
    throw new Error("Missing 'exportZipBase64' payload.");
  }
  if (rawHash && !/^[0-9a-f]{16}$/.test(rawHash)) {
    throw new Error("Target texture hash must be 16 hex characters.");
  }
  if (rawMaskHash && !/^[0-9a-f]{16}$/.test(rawMaskHash)) {
    throw new Error("Companion mask hash must be 16 hex characters.");
  }

  const zipBytes = new Uint8Array(Buffer.from(exportZipBase64, "base64"));
  const entries = unzipSync(zipBytes);
  const manifestBytes = entries["mod_manifest.json"];
  if (!manifestBytes) {
    throw new Error("Missing mod_manifest.json in export ZIP.");
  }
  const manifest = JSON.parse(Buffer.from(manifestBytes).toString("utf8")) as {
    mod_id?: string;
    target?: { vehicle_id?: string; livery_slot?: string };
    files?: { diffuse?: string; mask?: string };
  };
  const vehicleId = (manifest.target?.vehicle_id ?? "unknown").toLowerCase();
  const liverySlot = (manifest.target?.livery_slot ?? "").toLowerCase();
  const targetHash =
    rawHash ||
    (/^[0-9a-f]{16}$/.test(liverySlot) ? liverySlot : DEFAULT_STOCK_LIVERY_HASH[vehicleId] ?? "");
  if (!targetHash) {
    throw new Error(
      `No default stock livery hash mapped for '${vehicleId}'. Enter a 16-hex Target Hash or run npm run extract-vehicles -- --match-hashes.`
    );
  }

  const diffusePath = manifest.files?.diffuse ?? "textures/diffuse.png";
  const diffuseBytes = entries[diffusePath];
  if (!diffuseBytes) {
    throw new Error(`Missing diffuse PNG '${diffusePath}' in export ZIP.`);
  }
  const maskRel = manifest.files?.mask ?? manifest.files?.diffuse?.replace(/_diff\.png$/, "_mask.png") ?? "";
  const maskBytes =
    (maskRel ? entries[maskRel] : undefined) ??
    Object.entries(entries).find(([k]) => k.endsWith("_mask.png"))?.[1];

  const modName = (rawModName || `vitasha-${vehicleId}`).replace(/[^a-zA-Z0-9_-]/g, "_");
  const targetStore =
    typeof body.targetStore === "string" && /^ttdb_[a-z0-9_]+\.ttpf$/i.test(body.targetStore.trim())
      ? body.targetStore.trim()
      : storeForHash(targetHash);

  const compMask = COMPANION_MASK_TARGET[targetHash];
  const maskHash = rawMaskHash || compMask?.hash || null;
  const maskStore = maskHash
    ? typeof body.maskStore === "string" && /^ttdb_[a-z0-9_]+\.ttpf$/i.test(body.maskStore.trim())
      ? body.maskStore.trim()
      : compMask?.hash === maskHash
        ? compMask.store
        : storeForHash(maskHash)
    : null;

  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "itasha-vicerpf-"));
  try {
    const modDir = path.join(tmpRoot, modName);
    const texDst = path.join(modDir, "data", "ttdb", "vehicles", targetStore, `${targetHash}.png`);
    await fs.mkdir(path.dirname(texDst), { recursive: true });
    await fs.writeFile(texDst, diffuseBytes);

    if (maskHash && maskStore) {
      const maskDst = path.join(modDir, "data", "ttdb", "vehicles", maskStore, `${maskHash}.png`);
      await fs.mkdir(path.dirname(maskDst), { recursive: true });
      const gtaMaskPng = buildGtaLiveryMaskPng(maskBytes);
      await fs.writeFile(maskDst, gtaMaskPng);
    }

    await execFileAsync(
      vicerpfExe,
      ["mod", "init", "--name", modName, "--game", gameDir, modDir],
      { timeout: 60_000 }
    );

    return {
      modName,
      vehicleId,
      targetHash,
      targetStore,
      maskHash,
      maskStore,
      tmpRoot,
      modDir,
    };
  } catch (err) {
    await fs.rm(tmpRoot, { recursive: true, force: true });
    throw err;
  }
}

export function createImporterBridgeServer(): http.Server {
  return http.createServer(async (req, res) => {
    const allowedOrigin = isAllowedOrigin(req.headers.origin);

    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        ...(allowedOrigin ? { "Access-Control-Allow-Origin": allowedOrigin } : {}),
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        Vary: "Origin",
      });
      res.end();
      return;
    }

    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");

    try {
      if (req.method === "GET" && reqUrl.pathname === "/health") {
        const vicerpfExe = resolveVicerpfExe();
        sendJson(
          res,
          200,
          {
            ok: true,
            service: "itasha-importer-bridge",
            supportedBuild: SUPPORTED_GAME_BUILD,
            runners: SUPPORTED_RUNNERS,
            vicerpfExe,
          },
          allowedOrigin
        );
        return;
      }

      if (req.method === "GET" && reqUrl.pathname === "/api/backups") {
        const modsRoot = reqUrl.searchParams.get("modsRoot");
        if (!modsRoot) {
          sendJson(res, 400, { error: "Missing 'modsRoot' query parameter." }, allowedOrigin);
          return;
        }
        const backups = await listBackups(modsRoot);
        sendJson(res, 200, { backups }, allowedOrigin);
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/api/import") {
        const body = await readJsonBody(req);
        const runner = body.runner as RunnerKind;
        const modsRoot = typeof body.modsRoot === "string" ? body.modsRoot.trim() : "";
        const exportZipBase64 =
          typeof body.exportZipBase64 === "string" ? body.exportZipBase64 : "";
        const dryRun = typeof body.dryRun === "boolean" ? body.dryRun : true;
        const strictRegistry =
          typeof body.strictRegistry === "boolean" ? body.strictRegistry : false;
        const includeDds = typeof body.includeDds === "boolean" ? body.includeDds : false;

        if (!SUPPORTED_RUNNERS.includes(runner)) {
          sendJson(res, 400, { error: `Invalid runner '${String(runner)}'.` }, allowedOrigin);
          return;
        }
        if (!modsRoot) {
          sendJson(res, 400, { error: "Missing 'modsRoot' path." }, allowedOrigin);
          return;
        }
        if (!exportZipBase64) {
          sendJson(res, 400, { error: "Missing 'exportZipBase64' payload." }, allowedOrigin);
          return;
        }

        const zipBytes = new Uint8Array(Buffer.from(exportZipBase64, "base64"));
        const entries = unzipSync(zipBytes);
        const tmpExportDir = await fs.mkdtemp(path.join(os.tmpdir(), "itasha-bridge-export-"));

        try {
          for (const [relPath, bytes] of Object.entries(entries)) {
            if (relPath.endsWith("/")) continue;
            const dst = resolveSafeZipEntry(tmpExportDir, relPath);
            await fs.mkdir(path.dirname(dst), { recursive: true });
            await fs.writeFile(dst, bytes);
          }

          const result = await importExportPackage({
            exportDir: tmpExportDir,
            runner,
            modsRoot,
            dryRun,
            strictRegistry,
            includeDds,
          });
          sendJson(res, result.status === "rejected" ? 422 : 200, result, allowedOrigin);
        } finally {
          await fs.rm(tmpExportDir, { recursive: true, force: true });
        }
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/api/revert") {
        const body = await readJsonBody(req);
        const targetPath =
          typeof body.targetPath === "string" ? body.targetPath.trim() : "";
        if (!targetPath) {
          sendJson(res, 400, { error: "Missing 'targetPath'." }, allowedOrigin);
          return;
        }
        const result = await revertBackup(targetPath);
        sendJson(res, result.status === "rejected" ? 422 : 200, result, allowedOrigin);
        return;
      }

      if (req.method === "GET" && reqUrl.pathname === "/api/vicerpf-mods") {
        const runnerParam = (reqUrl.searchParams.get("runner") ?? "vodka") as RunnerKind;
        if (!SUPPORTED_RUNNERS.includes(runnerParam)) {
          sendJson(res, 400, { error: `Invalid runner '${String(runnerParam)}'.` }, allowedOrigin);
          return;
        }
        const resolvedVicerpfMods = resolveVicerpfModsRoot(
          runnerParam,
          reqUrl.searchParams.get("modsRoot")
        );
        if (!(await pathExistsDir(resolvedVicerpfMods))) {
          sendJson(res, 200, { ok: true, modsDir: resolvedVicerpfMods, mods: [] }, allowedOrigin);
          return;
        }
        try {
          const vicerpfExe = resolveVicerpfExe();
          const { stdout } = await execFileAsync(
            vicerpfExe,
            ["mod", "list", "--layer", runnerParam, "--mods", resolvedVicerpfMods, "--json"],
            { timeout: 30_000 }
          );
          const { mods, conflicts } = parseVicerpfModListJsonl(stdout);
          sendJson(
            res,
            200,
            { ok: true, modsDir: resolvedVicerpfMods, mods, conflicts },
            allowedOrigin
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (/no mods installed/i.test(msg)) {
            sendJson(
              res,
              200,
              { ok: true, modsDir: resolvedVicerpfMods, mods: [], conflicts: [] },
              allowedOrigin
            );
          } else {
            sendJson(res, 400, { error: msg }, allowedOrigin);
          }
        }
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/api/vicerpf-install") {
        const body = await readJsonBody(req);
        const runner = body.runner as RunnerKind;
        if (!SUPPORTED_RUNNERS.includes(runner)) {
          sendJson(res, 400, { error: `Invalid runner '${String(runner)}'.` }, allowedOrigin);
          return;
        }
        const resolvedVicerpfMods = resolveVicerpfModsRoot(runner, body.modsRoot);
        const vicerpfExe = resolveVicerpfExe();
        const staged = await stageVicerpfModFolder(body, vicerpfExe, DEFAULT_GAME_DIR);
        try {
          const { stdout, stderr } = await execFileAsync(
            vicerpfExe,
            [
              "mod",
              "install",
              DEFAULT_GAME_DIR,
              staged.modDir,
              "--layer",
              runner,
              "--mods",
              resolvedVicerpfMods,
            ],
            { timeout: 120_000 }
          );
          sendJson(
            res,
            200,
            {
              ok: true,
              modName: staged.modName,
              vehicleId: staged.vehicleId,
              targetHash: staged.targetHash,
              targetStore: staged.targetStore,
              maskHash: staged.maskHash,
              maskStore: staged.maskStore,
              layer: runner,
              output: (stdout || stderr || "Installed").trim(),
            },
            allowedOrigin
          );
        } finally {
          await fs.rm(staged.tmpRoot, { recursive: true, force: true });
        }
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/api/vicerpf-export-zip") {
        const body = await readJsonBody(req);
        const vicerpfExe = resolveVicerpfExe();
        const staged = await stageVicerpfModFolder(body, vicerpfExe, DEFAULT_GAME_DIR);
        const outZip = path.join(staged.tmpRoot, `${staged.modName}.zip`);
        try {
          await execFileAsync(
            vicerpfExe,
            ["mod", "zip", staged.modDir, "-o", outZip],
            { timeout: 60_000 }
          );
          const zipBuf = await fs.readFile(outZip);
          sendJson(
            res,
            200,
            {
              ok: true,
              fileName: `${staged.modName}.zip`,
              modName: staged.modName,
              targetHash: staged.targetHash,
              targetStore: staged.targetStore,
              maskHash: staged.maskHash,
              maskStore: staged.maskStore,
              zipBase64: zipBuf.toString("base64"),
            },
            allowedOrigin
          );
        } finally {
          await fs.rm(staged.tmpRoot, { recursive: true, force: true });
        }
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/api/vicerpf-uninstall") {
        const body = await readJsonBody(req);
        const runner = body.runner as RunnerKind;
        const modName = typeof body.modName === "string" ? body.modName.trim() : "";
        if (!SUPPORTED_RUNNERS.includes(runner)) {
          sendJson(res, 400, { error: `Invalid runner '${String(runner)}'.` }, allowedOrigin);
          return;
        }
        if (!modName) {
          sendJson(res, 400, { error: "Missing 'modName'." }, allowedOrigin);
          return;
        }
        const resolvedVicerpfMods = resolveVicerpfModsRoot(runner, body.modsRoot);
        const vicerpfExe = resolveVicerpfExe();
        const { stdout, stderr } = await execFileAsync(
          vicerpfExe,
          [
            "mod",
            "uninstall",
            DEFAULT_GAME_DIR,
            modName,
            "--layer",
            runner,
            "--mods",
            resolvedVicerpfMods,
          ],
          { timeout: 120_000 }
        );
        sendJson(
          res,
          200,
          { ok: true, modName, layer: runner, output: (stdout || stderr || "Uninstalled").trim() },
          allowedOrigin
        );
        return;
      }

      sendJson(res, 404, { error: "Not found" }, allowedOrigin);
    } catch (err) {
      sendJson(
        res,
        400,
        { error: err instanceof Error ? err.message : String(err) },
        allowedOrigin
      );
    }
  });
}

const isMainModule =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  const port = Number(process.env.ITASHA_BRIDGE_PORT ?? DEFAULT_PORT);
  const server = createImporterBridgeServer();
  server.listen(port, "127.0.0.1", () => {
    console.log(
      `ITASHA Custom Local Importer Bridge listening on http://127.0.0.1:${port} (build ${SUPPORTED_GAME_BUILD})`
    );
  });
}
