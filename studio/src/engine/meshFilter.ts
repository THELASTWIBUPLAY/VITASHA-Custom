import * as THREE from "three";
import type { UvZone } from "../../../core/schema/types.js";
import type { UvZoneRect } from "./uvZones.js";

/**
 * Matches non-body vehicle parts (both mesh node names and skinned bone names)
 * that must never receive exterior paint/livery decals in the 3D preview.
 */
export const NON_BODY_PART_REGEX =
  /(wheel|tire|tyre|rim|archliner|brake|caliper|disc|hub|glass|window|windscreen|headlight|taillight|foglight|indicator|signal|reversinglight|fixlight|light|mirror|interior|seat|dash|doorcard|steering|shifter|handbrake|grill|exhaust|engine|belt|suspension|subframe|drivetrain|driveshaft|slipjoint|link_mid)/i;

export type GlbUvProjectionMode = "auto" | "raw" | "planar";

export interface MeshInspectSummary {
  bodyTriangles: number;
  excludedTriangles: number;
  collapsedBodyTriangles: number;
  collapsedRatio: number;
  planarProjectionApplied: boolean;
}

export interface ProjectedCarBounds {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  zMin: number;
  zMax: number;
  frontIsNegZ: boolean;
  hoodEndZ: number;
  trunkStartZ: number;
  bonnetXRange: [number, number];
  bonnetZRange: [number, number];
  bootXRange: [number, number];
  bootZRange: [number, number];
  sideYRange: [number, number];
  sideZRange: [number, number];
  roofXRange: [number, number];
  roofZRange: [number, number];
  frontXRange: [number, number];
  frontYRange: [number, number];
  rearXRange: [number, number];
  rearYRange: [number, number];
}

export interface ProcessMeshOptions {
  zones: Record<UvZone, UvZoneRect>;
  projectionMode: GlbUvProjectionMode;
  flipY: boolean;
  excludeChassisBone?: boolean;
  /** Prefer `geometry.attributes.uv2` (`TEXCOORD_2` from raw vicerpf GLB) over `attributes.uv`. */
  preferUv2Channel?: boolean;
  /** Optional car-wide bounds shared across multiple GLB sub-primitives so doors/fenders align 1:1. */
  sharedBounds?: ProjectedCarBounds;
}

interface TriData {
  a: number;
  b: number;
  c: number;
  nx: number;
  ny: number;
  nz: number;
  cx: number;
  cy: number;
  cz: number;
  primaryBone: string;
}

function resolveTrianglePrimaryBone(
  mesh: THREE.Mesh,
  vA: number,
  vB: number,
  vC: number
): { primaryBone: string; hasAnyNonBodyBone: boolean } {
  const skinned = mesh as THREE.SkinnedMesh;
  const skeleton = skinned.isSkinnedMesh ? skinned.skeleton : undefined;
  const skinIndex = mesh.geometry.attributes.skinIndex as THREE.BufferAttribute | undefined;
  if (!skeleton || !skinIndex || skeleton.bones.length === 0) {
    return { primaryBone: "", hasAnyNonBodyBone: false };
  }

  const counts = new Map<string, number>();
  let hasAnyNonBodyBone = false;
  for (const vi of [vA, vB, vC]) {
    const boneIdx = Math.round(skinIndex.getX(vi));
    const boneName = skeleton.bones[boneIdx]?.name ?? "";
    if (NON_BODY_PART_REGEX.test(boneName)) {
      hasAnyNonBodyBone = true;
    }
    counts.set(boneName, (counts.get(boneName) ?? 0) + 1);
  }

  let primaryBone = "";
  let bestCount = -1;
  for (const [name, cnt] of counts.entries()) {
    if (cnt > bestCount) {
      bestCount = cnt;
      primaryBone = name;
    }
  }
  return { primaryBone, hasAnyNonBodyBone };
}

export interface BodyCandidate {
  mesh: THREE.Mesh;
  vertexCount: number;
  span: number;
}

/**
 * Selects which candidate body submeshes receive the livery material in the 3D preview.
 * Pre-tagged `livery_uv2` primitives (such as detached doors whose bounding span is smaller than
 * the main chassis) are always kept intact instead of being discarded by size heuristics.
 */
