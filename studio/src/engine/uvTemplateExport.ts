import { strToU8, zipSync } from "fflate";
import type { UvZone } from "../../../core/schema/types.js";
import { canvasToPngBytes } from "./baker.js";
import type { UvZoneRect } from "./uvZones.js";

export type PanelKind =
  | "hood"
  | "roof"
  | "trunk"
  | "body_left"
  | "body_right"
  | "front_bumper"
  | "rear_bumper"
  | "spoiler"
  | "trim";

export interface PanelStyle {
  id: PanelKind;
  title: string;
  hex: string;
  rgb: [number, number, number];
}

export const PANEL_STYLES: Record<PanelKind, PanelStyle> = {
  hood: { id: "hood", title: "HOOD", hex: "#a78bfa", rgb: [167, 139, 250] },
  roof: { id: "roof", title: "ROOF", hex: "#34d399", rgb: [52, 211, 153] },
  trunk: { id: "trunk", title: "TRUNK", hex: "#fbbf24", rgb: [251, 191, 36] },
  body_left: { id: "body_left", title: "LEFT", hex: "#38bdf8", rgb: [56, 189, 248] },
  body_right: { id: "body_right", title: "RIGHT", hex: "#f472b6", rgb: [244, 114, 182] },
  front_bumper: { id: "front_bumper", title: "FRONT", hex: "#fb7185", rgb: [251, 113, 133] },
  rear_bumper: { id: "rear_bumper", title: "REAR", hex: "#60a5fa", rgb: [96, 165, 250] },
  spoiler: { id: "spoiler", title: "SPOILER", hex: "#14b8a6", rgb: [20, 184, 166] },
  trim: { id: "trim", title: "TRIM", hex: "#94a3b8", rgb: [148, 163, 184] },
};

export interface ClassifiedUvTriangle {
  panel: PanelKind;
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  u2: number;
  v2: number;
  forwardCoord: number;
}

export interface PanelClassifyBounds {
  xMid: number;
  yMin: number;
  ySpan: number;
  frontIsNegZ: boolean;
  hoodEndZ: number;
  trunkStartZ: number;
}

export function classifyTrianglePanel(
  cx: number,
  cy: number,
  cz: number,
  nx: number,
  ny: number,
  nz: number,
  boneName: string,
  bounds: PanelClassifyBounds
): PanelKind {
  const low = boneName.toLowerCase();
  if (low.includes("spoiler")) return "spoiler";
  if (low.includes("bumper_f")) return "front_bumper";
  if (low.includes("bumper_r")) return "rear_bumper";
  if ((low.includes("bonnet") || low.includes("hood")) && ny > 0.2) return "hood";
  if ((low.includes("boot") || low.includes("trunk")) && ny > 0.2) return "trunk";

  const ax = Math.abs(nx);
  const ay = Math.abs(ny);
  const az = Math.abs(nz);

  if (ax >= ay * 0.75 && ax >= az * 0.75) {
    return nx < -0.15 || cx < bounds.xMid - 0.1 ? "body_left" : "body_right";
  }
  if (ny > 0.25 && ay >= az) {
    const inHood = bounds.frontIsNegZ ? cz < bounds.hoodEndZ : cz > bounds.hoodEndZ;
    const inTrunk = bounds.frontIsNegZ ? cz > bounds.trunkStartZ : cz < bounds.trunkStartZ;
    if (inHood) return "hood";
    if (inTrunk) return "trunk";
    if (cy > bounds.yMin + bounds.ySpan * 0.48) return "roof";
    return cx < bounds.xMid ? "body_left" : "body_right";
  }
  const isFront = bounds.frontIsNegZ ? nz < 0 : nz > 0;
  const inFrontEnd = bounds.frontIsNegZ ? cz < bounds.hoodEndZ : cz > bounds.hoodEndZ;
  const inRearEnd = bounds.frontIsNegZ ? cz > bounds.trunkStartZ : cz < bounds.trunkStartZ;
  if (isFront || inFrontEnd) return "front_bumper";
  if (!isFront || inRearEnd) return "rear_bumper";
  return cx < bounds.xMid ? "body_left" : "body_right";
}

interface GltfJsonMinimal {
  accessors?: Array<{
    bufferView: number;
    byteOffset?: number;
    count: number;
    componentType: number;
    normalized?: boolean;
    type: string;
  }>;
  bufferViews?: Array<{
    byteOffset?: number;
    byteStride?: number;
  }>;
  materials?: Array<{ name?: string }>;
  meshes?: Array<{
    primitives?: Array<{
      attributes: Record<string, number>;
      indices?: number;
      material?: number;
    }>;
  }>;
  nodes?: Array<{ name?: string; mesh?: number; skin?: number }>;
  skins?: Array<{ joints?: number[] }>;
}

