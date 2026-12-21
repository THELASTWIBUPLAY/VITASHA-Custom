import React, { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { REFERENCE_UV_ZONES } from "../engine/uvZones.js";
import type { UvZone } from "../../../core/schema/types.js";

interface Viewport3DProps {
  sourceCanvas: HTMLCanvasElement | null;
  revision: number;
  wireframe: boolean;
}

/**
 * Remaps a BoxGeometry's UV coordinates so all faces map cleanly into the target UV zone rectangle.
 */
function mapBoxUvToZone(geometry: THREE.BoxGeometry, zoneId: UvZone) {
  const zone = REFERENCE_UV_ZONES[zoneId];
  const uvAttr = geometry.attributes.uv as THREE.BufferAttribute;
  const uMin = zone.x;
  const uMax = zone.x + zone.width;
  // Canvas Y=0 is top; Three.js CanvasTexture flipY=true maps V=1 to top
  const vMax = 1 - zone.y;
  const vMin = 1 - (zone.y + zone.height);

  for (let i = 0; i < uvAttr.count; i++) {
    const u = uvAttr.getX(i);
    const v = uvAttr.getY(i);
    uvAttr.setXY(i, uMin + u * (uMax - uMin), vMin + v * (vMax - vMin));
  }
  uvAttr.needsUpdate = true;
}

function buildReferenceCoupeGroup(liveryMaterial: THREE.MeshStandardMaterial): THREE.Group {
  const car = new THREE.Group();

  // Chassis base (dark carbon underbody)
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

  // Body Left & Body Right side panels
  const leftGeo = new THREE.BoxGeometry(0.14, 0.54, 3.3);
  mapBoxUvToZone(leftGeo, "body_left");
  const leftPanel = new THREE.Mesh(leftGeo, liveryMaterial);
  leftPanel.position.set(-0.88, 0.62, 0.05);
  car.add(leftPanel);

  const rightGeo = new THREE.BoxGeometry(0.14, 0.54, 3.3);
  mapBoxUvToZone(rightGeo, "body_right");
  const rightPanel = new THREE.Mesh(rightGeo, liveryMaterial);
  rightPanel.position.set(0.88, 0.62, 0.05);
  car.add(rightPanel);

  // Hood (sloped slightly forward)
  const hoodGeo = new THREE.BoxGeometry(1.66, 0.12, 1.35);
  mapBoxUvToZone(hoodGeo, "hood");
  const hood = new THREE.Mesh(hoodGeo, liveryMaterial);
  hood.position.set(0, 0.85, 1.15);
  hood.rotation.x = 0.08;
  car.add(hood);

  // Cabin glass shell
  const cabinGeo = new THREE.BoxGeometry(1.42, 0.42, 1.65);
  const cabin = new THREE.Mesh(cabinGeo, glassMat);
  cabin.position.set(0, 1.07, -0.22);
  car.add(cabin);

  // Roof
  const roofGeo = new THREE.BoxGeometry(1.46, 0.08, 1.25);
  mapBoxUvToZone(roofGeo, "roof");
  const roof = new THREE.Mesh(roofGeo, liveryMaterial);
  roof.position.set(0, 1.3, -0.24);
  car.add(roof);

  // Trunk
  const trunkGeo = new THREE.BoxGeometry(1.64, 0.14, 0.82);
  mapBoxUvToZone(trunkGeo, "trunk");
  const trunk = new THREE.Mesh(trunkGeo, liveryMaterial);
  trunk.position.set(0, 0.89, -1.48);
  trunk.rotation.x = -0.05;
  car.add(trunk);

  // Front Bumper
  const frontGeo = new THREE.BoxGeometry(1.8, 0.34, 0.28);
  mapBoxUvToZone(frontGeo, "front_bumper");
  const frontBumper = new THREE.Mesh(frontGeo, liveryMaterial);
  frontBumper.position.set(0, 0.5, 1.98);
  car.add(frontBumper);

  // Rear Bumper
  const rearGeo = new THREE.BoxGeometry(1.8, 0.36, 0.26);
  mapBoxUvToZone(rearGeo, "rear_bumper");
  const rearBumper = new THREE.Mesh(rearGeo, liveryMaterial);
  rearBumper.position.set(0, 0.52, -1.98);
  car.add(rearBumper);

  // Spoiler wing + struts
  const spoilerGeo = new THREE.BoxGeometry(1.62, 0.06, 0.32);
  mapBoxUvToZone(spoilerGeo, "spoiler");
  const spoiler = new THREE.Mesh(spoilerGeo, liveryMaterial);
  spoiler.position.set(0, 1.15, -1.86);
  car.add(spoiler);

  const strutGeo = new THREE.BoxGeometry(0.06, 0.24, 0.12);
  for (const sx of [-0.52, 0.52]) {
    const strut = new THREE.Mesh(strutGeo, underbodyMat);
    strut.position.set(sx, 1.01, -1.84);
    car.add(strut);
  }

  // 4 Wheels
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
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const materialRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const textureRef = useRef<THREE.CanvasTexture | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b0f19);

    const camera = new THREE.PerspectiveCamera(
      42,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.1,
      100
    );
    camera.position.set(3.8, 2.2, 4.4);

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.target.set(0, 0.65, 0);

    // Studio lighting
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

    const coupe = buildReferenceCoupeGroup(liveryMat);
    scene.add(coupe);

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

    return () => {
      cancelAnimationFrame(rafId);
      resizeObs.disconnect();
      controls.dispose();
      textureRef.current?.dispose();
      liveryMat.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  useEffect(() => {
    if (materialRef.current) {
      materialRef.current.wireframe = wireframe;
      materialRef.current.needsUpdate = true;
    }
  }, [wireframe]);

  useEffect(() => {
    if (!sourceCanvas || !materialRef.current) return;
    if (!textureRef.current || textureRef.current.image !== sourceCanvas) {
      textureRef.current?.dispose();
      const tex = new THREE.CanvasTexture(sourceCanvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      textureRef.current = tex;
      materialRef.current.map = tex;
      materialRef.current.needsUpdate = true;
    } else {
      textureRef.current.needsUpdate = true;
    }
  }, [sourceCanvas, revision]);

  return (
    <div className="viewport-3d-wrapper">
      <div ref={containerRef} className="viewport-3d-canvas" />
      <div className="viewport-3d-hint">
        Drag to orbit · Scroll to zoom · Synthetic Reference Coupe UV
      </div>
    </div>
  );
};