export function selectLiveryBodyCandidates<T extends BodyCandidate>(
  bodyPool: T[],
  hasLiveryUv2Mat: boolean
): T[] {
  if (hasLiveryUv2Mat) {
    return [...bodyPool];
  }
  const maxGeomSpan = bodyPool.reduce((m, c) => Math.max(m, c.span), 0);
  const maxVerts = bodyPool.reduce((m, c) => Math.max(m, c.vertexCount), 0);
  const selected: T[] = [];
  for (const c of bodyPool) {
    const isSmallPart =
      bodyPool.length > 1 &&
      (c.span < maxGeomSpan * 0.45 || (maxVerts >= 2000 && c.vertexCount < 500));
    const isNamedNonBody = bodyPool.length > 1 && NON_BODY_PART_REGEX.test(c.mesh.name);
    if (isSmallPart || isNamedNonBody) {
      continue;
    }
    selected.push(c);
  }
  if (selected.length === 0 && bodyPool.length > 0) {
    const biggest = [...bodyPool].sort((a, b) => b.vertexCount - a.vertexCount)[0];
    if (biggest) {
      selected.push(biggest);
    }
  }
  return selected;
}

function isTriangleOutOfBoundsUv(
  uvAttr: THREE.BufferAttribute,
  a: number,
  b: number,
  c: number
): boolean {
  for (const vi of [a, b, c]) {
    const u = uvAttr.getX(vi);
    const v = uvAttr.getY(vi);
    if (u < -0.05 || u > 1.05 || v < -0.05 || v > 1.05) {
      return true;
    }
  }
  return false;
}

function isTriangleCollapsedUv(
  uvAttr: THREE.BufferAttribute,
  a: number,
  b: number,
  c: number
): boolean {
  const u0 = uvAttr.getX(a);
  const v0 = uvAttr.getY(a);
  const u1 = uvAttr.getX(b);
  const v1 = uvAttr.getY(b);
  const u2 = uvAttr.getX(c);
  const v2 = uvAttr.getY(c);
  const du = Math.max(Math.abs(u1 - u0), Math.abs(u2 - u0), Math.abs(u2 - u1));
  const dv = Math.max(Math.abs(v1 - v0), Math.abs(v2 - v0), Math.abs(v2 - v1));
  // Only treat truly degenerate single-point/zero-area triangles (<0.4px at 2048px) as collapsed
  return du < 0.0002 && dv < 0.0002;
}

function isTriangleInvalidLiveryUv2(
  uvAttr: THREE.BufferAttribute,
  a: number,
  b: number,
  c: number
): boolean {
  const u0 = uvAttr.getX(a);
  const v0 = uvAttr.getY(a);
  const u1 = uvAttr.getX(b);
  const v1 = uvAttr.getY(b);
  const u2 = uvAttr.getX(c);
  const v2 = uvAttr.getY(c);
  const edgeU = Math.max(Math.abs(u1 - u0), Math.abs(u2 - u0), Math.abs(u2 - u1));
  const edgeV = Math.max(Math.abs(v1 - v0), Math.abs(v2 - v0), Math.abs(v2 - v1));
  if (Math.hypot(edgeU, edgeV) >= 0.35 && Math.max(edgeU, edgeV) >= 0.35) {
    return true;
  }
  const area = Math.abs((u1 - u0) * (v2 - v0) - (u2 - u0) * (v1 - v0)) * 0.5;
  return area <= 1e-7;
}

function buildUnindexedSubGeometry(
  source: THREE.BufferGeometry,
  triangles: TriData[]
): THREE.BufferGeometry {
  const dst = new THREE.BufferGeometry();
  const totalVerts = triangles.length * 3;
  const attrNames = Object.keys(source.attributes);

  for (const name of attrNames) {
    const srcAttr = source.attributes[name] as THREE.BufferAttribute;
    const itemSize = srcAttr.itemSize;
    const out = new Float32Array(totalVerts * itemSize);
    for (let t = 0; t < triangles.length; t++) {
      const tri = triangles[t]!;
      const indices = [tri.a, tri.b, tri.c];
      for (let corner = 0; corner < 3; corner++) {
        const vi = indices[corner]!;
        const dstBase = (t * 3 + corner) * itemSize;
        for (let k = 0; k < itemSize; k++) {
          const val =
            k === 0
              ? srcAttr.getX(vi)
              : k === 1
                ? srcAttr.getY(vi)
                : k === 2
                  ? srcAttr.getZ(vi)
                  : srcAttr.getW(vi);
          out[dstBase + k] = val;
        }
      }
    }
    dst.setAttribute(name, new THREE.BufferAttribute(out, itemSize, srcAttr.normalized));
  }

  return dst;
}