function readAccessorValues(
  gltf: GltfJsonMinimal,
  binView: DataView,
  accIdx: number
): { data: Float32Array; numComp: number; count: number } {
  const acc = gltf.accessors?.[accIdx];
  const bv = acc ? gltf.bufferViews?.[acc.bufferView] : undefined;
  if (!acc || !bv) return { data: new Float32Array(0), numComp: 1, count: 0 };

  const numComp =
    acc.type === "VEC2" ? 2 : acc.type === "VEC3" ? 3 : acc.type === "VEC4" ? 4 : 1;
  const baseOff = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const out = new Float32Array(acc.count * numComp);

  const ct = acc.componentType;
  const stride =
    ct === 5126 ? 4 : ct === 5125 ? 4 : ct === 5123 || ct === 5122 ? 2 : 1;
  const elemStride =
    bv.byteStride && bv.byteStride >= stride * numComp ? bv.byteStride : stride * numComp;
  const norm = Boolean(acc.normalized);

  for (let v = 0; v < acc.count; v++) {
    const vBase = baseOff + v * elemStride;
    for (let k = 0; k < numComp; k++) {
      const off = vBase + k * stride;
      if (off + stride > binView.byteLength) break;
      let val = 0;
      if (ct === 5126) val = binView.getFloat32(off, true);
      else if (ct === 5125) val = binView.getUint32(off, true);
      else if (ct === 5123) {
        val = binView.getUint16(off, true);
        if (norm) val /= 65535;
      } else if (ct === 5122) {
        val = binView.getInt16(off, true);
        if (norm) val = Math.max(-1, val / 32767);
      } else if (ct === 5121) {
        val = binView.getUint8(off);
        if (norm) val /= 255;
      } else if (ct === 5120) {
        val = binView.getInt8(off);
        if (norm) val = Math.max(-1, val / 127);
      }
      out[v * numComp + k] = val;
    }
  }
  return { data: out, numComp, count: acc.count };
}

/**
 * Parses a local GLB binary (directly in browser or Node) and classifies its livery triangles
 * into 3D car panels for crisp 1:1 2048px / 4096px GFX template rendering.
 */
