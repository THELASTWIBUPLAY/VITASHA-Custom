import type { UvZone } from "../../../core/schema/types.js";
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
    type: string;
  }>;
  bufferViews?: Array<{
    byteOffset?: number;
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

  for (let i = 0; i < acc.count * numComp; i++) {
    const off = baseOff + i * stride;
    if (off + stride > binView.byteLength) break;
    if (ct === 5126) out[i] = binView.getFloat32(off, true);
    else if (ct === 5125) out[i] = binView.getUint32(off, true);
    else if (ct === 5123) out[i] = binView.getUint16(off, true);
    else if (ct === 5122) out[i] = binView.getInt16(off, true);
    else if (ct === 5121) out[i] = binView.getUint8(off);
    else if (ct === 5120) out[i] = binView.getInt8(off);
  }
  return { data: out, numComp, count: acc.count };
}

/**
 * Parses a local GLB binary (directly in browser or Node) and classifies its livery triangles
 * into 3D car panels for crisp 1:1 2048px / 4096px GFX template rendering.
 */
export function extractClassifiedGlbUvTriangles(glbBytes: Uint8Array): {
  frontIsNegZ: boolean;
  triangles: ClassifiedUvTriangle[];
} {
  if (glbBytes.byteLength < 20) return { frontIsNegZ: true, triangles: [] };
  const view = new DataView(glbBytes.buffer, glbBytes.byteOffset, glbBytes.byteLength);
  if (view.getUint32(0, true) !== 0x46546c67) return { frontIsNegZ: true, triangles: [] };

  const jsonLen = view.getUint32(12, true);
  if (20 + jsonLen > glbBytes.byteLength) return { frontIsNegZ: true, triangles: [] };
  const gltf = JSON.parse(
    new TextDecoder().decode(glbBytes.subarray(20, 20 + jsonLen))
  ) as GltfJsonMinimal;

  const binHeaderOff = 20 + jsonLen;
  if (binHeaderOff + 8 > glbBytes.byteLength) return { frontIsNegZ: true, triangles: [] };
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
      if (hasLiveryUv2 && matName !== "livery_uv2") continue;
      const posAcc = pr.attributes.POSITION;
      const uvAcc = pr.attributes.TEXCOORD_0;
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

  if (batches.length === 0) return { frontIsNegZ: true, triangles: [] };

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

      triangles.push({
        panel,
        u0: b.uv[a * 2]!,
        v0: b.uv[a * 2 + 1]!,
        u1: b.uv[bIdx * 2]!,
        v1: b.uv[bIdx * 2 + 1]!,
        u2: b.uv[c * 2]!,
        v2: b.uv[c * 2 + 1]!,
        forwardCoord: frontIsNegZ ? -centZ : centZ,
      });
    }
  }

  return { frontIsNegZ, triangles };
}

export interface GfxTemplateRenderOptions {
  size: 2048 | 4096;
  vehicleId: string;
  label: string;
  includeGrid?: boolean;
  includeLabels?: boolean;
  triangles?: ClassifiedUvTriangle[];
  zones?: Record<UvZone, UvZoneRect>;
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

  if (options.includeGrid !== false) {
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
    const byPanel = new Map<
      PanelKind,
      Array<{ cu: number; cv: number; fwd: number; area: number }>
    >();

    ctx.save();
    ctx.lineWidth = Math.max(1, scaleFactor * 0.9);
    for (const t of tris) {
      const st = PANEL_STYLES[t.panel];
      const [r, g, b] = st.rgb;
      ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.22)`;
      ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, 0.78)`;
      ctx.beginPath();
      ctx.moveTo(t.u0 * sz, t.v0 * sz);
      ctx.lineTo(t.u1 * sz, t.v1 * sz);
      ctx.lineTo(t.u2 * sz, t.v2 * sz);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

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
    ctx.restore();

    if (options.includeLabels !== false) {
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
        const [r, g, b] = st.rgb;

        const bw = 136 * scaleFactor;
        const bh = 38 * scaleFactor;
        const bx = Math.max(8, Math.min(sz - bw - 8, meanU * sz - bw / 2));
        const by = Math.max(8, Math.min(sz - bh - 8, meanV * sz - bh / 2));

        ctx.save();
        ctx.fillStyle = "rgba(9, 13, 22, 0.84)";
        ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, 0.96)`;
        ctx.lineWidth = 2 * scaleFactor;
        ctx.fillRect(bx, by, bw, bh);
        ctx.strokeRect(bx, by, bw, bh);

        ctx.fillStyle = "#f1f5f9";
        ctx.font = `bold ${Math.round(14 * scaleFactor)}px monospace`;
        ctx.fillText(st.title, bx + 10 * scaleFactor, by + 24 * scaleFactor);

        if (mag > 1e-6) {
          const ux = du / mag;
          const uy = dv / mag;
          const ax = bx + bw - 22 * scaleFactor;
          const ay = by + bh / 2;
          const ex = ax + ux * 11 * scaleFactor;
          const ey = ay + uy * 11 * scaleFactor;
          ctx.strokeStyle = st.hex;
          ctx.lineWidth = 2.2 * scaleFactor;
          ctx.beginPath();
          ctx.moveTo(ax - ux * 6 * scaleFactor, ay - uy * 6 * scaleFactor);
          ctx.lineTo(ex, ey);
          ctx.stroke();
          ctx.fillStyle = st.hex;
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
      ctx.fillStyle = `${zone.color}33`;
      ctx.strokeStyle = zone.color;
      ctx.lineWidth = 3 * scaleFactor;
      ctx.fillRect(zx, zy, zw, zh);
      ctx.strokeRect(zx, zy, zw, zh);
      if (options.includeLabels !== false) {
        ctx.fillStyle = zone.color;
        ctx.font = `bold ${Math.round(24 * scaleFactor)}px monospace`;
        ctx.fillText(zone.label.toUpperCase(), zx + 12 * scaleFactor, zy + 32 * scaleFactor);
      }
    }
    ctx.restore();
  }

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
