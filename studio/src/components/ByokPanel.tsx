import React, { useEffect, useMemo, useState } from "react";
import { KeyRound, ShieldCheck, Sparkles, Trash2, AlertTriangle, Upload } from "lucide-react";
import {
  ByokKeyStore,
  createByokAdapter,
  maskApiKey,
  type ByokConnectionTestResult,
  type ByokOperation,
  type ByokProviderId,
  type ByokResult,
} from "../../../core/byok/index.js";
import { parsePngHeader } from "../../../core/schema/png.js";
import { encodeRgbaPng } from "../../../core/schema/pngEncoder.js";
import { generateZoneMaskPng } from "../engine/uvMask.js";
import type { UvZoneRect } from "../engine/uvZones.js";

interface ByokPanelProps {
  onApplyAiAsset: (
    result: ByokResult,
    operation: ByokOperation,
    maskAsset?: { ref: string; bytes: Uint8Array }
  ) => void;
  onReplaceSelectedAsset?: (newBytes: Uint8Array) => Promise<void> | void;
  activeZone: UvZoneRect;
  bleedMargin: number;
  selectedAssetBytes?: Uint8Array;
}

async function floodFillRemoveOuterBackground(
  pngBytes: Uint8Array,
  tolerance = 24
): Promise<Uint8Array> {
  const copy = new Uint8Array(pngBytes.byteLength);
  copy.set(pngBytes);
  const blob = new Blob([copy], { type: "image/png" });
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = url;
    });
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D context unavailable");
    ctx.drawImage(img, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    const d = imgData.data;

    // Sample corner (0,0) as reference outer background color
    const bgR = d[0] ?? 0;
    const bgG = d[1] ?? 0;
    const bgB = d[2] ?? 0;
    const isBg = (idx: number) => {
      const a = d[idx + 3] ?? 0;
      if (a <= 10) return true;
      return (
        Math.abs((d[idx] ?? 0) - bgR) <= tolerance &&
        Math.abs((d[idx + 1] ?? 0) - bgG) <= tolerance &&
        Math.abs((d[idx + 2] ?? 0) - bgB) <= tolerance
      );
    };

    const visited = new Uint8Array(w * h);
    const queue = new Int32Array(w * h);
    let head = 0;
    let tail = 0;
    const push = (x: number, y: number) => {
      const pos = y * w + x;
      if (visited[pos]) return;
      if (!isBg(pos * 4)) return;
      visited[pos] = 1;
      queue[tail++] = pos;
    };

    for (let x = 0; x < w; x++) {
      push(x, 0);
      push(x, h - 1);
    }
    for (let y = 0; y < h; y++) {
      push(0, y);
      push(w - 1, y);
    }

    while (head < tail) {
      const pos = queue[head++]!;
      const x = pos % w;
      const y = (pos - x) / w;
      if (x > 0) push(x - 1, y);
      if (x + 1 < w) push(x + 1, y);
      if (y > 0) push(x, y - 1);
      if (y + 1 < h) push(x, y + 1);
    }

    for (let i = 0; i < w * h; i++) {
      if (visited[i]) {
        d[i * 4 + 3] = 0;
      }
    }
    ctx.putImageData(imgData, 0, 0);
    const outBlob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG encode failed"))), "image/png")
    );
    return new Uint8Array(await outBlob.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}

const PROVIDERS: Array<{ id: ByokProviderId; label: string }> = [
  { id: "mock-local", label: "Mock Local Stub (Offline Test)" },
  { id: "openai-compatible", label: "OpenAI-Compatible (Direct BYOK)" },
  { id: "stability-compatible", label: "Stability-Compatible (Direct BYOK)" },
];

const OPERATIONS: Array<{ id: ByokOperation; label: string }> = [
  { id: "remove_background", label: "Background Removal" },
  { id: "upscale", label: "Upscale 2x" },
  { id: "color_match", label: "Color Matching" },
  { id: "inpaint_outpaint", label: "UV Mask Inpaint / Outpaint" },
];

