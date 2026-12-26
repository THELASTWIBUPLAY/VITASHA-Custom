import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

async function runVicerpfCommand(
  vicerpfExe: string,
  args: string[],
  timeoutMs: number
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(vicerpfExe, args, {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child.kill("SIGKILL");
      } catch {
        // ignore
      }
      reject(
        new Error(
          `Command timed out after ${Math.round(timeoutMs / 1000)}s: ${vicerpfExe} ${args.join(" ")}${
            stderr ? `\n${stderr}` : ""
          }`
        )
      );
    }, timeoutMs);

    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        const detail = (stderr || stdout || `exited with code ${code}`).trim();
        reject(new Error(detail));
      }
    });
  });
}

export interface StandaloneSlotInput {
  gameDir: string;
  vicerpfExe: string;
  vehicleId: string;
  modName: string;
  displayName: string;
  diffusePngBytes: Uint8Array;
  maskPngBytes?: Uint8Array;
  targetHash?: string;
  maskHash?: string;
  metaCacheDir?: string;
}

export interface StandaloneSlotStageResult {
  tmpRoot: string;
  modDir: string;
  vehicleId: string;
  modName: string;
  displayName: string;
  targetHash: string;
  targetStore: string;
  maskHash: string | null;
  maskStore: string | null;
  labelHash32: string;
  checkOutput: string;
}

/**
 * Reverses a 16-hex big-endian store hash into the little-endian hex representation used inside GTA VI PSO XMLs.
 */
export function reverseHex16(hex16: string): string {
  const clean = hex16.trim().toLowerCase();
  if (!/^[0-9a-f]{16}$/.test(clean)) {
    throw new Error(`Invalid 16-hex hash: '${hex16}'`);
  }
  const bytes = clean.match(/../g)!;
  return bytes.reverse().join("");
}

/**
 * Generates a deterministic unused-looking 16-hex hash matching the target loose store parity (0 = even, 1 = odd).
 */
export function generateParityHash16(seed: string, parity: 0 | 1): string {
  const digest = crypto.createHash("sha256").update(seed).digest();
  digest[7] = (digest[7]! & 0xfe) | parity;
  return digest.subarray(0, 8).toString("hex");
}

function generateHash32(seed: string): string {
  const digest = crypto.createHash("sha256").update(seed).digest();
  const val = (digest.readUInt32BE(0) | 0x80000001) >>> 0;
  return `0x${val.toString(16).toUpperCase().padStart(8, "0")}`;
}

function storeForHashParity(hex16: string): string {
  const lsb = parseInt(hex16.slice(-2), 16);
  return `ttdb_vehicles_loose_${lsb & 1}_1.ttpf`;
}

function extractXmlItemBlock(lines: string[], matchSubstr: string): { start: number; end: number; lines: string[] } | null {
  const matchIdx = lines.findIndex((ln) => ln.includes(matchSubstr));
  if (matchIdx === -1) return null;

  let start = matchIdx;
  while (start >= 0 && !lines[start]!.includes("<Item")) {
    start--;
  }
  if (start < 0) return null;

  let depth = 0;
  let end = start;
  while (end < lines.length) {
    const ln = lines[end]!;
    if (/<Item(?:\s|>)/.test(ln) && !/\/>\s*$/.test(ln)) {
      depth++;
    }
    if (ln.includes("</Item>")) {
      depth--;
      if (depth <= 0) {
        end++;
        break;
      }
    }
    end++;
  }
  return { start, end, lines: lines.slice(start, end) };
}

