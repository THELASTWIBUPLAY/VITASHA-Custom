import { execFile, spawn, type ChildProcess } from "node:child_process";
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
import { parsePngHeader } from "../core/schema/png.js";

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

  const localVh = path.join(
    env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"),
    "ViceHook",
    "vicerpf",
    "vicerpf.exe"
  );
  const emuRoot = "C:\\Games\\gta6-emu";
  let bestStandAlone: { path: string; tuple: [number, number, number]; mtimeMs: number } | null = null;

  try {
    if (fsSync.existsSync(emuRoot)) {
      const dirs = fsSync
        .readdirSync(emuRoot, { withFileTypes: true })
        .filter((d) => d.isDirectory() && /^vicerpf/i.test(d.name))
        .map((d) => d.name)
        .sort(compareSemverDesc);

      for (const dirName of dirs) {
        const direct = path.join(emuRoot, dirName, "vicerpf.exe");
        const nested = path.join(emuRoot, dirName, dirName, "vicerpf.exe");
        const chosen = fsSync.existsSync(direct) ? direct : fsSync.existsSync(nested) ? nested : "";
        if (chosen) {
          bestStandAlone = {
            path: chosen,
            tuple: parseSemverTuple(dirName),
            mtimeMs: fsSync.statSync(chosen).mtimeMs,
          };
          break;
        }
      }
    }
  } catch {
    // Ignore permission/read errors cleanly
  }

  // Prefer ViceHook's bundled vicerpf when present & newer (e.g. ViceHook 0.36.0 ships vicerpf 0.16.0)
  if (fsSync.existsSync(localVh)) {
    try {
      const vhMtime = fsSync.statSync(localVh).mtimeMs;
      if (!bestStandAlone || vhMtime >= bestStandAlone.mtimeMs) {
        return localVh;
      }
    } catch {
      return localVh;
    }
  }

  if (bestStandAlone) return bestStandAlone.path;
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

/** Resolves `<runner_root>/VITASHA` for 0 GB External RAM packages (or custom override for tests). */
export function resolveVitashaRoot(runner: RunnerKind, rawVitashaRoot?: unknown): string {
  const trimmed = typeof rawVitashaRoot === "string" ? rawVitashaRoot.trim() : "";
  if (trimmed) return path.resolve(trimmed);
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  return path.join(localAppData, runner === "vodka" ? "VODKA" : "larp", "VITASHA");
}

function normalizeVitashaStorePath(rawStore: unknown, texHash: string): string {
  const trimmed = typeof rawStore === "string" ? rawStore.trim().replace(/\\/g, "/") : "";
  if (!trimmed) return `data/ttdb/vehicles/${storeForHash(texHash)}`;
  if (trimmed.includes("/")) return trimmed;
  return `data/ttdb/vehicles/${trimmed}`;
}

function sanitizeSafeFolderName(rawName: string, fallback: string): string {
  const cleaned = (rawName || fallback)
    .trim()
    .replace(/\s+/g, "_")
    .replace(/[^a-zA-Z0-9_-]/g, "");
  if (!cleaned || cleaned === "." || cleaned === "..") {
    throw new Error("Invalid package folder name.");
  }
  return cleaned.slice(0, 64);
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
    "Access-Control-Allow-Private-Network": "true",
    Vary: "Origin",
  });
  res.end(body);
}

let vitashaPrewarmChain: Promise<void> = Promise.resolve();

async function computeFileContentSigNode(filePath: string): Promise<string> {
  const { createHash } = await import("node:crypto");
  const data = await fs.readFile(filePath);
  const h16 = createHash("sha256").update(data).digest("hex").slice(0, 16);
  return `v1:${data.byteLength}:${h16}`;
}