function buildFallbackSamplePng(): Uint8Array {
  const rgba = new Uint8Array(128 * 128 * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = 244;
    rgba[i + 1] = 114;
    rgba[i + 2] = 182;
    rgba[i + 3] = 255;
  }
  return encodeRgbaPng(128, 128, rgba);
}

export const ByokPanel: React.FC<ByokPanelProps> = ({
  onApplyAiAsset,
  onReplaceSelectedAsset,
  activeZone,
  bleedMargin,
  selectedAssetBytes,
}) => {
  const keyStore = useMemo(() => new ByokKeyStore(window.localStorage), []);

  const [bgTolerance, setBgTolerance] = useState(24);

  const [providerId, setProviderId] = useState<ByokProviderId>("mock-local");
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [endpointUrl, setEndpointUrl] = useState("");
  const [modelName, setModelName] = useState("");
  const [operation, setOperation] = useState<ByokOperation>("remove_background");
  const [prompt, setPrompt] = useState("clean itasha decal edge");
  const [targetHexColor, setTargetHexColor] = useState("#38bdf8");
  const [maskMode, setMaskMode] = useState<"auto" | "upload">("auto");
  const [uploadedMask, setUploadedMask] = useState<{ ref: string; bytes: Uint8Array } | null>(null);
  const [costConfirmed, setCostConfirmed] = useState(false);
  const [connResult, setConnResult] = useState<ByokConnectionTestResult | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const adapter = useMemo(() => createByokAdapter(providerId), [providerId]);

  useEffect(() => {
    const saved = keyStore.loadKey(providerId);
    setApiKeyInput(saved?.apiKey ?? "");
    setEndpointUrl(saved?.endpointUrl ?? "");
    setModelName(saved?.model ?? "");
    setConnResult(null);
    setCostConfirmed(false);
  }, [providerId, keyStore]);

  useEffect(() => {
    setCostConfirmed(false);
  }, [operation]);

  const fallbackPng = useMemo(() => buildFallbackSamplePng(), []);
  const activeSourcePng = selectedAssetBytes ?? fallbackPng;

  const autoMask = useMemo(() => {
    const bytes = generateZoneMaskPng(activeZone, bleedMargin, 256);
    return {
      ref: `assets/uv_mask_${activeZone.id}.png`,
      bytes,
    };
  }, [activeZone, bleedMargin]);

  const effectiveMask = useMemo(() => {
    if (operation !== "inpaint_outpaint") return null;
    if (maskMode === "upload" && uploadedMask) return uploadedMask;
    return autoMask;
  }, [operation, maskMode, uploadedMask, autoMask]);

  const maskPreviewUrl = useMemo(() => {
    if (!effectiveMask) return null;
    const copy = new Uint8Array(effectiveMask.bytes.byteLength);
    copy.set(effectiveMask.bytes);
    return URL.createObjectURL(new Blob([copy], { type: "image/png" }));
  }, [effectiveMask]);

  useEffect(() => {
    return () => {
      if (maskPreviewUrl) URL.revokeObjectURL(maskPreviewUrl);
    };
  }, [maskPreviewUrl]);

  const costEstimate = useMemo(() => {
    return adapter.estimateCost({
      operation,
      sourceImagePng: activeSourcePng,
      maskImagePng: effectiveMask?.bytes,
      prompt,
      targetHexColor,
    });
  }, [adapter, operation, activeSourcePng, effectiveMask, prompt, targetHexColor]);

  const handleSaveLocalKey = () => {
    if (!apiKeyInput.trim()) {
      setStatusMessage("Enter an API key before saving locally.");
      return;
    }
    keyStore.saveKey({
      providerId,
      apiKey: apiKeyInput.trim(),
      endpointUrl: endpointUrl.trim() || undefined,
      model: modelName.trim() || undefined,
    });
    setStatusMessage(`Saved locally in browser storage (${maskApiKey(apiKeyInput)}).`);
  };

  const handleClearKey = () => {
    keyStore.clearKey(providerId);
    setApiKeyInput("");
    setModelName("");
    setConnResult(null);
    setCostConfirmed(false);
    setStatusMessage("Cleared local API key.");
  };

  const handleUploadMask = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const hdr = parsePngHeader(bytes);
      const safeName = file.name.replace(/[^a-zA-Z0-9_.-]/g, "_");
      setUploadedMask({
        ref: `assets/uv_mask_${Date.now()}_${safeName}`,
        bytes,
      });
      setMaskMode("upload");
      setStatusMessage(`Loaded custom UV mask '${file.name}' (${hdr.width}x${hdr.height}).`);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const handleTestConnection = async () => {
    setBusy(true);
    setStatusMessage(null);
    try {
      const res = await adapter.testConnection({
        providerId,
        apiKey: apiKeyInput,
        endpointUrl: endpointUrl.trim() || undefined,
        model: modelName.trim() || undefined,
      });
      setConnResult(res);
    } finally {
      setBusy(false);
    }
  };

  const handleRunOperation = async () => {
    if (adapter.requiresApiKey && !costConfirmed) {
      setStatusMessage("Confirm the remote BYOK cost notice before sending the request.");
      return;
    }
    setBusy(true);
    setStatusMessage(null);
    try {
      const res = await adapter.execute(
        {
          operation,
          sourceImagePng: activeSourcePng,
          maskImagePng: effectiveMask?.bytes,
          maskRef: effectiveMask?.ref,
          prompt,
          targetHexColor,
          upscaleFactor: 2,
        },
        {
          providerId,
          apiKey: apiKeyInput,
          endpointUrl: endpointUrl.trim() || undefined,
          model: modelName.trim() || undefined,
        }
      );
      onApplyAiAsset(res, operation, effectiveMask ?? undefined);
      setStatusMessage(
        `Generated ${res.width}x${res.height} PNG (${res.metadata.asset_sha256.slice(0, 18)}...)`
      );
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel-section">
      <div className="panel-title-row">
        <span className="panel-title">
          <KeyRound size={15} /> BYOK AI Local Vault
        </span>
        <span className="badge-safe">
          <ShieldCheck size={12} /> Local-Only Key
        </span>
      </div>

      <p className="muted-note">
        API keys stay strictly in browser <code>localStorage</code> and are never uploaded to a studio server or exported into <code>.g6decal</code>.
      </p>

      {selectedAssetBytes && onReplaceSelectedAsset && (
        <div className="mask-box" style={{ marginBottom: "8px" }}>
          <div className="panel-title-row">
            <span className="muted-note">Offline Local BG Remover (Free)</span>
          </div>
          <label className="field-label" style={{ marginTop: "4px" }}>
            Edge Tolerance ({bgTolerance})
            <input
              type="range"
              min={5}
              max={64}
              step={1}
              value={bgTolerance}
              onChange={(e) => setBgTolerance(Number(e.target.value))}
            />
          </label>
          <button
            type="button"
            className="btn-secondary small full-width"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setStatusMessage(null);
              try {
                const cleaned = await floodFillRemoveOuterBackground(selectedAssetBytes, bgTolerance);
                await onReplaceSelectedAsset(cleaned);
                setStatusMessage(`Removed outer background (tolerance ${bgTolerance}).`);
              } catch (err) {
                setStatusMessage(err instanceof Error ? err.message : String(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            <Sparkles size={12} /> Remove Outer Background (Selected Layer)
          </button>
        </div>
      )}

      <label className="field-label">
        Provider
        <select
          value={providerId}
          onChange={(e) => setProviderId(e.target.value as ByokProviderId)}
        >
          {PROVIDERS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </label>

      {adapter.requiresApiKey && (
        <>
          <label className="field-label">
            API Key ({maskApiKey(apiKeyInput)})
            <input
              type="password"
              value={apiKeyInput}
              placeholder="sk-..."
              autoComplete="off"
              onChange={(e) => setApiKeyInput(e.target.value)}
            />
          </label>
          <div className="grid-2">
            <label className="field-label">
              Endpoint URL (optional)
              <input
                type="text"
                value={endpointUrl}
                placeholder="https://api.openai.com/v1"
                onChange={(e) => setEndpointUrl(e.target.value)}
              />
            </label>
            <label className="field-label">
              Model (optional)
              <input
                type="text"
                value={modelName}
                placeholder="gpt-image-1"
                onChange={(e) => setModelName(e.target.value)}
              />
            </label>
          </div>
        </>
      )}

      <div className="btn-row">
        {adapter.requiresApiKey && (
          <button type="button" className="btn-secondary" onClick={handleSaveLocalKey}>
            Save Local
          </button>
        )}
        <button type="button" className="btn-secondary" disabled={busy} onClick={handleTestConnection}>
          Test Connection
        </button>
        <button type="button" className="btn-danger-ghost" onClick={handleClearKey} title="Clear Key">
          <Trash2 size={14} /> Clear
        </button>
      </div>

      {connResult && (
        <div className={connResult.ok ? "status-ok" : "status-err"}>
          {connResult.message} ({connResult.maskedKey})
        </div>
      )}

      <hr className="divider" />

      <label className="field-label">
        AI Operation
        <select
          value={operation}
          onChange={(e) => setOperation(e.target.value as ByokOperation)}
        >
          {OPERATIONS.map((op) => (
            <option key={op.id} value={op.id}>
              {op.label}
            </option>
          ))}
        </select>
      </label>

      {operation === "inpaint_outpaint" && (
        <div className="mask-box">
          <div className="panel-title-row">
            <span className="muted-note">
              UV Mask ({maskMode === "auto" ? activeZone.id : "custom"})
            </span>
            <div className="btn-row">
              <button
                type="button"
                className={`btn-secondary small ${maskMode === "auto" ? "active-pill" : ""}`}
                onClick={() => setMaskMode("auto")}
              >
                Auto Zone
              </button>
              <label className="btn-secondary small file-btn">
                <Upload size={11} /> Mask PNG
                <input type="file" accept=".png,image/png" onChange={handleUploadMask} />
              </label>
            </div>
          </div>
          {maskPreviewUrl && (
            <div className="mask-preview-row">
              <img src={maskPreviewUrl} alt="UV Mask Preview" className="mask-thumb" />
              <span className="muted-note">
                <code>{effectiveMask?.ref}</code>
              </span>
            </div>
          )}
        </div>
      )}

      <label className="field-label">
        Prompt / Guidance
        <input
          type="text"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
        />
      </label>
      <div className="btn-row" style={{ flexWrap: "wrap", gap: "4px", marginBottom: "6px" }}>
        {[
          "anime itasha character clean lineart",
          "racing sponsor decals vector",
          "cyberpunk flames halftone stripe",
        ].map((preset) => (
          <button
            key={preset}
            type="button"
            className="btn-secondary small"
            onClick={() => setPrompt(preset)}
          >
            {preset.split(" ").slice(0, 2).join(" ")}
          </button>
        ))}
      </div>

      {operation === "color_match" && (
        <label className="field-label">
          Target Palette Color
          <input
            type="color"
            value={targetHexColor}
            onChange={(e) => setTargetHexColor(e.target.value)}
          />
        </label>
      )}

      <div
        className={`cost-banner ${
          costEstimate.warningLevel === "high"
            ? "cost-high"
            : costEstimate.warningLevel === "moderate"
              ? "cost-warn"
              : "cost-free"
        }`}
      >
        <AlertTriangle size={14} />
        <span>{costEstimate.summary}</span>
      </div>

      {adapter.requiresApiKey && (
        <label className="checkbox-inline" style={{ fontSize: "11px" }}>
          <input
            type="checkbox"
            checked={costConfirmed}
            onChange={(e) => setCostConfirmed(e.target.checked)}
          />
          Confirm direct API request (~${costEstimate.estimatedUsd.toFixed(2)} USD)
        </label>
      )}

      <button
        type="button"
        className="btn-primary full-width"
        disabled={busy || (adapter.requiresApiKey && !costConfirmed)}
        onClick={handleRunOperation}
      >
        <Sparkles size={14} /> {busy ? "Running..." : "Generate AI Layer Asset"}
      </button>

      {statusMessage && <div className="status-note">{statusMessage}</div>}
    </div>
  );
};
