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

export interface ProcessMeshOptions {
  zones: Record<UvZone, UvZoneRect>;
  projectionMode: GlbUvProjectionMode;
  flipY: boolean;
  excludeChassisBone?: boolean;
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
  const du = Math.max(Math.abs(u1 - u0), Math.abs(u2 - u0));
  const dv = Math.max(Math.abs(v1 - v0), Math.abs(v2 - v0));
  return du < 0.005 && dv < 0.005;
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
  tri: TriData,
  zone: UvZoneRect,
  flipY: boolean,
  uAxis: "x" | "z" | "-z",
  vAxis: "-y" | "z" | "-z" | "y",
  uRange: [number, number],
  vRange: [number, number]
): void {
  const uSpan = Math.max(0.0001, uRange[1] - uRange[0]);
  const vSpan = Math.max(0.0001, vRange[1] - vRange[0]);

  for (let c = 0; c < 3; c++) {
    const vi = triStartVert + c;
    const x = posAttr.getX(vi);
    const y = posAttr.getY(vi);
    const z = posAttr.getZ(vi);

    const rawU = uAxis === "x" ? x : uAxis === "z" ? z : -z;
    const rawV = vAxis === "-y" ? -y : vAxis === "y" ? y : vAxis === "z" ? z : -z;

    const uNorm = Math.min(0.99, Math.max(0.01, (rawU - uRange[0]) / uSpan));
    const vNorm = Math.min(0.99, Math.max(0.01, (rawV - vRange[0]) / vSpan));

    const u = zone.x + uNorm * zone.width;
    const canvasY = zone.y + vNorm * zone.height;
    const v = flipY ? 1 - canvasY : canvasY;
    uvAttr.setXY(vi, u, v);
  }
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
  const posAttr = geometry.attributes.position as THREE.BufferAttribute | undefined;
  const uvAttr = geometry.attributes.uv as THREE.BufferAttribute | undefined;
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

  geometry.computeBoundingBox();
  const bb = geometry.boundingBox ?? new THREE.Box3();
  const underbodyMaxY = bb.min.y + (bb.max.y - bb.min.y) * 0.35;

  const indexAttr = geometry.getIndex();
  const triCount = Math.floor((indexAttr ? indexAttr.count : posAttr.count) / 3);

  const bodyTris: TriData[] = [];
  const excludedTris: TriData[] = [];
  let collapsedBodyTriangles = 0;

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
    const isExcludedChassis =
      Boolean(options.excludeChassisBone) && /^chassis$/i.test(primaryBone);
    const isUnderbody = n.y < -0.5 && cy < underbodyMaxY;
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

    if (hasAnyNonBodyBone || isExcludedChassis || isUnderbody) {
      excludedTris.push(tri);
    } else {
      bodyTris.push(tri);
      if (isTriangleCollapsedUv(uvAttr, a, b, c)) {
        collapsedBodyTriangles++;
      }
    }
  }

  const collapsedRatio = bodyTris.length > 0 ? collapsedBodyTriangles / bodyTris.length : 0;
  const planarProjectionApplied =
    bodyTris.length > 0 &&
    (options.projectionMode === "planar" ||
      (options.projectionMode === "auto" && collapsedRatio > 0.45));

  if (planarProjectionApplied) {
    // Compute exterior body bounds and detect front (-Z vs +Z) via bonnet/boot bones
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

    for (const tri of bodyTris) {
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
      }
      if (/bonnet|hood/i.test(tri.primaryBone)) {
        bonnetZSum += tri.cz;
        bonnetCnt++;
      } else if (/boot|trunk/i.test(tri.primaryBone)) {
        bootZSum += tri.cz;
        bootCnt++;
      }
    }

    const frontIsNegZ =
      bonnetCnt > 0 && bootCnt > 0 ? bonnetZSum / bonnetCnt < bootZSum / bootCnt : true;
    const zSpan = Math.max(0.001, zMax - zMin);
    const hoodEndZ = frontIsNegZ ? zMin + zSpan * 0.36 : zMax - zSpan * 0.36;
    const trunkStartZ = frontIsNegZ ? zMin + zSpan * 0.72 : zMax - zSpan * 0.72;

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
          [xMin, xMax],
          frontIsNegZ ? [zMin, hoodEndZ] : [-zMax, -hoodEndZ]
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
          [xMin, xMax],
          frontIsNegZ ? [trunkStartZ, zMax] : [-zMax, -trunkStartZ]
        );
      } else if (absX >= absY && absX >= absZ) {
        const isLeft = tri.nx < 0;
        const sideZone = isLeft ? options.zones.body_left : options.zones.body_right;
        // Outside left faces front-on-left; outside right mirrors front-to-right
        const uAxis = isLeft ? (frontIsNegZ ? "z" : "-z") : frontIsNegZ ? "-z" : "z";
        const uRange: [number, number] = uAxis === "z" ? [zMin, zMax] : [-zMax, -zMin];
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
          [-yMax, -yMin]
        );
      } else if (tri.ny > 0 && absY >= absZ) {
        const inHood = frontIsNegZ ? tri.cz < hoodEndZ : tri.cz > hoodEndZ;
        const inTrunk = frontIsNegZ ? tri.cz > trunkStartZ : tri.cz < trunkStartZ;
        const topZone = inHood
          ? options.zones.hood
          : inTrunk
            ? options.zones.trunk
            : options.zones.roof;
        const vMinZ = inHood
          ? frontIsNegZ
            ? zMin
            : -zMax
          : inTrunk
            ? frontIsNegZ
              ? trunkStartZ
              : -zMax
            : frontIsNegZ
              ? hoodEndZ
              : -hoodEndZ;
        const vMaxZ = inHood
          ? frontIsNegZ
            ? hoodEndZ
            : -hoodEndZ
          : inTrunk
            ? frontIsNegZ
              ? zMax
              : -trunkStartZ
            : frontIsNegZ
              ? trunkStartZ
              : -trunkStartZ;
        writeZoneUvForTriangle(
          newUv,
          newPos,
          t * 3,
          tri,
          topZone,
          options.flipY,
          "x",
          frontIsNegZ ? "z" : "-z",
          [xMin, xMax],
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
          [xMin, xMax],
          [-yMax, -yMin]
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

  // Raw UVs: reorder index buffer cleanly into [bodyTris, excludedTris] without modifying UVs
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
