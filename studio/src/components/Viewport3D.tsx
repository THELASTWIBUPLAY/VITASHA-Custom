import React, { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { REFERENCE_UV_ZONES, type UvZoneRect } from "../engine/uvZones.js";
import {
  computeCarProjectionBounds,
  processBodyMeshGeometry,
  selectLiveryBodyCandidates,
  type GlbUvProjectionMode,
  type MeshInspectSummary,
} from "../engine/meshFilter.js";
import { findPanelZoneAtUv } from "../engine/baker.js";
import type { UvZone } from "../../../core/schema/types.js";

export type CameraViewPreset = "iso" | "top" | "left" | "right" | "front" | "rear";

export type PaintFinishPreset = "glossy" | "satin" | "matte" | "metallic";

export const PAINT_FINISH_PRESETS: Record<
  PaintFinishPreset,
  { label: string; roughness: number; metalness: number }
> = {
  glossy: { label: "Glossy", roughness: 0.14, metalness: 0.15 },
  satin: { label: "Satin", roughness: 0.34, metalness: 0.25 },
  matte: { label: "Matte", roughness: 0.82, metalness: 0.06 },
  metallic: { label: "Metallic", roughness: 0.22, metalness: 0.85 },
};

interface Viewport3DProps {
  sourceCanvas: HTMLCanvasElement | null;
  revision: number;
  wireframe: boolean;
  paintFinish?: PaintFinishPreset;
  zones?: Record<UvZone, UvZoneRect>;
  customGlbBytes?: Uint8Array | null;
  flipTextureY?: boolean;
  projectionMode?: GlbUvProjectionMode;
  uvHeatmapImage?: CanvasImageSource | null;
  onSelectZoneFrom3D?: (zone: UvZone) => void;
  onMeshInspect?: (summary: MeshInspectSummary | null) => void;
  onMeshLoadError?: (message: string) => void;
}

/**
 * Remaps a BoxGeometry's UV coordinates so all faces map cleanly into the target UV zone rectangle.
 */
function mapBoxUvToZone(
  geometry: THREE.BoxGeometry,
  zoneId: UvZone,
  zones: Record<UvZone, UvZoneRect>
) {
  const zone = zones[zoneId];
  const uvAttr = geometry.attributes.uv as THREE.BufferAttribute;
  const uMin = zone.x;
  const uMax = zone.x + zone.width;
  const vMax = 1 - zone.y;
  const vMin = 1 - (zone.y + zone.height);

  for (let i = 0; i < uvAttr.count; i++) {
    const u = uvAttr.getX(i);
    const v = uvAttr.getY(i);
    uvAttr.setXY(i, uMin + u * (uMax - uMin), vMin + v * (vMax - vMin));
  }
  uvAttr.needsUpdate = true;
}

function buildReferenceCoupeGroup(
  liveryMaterial: THREE.MeshStandardMaterial,
  zones: Record<UvZone, UvZoneRect>
): THREE.Group {
  const car = new THREE.Group();

  const underbodyMat = new THREE.MeshStandardMaterial({
    color: 0x111827,
    roughness: 0.7,
    metalness: 0.4,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x0b1320,
    roughness: 0.12,
    metalness: 0.9,
  });
  const wheelMat = new THREE.MeshStandardMaterial({
    color: 0x18181b,
    roughness: 0.85,
    metalness: 0.2,
  });
  const rimMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    roughness: 0.3,
    metalness: 0.85,
  });

  const chassisGeo = new THREE.BoxGeometry(1.76, 0.28, 4.1);
  const chassis = new THREE.Mesh(chassisGeo, underbodyMat);
  chassis.position.set(0, 0.36, 0);
  car.add(chassis);

  const leftGeo = new THREE.BoxGeometry(0.14, 0.54, 3.3);
  mapBoxUvToZone(leftGeo, "body_left", zones);
  const leftPanel = new THREE.Mesh(leftGeo, liveryMaterial);
  leftPanel.position.set(-0.88, 0.62, 0.05);
  car.add(leftPanel);

  const rightGeo = new THREE.BoxGeometry(0.14, 0.54, 3.3);
  mapBoxUvToZone(rightGeo, "body_right", zones);
  const rightPanel = new THREE.Mesh(rightGeo, liveryMaterial);
  rightPanel.position.set(0.88, 0.62, 0.05);
  car.add(rightPanel);

  const hoodGeo = new THREE.BoxGeometry(1.66, 0.12, 1.35);
  mapBoxUvToZone(hoodGeo, "hood", zones);
  const hood = new THREE.Mesh(hoodGeo, liveryMaterial);
  hood.position.set(0, 0.85, 1.15);
  hood.rotation.x = 0.08;
  car.add(hood);

  const cabinGeo = new THREE.BoxGeometry(1.42, 0.42, 1.65);
  const cabin = new THREE.Mesh(cabinGeo, glassMat);
  cabin.position.set(0, 1.07, -0.22);
  car.add(cabin);

  const roofGeo = new THREE.BoxGeometry(1.46, 0.08, 1.25);
  mapBoxUvToZone(roofGeo, "roof", zones);
  const roof = new THREE.Mesh(roofGeo, liveryMaterial);
  roof.position.set(0, 1.3, -0.24);
  car.add(roof);

  const trunkGeo = new THREE.BoxGeometry(1.64, 0.14, 0.82);
  mapBoxUvToZone(trunkGeo, "trunk", zones);
  const trunk = new THREE.Mesh(trunkGeo, liveryMaterial);
  trunk.position.set(0, 0.89, -1.48);
  trunk.rotation.x = -0.05;
  car.add(trunk);

  const frontGeo = new THREE.BoxGeometry(1.8, 0.34, 0.28);
  mapBoxUvToZone(frontGeo, "front_bumper", zones);
  const frontBumper = new THREE.Mesh(frontGeo, liveryMaterial);
  frontBumper.position.set(0, 0.5, 1.98);
  car.add(frontBumper);

  const rearGeo = new THREE.BoxGeometry(1.8, 0.36, 0.26);
  mapBoxUvToZone(rearGeo, "rear_bumper", zones);
  const rearBumper = new THREE.Mesh(rearGeo, liveryMaterial);
  rearBumper.position.set(0, 0.52, -1.98);
  car.add(rearBumper);

  const spoilerGeo = new THREE.BoxGeometry(1.62, 0.06, 0.32);
  mapBoxUvToZone(spoilerGeo, "spoiler", zones);
  const spoiler = new THREE.Mesh(spoilerGeo, liveryMaterial);
  spoiler.position.set(0, 1.15, -1.86);
  car.add(spoiler);

  const strutGeo = new THREE.BoxGeometry(0.06, 0.24, 0.12);
  for (const sx of [-0.52, 0.52]) {
    const strut = new THREE.Mesh(strutGeo, underbodyMat);
    strut.position.set(sx, 1.01, -1.84);
    car.add(strut);
  }

  const wheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 24);
  wheelGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.21, 0.21, 0.25, 16);
  rimGeo.rotateZ(Math.PI / 2);

  const wheelPositions: Array<[number, number, number]> = [
    [-0.9, 0.34, 1.3],
    [0.9, 0.34, 1.3],
    [-0.9, 0.34, -1.3],
    [0.9, 0.34, -1.3],
  ];
  for (const [wx, wy, wz] of wheelPositions) {
    const tire = new THREE.Mesh(wheelGeo, wheelMat);
    tire.position.set(wx, wy, wz);
    car.add(tire);
    const rim = new THREE.Mesh(rimGeo, rimMat);
    rim.position.set(wx, wy, wz);
    car.add(rim);
  }

  return car;
}