export function extractClassifiedGlbUvTriangles(glbBytes: Uint8Array): {
  frontIsNegZ: boolean;
  usedChannel: "TEXCOORD_0" | "TEXCOORD_2";
  triangles: ClassifiedUvTriangle[];
} {
  if (glbBytes.byteLength < 20) {
    return { frontIsNegZ: true, usedChannel: "TEXCOORD_0", triangles: [] };
  }
  const view = new DataView(glbBytes.buffer, glbBytes.byteOffset, glbBytes.byteLength);
  if (view.getUint32(0, true) !== 0x46546c67) {
    return { frontIsNegZ: true, usedChannel: "TEXCOORD_0", triangles: [] };
  }

  const jsonLen = view.getUint32(12, true);
  if (20 + jsonLen > glbBytes.byteLength) {
    return { frontIsNegZ: true, usedChannel: "TEXCOORD_0", triangles: [] };
  }
  const gltf = JSON.parse(
    new TextDecoder().decode(glbBytes.subarray(20, 20 + jsonLen))
  ) as GltfJsonMinimal;

  const binHeaderOff = 20 + jsonLen;
  if (binHeaderOff + 8 > glbBytes.byteLength) {
    return { frontIsNegZ: true, usedChannel: "TEXCOORD_0", triangles: [] };
  }
  const binLen = view.getUint32(binHeaderOff, true);
  const binView = new DataView(
    glbBytes.buffer,
    glbBytes.byteOffset + binHeaderOff + 8,
    Math.min(binLen, glbBytes.byteLength - (binHeaderOff + 8))
  );

  const mats = gltf.materials ?? [];
  const hasLiveryUv2 = mats.some((m) => m.name === "livery_uv2");
  const meshes = gltf.meshes ?? [];
  const nodes = gltf.nodes ?? [];
  const skins = gltf.skins ?? [];

  // Raw vicerpf GLBs store the livery UV channel on TEXCOORD_2 of vehicle shader primitives
  let hasTexcoord2 = false;
  let hasPaintShaderTexcoord2 = false;
  if (!hasLiveryUv2) {
    for (let mi = 0; mi < Math.min(2, meshes.length); mi++) {
      for (const pr of meshes[mi]?.primitives ?? []) {
        if (pr.attributes.TEXCOORD_2 === undefined) continue;
        hasTexcoord2 = true;
        const matName = pr.material !== undefined ? mats[pr.material]?.name ?? "" : "";
        if (/shader([012])(?:_|$)/i.test(matName)) {
          hasPaintShaderTexcoord2 = true;
        }
      }
    }
  }
  const usedChannel: "TEXCOORD_0" | "TEXCOORD_2" =
    !hasLiveryUv2 && hasTexcoord2 ? "TEXCOORD_2" : "TEXCOORD_0";

  interface PrimRef {
    pos: Float32Array;
    uv: Float32Array;
    idx: Float32Array;
    joints?: Float32Array;
    jointNames: string[];
  }
  const batches: PrimRef[] = [];

  for (let mi = 0; mi < Math.min(2, meshes.length); mi++) {
    let jointNames: string[] = [];
    for (const node of nodes) {
      if (node.mesh === mi && node.skin !== undefined) {
        const skin = skins[node.skin];
        jointNames = (skin?.joints ?? []).map((ji) => nodes[ji]?.name ?? "");
        break;
      }
    }

    for (const pr of meshes[mi]?.primitives ?? []) {
      const matName = pr.material !== undefined ? mats[pr.material]?.name ?? "" : "";
      if (hasLiveryUv2) {
        if (matName !== "livery_uv2") continue;
      } else if (hasTexcoord2) {
        if (pr.attributes.TEXCOORD_2 === undefined) continue;
        if (hasPaintShaderTexcoord2 && !/shader([012])(?:_|$)/i.test(matName)) continue;
      }
      const posAcc = pr.attributes.POSITION;
      const uvAcc = usedChannel === "TEXCOORD_2" ? pr.attributes.TEXCOORD_2 : pr.attributes.TEXCOORD_0;
      const idxAcc = pr.indices;
      if (posAcc === undefined || uvAcc === undefined || idxAcc === undefined) continue;
      const pos = readAccessorValues(gltf, binView, posAcc).data;
      const uv = readAccessorValues(gltf, binView, uvAcc).data;
      const idx = readAccessorValues(gltf, binView, idxAcc).data;
      const jAcc = pr.attributes.JOINTS_0;
      const joints = jAcc !== undefined ? readAccessorValues(gltf, binView, jAcc).data : undefined;
      batches.push({ pos, uv, idx, joints, jointNames });
    }
  }

  if (batches.length === 0) return { frontIsNegZ: true, usedChannel, triangles: [] };

  let xMin = Infinity;
  let xMax = -Infinity;
  let yMin = Infinity;
  let yMax = -Infinity;
  let zMin = Infinity;
  let zMax = -Infinity;
  let bonnetZSum = 0;
  let bonnetCnt = 0;
  let bootZSum = 0;
  let bootCnt = 0;

  for (const b of batches) {
    for (let vi = 0; vi < b.pos.length; vi += 3) {
      const x = b.pos[vi]!;
      const y = b.pos[vi + 1]!;
      const z = b.pos[vi + 2]!;
      if (x < xMin) xMin = x;
      if (x > xMax) xMax = x;
      if (y < yMin) yMin = y;
      if (y > yMax) yMax = y;
      if (z < zMin) zMin = z;
      if (z > zMax) zMax = z;

      if (b.joints && b.jointNames.length > 0) {
        const jIdx = Math.round(b.joints[(vi / 3) * 4] ?? 0);
        const jName = (b.jointNames[jIdx] ?? "").toLowerCase();
        if (jName.includes("bonnet") || jName.includes("hood")) {
          bonnetZSum += z;
          bonnetCnt++;
        } else if (jName.includes("boot") || jName.includes("trunk")) {
          bootZSum += z;
          bootCnt++;
        }
      }
    }
  }

  const frontIsNegZ =
    bonnetCnt > 0 && bootCnt > 0 ? bonnetZSum / bonnetCnt < bootZSum / bootCnt : true;
  const zSpan = Math.max(0.01, zMax - zMin);
  const bounds: PanelClassifyBounds = {
    xMid: (xMin + xMax) * 0.5,
    yMin,
    ySpan: Math.max(0.01, yMax - yMin),
    frontIsNegZ,
    hoodEndZ: frontIsNegZ ? zMin + zSpan * 0.36 : zMax - zSpan * 0.36,
    trunkStartZ: frontIsNegZ ? zMin + zSpan * 0.72 : zMax - zSpan * 0.72,
  };

  const triangles: ClassifiedUvTriangle[] = [];
  for (const b of batches) {
    for (let ti = 0; ti + 2 < b.idx.length; ti += 3) {
      const a = b.idx[ti]!;
      const bIdx = b.idx[ti + 1]!;
      const c = b.idx[ti + 2]!;
      const ax = b.pos[a * 3]!;
      const ay = b.pos[a * 3 + 1]!;
      const az = b.pos[a * 3 + 2]!;
      const bx = b.pos[bIdx * 3]!;
      const by = b.pos[bIdx * 3 + 1]!;
      const bz = b.pos[bIdx * 3 + 2]!;
      const cxp = b.pos[c * 3]!;
      const cyp = b.pos[c * 3 + 1]!;
      const czp = b.pos[c * 3 + 2]!;

      const ux = bx - ax;
      const uy = by - ay;
      const uz = bz - az;
      const vx = cxp - ax;
      const vy = cyp - ay;
      const vz = czp - az;
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const nlen = Math.hypot(nx, ny, nz) || 1;
      nx /= nlen;
      ny /= nlen;
      nz /= nlen;

      const boneName =
        b.joints && b.jointNames.length > 0
          ? b.jointNames[Math.round(b.joints[a * 4] ?? 0)] ?? ""
          : "";
      const centZ = (az + bz + czp) / 3;
      const panel = classifyTrianglePanel(
        (ax + bx + cxp) / 3,
        (ay + by + cyp) / 3,
        centZ,
        nx,
        ny,
        nz,
        boneName,
        bounds
      );

      const u0 = b.uv[a * 2]!;
      const v0 = b.uv[a * 2 + 1]!;
      const u1 = b.uv[bIdx * 2]!;
      const v1 = b.uv[bIdx * 2 + 1]!;
      const u2 = b.uv[c * 2]!;
      const v2 = b.uv[c * 2 + 1]!;
      if (
        u0 < -0.03 || u0 > 1.03 || v0 < -0.03 || v0 > 1.03 ||
        u1 < -0.03 || u1 > 1.03 || v1 < -0.03 || v1 > 1.03 ||
        u2 < -0.03 || u2 > 1.03 || v2 < -0.03 || v2 > 1.03
      ) {
        continue;
      }
      const maxEdge = Math.max(
        Math.abs(u1 - u0),
        Math.abs(u2 - u0),
        Math.abs(u2 - u1),
        Math.abs(v1 - v0),
        Math.abs(v2 - v0),
        Math.abs(v2 - v1)
      );
      if (maxEdge > 0.35) continue;
      const uvArea = Math.abs((u1 - u0) * (v2 - v0) - (u2 - u0) * (v1 - v0)) * 0.5;
      if (uvArea <= 1e-7) continue;

      triangles.push({
        panel,
        u0,
        v0,
        u1,
        v1,
        u2,
        v2,
        forwardCoord: frontIsNegZ ? -centZ : centZ,
      });
    }
  }

  return { frontIsNegZ, usedChannel, triangles };
}

