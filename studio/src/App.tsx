import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  BookmarkPlus,
  Box,
  Copy,
  Download,
  Eye,
  EyeOff,
  FlipHorizontal2,
  FlipVertical2,
  FolderArchive,
  Layers,
  LayoutGrid,
  Lock,
  Plus,
  Redo2,
  Scissors,
  Sparkles,
  Trash2,
  Type,
  Undo2,
  Unlock,
  Upload,
} from "lucide-react";
import { unzipSync } from "fflate";
import { sha256Bytes } from "../../core/schema/checksum.js";
import { encodeRgbaPng } from "../../core/schema/pngEncoder.js";
import {
  SCHEMA_VERSION,
  SUPPORTED_GAME_BUILD,
  type BlendMode,
  type ColorSpace,
  type PresetManifest,
  type RecipeDocument,
  type RecipeLayer,
  type RunnerKind,
  type UvZone,
} from "../../core/schema/types.js";
import { getVehicleProfile, VEHICLE_REGISTRY } from "../../core/schema/vehicles.js";
import type { ByokOperation, ByokResult } from "../../core/byok/types.js";
import { Canvas2DEditor } from "./components/Canvas2DEditor.js";
import { Viewport3D, PAINT_FINISH_PRESETS, type PaintFinishPreset } from "./components/Viewport3D.js";
import { ByokPanel } from "./components/ByokPanel.js";
import {
  ImporterBridgePanel,
  type StockHashCandidate,
} from "./components/ImporterBridgePanel.js";
import { TemplateGalleryModal } from "./components/TemplateGalleryModal.js";
import {
  buildPanelClipCanvasesFromHeatmap,
  canvasToPngBytes,
  finalizeCutoutMaskAndDiffuse,
  renderRecipeTo2dCanvas,
} from "./engine/baker.js";
import { buildPresetAndExportPackages } from "./engine/exporter.js";
import {
  createHistory,
  pushHistory,
  redoHistory,
  undoHistory,
  type HistoryState,
} from "./engine/history.js";
import {
  deleteStudioPreset,
  listStudioPresets,
  saveStudioPreset,
  type SavedStudioPreset,
} from "./engine/presets.js";
import {
  fitAllLayersToZones,
  fitTransformInZone,
  getSymmetricPartnerZone,
  moveLayerToZone,
  REFERENCE_UV_ZONES,
  remapLayerBetweenZones,
  type UvZoneRect,
} from "./engine/uvZones.js";
import { parseUvZonesConfig } from "./engine/uvTemplateLoader.js";
import {
  buildGfxTemplateSvg,
  buildLayeredGfxTemplateZip,
  extractClassifiedGlbUvTriangles,
  renderGfxTemplateCanvas,
  synthesizeClientUvTemplateFromGlb,
} from "./engine/uvTemplateExport.js";
import type { GlbUvProjectionMode, MeshInspectSummary } from "./engine/meshFilter.js";

function createDefaultStarterPngBytes(): Uint8Array {
  const w = 256;
  const h = 256;
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const inFrame = x > 16 && x < w - 16 && y > 16 && y < h - 16;
      const diag = Math.abs(x - y) < 28;
      if (!inFrame) {
        rgba[idx + 3] = 0;
      } else if (diag) {
        rgba[idx] = 56;
        rgba[idx + 1] = 189;
        rgba[idx + 2] = 248;
        rgba[idx + 3] = 255;
      } else {
        rgba[idx] = 236;
        rgba[idx + 1] = 72;
        rgba[idx + 2] = 153;
        rgba[idx + 3] = 235;
      }
    }
  }
  return encodeRgbaPng(w, h, rgba);
}

async function bytesToHtmlImage(bytes: Uint8Array, mime = "image/png"): Promise<HTMLImageElement> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mime });
  const url = URL.createObjectURL(blob);
  return await new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

