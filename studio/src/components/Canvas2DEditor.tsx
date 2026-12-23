import React, { useEffect, useRef, useState } from "react";
import type { RecipeDocument, RecipeLayer, UvZone } from "../../../core/schema/types.js";
import { renderRecipeTo2dCanvas } from "../engine/baker.js";
import type { UvZoneRect } from "../engine/uvZones.js";

interface Canvas2DEditorProps {
  recipe: RecipeDocument;
  imagesByAssetRef: Map<string, CanvasImageSource>;
  selectedLayerId: string | null;
  showUvOverlay: boolean;
  showBleedMargin: boolean;
  zones?: Record<UvZone, UvZoneRect>;
  uvWireframeImage?: CanvasImageSource | null;
  uvWireframeOpacity?: number;
  showUvHeatmap?: boolean;
  uvHeatmapImage?: CanvasImageSource | null;
  onSelectLayer: (id: string) => void;
  onMoveLayer: (id: string, x: number, y: number) => void;
}

export const Canvas2DEditor: React.FC<Canvas2DEditorProps> = ({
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
  onSelectLayer,
  onMoveLayer,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);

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
  ]);

  function getNormalizedPointer(e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } {
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = Math.min(1, Math.max(0, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const ny = Math.min(1, Math.max(0, (e.clientY - rect.top) / Math.max(1, rect.height)));
    return { x: Number(nx.toFixed(4)), y: Number(ny.toFixed(4)) };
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

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { x, y } = getNormalizedPointer(e);
    const hit = findHitLayer(x, y);
    if (hit) {
      onSelectLayer(hit.id);
      if (!hit.locked) {
        setDraggingId(hit.id);
        e.currentTarget.setPointerCapture(e.pointerId);
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!draggingId) return;
    const layer = recipe.layers.find((l) => l.id === draggingId);
    if (!layer || layer.locked) return;
    const { x, y } = getNormalizedPointer(e);
    onMoveLayer(draggingId, x, y);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (draggingId) {
      setDraggingId(null);
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  };

  return (
    <div className="canvas-2d-container">
      <canvas
        ref={canvasRef}
        className="canvas-2d-surface"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
      />
    </div>
  );
};
