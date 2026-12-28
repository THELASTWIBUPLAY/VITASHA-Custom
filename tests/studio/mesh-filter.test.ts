import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { processBodyMeshGeometry, selectLiveryBodyCandidates } from "../../studio/src/engine/meshFilter.js";
import { REFERENCE_UV_ZONES } from "../../studio/src/engine/uvZones.js";

function buildMergedVehicleSkinnedMesh(collapseDoorUvs: boolean): THREE.SkinnedMesh {
  const geo = new THREE.BufferGeometry();
  // Triangle 0: exterior left door (x = -0.88, normal = -X)
  // Triangle 1: exterior bonnet (y = 0.5, z = -1.2, normal = +Y)
  // Triangle 2: downward chassis underbody pan (y = -0.22, normal = -Y)
  // Triangle 3: wheel_lf vertex-skinned wheel disc (y = -0.2, normal = -X)
  const positions = new Float32Array([
    // Tri 0: door_dside_f (CW/CCW yielding normal -X)
    -0.88, 0.2, -0.5,
    -0.88, 0.2, 0.5,
    -0.88, 0.7, 0.0,
    // Tri 1: bonnet_mesh (normal +Y)
    -0.4, 0.5, -1.5,
    0.0, 0.5, -0.8,
    0.4, 0.5, -1.5,
    // Tri 2: chassis underbody (normal -Y at bottom of bounds)
    -0.5, -0.25, 0.5,
    0.0, -0.25, -0.5,
    0.5, -0.25, 0.5,
    // Tri 3: wheel_lf
    -0.85, -0.25, -1.5,
    -0.85, -0.25, -1.1,
    -0.85, 0.15, -1.3,
  ]);

  const uvDoor = collapseDoorUvs
    ? [0.003, 0.993, 0.003, 0.993, 0.003, 0.993]
    : [0.05, 0.1, 0.35, 0.1, 0.2, 0.4];

  const uvs = new Float32Array([
    ...uvDoor,
    ...uvDoor,
    0.2, 0.2, 0.4, 0.2, 0.3, 0.4,
    0.0, 0.0, 1.0, 0.0, 0.5, 1.0,
  ]);

  // Bones: 0 = door_dside_f, 1 = bonnet_mesh, 2 = chassis, 3 = wheel_lf
  const skinIndex = new Uint16Array([
    0, 0, 0, 0,  0, 0, 0, 0,  0, 0, 0, 0,
    1, 0, 0, 0,  1, 0, 0, 0,  1, 0, 0, 0,
    2, 0, 0, 0,  2, 0, 0, 0,  2, 0, 0, 0,
    3, 0, 0, 0,  3, 0, 0, 0,  3, 0, 0, 0,
  ]);
  const skinWeight = new Float32Array(12 * 4).fill(0);
  for (let i = 0; i < 12; i++) skinWeight[i * 4] = 1;

  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute("skinIndex", new THREE.BufferAttribute(skinIndex, 4));
  geo.setAttribute("skinWeight", new THREE.BufferAttribute(skinWeight, 4));
  geo.setIndex([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  geo.computeVertexNormals();

  const bDoor = new THREE.Bone();
  bDoor.name = "door_dside_f";
  const bBonnet = new THREE.Bone();
  bBonnet.name = "bonnet_mesh";
  const bChassis = new THREE.Bone();
  bChassis.name = "chassis";
  const bWheel = new THREE.Bone();
  bWheel.name = "wheel_lf";

  const skeleton = new THREE.Skeleton([bDoor, bBonnet, bChassis, bWheel]);
  const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial());
  mesh.bind(skeleton);
  return mesh;
}

describe("Studio Skinned Mesh & Collapsed UV Filter", () => {
  it("excludes wheel bones and downward chassis underbody triangles from livery material", () => {
    const mesh = buildMergedVehicleSkinnedMesh(false);
    const result = processBodyMeshGeometry(mesh, {
      zones: REFERENCE_UV_ZONES,
      projectionMode: "auto",
      flipY: false,
    });

    expect(result.summary.bodyTriangles).toBe(2);
    expect(result.summary.excludedTriangles).toBe(2);
    expect(result.summary.collapsedBodyTriangles).toBe(0);
    expect(result.summary.planarProjectionApplied).toBe(false);
    expect(result.usedMultiMaterial).toBe(true);
    expect(mesh.geometry.groups).toEqual([
      expect.objectContaining({ start: 0, count: 6, materialIndex: 0 }),
      expect.objectContaining({ start: 6, count: 6, materialIndex: 1 }),
    ]);
  });

  it("auto-applies planar zone projection when exterior paint UVs are collapsed", () => {
    const mesh = buildMergedVehicleSkinnedMesh(true);
    const result = processBodyMeshGeometry(mesh, {
      zones: REFERENCE_UV_ZONES,
      projectionMode: "auto",
      flipY: false,
    });

    expect(result.summary.bodyTriangles).toBe(2);
    expect(result.summary.excludedTriangles).toBe(2);
    expect(result.summary.collapsedBodyTriangles).toBe(2);
    expect(result.summary.collapsedRatio).toBe(1);
    expect(result.summary.planarProjectionApplied).toBe(true);
    expect(result.usedMultiMaterial).toBe(true);

    // Door triangle (group 0, vertices 0..2) should project cleanly inside body_left UV zone
    const uvAttr = mesh.geometry.attributes.uv as THREE.BufferAttribute;
    const zLeft = REFERENCE_UV_ZONES.body_left;
    for (let i = 0; i < 3; i++) {
      const u = uvAttr.getX(i);
      const v = uvAttr.getY(i);
      expect(u).toBeGreaterThanOrEqual(zLeft.x);
      expect(u).toBeLessThanOrEqual(zLeft.x + zLeft.width);
      expect(v).toBeGreaterThanOrEqual(zLeft.y);
      expect(v).toBeLessThanOrEqual(zLeft.y + zLeft.height);
    }

    // Bonnet triangle (group 0, vertices 3..5) should project cleanly inside hood UV zone
    const zHood = REFERENCE_UV_ZONES.hood;
    for (let i = 3; i < 6; i++) {
      const u = uvAttr.getX(i);
      const v = uvAttr.getY(i);
      expect(u).toBeGreaterThanOrEqual(zHood.x);
      expect(u).toBeLessThanOrEqual(zHood.x + zHood.width);
      expect(v).toBeGreaterThanOrEqual(zHood.y);
      expect(v).toBeLessThanOrEqual(zHood.y + zHood.height);
    }
  });

  it("respects raw projectionMode without mutating original UVs", () => {
    const mesh = buildMergedVehicleSkinnedMesh(true);
    const result = processBodyMeshGeometry(mesh, {
      zones: REFERENCE_UV_ZONES,
      projectionMode: "raw",
      flipY: false,
    });

    expect(result.summary.planarProjectionApplied).toBe(false);
    expect(result.usedMultiMaterial).toBe(true);
    const uvAttr = mesh.geometry.attributes.uv as THREE.BufferAttribute;
    // Triangle 0 vertices remain collapsed at (0.003, 0.993) in raw mode
    expect(uvAttr.getX(0)).toBeCloseTo(0.003, 3);
    expect(uvAttr.getY(0)).toBeCloseTo(0.993, 3);
  });

  it("excludes internal chassis tub when excludeChassisBone is true (hi-LOD vehicles)", () => {
    const mesh = buildMergedVehicleSkinnedMesh(false);
    const result = processBodyMeshGeometry(mesh, {
      zones: REFERENCE_UV_ZONES,
      projectionMode: "raw",
      flipY: false,
      excludeChassisBone: true,
    });
    expect(result.summary.bodyTriangles).toBe(2);
    expect(result.summary.excludedTriangles).toBe(2);
  });

  it("projects side panels isotropically without aspect stretching and honors zone rotation_deg", () => {
    const mesh = buildMergedVehicleSkinnedMesh(true);
    // Custom tall narrow zone vs wide door (1.0m x 0.5m) would stretch 4x under naive fill
    const customZones = {
      ...REFERENCE_UV_ZONES,
      body_left: {
        ...REFERENCE_UV_ZONES.body_left,
        x: 0.1,
        y: 0.2,
        width: 0.2,
        height: 0.6,
        rotation_deg: 180,
      },
    };
    processBodyMeshGeometry(mesh, {
      zones: customZones,
      projectionMode: "planar",
      flipY: false,
    });

    const uvAttr = mesh.geometry.attributes.uv as THREE.BufferAttribute;
    // Triangle 0 vertices: (-0.88, 0.2, -0.5), (-0.88, 0.2, 0.5), (-0.88, 0.7, 0.0)
    // With 180 deg rotation, z=0.5 (v1) maps to left of v0 (z=-0.5), and top y=0.7 (v2) has larger v than bottom (v0)
    const duPerMeterZ = Math.abs(uvAttr.getX(1) - uvAttr.getX(0)) / 1.0;
    const dvPerMeterY = Math.abs(uvAttr.getY(2) - uvAttr.getY(0)) / 0.5;
    expect(duPerMeterZ).toBeCloseTo(dvPerMeterY, 4);
    expect(uvAttr.getX(1)).toBeLessThan(uvAttr.getX(0));
    expect(uvAttr.getY(2)).toBeGreaterThan(uvAttr.getY(0));
  });

  it("keeps smaller pre-tagged livery_uv2 door submeshes while filtering raw unpatched small parts", () => {
    const doorMesh = new THREE.Mesh(new THREE.BufferGeometry());
    doorMesh.name = "door_dside_f";
    const bodyMesh = new THREE.Mesh(new THREE.BufferGeometry());
    bodyMesh.name = "chassis_body";
    const pool = [
      { mesh: doorMesh, vertexCount: 4044, span: 1.66 },
      { mesh: bodyMesh, vertexCount: 18618, span: 4.53 },
    ];

    // Pre-tagged livery_uv2 preserves separate door mesh (1.66 < 4.53 * 0.45)
    expect(selectLiveryBodyCandidates(pool, true)).toHaveLength(2);
    // Unpatched raw GLB still filters smaller candidate (<45% span)
    expect(selectLiveryBodyCandidates(pool, false)).toEqual([pool[1]]);
  });

  it("excludes out-of-bounds UV triangles in raw mode without discarding in-bounds UVs", () => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      "position",
      new THREE.BufferAttribute(
        new Float32Array([
          0, 0, 0, 1, 0, 0, 0, 1, 0,
          0, 0, 1, 1, 0, 1, 0, 1, 1,
        ]),
        3
      )
    );
    geo.setAttribute(
      "uv",
      new THREE.BufferAttribute(
        new Float32Array([
          0.1, 0.2, 0.4, 0.2, 0.25, 0.5,
          -0.5, 0.5, 0.2, 0.5, 0.1, 0.8,
        ]),
        2
      )
    );
    geo.setIndex([0, 1, 2, 3, 4, 5]);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ name: "livery_uv2" }));

    const result = processBodyMeshGeometry(mesh, {
      zones: REFERENCE_UV_ZONES,
      projectionMode: "raw",
      flipY: false,
    });

    expect(result.summary.bodyTriangles).toBe(1);
    expect(result.summary.excludedTriangles).toBe(1);
    expect(result.usedMultiMaterial).toBe(true);
  });

  it("promotes attributes.uv2 (TEXCOORD_2) to uv when preferUv2Channel is enabled for raw vicerpf GLBs", () => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      "position",
      new THREE.BufferAttribute(
        new Float32Array([
          0, 0, 0, 1, 0, 0, 0, 1, 0,
          0, 0, 1, 1, 0, 1, 0, 1, 1,
        ]),
        3
      )
    );
    geo.setAttribute(
      "uv",
      new THREE.BufferAttribute(
        new Float32Array([
          4.2, 4.2, 4.8, 4.2, 4.5, 4.8,
          2.0, 2.0, 2.5, 2.0, 2.2, 2.5,
        ]),
        2
      )
    );
    geo.setAttribute(
      "uv2",
      new THREE.BufferAttribute(
        new Float32Array([
          0.15, 0.25, 0.45, 0.25, 0.3, 0.55,
          0.0, 0.0, 0.0, 0.0, 0.0, 0.0,
        ]),
        2
      )
    );
    geo.setIndex([0, 1, 2, 3, 4, 5]);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({ name: "vehicle_paint_shader0" })
    );

    const result = processBodyMeshGeometry(mesh, {
      zones: REFERENCE_UV_ZONES,
      projectionMode: "auto",
      flipY: false,
      preferUv2Channel: true,
    });

    expect(result.summary.planarProjectionApplied).toBe(false);
    expect(result.summary.bodyTriangles).toBe(1);
    expect(result.summary.excludedTriangles).toBe(1);
    const promotedUv = mesh.geometry.attributes.uv as THREE.BufferAttribute;
    expect(promotedUv.getX(0)).toBeCloseTo(0.15, 4);
    expect(promotedUv.getY(0)).toBeCloseTo(0.25, 4);
  });
});