function downloadUint8Array(bytes: Uint8Array, filename: string, mime = "application/zip") {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function getCanvasImageAspect(img?: CanvasImageSource): number | undefined {
  if (!img) return undefined;
  if (img instanceof HTMLImageElement) {
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    return w > 0 && h > 0 ? w / h : undefined;
  }
  if (img instanceof HTMLCanvasElement || img instanceof ImageBitmap) {
    return img.width > 0 && img.height > 0 ? img.width / img.height : undefined;
  }
  return undefined;
}

interface LocalVehicleLivery {
  id: string;
  label: string;
  image: string;
  targetHash?: string;
  targetStore?: string;
  maskHash?: string;
  maskStore?: string;
}

interface LocalVehiclePreset {
  id: string;
  label: string;
  category?: string;
  uv_zones: string;
  wireframe?: string;
  heatmap?: string;
  template_2048?: string;
  glb?: string;
  projection_mode?: GlbUvProjectionMode;
  defaultTargetHash?: string;
  defaultTargetStore?: string;
  defaultMaskHash?: string;
  defaultMaskStore?: string;
  liveries?: LocalVehicleLivery[];
  hashCandidates?: StockHashCandidate[];
  uvPanels?: UvZone[];
}

const INITIAL_RECIPE: RecipeDocument = {
  schema_version: SCHEMA_VERSION,
  project_id: "sakura_coupe_custom_01",
  canvas: {
    aspect_ratio: 1.0,
    bleed_margin: 0.015,
    background_color: "#161925ff",
  },
  layers: [
    {
      id: "layer_side_emblem",
      type: "image",
      name: "Door Decal (Mirrored)",
      asset_ref: "assets/starter_decal.png",
      uv_zone: "body_left",
      transform: {
        x: 0.26,
        y: 0.2,
        scale_x: 0.24,
        scale_y: 0.2,
        rotation_deg: -6,
        anchor: "center",
      },
      blend: { mode: "normal", opacity: 0.96 },
      mirror: { enabled: true, axis: "horizontal", target_zone: "body_right" },
      locked: false,
      visible: true,
    },
    {
      id: "layer_hood_accent",
      type: "fill",
      name: "Hood Accent Stripe",
      asset_ref: null,
      fill_color: "#38bdf8",
      uv_zone: "hood",
      transform: {
        x: 0.25,
        y: 0.51,
        scale_x: 0.14,
        scale_y: 0.22,
        rotation_deg: 0,
        anchor: "center",
      },
      blend: { mode: "overlay", opacity: 0.75 },
      mirror: { enabled: false, axis: "horizontal" },
      locked: false,
      visible: true,
    },
  ],
};

const PAINT_PRESETS: Array<{ label: string; hex: string }> = [
  { label: "Midnight", hex: "#161925" },
  { label: "Purple", hex: "#6b21a8" },
  { label: "Black", hex: "#111827" },
  { label: "White", hex: "#f8fafc" },
  { label: "Red", hex: "#dc2626" },
  { label: "Blue", hex: "#2563eb" },
  { label: "Yellow", hex: "#eab308" },
];

const BLEND_MODES: BlendMode[] = [
  "normal",
  "multiply",
  "screen",
  "overlay",
  "soft_light",
  "darken",
  "lighten",
];

export const App: React.FC = () => {
  const [projectId, setProjectId] = useState("sakura_coupe_custom_01");
  const [projectName, setProjectName] = useState("Sakura Reference ITASHA");
  const [author, setAuthor] = useState("Studio Creator");
  const [vehicleId, setVehicleId] = useState("sample_coupe_01");
  const [liverySlot, setLiverySlot] = useState("livery_01");
  const [uvTemplateVersion, setUvTemplateVersion] = useState("1.0.0");
  const [customVehicleMode, setCustomVehicleMode] = useState(false);
  const [resolutionSize, setResolutionSize] = useState<2048 | 4096>(2048);
  const [colorSpace, setColorSpace] = useState<ColorSpace>("sRGB");
  const [runners, setRunners] = useState<RunnerKind[]>(["vodka", "larp"]);
  const [includeMaskExport, setIncludeMaskExport] = useState(true);
  const [maskCutoff, setMaskCutoff] = useState(12);
  const [edgeBleedPx, setEdgeBleedPx] = useState(3);
  const [maskPreview, setMaskPreview] = useState(false);

  const [recipeHistory, setRecipeHistory] = useState<HistoryState<RecipeDocument>>(() =>
    createHistory(INITIAL_RECIPE)
  );
  const recipe = recipeHistory.present;

  const setRecipe = useCallback(
    (
      updater: RecipeDocument | ((prev: RecipeDocument) => RecipeDocument),
      coalesceKey?: string
    ) => {
      setRecipeHistory((prev) => {
        const nextPresent =
          typeof updater === "function" ? updater(prev.present) : updater;
        return pushHistory(prev, nextPresent, { coalesceKey });
      });
    },
    []
  );

  const replaceRecipeSilent = useCallback(
    (updater: RecipeDocument | ((prev: RecipeDocument) => RecipeDocument)) => {
      setRecipeHistory((prev) => ({
        ...prev,
        present: typeof updater === "function" ? updater(prev.present) : updater,
      }));
    },
    []
  );

  const resetRecipeWithHistory = useCallback((nextRecipe: RecipeDocument) => {
    setRecipeHistory(createHistory(nextRecipe));
  }, []);

  const handleUndo = useCallback(() => {
    setRecipeHistory((prev) => undoHistory(prev));
  }, []);

  const handleRedo = useCallback(() => {
    setRecipeHistory((prev) => redoHistory(prev));
  }, []);

  const [assetsBytes, setAssetsBytes] = useState<Map<string, Uint8Array>>(new Map());
  const [imagesByRef, setImagesByRef] = useState<Map<string, CanvasImageSource>>(new Map());
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>("layer_side_emblem");

  const [showUvOverlay] = useState(false);
  const [showBleedMargin] = useState(false);
  const [showUvHeatmap, setShowUvHeatmap] = useState(true);
  const [wireframe3d, setWireframe3d] = useState(false);
  const [paintFinish, setPaintFinish] = useState<PaintFinishPreset>("satin");
  const [aspectLocked, setAspectLocked] = useState(true);
  const [vehicleCategory, setVehicleCategory] = useState<string>("All");
  const [vehicleSearch, setVehicleSearch] = useState<string>("");
  const [viewMode, setViewMode] = useState<"split" | "2d" | "3d">("split");
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [busyExport, setBusyExport] = useState(false);
  const [activeTargetHash, setActiveTargetHash] = useState<string>("");
  const [activeTargetStore, setActiveTargetStore] = useState<string>("");
  const [activeMaskHash, setActiveMaskHash] = useState<string>("");
  const [activeMaskStore, setActiveMaskStore] = useState<string>("");
  const [savedPresets, setSavedPresets] = useState<SavedStudioPreset[]>([]);
  const [presetSaveName, setPresetSaveName] = useState("");
  const [galleryOpen, setGalleryOpen] = useState(false);

  // Local bring-your-own UV template & 3D mesh (zero original game assets in repo)
  const [customZones, setCustomZones] = useState<Record<UvZone, UvZoneRect>>(REFERENCE_UV_ZONES);
  const [availableZoneIds, setAvailableZoneIds] = useState<UvZone[] | undefined>(undefined);
  const [uvWireframeImg, setUvWireframeImg] = useState<CanvasImageSource | null>(null);
  const [uvWireframeOpacity, setUvWireframeOpacity] = useState(0.45);
  const [uvHeatmapImg, setUvHeatmapImg] = useState<CanvasImageSource | null>(null);
  const [customGlbBytes, setCustomGlbBytes] = useState<Uint8Array | null>(null);
  const [flipGlbUvY, setFlipGlbUvY] = useState(false);
  const [glbProjectionMode, setGlbProjectionMode] = useState<GlbUvProjectionMode>("auto");
  const [localVehicles, setLocalVehicles] = useState<LocalVehiclePreset[]>([]);
  const [activeLocalVehicleId, setActiveLocalVehicleId] = useState<string>("");
  const [glbInspectSummary, setGlbInspectSummary] = useState<MeshInspectSummary | null>(null);
  const [templateLabel, setTemplateLabel] = useState("Built-in Reference Coupe");
  const [isDragOverViewport, setIsDragOverViewport] = useState(false);
  const [textToolOpen, setTextToolOpen] = useState(false);
  const [decalTextValue, setDecalTextValue] = useState("VITASHA");
  const [decalTextColor, setDecalTextColor] = useState("#f8fafc");
  const [decalStrokeColor, setDecalStrokeColor] = useState("#ec4899");
  const [decalTextFont, setDecalTextFont] = useState("Impact, Arial Black, sans-serif");
  const [decalTextItalic, setDecalTextItalic] = useState(true);

  // Offscreen canvas used as live 3D texture source (1024x1024 preview)
  const preview3dCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [textureRevision, setTextureRevision] = useState(0);

  // Initialize starter synthetic decal bytes
  useEffect(() => {
    let active = true;
    const init = async () => {
      const bytes = createDefaultStarterPngBytes();
      const sha = await sha256Bytes(bytes);
      const img = await bytesToHtmlImage(bytes, "image/png");
      if (!active) return;

      setAssetsBytes(new Map([["assets/starter_decal.png", bytes]]));
      setImagesByRef(new Map([["assets/starter_decal.png", img]]));
      replaceRecipeSilent((prev) => ({
        ...prev,
        layers: prev.layers.map((l) =>
          l.asset_ref === "assets/starter_decal.png" ? { ...l, asset_sha256: sha } : l
        ),
      }));
    };
    init();
    void listStudioPresets().then(setSavedPresets).catch(() => {});
    return () => {
      active = false;
    };
  }, [replaceRecipeSilent]);

  const panelClipMasks = useMemo(
    () => (uvHeatmapImg ? buildPanelClipCanvasesFromHeatmap(uvHeatmapImg, 512) : undefined),
    [uvHeatmapImg]
  );

  // Re-render 3D preview texture whenever recipe or assets change
  useEffect(() => {
    if (!preview3dCanvasRef.current) {
      preview3dCanvasRef.current = document.createElement("canvas");
    }
    renderRecipeTo2dCanvas(
      preview3dCanvasRef.current,
      recipe,
      imagesByRef,
      { width: 1024, height: 1024 },
      {
        showUvOverlay: false,
        showBleedMargin,
        selectedLayerId: null,
        zones: customZones,
        panelClipMasks,
        maskPreview,
        maskCutoff,
      }
    );
    setTextureRevision((r) => r + 1);
  }, [recipe, imagesByRef, showBleedMargin, customZones, panelClipMasks, maskPreview, maskCutoff]);

  const selectedLayer = useMemo(
    () => recipe.layers.find((l) => l.id === selectedLayerId) ?? null,
    [recipe.layers, selectedLayerId]
  );

  const updateLayer = useCallback(
    (id: string, updater: (layer: RecipeLayer) => RecipeLayer, coalesceKey?: string) => {
      setRecipe(
        (prev) => ({
          ...prev,
          layers: prev.layers.map((l) => (l.id === id ? updater(l) : l)),
        }),
        coalesceKey
      );
    },
    [setRecipe]
  );

  // Global keyboard shortcuts: Ctrl+Z / Ctrl+Y / Arrow nudge (skipped when typing in inputs)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName ?? "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        const key = e.key.toLowerCase();
        if (key === "z" && !e.shiftKey) {
          e.preventDefault();
          handleUndo();
          return;
        }
        if (key === "y" || (key === "z" && e.shiftKey)) {
          e.preventDefault();
          handleRedo();
          return;
        }
      }
      if (selectedLayer && !selectedLayer.locked) {
        const step = e.shiftKey ? 0.015 : 0.002;
        let dx = 0;
        let dy = 0;
        if (e.key === "ArrowLeft") dx = -step;
        else if (e.key === "ArrowRight") dx = step;
        else if (e.key === "ArrowUp") dy = -step;
        else if (e.key === "ArrowDown") dy = step;
        if (dx !== 0 || dy !== 0) {
          e.preventDefault();
          updateLayer(
            selectedLayer.id,
            (l) => ({
              ...l,
              transform: {
                ...l.transform,
                x: Number(Math.min(1, Math.max(0, l.transform.x + dx)).toFixed(4)),
                y: Number(Math.min(1, Math.max(0, l.transform.y + dy)).toFixed(4)),
              },
            }),
            `nudge-${selectedLayer.id}`
          );
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleUndo, handleRedo, selectedLayer, updateLayer]);

  const addImageFileAsLayer = async (file: File) => {
    const rawBytes = new Uint8Array(await file.arrayBuffer());
    const img = await bytesToHtmlImage(rawBytes, file.type || "image/png");

    // Normalize non-PNG uploads (e.g. JPEG/WebP) to lossless PNG so BYOK & exporter always get valid PNGs
    const isPngSig =
      rawBytes.length >= 8 &&
      rawBytes[0] === 0x89 &&
      rawBytes[1] === 0x50 &&
      rawBytes[2] === 0x4e &&
      rawBytes[3] === 0x47;
    let finalBytes: Uint8Array = rawBytes;
    let safeName = file.name.replace(/[^a-zA-Z0-9_.-]/g, "_");
    if (!isPngSig && !file.name.toLowerCase().endsWith(".svg")) {
      const convCanvas = document.createElement("canvas");
      convCanvas.width = Math.max(1, img.naturalWidth || img.width);
      convCanvas.height = Math.max(1, img.naturalHeight || img.height);
      const cctx = convCanvas.getContext("2d");
      if (cctx) {
        cctx.drawImage(img, 0, 0);
        finalBytes = await canvasToPngBytes(convCanvas);
        safeName = safeName.replace(/\.[^.]+$/, "") + ".png";
      }
    }

    const assetRef = `assets/${Date.now()}_${safeName}`;
    const sha = await sha256Bytes(finalBytes);

    setAssetsBytes((prev) => new Map(prev).set(assetRef, finalBytes));
    setImagesByRef((prev) => new Map(prev).set(assetRef, img));

    const newId = `layer_${Date.now().toString(36)}`;
    const isSvg = file.name.toLowerCase().endsWith(".svg");
    const imgAspect =
      (img.naturalWidth || img.width) / Math.max(1, img.naturalHeight || img.height);
    const defaultFit = fitTransformInZone(customZones.body_left, imgAspect, 0.78);
    const newLayer: RecipeLayer = {
      id: newId,
      type: isSvg ? "vector" : "image",
      name: file.name,
      asset_ref: assetRef,
      uv_zone: "body_left",
      transform: { ...defaultFit, rotation_deg: 0, anchor: "center" },
      blend: { mode: "normal", opacity: 1.0 },
      mirror: { enabled: false, axis: "horizontal", target_zone: "body_right" },
      locked: false,
      visible: true,
      asset_sha256: sha,
    };

    setRecipe((prev) => ({ ...prev, layers: [...prev.layers, newLayer] }));
    setSelectedLayerId(newId);
    setExportStatus(`Added decal layer '${file.name}'.`);
  };

  const handleUploadAsset = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    await addImageFileAsLayer(file);
  };

  const handleAddTextDecal = async () => {
    const label = decalTextValue.trim() || "VITASHA";
    const c = document.createElement("canvas");
    c.width = 1024;
    c.height = 320;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.font = `${decalTextItalic ? "italic " : ""}900 176px ${decalTextFont}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.lineWidth = 22;
    ctx.strokeStyle = decalStrokeColor;
    ctx.strokeText(label, c.width / 2, c.height / 2);
    ctx.fillStyle = decalTextColor;
    ctx.fillText(label, c.width / 2, c.height / 2);

    const pngBytes = await canvasToPngBytes(c);
    const img = await bytesToHtmlImage(pngBytes, "image/png");
    const assetRef = `assets/text_${Date.now()}.png`;
    const sha = await sha256Bytes(pngBytes);
    setAssetsBytes((prev) => new Map(prev).set(assetRef, pngBytes));
    setImagesByRef((prev) => new Map(prev).set(assetRef, img));

    const targetZoneId =
      selectedLayer?.uv_zone && selectedLayer.uv_zone !== "full_uv"
        ? selectedLayer.uv_zone
        : availableZoneIds?.find((z) => z !== "full_uv") ?? "body_left";
    const fit = fitTransformInZone(customZones[targetZoneId] ?? customZones.full_uv, c.width / c.height, 0.8);
    const newId = `text_${Date.now().toString(36)}`;
    const layer: RecipeLayer = {
      id: newId,
      type: "vector",
      name: `Text: ${label.slice(0, 24)}`,
      asset_ref: assetRef,
      uv_zone: targetZoneId,
      transform: { ...fit, rotation_deg: 0, anchor: "center" },
      blend: { mode: "normal", opacity: 1 },
      mirror: {
        enabled: targetZoneId === "body_left" || targetZoneId === "body_right",
        axis: "horizontal",
        target_zone: getSymmetricPartnerZone(targetZoneId),
      },
      clip_to_zone: true,
      locked: false,
      visible: true,
      asset_sha256: sha,
    };
    setRecipe((prev) => ({ ...prev, layers: [...prev.layers, layer] }));
    setSelectedLayerId(newId);
    setTextToolOpen(false);
    setExportStatus(`Added typography decal '${label}' to ${targetZoneId}.`);
  };

  const handleAddStripeDecal = async () => {
    const c = document.createElement("canvas");
    c.width = 512;
    c.height = 1024;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, c.width, c.height);
    const grad = ctx.createLinearGradient(0, 0, c.width, c.height);
    grad.addColorStop(0, decalStrokeColor);
    grad.addColorStop(1, decalTextColor);
    ctx.fillStyle = grad;
    ctx.fillRect(110, 0, 110, 1024);
    ctx.fillRect(292, 0, 110, 1024);
    ctx.fillStyle = "#090d16";
    ctx.fillRect(228, 0, 16, 1024);
    ctx.fillRect(268, 0, 16, 1024);

    const pngBytes = await canvasToPngBytes(c);
    const img = await bytesToHtmlImage(pngBytes, "image/png");
    const assetRef = `assets/stripe_${Date.now()}.png`;
    const sha = await sha256Bytes(pngBytes);
    setAssetsBytes((prev) => new Map(prev).set(assetRef, pngBytes));
    setImagesByRef((prev) => new Map(prev).set(assetRef, img));

    const targetZoneId: UvZone =
      availableZoneIds && !availableZoneIds.includes("hood")
        ? availableZoneIds.find((z) => z !== "full_uv") ?? "hood"
        : "hood";
    const fit = fitTransformInZone(customZones[targetZoneId] ?? customZones.full_uv, c.width / c.height, 0.9);
    const newId = `stripe_${Date.now().toString(36)}`;
    const layer: RecipeLayer = {
      id: newId,
      type: "vector",
      name: "Dual Racing Stripes",
      asset_ref: assetRef,
      uv_zone: targetZoneId,
      transform: { ...fit, rotation_deg: 0, anchor: "center" },
      blend: { mode: "normal", opacity: 0.94 },
      mirror: { enabled: false, axis: "horizontal" },
      clip_to_zone: true,
      locked: false,
      visible: true,
      asset_sha256: sha,
    };
    setRecipe((prev) => ({ ...prev, layers: [...prev.layers, layer] }));
    setSelectedLayerId(newId);
    setExportStatus(`Added clipped Dual Racing Stripes to ${targetZoneId}.`);
  };

  const handleSelectZoneFrom3D = useCallback(
    (clickedZone: UvZone) => {
      const zoneInfo = customZones[clickedZone];
      if (selectedLayer && !selectedLayer.locked) {
        updateLayer(selectedLayer.id, (l) => moveLayerToZone(l, clickedZone, customZones));
        setExportStatus(
          `Moved '${selectedLayer.name}' to 3D clicked panel: ${zoneInfo?.label ?? clickedZone}.`
        );
        return;
      }
      const existingInZone = [...recipe.layers]
        .reverse()
        .find((l) => l.visible && l.uv_zone === clickedZone);
      if (existingInZone) {
        setSelectedLayerId(existingInZone.id);
      }
      setExportStatus(`3D Panel selected: ${zoneInfo?.label ?? clickedZone} (${clickedZone}).`);
    },
    [selectedLayer, customZones, recipe.layers, updateLayer]
  );

  const handleAddFillLayer = () => {
    const newId = `fill_${Date.now().toString(36)}`;
    const zone = customZones.hood;
    const fillFit = fitTransformInZone(zone, undefined, 0.75);
    const newLayer: RecipeLayer = {
      id: newId,
      type: "fill",
      name: "Color Fill Block",
      asset_ref: null,
      fill_color: "#f472b6",
      uv_zone: "hood",
      transform: {
        ...fillFit,
        rotation_deg: 0,
        anchor: "center",
      },
      blend: { mode: "normal", opacity: 0.9 },
      mirror: { enabled: false, axis: "horizontal" },
      locked: false,
      visible: true,
    };
    setRecipe((prev) => ({ ...prev, layers: [...prev.layers, newLayer] }));
    setSelectedLayerId(newId);
  };

  const handleFitAllLayers = () => {
    setRecipe((prev) => ({
      ...prev,
      layers: fitAllLayersToZones(
        prev.layers,
        customZones,
        (ref) => (ref ? getCanvasImageAspect(imagesByRef.get(ref)) : undefined),
        availableZoneIds
      ),
    }));
    setExportStatus("Fitted unlocked layers to active vehicle UV panel bounds.");
  };

  const handleResetStarterLayers = () => {
    const fitted = fitAllLayersToZones(
      INITIAL_RECIPE.layers,
      customZones,
      (ref) => (ref ? getCanvasImageAspect(imagesByRef.get(ref)) : undefined),
      availableZoneIds
    );
    resetRecipeWithHistory({ ...INITIAL_RECIPE, project_id: projectId, layers: fitted });
    setSelectedLayerId(fitted[0]?.id ?? null);
    setExportStatus("Reset canvas layers to fitted starter decals.");
  };

  const handleMoveLayerOrder = (id: string, delta: -1 | 1) => {
    setRecipe((prev) => {
      const idx = prev.layers.findIndex((l) => l.id === id);
      const nextIdx = idx + delta;
      if (idx === -1 || nextIdx < 0 || nextIdx >= prev.layers.length) return prev;
      const copy = [...prev.layers];
      const [item] = copy.splice(idx, 1);
      if (item) copy.splice(nextIdx, 0, item);
      return { ...prev, layers: copy };
    });
  };

  const handleDeleteLayer = (id: string) => {
    setRecipe((prev) => ({
      ...prev,
      layers: prev.layers.filter((l) => l.id !== id),
    }));
    if (selectedLayerId === id) {
      setSelectedLayerId(null);
    }
  };

  const handleDuplicateLayer = (id: string) => {
    const src = recipe.layers.find((l) => l.id === id);
    if (!src) return;
    const newId = `${src.id}_copy_${Date.now().toString(36).slice(-4)}`;
    const dup: RecipeLayer = {
      ...src,
      id: newId,
      name: `${src.name} (Copy)`.slice(0, 96),
      locked: false,
      transform: {
        ...src.transform,
        x: Number(Math.min(1, src.transform.x + 0.025).toFixed(4)),
        y: Number(Math.min(1, src.transform.y + 0.025).toFixed(4)),
      },
      mirror: { ...src.mirror },
      blend: { ...src.blend },
    };
    setRecipe((prev) => {
      const idx = prev.layers.findIndex((l) => l.id === id);
      const next = [...prev.layers];
      next.splice(idx === -1 ? next.length : idx + 1, 0, dup);
      return { ...prev, layers: next };
    });
    setSelectedLayerId(newId);
  };

  const handleSaveStudioPreset = async () => {
    const title = presetSaveName.trim() || `${templateLabel} (${new Date().toLocaleTimeString()})`;
    try {
      let thumb: string | undefined;
      if (preview3dCanvasRef.current) {
        const tc = document.createElement("canvas");
        tc.width = 160;
        tc.height = 160;
        const tctx = tc.getContext("2d");
        if (tctx) {
          tctx.drawImage(preview3dCanvasRef.current, 0, 0, 160, 160);
          thumb = tc.toDataURL("image/png");
        }
      }
      const usedAssets: Array<{ ref: string; bytes: Uint8Array }> = [];
      for (const layer of recipe.layers) {
        if (layer.asset_ref && assetsBytes.has(layer.asset_ref)) {
          usedAssets.push({ ref: layer.asset_ref, bytes: assetsBytes.get(layer.asset_ref)! });
        }
        if (layer.mask_ref && assetsBytes.has(layer.mask_ref)) {
          usedAssets.push({ ref: layer.mask_ref, bytes: assetsBytes.get(layer.mask_ref)! });
        }
      }
      const preset: SavedStudioPreset = {
        id: `preset_${Date.now().toString(36)}`,
        name: title,
        savedAt: new Date().toISOString(),
        projectId,
        author,
        vehicleId,
        vehicleLabel: templateLabel,
        liverySlot,
        resolutionSize,
        targetHash: activeTargetHash || undefined,
        maskHash: activeMaskHash || undefined,
        layerCount: recipe.layers.length,
        thumbnailDataUrl: thumb,
        recipe,
        assets: usedAssets,
      };
      await saveStudioPreset(preset);
      setPresetSaveName("");
      setSavedPresets(await listStudioPresets());
      setExportStatus(`Saved preset '${title}' to local browser library.`);
    } catch (err) {
      setExportStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const handleLoadStudioPreset = async (preset: SavedStudioPreset) => {
    try {
      if (preset.vehicleId !== vehicleId) {
        const matchLocal = localVehicles.find((v) => v.id === preset.vehicleId);
        if (matchLocal) await loadLocalVehiclePreset(matchLocal);
      }
      const nextAssets = new Map<string, Uint8Array>();
      const nextImages = new Map<string, CanvasImageSource>();
      for (const a of preset.assets) {
        nextAssets.set(a.ref, a.bytes);
        nextImages.set(
          a.ref,
          await bytesToHtmlImage(a.bytes, a.ref.endsWith(".svg") ? "image/svg+xml" : "image/png")
        );
      }
      setAssetsBytes(nextAssets);
      setImagesByRef(nextImages);
      setProjectId(preset.projectId);
      setAuthor(preset.author);
      setVehicleId(preset.vehicleId);
      setLiverySlot(preset.liverySlot);
      setResolutionSize(preset.resolutionSize);
      if (preset.targetHash !== undefined) setActiveTargetHash(preset.targetHash);
      if (preset.maskHash !== undefined) setActiveMaskHash(preset.maskHash);
      resetRecipeWithHistory(preset.recipe);
      setSelectedLayerId(preset.recipe.layers[0]?.id ?? null);
      setExportStatus(`Loaded preset '${preset.name}'.`);
    } catch (err) {
      setExportStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteStudioPreset = async (id: string) => {
    await deleteStudioPreset(id);
    setSavedPresets(await listStudioPresets());
  };

  const handleApplyAiAsset = async (
    result: ByokResult,
    operation: ByokOperation,
    maskAsset?: { ref: string; bytes: Uint8Array }
  ) => {
    const assetRef = `assets/ai_${operation}_${Date.now()}.png`;
    const img = await bytesToHtmlImage(result.imagePng, "image/png");

    setAssetsBytes((prev) => {
      const next = new Map(prev).set(assetRef, result.imagePng);
      if (maskAsset) {
        next.set(maskAsset.ref, maskAsset.bytes);
      }
      return next;
    });
    setImagesByRef((prev) => new Map(prev).set(assetRef, img));

    const newId = `ai_${Date.now().toString(36)}`;
    const newLayer: RecipeLayer = {
      id: newId,
      type: "ai_generated",
      name: `AI ${operation}`,
      asset_ref: assetRef,
      uv_zone: selectedLayer?.uv_zone ?? "hood",
      transform: selectedLayer
        ? { ...selectedLayer.transform }
        : { x: 0.25, y: 0.51, scale_x: 0.24, scale_y: 0.22, rotation_deg: 0, anchor: "center" },
      blend: { mode: "normal", opacity: 1.0 },
      mirror: { enabled: false, axis: "horizontal" },
      locked: false,
      visible: true,
      ai_assisted: true,
      prompt_hash: result.metadata.prompt_hash,
      mask_ref: result.metadata.mask_ref,
      provider_id: result.metadata.provider_id,
      asset_sha256: result.metadata.asset_sha256,
    };

    setRecipe((prev) => ({ ...prev, layers: [...prev.layers, newLayer] }));
    setSelectedLayerId(newId);
  };

  const handleImportG6Decal = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    try {
      const zipBytes = new Uint8Array(await file.arrayBuffer());
      const entries = unzipSync(zipBytes);
      const manifestEntry = entries["manifest.json"];
      const recipeEntry = entries["recipe.json"];
      if (!manifestEntry || !recipeEntry) {
        throw new Error("Invalid .g6decal archive: missing manifest.json or recipe.json");
      }

      const manifest = JSON.parse(new TextDecoder().decode(manifestEntry)) as PresetManifest;
      const loadedRecipe = JSON.parse(new TextDecoder().decode(recipeEntry)) as RecipeDocument;

      const nextAssets = new Map<string, Uint8Array>();
      const nextImages = new Map<string, CanvasImageSource>();
      for (const [entryPath, bytes] of Object.entries(entries)) {
        if (entryPath.startsWith("assets/")) {
          nextAssets.set(entryPath, bytes);
          const mime = entryPath.endsWith(".svg") ? "image/svg+xml" : "image/png";
          nextImages.set(entryPath, await bytesToHtmlImage(bytes, mime));
        }
      }

      setProjectId(manifest.project_id);
      setProjectName(manifest.name);
      setAuthor(manifest.author);
      setVehicleId(manifest.target.vehicle_id);
      setLiverySlot(manifest.target.livery_slot);
      setUvTemplateVersion(manifest.target.uv_template_version);
      setCustomVehicleMode(!getVehicleProfile(manifest.target.vehicle_id));
      setResolutionSize(manifest.target.texture_resolution.width >= 4096 ? 4096 : 2048);
      setColorSpace(manifest.target.color_space);
      setRunners(manifest.runner_compatibility);
      setAssetsBytes(nextAssets);
      setImagesByRef(nextImages);
      resetRecipeWithHistory(loadedRecipe);
      setSelectedLayerId(loadedRecipe.layers[0]?.id ?? null);
      setExportStatus(`Loaded preset '${manifest.name}' (${loadedRecipe.layers.length} layers).`);
    } catch (err) {
      setExportStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const buildPackagesFromCurrentState = async (
    options: { forceTransparentAlpha?: boolean } = {}
  ) => {
    if (runners.length === 0) {
      throw new Error("Select at least one runner (VODKA or larp) before exporting.");
    }

    const previewCanvas = document.createElement("canvas");
    renderRecipeTo2dCanvas(
      previewCanvas,
      { ...recipe, project_id: projectId },
      imagesByRef,
      { width: 512, height: 512 },
      {
        showUvOverlay: false,
        showBleedMargin: false,
        selectedLayerId: null,
        zones: customZones,
        panelClipMasks,
      }
    );
    const previewPng = await canvasToPngBytes(previewCanvas);

    let bakedDiffusePng: Uint8Array;
    let bakedMaskPng: Uint8Array | undefined;

    const useCompanionMask = includeMaskExport && !options.forceTransparentAlpha;
    const overlayCanvas = document.createElement("canvas");
    renderRecipeTo2dCanvas(
      overlayCanvas,
      { ...recipe, project_id: projectId },
      imagesByRef,
      { width: resolutionSize, height: resolutionSize },
      {
        zones: customZones,
        panelClipMasks,
        showUvOverlay: false,
        showBleedMargin: false,
        showUvHeatmap: false,
        selectedLayerId: null,
        skipBackground: true,
      }
    );
    const octx = overlayCanvas.getContext("2d");
    if (!octx) throw new Error("2D bake canvas unavailable");
    const imgData = octx.getImageData(0, 0, resolutionSize, resolutionSize);

    if (useCompanionMask) {
      const { diffuseRgba, maskRgba } = finalizeCutoutMaskAndDiffuse(
        imgData.data,
        resolutionSize,
        resolutionSize,
        {
          maskCutoff,
          edgeBleedPx,
          paintBgHex: recipe.canvas.background_color,
          fillTransparentPaint: true,
          preserveAlpha: false,
        }
      );
      imgData.data.set(diffuseRgba);
      octx.putImageData(imgData, 0, 0);
      bakedDiffusePng = await canvasToPngBytes(overlayCanvas);

      imgData.data.set(maskRgba);
      octx.putImageData(imgData, 0, 0);
      bakedMaskPng = await canvasToPngBytes(overlayCanvas);
    } else {
      // Maskless RGBA target slot: preserve real transparent alpha outside decal pixels so vehicle paint stays visible
      const { diffuseRgba } = finalizeCutoutMaskAndDiffuse(
        imgData.data,
        resolutionSize,
        resolutionSize,
        {
          maskCutoff,
          edgeBleedPx,
          fillTransparentPaint: false,
          preserveAlpha: true,
        }
      );
      imgData.data.set(diffuseRgba);
      octx.putImageData(imgData, 0, 0);
      bakedDiffusePng = await canvasToPngBytes(overlayCanvas);
    }

    const usedAssets = new Map<string, Uint8Array>();
    for (const layer of recipe.layers) {
      if (layer.asset_ref && assetsBytes.has(layer.asset_ref)) {
        usedAssets.set(layer.asset_ref, assetsBytes.get(layer.asset_ref)!);
      }
      if (layer.mask_ref && assetsBytes.has(layer.mask_ref)) {
        usedAssets.set(layer.mask_ref, assetsBytes.get(layer.mask_ref)!);
      }
    }

    return buildPresetAndExportPackages({
      projectId,
      name: projectName,
      author,
      target: {
        game_build: SUPPORTED_GAME_BUILD,
        vehicle_id: vehicleId,
        livery_slot: liverySlot,
        uv_template_version: uvTemplateVersion,
        texture_resolution: { width: resolutionSize, height: resolutionSize },
        color_space: colorSpace,
      },
      runnerCompatibility: runners,
      recipe: { ...recipe, project_id: projectId },
      assets: usedAssets,
      previewPng,
      bakedDiffusePng,
      bakedMaskPng,
    });
  };

  const handleBakeAndExport = async (mode: "both" | "preset" | "export") => {
    setBusyExport(true);
    setExportStatus("Baking texture & verifying SHA-256 checksums...");
    try {
      const built = await buildPackagesFromCurrentState();

      if (mode === "both" || mode === "preset") {
        downloadUint8Array(built.g6decalZip, `${projectId}.g6decal`);
      }
      if (mode === "both" || mode === "export") {
        downloadUint8Array(built.exportPackageZip, `${projectId}_export_package.zip`);
      }

      const diffHash = built.modManifest.checksums[built.modManifest.files.diffuse] ?? "";
      setExportStatus(
        `Exported ${resolutionSize}x${resolutionSize} (${diffHash.slice(0, 18)}...) — ready for VODKA/larp Importer.`
      );
    } catch (err) {
      setExportStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyExport(false);
    }
  };

  const toggleRunner = (r: RunnerKind) => {
    setRunners((prev) =>
      prev.includes(r) ? prev.filter((item) => item !== r) : [...prev, r]
    );
  };

  const activeVehicleProfile = useMemo(() => getVehicleProfile(vehicleId), [vehicleId]);

  const handleSelectVehiclePreset = (selected: string) => {
    if (selected === "__custom__") {
      setCustomVehicleMode(true);
      return;
    }
    setCustomVehicleMode(false);
    const prof = getVehicleProfile(selected);
    if (prof) {
      setVehicleId(prof.vehicle_id);
      setUvTemplateVersion(prof.uv_template_version);
      setColorSpace(prof.default_color_space);
      if (!prof.supported_slots.includes(liverySlot)) {
        setLiverySlot(prof.supported_slots[0] ?? "livery_01");
      }
    }
  };

  const loadLocalVehiclePreset = useCallback(
    async (preset: LocalVehiclePreset) => {
      try {
        const zonesRes = await fetch(preset.uv_zones);
        if (!zonesRes.ok) return;
        const parsed = parseUvZonesConfig(await zonesRes.json());
        const panelIds = parsed.loadedZoneIds.filter((id) => id !== "full_uv");
        setAvailableZoneIds(parsed.loadedZoneIds);
        setCustomZones((prevZones) => {
          replaceRecipeSilent((prev) => ({
            ...prev,
            layers: prev.layers.map((layer) => {
              if (
                panelIds.length > 0 &&
                layer.uv_zone !== "full_uv" &&
                !panelIds.includes(layer.uv_zone)
              ) {
                return (
                  fitAllLayersToZones(
                    [layer],
                    parsed.zones,
                    (ref) => (ref ? getCanvasImageAspect(imagesByRef.get(ref)) : undefined),
                    parsed.loadedZoneIds
                  )[0] ?? layer
                );
              }
              return remapLayerBetweenZones(layer, prevZones, parsed.zones);
            }),
          }));
          return parsed.zones;
        });
        if (parsed.vehicleId) {
          setVehicleId(parsed.vehicleId);
          setCustomVehicleMode(!VEHICLE_REGISTRY.some((v) => v.vehicle_id === parsed.vehicleId));
        }
        if (parsed.uvTemplateVersion) setUvTemplateVersion(parsed.uvTemplateVersion);
        setActiveTargetHash(preset.defaultTargetHash ?? "");
        setActiveTargetStore(preset.defaultTargetStore ?? "");
        setActiveMaskHash(preset.defaultMaskHash ?? "");
        setActiveMaskStore(preset.defaultMaskStore ?? "");

        if (preset.wireframe) {
          const wRes = await fetch(preset.wireframe);
          if (wRes.ok) {
            const wBytes = new Uint8Array(await wRes.arrayBuffer());
            setUvWireframeImg(await bytesToHtmlImage(wBytes, "image/png"));
          }
        } else {
          setUvWireframeImg(null);
        }
        if (preset.heatmap) {
          const hRes = await fetch(preset.heatmap);
          if (hRes.ok) {
            const hBytes = new Uint8Array(await hRes.arrayBuffer());
            setUvHeatmapImg(await bytesToHtmlImage(hBytes, "image/png"));
          }
        } else {
          setUvHeatmapImg(null);
        }
        if (preset.glb) {
          const gRes = await fetch(preset.glb);
          if (gRes.ok) {
            const gBytes = new Uint8Array(await gRes.arrayBuffer());
            setFlipGlbUvY(false);
            setGlbProjectionMode(preset.projection_mode ?? "auto");
            setCustomGlbBytes(gBytes);
          } else {
            setCustomGlbBytes(null);
            setGlbInspectSummary(null);
          }
        } else {
          setCustomGlbBytes(null);
          setGlbInspectSummary(null);
        }
        setActiveLocalVehicleId(preset.id);
        setTemplateLabel(preset.label);
        setExportStatus(
          preset.glb
            ? `Loaded built-in local vehicle: ${preset.label}.`
            : `Loaded 2D UV2 preset: ${preset.label} (Reference Coupe 3D).`
        );
      } catch {
        // Ignore missing optional local_vehicles / uv_presets assets cleanly
      }
    },
    []
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      for (const indexUrl of ["/local_vehicles/index.json", "/uv_presets/index.json"]) {
        try {
          const res = await fetch(indexUrl);
          if (!res.ok) continue;
          const list = (await res.json()) as LocalVehiclePreset[];
          if (!Array.isArray(list) || list.length === 0 || cancelled) return;
          setLocalVehicles(list);
          await loadLocalVehiclePreset(list[0]!);
          return;
        } catch {
          // Try next preset catalog cleanly
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadLocalVehiclePreset]);

  const loadUvZonesJsonFile = async (file: File) => {
    try {
      const parsed = parseUvZonesConfig(JSON.parse(await file.text()));
      const prevZones = customZones;
      setCustomZones(parsed.zones);
      setAvailableZoneIds(parsed.loadedZoneIds);
      setRecipe((prev) => ({
        ...prev,
        layers: prev.layers.map((layer) => remapLayerBetweenZones(layer, prevZones, parsed.zones)),
      }));
      if (parsed.vehicleId) setVehicleId(parsed.vehicleId);
      if (parsed.uvTemplateVersion) setUvTemplateVersion(parsed.uvTemplateVersion);
      setTemplateLabel(`${file.name} (${parsed.loadedZoneCount} zones)`);
      setExportStatus(
        `Loaded UV zones from ${file.name} (${parsed.loadedZoneCount} zones) and remapped layers.`
      );
    } catch (err) {
      setExportStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const handleLoadUvZonesJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    await loadUvZonesJsonFile(file);
  };

  const handleLoadUvWireframe = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const img = await bytesToHtmlImage(bytes, file.type || "image/png");
      setUvWireframeImg(img);
      setShowUvHeatmap(true);
      setExportStatus(`Loaded local UV wireframe '${file.name}'.`);
    } catch (err) {
      setExportStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const loadCustomGlbFile = async (file: File) => {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const guessId = file.name
        .toLowerCase()
        .replace(/(\.zft)?\.(glb|gltf)$/i, "")
        .replace(/_hi$/i, "");
      const prof = getVehicleProfile(guessId);
      const localMatch = localVehicles.find((v) => v.id === guessId);

      setFlipGlbUvY(false);
      setGlbProjectionMode("auto");
      setCustomGlbBytes(bytes);
      setActiveLocalVehicleId(localMatch?.id ?? "");
      if (prof) {
        setVehicleId(prof.vehicle_id);
        setCustomVehicleMode(false);
        setUvTemplateVersion(prof.uv_template_version);
        setColorSpace(prof.default_color_space);
      } else if (/^[a-z0-9_]{2,32}$/.test(guessId)) {
        setVehicleId(guessId);
        setCustomVehicleMode(true);
      }

      const synth = synthesizeClientUvTemplateFromGlb(
        bytes,
        guessId || file.name,
        REFERENCE_UV_ZONES
      );
      if (synth) {
        const prevZones = customZones;
        setAvailableZoneIds(synth.loadedZoneIds);
        setCustomZones(synth.zones);
        setRecipe((prev) => ({
          ...prev,
          layers: prev.layers.map((layer) => remapLayerBetweenZones(layer, prevZones, synth.zones)),
        }));
        setUvWireframeImg(synth.wireframeCanvas);
        setUvHeatmapImg(synth.heatmapCanvas);
        setShowUvHeatmap(true);
        setTemplateLabel(`GLB UV2: ${file.name}`);
        setExportStatus(
          `Loaded '${file.name}' -> Auto-mapped ${Math.max(1, synth.loadedZoneIds.length - 1)} panels via ${synth.usedChannel} (${synth.triangleCount.toLocaleString()} tris).`
        );
      } else {
        setTemplateLabel(`GLB: ${file.name}`);
        setExportStatus(`Loaded local 3D mesh '${file.name}' into Viewport 3D.`);
      }
    } catch (err) {
      setExportStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const handleLoadCustomGlb = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    await loadCustomGlbFile(file);
  };

  const handleViewportDrop = async (e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
    setIsDragOverViewport(false);
    const files = Array.from(e.dataTransfer.files ?? []);
    for (const file of files) {
      const lower = file.name.toLowerCase();
      if (lower.endsWith(".glb") || lower.endsWith(".gltf")) {
        await loadCustomGlbFile(file);
      } else if (lower.endsWith(".json")) {
        await loadUvZonesJsonFile(file);
      } else if (/\.(png|jpe?g|webp|svg)$/i.test(lower)) {
        await addImageFileAsLayer(file);
      }
    }
  };

  const handleApplyLocalLivery = async (livery: LocalVehicleLivery) => {
    try {
      const res = await fetch(livery.image);
      if (!res.ok) {
        setExportStatus(`Failed to load livery '${livery.label}'.`);
        return;
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      const img = await bytesToHtmlImage(bytes, "image/png");
      const safeVid = (activeLocalVehicleId || "custom").replace(/[^a-zA-Z0-9_-]/g, "_");
      const safeLid = livery.id.replace(/[^a-zA-Z0-9_-]/g, "_");
      const assetRef = `assets/livery_${safeVid}_${safeLid}.png`;
      setAssetsBytes((prev) => {
        const next = new Map(prev);
        next.set(assetRef, bytes);
        return next;
      });
      setImagesByRef((prev) => {
        const next = new Map(prev);
        next.set(assetRef, img);
        return next;
      });
      const layerId = "layer_local_livery_ref";
      setRecipe((prev) => {
        const existing = prev.layers.find((l) => l.id === layerId);
        const updatedLayer: RecipeLayer = existing
          ? { ...existing, name: livery.label, asset_ref: assetRef, visible: true }
          : {
              id: layerId,
              name: livery.label,
              type: "image",
              uv_zone: "full_uv",
              asset_ref: assetRef,
              visible: true,
              locked: false,
              blend: { mode: "normal", opacity: 1 },
              mirror: { enabled: false, axis: "horizontal" },
              transform: { x: 0.5, y: 0.5, scale_x: 1, scale_y: 1, rotation_deg: 0 },
            };
        const rest = prev.layers.filter((l) => l.id !== layerId);
        return { ...prev, layers: [updatedLayer, ...rest] };
      });
      setSelectedLayerId(layerId);
      const activePreset = localVehicles.find((v) => v.id === activeLocalVehicleId);
      setActiveTargetHash(livery.targetHash ?? activePreset?.defaultTargetHash ?? "");
      setActiveTargetStore(
        livery.targetHash
          ? (livery.targetStore ?? "")
          : (activePreset?.defaultTargetStore ?? "")
      );
      setActiveMaskHash(
        livery.targetHash
          ? (livery.maskHash ?? "")
          : (activePreset?.defaultMaskHash ?? "")
      );
      setActiveMaskStore(
        livery.targetHash
          ? (livery.maskStore ?? "")
          : (activePreset?.defaultMaskStore ?? "")
      );
      setExportStatus(`Loaded livery: ${livery.label}`);
    } catch (err) {
      setExportStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const handleResetLocalTemplates = () => {
    const prevZones = customZones;
    setAvailableZoneIds(undefined);
    setCustomZones(REFERENCE_UV_ZONES);
    setRecipe((prev) => ({
      ...prev,
      layers: prev.layers.map((layer) => remapLayerBetweenZones(layer, prevZones, REFERENCE_UV_ZONES)),
    }));
    setUvWireframeImg(null);
    setUvHeatmapImg(null);
    setCustomGlbBytes(null);
    setGlbInspectSummary(null);
    setGlbProjectionMode("auto");
    setTemplateLabel("Built-in Reference Coupe");
    setExportStatus("Reset UV template & 3D mesh to synthetic reference coupe.");
  };

  const handleDownloadGfxTemplate = async (
    targetPreset: (Pick<LocalVehiclePreset, "id" | "label" | "glb" | "template_2048"> & {
      uv_zones?: string;
    }) | null,
    size: 2048 | 4096,
    format: "png" | "svg" | "zip" = "png"
  ) => {
    const vid = targetPreset?.id || vehicleId || "custom";
    const lbl = targetPreset?.label || templateLabel || vid;
    const labelMode = format === "zip" ? "layered template ZIP" : format === "svg" ? "vector SVG template" : "1:1 GFX template";
    setExportStatus(`Rendering ${size}x${size} ${labelMode} for ${vid}...`);
    try {
      if (format === "png" && size === 2048 && targetPreset?.template_2048) {
        const res = await fetch(targetPreset.template_2048);
        if (res.ok) {
          const bytes = new Uint8Array(await res.arrayBuffer());
          downloadUint8Array(bytes, `${vid}_uv_template_2048.png`, "image/png");
          setExportStatus(`Downloaded 1:1 template '${vid}_uv_template_2048.png'.`);
          return;
        }
      }

      let glbToUse: Uint8Array | null =
        !targetPreset || targetPreset.id === activeLocalVehicleId ? customGlbBytes : null;
      if (!glbToUse && targetPreset?.glb) {
        const res = await fetch(targetPreset.glb);
        if (res.ok) glbToUse = new Uint8Array(await res.arrayBuffer());
      }

      let targetZones = customZones;
      if (!glbToUse && targetPreset?.uv_zones && targetPreset.id !== activeLocalVehicleId) {
        const zRes = await fetch(targetPreset.uv_zones);
        if (zRes.ok) {
          targetZones = parseUvZonesConfig(await zRes.json()).zones;
        }
      }

      const parsedGlb = glbToUse ? extractClassifiedGlbUvTriangles(glbToUse) : null;
      const tplOpts = {
        size,
        vehicleId: vid,
        label: lbl,
        triangles: parsedGlb?.triangles,
        zones: parsedGlb?.triangles.length ? undefined : targetZones,
      };

      if (format === "svg") {
        const svgStr = buildGfxTemplateSvg(tplOpts);
        downloadUint8Array(new TextEncoder().encode(svgStr), `${vid}_uv_template_${size}.svg`, "image/svg+xml");
        setExportStatus(`Downloaded layered vector '${vid}_uv_template_${size}.svg'.`);
        return;
      }

      if (format === "zip") {
        const zipBytes = await buildLayeredGfxTemplateZip(tplOpts);
        downloadUint8Array(zipBytes, `${vid}_layered_template_${size}.zip`, "application/zip");
        setExportStatus(`Downloaded layered pack '${vid}_layered_template_${size}.zip'.`);
        return;
      }

      const tplCanvas = document.createElement("canvas");
      renderGfxTemplateCanvas(tplCanvas, tplOpts);
      const pngBytes = await canvasToPngBytes(tplCanvas);
      downloadUint8Array(pngBytes, `${vid}_uv_template_${size}.png`, "image/png");
      setExportStatus(`Downloaded 1:1 template '${vid}_uv_template_${size}.png'.`);
    } catch (err) {
      setExportStatus(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="studio-shell">
      <header className="studio-topbar">
        <div className="brand-block">
          <span className="brand-pill">ITASHA CUSTOM</span>
          <span className="brand-sub">
            GTA 6 Xbox Series <code>{SUPPORTED_GAME_BUILD}</code> · Offline Story · VODKA / larp
          </span>
        </div>

        <div className="topbar-controls">
          <div className="btn-row">
            <button
              type="button"
              className="btn-secondary small"
              disabled={recipeHistory.past.length === 0}
              title="Undo (Ctrl+Z)"
              onClick={handleUndo}
            >
              <Undo2 size={13} /> Undo
            </button>
            <button
              type="button"
              className="btn-secondary small"
              disabled={recipeHistory.future.length === 0}
              title="Redo (Ctrl+Y)"
              onClick={handleRedo}
            >
              <Redo2 size={13} /> Redo
            </button>
          </div>

          <button
            type="button"
            className="btn-secondary small"
            title="Browse & download 1:1 GFX UV templates"
            onClick={() => setGalleryOpen(true)}
          >
            <LayoutGrid size={13} /> UV Templates
          </button>

          <div className="segmented">
            <button
              type="button"
              className={viewMode === "split" ? "active" : ""}
              onClick={() => setViewMode("split")}
            >
              Split 2D + 3D
            </button>
            <button
              type="button"
              className={viewMode === "2d" ? "active" : ""}
              onClick={() => setViewMode("2d")}
            >
              2D UV
            </button>
            <button
              type="button"
              className={viewMode === "3d" ? "active" : ""}
              onClick={() => setViewMode("3d")}
            >
              <Box size={13} /> 3D Coupe
            </button>
          </div>

          <label className="btn-secondary file-btn">
            <FolderArchive size={14} /> Open .g6decal
            <input type="file" accept=".g6decal,.zip" onChange={handleImportG6Decal} />
          </label>

          <button
            type="button"
            className="btn-secondary"
            disabled={busyExport}
            onClick={() => handleBakeAndExport("preset")}
          >
            <Download size={14} /> Save .g6decal
          </button>

          <button
            type="button"
            className="btn-primary"
            disabled={busyExport}
            onClick={() => handleBakeAndExport("export")}
          >
            <Download size={14} /> Bake & Export Mod
          </button>
        </div>
      </header>

      <div className="studio-workspace">
        {/* Left Sidebar: Target Metadata & Layer Stack */}
        <aside className="sidebar-left">
          <div className="panel-section">
            <div className="panel-title-row">
              <span className="panel-title">Target & Bake Settings</span>
            </div>
            <div className="grid-2">
              <label className="field-label">
                Project ID
                <input
                  type="text"
                  value={projectId}
                  onChange={(e) => setProjectId(e.target.value)}
                />
              </label>
              <label className="field-label">
                Vehicle Profile
                <select
                  value={customVehicleMode ? "__custom__" : vehicleId}
                  onChange={(e) => handleSelectVehiclePreset(e.target.value)}
                >
                  {VEHICLE_REGISTRY.map((v) => (
                    <option key={v.vehicle_id} value={v.vehicle_id}>
                      {v.vehicle_id} (UV {v.uv_template_version})
                    </option>
                  ))}
                  <option value="__custom__">Custom ID...</option>
                </select>
              </label>
              {customVehicleMode && (
                <label className="field-label">
                  Custom Vehicle ID
                  <input
                    type="text"
                    value={vehicleId}
                    onChange={(e) => setVehicleId(e.target.value)}
                  />
                </label>
              )}
              <label className="field-label">
                Livery Slot
                {activeVehicleProfile && !customVehicleMode ? (
                  <select
                    value={liverySlot}
                    onChange={(e) => setLiverySlot(e.target.value)}
                  >
                    {activeVehicleProfile.supported_slots.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={liverySlot}
                    onChange={(e) => setLiverySlot(e.target.value)}
                  />
                )}
              </label>
              <label className="field-label">
                Bake Resolution
                <select
                  value={resolutionSize}
                  onChange={(e) => setResolutionSize(Number(e.target.value) as 2048 | 4096)}
                >
                  <option value={2048}>2048 × 2048</option>
                  <option value={4096}>4096 × 4096</option>
                </select>
              </label>
            </div>

            <div className="grid-2">
              <label className="field-label">
                Color Space
                <select
                  value={colorSpace}
                  onChange={(e) => setColorSpace(e.target.value as ColorSpace)}
                >
                  <option value="sRGB">sRGB</option>
                  <option value="Linear">Linear</option>
                </select>
              </label>
            </div>

            <div className="checkbox-row">
              <label>
                <input
                  type="checkbox"
                  checked={runners.includes("vodka")}
                  onChange={() => toggleRunner("vodka")}
                />
                VODKA
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={runners.includes("larp")}
                  onChange={() => toggleRunner("larp")}
                />
                larp
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={includeMaskExport}
                  onChange={(e) => setIncludeMaskExport(e.target.checked)}
                />
                Export Mask
              </label>
            </div>
            <div className="field-label">
              <span>Body Paint Color ({recipe.canvas.background_color.slice(0, 7)})</span>
              <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                <input
                  type="color"
                  aria-label="Body Paint Color"
                  value={recipe.canvas.background_color.slice(0, 7)}
                  onChange={(e) =>
                    setRecipe(
                      (p) => ({
                        ...p,
                        canvas: { ...p.canvas, background_color: `${e.target.value}ff` },
                      }),
                      "paint-color"
                    )
                  }
                />
                {PAINT_PRESETS.map((p) => (
                  <button
                    key={p.hex}
                    type="button"
                    title={p.label}
                    onClick={() =>
                      setRecipe((prev) => ({
                        ...prev,
                        canvas: { ...prev.canvas, background_color: `${p.hex}ff` },
                      }))
                    }
                    style={{
                      width: "20px",
                      height: "20px",
                      borderRadius: "4px",
                      background: p.hex,
                      border:
                        recipe.canvas.background_color.slice(0, 7).toLowerCase() === p.hex
                          ? "2px solid #38bdf8"
                          : "1px solid #475569",
                      cursor: "pointer",
                      padding: 0,
                    }}
                  />
                ))}
              </div>
            </div>

            {includeMaskExport && (
              <div className="grid-2">
                <label className="field-label" title="Strips faint alpha noise from cutout mask">
                  Mask Cutoff ({maskCutoff})
                  <input
                    type="range"
                    min={0}
                    max={80}
                    step={2}
                    value={maskCutoff}
                    onChange={(e) => setMaskCutoff(Number(e.target.value))}
                  />
                </label>
                <label className="field-label" title="Dilates decal RGB outward to remove dark/color fringe">
                  Anti-Fringe ({edgeBleedPx}px)
                  <input
                    type="range"
                    min={0}
                    max={6}
                    step={1}
                    value={edgeBleedPx}
                    onChange={(e) => setEdgeBleedPx(Number(e.target.value))}
                  />
                </label>
              </div>
            )}
          </div>

          <div className="panel-section">
            <div className="panel-title-row">
              <span className="panel-title">Vehicles ({localVehicles.length} UV2)</span>
              <button
                type="button"
                className="btn-secondary small"
                onClick={handleResetLocalTemplates}
              >
                Reset
              </button>
            </div>
            <p className="muted-note">
              Active: <strong>{templateLabel}</strong>
            </p>
            {localVehicles.length === 0 && (
              <div className="asset-free-card">
                <div className="asset-free-title">Hosted Asset-Free Mode</div>
                <p className="muted-note" style={{ marginBottom: "6px" }}>
                  Zero Rockstar files hosted. Preview & export now on the Reference Coupe, or drop
                  any car <code>.glb</code> (via prebuilt <code>vicerpf.exe convert</code> — no
                  compiling) to auto-build 2D UV2 wireframe, heatmap &amp; 3D view right in-browser.
                </p>
                <div className="btn-row" style={{ flexWrap: "wrap" }}>
                  <label className="btn-primary small file-btn">
                    <Box size={12} /> Load / Drop .glb
                    <input type="file" accept=".glb,.gltf" onChange={handleLoadCustomGlb} />
                  </label>
                  {customGlbBytes && (
                    <button
                      type="button"
                      className="btn-secondary small"
                      onClick={handleResetLocalTemplates}
                    >
                      Reference Coupe
                    </button>
                  )}
                </div>
              </div>
            )}
            {localVehicles.length > 0 && (() => {
              const catCounts = new Map<string, number>();
              for (const v of localVehicles) {
                const c = v.category ?? "Other";
                catCounts.set(c, (catCounts.get(c) ?? 0) + 1);
              }
              const categories = Array.from(catCounts.entries()).sort((a, b) =>
                a[0].localeCompare(b[0])
              );
              const q = vehicleSearch.trim().toLowerCase();
              const filtered = localVehicles.filter((v) => {
                const catMatch =
                  vehicleCategory === "All" || (v.category ?? "Other") === vehicleCategory;
                const qMatch =
                  !q ||
                  v.label.toLowerCase().includes(q) ||
                  v.id.toLowerCase().includes(q) ||
                  (v.category ?? "").toLowerCase().includes(q);
                return catMatch && qMatch;
              });
              return (
                <>
                  <div className="grid-2">
                    <label className="field-label">
                      Category
                      <select
                        value={vehicleCategory}
                        onChange={(e) => setVehicleCategory(e.target.value)}
                      >
                        <option value="All">All ({localVehicles.length})</option>
                        {categories.map(([cat, cnt]) => (
                          <option key={cat} value={cat}>
                            {cat} ({cnt})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="field-label">
                      Search Vehicle
                      <input
                        type="text"
                        placeholder="sultan, akane, sedan..."
                        value={vehicleSearch}
                        onChange={(e) => setVehicleSearch(e.target.value)}
                      />
                    </label>
                  </div>
                  <label className="field-label">
                    Vehicle ({filtered.length} shown)
                    <select
                      value={activeLocalVehicleId}
                      onChange={(e) => {
                        const id = e.target.value;
                        if (!id) {
                          setActiveLocalVehicleId("");
                          handleResetLocalTemplates();
                          return;
                        }
                        const found = localVehicles.find((v) => v.id === id);
                        if (found) void loadLocalVehiclePreset(found);
                      }}
                    >
                      <option value="">Reference Coupe (Default)</option>
                      {filtered.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.label} {v.category ? `[${v.category}]` : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              );
            })()}
            {(() => {
              const activePreset = localVehicles.find((v) => v.id === activeLocalVehicleId);
              const panels =
                activePreset?.uvPanels ??
                availableZoneIds?.filter((z) => z !== "full_uv") ??
                [];
              return (
                <>
                  {!activePreset?.glb && !customGlbBytes && (
                    <div className="asset-free-card" style={{ marginTop: "4px" }}>
                      <div className="asset-free-title">2D UV2 Preset Mode</div>
                      <p className="muted-note" style={{ marginBottom: "6px" }}>
                        117 vehicle UV2 layouts active (0 Rockstar 3D files). 3D preview uses
                        Reference Coupe — drop any <code>.glb</code> to upgrade 3D mesh.
                      </p>
                      <label className="btn-primary small file-btn">
                        <Box size={12} /> Load / Drop .glb
                        <input type="file" accept=".glb,.gltf" onChange={handleLoadCustomGlb} />
                      </label>
                    </div>
                  )}
                  {panels.length > 0 && (
                    <div style={{ marginBottom: "8px" }}>
                      <div className="field-label" style={{ marginBottom: "3px" }}>
                        Mapped UV2 Panels ({panels.length}/8)
                      </div>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: "3px" }}>
                        {panels.map((pid) => {
                          const z = customZones[pid];
                          return (
                            <span
                              key={pid}
                              style={{
                                fontSize: "10px",
                                padding: "2px 6px",
                                borderRadius: "4px",
                                border: `1px solid ${z?.color ?? "#475569"}`,
                                color: z?.color ?? "#cbd5e1",
                                background: "rgba(15,23,42,0.7)",
                              }}
                            >
                              {z?.label ?? pid}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  {activePreset?.liveries && activePreset.liveries.length > 0 && (
                    <div style={{ marginBottom: "8px" }}>
                      <div className="field-label" style={{ marginBottom: "4px" }}>
                        Built-in Liveries ({activePreset.id})
                      </div>
                      <div className="btn-row" style={{ flexWrap: "wrap", gap: "4px" }}>
                        {activePreset.liveries.map((liv) => (
                          <button
                            key={liv.id}
                            type="button"
                            className="btn-secondary small"
                            onClick={() => void handleApplyLocalLivery(liv)}
                          >
                            {liv.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              );
            })()}
            <div className="btn-row" style={{ flexWrap: "wrap", marginTop: "4px" }}>
              <button
                type="button"
                className="btn-secondary small"
                onClick={() => {
                  const found = localVehicles.find((v) => v.id === activeLocalVehicleId) ?? null;
                  void handleDownloadGfxTemplate(found, 2048, "png");
                }}
              >
                <Download size={12} /> PNG 2048
              </button>
              <button
                type="button"
                className="btn-secondary small"
                onClick={() => {
                  const found = localVehicles.find((v) => v.id === activeLocalVehicleId) ?? null;
                  void handleDownloadGfxTemplate(found, 4096, "png");
                }}
              >
                4096
              </button>
              <button
                type="button"
                className="btn-secondary small"
                title="Download Layered Vector SVG (Illustrator/Inkscape/Photopea)"
                onClick={() => {
                  const found = localVehicles.find((v) => v.id === activeLocalVehicleId) ?? null;
                  void handleDownloadGfxTemplate(found, 2048, "svg");
                }}
              >
                SVG
              </button>
              <button
                type="button"
                className="btn-secondary small"
                title="Download Layered PNG + SVG + README ZIP Pack"
                onClick={() => {
                  const found = localVehicles.find((v) => v.id === activeLocalVehicleId) ?? null;
                  void handleDownloadGfxTemplate(found, 2048, "zip");
                }}
              >
                Layered ZIP
              </button>
              <button
                type="button"
                className="btn-secondary small"
                onClick={() => setGalleryOpen(true)}
              >
                <LayoutGrid size={12} /> Gallery
              </button>
            </div>
            <details style={{ marginTop: "6px" }}>
              <summary className="muted-note" style={{ cursor: "pointer" }}>
                Advanced BYO Mesh / UV
              </summary>
              <div className="btn-row" style={{ flexWrap: "wrap", marginTop: "6px" }}>
                <label className="btn-secondary small file-btn">
                  <Upload size={12} /> UV JSON
                  <input type="file" accept=".json,application/json" onChange={handleLoadUvZonesJson} />
                </label>
                <label className="btn-secondary small file-btn">
                  <Upload size={12} /> UV PNG
                  <input
                    type="file"
                    accept=".png,.svg,image/png,image/svg+xml"
                    onChange={handleLoadUvWireframe}
                  />
                </label>
                <label className="btn-secondary small file-btn">
                  <Box size={12} /> Mesh .glb
                  <input type="file" accept=".glb,.gltf" onChange={handleLoadCustomGlb} />
                </label>
              </div>
              {uvWireframeImg && (
                <label className="field-label">
                  Wireframe Opacity ({Math.round(uvWireframeOpacity * 100)}%)
                  <input
                    type="range"
                    min={0.1}
                    max={1}
                    step={0.05}
                    value={uvWireframeOpacity}
                    onChange={(e) => setUvWireframeOpacity(Number(e.target.value))}
                  />
                </label>
              )}
              {customGlbBytes && (
                <>
                  <label className="checkbox-inline" style={{ fontSize: "11px" }}>
                    <input
                      type="checkbox"
                      checked={flipGlbUvY}
                      onChange={(e) => setFlipGlbUvY(e.target.checked)}
                    />
                    Flip Texture Y (glTF UV toggle)
                  </label>
                  <label className="field-label" style={{ marginTop: "6px" }}>
                    GLB UV Mapping Mode
                    <select
                      value={glbProjectionMode}
                      onChange={(e) => setGlbProjectionMode(e.target.value as GlbUvProjectionMode)}
                    >
                      <option value="auto">Auto (Planar Preview if Collapsed)</option>
                      <option value="planar">Simulated Zone Projection (Preview)</option>
                      <option value="raw">Raw glTF UV0 (Strict)</option>
                    </select>
                  </label>
                  {glbInspectSummary && (
                    <p className="muted-note" style={{ fontSize: "11px", lineHeight: 1.35 }}>
                      Body tris: {glbInspectSummary.bodyTriangles} · Excluded wheels/underbody:{" "}
                      {glbInspectSummary.excludedTriangles}
                      {glbInspectSummary.planarProjectionApplied
                        ? ` · Collapsed UV0 (${Math.round(
                            glbInspectSummary.collapsedRatio * 100
                          )}%): using simulated Zone UV preview (2D Canvas stays exact).`
                        : ""}
                    </p>
                  )}
                </>
              )}
            </details>
          </div>

          <div className="panel-section">
            <div className="panel-title-row">
              <span className="panel-title">
                <Layers size={15} /> Layers ({recipe.layers.length})
              </span>
              <div className="btn-row" style={{ flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn-secondary small"
                  title="Fit unlocked layers into active UV panel bounds"
                  onClick={handleFitAllLayers}
                >
                  Fit
                </button>
                <button
                  type="button"
                  className="btn-secondary small"
                  title="Reset canvas to fitted starter layers"
                  onClick={handleResetStarterLayers}
                >
                  Starter
                </button>
                <button
                  type="button"
                  className="btn-secondary small"
                  title="Generate sharp racing/brand typography layer"
                  onClick={() => setTextToolOpen((v) => !v)}
                >
                  <Type size={13} /> Text
                </button>
                <button
                  type="button"
                  className="btn-secondary small"
                  title="Add clipped dual racing stripes"
                  onClick={() => void handleAddStripeDecal()}
                >
                  <Sparkles size={13} /> Stripes
                </button>
                <label className="btn-secondary small file-btn">
                  <Upload size={13} /> Decal
                  <input
                    type="file"
                    accept=".png,.svg,.webp,image/png,image/svg+xml,image/webp"
                    onChange={handleUploadAsset}
                  />
                </label>
                <button type="button" className="btn-secondary small" onClick={handleAddFillLayer}>
                  <Plus size={13} /> Fill
                </button>
              </div>
            </div>

            {textToolOpen && (
              <div className="mask-box" style={{ marginBottom: "8px" }}>
                <div className="grid-2">
                  <label className="field-label">
                    Decal Text
                    <input
                      type="text"
                      value={decalTextValue}
                      onChange={(e) => setDecalTextValue(e.target.value)}
                    />
                  </label>
                  <label className="field-label">
                    Font Style
                    <select
                      value={decalTextFont}
                      onChange={(e) => setDecalTextFont(e.target.value)}
                    >
                      <option value="Impact, Arial Black, sans-serif">Impact Racing</option>
                      <option value="Arial Black, sans-serif">Heavy Sans</option>
                      <option value="Georgia, serif">Classic Serif</option>
                      <option value="Consolas, monospace">Tech Mono</option>
                    </select>
                  </label>
                </div>
                <div className="btn-row" style={{ marginTop: "6px", flexWrap: "wrap" }}>
                  <label className="field-label" style={{ flexDirection: "row", alignItems: "center", gap: "4px" }}>
                    Fill
                    <input
                      type="color"
                      value={decalTextColor}
                      onChange={(e) => setDecalTextColor(e.target.value)}
                      style={{ width: "28px", height: "22px", padding: 0 }}
                    />
                  </label>
                  <label className="field-label" style={{ flexDirection: "row", alignItems: "center", gap: "4px" }}>
                    Outline
                    <input
                      type="color"
                      value={decalStrokeColor}
                      onChange={(e) => setDecalStrokeColor(e.target.value)}
                      style={{ width: "28px", height: "22px", padding: 0 }}
                    />
                  </label>
                  <label className="checkbox-inline" style={{ fontSize: "11px" }}>
                    <input
                      type="checkbox"
                      checked={decalTextItalic}
                      onChange={(e) => setDecalTextItalic(e.target.checked)}
                    />
                    Italic
                  </label>
                  <button
                    type="button"
                    className="btn-primary small"
                    onClick={() => void handleAddTextDecal()}
                  >
                    Add Text Layer
                  </button>
                </div>
              </div>
            )}

            <div className="layer-list">
              {[...recipe.layers].reverse().map((layer) => {
                const isSelected = layer.id === selectedLayerId;
                return (
                  <div
                    key={layer.id}
                    className={`layer-item ${isSelected ? "selected" : ""}`}
                    onClick={() => setSelectedLayerId(layer.id)}
                  >
                    <div className="layer-main">
                      <span className="layer-name">{layer.name}</span>
                      <span className="layer-meta">
                        {layer.uv_zone}
                        {layer.mirror.enabled ? ` ↔ ${layer.mirror.target_zone ?? "mirror"}` : ""}
                        {layer.ai_assisted ? " · AI" : ""}
                      </span>
                    </div>
                    <div className="layer-actions" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        title="Duplicate Layer"
                        onClick={() => handleDuplicateLayer(layer.id)}
                      >
                        <Copy size={13} />
                      </button>
                      <button
                        type="button"
                        title="Move Up"
                        onClick={() => handleMoveLayerOrder(layer.id, 1)}
                      >
                        <ArrowUp size={13} />
                      </button>
                      <button
                        type="button"
                        title="Move Down"
                        onClick={() => handleMoveLayerOrder(layer.id, -1)}
                      >
                        <ArrowDown size={13} />
                      </button>
                      <button
                        type="button"
                        title="Toggle Visibility"
                        onClick={() =>
                          updateLayer(layer.id, (l) => ({ ...l, visible: !l.visible }))
                        }
                      >
                        {layer.visible ? <Eye size={13} /> : <EyeOff size={13} />}
                      </button>
                      <button
                        type="button"
                        title="Toggle Lock"
                        onClick={() =>
                          updateLayer(layer.id, (l) => ({ ...l, locked: !l.locked }))
                        }
                      >
                        {layer.locked ? <Lock size={13} /> : <Unlock size={13} />}
                      </button>
                      <button
                        type="button"
                        title="Delete Layer"
                        onClick={() => handleDeleteLayer(layer.id)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="panel-section">
            <div className="panel-title-row">
              <span className="panel-title">
                <BookmarkPlus size={15} /> Saved Presets ({savedPresets.length})
              </span>
            </div>
            <div className="btn-row">
              <input
                type="text"
                placeholder="Preset name..."
                value={presetSaveName}
                onChange={(e) => setPresetSaveName(e.target.value)}
              />
              <button
                type="button"
                className="btn-secondary small"
                style={{ whiteSpace: "nowrap" }}
                onClick={() => void handleSaveStudioPreset()}
              >
                Save
              </button>
            </div>
            {savedPresets.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                {savedPresets.map((preset) => (
                  <div
                    key={preset.id}
                    className="layer-item"
                    style={{ padding: "5px 7px" }}
                    onClick={() => void handleLoadStudioPreset(preset)}
                  >
                    {preset.thumbnailDataUrl && (
                      <img
                        src={preset.thumbnailDataUrl}
                        alt={preset.name}
                        style={{
                          width: "28px",
                          height: "28px",
                          borderRadius: "4px",
                          objectFit: "cover",
                          border: "1px solid var(--border)",
                          flexShrink: 0,
                        }}
                      />
                    )}
                    <div className="layer-main" style={{ flex: 1 }}>
                      <span className="layer-name">{preset.name}</span>
                      <span className="layer-meta">
                        {preset.vehicleId} · {preset.layerCount} layers
                      </span>
                    </div>
                    <div className="layer-actions" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        title="Delete Preset"
                        onClick={() => void handleDeleteStudioPreset(preset.id)}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>

        {/* Center Viewport: 2D UV Canvas & 3D Preview (supports .glb / .png / .json Drag & Drop) */}
        <main
          className={`viewport-area${isDragOverViewport ? " drag-over" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            if (!isDragOverViewport) setIsDragOverViewport(true);
          }}
          onDragLeave={(e) => {
            if (e.currentTarget === e.target) setIsDragOverViewport(false);
          }}
          onDrop={(e) => void handleViewportDrop(e)}
        >
          {isDragOverViewport && (
            <div className="drop-overlay-banner">
              Drop <strong>.glb</strong> (auto-extract UV2 + 3D), <strong>.png/.webp/.svg</strong> (add decal layer), or <strong>.json</strong> (UV zones)
            </div>
          )}
          <div className="viewport-toolbar">
            {uvHeatmapImg && (
              <label title="Blue=body shell, Pink=doors/small panels">
                <input
                  type="checkbox"
                  checked={showUvHeatmap}
                  onChange={(e) => setShowUvHeatmap(e.target.checked)}
                />
                UV Heatmap
              </label>
            )}
            <label>
              <input
                type="checkbox"
                checked={wireframe3d}
                onChange={(e) => setWireframe3d(e.target.checked)}
              />
              3D Wireframe
            </label>
            <label title="Inspect cutout mask: white=decal, black=in-game paint">
              <input
                type="checkbox"
                checked={maskPreview}
                onChange={(e) => setMaskPreview(e.target.checked)}
              />
              Mask Preview
            </label>
            <label title="3D body paint clearcoat / metallic / matte preset">
              3D Finish
              <select
                value={paintFinish}
                onChange={(e) => setPaintFinish(e.target.value as PaintFinishPreset)}
              >
                {(
                  Object.entries(PAINT_FINISH_PRESETS) as Array<
                    [PaintFinishPreset, { label: string }]
                  >
                ).map(([k, cfg]) => (
                  <option key={k} value={k}>
                    {cfg.label}
                  </option>
                ))}
              </select>
            </label>
            {exportStatus && <span className="export-status-pill">{exportStatus}</span>}
          </div>

          <div className={`viewport-grid mode-${viewMode}`}>
            {(viewMode === "split" || viewMode === "2d") && (
              <Canvas2DEditor
                recipe={recipe}
                imagesByAssetRef={imagesByRef}
                selectedLayerId={selectedLayerId}
                showUvOverlay={showUvOverlay}
                showBleedMargin={showBleedMargin}
                aspectLocked={aspectLocked}
                zones={customZones}
                uvWireframeImage={uvWireframeImg}
                uvWireframeOpacity={uvWireframeOpacity}
                showUvHeatmap={showUvHeatmap}
                uvHeatmapImage={uvHeatmapImg}
                panelClipMasks={panelClipMasks}
                maskPreview={maskPreview}
                maskCutoff={maskCutoff}
                onSelectLayer={setSelectedLayerId}
                onMoveLayer={(id, x, y, commit, coalesceKey) =>
                  updateLayer(
                    id,
                    (l) => ({
                      ...l,
                      transform: { ...l.transform, x, y },
                    }),
                    commit ? undefined : (coalesceKey ?? `drag-${id}`)
                  )
                }
                onTransformLayer={(id, patch, commit, coalesceKey) =>
                  updateLayer(
                    id,
                    (l) => ({
                      ...l,
                      transform: { ...l.transform, ...patch },
                    }),
                    commit ? undefined : (coalesceKey ?? `transform-${id}`)
                  )
                }
              />
            )}
            {(viewMode === "split" || viewMode === "3d") && (
              <Viewport3D
                sourceCanvas={preview3dCanvasRef.current}
                revision={textureRevision}
                wireframe={wireframe3d}
                paintFinish={paintFinish}
                zones={customZones}
                customGlbBytes={customGlbBytes}
                flipTextureY={customGlbBytes ? flipGlbUvY : true}
                projectionMode={glbProjectionMode}
                uvHeatmapImage={uvHeatmapImg}
                onSelectZoneFrom3D={handleSelectZoneFrom3D}
                onMeshInspect={setGlbInspectSummary}
                onMeshLoadError={(msg) => setExportStatus(`GLB load error: ${msg}`)}
              />
            )}
          </div>
        </main>

        {/* Right Sidebar: Layer Transform/Blend/Mirror Inspector & BYOK AI Panel */}
        <aside className="sidebar-right">
          {selectedLayer ? (
            <div className="panel-section">
              <div className="panel-title-row">
                <span className="panel-title">Layer Transform & Blend</span>
              </div>

              <div className="grid-2">
                <label className="field-label">
                  Layer Name
                  <input
                    type="text"
                    disabled={selectedLayer.locked}
                    value={selectedLayer.name}
                    onChange={(e) =>
                      updateLayer(
                        selectedLayer.id,
                        (l) => ({ ...l, name: e.target.value.slice(0, 100) || "Layer" }),
                        `name-${selectedLayer.id}`
                      )
                    }
                  />
                </label>
                <label className="field-label">
                  UV Zone
                  <select
                    value={selectedLayer.uv_zone}
                    disabled={selectedLayer.locked}
                    onChange={(e) =>
                      updateLayer(selectedLayer.id, (l) =>
                        moveLayerToZone(l, e.target.value as UvZone, customZones)
                      )
                    }
                  >
                    {Object.values(customZones).map((z) => {
                      const unmapped =
                        z.id !== "full_uv" &&
                        availableZoneIds &&
                        availableZoneIds.filter((id) => id !== "full_uv").length > 0 &&
                        !availableZoneIds.includes(z.id);
                      return (
                        <option key={z.id} value={z.id}>
                          {z.label} ({z.id}){unmapped ? " [no UV2]" : ""}
                        </option>
                      );
                    })}
                  </select>
                </label>
              </div>

              <div className="grid-2">
                <label className="field-label">
                  X ({selectedLayer.transform.x.toFixed(3)})
                  <div className="range-num-row">
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.005}
                      disabled={selectedLayer.locked}
                      value={selectedLayer.transform.x}
                      onChange={(e) =>
                        updateLayer(
                          selectedLayer.id,
                          (l) => ({
                            ...l,
                            transform: { ...l.transform, x: Number(e.target.value) },
                          }),
                          `x-${selectedLayer.id}`
                        )
                      }
                    />
                    <input
                      type="number"
                      className="num-input"
                      aria-label="X numeric"
                      min={0}
                      max={1}
                      step={0.005}
                      disabled={selectedLayer.locked}
                      value={Number(selectedLayer.transform.x.toFixed(3))}
                      onChange={(e) => {
                        const raw = e.target.value;
                        const v = raw === "" ? 0 : Number(raw);
                        if (Number.isFinite(v)) {
                          updateLayer(selectedLayer.id, (l) => ({
                            ...l,
                            transform: { ...l.transform, x: Math.min(1, Math.max(0, v)) },
                          }));
                        }
                      }}
                    />
                  </div>
                </label>
                <label className="field-label">
                  Y ({selectedLayer.transform.y.toFixed(3)})
                  <div className="range-num-row">
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.005}
                      disabled={selectedLayer.locked}
                      value={selectedLayer.transform.y}
                      onChange={(e) =>
                        updateLayer(selectedLayer.id, (l) => ({
                          ...l,
                          transform: { ...l.transform, y: Number(e.target.value) },
                        }))
                      }
                    />
                    <input
                      type="number"
                      className="num-input"
                      aria-label="Y numeric"
                      min={0}
                      max={1}
                      step={0.005}
                      disabled={selectedLayer.locked}
                      value={Number(selectedLayer.transform.y.toFixed(3))}
                      onChange={(e) => {
                        const raw = e.target.value;
                        const v = raw === "" ? 0 : Number(raw);
                        if (Number.isFinite(v)) {
                          updateLayer(selectedLayer.id, (l) => ({
                            ...l,
                            transform: { ...l.transform, y: Math.min(1, Math.max(0, v)) },
                          }));
                        }
                      }}
                    />
                  </div>
                </label>
              </div>
              <div className="panel-title-row" style={{ marginTop: "2px" }}>
                <span className="muted-note">Scale & Aspect</span>
                <button
                  type="button"
                  className={`btn-secondary small ${aspectLocked ? "active-pill" : ""}`}
                  aria-label="Lock aspect ratio"
                  onClick={() => setAspectLocked((v) => !v)}
                >
                  {aspectLocked ? <Lock size={11} /> : <Unlock size={11} />}
                  {aspectLocked ? "Aspect Locked" : "Aspect Free"}
                </button>
              </div>
              <div className="grid-2">
                <label className="field-label">
                  Scale X ({selectedLayer.transform.scale_x.toFixed(2)})
                  <div className="range-num-row">
                    <input
                      type="range"
                      min={0.02}
                      max={1}
                      step={0.01}
                      disabled={selectedLayer.locked}
                      value={selectedLayer.transform.scale_x}
                      onChange={(e) => {
                        const sx = Number(e.target.value);
                        updateLayer(selectedLayer.id, (l) => {
                          if (!aspectLocked) {
                            return { ...l, transform: { ...l.transform, scale_x: sx } };
                          }
                          const ratio = l.transform.scale_y / Math.max(0.01, l.transform.scale_x);
                          const sy = Number(Math.min(1, Math.max(0.02, sx * ratio)).toFixed(4));
                          return { ...l, transform: { ...l.transform, scale_x: sx, scale_y: sy } };
                        });
                      }}
                    />
                    <input
                      type="number"
                      className="num-input"
                      aria-label="Scale X numeric"
                      min={0.02}
                      max={1}
                      step={0.01}
                      disabled={selectedLayer.locked}
                      value={Number(selectedLayer.transform.scale_x.toFixed(3))}
                      onChange={(e) => {
                        const raw = e.target.value;
                        if (raw === "") return;
                        const v = Number(raw);
                        if (Number.isFinite(v)) {
                          const sx = Math.min(1, Math.max(0.02, v));
                          updateLayer(selectedLayer.id, (l) => {
                            if (!aspectLocked) {
                              return { ...l, transform: { ...l.transform, scale_x: sx } };
                            }
                            const ratio = l.transform.scale_y / Math.max(0.01, l.transform.scale_x);
                            const sy = Number(Math.min(1, Math.max(0.02, sx * ratio)).toFixed(4));
                            return { ...l, transform: { ...l.transform, scale_x: sx, scale_y: sy } };
                          });
                        }
                      }}
                    />
                  </div>
                </label>
                <label className="field-label">
                  Scale Y ({selectedLayer.transform.scale_y.toFixed(2)})
                  <div className="range-num-row">
                    <input
                      type="range"
                      min={0.02}
                      max={1}
                      step={0.01}
                      disabled={selectedLayer.locked}
                      value={selectedLayer.transform.scale_y}
                      onChange={(e) => {
                        const sy = Number(e.target.value);
                        updateLayer(selectedLayer.id, (l) => {
                          if (!aspectLocked) {
                            return { ...l, transform: { ...l.transform, scale_y: sy } };
                          }
                          const ratio = l.transform.scale_x / Math.max(0.01, l.transform.scale_y);
                          const sx = Number(Math.min(1, Math.max(0.02, sy * ratio)).toFixed(4));
                          return { ...l, transform: { ...l.transform, scale_x: sx, scale_y: sy } };
                        });
                      }}
                    />
                    <input
                      type="number"
                      className="num-input"
                      aria-label="Scale Y numeric"
                      min={0.02}
                      max={1}
                      step={0.01}
                      disabled={selectedLayer.locked}
                      value={Number(selectedLayer.transform.scale_y.toFixed(3))}
                      onChange={(e) => {
                        const raw = e.target.value;
                        if (raw === "") return;
                        const v = Number(raw);
                        if (Number.isFinite(v)) {
                          const sy = Math.min(1, Math.max(0.02, v));
                          updateLayer(selectedLayer.id, (l) => {
                            if (!aspectLocked) {
                              return { ...l, transform: { ...l.transform, scale_y: sy } };
                            }
                            const ratio = l.transform.scale_x / Math.max(0.01, l.transform.scale_y);
                            const sx = Number(Math.min(1, Math.max(0.02, sy * ratio)).toFixed(4));
                            return { ...l, transform: { ...l.transform, scale_x: sx, scale_y: sy } };
                          });
                        }
                      }}
                    />
                  </div>
                </label>
              </div>

              <div className="grid-2">
                <label className="field-label">
                  Rotation ({selectedLayer.transform.rotation_deg}°)
                  <div className="range-num-row">
                    <input
                      type="range"
                      min={-180}
                      max={180}
                      step={1}
                      disabled={selectedLayer.locked}
                      value={selectedLayer.transform.rotation_deg}
                      onChange={(e) =>
                        updateLayer(selectedLayer.id, (l) => ({
                          ...l,
                          transform: { ...l.transform, rotation_deg: Number(e.target.value) },
                        }))
                      }
                    />
                    <input
                      type="number"
                      className="num-input"
                      aria-label="Rotation numeric"
                      min={-180}
                      max={180}
                      step={1}
                      disabled={selectedLayer.locked}
                      value={selectedLayer.transform.rotation_deg}
                      onChange={(e) => {
                        const raw = e.target.value;
                        const v = raw === "" ? 0 : Number(raw);
                        if (Number.isFinite(v)) {
                          updateLayer(selectedLayer.id, (l) => ({
                            ...l,
                            transform: {
                              ...l.transform,
                              rotation_deg: Math.min(180, Math.max(-180, Math.round(v))),
                            },
                          }));
                        }
                      }}
                    />
                  </div>
                </label>
                <label className="field-label">
                  Opacity ({Math.round(selectedLayer.blend.opacity * 100)}%)
                  <div className="range-num-row">
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.02}
                      disabled={selectedLayer.locked}
                      value={selectedLayer.blend.opacity}
                      onChange={(e) =>
                        updateLayer(selectedLayer.id, (l) => ({
                          ...l,
                          blend: { ...l.blend, opacity: Number(e.target.value) },
                        }))
                      }
                    />
                    <input
                      type="number"
                      className="num-input"
                      aria-label="Opacity percent numeric"
                      min={0}
                      max={100}
                      step={1}
                      disabled={selectedLayer.locked}
                      value={Math.round(selectedLayer.blend.opacity * 100)}
                      onChange={(e) => {
                        const raw = e.target.value;
                        const pct = raw === "" ? 0 : Number(raw);
                        if (Number.isFinite(pct)) {
                          updateLayer(selectedLayer.id, (l) => ({
                            ...l,
                            blend: {
                              ...l.blend,
                              opacity: Number((Math.min(100, Math.max(0, pct)) / 100).toFixed(2)),
                            },
                          }));
                        }
                      }}
                    />
                  </div>
                </label>
              </div>

              <label className="field-label">
                Blend Mode
                <select
                  value={selectedLayer.blend.mode}
                  disabled={selectedLayer.locked}
                  onChange={(e) =>
                    updateLayer(selectedLayer.id, (l) => ({
                      ...l,
                      blend: { ...l.blend, mode: e.target.value as BlendMode },
                    }))
                  }
                >
                  {BLEND_MODES.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </label>

              <div className="btn-row" style={{ flexWrap: "wrap" }}>
                <button
                  type="button"
                  className={`btn-secondary small ${selectedLayer.transform.flip_x ? "active-pill" : ""}`}
                  disabled={selectedLayer.locked}
                  onClick={() =>
                    updateLayer(selectedLayer.id, (l) => ({
                      ...l,
                      transform: { ...l.transform, flip_x: !l.transform.flip_x },
                    }))
                  }
                >
                  <FlipHorizontal2 size={12} /> Flip H
                </button>
                <button
                  type="button"
                  className={`btn-secondary small ${selectedLayer.transform.flip_y ? "active-pill" : ""}`}
                  disabled={selectedLayer.locked}
                  onClick={() =>
                    updateLayer(selectedLayer.id, (l) => ({
                      ...l,
                      transform: { ...l.transform, flip_y: !l.transform.flip_y },
                    }))
                  }
                >
                  <FlipVertical2 size={12} /> Flip V
                </button>
                <button
                  type="button"
                  className="btn-secondary small"
                  disabled={selectedLayer.locked}
                  onClick={() =>
                    updateLayer(selectedLayer.id, (l) => {
                      const z = customZones[l.uv_zone] ?? customZones.full_uv;
                      return {
                        ...l,
                        transform: {
                          ...l.transform,
                          x: Number((z.x + z.width / 2).toFixed(4)),
                          y: Number((z.y + z.height / 2).toFixed(4)),
                        },
                      };
                    })
                  }
                >
                  Center
                </button>
                <button
                  type="button"
                  className="btn-secondary small"
                  disabled={selectedLayer.locked}
                  onClick={() =>
                    updateLayer(selectedLayer.id, (l) => {
                      const z = customZones[l.uv_zone] ?? customZones.full_uv;
                      const asp = l.asset_ref
                        ? getCanvasImageAspect(imagesByRef.get(l.asset_ref))
                        : undefined;
                      const fit = fitTransformInZone(z, asp, 0.85);
                      return {
                        ...l,
                        transform: { ...l.transform, ...fit },
                      };
                    })
                  }
                >
                  Fit Zone
                </button>
                <button
                  type="button"
                  className="btn-secondary small"
                  disabled={selectedLayer.locked}
                  onClick={() =>
                    updateLayer(selectedLayer.id, (l) => ({
                      ...l,
                      uv_zone: "full_uv",
                      transform: {
                        ...l.transform,
                        x: 0.5,
                        y: 0.5,
                        scale_x: 1,
                        scale_y: 1,
                        rotation_deg: 0,
                      },
                    }))
                  }
                >
                  Full 1:1
                </button>
              </div>

              <div className="mirror-box" style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                <label className="checkbox-inline">
                  <input
                    type="checkbox"
                    disabled={selectedLayer.locked || selectedLayer.uv_zone === "full_uv"}
                    checked={Boolean(selectedLayer.clip_to_zone)}
                    onChange={(e) =>
                      updateLayer(selectedLayer.id, (l) => ({
                        ...l,
                        clip_to_zone: e.target.checked,
                      }))
                    }
                  />
                  <Scissors size={14} /> Clip Layer to Panel ({selectedLayer.uv_zone})
                </label>
                <label className="checkbox-inline">
                  <input
                    type="checkbox"
                    disabled={selectedLayer.locked}
                    checked={selectedLayer.mirror.enabled}
                    onChange={(e) =>
                      updateLayer(selectedLayer.id, (l) => ({
                        ...l,
                        mirror: {
                          ...l.mirror,
                          enabled: e.target.checked,
                          target_zone: l.mirror.target_zone ?? getSymmetricPartnerZone(l.uv_zone),
                        },
                      }))
                    }
                  />
                  <FlipHorizontal2 size={14} /> Mirror UV Symmetry (
                  {selectedLayer.uv_zone} ↔{" "}
                  {selectedLayer.mirror.target_zone ??
                    getSymmetricPartnerZone(selectedLayer.uv_zone)}
                  )
                </label>
              </div>

              {selectedLayer.ai_assisted && (
                <div className="provenance-badge">
                  AI-Assisted · {selectedLayer.provider_id} ·{" "}
                  <code>{selectedLayer.asset_sha256?.slice(0, 18)}...</code>
                </div>
              )}
            </div>
          ) : (
            <div className="panel-section">
              <p className="muted-note">Select a layer on the canvas or list to edit properties.</p>
            </div>
          )}

          <ByokPanel
            onApplyAiAsset={handleApplyAiAsset}
            onReplaceSelectedAsset={
              selectedLayer?.asset_ref
                ? async (newBytes: Uint8Array) => {
                    const ref = selectedLayer.asset_ref!;
                    const img = await bytesToHtmlImage(newBytes, "image/png");
                    setAssetsBytes((prev) => {
                      const next = new Map(prev);
                      next.set(ref, newBytes);
                      return next;
                    });
                    setImagesByRef((prev) => {
                      const next = new Map(prev);
                      next.set(ref, img);
                      return next;
                    });
                    setExportStatus(`Removed background on '${selectedLayer.name}'.`);
                  }
                : undefined
            }
            activeZone={customZones[selectedLayer?.uv_zone ?? "hood"]}
            bleedMargin={recipe.canvas.bleed_margin}
            selectedAssetBytes={
              selectedLayer?.asset_ref ? assetsBytes.get(selectedLayer.asset_ref) : undefined
            }
          />

          <ImporterBridgePanel
            supportedRunners={runners}
            onBuildExportZip={async (opts) => (await buildPackagesFromCurrentState(opts)).exportPackageZip}
            bakeResolutionSize={resolutionSize}
            activeVehicleId={vehicleId}
            defaultTargetHash={activeTargetHash || undefined}
            defaultTargetStore={activeTargetStore || undefined}
            defaultMaskHash={activeMaskHash || undefined}
            defaultMaskStore={activeMaskStore || undefined}
            hashCandidates={
              localVehicles.find((v) => v.id === activeLocalVehicleId)?.hashCandidates
            }
          />
        </aside>
      </div>

      <TemplateGalleryModal
        open={galleryOpen}
        onClose={() => setGalleryOpen(false)}
        vehicles={localVehicles}
        activeVehicleId={activeLocalVehicleId}
        onSelectVehicle={(v) => {
          const found = localVehicles.find((item) => item.id === v.id);
          if (found) void loadLocalVehiclePreset(found);
        }}
        onDownloadTemplatePng={async (v, sz) => {
          const found = localVehicles.find((item) => item.id === v.id) ?? v;
          await handleDownloadGfxTemplate(found, sz, "png");
        }}
        onDownloadTemplateSvg={async (v, sz) => {
          const found = localVehicles.find((item) => item.id === v.id) ?? v;
          await handleDownloadGfxTemplate(found, sz, "svg");
        }}
        onDownloadLayeredZip={async (v, sz) => {
          const found = localVehicles.find((item) => item.id === v.id) ?? v;
          await handleDownloadGfxTemplate(found, sz, "zip");
        }}
      />
    </div>
  );
};