function writeZoneUvForTriangle(
  uvAttr: THREE.BufferAttribute,
  posAttr: THREE.BufferAttribute,
  triStartVert: number,
  _tri: TriData,
  zone: UvZoneRect,
  flipY: boolean,
  uAxis: "x" | "z" | "-z",
  vAxis: "-y" | "z" | "-z" | "y",
  uRange: [number, number],
  vRange: [number, number]
): void {
  const uSpan = Math.max(0.0001, uRange[1] - uRange[0]);
  const vSpan = Math.max(0.0001, vRange[1] - vRange[0]);

  const rawRot = (((zone.rotation_deg ?? 0) % 360) + 360) % 360;
  const swapped = rawRot === 90 || rawRot === 270;
  const targetW = swapped ? zone.height : zone.width;
  const targetH = swapped ? zone.width : zone.height;

  // Reserve 0.5% inset margin before computing isoScale so boundary vertices keep 1:1 scale without clamp skew
  const margin = 0.005;
  const innerW = Math.max(0.0001, targetW * (1 - 2 * margin));
  const innerH = Math.max(0.0001, targetH * (1 - 2 * margin));
  const isoScale = Math.min(innerW / uSpan, innerH / vSpan);
  const usedW = uSpan * isoScale;
  const usedH = vSpan * isoScale;
  const padU = (targetW - usedW) * 0.5;
  const padV = (targetH - usedH) * 0.5;

  for (let c = 0; c < 3; c++) {
    const vi = triStartVert + c;
    const x = posAttr.getX(vi);
    const y = posAttr.getY(vi);
    const z = posAttr.getZ(vi);

    const rawU = uAxis === "x" ? x : uAxis === "z" ? z : -z;
    const rawV = vAxis === "-y" ? -y : vAxis === "y" ? y : vAxis === "z" ? z : -z;

    let lu = (padU + (rawU - uRange[0]) * isoScale) / Math.max(0.0001, targetW);
    let lv = (padV + (rawV - vRange[0]) * isoScale) / Math.max(0.0001, targetH);
    lu = Math.min(0.995, Math.max(0.005, lu));
    lv = Math.min(0.995, Math.max(0.005, lv));

    if (zone.flip_x) lu = 1 - lu;
    if (zone.flip_y) lv = 1 - lv;

    let ru = lu;
    let rv = lv;
    if (rawRot === 90) {
      ru = 1 - lv;
      rv = lu;
    } else if (rawRot === 180) {
      ru = 1 - lu;
      rv = 1 - lv;
    } else if (rawRot === 270) {
      ru = lv;
      rv = 1 - lu;
    }

    const u = zone.x + ru * zone.width;
    const canvasY = zone.y + rv * zone.height;
    const v = flipY ? 1 - canvasY : canvasY;
    uvAttr.setXY(vi, u, v);
  }
}