function escapeRegExp(val: string): string {
  return val.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function incrementNearestCountedArray(lines: string[], fromLineIdx: number, delta: number): boolean {
  for (let i = fromLineIdx; i >= 0; i--) {
    const m = lines[i]!.match(/^(\s*<_0x[0-9A-Fa-f]+\s+n=")(\d+)("[^>]*>)/);
    if (m) {
      lines[i] = `${m[1]}${Number(m[2]) + delta}${m[3]}`;
      return true;
    }
  }
  return false;
}

export interface PatchXmlResult {
  vehicleInfoXml: string;
  vehicleInfoStrXml: string;
  clonedInfostrId: string;
  clonedPartId: string;
  labelHash32: string;
}

/**
 * Injects a new standalone livery slot chain (_0xB07176AB -> _0x44CC9D8C [+ _0x57C88A9C] -> _0x0CAEF606 -> kit)
 * into converted vehicleinfostr.zmt.xml and vehicleinfo.zmt.xml documents without replacing any stock livery.
 */
export function buildStandaloneVehicleXmlPatches(params: {
  vehicleInfoXmlText: string;
  vehicleInfoStrXmlText: string;
  targetHash: string;
  maskHash: string | null;
  seed: string;
}): PatchXmlResult {
  const { vehicleInfoXmlText, vehicleInfoStrXmlText, targetHash, maskHash, seed } = params;
  const viLines = vehicleInfoXmlText.split(/\r?\n/);
  const vstrLines = vehicleInfoStrXmlText.split(/\r?\n/);

  // 1. Find a donor _0x0CAEF606 part on slot 0x46268FEE (livery) whose chain resolves to _0xB07176AB
  let donorPartBlock: { start: number; end: number; lines: string[] } | null = null;
  let donorWrapBlock: { start: number; end: number; lines: string[] } | null = null;
  let donorSecBlock: { start: number; end: number; lines: string[] } | null = null;
  let donorInfostrBlock: { start: number; end: number; lines: string[] } | null = null;
  let donorPartId = "";
  let donorWrapId = "";
  let donorSecId = "";
  let donorInfostrId = "";
  let donorLabelHash = "";
  let donorKitLineIdx = -1;

  for (let i = 0; i < viLines.length; i++) {
    if (!viLines[i]!.includes("<slot>0x46268FEE</slot>")) continue;
    const partBlk = extractXmlItemBlock(viLines, `<slot>0x46268FEE</slot>`);
    // extractXmlItemBlock searches from 0; instead walk backwards/forwards from i for exact candidate
    let pStart = i;
    while (pStart >= 0 && !viLines[pStart]!.includes("<Item")) pStart--;
    if (pStart < 0 || !viLines[pStart]!.includes('type="_0x0CAEF606"')) continue;
    let depth = 0;
    let pEnd = pStart;
    while (pEnd < viLines.length) {
      const ln = viLines[pEnd]!;
      if (/<Item(?:\s|>)/.test(ln) && !/\/>\s*$/.test(ln)) depth++;
      if (ln.includes("</Item>")) {
        depth--;
        if (depth <= 0) {
          pEnd++;
          break;
        }
      }
      pEnd++;
    }
    const pText = viLines.slice(pStart, pEnd).join("\n");
    const nameMatch = pText.match(/<name>(0x[0-9A-Fa-f]+)<\/name>/);
    const lblMatch = pText.match(/<_0x73B59518>(0x[0-9A-Fa-f]+)<\/_0x73B59518>/);
    const childrenMatch = [...pText.matchAll(/<Item>(0x[0-9A-Fa-f]+)<\/Item>/g)].map((m) => m[1]!);
    if (!nameMatch || childrenMatch.length === 0) continue;

    const candPartId = nameMatch[1]!;
    const candKitIdx = viLines.findIndex((ln) => ln.trim() === `<Item>${candPartId}</Item>`);
    if (candKitIdx === -1) continue;

    const wId = childrenMatch[0]!;
    const wBlk = extractXmlItemBlock(viLines, `<name>${wId}</name>`);
    if (!wBlk || !wBlk.lines[0]!.includes('type="_0x44CC9D8C"')) continue;

    const dataMatch = wBlk.lines.join("\n").match(/<data>(0x[0-9A-Fa-f]+)<\/data>/);
    if (!dataMatch) continue;
    const infId = dataMatch[1]!;
    const infBlk = extractXmlItemBlock(vstrLines, `<name>${infId}</name>`);
    if (!infBlk || !infBlk.lines[0]!.includes('type="_0xB07176AB"')) continue;

    const infText = infBlk.lines.join("\n");
    // Prefer a diffuse-capable donor (_0x5985B36D != 0000...)
    const hasDiff = /<_0x5985B36D[^>]*>(?!0{16})[0-9a-f]{16}<\/_0x5985B36D>/i.test(infText);
    donorPartBlock = { start: pStart, end: pEnd, lines: viLines.slice(pStart, pEnd) };
    donorWrapBlock = wBlk;
    donorInfostrBlock = infBlk;
    donorPartId = candPartId;
    donorWrapId = wId;
    donorInfostrId = infId;
    donorLabelHash = lblMatch?.[1] ?? "0x00000000";
    donorKitLineIdx = candKitIdx;

    if (childrenMatch.length > 1) {
      const sId = childrenMatch[1]!;
      const sBlk = extractXmlItemBlock(viLines, `<name>${sId}</name>`);
      if (sBlk && sBlk.lines[0]!.includes('type="_0x57C88A9C"')) {
        donorSecBlock = sBlk;
        donorSecId = sId;
      } else {
        donorSecBlock = null;
        donorSecId = "";
      }
    } else {
      donorSecBlock = null;
      donorSecId = "";
    }
    void partBlk;
    if (hasDiff) break;
  }

  if (!donorPartBlock || !donorWrapBlock || !donorInfostrBlock || donorKitLineIdx === -1) {
    throw new Error(
      "Could not locate a stock livery slot chain (0x46268FEE -> _0x44CC9D8C -> _0xB07176AB) in this vehicle's metadata."
    );
  }

  const newInfostrId = generateHash32(`${seed}:infostr`);
  const newWrapId = generateHash32(`${seed}:wrap`);
  const newSecId = donorSecBlock ? generateHash32(`${seed}:sec`) : "";
  const newPartId = generateHash32(`${seed}:part`);
  const newLabelHash32 = generateHash32(`${seed}:label`);

  // 2. Clone and patch vehicleinfostr.zmt.xml
  const revDiff = reverseHex16(targetHash);
  const revMask = maskHash ? reverseHex16(maskHash) : "0000000000000000";
  const clonedInf = donorInfostrBlock.lines.map((ln, idx) => {
    let out = idx === 0 ? ln.replace('<Item type="_0xB07176AB">', '<Item type="_0xB07176AB" new="1">') : ln;
    out = out.replace(`<name>${donorInfostrId}</name>`, `<name>${newInfostrId}</name>`);
    out = out.replace(/(<_0x5985B36D[^>]*>)[0-9a-f]{16}(<\/_0x5985B36D>)/i, `$1${revDiff}$2`);
    out = out.replace(/(<_0x8AA8268C[^>]*>)[0-9a-f]{16}(<\/_0x8AA8268C>)/i, `$1${revMask}$2`);
    return out;
  });
  const outVstrLines = [
    ...vstrLines.slice(0, donorInfostrBlock.end),
    ...clonedInf,
    ...vstrLines.slice(donorInfostrBlock.end),
  ];
  for (let i = 0; i < Math.min(20, outVstrLines.length); i++) {
    const m = outVstrLines[i]!.match(/^(\s*<_0xB411FA7E\s+n=")(\d+)("[^>]*>)/);
    if (m) {
      outVstrLines[i] = `${m[1]}${Number(m[2]) + 1}${m[3]}`;
      break;
    }
  }

  // 3. Clone and patch vehicleinfo.zmt.xml (apply bottom-to-top so indices remain stable)
  const clonedWrap = donorWrapBlock.lines.map((ln, idx) => {
    let out = idx === 0 ? ln.replace('<Item type="_0x44CC9D8C">', '<Item type="_0x44CC9D8C" new="1">') : ln;
    out = out.replace(`<name>${donorWrapId}</name>`, `<name>${newWrapId}</name>`);
    out = out.replace(`<data>${donorInfostrId}</data>`, `<data>${newInfostrId}</data>`);
    return out;
  });

  const clonedSec = donorSecBlock
    ? donorSecBlock.lines.map((ln, idx) => {
        let out = idx === 0 ? ln.replace('<Item type="_0x57C88A9C">', '<Item type="_0x57C88A9C" new="1">') : ln;
        out = out.replace(`<name>${donorSecId}</name>`, `<name>${newSecId}</name>`);
        out = out.replace(new RegExp(escapeRegExp(donorWrapId), "g"), newWrapId);
        return out;
      })
    : [];

  const clonedPart = donorPartBlock.lines.map((ln, idx) => {
    let out = idx === 0 ? ln.replace('<Item type="_0x0CAEF606">', '<Item type="_0x0CAEF606" new="1">') : ln;
    out = out.replace(`<name>${donorPartId}</name>`, `<name>${newPartId}</name>`);
    out = out.replace(
      `<_0x73B59518>${donorLabelHash}</_0x73B59518>`,
      `<_0x73B59518>${newLabelHash32}</_0x73B59518>`
    );
    out = out.replace(`<Item>${donorWrapId}</Item>`, `<Item>${newWrapId}</Item>`);
    if (donorSecId && newSecId) {
      out = out.replace(`<Item>${donorSecId}</Item>`, `<Item>${newSecId}</Item>`);
    }
    return out;
  });

  interface SpliceOp {
    at: number;
    lines: string[];
  }
  const ops: SpliceOp[] = [
    { at: donorWrapBlock.end, lines: clonedWrap },
    { at: donorPartBlock.end, lines: clonedPart },
    { at: donorKitLineIdx + 1, lines: [`        <Item new="1">${newPartId}</Item>`] },
  ];
  if (donorSecBlock && clonedSec.length > 0) {
    ops.push({ at: donorSecBlock.end, lines: clonedSec });
  }
  ops.sort((a, b) => b.at - a.at);

  const outViLines = [...viLines];
  const topItemCountAdded = 2 + (clonedSec.length > 0 ? 1 : 0);
  // Adjust kit array count and root _0xB411FA7E count after inspecting anchor indices
  incrementNearestCountedArray(outViLines, donorKitLineIdx, 1);
  for (const op of ops) {
    outViLines.splice(op.at, 0, ...op.lines);
  }
  for (let i = 0; i < Math.min(20, outViLines.length); i++) {
    const m = outViLines[i]!.match(/^(\s*<_0xB411FA7E\s+n=")(\d+)("[^>]*>)/);
    if (m) {
      outViLines[i] = `${m[1]}${Number(m[2]) + topItemCountAdded}${m[3]}`;
      break;
    }
  }

  return {
    vehicleInfoXml: outViLines.join("\n").replace(/\n*$/, "\n"),
    vehicleInfoStrXml: outVstrLines.join("\n").replace(/\n*$/, "\n"),
    clonedInfostrId: newInfostrId,
    clonedPartId: newPartId,
    labelHash32: newLabelHash32,
  };
}

async function resolveCachedVehicleMetaXml(
  vehicleId: string,
  vicerpfExe: string,
  gameDir: string,
  metaCacheDir: string
): Promise<{ viXmlPath: string; vstrXmlPath: string }> {
  const candidates = [
    path.join(
      metaCacheDir,
      "packs.rpf",
      "packs",
      "base",
      "data",
      "vehicles",
      "vehicle_metadata.rpf",
      vehicleId
    ),
    path.join(metaCacheDir, vehicleId),
  ];

  for (const dir of candidates) {
    const vi = path.join(dir, "vehicleinfo.zmt.xml");
    const vstr = path.join(dir, "vehicleinfostr.zmt.xml");
    try {
      await fs.access(vi);
      await fs.access(vstr);
      return { viXmlPath: vi, vstrXmlPath: vstr };
    } catch {
      // try extract on demand below
    }
  }

  const baseRpf = path.join(
    gameDir,
    "packs.rpf",
    "packs",
    "base",
    "data",
    "vehicles",
    "vehicle_metadata.rpf",
    vehicleId
  );
  await fs.mkdir(metaCacheDir, { recursive: true });
  await Promise.all([
    runVicerpfCommand(vicerpfExe, ["convert", `${baseRpf}\\vehicleinfo.zmt`, "-o", metaCacheDir], 60_000),
    runVicerpfCommand(vicerpfExe, ["convert", `${baseRpf}\\vehicleinfostr.zmt`, "-o", metaCacheDir], 60_000),
  ]);

  for (const dir of candidates) {
    const vi = path.join(dir, "vehicleinfo.zmt.xml");
    const vstr = path.join(dir, "vehicleinfostr.zmt.xml");
    try {
      await fs.access(vi);
      await fs.access(vstr);
      return { viXmlPath: vi, vstrXmlPath: vstr };
    } catch {
      // continue
    }
  }

  throw new Error(
    `Failed to locate or convert metadata XMLs for '${vehicleId}' from vehicle_metadata.rpf.`
  );
}

/**
 * Stages a self-contained standalone livery slot mod (new loose texture hash + XML slot + global.json label)
 * and verifies it via `vicerpf mod check`.
 */
export async function stageStandaloneSlotModFolder(
  input: StandaloneSlotInput
): Promise<StandaloneSlotStageResult> {
  const cleanVid = input.vehicleId.trim().toLowerCase();
  if (!cleanVid || cleanVid === "custom") {
    throw new Error("Please select an actual local GTA VI vehicle ID (e.g. sultan, elegy, akane) before creating a standalone slot.");
  }

  const seed = `${cleanVid}:${input.modName}:${input.displayName}`;
  const targetHash = (input.targetHash && /^[0-9a-f]{16}$/i.test(input.targetHash)
    ? input.targetHash.toLowerCase()
    : generateParityHash16(seed, 0));
  const maskHash = input.maskPngBytes
    ? input.maskHash && /^[0-9a-f]{16}$/i.test(input.maskHash)
      ? input.maskHash.toLowerCase()
      : generateParityHash16(seed, 1)
    : null;

  const targetStore = storeForHashParity(targetHash);
  const maskStore = maskHash ? storeForHashParity(maskHash) : null;

  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "vitasha-standalone-"));
  const modDir = path.join(tmpRoot, input.modName);

  try {
    const metaCacheDir =
      input.metaCacheDir ?? path.join(os.tmpdir(), "vitasha-vehicle-meta-cache");
    const { viXmlPath, vstrXmlPath } = await resolveCachedVehicleMetaXml(
      cleanVid,
      input.vicerpfExe,
      input.gameDir,
      metaCacheDir
    );
    const [viText, vstrText] = await Promise.all([
      fs.readFile(viXmlPath, "utf8"),
      fs.readFile(vstrXmlPath, "utf8"),
    ]);

    const patched = buildStandaloneVehicleXmlPatches({
      vehicleInfoXmlText: viText,
      vehicleInfoStrXmlText: vstrText,
      targetHash,
      maskHash,
      seed,
    });

    const metaModDir = path.join(
      modDir,
      "packs.rpf",
      "packs",
      "base",
      "data",
      "vehicles",
      "vehicle_metadata.rpf",
      cleanVid
    );
    await fs.mkdir(metaModDir, { recursive: true });
    await Promise.all([
      fs.writeFile(path.join(metaModDir, "vehicleinfo.zmt.xml"), patched.vehicleInfoXml, "utf8"),
      fs.writeFile(path.join(metaModDir, "vehicleinfostr.zmt.xml"), patched.vehicleInfoStrXml, "utf8"),
    ]);

    const ttpfDiffDir = path.join(modDir, "data", "ttdb", "vehicles", targetStore);
    await fs.mkdir(ttpfDiffDir, { recursive: true });
    await fs.writeFile(path.join(ttpfDiffDir, `${targetHash}.png`), input.diffusePngBytes);

    if (maskHash && maskStore && input.maskPngBytes) {
      const ttpfMaskDir = path.join(modDir, "data", "ttdb", "vehicles", maskStore);
      await fs.mkdir(ttpfMaskDir, { recursive: true });
      await fs.writeFile(path.join(ttpfMaskDir, `${maskHash}.png`), input.maskPngBytes);
    }

    const langDir = path.join(modDir, "data.rpf", "data", "lang", "american_final.rpf");
    await fs.mkdir(langDir, { recursive: true });
    await fs.writeFile(
      path.join(langDir, "global.json"),
      JSON.stringify({ [patched.labelHash32]: input.displayName }, null, 2) + "\n",
      "utf8"
    );

    await runVicerpfCommand(
      input.vicerpfExe,
      [
        "mod",
        "init",
        modDir,
        "--name",
        input.modName,
        "--game",
        input.gameDir,
        "--version",
        "0.6.0",
        "--author",
        "VITASHA-Custom",
        "--description",
        `Standalone itasha livery '${input.displayName}' for ${cleanVid} (${targetHash})`,
      ],
      30_000
    );

    const { stdout, stderr } = await runVicerpfCommand(
      input.vicerpfExe,
      ["mod", "check", input.gameDir, modDir],
      180_000
    );

    return {
      tmpRoot,
      modDir,
      vehicleId: cleanVid,
      modName: input.modName,
      displayName: input.displayName,
      targetHash,
      targetStore,
      maskHash,
      maskStore,
      labelHash32: patched.labelHash32,
      checkOutput: (stdout || stderr || "OK").trim(),
    };
  } catch (err) {
    await fs.rm(tmpRoot, { recursive: true, force: true });
    throw err;
  }
}
