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
  itemKey32: string;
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

function generateHex16(seed: string): string {
  return crypto.createHash("sha256").update(seed).digest().subarray(0, 8).toString("hex");
}

function parseHex32Unsigned(hex: string): number {
  return Number.parseInt(hex.replace(/^0x/i, ""), 16) >>> 0;
}

function storeForHashParity(hex16: string): string {
  const lsb = parseInt(hex16.slice(-2), 16);
  return `ttdb_vehicles_loose_${lsb & 1}_1.ttpf`;
}

function escapeRegExp(val: string): string {
  return val.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractXmlItemBlock(
  lines: string[],
  matchSubstr: string
): { start: number; end: number; lines: string[] } | null {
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

interface RangeSlice {
  start: number;
  end: number;
  text: string;
}

/**
 * Finds the enclosing line-aligned `<Item ...>...</Item>` substring around a needle occurrence in a large XML string
 * without splitting the entire document into an array of lines.
 */
function findEnclosingItemInRange(
  xml: string,
  needle: string,
  requiredOpenPrefix: string,
  minOffset = 0,
  maxOffset = xml.length
): RangeSlice | null {
  let searchFrom = minOffset;
  while (searchFrom < maxOffset) {
    const hit = xml.indexOf(needle, searchFrom);
    if (hit === -1 || hit >= maxOffset) return null;

    // Walk backward across lines until we hit <Item ...>
    let pos = hit;
    while (pos > minOffset) {
      const prevNl = xml.lastIndexOf("\n", pos - 1);
      const lineStart = prevNl === -1 ? 0 : prevNl + 1;
      const lineEndIdx = xml.indexOf("\n", lineStart);
      const line = xml.slice(lineStart, lineEndIdx === -1 ? xml.length : lineEndIdx);
      if (line.includes("<Item")) {
        if (!line.includes(requiredOpenPrefix)) {
          pos = -1;
          break;
        }
        // Walk forward tracking nesting depth until closing </Item>
        let depth = 0;
        let scan = lineStart;
        while (scan < maxOffset) {
          const nextNl = xml.indexOf("\n", scan);
          const segEnd = nextNl === -1 ? xml.length : nextNl + 1;
          const seg = xml.slice(scan, segEnd);
          if (/<Item(?:\s|>)/.test(seg) && !/\/>\s*$/.test(seg.trimEnd())) {
            depth++;
          }
          if (seg.includes("</Item>")) {
            depth--;
            if (depth <= 0) {
              return { start: lineStart, end: segEnd, text: xml.slice(lineStart, segEnd) };
            }
          }
          scan = segEnd;
        }
        break;
      }
      if (prevNl < 0 || lineStart <= minOffset) break;
      pos = prevNl;
    }
    searchFrom = hit + needle.length;
  }
  return null;
}

interface StringEdit {
  start: number;
  end: number;
  replacement: string;
}

function applyStringEdits(xml: string, edits: StringEdit[]): string {
  const sorted = [...edits].sort((a, b) => b.start - a.start || b.end - a.end);
  const chunks: string[] = [];
  let cursor = xml.length;
  for (const ed of sorted) {
    if (ed.end > cursor) {
      throw new Error(`Overlapping string edit at ${ed.start}..${ed.end} (cursor=${cursor})`);
    }
    chunks.push(xml.slice(ed.end, cursor));
    chunks.push(ed.replacement);
    cursor = ed.start;
  }
  chunks.push(xml.slice(0, cursor));
  return chunks.reverse().join("");
}

export interface PatchXmlResult {
  vehicleInfoXml: string;
  vehicleInfoStrXml: string;
  clonedInfostrId: string;
  clonedPartId: string;
  clonedWrapId: string;
  clonedSecId: string;
  labelHash32: string;
  itemKey32: string;
  donorPartId: string;
  donorWrapId: string;
  donorSecId: string;
  donorInfostrId: string;
  donorItemKey: string;
  kitId: string | null;
}

/**
 * Injects a new standalone livery slot chain (_0xB07176AB -> _0x44CC9D8C [+ _0x57C88A9C] -> _0x0CAEF606 -> ModKit)
 * into converted vehicleinfostr.zmt.xml and vehicleinfo.zmt.xml documents without replacing any stock livery.
 */
export function buildStandaloneVehicleXmlPatches(params: {
  vehicleInfoXmlText: string;
  vehicleInfoStrXmlText: string;
  targetHash: string;
  maskHash: string | null;
  seed: string;
  itemKey32Override?: string;
}): PatchXmlResult {
  const { vehicleInfoXmlText, vehicleInfoStrXmlText, targetHash, maskHash, seed } = params;
  const viLines = vehicleInfoXmlText.split(/\r?\n/);
  const vstrLines = vehicleInfoStrXmlText.split(/\r?\n/);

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
  let donorScore = -1;

  // Standalone slots belong inside the vehicle's ModKit array (<_0x381BAF1B>), never earlier NPC preset arrays (<_0xBF340AAB>).
  const modKitRanges: Array<{ start: number; end: number }> = [];
  for (let lnIdx = 0; lnIdx < viLines.length; lnIdx++) {
    if (!/<_0x381BAF1B(?:\s|>|$)/.test(viLines[lnIdx]!)) continue;
    const endIdx = viLines.findIndex((ln, j) => j > lnIdx && ln.includes("</_0x381BAF1B>"));
    if (endIdx !== -1) {
      modKitRanges.push({ start: lnIdx + 1, end: endIdx });
    }
  }
  const findPartKitIndex = (partId: string): number => {
    const needle = `<Item>${partId}</Item>`;
    for (const range of modKitRanges) {
      for (let j = range.start; j < range.end; j++) {
        if (viLines[j]!.trim() === needle) return j;
      }
    }
    return modKitRanges.length === 0 ? viLines.findIndex((ln) => ln.trim() === needle) : -1;
  };

  for (let i = 0; i < viLines.length; i++) {
    if (!viLines[i]!.includes("<slot>0x46268FEE</slot>")) continue;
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
    const candKitIdx = findPartKitIndex(candPartId);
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
    const hasDiff = /<_0x5985B36D[^>]*>(?!0{16})[0-9a-f]{16}<\/_0x5985B36D>/i.test(infText);
    const isShopBuyable = /<_0x7A5C560D>0x4C34ECF2<\/_0x7A5C560D>/i.test(pText);
    const hasItemKey = (lblMatch?.[1] ?? "0x00000000") !== "0x00000000";
    const candScore = (hasDiff ? 4 : 0) + (isShopBuyable ? 2 : 0) + (hasItemKey ? 1 : 0);
    if (candScore > donorScore) {
      donorScore = candScore;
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
    }
    if (candScore === 7) break;
  }

  if (!donorPartBlock || !donorWrapBlock || !donorInfostrBlock || donorKitLineIdx === -1) {
    throw new Error(
      "Could not locate a stock livery slot chain (0x46268FEE -> _0x44CC9D8C -> _0xB07176AB) in this vehicle's metadata."
    );
  }

  let kitId: string | null = null;
  for (let k = donorKitLineIdx; k >= 0; k--) {
    if (viLines[k]!.includes('type="_0x78814510"')) {
      const m = viLines[k + 1]?.match(/<name>(0x[0-9A-Fa-f]+)<\/name>/);
      if (m) kitId = m[1]!;
      break;
    }
  }

  const newInfostrId = generateHash32(`${seed}:infostr`);
  const newWrapId = generateHash32(`${seed}:wrap`);
  const newSecId = donorSecBlock ? generateHash32(`${seed}:sec`) : "";
  const newPartId = generateHash32(`${seed}:part`);
  const newLabelHash32 = generateHash32(`${seed}:label`);
  const newItemKey32 = params.itemKey32Override ?? generateHash32(`${seed}:item`);

  // Patch vehicleinfostr.zmt.xml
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

  // Patch vehicleinfo.zmt.xml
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
      `<_0x73B59518>${newItemKey32}</_0x73B59518>`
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
    clonedWrapId: newWrapId,
    clonedSecId: newSecId,
    labelHash32: newLabelHash32,
    itemKey32: newItemKey32,
    donorPartId,
    donorWrapId,
    donorSecId,
    donorInfostrId,
    donorItemKey: donorLabelHash,
    kitId,
  };
}

/**
 * Patches the merged runtime `lights_and_vehicleinfo.zmt.xml` bundle (`packs.rpf/.../vehicle_metadata.rpf/lights_and_vehicleinfo.zmt`),
 * which GTA VI actually reads at runtime instead of per-car `<vehicleId>/vehicleinfo.zmt`.
 */
export function patchMergedLightsAndVehicleInfoXml(params: {
  lightsAndVehicleInfoXmlText: string;
  donorPartId: string;
  donorWrapId: string;
  donorSecId: string;
  donorInfostrId: string;
  donorItemKey: string;
  kitId: string | null;
  newPartId: string;
  newWrapId: string;
  newSecId: string;
  newInfostrId: string;
  newItemKey32: string;
}): string {
  const xml = params.lightsAndVehicleInfoXmlText;
  const edits: StringEdit[] = [];

  const rootMatch = xml.slice(0, 1024).match(/(<_0xB411FA7E\s+n=")(\d+)("[^>]*>)/);
  if (!rootMatch || rootMatch.index === undefined) {
    throw new Error("Could not find root <_0xB411FA7E n=...> header in lights_and_vehicleinfo.zmt.xml");
  }

  const wrapBlk = findEnclosingItemInRange(xml, `<name>${params.donorWrapId}</name>`, 'type="_0x44CC9D8C"');
  if (!wrapBlk) {
    throw new Error(`Could not locate wrap '${params.donorWrapId}' in lights_and_vehicleinfo.zmt.xml`);
  }
  const clonedWrap = wrapBlk.text
    .replace('<Item type="_0x44CC9D8C">', '<Item type="_0x44CC9D8C" new="1">')
    .replace(`<name>${params.donorWrapId}</name>`, `<name>${params.newWrapId}</name>`)
    .replace(`<data>${params.donorInfostrId}</data>`, `<data>${params.newInfostrId}</data>`);
  edits.push({ start: wrapBlk.end, end: wrapBlk.end, replacement: clonedWrap });

  let addedTopItems = 2;
  if (params.donorSecId && params.newSecId) {
    const secBlk = findEnclosingItemInRange(xml, `<name>${params.donorSecId}</name>`, 'type="_0x57C88A9C"');
    if (secBlk) {
      const clonedSec = secBlk.text
        .replace('<Item type="_0x57C88A9C">', '<Item type="_0x57C88A9C" new="1">')
        .replace(`<name>${params.donorSecId}</name>`, `<name>${params.newSecId}</name>`)
        .replace(new RegExp(escapeRegExp(params.donorWrapId), "g"), params.newWrapId);
      edits.push({ start: secBlk.end, end: secBlk.end, replacement: clonedSec });
      addedTopItems += 1;
    }
  }

  const partBlk = findEnclosingItemInRange(xml, `<name>${params.donorPartId}</name>`, 'type="_0x0CAEF606"');
  if (!partBlk) {
    throw new Error(`Could not locate part '${params.donorPartId}' in lights_and_vehicleinfo.zmt.xml`);
  }
  let clonedPart = partBlk.text
    .replace('<Item type="_0x0CAEF606">', '<Item type="_0x0CAEF606" new="1">')
    .replace(`<name>${params.donorPartId}</name>`, `<name>${params.newPartId}</name>`)
    .replace(
      `<_0x73B59518>${params.donorItemKey}</_0x73B59518>`,
      `<_0x73B59518>${params.newItemKey32}</_0x73B59518>`
    )
    .replace(`<Item>${params.donorWrapId}</Item>`, `<Item>${params.newWrapId}</Item>`);
  if (params.donorSecId && params.newSecId) {
    clonedPart = clonedPart.replace(`<Item>${params.donorSecId}</Item>`, `<Item>${params.newSecId}</Item>`);
  }
  edits.push({ start: partBlk.end, end: partBlk.end, replacement: clonedPart });

  // Locate target vehicle's ModKit <_0x78814510> -> <_0x381BAF1B> and append the new standalone part ID
  const kitBlk = params.kitId
    ? findEnclosingItemInRange(xml, `<name>${params.kitId}</name>`, 'type="_0x78814510"')
    : null;
  const searchStart = kitBlk ? kitBlk.start : 0;
  const searchEnd = kitBlk ? kitBlk.end : xml.length;
  const modArrayStart = xml.indexOf("<_0x381BAF1B", searchStart);
  if (modArrayStart === -1 || modArrayStart >= searchEnd) {
    throw new Error(`Could not locate <_0x381BAF1B> ModKit array (${params.kitId ?? "unknown"}) in lights_and_vehicleinfo.zmt.xml`);
  }
  const modArrayEnd = xml.indexOf("</_0x381BAF1B>", modArrayStart);
  if (modArrayEnd === -1 || modArrayEnd >= searchEnd) {
    throw new Error("Unterminated <_0x381BAF1B> block in lights_and_vehicleinfo.zmt.xml");
  }
  const modArrayHeaderEnd = xml.indexOf(">", modArrayStart) + 1;
  const modArrayHeader = xml.slice(modArrayStart, modArrayHeaderEnd);
  const countMatch = modArrayHeader.match(/(n=")(\d+)(")/);
  if (!countMatch) {
    throw new Error(`Missing count attribute in <_0x381BAF1B> header: ${modArrayHeader}`);
  }
  edits.push({
    start: modArrayStart,
    end: modArrayHeaderEnd,
    replacement: modArrayHeader.replace(/(n=")(\d+)(")/, `$1${Number(countMatch[2]) + 1}$3`),
  });

  const donorKitNeedle = `<Item>${params.donorPartId}</Item>`;
  const donorKitPos = xml.indexOf(donorKitNeedle, modArrayHeaderEnd);
  const eol = xml.includes("\r\n") ? "\r\n" : "\n";
  if (donorKitPos !== -1 && donorKitPos < modArrayEnd) {
    const lineEnd = xml.indexOf("\n", donorKitPos);
    const insertAt = lineEnd === -1 ? modArrayEnd : lineEnd + 1;
    edits.push({
      start: insertAt,
      end: insertAt,
      replacement: `        <Item new="1">${params.newPartId}</Item>${eol}`,
    });
  } else {
    edits.push({
      start: modArrayEnd,
      end: modArrayEnd,
      replacement: `  <Item new="1">${params.newPartId}</Item>${eol}      `,
    });
  }

  edits.push({
    start: rootMatch.index,
    end: rootMatch.index + rootMatch[0].length,
    replacement: `${rootMatch[1]}${Number(rootMatch[2]) + addedTopItems}${rootMatch[3]}`,
  });

  return applyStringEdits(xml, edits);
}

/**
 * Inserts a cloned `<Item>` into an ascending unsigned-32-bit-sorted XML map/array (`catalog_sp` or `catalog_unlocks_sp`).
 */
function findSortedHexInsertOffset(
  xml: string,
  containerOpenTag: string,
  containerCloseTag: string,
  entryKeyPattern: RegExp,
  newKeyVal: number,
  searchFromOffset = 0
): { headerStart: number; headerEnd: number; currentCount: number; insertAt: number } {
  const openPos = xml.indexOf(containerOpenTag, searchFromOffset);
  if (openPos === -1) {
    throw new Error(`Could not locate container '${containerOpenTag}'`);
  }
  const headerEnd = xml.indexOf(">", openPos) + 1;
  const header = xml.slice(openPos, headerEnd);
  const cntMatch = header.match(/n="(\d+)"/);
  if (!cntMatch) {
    throw new Error(`Container '${containerOpenTag}' missing n="..." attribute`);
  }
  const closePos = xml.indexOf(containerCloseTag, headerEnd);
  if (closePos === -1) {
    throw new Error(`Missing closing '${containerCloseTag}'`);
  }
  const lineStartOfClose = xml.lastIndexOf("\n", closePos) + 1;

  entryKeyPattern.lastIndex = headerEnd;
  let insertAt = lineStartOfClose;
  let m: RegExpExecArray | null;
  while ((m = entryKeyPattern.exec(xml)) !== null) {
    if (m.index >= closePos) break;
    const keyVal = parseHex32Unsigned(m[1]!);
    if (keyVal >= newKeyVal) {
      // Find opening <Item line for this entry
      let back = m.index;
      while (back > headerEnd) {
        const ls = xml.lastIndexOf("\n", back - 1) + 1;
        const le = xml.indexOf("\n", ls);
        const ln = xml.slice(ls, le === -1 ? xml.length : le);
        if (ln.includes("<Item")) {
          insertAt = ls;
          break;
        }
        back = ls - 1;
      }
      break;
    }
  }

  return {
    headerStart: openPos,
    headerEnd,
    currentCount: Number(cntMatch[1]),
    insertAt,
  };
}

/**
 * Registers the new standalone vehicle livery item key into `catalog_sp.zmt.xml` (`_0xC53812FF` & `_0x50B297C8`)
 * and `catalog_unlocks_sp.zmt.xml` (`_0xD7010B19`) in exact sorted unsigned-32-bit key order.
 */
export function buildStandaloneCatalogPatches(params: {
  catalogSpXmlText: string;
  catalogUnlocksSpXmlText: string;
  donorItemKey: string;
  donorPartId: string;
  newItemKey32: string;
  newPartId: string;
  newLabelHash32: string;
  seed: string;
}): { catalogSpXml: string; catalogUnlocksSpXml: string } {
  const { catalogSpXmlText, catalogUnlocksSpXmlText, donorItemKey, donorPartId, newItemKey32, newPartId, newLabelHash32, seed } =
    params;

  const newKeyVal = parseHex32Unsigned(newItemKey32);
  const newGuid16 = generateHex16(`${seed}:catalog-guid`);
  const cspEdits: StringEdit[] = [];

  // 1. Patch _0xC53812FF (_0x00000101 item definition table inside <_0x0622EDA3>, avoiding earlier nested arrays)
  const catalogSectionPos = catalogSpXmlText.indexOf('<_0x0622EDA3 type="_0xEEE7C663">');
  const catalogSectionStart = catalogSectionPos === -1 ? 0 : catalogSectionPos;
  const itemsStart = catalogSpXmlText.indexOf("<_0xC53812FF ", catalogSectionStart);
  const itemsEnd = itemsStart !== -1 ? catalogSpXmlText.indexOf("</_0xC53812FF>", itemsStart) : -1;
  if (itemsStart === -1 || itemsEnd === -1) {
    throw new Error("Could not locate <_0xC53812FF> item table in catalog_sp.zmt.xml");
  }
  const donorDef = findEnclosingItemInRange(
    catalogSpXmlText,
    `<_0x6098A50E>${donorItemKey}</_0x6098A50E>`,
    'type="_0x00000101"',
    itemsStart,
    itemsEnd
  );
  if (!donorDef) {
    throw new Error(`Donor catalog item definition '${donorItemKey}' not found in <_0xC53812FF>`);
  }
  const clonedDef = donorDef.text
    .replace('<Item type="_0x00000101">', '<Item type="_0x00000101" new="1">')
    .replace(`<_0x6098A50E>${donorItemKey}</_0x6098A50E>`, `<_0x6098A50E>${newItemKey32}</_0x6098A50E>`)
    .replace(`<kEY>${donorItemKey}</kEY>`, `<kEY>${newItemKey32}</kEY>`)
    .replace(`<_0x6C42F444>${donorPartId}</_0x6C42F444>`, `<_0x6C42F444>${newPartId}</_0x6C42F444>`)
    .replace(/(<_0xA56A5DFC[^>]*>)[0-9a-f]{16}(<\/_0xA56A5DFC>)/i, `$1${newGuid16}$2`);

  const defIns = findSortedHexInsertOffset(
    catalogSpXmlText,
    "<_0xC53812FF ",
    "</_0xC53812FF>",
    /<_0x6098A50E>(0x[0-9A-Fa-f]+)<\/_0x6098A50E>/g,
    newKeyVal,
    catalogSectionStart
  );
  cspEdits.push({
    start: defIns.headerStart,
    end: defIns.headerEnd,
    replacement: catalogSpXmlText
      .slice(defIns.headerStart, defIns.headerEnd)
      .replace(/n="\d+"/, `n="${defIns.currentCount + 1}"`),
  });
  cspEdits.push({ start: defIns.insertAt, end: defIns.insertAt, replacement: clonedDef });

  // 2. Patch _0x50B297C8 (_0x00000106 display-string binding table)
  const strStart = catalogSpXmlText.indexOf("<_0x50B297C8 ");
  const strEnd = strStart !== -1 ? catalogSpXmlText.indexOf("</_0x50B297C8>", strStart) : -1;
  if (strStart === -1 || strEnd === -1) {
    throw new Error("Could not locate <_0x50B297C8> UI label table in catalog_sp.zmt.xml");
  }
  const donorStr = findEnclosingItemInRange(
    catalogSpXmlText,
    `<_0x6098A50E>${donorItemKey}</_0x6098A50E>`,
    'type="_0x00000106"',
    strStart,
    strEnd
  );
  if (!donorStr) {
    throw new Error(`Donor catalog label binding '${donorItemKey}' not found in <_0x50B297C8>`);
  }
  const clonedStr = donorStr.text
    .replace('<Item type="_0x00000106">', '<Item type="_0x00000106" new="1">')
    .replace(`<_0x6098A50E>${donorItemKey}</_0x6098A50E>`, `<_0x6098A50E>${newItemKey32}</_0x6098A50E>`)
    .replace(`<kEY>${donorItemKey}</kEY>`, `<kEY>${newItemKey32}</kEY>`)
    .replace(/(<_0x33429E55[^>]*>\s*<Item>)0x[0-9A-Fa-f]+(<\/Item>)/g, `$1${newLabelHash32}$2`);

  const strIns = findSortedHexInsertOffset(
    catalogSpXmlText,
    "<_0x50B297C8 ",
    "</_0x50B297C8>",
    /<_0x6098A50E>(0x[0-9A-Fa-f]+)<\/_0x6098A50E>/g,
    newKeyVal
  );
  cspEdits.push({
    start: strIns.headerStart,
    end: strIns.headerEnd,
    replacement: catalogSpXmlText
      .slice(strIns.headerStart, strIns.headerEnd)
      .replace(/n="\d+"/, `n="${strIns.currentCount + 1}"`),
  });
  cspEdits.push({ start: strIns.insertAt, end: strIns.insertAt, replacement: clonedStr });

  // 3. Patch catalog_unlocks_sp.zmt.xml (<_0xD7010B19 n="..."> array)
  const unlIns = findSortedHexInsertOffset(
    catalogUnlocksSpXmlText,
    "<_0xD7010B19 n=",
    "</_0xD7010B19>",
    /<Item>(0x[0-9A-Fa-f]+)<\/Item>/g,
    newKeyVal
  );
  const eol = catalogUnlocksSpXmlText.includes("\r\n") ? "\r\n" : "\n";
  const culEdits: StringEdit[] = [
    {
      start: unlIns.headerStart,
      end: unlIns.headerEnd,
      replacement: catalogUnlocksSpXmlText
        .slice(unlIns.headerStart, unlIns.headerEnd)
        .replace(/n="\d+"/, `n="${unlIns.currentCount + 1}"`),
    },
    {
      start: unlIns.insertAt,
      end: unlIns.insertAt,
      replacement: `        <Item new="1">${newItemKey32}</Item>${eol}`,
    },
  ];

  return {
    catalogSpXml: applyStringEdits(catalogSpXmlText, cspEdits),
    catalogUnlocksSpXml: applyStringEdits(catalogUnlocksSpXmlText, culEdits),
  };
}

async function resolveCachedMetaFiles(
  vehicleId: string,
  vicerpfExe: string,
  gameDir: string,
  metaCacheDir: string
): Promise<{
  viXmlPath: string;
  vstrXmlPath: string;
  lightsAndViXmlPath: string;
  catalogSpXmlPath: string;
  catalogUnlocksXmlPath: string;
}> {
  const vehicleDir = path.join(
    metaCacheDir,
    "packs.rpf",
    "packs",
    "base",
    "data",
    "vehicles",
    "vehicle_metadata.rpf",
    vehicleId
  );
  const viXmlPath = path.join(vehicleDir, "vehicleinfo.zmt.xml");
  const vstrXmlPath = path.join(vehicleDir, "vehicleinfostr.zmt.xml");
  const lightsAndViXmlPath = path.join(
    metaCacheDir,
    "packs.rpf",
    "packs",
    "base",
    "data",
    "vehicles",
    "vehicle_metadata.rpf",
    "lights_and_vehicleinfo.zmt.xml"
  );
  const catalogSpXmlPath = path.join(
    metaCacheDir,
    "pack",
    "story000",
    "story000.rpf",
    "data",
    "itemdatabase",
    "catalog_sp.rpf",
    "catalog_sp.zmt.xml"
  );
  const catalogUnlocksXmlPath = path.join(
    metaCacheDir,
    "pack",
    "story000",
    "story000.rpf",
    "data",
    "itemdatabase",
    "catalog_unlocks_sp.zmt.xml"
  );

  const ensureConverted = async (srcRpfEntry: string, expectedFile: string, timeoutMs: number) => {
    try {
      await fs.access(expectedFile);
    } catch {
      await fs.mkdir(metaCacheDir, { recursive: true });
      await runVicerpfCommand(vicerpfExe, ["convert", srcRpfEntry, "-o", metaCacheDir], timeoutMs);
      await fs.access(expectedFile);
    }
  };

  const vehBase = path.join(
    gameDir,
    "packs.rpf",
    "packs",
    "base",
    "data",
    "vehicles",
    "vehicle_metadata.rpf"
  );
  const storyBase = path.join(gameDir, "pack", "story000", "story000.rpf", "data", "itemdatabase");

  await Promise.all([
    ensureConverted(path.join(vehBase, vehicleId, "vehicleinfo.zmt"), viXmlPath, 60_000),
    ensureConverted(path.join(vehBase, vehicleId, "vehicleinfostr.zmt"), vstrXmlPath, 60_000),
    ensureConverted(path.join(vehBase, "lights_and_vehicleinfo.zmt"), lightsAndViXmlPath, 120_000),
    ensureConverted(path.join(storyBase, "catalog_sp.rpf", "catalog_sp.zmt"), catalogSpXmlPath, 120_000),
    ensureConverted(path.join(storyBase, "catalog_unlocks_sp.zmt"), catalogUnlocksXmlPath, 60_000),
  ]);

  return {
    viXmlPath,
    vstrXmlPath,
    lightsAndViXmlPath,
    catalogSpXmlPath,
    catalogUnlocksXmlPath,
  };
}

/**
 * Stages a self-contained standalone livery slot mod (new loose texture hash, runtime lights_and_vehicleinfo ModKit slot,
 * story000 item catalog + unlock registration, idb_vehiclemod/global label, and `vicerpf mod check`).
 */
export async function stageStandaloneSlotModFolder(
  input: StandaloneSlotInput
): Promise<StandaloneSlotStageResult> {
  const cleanVid = input.vehicleId.trim().toLowerCase();
  if (!cleanVid || cleanVid === "custom") {
    throw new Error(
      "Please select an actual local GTA VI vehicle ID (e.g. sultan, elegy, akane) before creating a standalone slot."
    );
  }

  const seed = `${cleanVid}:${input.modName}:${input.displayName}`;
  const targetHash =
    input.targetHash && /^[0-9a-f]{16}$/i.test(input.targetHash)
      ? input.targetHash.toLowerCase()
      : generateParityHash16(seed, 0);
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
    const metaCacheDir = input.metaCacheDir ?? path.join(os.tmpdir(), "vitasha-vehicle-meta-cache");
    const paths = await resolveCachedMetaFiles(cleanVid, input.vicerpfExe, input.gameDir, metaCacheDir);

    const [viText, vstrText] = await Promise.all([
      fs.readFile(paths.viXmlPath, "utf8"),
      fs.readFile(paths.vstrXmlPath, "utf8"),
    ]);

    const patched = buildStandaloneVehicleXmlPatches({
      vehicleInfoXmlText: viText,
      vehicleInfoStrXmlText: vstrText,
      targetHash,
      maskHash,
      seed,
    });

    const [lviText, cspText, culText] = await Promise.all([
      fs.readFile(paths.lightsAndViXmlPath, "utf8"),
      fs.readFile(paths.catalogSpXmlPath, "utf8"),
      fs.readFile(paths.catalogUnlocksXmlPath, "utf8"),
    ]);

    const patchedLightsAndVi = patchMergedLightsAndVehicleInfoXml({
      lightsAndVehicleInfoXmlText: lviText,
      donorPartId: patched.donorPartId,
      donorWrapId: patched.donorWrapId,
      donorSecId: patched.donorSecId,
      donorInfostrId: patched.donorInfostrId,
      donorItemKey: patched.donorItemKey,
      kitId: patched.kitId,
      newPartId: patched.clonedPartId,
      newWrapId: patched.clonedWrapId,
      newSecId: patched.clonedSecId,
      newInfostrId: patched.clonedInfostrId,
      newItemKey32: patched.itemKey32,
    });

    const patchedCatalog = buildStandaloneCatalogPatches({
      catalogSpXmlText: cspText,
      catalogUnlocksSpXmlText: culText,
      donorItemKey: patched.donorItemKey,
      donorPartId: patched.donorPartId,
      newItemKey32: patched.itemKey32,
      newPartId: patched.clonedPartId,
      newLabelHash32: patched.labelHash32,
      seed,
    });

    const vehMetaModRoot = path.join(
      modDir,
      "packs.rpf",
      "packs",
      "base",
      "data",
      "vehicles",
      "vehicle_metadata.rpf"
    );
    const vehicleMetaModDir = path.join(vehMetaModRoot, cleanVid);
    const catalogModDir = path.join(
      modDir,
      "pack",
      "story000",
      "story000.rpf",
      "data",
      "itemdatabase"
    );
    await Promise.all([
      fs.mkdir(vehicleMetaModDir, { recursive: true }),
      fs.mkdir(path.join(catalogModDir, "catalog_sp.rpf"), { recursive: true }),
    ]);

    await Promise.all([
      fs.writeFile(path.join(vehMetaModRoot, "lights_and_vehicleinfo.zmt.xml"), patchedLightsAndVi, "utf8"),
      fs.writeFile(path.join(vehicleMetaModDir, "vehicleinfostr.zmt.xml"), patched.vehicleInfoStrXml, "utf8"),
      fs.writeFile(path.join(catalogModDir, "catalog_sp.rpf", "catalog_sp.zmt.xml"), patchedCatalog.catalogSpXml, "utf8"),
      fs.writeFile(path.join(catalogModDir, "catalog_unlocks_sp.zmt.xml"), patchedCatalog.catalogUnlocksSpXml, "utf8"),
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
    const labelJson = JSON.stringify({ [patched.labelHash32]: input.displayName }, null, 2) + "\n";
    await Promise.all([
      fs.writeFile(path.join(langDir, "idb_vehiclemod.json"), labelJson, "utf8"),
      fs.writeFile(path.join(langDir, "global.json"), labelJson, "utf8"),
    ]);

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
      300_000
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
      itemKey32: patched.itemKey32,
      checkOutput: (stdout || stderr || "OK").trim(),
    };
  } catch (err) {
    await fs.rm(tmpRoot, { recursive: true, force: true });
    throw err;
  }
}