function computeGroupBoundsFromTris(
  entries: Array<{ mesh: THREE.Mesh; tris: TriData[]; posAttr: THREE.BufferAttribute }>
): ProjectedCarBounds {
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
  let bonnetXMin = Infinity;
  let bonnetXMax = -Infinity;
  let bonnetZMin = Infinity;
  let bonnetZMax = -Infinity;
  let bootXMin = Infinity;
  let bootXMax = -Infinity;
  let bootZMin = Infinity;
  let bootZMax = -Infinity;

  for (const { tris, posAttr } of entries) {
    for (const tri of tris) {
      const isBonnetBone = /bonnet|hood/i.test(tri.primaryBone);
      const isBootBone = /boot|trunk/i.test(tri.primaryBone);
      for (const vi of [tri.a, tri.b, tri.c]) {
        const x = posAttr.getX(vi);
        const y = posAttr.getY(vi);
        const z = posAttr.getZ(vi);
        if (x < xMin) xMin = x;
        if (x > xMax) xMax = x;
        if (y < yMin) yMin = y;
        if (y > yMax) yMax = y;
        if (z < zMin) zMin = z;
        if (z > zMax) zMax = z;
        if (isBonnetBone && tri.ny > 0.25) {
          if (x < bonnetXMin) bonnetXMin = x;
          if (x > bonnetXMax) bonnetXMax = x;
          if (z < bonnetZMin) bonnetZMin = z;
          if (z > bonnetZMax) bonnetZMax = z;
        } else if (isBootBone && tri.ny > 0.25) {
          if (x < bootXMin) bootXMin = x;
          if (x > bootXMax) bootXMax = x;
          if (z < bootZMin) bootZMin = z;
          if (z > bootZMax) bootZMax = z;
        }
      }
      if (isBonnetBone) {
        bonnetZSum += tri.cz;
        bonnetCnt++;
      } else if (isBootBone) {
        bootZSum += tri.cz;
        bootCnt++;
      }
    }
  }

  if (!Number.isFinite(xMin)) {
    return {
      xMin: -1,
      xMax: 1,
      yMin: -1,
      yMax: 1,
      zMin: -2,
      zMax: 2,
      frontIsNegZ: true,
      hoodEndZ: -0.5,
      trunkStartZ: 0.9,
      bonnetXRange: [-1, 1],
      bonnetZRange: [-2, -0.5],
      bootXRange: [-1, 1],
      bootZRange: [0.9, 2],
      sideYRange: [-1, 1],
      sideZRange: [-2, 2],
      roofXRange: [-1, 1],
      roofZRange: [-0.5, 0.9],
      frontXRange: [-1, 1],
      frontYRange: [-1, 1],
      rearXRange: [-1, 1],
      rearYRange: [-1, 1],
    };
  }

  const frontIsNegZ =
    bonnetCnt > 0 && bootCnt > 0 ? bonnetZSum / bonnetCnt < bootZSum / bootCnt : true;
  const zSpan = Math.max(0.001, zMax - zMin);
  const hoodEndZ = Number.isFinite(bonnetZMax)
    ? frontIsNegZ
      ? bonnetZMax
      : bonnetZMin
    : frontIsNegZ
      ? zMin + zSpan * 0.36
      : zMax - zSpan * 0.36;
  const trunkStartZ = Number.isFinite(bootZMin)
    ? frontIsNegZ
      ? bootZMin
      : bootZMax
    : frontIsNegZ
      ? zMin + zSpan * 0.72
      : zMax - zSpan * 0.72;

  if (!Number.isFinite(bonnetXMin)) {
    bonnetXMin = xMin;
    bonnetXMax = xMax;
    bonnetZMin = frontIsNegZ ? zMin : hoodEndZ;
    bonnetZMax = frontIsNegZ ? hoodEndZ : zMax;
  }
  if (!Number.isFinite(bootXMin)) {
    bootXMin = xMin;
    bootXMax = xMax;
    bootZMin = frontIsNegZ ? trunkStartZ : zMin;
    bootZMax = frontIsNegZ ? zMax : trunkStartZ;
  }

  let sideYMin = Infinity;
  let sideYMax = -Infinity;
  let sideZMin = Infinity;
  let sideZMax = -Infinity;
  let roofXMin = Infinity;
  let roofXMax = -Infinity;
  let roofZMin = Infinity;
  let roofZMax = -Infinity;
  let frontXMin = Infinity;
  let frontXMax = -Infinity;
  let frontYMin = Infinity;
  let frontYMax = -Infinity;
  let rearXMin = Infinity;
  let rearXMax = -Infinity;
  let rearYMin = Infinity;
  let rearYMax = -Infinity;

  for (const { tris, posAttr } of entries) {
    for (const tri of tris) {
      const absX = Math.abs(tri.nx);
      const absY = Math.abs(tri.ny);
      const absZ = Math.abs(tri.nz);
      const isBonnetTop = /bonnet|hood/i.test(tri.primaryBone) && tri.ny > 0.25;
      const isBootTop = /boot|trunk/i.test(tri.primaryBone) && tri.ny > 0.25;
      if (isBonnetTop || isBootTop) continue;

      const isFrontBumperBone = /bumper_f/i.test(tri.primaryBone);
      const isRearBumperBone = /bumper_r/i.test(tri.primaryBone);

      if (isFrontBumperBone || isRearBumperBone) {
        for (const vi of [tri.a, tri.b, tri.c]) {
          const x = posAttr.getX(vi);
          const y = posAttr.getY(vi);
          if (isFrontBumperBone) {
            if (x < frontXMin) frontXMin = x;
            if (x > frontXMax) frontXMax = x;
            if (y < frontYMin) frontYMin = y;
            if (y > frontYMax) frontYMax = y;
          } else {
            if (x < rearXMin) rearXMin = x;
            if (x > rearXMax) rearXMax = x;
            if (y < rearYMin) rearYMin = y;
            if (y > rearYMax) rearYMax = y;
          }
        }
      } else if (absX >= absY && absX >= absZ) {
        for (const vi of [tri.a, tri.b, tri.c]) {
          const y = posAttr.getY(vi);
          const z = posAttr.getZ(vi);
          if (y < sideYMin) sideYMin = y;
          if (y > sideYMax) sideYMax = y;
          if (z < sideZMin) sideZMin = z;
          if (z > sideZMax) sideZMax = z;
        }
      } else if (tri.ny > 0 && absY >= absZ) {
        const inHood = frontIsNegZ ? tri.cz < hoodEndZ : tri.cz > hoodEndZ;
        const inTrunk = frontIsNegZ ? tri.cz > trunkStartZ : tri.cz < trunkStartZ;
        if (!inHood && !inTrunk) {
          for (const vi of [tri.a, tri.b, tri.c]) {
            const x = posAttr.getX(vi);
            const z = posAttr.getZ(vi);
            if (x < roofXMin) roofXMin = x;
            if (x > roofXMax) roofXMax = x;
            if (z < roofZMin) roofZMin = z;
            if (z > roofZMax) roofZMax = z;
          }
        }
      } else {
        const isFront = frontIsNegZ ? tri.nz < 0 : tri.nz > 0;
        for (const vi of [tri.a, tri.b, tri.c]) {
          const x = posAttr.getX(vi);
          const y = posAttr.getY(vi);
          if (isFront) {
            if (x < frontXMin) frontXMin = x;
            if (x > frontXMax) frontXMax = x;
            if (y < frontYMin) frontYMin = y;
            if (y > frontYMax) frontYMax = y;
          } else {
            if (x < rearXMin) rearXMin = x;
            if (x > rearXMax) rearXMax = x;
            if (y < rearYMin) rearYMin = y;
            if (y > rearYMax) rearYMax = y;
          }
        }
      }
    }
  }

  if (!Number.isFinite(sideYMin)) {
    sideYMin = yMin;
    sideYMax = yMax;
    sideZMin = zMin;
    sideZMax = zMax;
  }
  if (!Number.isFinite(roofXMin)) {
    roofXMin = xMin;
    roofXMax = xMax;
    roofZMin = Math.min(hoodEndZ, trunkStartZ);
    roofZMax = Math.max(hoodEndZ, trunkStartZ);
  }
  if (!Number.isFinite(frontYMin)) {
    frontXMin = xMin;
    frontXMax = xMax;
    frontYMin = yMin;
    frontYMax = yMax;
  }
  if (!Number.isFinite(rearYMin)) {
    rearXMin = xMin;
    rearXMax = xMax;
    rearYMin = yMin;
    rearYMax = yMax;
  }

  return {
    xMin,
    xMax,
    yMin,
    yMax,
    zMin,
    zMax,
    frontIsNegZ,
    hoodEndZ,
    trunkStartZ,
    bonnetXRange: [bonnetXMin, bonnetXMax],
    bonnetZRange: [bonnetZMin, bonnetZMax],
    bootXRange: [bootXMin, bootXMax],
    bootZRange: [bootZMin, bootZMax],
    sideYRange: [sideYMin, sideYMax],
    sideZRange: [sideZMin, sideZMax],
    roofXRange: [roofXMin, roofXMax],
    roofZRange: [roofZMin, roofZMax],
    frontXRange: [frontXMin, frontXMax],
    frontYRange: [frontYMin, frontYMax],
    rearXRange: [rearXMin, rearXMax],
    rearYRange: [rearYMin, rearYMax],
  };
}