export interface ClientUvSynthResult {
  zones: Record<UvZone, UvZoneRect>;
  loadedZoneIds: UvZone[];
  usedChannel: "TEXCOORD_0" | "TEXCOORD_2";
  triangleCount: number;
  wireframeCanvas: HTMLCanvasElement;
  heatmapCanvas: HTMLCanvasElement;
}

const PANEL_TO_UV_ZONE: Partial<Record<PanelKind, UvZone>> = {
  hood: "hood",
  roof: "roof",
  trunk: "trunk",
  body_left: "body_left",
  body_right: "body_right",
  front_bumper: "front_bumper",
  rear_bumper: "rear_bumper",
  spoiler: "spoiler",
};

/**
 * Derives normalized per-panel UV zone boxes from classified GLB triangles in-browser
 * (pure CPU geometry stats; zero Rockstar assets required).
 */
export function computeZonesFromClassifiedTriangles(
  triangles: ClassifiedUvTriangle[],
  baseZones: Record<UvZone, UvZoneRect>
): { zones: Record<UvZone, UvZoneRect>; loadedZoneIds: UvZone[] } {
  const stats = new Map<
    UvZone,
    { count: number; minU: number; maxU: number; minV: number; maxV: number }
  >();
  for (const t of triangles) {
    const zId = PANEL_TO_UV_ZONE[t.panel];
    if (!zId) continue;
    const minU = Math.max(0, Math.min(1, t.u0, t.u1, t.u2));
    const maxU = Math.max(0, Math.min(1, Math.max(t.u0, t.u1, t.u2)));
    const minV = Math.max(0, Math.min(1, t.v0, t.v1, t.v2));
    const maxV = Math.max(0, Math.min(1, Math.max(t.v0, t.v1, t.v2)));
    const cur = stats.get(zId);
    if (!cur) {
      stats.set(zId, { count: 1, minU, maxU, minV, maxV });
    } else {
      cur.count++;
      if (minU < cur.minU) cur.minU = minU;
      if (maxU > cur.maxU) cur.maxU = maxU;
      if (minV < cur.minV) cur.minV = minV;
      if (maxV > cur.maxV) cur.maxV = maxV;
    }
  }

  const zones: Record<UvZone, UvZoneRect> = { ...baseZones };
  const loadedZoneIds: UvZone[] = [];
  for (const [zId, s] of stats.entries()) {
    const w = s.maxU - s.minU;
    const h = s.maxV - s.minV;
    if (s.count < 20 || w < 0.015 || h < 0.015) continue;
    zones[zId] = {
      ...zones[zId],
      x: s.minU,
      y: s.minV,
      width: w,
      height: h,
    };
    loadedZoneIds.push(zId);
  }
  loadedZoneIds.push("full_uv");
  return { zones, loadedZoneIds };
}

/**
 * Generates live 2D UV2 wireframe, panel heatmap, and zones directly in the browser from any
 * local `.glb` (patched `livery_uv2` or raw `vicerpf convert *_hi.zft` with `TEXCOORD_2`).
 */