function runHiddenVicerpf(
  vicerpfExe: string,
  args: string[],
  cwd: string
): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    const child = spawn(vicerpfExe, args, {
      cwd,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const chunks: Buffer[] = [];
    child.stdout?.on("data", (d: Buffer) => chunks.push(d));
    child.stderr?.on("data", (d: Buffer) => chunks.push(d));
    child.on("error", (err) => resolve({ code: 1, output: err.message }));
    child.on("close", (code) => {
      resolve({ code: code ?? 1, output: Buffer.concat(chunks).toString("utf8") });
    });
  });
}

async function listVehicleLooseStores(gameDir: string, preferredRel: string): Promise<string[]> {
  const { existsSync } = await import("node:fs");
  const out: string[] = [];
  const seen = new Set<string>();
  const addIfFile = (p: string) => {
    const norm = path.resolve(p).toLowerCase();
    if (!seen.has(norm) && existsSync(p)) {
      seen.add(norm);
      out.push(p);
    }
  };
  if (preferredRel) {
    addIfFile(path.join(gameDir, preferredRel.replace(/\//g, path.sep)));
  }
  const vehDir = path.join(gameDir, "data", "ttdb", "vehicles");
  try {
    const files = (await fs.readdir(vehDir)).filter((f) => /^ttdb_vehicles.*\.ttpf$/i.test(f));
    files.sort((a, b) => {
      const aLoose = a.toLowerCase().includes("_loose_") ? 0 : 1;
      const bLoose = b.toLowerCase().includes("_loose_") ? 0 : 1;
      return aLoose - bLoose || a.localeCompare(b);
    });
    for (const f of files) {
      addIfFile(path.join(vehDir, f));
    }
  } catch {
    // ignore missing dir
  }
  return out;
}

async function collectPrewarmTargetsNode(
  vitashaRoot: string,
  pkgDir: string,
  vehicleId: string,
  targetHash: string,
  targetStore: string,
  maskHash: string | null,
  maskStore: string | null,
  diffPath: string,
  maskPath: string,
  maxSlots = 2
): Promise<Array<{ key16: string; pngPath: string; preferredStore: string }>> {
  const { existsSync } = await import("node:fs");
  const hasMaskFile = existsSync(maskPath);
  const targets: Array<{ key16: string; pngPath: string; preferredStore: string }> = [];
  const seenKeys = new Set<string>();

  const pushTarget = (keyHex: string, pngPath: string, preferredStore: string) => {
    const k = keyHex.trim().toLowerCase().replace(/^0x/, "");
    if (!/^[0-9a-f]{16}$/.test(k) || !existsSync(pngPath) || seenKeys.has(k)) return;
    seenKeys.add(k);
    targets.push({ key16: k, pngPath, preferredStore });
  };

  if (targetHash) pushTarget(targetHash, diffPath, targetStore);
  if (maskHash && hasMaskFile) pushTarget(maskHash, maskPath, maskStore ?? targetStore);

  const tsvPath = path.join(vitashaRoot, "part_hash_map.tsv");
  if (existsSync(tsvPath) && vehicleId) {
    try {
      const raw = await fs.readFile(tsvPath, "utf8");
      const rows: Array<{ diff: string; mask: string; kind: string }> = [];
      const vidLower = vehicleId.trim().toLowerCase();
      for (const line of raw.split(/\r?\n/)) {
        const t = line.trim();
        if (!t || t.startsWith("#")) continue;
        const cols = t.split("\t").map((c) => c.trim().toLowerCase());
        if (cols.length >= 5 && cols[3] === vidLower && cols[1]) {
          rows.push({ diff: cols[1], mask: cols[2] ?? "", kind: cols[4] ?? "" });
        }
      }
      const modshop = rows.filter((r) => r.kind === "modshop" && (!r.mask || hasMaskFile));
      const presets = rows.filter((r) => r.kind !== "modshop");
      const ordered = [...modshop, ...presets];
      const seenDiff = new Set<string>();
      let count = 0;
      for (const row of ordered) {
        if (seenDiff.has(row.diff)) continue;
        seenDiff.add(row.diff);
        pushTarget(row.diff, diffPath, targetStore);
        if (row.mask && hasMaskFile) {
          pushTarget(row.mask, maskPath, maskStore ?? targetStore);
        }
        count++;
        if (count >= maxSlots) break;
      }
    } catch {
      // ignore TSV read issues
    }
  }

  return targets;
}

function scheduleVitashaPrewarmCache(opts: {
  vitashaRoot: string;
  pkgDir: string;
  vehicleId: string;
  targetHash: string;
  targetStore: string;
  maskHash: string | null;
  maskStore: string | null;
  diffPath: string;
  maskPath: string;
}): boolean {
  if (process.env.VITASHA_NO_PREWARM === "1") return false;
  let vicerpfExe = "";
  try {
    vicerpfExe = resolveVicerpfExe();
  } catch {
    return false;
  }
  const tsvPath = path.join(opts.vitashaRoot, "part_hash_map.tsv");
  const gameDataDir = path.join(DEFAULT_GAME_DIR, "data");
  let syncFs: typeof import("node:fs") | null = null;
  try {
    // Only auto-prewarm in real desktop setups where part_hash_map.tsv + GTA VI files exist.
    // Keeps unit tests on temporary mock dirs fast and isolated.
    if (!require("node:fs").existsSync(tsvPath) || !require("node:fs").existsSync(gameDataDir)) {
      return false;
    }
    syncFs = require("node:fs") as typeof import("node:fs");
  } catch {
    return false;
  }
  if (!syncFs.existsSync(vicerpfExe)) return false;

  vitashaPrewarmChain = vitashaPrewarmChain
    .then(async () => {
      const { existsSync } = await import("node:fs");
      if (!existsSync(opts.pkgDir)) return;
      const targets = await collectPrewarmTargetsNode(
        opts.vitashaRoot,
        opts.pkgDir,
        opts.vehicleId,
        opts.targetHash,
        opts.targetStore,
        opts.maskHash,
        opts.maskStore,
        opts.diffPath,
        opts.maskPath,
        2
      );
      for (const item of targets) {
        if (!existsSync(opts.pkgDir) || !existsSync(item.pngPath)) return;
        const expectedSig = await computeFileContentSigNode(item.pngPath);
        const cacheRoot = path.join(opts.pkgDir, ".chunk_cache");
        const finalDir = path.join(cacheRoot, item.key16);
        const tmpDir = path.join(cacheRoot, `${item.key16}.tmp`);
        const sigPath = path.join(finalDir, "cache.sig");
        const chunksPath = path.join(finalDir, "chunks.json");
        try {
          if (
            existsSync(sigPath) &&
            existsSync(chunksPath) &&
            (await fs.readFile(sigPath, "utf8")).trim() === expectedSig
          ) {
            continue;
          }
        } catch {
          // re-encode on read error
        }

        const stores = await listVehicleLooseStores(DEFAULT_GAME_DIR, item.preferredStore);
        let matchedStore: string | null = null;
        for (const s of stores) {
          const chk = await runHiddenVicerpf(
            vicerpfExe,
            ["texture", "chunks", s, item.key16],
            DEFAULT_GAME_DIR
          );
          if (chk.code === 0) {
            matchedStore = s;
            break;
          }
        }
        if (!matchedStore) continue;

        await fs.rm(tmpDir, { recursive: true, force: true });
        await fs.mkdir(tmpDir, { recursive: true });
        const enc = await runHiddenVicerpf(
          vicerpfExe,
          [
            "texture",
            "encode",
            "--store",
            matchedStore,
            "--key",
            item.key16,
            "--out",
            tmpDir,
            item.pngPath,
          ],
          DEFAULT_GAME_DIR
        );
        if (enc.code === 0 && existsSync(path.join(tmpDir, "chunks.json"))) {
          await fs.rm(finalDir, { recursive: true, force: true });
          await fs.rename(tmpDir, finalDir);
          await fs.writeFile(path.join(finalDir, "cache.sig"), `${expectedSig}\n`, "utf8");
        } else {
          await fs.rm(tmpDir, { recursive: true, force: true });
        }
      }
    })
    .catch(() => {});

  return true;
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
interface ExtractedExportTextures {
  modName: string;
  displayName: string;
  vehicleId: string;
  targetHash: string;
  targetStoreShort: string;
  targetStoreFull: string;
  maskHash: string | null;
  maskStoreShort: string | null;
  maskStoreFull: string | null;
  diffuseBytes: Buffer;
  maskBytes?: Buffer;
}

function extractExportTextures(body: Record<string, unknown>): ExtractedExportTextures {
  const exportZipBase64 =
    typeof body.exportZipBase64 === "string" ? body.exportZipBase64 : "";
  const rawHash = typeof body.targetHash === "string" ? body.targetHash.trim().toLowerCase() : "";
  const rawMaskHash = typeof body.maskHash === "string" ? body.maskHash.trim().toLowerCase() : "";
  const rawModName =
    typeof body.folderName === "string" && body.folderName.trim()
      ? body.folderName.trim()
      : typeof body.modName === "string"
        ? body.modName.trim()
        : "";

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
    name?: string;
    target?: { vehicle_id?: string; livery_slot?: string };
    files?: { diffuse?: string; mask?: string };
  };
  const vehicleId = (manifest.target?.vehicle_id ?? "custom").toLowerCase();
  const liverySlot = (manifest.target?.livery_slot ?? "").toLowerCase();

  const diffusePath = manifest.files?.diffuse ?? "textures/diffuse.png";
  const diffuseRaw = entries[diffusePath];
  if (!diffuseRaw) {
    throw new Error(`Missing diffuse PNG '${diffusePath}' in export ZIP.`);
  }
  const maskRel = manifest.files?.mask ?? manifest.files?.diffuse?.replace(/_diff\.png$/, "_mask.png") ?? "";
  const maskRaw =
    (maskRel ? entries[maskRel] : undefined) ??
    Object.entries(entries).find(([k]) => k.endsWith("_mask.png"))?.[1];

  const targetHash =
    rawHash ||
    (/^[0-9a-f]{16}$/.test(liverySlot) ? liverySlot : DEFAULT_STOCK_LIVERY_HASH[vehicleId] ?? "");
  if (!targetHash) {
    throw new Error(
      `No default stock livery hash mapped for '${vehicleId}'. Select a Stock Livery Hash Slot or enter a 16-hex Target Hash.`
    );
  }
  const targetStoreShort =
    typeof body.targetStore === "string" && /^ttdb_[a-z0-9_]+\.ttpf$/i.test(body.targetStore.trim())
      ? body.targetStore.trim()
      : storeForHash(targetHash);
  const targetStoreFull = normalizeVitashaStorePath(body.targetStore, targetHash);

  const compMask = COMPANION_MASK_TARGET[targetHash];
  const maskHash = rawMaskHash || compMask?.hash || null;
  const maskStoreShort = maskHash
    ? typeof body.maskStore === "string" && /^ttdb_[a-z0-9_]+\.ttpf$/i.test(body.maskStore.trim())
      ? body.maskStore.trim()
      : compMask?.hash === maskHash
        ? compMask.store
        : storeForHash(maskHash)
    : null;
  const maskStoreFull = maskHash ? normalizeVitashaStorePath(body.maskStore ?? maskStoreShort, maskHash) : null;

  const fallbackModName = `vitasha_${vehicleId}_${targetHash.slice(0, 6)}`;
  const modName = sanitizeSafeFolderName(rawModName, fallbackModName);
  const displayName =
    typeof body.displayName === "string" && body.displayName.trim()
      ? body.displayName.trim().slice(0, 64)
      : manifest.name || modName;

  return {
    modName,
    displayName,
    vehicleId,
    targetHash,
    targetStoreShort,
    targetStoreFull,
    maskHash,
    maskStoreShort,
    maskStoreFull,
    diffuseBytes: Buffer.from(diffuseRaw),
    maskBytes: maskRaw ? Buffer.from(maskRaw) : undefined,
  };
}

interface PreparedVicerpfMod {
  modName: string;
  vehicleId: string;
  deployMode: "replace";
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
  if (body.deployMode === "standalone") {
    throw new Error("Standalone RPF slot mode is disabled to protect savedata; use 0 GB VITASHA RAM import instead.");
  }

  const ext = extractExportTextures(body);
  const modName = (typeof body.modName === "string" && body.modName.trim()
    ? body.modName.trim()
    : `vitasha-${ext.vehicleId}`
  ).replace(/[^a-zA-Z0-9_-]/g, "_");

  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "itasha-vicerpf-"));
  try {
    const modDir = path.join(tmpRoot, modName);
    const texDst = path.join(modDir, "data", "ttdb", "vehicles", ext.targetStoreShort, `${ext.targetHash}.png`);
    await fs.mkdir(path.dirname(texDst), { recursive: true });
    await fs.writeFile(texDst, ext.diffuseBytes);

    if (ext.maskHash && ext.maskStoreShort) {
      const maskDst = path.join(modDir, "data", "ttdb", "vehicles", ext.maskStoreShort, `${ext.maskHash}.png`);
      await fs.mkdir(path.dirname(maskDst), { recursive: true });
      const gtaMaskPng = buildGtaLiveryMaskPng(ext.maskBytes);
      await fs.writeFile(maskDst, gtaMaskPng);
    }

    await execFileAsync(
      vicerpfExe,
      ["mod", "init", "--name", modName, "--game", gameDir, modDir],
      { timeout: 60_000 }
    );

    return {
      modName,
      vehicleId: ext.vehicleId,
      deployMode: "replace",
      targetHash: ext.targetHash,
      targetStore: ext.targetStoreShort,
      maskHash: ext.maskHash,
      maskStore: ext.maskStoreShort,
      tmpRoot,
      modDir,
    };
  } catch (err) {
    await fs.rm(tmpRoot, { recursive: true, force: true });
    throw err;
  }
}

interface LiveWatchSession {
  proc: ChildProcess | null;
  runner: RunnerKind;
  modDir: string;
  tmpRoot: string;
  modName: string;
  targetHash: string;
  targetStore: string;
  logs: string[];
  active: boolean;
}

export function createImporterBridgeServer(): http.Server {
  let liveSession: LiveWatchSession | null = null;

  const stopLiveSession = async () => {
    if (!liveSession) return;
    const prev = liveSession;
    liveSession = null;
    if (prev.proc && !prev.proc.killed) {
      try {
        prev.proc.kill("SIGTERM");
      } catch {
        // ignore
      }
    }
    await fs.rm(prev.tmpRoot, { recursive: true, force: true }).catch(() => {});
  };

  const server = http.createServer(async (req, res) => {
    const allowedOrigin = isAllowedOrigin(req.headers.origin);

    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        ...(allowedOrigin ? { "Access-Control-Allow-Origin": allowedOrigin } : {}),
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Allow-Private-Network": "true",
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
            { timeout: 900_000 }
          );
          sendJson(
            res,
            200,
            {
              ok: true,
              modName: staged.modName,
              vehicleId: staged.vehicleId,
              deployMode: staged.deployMode,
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

      if (req.method === "GET" && reqUrl.pathname === "/api/vitasha-packages") {
        const runnerParam = (reqUrl.searchParams.get("runner") ?? "vodka") as RunnerKind;
        if (!SUPPORTED_RUNNERS.includes(runnerParam)) {
          sendJson(res, 400, { error: `Invalid runner '${String(runnerParam)}'.` }, allowedOrigin);
          return;
        }
        const vitashaRoot = resolveVitashaRoot(runnerParam, reqUrl.searchParams.get("vitashaRoot"));
        if (!(await pathExistsDir(vitashaRoot))) {
          sendJson(res, 200, { ok: true, vitashaRoot, packages: [] }, allowedOrigin);
          return;
        }
        const entries = await fs.readdir(vitashaRoot, { withFileTypes: true });
        const packages: Array<Record<string, unknown>> = [];
        for (const ent of entries) {
          if (!ent.isDirectory() || ent.name.startsWith(".")) continue;
          const mPath = path.join(vitashaRoot, ent.name, "mod_manifest.json");
          try {
            const rawText = (await fs.readFile(mPath, "utf8")).replace(/^\uFEFF/, "");
            const raw = JSON.parse(rawText) as {
              display_name?: string;
              name?: string;
              vehicle_id?: string;
              target_hash?: string;
              target_store?: string;
              mask_hash?: string;
            };
            packages.push({
              folderName: ent.name,
              displayName: raw.display_name || raw.name || ent.name,
              vehicleId: raw.vehicle_id || "custom",
              targetHash: raw.target_hash || "",
              targetStore: raw.target_store || "",
              maskHash: raw.mask_hash || null,
            });
          } catch {
            // ignore folders without valid mod_manifest.json
          }
        }
        packages.sort((a, b) => String(a.folderName).localeCompare(String(b.folderName)));
        sendJson(res, 200, { ok: true, vitashaRoot, packages }, allowedOrigin);
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/api/vitasha-install") {
        const body = await readJsonBody(req);
        const runner = (body.runner ?? "vodka") as RunnerKind;
        if (!SUPPORTED_RUNNERS.includes(runner)) {
          sendJson(res, 400, { error: `Invalid runner '${String(runner)}'.` }, allowedOrigin);
          return;
        }
        if (typeof body.folderName === "string" && (/[\\/]/.test(body.folderName) || body.folderName.includes(".."))) {
          sendJson(res, 400, { error: "Unsafe package folderName rejected." }, allowedOrigin);
          return;
        }
        const vitashaRoot = resolveVitashaRoot(runner, body.vitashaRoot);
        const ext = extractExportTextures(body);
        const pngHdr = parsePngHeader(ext.diffuseBytes);
        const expW = typeof body.expectedWidth === "number" ? body.expectedWidth : 0;
        const expH = typeof body.expectedHeight === "number" ? body.expectedHeight : 0;
        if (expW > 0 && expH > 0 && (pngHdr.width !== expW || pngHdr.height !== expH)) {
          sendJson(
            res,
            400,
            {
              error: `Baked PNG (${pngHdr.width}x${pngHdr.height}) does not match target slot (${expW}x${expH}).`,
            },
            allowedOrigin
          );
          return;
        }
        const pkgDir = path.join(vitashaRoot, ext.modName);
        const diffDst = path.join(pkgDir, "textures", "livery_01_diff.png");
        await fs.mkdir(path.dirname(diffDst), { recursive: true });
        await fs.writeFile(diffDst, ext.diffuseBytes);

        const maskDst = path.join(pkgDir, "textures", "livery_01_mask.png");
        await fs.writeFile(maskDst, buildGtaLiveryMaskPng(ext.maskBytes));
        const filesObj: Record<string, string> = { diffuse: "textures/livery_01_diff.png" };
        if (ext.maskHash && ext.maskStoreFull) {
          filesObj.mask = "textures/livery_01_mask.png";
        }

        const manifestOut = {
          schema_version: "1.0.0",
          mod_id: `vitasha-${ext.modName.toLowerCase()}`,
          display_name: ext.displayName,
          game_build: SUPPORTED_GAME_BUILD,
          vehicle_id: ext.vehicleId,
          livery_slot: ext.targetHash,
          target_hash: ext.targetHash,
          target_store: ext.targetStoreFull,
          ...(ext.maskHash && ext.maskStoreFull
            ? { mask_hash: ext.maskHash, mask_store: ext.maskStoreFull }
            : {}),
          offline_only: true,
          files: filesObj,
        };
        await fs.writeFile(
          path.join(pkgDir, "mod_manifest.json"),
          JSON.stringify(manifestOut, null, 2) + "\n",
          "utf8"
        );

        const cachePrewarmQueued = scheduleVitashaPrewarmCache({
          vitashaRoot,
          pkgDir,
          vehicleId: ext.vehicleId,
          targetHash: ext.targetHash,
          targetStore: ext.targetStoreFull,
          maskHash: ext.maskHash,
          maskStore: ext.maskStoreFull,
          diffPath: diffDst,
          maskPath: maskDst,
        });

        sendJson(
          res,
          200,
          {
            ok: true,
            runner,
            vitashaRoot,
            folderName: ext.modName,
            displayName: ext.displayName,
            vehicleId: ext.vehicleId,
            targetHash: ext.targetHash,
            targetStore: ext.targetStoreFull,
            maskHash: ext.maskHash,
            maskStore: ext.maskStoreFull,
            packageDir: pkgDir,
            cachePrewarmQueued,
          },
          allowedOrigin
        );
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/api/vitasha-remove") {
        const body = await readJsonBody(req);
        const runner = (body.runner ?? "vodka") as RunnerKind;
        const folderName = typeof body.folderName === "string" ? body.folderName.trim() : "";
        if (!SUPPORTED_RUNNERS.includes(runner)) {
          sendJson(res, 400, { error: `Invalid runner '${String(runner)}'.` }, allowedOrigin);
          return;
        }
        if (!folderName || !/^[a-zA-Z0-9_-]+$/.test(folderName)) {
          sendJson(res, 400, { error: "Invalid 'folderName'." }, allowedOrigin);
          return;
        }
        const vitashaRoot = resolveVitashaRoot(runner, body.vitashaRoot);
        const targetDir = path.resolve(vitashaRoot, folderName);
        const resolvedRoot = path.resolve(vitashaRoot);
        if (!targetDir.startsWith(resolvedRoot + path.sep)) {
          sendJson(res, 400, { error: "Unsafe folder path rejected." }, allowedOrigin);
          return;
        }
        await fs.rm(targetDir, { recursive: true, force: true });
        sendJson(res, 200, { ok: true, runner, folderName }, allowedOrigin);
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/api/vicerpf-standalone-check") {
        sendJson(
          res,
          410,
          { error: "Standalone RPF slot mode disabled to protect savedata; use /api/vitasha-install instead." },
          allowedOrigin
        );
        return;
      }

      if (req.method === "GET" && reqUrl.pathname === "/api/vicerpf-live-status") {
        sendJson(
          res,
          200,
          {
            ok: true,
            active: Boolean(liveSession?.active),
            runner: liveSession?.runner ?? null,
            modName: liveSession?.modName ?? null,
            targetHash: liveSession?.targetHash ?? null,
            targetStore: liveSession?.targetStore ?? null,
            logs: liveSession?.logs.slice(-12) ?? [],
          },
          allowedOrigin
        );
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/api/vicerpf-live-start") {
        const body = await readJsonBody(req);
        const runner = (body.runner ?? "vodka") as RunnerKind;
        if (!SUPPORTED_RUNNERS.includes(runner)) {
          sendJson(res, 400, { error: `Invalid runner '${String(runner)}'.` }, allowedOrigin);
          return;
        }
        await stopLiveSession();
        const resolvedVicerpfMods = resolveVicerpfModsRoot(runner, body.modsRoot);
        const vicerpfExe = resolveVicerpfExe();
        const staged = await stageVicerpfModFolder(
          { ...body, deployMode: "replace" },
          vicerpfExe,
          DEFAULT_GAME_DIR
        );
        const outRpfDir = path.join(resolvedVicerpfMods, "rpf");
        const proc = spawn(
          vicerpfExe,
          [
            "mod",
            "live",
            DEFAULT_GAME_DIR,
            staged.modDir,
            "--layer",
            runner,
            "-o",
            outRpfDir,
          ],
          { stdio: ["ignore", "pipe", "pipe"] }
        );
        const session: LiveWatchSession = {
          proc,
          runner,
          modDir: staged.modDir,
          tmpRoot: staged.tmpRoot,
          modName: staged.modName,
          targetHash: staged.targetHash,
          targetStore: staged.targetStore,
          logs: [],
          active: true,
        };
        const appendLog = (chunk: Buffer) => {
          for (const ln of chunk.toString("utf8").split(/\r?\n/)) {
            const clean = ln.trim();
            if (clean) {
              session.logs.push(clean);
              if (session.logs.length > 40) session.logs.shift();
            }
          }
        };
        proc.stdout?.on("data", appendLog);
        proc.stderr?.on("data", appendLog);
        proc.on("exit", (code) => {
          session.active = false;
          session.logs.push(`vicerpf mod live exited (${code ?? "signal"})`);
        });
        liveSession = session;
        sendJson(
          res,
          200,
          {
            ok: true,
            active: true,
            runner,
            modName: staged.modName,
            targetHash: staged.targetHash,
            targetStore: staged.targetStore,
          },
          allowedOrigin
        );
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/api/vicerpf-live-push") {
        if (!liveSession || !liveSession.active) {
          sendJson(
            res,
            409,
            { error: "No active vicerpf mod live session. Click Start Live first." },
            allowedOrigin
          );
          return;
        }
        const body = await readJsonBody(req);
        const exportZipBase64 =
          typeof body.exportZipBase64 === "string" ? body.exportZipBase64 : "";
        if (!exportZipBase64) {
          sendJson(res, 400, { error: "Missing 'exportZipBase64' payload." }, allowedOrigin);
          return;
        }
        const entries = unzipSync(new Uint8Array(Buffer.from(exportZipBase64, "base64")));
        const manifestBytes = entries["mod_manifest.json"];
        if (!manifestBytes) {
          sendJson(res, 400, { error: "Missing mod_manifest.json in export ZIP." }, allowedOrigin);
          return;
        }
        const manifest = JSON.parse(Buffer.from(manifestBytes).toString("utf8")) as {
          files?: { diffuse?: string; mask?: string };
        };
        const diffusePath = manifest.files?.diffuse ?? "textures/diffuse.png";
        const diffuseBytes = entries[diffusePath];
        if (!diffuseBytes) {
          sendJson(res, 400, { error: `Missing diffuse PNG '${diffusePath}'` }, allowedOrigin);
          return;
        }
        const targetHash =
          typeof body.targetHash === "string" && /^[0-9a-f]{16}$/i.test(body.targetHash.trim())
            ? body.targetHash.trim().toLowerCase()
            : liveSession.targetHash;
        const targetStore =
          typeof body.targetStore === "string" && /^ttdb_[a-z0-9_]+\.ttpf$/i.test(body.targetStore.trim())
            ? body.targetStore.trim()
            : storeForHash(targetHash);
        const texDst = path.join(liveSession.modDir, "data", "ttdb", "vehicles", targetStore, `${targetHash}.png`);
        await fs.mkdir(path.dirname(texDst), { recursive: true });
        await fs.writeFile(texDst, diffuseBytes);
        sendJson(
          res,
          200,
          {
            ok: true,
            pushedHash: targetHash,
            pushedStore: targetStore,
            logs: liveSession.logs.slice(-8),
          },
          allowedOrigin
        );
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/api/vicerpf-live-stop") {
        await stopLiveSession();
        sendJson(res, 200, { ok: true, active: false }, allowedOrigin);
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
  server.on("close", () => {
    void stopLiveSession();
  });
  return server;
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
