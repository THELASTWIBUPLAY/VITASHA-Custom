import React, { useEffect, useMemo, useState } from "react";
import { KeyRound, ShieldCheck, Sparkles, Trash2, AlertTriangle } from "lucide-react";
import {
  ByokKeyStore,
  createByokAdapter,
  maskApiKey,
  type ByokConnectionTestResult,
  type ByokOperation,
  type ByokProviderId,
  type ByokResult,
} from "../../../core/byok/index.js";
import { encodeRgbaPng } from "../../../core/schema/pngEncoder.js";

interface ByokPanelProps {
  onApplyAiAsset: (result: ByokResult, operation: ByokOperation) => void;
  selectedAssetBytes?: Uint8Array;
  selectedMaskBytes?: Uint8Array;
  selectedMaskRef?: string;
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
  selectedAssetBytes,
  selectedMaskBytes,
  selectedMaskRef,
}) => {
  const keyStore = useMemo(() => new ByokKeyStore(window.localStorage), []);

  const [providerId, setProviderId] = useState<ByokProviderId>("mock-local");
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [endpointUrl, setEndpointUrl] = useState("");
  const [operation, setOperation] = useState<ByokOperation>("remove_background");
  const [prompt, setPrompt] = useState("clean itasha decal edge");
  const [targetHexColor, setTargetHexColor] = useState("#38bdf8");
  const [connResult, setConnResult] = useState<ByokConnectionTestResult | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const adapter = useMemo(() => createByokAdapter(providerId), [providerId]);

  useEffect(() => {
    const saved = keyStore.loadKey(providerId);
    setApiKeyInput(saved?.apiKey ?? "");
    setEndpointUrl(saved?.endpointUrl ?? "");
    setConnResult(null);
  }, [providerId, keyStore]);

  const fallbackPng = useMemo(() => buildFallbackSamplePng(), []);
  const activeSourcePng = selectedAssetBytes ?? fallbackPng;
  const activeMaskPng = selectedMaskBytes ?? fallbackPng;

  const costEstimate = useMemo(() => {
    return adapter.estimateCost({
      operation,
      sourceImagePng: activeSourcePng,
      maskImagePng: operation === "inpaint_outpaint" ? activeMaskPng : undefined,
      prompt,
      targetHexColor,
    });
  }, [adapter, operation, activeSourcePng, activeMaskPng, prompt, targetHexColor]);

  const handleSaveLocalKey = () => {
    if (!apiKeyInput.trim()) {
      setStatusMessage("Enter an API key before saving locally.");
      return;
    }
    keyStore.saveKey({
      providerId,
      apiKey: apiKeyInput.trim(),
      endpointUrl: endpointUrl.trim() || undefined,
    });
    setStatusMessage(`Saved locally in browser storage (${maskApiKey(apiKeyInput)}).`);
  };

  const handleClearKey = () => {
    keyStore.clearKey(providerId);
    setApiKeyInput("");
    setConnResult(null);
    setStatusMessage("Cleared local API key.");
  };

  const handleTestConnection = async () => {
    setBusy(true);
    setStatusMessage(null);
    try {
      const res = await adapter.testConnection({
        providerId,
        apiKey: apiKeyInput,
        endpointUrl: endpointUrl.trim() || undefined,
      });
      setConnResult(res);
    } finally {
      setBusy(false);
    }
  };

  const handleRunOperation = async () => {
    setBusy(true);
    setStatusMessage(null);
    try {
      const res = await adapter.execute(
        {
          operation,
          sourceImagePng: activeSourcePng,
          maskImagePng: operation === "inpaint_outpaint" ? activeMaskPng : undefined,
          maskRef: operation === "inpaint_outpaint" ? selectedMaskRef ?? "assets/uv_mask_auto.png" : undefined,
          prompt,
          targetHexColor,
          upscaleFactor: 2,
        },
        {
          providerId,
          apiKey: apiKeyInput,
          endpointUrl: endpointUrl.trim() || undefined,
        }
      );
      onApplyAiAsset(res, operation);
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
          <label className="field-label">
            Custom Endpoint URL (optional)
            <input
              type="text"
              value={endpointUrl}
              placeholder="https://api.openai.com/v1"
              onChange={(e) => setEndpointUrl(e.target.value)}
            />
          </label>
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

      <label className="field-label">
        Prompt / Guidance
        <input
          type="text"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
        />
      </label>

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

      <button
        type="button"
        className="btn-primary full-width"
        disabled={busy}
        onClick={handleRunOperation}
      >
        <Sparkles size={14} /> {busy ? "Running..." : "Generate AI Layer Asset"}
      </button>

      {statusMessage && <div className="status-note">{statusMessage}</div>}
    </div>
  );
};