export function synthesizeClientUvTemplateFromGlb(
  glbBytes: Uint8Array,
  label: string,
  baseZones: Record<UvZone, UvZoneRect>
): ClientUvSynthResult | null {
  const parsed = extractClassifiedGlbUvTriangles(glbBytes);
  if (parsed.triangles.length === 0) return null;

  const { zones, loadedZoneIds } = computeZonesFromClassifiedTriangles(
    parsed.triangles,
    baseZones
  );

  const wireframeCanvas = document.createElement("canvas");
  renderGfxTemplateCanvas(wireframeCanvas, {
    size: 2048,
    vehicleId: label,
    label,
    includeGrid: false,
    includeFill: false,
    includeWireframe: true,
    includeLabels: true,
    includeBanner: false,
    triangles: parsed.triangles,
  });

  const heatmapCanvas = document.createElement("canvas");
  renderGfxTemplateCanvas(heatmapCanvas, {
    size: 2048,
    vehicleId: label,
    label,
    includeGrid: true,
    includeFill: true,
    includeWireframe: true,
    includeLabels: true,
    includeBanner: false,
    triangles: parsed.triangles,
  });

  return {
    zones,
    loadedZoneIds,
    usedChannel: parsed.usedChannel,
    triangleCount: parsed.triangles.length,
    wireframeCanvas,
    heatmapCanvas,
  };
}

export interface GfxTemplateRenderOptions {
  size: 1024 | 2048 | 4096;
  vehicleId: string;
  label: string;
  includeGrid?: boolean;
  includeFill?: boolean;
  includeWireframe?: boolean;
  includeLabels?: boolean;
  includeBanner?: boolean;
  triangles?: ClassifiedUvTriangle[];
  zones?: Record<UvZone, UvZoneRect>;
}

interface PanelCallout {
  panel: PanelKind;
  title: string;
  hex: string;
  rgb: [number, number, number];
  meanU: number;
  meanV: number;
  dirU: number;
  dirV: number;
  hasArrow: boolean;
}

