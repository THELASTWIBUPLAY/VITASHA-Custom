import React, { useEffect, useRef, useState } from "react";
import { RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import type { RecipeDocument, RecipeLayer, UvZone } from "../../../core/schema/types.js";
import { renderRecipeTo2dCanvas } from "../engine/baker.js";
import { REFERENCE_UV_ZONES, type UvZoneRect } from "../engine/uvZones.js";

export interface LayerTransformPatch {
  x?: number;
  y?: number;
  scale_x?: number;
  scale_y?: number;
  rotation_deg?: number;
}

interface Canvas2DEditorProps {
  recipe: RecipeDocument;
  imagesByAssetRef: Map<string, CanvasImageSource>;
  selectedLayerId: string | null;
  showUvOverlay: boolean;
  showBleedMargin: boolean;
  aspectLocked?: boolean;
  zones?: Record<UvZone, UvZoneRect>;
  uvWireframeImage?: CanvasImageSource | null;
  uvWireframeOpacity?: number;
  showUvHeatmap?: boolean;
  uvHeatmapImage?: CanvasImageSource | null;
  panelClipMasks?: Map<UvZone, CanvasImageSource>;
  maskPreview?: boolean;
  maskCutoff?: number;
  onSelectLayer: (id: string) => void;
  onMoveLayer: (id: string, x: number, y: number, commit?: boolean, coalesceKey?: string) => void;
  onTransformLayer?: (
    id: string,
    patch: LayerTransformPatch,
    commit?: boolean,
    coalesceKey?: string
  ) => void;
}

const SNAP_THRESHOLD = 0.008;
const MIN_ZOOM = 1;
const MAX_ZOOM = 8;

type ActiveDrag =
  | { kind: "pan"; startClientX: number; startClientY: number; startPanX: number; startPanY: number }
  | { kind: "move"; layerId: string; sessionKey: string }
  | {
      kind: "resize";
      layerId: string;
      sessionKey: string;
      cx: number;
      cy: number;
      rad: number;
      startSx: number;
      startSy: number;
    }
  | { kind: "rotate"; layerId: string; sessionKey: string; cx: number; cy: number };

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export const Canvas2DEditor: React.FC<Canvas2DEditorProps> = ({
  recipe,
  imagesByAssetRef,
  selectedLayerId,
  showUvOverlay,
  showBleedMargin,
  aspectLocked = true,
  zones,
  uvWireframeImage,
  uvWireframeOpacity,
  showUvHeatmap,
  uvHeatmapImage,
  panelClipMasks,
  maskPreview = false,
  maskCutoff = 12,
  onSelectLayer,
  onMoveLayer,
  onTransformLayer,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeDragRef = useRef<ActiveDrag | null>(null);
  const sessionSeqRef = useRef(0);

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const [snapGuides, setSnapGuides] = useState<{ x?: number; y?: number }>({});

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    renderRecipeTo2dCanvas(
      canvas,
      recipe,
      imagesByAssetRef,
      { width: 1024, height: 1024 },
      {
        showUvOverlay,
        showBleedMargin,
        selectedLayerId,
        zones,
        uvWireframeImage,
        uvWireframeOpacity,
        showUvHeatmap,
        uvHeatmapImage,
        panelClipMasks,
        maskPreview,
        maskCutoff,
      }
    );
  }, [
    recipe,
    imagesByAssetRef,
    selectedLayerId,
    showUvOverlay,
    showBleedMargin,
    zones,
    uvWireframeImage,
    uvWireframeOpacity,
    showUvHeatmap,
    uvHeatmapImage,
    panelClipMasks,
    maskPreview,
    maskCutoff,
  ]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
        setSpaceHeld(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpaceHeld(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      const rect = el.getBoundingClientRect();
      const px = e.clientX - (rect.left + rect.width / 2);
      const py = e.clientY - (rect.top + rect.height / 2);
      setZoom((prevZoom) => {
        const nextZoom = clamp(Number((prevZoom * factor).toFixed(3)), MIN_ZOOM, MAX_ZOOM);
        if (nextZoom <= 1.001) {
          setPan({ x: 0, y: 0 });
          return 1;
        }
        const ratio = nextZoom / prevZoom;
        setPan((prevPan) => ({
          x: px - (px - prevPan.x) * ratio,
          y: py - (py - prevPan.y) * ratio,
        }));
        return nextZoom;
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  function clientToNormalized(clientX: number, clientY: number): { x: number; y: number } {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0.5, y: 0.5 };
    const rect = canvas.getBoundingClientRect();
    const nx = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    const ny = clamp((clientY - rect.top) / Math.max(1, rect.height), 0, 1);
    return { x: Number(nx.toFixed(4)), y: Number(ny.toFixed(4)) };
  }

  function applySnapping(
    x: number,
    y: number,
    layer: RecipeLayer,
    altBypass: boolean
  ): { x: number; y: number; gx?: number; gy?: number } {
    if (altBypass) return { x, y };
    const activeZones = zones ?? REFERENCE_UV_ZONES;
    const zone = activeZones[layer.uv_zone] ?? activeZones.full_uv;
    const xTargets = [0.5, Number((zone.x + zone.width / 2).toFixed(4))];
    const yTargets = [0.5, Number((zone.y + zone.height / 2).toFixed(4))];

    let outX = x;
    let outY = y;
    let gx: number | undefined;
    let gy: number | undefined;

    for (const tx of xTargets) {
      if (Math.abs(x - tx) <= SNAP_THRESHOLD) {
        outX = tx;
        gx = tx;
        break;
      }
    }
    for (const ty of yTargets) {
      if (Math.abs(y - ty) <= SNAP_THRESHOLD) {
        outY = ty;
        gy = ty;
        break;
      }
    }
    return { x: outX, y: outY, gx, gy };
  }

  function findHitLayer(nx: number, ny: number): RecipeLayer | undefined {
    for (let i = recipe.layers.length - 1; i >= 0; i--) {
      const l = recipe.layers[i];
      if (!l || !l.visible) continue;
      const halfW = l.transform.scale_x / 2;
      const halfH = l.transform.scale_y / 2;
      if (
        nx >= l.transform.x - halfW &&
        nx <= l.transform.x + halfW &&
        ny >= l.transform.y - halfH &&
        ny <= l.transform.y + halfH
      ) {
        return l;
      }
    }
    return undefined;
  }

  const nextSessionKey = (prefix: string, layerId: string) => {
    sessionSeqRef.current += 1;
    return `${prefix}-${layerId}-${sessionSeqRef.current}`;
  };

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button === 1 || (e.button === 0 && spaceHeld)) {
      e.preventDefault();
      activeDragRef.current = {
        kind: "pan",
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPanX: pan.x,
        startPanY: pan.y,
      };
      setIsPanning(true);
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    if (e.button !== 0) return;
    const { x, y } = clientToNormalized(e.clientX, e.clientY);
    const hit = findHitLayer(x, y);
    if (hit) {
      onSelectLayer(hit.id);
      if (!hit.locked) {
        activeDragRef.current = {
          kind: "move",
          layerId: hit.id,
          sessionKey: nextSessionKey("drag", hit.id),
        };
        e.currentTarget.setPointerCapture(e.pointerId);
      }
    }
  };

  const startHandleDrag = (
    kind: "resize" | "rotate",
    layer: RecipeLayer,
    e: React.PointerEvent<SVGElement>
  ) => {
    e.stopPropagation();
    if (e.button !== 0 || layer.locked) return;
    if (kind === "rotate") {
      activeDragRef.current = {
        kind: "rotate",
        layerId: layer.id,
        sessionKey: nextSessionKey("rot", layer.id),
        cx: layer.transform.x,
        cy: layer.transform.y,
      };
    } else {
      activeDragRef.current = {
        kind: "resize",
        layerId: layer.id,
        sessionKey: nextSessionKey("scale", layer.id),
        cx: layer.transform.x,
        cy: layer.transform.y,
        rad: (layer.transform.rotation_deg * Math.PI) / 180,
        startSx: layer.transform.scale_x,
        startSy: layer.transform.scale_y,
      };
    }
    containerRef.current?.querySelector<HTMLDivElement>(".canvas-2d-stage")?.setPointerCapture(e.pointerId);
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = activeDragRef.current;
    if (!drag) return;

    if (drag.kind === "pan") {
      setPan({
        x: drag.startPanX + (e.clientX - drag.startClientX),
        y: drag.startPanY + (e.clientY - drag.startClientY),
      });
      return;
    }

    const layer = recipe.layers.find((l) => l.id === drag.layerId);
    if (!layer || layer.locked) return;
    const ptr = clientToNormalized(e.clientX, e.clientY);

    if (drag.kind === "move") {
      const snapped = applySnapping(ptr.x, ptr.y, layer, e.altKey);
      setSnapGuides({ x: snapped.gx, y: snapped.gy });
      onMoveLayer(drag.layerId, snapped.x, snapped.y, false, drag.sessionKey);
      return;
    }

    if (!onTransformLayer) return;

    if (drag.kind === "rotate") {
      let deg = (Math.atan2(ptr.y - drag.cy, ptr.x - drag.cx) * 180) / Math.PI + 90;
      if (deg > 180) deg -= 360;
      if (deg < -180) deg += 360;
      deg = e.shiftKey ? Math.round(deg / 15) * 15 : Math.round(deg);
      if (deg > 180) deg = 180;
      if (deg < -180) deg = -180;
      onTransformLayer(drag.layerId, { rotation_deg: deg }, false, drag.sessionKey);
      return;
    }

    // Corner resize in layer local rotated coordinates
    const dx = ptr.x - drag.cx;
    const dy = ptr.y - drag.cy;
    const cos = Math.cos(drag.rad);
    const sin = Math.sin(drag.rad);
    const localHalfW = Math.abs(dx * cos + dy * sin);
    const localHalfH = Math.abs(-dx * sin + dy * cos);

    const preserveAspect = aspectLocked || e.shiftKey;
    let nextSx = clamp(localHalfW * 2, 0.02, 1);
    let nextSy = clamp(localHalfH * 2, 0.02, 1);
    if (preserveAspect) {
      const baseX = Math.max(0.005, drag.startSx);
      const baseY = Math.max(0.005, drag.startSy);
      const factor = Math.max((localHalfW * 2) / baseX, (localHalfH * 2) / baseY);
      const clampedFactor = clamp(
        factor,
        Math.max(0.02 / baseX, 0.02 / baseY),
        Math.min(1 / baseX, 1 / baseY)
      );
      nextSx = clamp(baseX * clampedFactor, 0.02, 1);
      nextSy = clamp(baseY * clampedFactor, 0.02, 1);
    }

    onTransformLayer(
      drag.layerId,
      {
        scale_x: Number(nextSx.toFixed(4)),
        scale_y: Number(nextSy.toFixed(4)),
      },
      false,
      drag.sessionKey
    );
  };

  const handleStagePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activeDragRef.current) {
      activeDragRef.current = null;
      setIsPanning(false);
      setSnapGuides({});
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  };

  const selectedLayer = recipe.layers.find((l) => l.id === selectedLayerId && l.visible);
  const invScale = 1 / Math.sqrt(Math.max(1, zoom));
  const handleHalf = 8 * invScale;
  const rotKnobOffset = 28 * invScale;

  return (
    <div ref={containerRef} className="canvas-2d-container">
      <div className="canvas-zoom-hud" title="Wheel to zoom · Space+Drag or Middle-Drag to pan">
        <button
          type="button"
          aria-label="Zoom out 2D canvas"
          onClick={() =>
            setZoom((z) => {
              const next = clamp(Number((z / 1.25).toFixed(2)), MIN_ZOOM, MAX_ZOOM);
              if (next <= 1.01) {
                setPan({ x: 0, y: 0 });
                return 1;
              }
              return next;
            })
          }
        >
          <ZoomOut size={12} />
        </button>
        <span style={{ minWidth: "38px", textAlign: "center" }}>{Math.round(zoom * 100)}%</span>
        <button
          type="button"
          aria-label="Zoom in 2D canvas"
          onClick={() => setZoom((z) => clamp(Number((z * 1.25).toFixed(2)), MIN_ZOOM, MAX_ZOOM))}
        >
          <ZoomIn size={12} />
        </button>
        {(zoom > 1 || pan.x !== 0 || pan.y !== 0) && (
          <button
            type="button"
            title="Reset 2D View"
            aria-label="Reset 2D view"
            onClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
          >
            <RotateCcw size={12} />
          </button>
        )}
      </div>

      <div
        className="canvas-2d-stage"
        style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={handleStagePointerUp}
      >
        <canvas
          ref={canvasRef}
          className={`canvas-2d-surface ${isPanning ? "panning" : ""}`}
        />

        {selectedLayer && !selectedLayer.locked && onTransformLayer && (
          <svg className="canvas-2d-gizmo" viewBox="0 0 1000 1000">
            <g
              transform={`translate(${selectedLayer.transform.x * 1000} ${
                selectedLayer.transform.y * 1000
              }) rotate(${selectedLayer.transform.rotation_deg})`}
            >
              {(() => {
                const hw = selectedLayer.transform.scale_x * 500;
                const hh = selectedLayer.transform.scale_y * 500;
                const corners: Array<{ key: string; cx: number; cy: number; cursor: string }> = [
                  { key: "nw", cx: -hw, cy: -hh, cursor: "nwse-resize" },
                  { key: "ne", cx: hw, cy: -hh, cursor: "nesw-resize" },
                  { key: "se", cx: hw, cy: hh, cursor: "nwse-resize" },
                  { key: "sw", cx: -hw, cy: hh, cursor: "nesw-resize" },
                ];
                return (
                  <>
                    <line
                      x1={0}
                      y1={-hh}
                      x2={0}
                      y2={-hh - rotKnobOffset}
                      stroke="#38bdf8"
                      strokeWidth={1.8 * invScale}
                    />
                    <circle
                      cx={0}
                      cy={-hh - rotKnobOffset}
                      r={6.5 * invScale}
                      fill="#0f172a"
                      stroke="#38bdf8"
                      strokeWidth={2 * invScale}
                      style={{ pointerEvents: "all", cursor: "grab" }}
                      onPointerDown={(e) => startHandleDrag("rotate", selectedLayer, e)}
                    />
                    {corners.map((c) => (
                      <rect
                        key={c.key}
                        x={c.cx - handleHalf}
                        y={c.cy - handleHalf}
                        width={handleHalf * 2}
                        height={handleHalf * 2}
                        rx={2 * invScale}
                        fill="#f8fafc"
                        stroke="#0284c7"
                        strokeWidth={2 * invScale}
                        style={{ pointerEvents: "all", cursor: c.cursor }}
                        onPointerDown={(e) => startHandleDrag("resize", selectedLayer, e)}
                      />
                    ))}
                  </>
                );
              })()}
            </g>
          </svg>
        )}

        {snapGuides.x !== undefined && (
          <div className="snap-guide-v" style={{ left: `${snapGuides.x * 100}%` }} />
        )}
        {snapGuides.y !== undefined && (
          <div className="snap-guide-h" style={{ top: `${snapGuides.y * 100}%` }} />
        )}
      </div>
    </div>
  );
};