export const Viewport3D: React.FC<Viewport3DProps> = ({
  sourceCanvas,
  revision,
  wireframe,
  paintFinish = "satin",
  zones,
  customGlbBytes,
  flipTextureY,
  projectionMode = "auto",
  uvHeatmapImage,
  onSelectZoneFrom3D,
  onMeshInspect,
  onMeshLoadError,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const modelRootRef = useRef<THREE.Group | null>(null);
  const materialRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const textureRef = useRef<THREE.CanvasTexture | null>(null);
  const heatmapLookupCtxRef = useRef<{
    src: CanvasImageSource;
    data: Uint8ClampedArray;
    size: number;
  } | null>(null);
  const onSelectZoneRef = useRef(onSelectZoneFrom3D);
  onSelectZoneRef.current = onSelectZoneFrom3D;
  const zonesRef = useRef(zones);
  zonesRef.current = zones;
  const desiredFlipYRef = useRef(flipTextureY ?? !customGlbBytes);
  desiredFlipYRef.current = flipTextureY ?? !customGlbBytes;
  const onMeshInspectRef = useRef(onMeshInspect);
  onMeshInspectRef.current = onMeshInspect;
  const onMeshLoadErrorRef = useRef(onMeshLoadError);
  onMeshLoadErrorRef.current = onMeshLoadError;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b0f19);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(
      42,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.1,
      100
    );
    camera.position.set(3.8, 2.2, 4.4);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.target.set(0, 0.65, 0);
    controlsRef.current = controls;

    scene.add(new THREE.AmbientLight(0xffffff, 0.85));
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.5);
    keyLight.position.set(5, 8, 6);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.7);
    rimLight.position.set(-6, 4, -5);
    scene.add(rimLight);

    const grid = new THREE.GridHelper(12, 24, 0x334155, 0x1e293b);
    scene.add(grid);

    const liveryMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.32,
      metalness: 0.25,
      wireframe,
    });
    materialRef.current = liveryMat;

    const root = new THREE.Group();
    scene.add(root);
    modelRootRef.current = root;

    let rafId = 0;
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    const resizeObs = new ResizeObserver(() => {
      if (!container) return;
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObs.observe(container);

    const raycaster = new THREE.Raycaster();
    let downX = 0;
    let downY = 0;
    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };
    const onPointerUp = (e: PointerEvent) => {
      if (e.button !== 0 || !onSelectZoneRef.current) return;
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) return;
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const ndc = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1
      );
      raycaster.setFromCamera(ndc, camera);
      const hits = raycaster.intersectObjects(root.children, true);
      const hitWithUv = hits.find((h) => Boolean(h.uv));
      if (!hitWithUv?.uv) return;

      const u = Math.min(1, Math.max(0, hitWithUv.uv.x));
      const v = Math.min(
        1,
        Math.max(0, desiredFlipYRef.current ? 1 - hitWithUv.uv.y : hitWithUv.uv.y)
      );
      let sampleRgba: [number, number, number, number] | null = null;
      const hm = heatmapLookupCtxRef.current;
      if (hm) {
        const px = Math.min(hm.size - 1, Math.max(0, Math.floor(u * hm.size)));
        const py = Math.min(hm.size - 1, Math.max(0, Math.floor(v * hm.size)));
        const off = (py * hm.size + px) * 4;
        sampleRgba = [
          hm.data[off] ?? 0,
          hm.data[off + 1] ?? 0,
          hm.data[off + 2] ?? 0,
          hm.data[off + 3] ?? 0,
        ];
      }
      const picked = findPanelZoneAtUv(u, v, zonesRef.current ?? REFERENCE_UV_ZONES, sampleRgba);
      if (picked) {
        onSelectZoneRef.current(picked);
      }
    };
    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointerup", onPointerUp);

    return () => {
      cancelAnimationFrame(rafId);
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      resizeObs.disconnect();
      controls.dispose();
      cameraRef.current = null;
      controlsRef.current = null;
      textureRef.current?.dispose();
      textureRef.current = null;
      liveryMat.dispose();
      materialRef.current = null;
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Swap between procedural reference coupe and user's local GLB/GLTF mesh
  useEffect(() => {
    const root = modelRootRef.current;
    const liveryMat = materialRef.current;
    if (!root || !liveryMat) return;

    while (root.children.length > 0) {
      const child = root.children[0];
      if (child) root.remove(child);
    }

    if (!customGlbBytes) {
      const coupe = buildReferenceCoupeGroup(liveryMat, zones ?? REFERENCE_UV_ZONES);
      root.add(coupe);
      onMeshInspectRef.current?.(null);
      return;
    }

    let cancelled = false;
    let nonBodyMat: THREE.MeshStandardMaterial | null = null;
    const loader = new GLTFLoader();
    const copy = new Uint8Array(customGlbBytes.byteLength);
    copy.set(customGlbBytes);

    loader.parse(
      copy.buffer,
      "",
      (gltf) => {
        if (cancelled || !modelRootRef.current) return;
        const model = gltf.scene;
        const candidates: Array<{
          mesh: THREE.Mesh;
          vertexCount: number;
          span: number;
          hasOwnMap: boolean;
        }> = [];
        model.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            const mesh = obj as THREE.Mesh;
            const posAttr = mesh.geometry?.attributes?.position;
            const uvAttr = mesh.geometry?.attributes?.uv ?? mesh.geometry?.attributes?.uv2;
            if (!posAttr || !uvAttr) return;
            mesh.geometry.computeBoundingBox();
            const bbSize = new THREE.Vector3();
            mesh.geometry.boundingBox?.getSize(bbSize);
            const span = bbSize.length();
            const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
            const hasOwnMap = Boolean((mat as THREE.MeshStandardMaterial | undefined)?.map);
            candidates.push({ mesh, vertexCount: posAttr.count, span, hasOwnMap });
          }
        });

        const hasLiveryUv2Mat = candidates.some((c) => {
          const mat = Array.isArray(c.mesh.material) ? c.mesh.material[0] : c.mesh.material;
          return mat?.name === "livery_uv2";
        });
        const hasUv2Attr =
          !hasLiveryUv2Mat &&
          candidates.some((c) => Boolean(c.mesh.geometry?.attributes?.uv2));
        const hasPaintShaderUv2 =
          hasUv2Attr &&
          candidates.some((c) => {
            const mat = Array.isArray(c.mesh.material) ? c.mesh.material[0] : c.mesh.material;
            return (
              Boolean(c.mesh.geometry?.attributes?.uv2) &&
              /shader([012])(?:_|$)/i.test(mat?.name ?? "")
            );
          });

        // Target dominant exterior body shell(s) geometrically:
        // wheels, tires, lights, mirrors, and small interior pieces have much smaller bounding spans or vertex counts.
        const hasBodyshellBone = candidates.some((c) => {
          const sk = c.mesh as THREE.SkinnedMesh;
          return (
            sk.isSkinnedMesh &&
            Boolean(sk.skeleton?.bones?.some((b) => /\bbodyshell\b/i.test(b.name)))
          );
        });
        const bodyPool = hasLiveryUv2Mat
          ? candidates.filter((c) => {
              const mat = Array.isArray(c.mesh.material) ? c.mesh.material[0] : c.mesh.material;
              return mat?.name === "livery_uv2";
            })
          : hasUv2Attr
            ? candidates.filter((c) => {
                if (!c.mesh.geometry?.attributes?.uv2) return false;
                if (!hasPaintShaderUv2) return true;
                const mat = Array.isArray(c.mesh.material) ? c.mesh.material[0] : c.mesh.material;
                return /shader([012])(?:_|$)/i.test(mat?.name ?? "");
              })
            : hasBodyshellBone
              ? candidates.filter((c) => {
                  const sk = c.mesh as THREE.SkinnedMesh;
                  return (
                    !c.hasOwnMap ||
                    (sk.isSkinnedMesh &&
                      Boolean(sk.skeleton?.bones?.some((b) => /\bbodyshell\b/i.test(b.name))))
                  );
                })
              : candidates.filter((c) => !c.hasOwnMap);
        const activeZones = zones ?? REFERENCE_UV_ZONES;
        const desiredFlipY = flipTextureY ?? !customGlbBytes;
        const appliedTargets = new Set<THREE.Mesh>();
        nonBodyMat = new THREE.MeshStandardMaterial({
          color: 0x1f242d,
          roughness: 0.78,
          metalness: 0.25,
        });

        const selectedCandidates = selectLiveryBodyCandidates(
          bodyPool,
          hasLiveryUv2Mat || hasPaintShaderUv2
        );
        const excludeChassis = (!hasLiveryUv2Mat || projectionMode !== "raw") && hasBodyshellBone;

        const sharedBounds =
          selectedCandidates.length > 1
            ? computeCarProjectionBounds(
                selectedCandidates.map((c) => c.mesh),
                excludeChassis
              )
            : undefined;

        let totalBodyTris = 0;
        let totalExcludedTris = 0;
        let totalCollapsedTris = 0;
        let anyPlanar = false;

        for (const target of selectedCandidates) {
          const result = processBodyMeshGeometry(target.mesh, {
            zones: activeZones,
            projectionMode,
            flipY: desiredFlipY,
            excludeChassisBone: excludeChassis,
            preferUv2Channel: !hasLiveryUv2Mat && hasUv2Attr,
            sharedBounds,
          });
          totalBodyTris += result.summary.bodyTriangles;
          totalExcludedTris += result.summary.excludedTriangles;
          totalCollapsedTris += result.summary.collapsedBodyTriangles;
          anyPlanar = anyPlanar || result.summary.planarProjectionApplied;

          if (result.summary.bodyTriangles === 0) {
            target.mesh.material = nonBodyMat;
            continue;
          }
          target.mesh.material = result.usedMultiMaterial ? [liveryMat, nonBodyMat] : liveryMat;
          appliedTargets.add(target.mesh);
        }

        onMeshInspectRef.current?.({
          bodyTriangles: totalBodyTris,
          excludedTriangles: totalExcludedTris,
          collapsedBodyTriangles: totalCollapsedTris,
          collapsedRatio: totalBodyTris > 0 ? totalCollapsedTris / totalBodyTris : 0,
          planarProjectionApplied: anyPlanar,
        });

        // Tone down untextured wheel/chassis materials that default to pure white in glTF exports
        for (const c of candidates) {
          if (appliedTargets.has(c.mesh) || c.hasOwnMap) continue;
          const stdMat = (Array.isArray(c.mesh.material)
            ? c.mesh.material[0]
            : c.mesh.material) as THREE.MeshStandardMaterial | undefined;
          if (stdMat && stdMat.isMeshStandardMaterial) {
            if (stdMat.color.getHex() === 0xffffff) {
              stdMat.color.setHex(0x1f242d);
            }
            stdMat.roughness = 0.78;
            stdMat.needsUpdate = true;
          }
        }

        liveryMat.needsUpdate = true;

        // Auto-normalize bounding box to ~4.0m longest horizontal span on grid y=0
        const box = new THREE.Box3().setFromObject(model);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);
        const maxSpan = Math.max(size.x, size.y, size.z, 0.001);
        const scale = 4.0 / maxSpan;
        model.scale.setScalar(scale);
        model.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
        modelRootRef.current.add(model);
      },
      (err) => {
        onMeshLoadErrorRef.current?.(err instanceof Error ? err.message : String(err));
      }
    );

    return () => {
      cancelled = true;
      nonBodyMat?.dispose();
    };
  }, [customGlbBytes, zones, projectionMode, flipTextureY]);

  useEffect(() => {
    if (materialRef.current) {
      const cfg = PAINT_FINISH_PRESETS[paintFinish] ?? PAINT_FINISH_PRESETS.satin;
      materialRef.current.wireframe = wireframe;
      materialRef.current.roughness = cfg.roughness;
      materialRef.current.metalness = cfg.metalness;
      materialRef.current.needsUpdate = true;
    }
  }, [wireframe, paintFinish]);

  useEffect(() => {
    if (!sourceCanvas || !materialRef.current) return;
    const desiredFlipY = flipTextureY ?? !customGlbBytes;

    if (!textureRef.current || textureRef.current.image !== sourceCanvas) {
      textureRef.current?.dispose();
      const tex = new THREE.CanvasTexture(sourceCanvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.flipY = desiredFlipY;
      tex.anisotropy = 4;
      tex.needsUpdate = true;
      textureRef.current = tex;
      materialRef.current.map = tex;
      materialRef.current.needsUpdate = true;
    } else {
      if (textureRef.current.flipY !== desiredFlipY) {
        textureRef.current.flipY = desiredFlipY;
      }
      if (materialRef.current.map !== textureRef.current) {
        materialRef.current.map = textureRef.current;
        materialRef.current.needsUpdate = true;
      }
      textureRef.current.needsUpdate = true;
    }
  }, [sourceCanvas, revision, customGlbBytes, flipTextureY]);

  useEffect(() => {
    if (!uvHeatmapImage) {
      heatmapLookupCtxRef.current = null;
      return;
    }
    const size = 256;
    const c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(uvHeatmapImage, 0, 0, size, size);
    heatmapLookupCtxRef.current = {
      src: uvHeatmapImage,
      data: ctx.getImageData(0, 0, size, size).data,
      size,
    };
  }, [uvHeatmapImage]);

  const snapCamera = (preset: CameraViewPreset) => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;
    const frontSign = customGlbBytes ? -1 : 1;
    ctrl.target.set(0, 0.65, 0);
    switch (preset) {
      case "iso":
        cam.position.set(3.8, 2.2, 4.4 * frontSign);
        break;
      case "top":
        cam.position.set(0, 5.8, 0.05 * frontSign);
        break;
      case "left":
        cam.position.set(-4.8, 1.15, 0);
        break;
      case "right":
        cam.position.set(4.8, 1.15, 0);
        break;
      case "front":
        cam.position.set(0, 1.15, 4.9 * frontSign);
        break;
      case "rear":
        cam.position.set(0, 1.25, -4.9 * frontSign);
        break;
    }
    ctrl.update();
  };

  return (
    <div className="viewport-3d-wrapper">
      <div className="canvas-zoom-hud" title="3D Camera Angles (Click body panels to select UV zone)">
        {(["iso", "top", "left", "right", "front", "rear"] as CameraViewPreset[]).map((p) => (
          <button key={p} type="button" onClick={() => snapCamera(p)}>
            {p.toUpperCase()}
          </button>
        ))}
      </div>
      <div ref={containerRef} className="viewport-3d-canvas" />
      <div className="viewport-3d-hint">
        Drag to orbit · Scroll to zoom · Click panel to pick zone ·{" "}
        {customGlbBytes ? "Custom Local GLB Mesh" : "Synthetic Reference Coupe UV"}
      </div>
    </div>
  );
};