function computePanelCallouts(tris: ClassifiedUvTriangle[]): PanelCallout[] {
  const byPanel = new Map<
    PanelKind,
    Array<{ cu: number; cv: number; fwd: number; area: number }>
  >();

  for (const t of tris) {
    const area = Math.max(
      1e-7,
      Math.abs((t.u1 - t.u0) * (t.v2 - t.v0) - (t.u2 - t.u0) * (t.v1 - t.v0)) * 0.5
    );
    let list = byPanel.get(t.panel);
    if (!list) {
      list = [];
      byPanel.set(t.panel, list);
    }
    list.push({
      cu: (t.u0 + t.u1 + t.u2) / 3,
      cv: (t.v0 + t.v1 + t.v2) / 3,
      fwd: t.forwardCoord,
      area,
    });
  }

  const callouts: PanelCallout[] = [];
  for (const [panel, pts] of byPanel.entries()) {
    if (panel === "trim" || pts.length < 40) continue;
    const totalArea = pts.reduce((s, p) => s + p.area, 0);
    if (totalArea < 0.004) continue;

    const grid = new Float32Array(256);
    for (const p of pts) {
      const gx = Math.min(15, Math.max(0, Math.floor(p.cu * 16)));
      const gy = Math.min(15, Math.max(0, Math.floor(p.cv * 16)));
      grid[gy * 16 + gx]! += p.area;
    }
    let bestCell = 0;
    for (let ci = 1; ci < 256; ci++) {
      if (grid[ci]! > grid[bestCell]!) bestCell = ci;
    }
    const peakU = ((bestCell % 16) + 0.5) / 16;
    const peakV = (Math.floor(bestCell / 16) + 0.5) / 16;
    const near = pts.filter(
      (p) => Math.abs(p.cu - peakU) < 0.16 && Math.abs(p.cv - peakV) < 0.16
    );
    const sample = near.length >= 15 ? near : pts;

    const wSum = sample.reduce((s, p) => s + p.area, 0);
    const meanU = sample.reduce((s, p) => s + p.cu * p.area, 0) / wSum;
    const meanV = sample.reduce((s, p) => s + p.cv * p.area, 0) / wSum;
    const meanF = sample.reduce((s, p) => s + p.fwd * p.area, 0) / wSum;
    let du = 0;
    let dv = 0;
    for (const p of sample) {
      const df = p.fwd - meanF;
      du += p.area * (p.cu - meanU) * df;
      dv += p.area * (p.cv - meanV) * df;
    }
    du /= wSum;
    dv /= wSum;
    const mag = Math.hypot(du, dv);
    const st = PANEL_STYLES[panel];
    callouts.push({
      panel,
      title: st.title,
      hex: st.hex,
      rgb: st.rgb,
      meanU,
      meanV,
      dirU: mag > 1e-6 ? du / mag : 0,
      dirV: mag > 1e-6 ? dv / mag : 0,
      hasArrow: mag > 1e-6,
    });
  }
  return callouts;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Renders a crisp transparent-background 1:1 GFX Designer UV Template (2048x2048 or 4096x4096)
 * directly to a 2D canvas, complete with color-coded panels, wireframe seams, grid, and FRONT arrows.
 */
export function renderGfxTemplateCanvas(
  canvas: HTMLCanvasElement,
  options: GfxTemplateRenderOptions
): void {
  const sz = options.size;
  canvas.width = sz;
  canvas.height = sz;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.clearRect(0, 0, sz, sz);
  const scaleFactor = sz / 2048;
  const wantGrid = options.includeGrid !== false;
  const wantFill = options.includeFill !== false;
  const wantWire = options.includeWireframe !== false;
  const wantLabels = options.includeLabels !== false;
  const wantBanner = options.includeBanner !== false;

  if (wantGrid) {
    const step = 256 * scaleFactor;
    ctx.save();
    ctx.strokeStyle = "rgba(148, 163, 184, 0.16)";
    ctx.lineWidth = Math.max(1, Math.round(scaleFactor));
    for (let g = step; g < sz; g += step) {
      ctx.beginPath();
      ctx.moveTo(g, 0);
      ctx.lineTo(g, sz);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, g);
      ctx.lineTo(sz, g);
      ctx.stroke();
    }
    ctx.restore();
  }

  const tris = options.triangles ?? [];
  if (tris.length > 0) {
    if (wantFill || wantWire) {
      ctx.save();
      ctx.lineWidth = Math.max(1, scaleFactor * 0.9);
      for (const t of tris) {
        const st = PANEL_STYLES[t.panel];
        const [r, g, b] = st.rgb;
        ctx.beginPath();
        ctx.moveTo(t.u0 * sz, t.v0 * sz);
        ctx.lineTo(t.u1 * sz, t.v1 * sz);
        ctx.lineTo(t.u2 * sz, t.v2 * sz);
        ctx.closePath();
        if (wantFill) {
          ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.22)`;
          ctx.fill();
        }
        if (wantWire) {
          ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, 0.78)`;
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    if (wantLabels) {
      for (const c of computePanelCallouts(tris)) {
        const [r, g, b] = c.rgb;
        const bw = 136 * scaleFactor;
        const bh = 38 * scaleFactor;
        const bx = Math.max(8, Math.min(sz - bw - 8, c.meanU * sz - bw / 2));
        const by = Math.max(8, Math.min(sz - bh - 8, c.meanV * sz - bh / 2));

        ctx.save();
        ctx.fillStyle = "rgba(9, 13, 22, 0.84)";
        ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, 0.96)`;
        ctx.lineWidth = 2 * scaleFactor;
        ctx.fillRect(bx, by, bw, bh);
        ctx.strokeRect(bx, by, bw, bh);

        ctx.fillStyle = "#f1f5f9";
        ctx.font = `bold ${Math.round(14 * scaleFactor)}px monospace`;
        ctx.fillText(c.title, bx + 10 * scaleFactor, by + 24 * scaleFactor);

        if (c.hasArrow) {
          const ax = bx + bw - 22 * scaleFactor;
          const ay = by + bh / 2;
          const ex = ax + c.dirU * 11 * scaleFactor;
          const ey = ay + c.dirV * 11 * scaleFactor;
          ctx.strokeStyle = c.hex;
          ctx.lineWidth = 2.2 * scaleFactor;
          ctx.beginPath();
          ctx.moveTo(ax - c.dirU * 6 * scaleFactor, ay - c.dirV * 6 * scaleFactor);
          ctx.lineTo(ex, ey);
          ctx.stroke();
          ctx.fillStyle = c.hex;
          ctx.beginPath();
          ctx.arc(ex, ey, 3.2 * scaleFactor, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }
  } else if (options.zones) {
    // Fallback zone template when working with the synthetic Reference Coupe
    ctx.save();
    for (const zone of Object.values(options.zones)) {
      if (zone.id === "full_uv") continue;
      const zx = zone.x * sz;
      const zy = zone.y * sz;
      const zw = zone.width * sz;
      const zh = zone.height * sz;
      if (wantFill) {
        ctx.fillStyle = `${zone.color}33`;
        ctx.fillRect(zx, zy, zw, zh);
      }
      if (wantWire) {
        ctx.strokeStyle = zone.color;
        ctx.lineWidth = 3 * scaleFactor;
        ctx.strokeRect(zx, zy, zw, zh);
      }
      if (wantLabels) {
        ctx.fillStyle = zone.color;
        ctx.font = `bold ${Math.round(24 * scaleFactor)}px monospace`;
        ctx.fillText(zone.label.toUpperCase(), zx + 12 * scaleFactor, zy + 32 * scaleFactor);
      }
    }
    ctx.restore();
  }

  if (wantBanner) {
    ctx.save();
    ctx.fillStyle = "rgba(9, 13, 22, 0.82)";
    ctx.strokeStyle = "rgba(56, 189, 248, 0.8)";
    ctx.lineWidth = scaleFactor;
    ctx.fillRect(10 * scaleFactor, 10 * scaleFactor, 480 * scaleFactor, 32 * scaleFactor);
    ctx.strokeRect(10 * scaleFactor, 10 * scaleFactor, 480 * scaleFactor, 32 * scaleFactor);
    ctx.fillStyle = "#f1f5f9";
    ctx.font = `bold ${Math.round(13 * scaleFactor)}px monospace`;
    ctx.fillText(
      `VITASHA UV ${sz}x${sz} | ${options.vehicleId} | ${options.label.slice(0, 26)}`,
      18 * scaleFactor,
      30 * scaleFactor
    );
    ctx.restore();
  }
}

/**
 * Generates a layered vector SVG GFX template (grouped <g> layers for Grid, Panel Tints,
 * UV Wireframe Seams, and Labels/FRONT Arrows) compatible with Illustrator, Inkscape, and Photopea.
 */
export function buildGfxTemplateSvg(options: GfxTemplateRenderOptions): string {
  const sz = options.size;
  const scaleFactor = sz / 2048;
  const wantGrid = options.includeGrid !== false;
  const wantFill = options.includeFill !== false;
  const wantWire = options.includeWireframe !== false;
  const wantLabels = options.includeLabels !== false;
  const wantBanner = options.includeBanner !== false;

  const lines: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${sz}" height="${sz}" viewBox="0 0 ${sz} ${sz}">`,
    `  <title>VITASHA UV ${sz}x${sz} - ${escapeXml(options.vehicleId)}</title>`,
  ];

  if (wantGrid) {
    const step = 256 * scaleFactor;
    lines.push(`  <g id="layer_01_grid_256px" stroke="rgba(148,163,184,0.22)" stroke-width="${Math.max(1, Math.round(scaleFactor))}" fill="none">`);
    for (let g = step; g < sz; g += step) {
      lines.push(`    <line x1="${g}" y1="0" x2="${g}" y2="${sz}" />`);
      lines.push(`    <line x1="0" y1="${g}" x2="${sz}" y2="${g}" />`);
    }
    lines.push(`  </g>`);
  }

  const tris = options.triangles ?? [];
  const f = (n: number) => n.toFixed(1);

  if (tris.length > 0) {
    const panelPathMap = new Map<PanelKind, string[]>();
    for (const t of tris) {
      let arr = panelPathMap.get(t.panel);
      if (!arr) {
        arr = [];
        panelPathMap.set(t.panel, arr);
      }
      arr.push(`M${f(t.u0 * sz)} ${f(t.v0 * sz)}L${f(t.u1 * sz)} ${f(t.v1 * sz)}L${f(t.u2 * sz)} ${f(t.v2 * sz)}Z`);
    }

    if (wantFill) {
      lines.push(`  <g id="layer_02_panel_zone_tints">`);
      for (const [panel, paths] of panelPathMap.entries()) {
        const st = PANEL_STYLES[panel];
        lines.push(`    <path id="fill_${panel}" d="${paths.join("")}" fill="${st.hex}" fill-opacity="0.22" stroke="none" />`);
      }
      lines.push(`  </g>`);
    }

    if (wantWire) {
      lines.push(`  <g id="layer_03_uv_wireframe_seams" fill="none" stroke-linejoin="round">`);
      for (const [panel, paths] of panelPathMap.entries()) {
        const st = PANEL_STYLES[panel];
        lines.push(
          `    <path id="wire_${panel}" d="${paths.join("")}" stroke="${st.hex}" stroke-opacity="0.78" stroke-width="${Math.max(0.9, scaleFactor * 0.9).toFixed(2)}" />`
        );
      }
      lines.push(`  </g>`);
    }

    if (wantLabels) {
      lines.push(`  <g id="layer_04_panel_labels_and_arrows">`);
      for (const c of computePanelCallouts(tris)) {
        const bw = 136 * scaleFactor;
        const bh = 38 * scaleFactor;
        const bx = Math.max(8, Math.min(sz - bw - 8, c.meanU * sz - bw / 2));
        const by = Math.max(8, Math.min(sz - bh - 8, c.meanV * sz - bh / 2));
        lines.push(
          `    <g id="badge_${c.panel}">`,
          `      <rect x="${f(bx)}" y="${f(by)}" width="${f(bw)}" height="${f(bh)}" rx="${f(6 * scaleFactor)}" fill="#090d16" fill-opacity="0.86" stroke="${c.hex}" stroke-width="${f(2 * scaleFactor)}" />`,
          `      <text x="${f(bx + 10 * scaleFactor)}" y="${f(by + 24 * scaleFactor)}" fill="#f1f5f9" font-family="monospace" font-weight="bold" font-size="${Math.round(14 * scaleFactor)}">${c.title}</text>`
        );
        if (c.hasArrow) {
          const ax = bx + bw - 22 * scaleFactor;
          const ay = by + bh / 2;
          const ex = ax + c.dirU * 11 * scaleFactor;
          const ey = ay + c.dirV * 11 * scaleFactor;
          lines.push(
            `      <line x1="${f(ax - c.dirU * 6 * scaleFactor)}" y1="${f(ay - c.dirV * 6 * scaleFactor)}" x2="${f(ex)}" y2="${f(ey)}" stroke="${c.hex}" stroke-width="${f(2.2 * scaleFactor)}" />`,
            `      <circle cx="${f(ex)}" cy="${f(ey)}" r="${f(3.2 * scaleFactor)}" fill="${c.hex}" />`
          );
        }
        lines.push(`    </g>`);
      }
      lines.push(`  </g>`);
    }
  } else if (options.zones) {
    lines.push(`  <g id="layer_02_zone_rects">`);
    for (const zone of Object.values(options.zones)) {
      if (zone.id === "full_uv") continue;
      const zx = zone.x * sz;
      const zy = zone.y * sz;
      const zw = zone.width * sz;
      const zh = zone.height * sz;
      lines.push(
        `    <rect id="zone_${zone.id}" x="${f(zx)}" y="${f(zy)}" width="${f(zw)}" height="${f(zh)}" fill="${wantFill ? zone.color : "none"}" fill-opacity="0.20" stroke="${wantWire ? zone.color : "none"}" stroke-width="${f(3 * scaleFactor)}" />`
      );
      if (wantLabels) {
        lines.push(
          `    <text x="${f(zx + 12 * scaleFactor)}" y="${f(zy + 32 * scaleFactor)}" fill="${zone.color}" font-family="monospace" font-weight="bold" font-size="${Math.round(24 * scaleFactor)}">${escapeXml(zone.label.toUpperCase())}</text>`
        );
      }
    }
    lines.push(`  </g>`);
  }

  if (wantBanner) {
    lines.push(
      `  <g id="layer_05_header_stamp">`,
      `    <rect x="${f(10 * scaleFactor)}" y="${f(10 * scaleFactor)}" width="${f(480 * scaleFactor)}" height="${f(32 * scaleFactor)}" fill="#090d16" fill-opacity="0.82" stroke="#38bdf8" stroke-width="${f(scaleFactor)}" />`,
      `    <text x="${f(18 * scaleFactor)}" y="${f(30 * scaleFactor)}" fill="#f1f5f9" font-family="monospace" font-weight="bold" font-size="${Math.round(13 * scaleFactor)}">VITASHA UV ${sz}x${sz} | ${escapeXml(options.vehicleId)} | ${escapeXml(options.label.slice(0, 26))}</text>`,
      `  </g>`
    );
  }

  lines.push(`</svg>`, "");
  return lines.join("\n");
}

/**
 * Packages a multi-layer GFX template ZIP (separated PNG layers for grid, panel tints,
 * UV wireframe seams, callout labels + composite PNG + layered vector SVG + guide README).
 */
export async function buildLayeredGfxTemplateZip(
  options: GfxTemplateRenderOptions
): Promise<Uint8Array> {
  const sz = options.size;
  const safeVid = options.vehicleId.replace(/[^a-zA-Z0-9_-]/g, "_") || "custom";

  const renderLayerPng = async (layerOpts: Partial<GfxTemplateRenderOptions>): Promise<Uint8Array> => {
    const canvas = document.createElement("canvas");
    renderGfxTemplateCanvas(canvas, {
      ...options,
      includeGrid: false,
      includeFill: false,
      includeWireframe: false,
      includeLabels: false,
      includeBanner: false,
      ...layerOpts,
    });
    return canvasToPngBytes(canvas);
  };

  const [gridPng, fillPng, wirePng, labelsPng, compositePng] = await Promise.all([
    renderLayerPng({ includeGrid: true }),
    renderLayerPng({ includeFill: true }),
    renderLayerPng({ includeWireframe: true }),
    renderLayerPng({ includeLabels: true, includeBanner: true }),
    renderLayerPng({
      includeGrid: true,
      includeFill: true,
      includeWireframe: true,
      includeLabels: true,
      includeBanner: true,
    }),
  ]);

  const svgText = buildGfxTemplateSvg(options);
  const readmeText = [
    `VITASHA-Custom Layered UV2 Template Pack (${sz}x${sz})`,
    `Vehicle: ${options.label} (${options.vehicleId})`,
    "==========================================================",
    "",
    "Included Files (Photoshop / Clip Studio Paint / GIMP / ibisPaint / Inkscape):",
    "  01_grid_256px.png         - 256px snap grid overlay",
    "  02_panel_zones_tint.png   - Color-coded panel fills (Hood/Roof/Trunk/Left/Right/Bumpers)",
    "  03_uv_wireframe_seams.png - Crisp mesh UV seam wireframe",
    "  04_panel_labels_arrows.png- Panel callout badges + FRONT orientation arrows",
    `  ${safeVid}_composite_${sz}.png - Combined guide PNG`,
    `  ${safeVid}_uv_template_${sz}.svg - Layered Vector SVG (<g> layer groups)`,
    "",
    "Workflow:",
    "  1. Stack 02/03/04 PNGs above your artwork layers (or open the .svg directly).",
    "  2. Draw your decal art on transparent layers underneath.",
    "  3. Hide guide layers and export a transparent PNG for VITASHA Custom Studio!",
    "",
  ].join("\n");

  return zipSync(
    {
      "README.txt": strToU8(readmeText),
      "01_grid_256px.png": gridPng,
      "02_panel_zones_tint.png": fillPng,
      "03_uv_wireframe_seams.png": wirePng,
      "04_panel_labels_arrows.png": labelsPng,
      [`${safeVid}_composite_${sz}.png`]: compositePng,
      [`${safeVid}_uv_template_${sz}.svg`]: strToU8(svgText),
    },
    { level: 6 }
  );
}