function classifyBodyTriangles(
  mesh: THREE.Mesh,
  excludeChassisBone?: boolean,
  excludeOutOfBoundsUv?: boolean,
  preferUv2Channel?: boolean
) {
  const geometry = mesh.geometry;
  const posAttr = geometry.attributes.position as THREE.BufferAttribute | undefined;
  const uvAttr = (
    preferUv2Channel && geometry.attributes.uv2
      ? geometry.attributes.uv2
      : geometry.attributes.uv
  ) as THREE.BufferAttribute | undefined;
  const bodyTris: TriData[] = [];
  const excludedTris: TriData[] = [];
  let collapsedBodyTriangles = 0;

  if (!posAttr || !uvAttr) {
    return { posAttr, uvAttr, bodyTris, excludedTris, collapsedBodyTriangles };
  }

  geometry.computeBoundingBox();
  const bb = geometry.boundingBox ?? new THREE.Box3();
  const underbodyMaxY = bb.min.y + (bb.max.y - bb.min.y) * 0.35;
  const indexAttr = geometry.getIndex();
  const triCount = Math.floor((indexAttr ? indexAttr.count : posAttr.count) / 3);

  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  const p2 = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const n = new THREE.Vector3();

  for (let t = 0; t < triCount; t++) {
    const a = indexAttr ? indexAttr.getX(t * 3) : t * 3;
    const b = indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1;
    const c = indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2;

    p0.fromBufferAttribute(posAttr, a);
    p1.fromBufferAttribute(posAttr, b);
    p2.fromBufferAttribute(posAttr, c);
    e1.subVectors(p1, p0);
    e2.subVectors(p2, p0);
    n.crossVectors(e1, e2).normalize();

    const cx = (p0.x + p1.x + p2.x) / 3;
    const cy = (p0.y + p1.y + p2.y) / 3;
    const cz = (p0.z + p1.z + p2.z) / 3;

    const { primaryBone, hasAnyNonBodyBone } = resolveTrianglePrimaryBone(mesh, a, b, c);
    const isExcludedChassis = Boolean(excludeChassisBone) && /^chassis$/i.test(primaryBone);
    const isUnderbody = n.y < -0.5 && cy < underbodyMaxY;
    const isOutOfBounds = Boolean(excludeOutOfBoundsUv) && isTriangleOutOfBoundsUv(uvAttr, a, b, c);
    const isInvalidUv2 =
      Boolean(preferUv2Channel) &&
      Boolean(geometry.attributes.uv2) &&
      isTriangleInvalidLiveryUv2(uvAttr, a, b, c);
    const tri: TriData = {
      a,
      b,
      c,
      nx: n.x,
      ny: n.y,
      nz: n.z,
      cx,
      cy,
      cz,
      primaryBone,
    };

    if (hasAnyNonBodyBone || isExcludedChassis || isUnderbody || isOutOfBounds || isInvalidUv2) {
      excludedTris.push(tri);
    } else {
      bodyTris.push(tri);
      if (isTriangleCollapsedUv(uvAttr, a, b, c)) {
        collapsedBodyTriangles++;
      }
    }
  }

  return { posAttr, uvAttr, bodyTris, excludedTris, collapsedBodyTriangles };
}

/**
 * Computes car-wide projection bounds across all exterior body submeshes of a GLB vehicle
 * so detached door/fender/trim primitives project into one continuous livery space.
 */
export function computeCarProjectionBounds(
  meshes: THREE.Mesh[],
  excludeChassisBone?: boolean
): ProjectedCarBounds {
  const entries: Array<{ mesh: THREE.Mesh; tris: TriData[]; posAttr: THREE.BufferAttribute }> = [];
  for (const mesh of meshes) {
    const { posAttr, bodyTris } = classifyBodyTriangles(mesh, excludeChassisBone);
    if (posAttr && bodyTris.length > 0) {
      entries.push({ mesh, tris: bodyTris, posAttr });
    }
  }
  return computeGroupBoundsFromTris(entries);
}

/**
 * Splits merged skinned/multi-part GLB body meshes into exterior livery body geometry vs
 * excluded wheels/lights/glass/underbody triangles, detects collapsed vicerpf paint UVs,
 * and optionally projects exterior body triangles cleanly onto normalized UV zones.
 */
export function processBodyMeshGeometry(
  mesh: THREE.Mesh,
  options: ProcessMeshOptions
): {
  summary: MeshInspectSummary;
  usedMultiMaterial: boolean;
} {
  const geometry = mesh.geometry;
  const useRawOobFilter = options.projectionMode === "raw" || Boolean(options.preferUv2Channel);
  const { posAttr, uvAttr, bodyTris, excludedTris, collapsedBodyTriangles } =
    classifyBodyTriangles(
      mesh,
      options.excludeChassisBone,
      useRawOobFilter,
      options.preferUv2Channel
    );
  if (!posAttr || !uvAttr) {
    return {
      summary: {
        bodyTriangles: 0,
        excludedTriangles: 0,
        collapsedBodyTriangles: 0,
        collapsedRatio: 0,
        planarProjectionApplied: false,
      },
      usedMultiMaterial: false,
    };
  }

  const collapsedRatio = bodyTris.length > 0 ? collapsedBodyTriangles / bodyTris.length : 0;
  const planarProjectionApplied =
    bodyTris.length > 0 &&
    (options.projectionMode === "planar" ||
      (options.projectionMode === "auto" && collapsedRatio > 0.45));

  if (planarProjectionApplied) {
    const bounds =
      options.sharedBounds ?? computeGroupBoundsFromTris([{ mesh, tris: bodyTris, posAttr }]);
    const {
      zMin,
      zMax,
      frontIsNegZ,
      hoodEndZ,
      trunkStartZ,
      bonnetXRange,
      bonnetZRange,
      bootXRange,
      bootZRange,
      sideYRange,
      sideZRange,
      roofXRange,
      roofZRange,
      frontXRange,
      frontYRange,
      rearXRange,
      rearYRange,
    } = bounds;
    const [sideYMin, sideYMax] = sideYRange;
    const [sideZMin, sideZMax] = sideZRange;
    const [roofXMin, roofXMax] = roofXRange;
    const [roofZMin, roofZMax] = roofZRange;
    const [frontXMin, frontXMax] = frontXRange;
    const [frontYMin, frontYMax] = frontYRange;
    const [rearXMin, rearXMax] = rearXRange;
    const [rearYMin, rearYMax] = rearYRange;

    const allOrdered = [...bodyTris, ...excludedTris];
    const unindexed = buildUnindexedSubGeometry(geometry, allOrdered);
    const newPos = unindexed.attributes.position as THREE.BufferAttribute;
    const newUv = unindexed.attributes.uv as THREE.BufferAttribute;

    for (let t = 0; t < bodyTris.length; t++) {
      const tri = bodyTris[t]!;
      const absX = Math.abs(tri.nx);
      const absY = Math.abs(tri.ny);
      const absZ = Math.abs(tri.nz);

      if (/bonnet|hood/i.test(tri.primaryBone) && tri.ny > 0.25) {
        writeZoneUvForTriangle(
          newUv,
          newPos,
          t * 3,
          tri,
          options.zones.hood,
          options.flipY,
          "x",
          frontIsNegZ ? "z" : "-z",
          bonnetXRange,
          frontIsNegZ ? bonnetZRange : [-bonnetZRange[1], -bonnetZRange[0]]
        );
      } else if (/boot|trunk/i.test(tri.primaryBone) && tri.ny > 0.25) {
        writeZoneUvForTriangle(
          newUv,
          newPos,
          t * 3,
          tri,
          options.zones.trunk,
          options.flipY,
          "x",
          frontIsNegZ ? "z" : "-z",
          bootXRange,
          frontIsNegZ ? bootZRange : [-bootZRange[1], -bootZRange[0]]
        );
      } else if (/bumper_f/i.test(tri.primaryBone)) {
        writeZoneUvForTriangle(
          newUv,
          newPos,
          t * 3,
          tri,
          options.zones.front_bumper,
          options.flipY,
          "x",
          "-y",
          frontXRange,
          [-frontYMax, -frontYMin]
        );
      } else if (/bumper_r/i.test(tri.primaryBone)) {
        writeZoneUvForTriangle(
          newUv,
          newPos,
          t * 3,
          tri,
          options.zones.rear_bumper,
          options.flipY,
          "x",
          "-y",
          rearXRange,
          [-rearYMax, -rearYMin]
        );
      } else if (absX >= absY && absX >= absZ) {
        const isLeft = tri.nx < 0;
        const sideZone = isLeft ? options.zones.body_left : options.zones.body_right;
        // Outside left faces front-on-left; outside right mirrors front-to-right
        const uAxis = isLeft ? (frontIsNegZ ? "z" : "-z") : frontIsNegZ ? "-z" : "z";
        const uRange: [number, number] =
          uAxis === "z" ? [sideZMin, sideZMax] : [-sideZMax, -sideZMin];
        writeZoneUvForTriangle(
          newUv,
          newPos,
          t * 3,
          tri,
          sideZone,
          options.flipY,
          uAxis,
          "-y",
          uRange,
          [-sideYMax, -sideYMin]
        );
      } else if (tri.ny > 0 && absY >= absZ) {
        const inHood = frontIsNegZ ? tri.cz < hoodEndZ : tri.cz > hoodEndZ;
        const inTrunk = frontIsNegZ ? tri.cz > trunkStartZ : tri.cz < trunkStartZ;
        const topZone = inHood
          ? options.zones.hood
          : inTrunk
            ? options.zones.trunk
            : options.zones.roof;
        const topXRange: [number, number] = inHood
          ? bonnetXRange
          : inTrunk
            ? bootXRange
            : [roofXMin, roofXMax];
        const vMinZ = inHood
          ? frontIsNegZ
            ? zMin
            : -zMax
          : inTrunk
            ? frontIsNegZ
              ? trunkStartZ
              : -zMax
            : frontIsNegZ
              ? roofZMin
              : -roofZMax;
        const vMaxZ = inHood
          ? frontIsNegZ
            ? hoodEndZ
            : -hoodEndZ
          : inTrunk
            ? frontIsNegZ
              ? zMax
              : -trunkStartZ
            : frontIsNegZ
              ? roofZMax
              : -roofZMin;
        writeZoneUvForTriangle(
          newUv,
          newPos,
          t * 3,
          tri,
          topZone,
          options.flipY,
          "x",
          frontIsNegZ ? "z" : "-z",
          topXRange,
          [Math.min(vMinZ, vMaxZ), Math.max(vMinZ, vMaxZ)]
        );
      } else {
        const isFront = frontIsNegZ ? tri.nz < 0 : tri.nz > 0;
        const endZone = isFront ? options.zones.front_bumper : options.zones.rear_bumper;
        writeZoneUvForTriangle(
          newUv,
          newPos,
          t * 3,
          tri,
          endZone,
          options.flipY,
          "x",
          "-y",
          isFront ? [frontXMin, frontXMax] : [rearXMin, rearXMax],
          isFront ? [-frontYMax, -frontYMin] : [-rearYMax, -rearYMin]
        );
      }
    }

    newUv.needsUpdate = true;
    unindexed.clearGroups();
    unindexed.addGroup(0, bodyTris.length * 3, 0);
    if (excludedTris.length > 0) {
      unindexed.addGroup(bodyTris.length * 3, excludedTris.length * 3, 1);
    }
    geometry.dispose();
    mesh.geometry = unindexed;
    return {
      summary: {
        bodyTriangles: bodyTris.length,
        excludedTriangles: excludedTris.length,
        collapsedBodyTriangles,
        collapsedRatio,
        planarProjectionApplied: true,
      },
      usedMultiMaterial: excludedTris.length > 0,
    };
  }

  // Raw UVs: promote TEXCOORD_2 -> attributes.uv if present, and split [bodyTris, excludedTris]
  if (
    options.preferUv2Channel &&
    geometry.attributes.uv2 &&
    uvAttr !== geometry.attributes.uv
  ) {
    geometry.setAttribute("uv", uvAttr.clone());
  }
  if (excludedTris.length > 0 && bodyTris.length > 0) {
    const useUint32 = posAttr.count > 65535;
    const flatIndices = useUint32
      ? new Uint32Array((bodyTris.length + excludedTris.length) * 3)
      : new Uint16Array((bodyTris.length + excludedTris.length) * 3);
    let writePtr = 0;
    for (const tri of bodyTris) {
      flatIndices[writePtr++] = tri.a;
      flatIndices[writePtr++] = tri.b;
      flatIndices[writePtr++] = tri.c;
    }
    for (const tri of excludedTris) {
      flatIndices[writePtr++] = tri.a;
      flatIndices[writePtr++] = tri.b;
      flatIndices[writePtr++] = tri.c;
    }
    geometry.setIndex(new THREE.BufferAttribute(flatIndices, 1));
    geometry.clearGroups();
    geometry.addGroup(0, bodyTris.length * 3, 0);
    geometry.addGroup(bodyTris.length * 3, excludedTris.length * 3, 1);
    return {
      summary: {
        bodyTriangles: bodyTris.length,
        excludedTriangles: excludedTris.length,
        collapsedBodyTriangles,
        collapsedRatio,
        planarProjectionApplied: false,
      },
      usedMultiMaterial: true,
    };
  }

  return {
    summary: {
      bodyTriangles: bodyTris.length,
      excludedTriangles: excludedTris.length,
      collapsedBodyTriangles,
      collapsedRatio,
      planarProjectionApplied: false,
    },
    usedMultiMaterial: false,
  };
}
