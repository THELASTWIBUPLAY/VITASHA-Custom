import React, { useCallback, useEffect, useState } from "react";
import { Download, HardDriveDownload, Play, Radio, RefreshCw, RotateCcw, ShieldCheck, Square, Trash2 } from "lucide-react";
import type { RunnerKind } from "../../../core/schema/types.js";
import type { ImportResult, RevertResult } from "../../../importer/service.js";

interface InstalledVicerpfMod {
  name: string;
  order?: number;
  files?: number;
  version?: string;
  build?: string;
}

export interface StockHashCandidate {
  id: string;
  label: string;
  targetHash: string;
  targetStore?: string;
  maskHash?: string;
  maskStore?: string;
  width?: number;
  height?: number;
  score?: number;
  kind?: string;
}

interface ImporterBridgePanelProps {
  supportedRunners: RunnerKind[];
  onBuildExportZip: () => Promise<Uint8Array>;
  activeVehicleId?: string;
  defaultTargetHash?: string;
  defaultTargetStore?: string;
  defaultMaskHash?: string;
  defaultMaskStore?: string;
  hashCandidates?: StockHashCandidate[];
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

function downloadBase64Zip(base64: string, fileName: string) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: "application/zip" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const ImporterBridgePanel: React.FC<ImporterBridgePanelProps> = ({
  supportedRunners,
  onBuildExportZip,
  activeVehicleId,
  defaultTargetHash,
  defaultTargetStore,
  defaultMaskHash,
  defaultMaskStore,
  hashCandidates = [],
}) => {
  const [bridgeUrl, setBridgeUrl] = useState("http://127.0.0.1:47832");
  const [runner, setRunner] = useState<RunnerKind>(supportedRunners[0] ?? "vodka");
  const [modsRoot, setModsRoot] = useState("./mock_mods/vodka");
  const [strictRegistry, setStrictRegistry] = useState(false);
  const [includeDds, setIncludeDds] = useState(true);
  const [connected, setConnected] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [lastBackupMetaPath, setLastBackupMetaPath] = useState<string | null>(null);
  const [selectedCandidateId, setSelectedCandidateId] = useState("");
  const [targetHash, setTargetHash] = useState("");
  const [targetStore, setTargetStore] = useState("");
  const [maskHash, setMaskHash] = useState("");
  const [maskStore, setMaskStore] = useState("");
  const [customModName, setCustomModName] = useState("");
  const [installedMods, setInstalledMods] = useState<InstalledVicerpfMod[]>([]);
  const [modConflictCount, setModConflictCount] = useState(0);
  const [bridgeVicerpfLabel, setBridgeVicerpfLabel] = useState<string>("");
  const [deployMode, setDeployMode] = useState<"replace" | "standalone">("replace");
  const [standaloneLabel, setStandaloneLabel] = useState("");
  const [liveActive, setLiveActive] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [statusOk, setStatusOk] = useState<boolean>(true);

  const effectiveTargetHash = targetHash.trim().toLowerCase() || defaultTargetHash || "";
  const effectiveTargetStore = targetStore.trim() || defaultTargetStore || "";
  const effectiveMaskHash = maskHash.trim().toLowerCase() || defaultMaskHash || "";
  const effectiveMaskStore = maskStore.trim() || defaultMaskStore || "";

  const fetchBridgeJson = useCallback(
    async (reqPath: string, init?: RequestInit, baseOverride?: string) => {
      const cleanBase = (baseOverride ?? bridgeUrl).replace(/\/+$/, "");
      try {
        return await fetch(`${cleanBase}${reqPath}`, init);
      } catch (err) {
        const canUseDevProxy =
          typeof window !== "undefined" &&
          (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1") &&
          cleanBase !== "/bridge-proxy";
        if (!canUseDevProxy) throw err;
        const proxyResp = await fetch(`/bridge-proxy${reqPath}`, init);
        if (proxyResp.ok) setBridgeUrl("/bridge-proxy");
        return proxyResp;
      }
    },
    [bridgeUrl]
  );

  const refreshInstalledMods = useCallback(
    async (baseUrl = bridgeUrl, targetRunner = runner) => {
      try {
        const res = await fetchBridgeJson(
          `/api/vicerpf-mods?runner=${encodeURIComponent(targetRunner)}`,
          undefined,
          baseUrl
        );
        if (!res.ok) return;
        const data = (await res.json()) as {
          mods?: InstalledVicerpfMod[];
          conflicts?: unknown[];
        };
        if (Array.isArray(data.mods)) {
          setInstalledMods(
            data.mods.filter((m) => typeof m?.name === "string" && m.name.length > 0)
          );
        }
        setModConflictCount(Array.isArray(data.conflicts) ? data.conflicts.length : 0);
      } catch {
        // Ignore if offline
      }
    },
    [bridgeUrl, runner, fetchBridgeJson]
  );

  useEffect(() => {
    setSelectedCandidateId("");
    setTargetHash("");
    setTargetStore("");
    setMaskHash("");
    setMaskStore("");
  }, [activeVehicleId, defaultTargetHash, defaultTargetStore, defaultMaskHash, defaultMaskStore]);

  const checkBridge = async () => {
    setBusy(true);
    try {
      const resp = await fetchBridgeJson("/health");
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = (await resp.json()) as {
        ok?: boolean;
        supportedBuild?: string;
        vicerpfExe?: string;
      };
      setConnected(Boolean(data.ok));
      const vMatch = data.vicerpfExe?.match(/vicerpf-v?([0-9.]+)/i);
      const vTag = vMatch ? `vicerpf v${vMatch[1]}` : data.vicerpfExe ? "vicerpf ready" : "";
      setBridgeVicerpfLabel(vTag);
      setStatusOk(true);
      setStatusText(
        `Bridge ready (build ${data.supportedBuild ?? "1.0.2.1"}${vTag ? ` · ${vTag}` : ""})`
      );
      try {
        const liveRes = await fetchBridgeJson("/api/vicerpf-live-status");
        if (liveRes.ok) {
          const liveData = (await liveRes.json()) as { active?: boolean };
          setLiveActive(Boolean(liveData.active));
        }
      } catch {
        // ignore live status check failure
      }
      await refreshInstalledMods();
    } catch {
      setConnected(false);
      setBridgeVicerpfLabel("");
      setStatusOk(false);
      setStatusText("Bridge offline. Start locally with: npm run bridge");
    } finally {
      setBusy(false);
    }
  };

  const runBridgeImport = async (dryRun: boolean) => {
    setBusy(true);
    setStatusText(dryRun ? "Running pre-flight dry-run..." : "Snapshotting backup & staging...");
    try {
      const zipBytes = await onBuildExportZip();
      const exportZipBase64 = uint8ToBase64(zipBytes);
      const resp = await fetchBridgeJson("/api/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          runner,
          modsRoot,
          dryRun,
          strictRegistry,
          includeDds,
          exportZipBase64,
        }),
      });
      const result = (await resp.json()) as ImportResult & { error?: string };
      setConnected(true);

      if (result.error) {
        setStatusOk(false);
        setStatusText(result.error);
        return;
      }

      if (result.status === "rejected") {
        setStatusOk(false);
        setStatusText(
          `Rejected: ${result.preflight.errors.map((e) => `${e.code}: ${e.message}`).join("; ")}`
        );
        return;
      }

      setStatusOk(true);
      if (result.status === "dry_run_ok") {
        setStatusText(
          `Dry-Run OK (${result.operations.length} ops planned for ${result.runner}, zero writes).`
        );
      } else {
        setLastBackupMetaPath(result.backupMetaPath);
        setStatusText(
          `Applied to ${result.runner} (${result.operations.length} files). Snapshot saved.`
        );
      }
    } catch (err) {
      setConnected(false);
      setStatusOk(false);
      setStatusText(
        err instanceof Error ? `${err.message} (run: npm run bridge)` : String(err)
      );
    } finally {
      setBusy(false);
    }
  };

  const runBridgeRevert = async () => {
    setBusy(true);
    try {
      const targetPath = lastBackupMetaPath || modsRoot;
      const resp = await fetchBridgeJson("/api/revert", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetPath }),
      });
      const result = (await resp.json()) as RevertResult & { error?: string };
      setConnected(true);
      if (result.error || result.status === "rejected") {
        setStatusOk(false);
        setStatusText(
          result.error ?? result.errors.map((e) => `${e.code}: ${e.message}`).join("; ")
        );
        return;
      }
      setLastBackupMetaPath(null);
      setStatusOk(true);
      setStatusText(
        `Reverted! Restored ${result.restoredCount} file(s), removed ${result.removedCount} file(s).`
      );
    } catch (err) {
      setConnected(false);
      setStatusOk(false);
      setStatusText(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const runVicerpfInstall = async () => {
    setBusy(true);
    setStatusText(
      deployMode === "standalone"
        ? `Packing standalone slot & XML patch via vicerpf (--layer ${runner})...`
        : `Packing & installing via vicerpf (--layer ${runner})...`
    );
    try {
      const zipBytes = await onBuildExportZip();
      const exportZipBase64 = uint8ToBase64(zipBytes);
      const resp = await fetchBridgeJson("/api/vicerpf-install", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          runner,
          deployMode,
          displayName: standaloneLabel.trim() || undefined,
          targetHash: deployMode === "standalone" ? targetHash.trim().toLowerCase() || undefined : effectiveTargetHash,
          targetStore: effectiveTargetStore || undefined,
          maskHash: deployMode === "standalone" ? maskHash.trim().toLowerCase() || undefined : effectiveMaskHash,
          maskStore: effectiveMaskStore || undefined,
          modName: customModName.trim() || undefined,
          exportZipBase64,
        }),
      });
      const result = (await resp.json()) as {
        ok?: boolean;
        modName?: string;
        deployMode?: string;
        targetHash?: string;
        targetStore?: string;
        maskHash?: string;
        labelHash32?: string;
        layer?: string;
        error?: string;
      };
      setConnected(true);
      if (!resp.ok || result.error) {
        setStatusOk(false);
        setStatusText(result.error ?? `HTTP ${resp.status}`);
        return;
      }
      setStatusOk(true);
      setStatusText(
        `${result.deployMode === "standalone" ? "Standalone Slot Installed" : "Installed"} '${result.modName}' (${result.targetHash} -> ${result.targetStore}${
          result.maskHash ? ` + mask ${result.maskHash}` : ""
        }) to ${result.layer} mods!`
      );
      await refreshInstalledMods();
    } catch (err) {
      setConnected(false);
      setStatusOk(false);
      setStatusText(err instanceof Error ? `${err.message} (run: npm run bridge)` : String(err));
    } finally {
      setBusy(false);
    }
  };

  const runVicerpfStandaloneCheck = async () => {
    setBusy(true);
    setStatusText("Checking standalone slot XML + loose .ttpf with vicerpf mod check...");
    try {
      const zipBytes = await onBuildExportZip();
      const exportZipBase64 = uint8ToBase64(zipBytes);
      const resp = await fetchBridgeJson("/api/vicerpf-standalone-check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          displayName: standaloneLabel.trim() || undefined,
          targetHash: targetHash.trim().toLowerCase() || undefined,
          maskHash: maskHash.trim().toLowerCase() || undefined,
          modName: customModName.trim() || undefined,
          exportZipBase64,
        }),
      });
      const result = (await resp.json()) as {
        ok?: boolean;
        targetHash?: string;
        labelHash32?: string;
        checkOutput?: string;
        error?: string;
      };
      setConnected(true);
      if (!resp.ok || result.error) {
        setStatusOk(false);
        setStatusText(result.error ?? `HTTP ${resp.status}`);
        return;
      }
      setStatusOk(true);
      setStatusText(
        `Standalone mod check OK (${result.targetHash}, label ${result.labelHash32}): ${result.checkOutput ?? "0 errors"}`
      );
    } catch (err) {
      setConnected(false);
      setStatusOk(false);
      setStatusText(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const runVicerpfLiveToggle = async () => {
    setBusy(true);
    try {
      if (liveActive) {
        const resp = await fetchBridgeJson("/api/vicerpf-live-stop", { method: "POST" });
        const result = (await resp.json()) as { ok?: boolean; error?: string };
        setConnected(true);
        if (!resp.ok || result.error) {
          setStatusOk(false);
          setStatusText(result.error ?? `HTTP ${resp.status}`);
          return;
        }
        setLiveActive(false);
        setStatusOk(true);
        setStatusText("Stopped vicerpf mod live watcher.");
      } else {
        setStatusText(`Starting vicerpf mod live (${runner})...`);
        const zipBytes = await onBuildExportZip();
        const exportZipBase64 = uint8ToBase64(zipBytes);
        const resp = await fetchBridgeJson("/api/vicerpf-live-start", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            runner,
            modsRoot: modsRoot.trim() || undefined,
            targetHash: effectiveTargetHash,
            targetStore: effectiveTargetStore || undefined,
            maskHash: effectiveMaskHash,
            maskStore: effectiveMaskStore || undefined,
            modName: customModName.trim() || undefined,
            exportZipBase64,
          }),
        });
        const result = (await resp.json()) as {
          ok?: boolean;
          targetHash?: string;
          targetStore?: string;
          error?: string;
        };
        setConnected(true);
        if (!resp.ok || result.error) {
          setStatusOk(false);
          setStatusText(result.error ?? `HTTP ${resp.status}`);
          return;
        }
        setLiveActive(true);
        setStatusOk(true);
        setStatusText(`Live Watch active for ${result.targetHash} (${result.targetStore}).`);
      }
    } catch (err) {
      setConnected(false);
      setStatusOk(false);
      setStatusText(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const runVicerpfLivePush = async () => {
    setBusy(true);
    setStatusText("Pushing updated PNG to vicerpf mod live...");
    try {
      const zipBytes = await onBuildExportZip();
      const exportZipBase64 = uint8ToBase64(zipBytes);
      const resp = await fetchBridgeJson("/api/vicerpf-live-push", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetHash: effectiveTargetHash,
          targetStore: effectiveTargetStore || undefined,
          exportZipBase64,
        }),
      });
      const result = (await resp.json()) as { ok?: boolean; pushedHash?: string; error?: string };
      setConnected(true);
      if (!resp.ok || result.error) {
        setStatusOk(false);
        setStatusText(result.error ?? `HTTP ${resp.status}`);
        return;
      }
      setStatusOk(true);
      setStatusText(`Pushed live texture update (${result.pushedHash}) to watched .ttpf!`);
    } catch (err) {
      setConnected(false);
      setStatusOk(false);
      setStatusText(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const runVicerpfExportZip = async () => {
    setBusy(true);
    setStatusText("Packing shareable vicerpf mod .zip...");
    try {
      const zipBytes = await onBuildExportZip();
      const exportZipBase64 = uint8ToBase64(zipBytes);
      const resp = await fetchBridgeJson("/api/vicerpf-export-zip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          deployMode,
          displayName: standaloneLabel.trim() || undefined,
          targetHash: deployMode === "standalone" ? targetHash.trim().toLowerCase() || undefined : effectiveTargetHash,
          targetStore: effectiveTargetStore || undefined,
          maskHash: deployMode === "standalone" ? maskHash.trim().toLowerCase() || undefined : effectiveMaskHash,
          maskStore: effectiveMaskStore || undefined,
          modName: customModName.trim() || undefined,
          exportZipBase64,
        }),
      });
      const result = (await resp.json()) as {
        ok?: boolean;
        fileName?: string;
        zipBase64?: string;
        targetHash?: string;
        error?: string;
      };
      setConnected(true);
      if (!resp.ok || result.error || !result.zipBase64) {
        setStatusOk(false);
        setStatusText(result.error ?? `HTTP ${resp.status}`);
        return;
      }
      downloadBase64Zip(result.zipBase64, result.fileName ?? "vitasha-mod.zip");
      setStatusOk(true);
      setStatusText(`Downloaded shareable vicerpf mod '${result.fileName}' (${result.targetHash})!`);
    } catch (err) {
      setConnected(false);
      setStatusOk(false);
      setStatusText(err instanceof Error ? `${err.message} (run: npm run bridge)` : String(err));
    } finally {
      setBusy(false);
    }
  };

  const runVicerpfUninstallMod = async (modName: string) => {
    setBusy(true);
    setStatusText(`Uninstalling '${modName}' from ${runner}...`);
    try {
      const resp = await fetchBridgeJson("/api/vicerpf-uninstall", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ runner, modName }),
      });
      const result = (await resp.json()) as { ok?: boolean; error?: string };
      setConnected(true);
      if (!resp.ok || result.error) {
        setStatusOk(false);
        setStatusText(result.error ?? `HTTP ${resp.status}`);
        return;
      }
      setStatusOk(true);
      setStatusText(`Uninstalled '${modName}' from ${runner} mods.`);
      await refreshInstalledMods();
    } catch (err) {
      setConnected(false);
      setStatusOk(false);
      setStatusText(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel-section">
      <div className="panel-title-row">
        <span className="panel-title">
          <HardDriveDownload size={15} /> Local Importer Bridge
        </span>
        <span className={connected ? "badge-safe" : "muted-note"}>
          {connected ? (
            <>
              <ShieldCheck size={12} /> Connected{bridgeVicerpfLabel ? ` · ${bridgeVicerpfLabel}` : ""}
            </>
          ) : (
            "127.0.0.1"
          )}
        </span>
      </div>

      <div className="grid-2">
        <label className="field-label">
          Runner
          <select
            value={runner}
            onChange={(e) => {
              const r = e.target.value as RunnerKind;
              setRunner(r);
              if (modsRoot.includes("mock_mods/")) {
                setModsRoot(`./mock_mods/${r}`);
              }
              void refreshInstalledMods(bridgeUrl, r);
            }}
          >
            <option value="vodka">VODKA</option>
            <option value="larp">larp</option>
          </select>
        </label>
        <label className="field-label">
          Bridge URL
          <input
            type="text"
            value={bridgeUrl}
            onChange={(e) => setBridgeUrl(e.target.value)}
          />
        </label>
      </div>

      <label className="field-label">
        Runner Mods Folder (Mock/Stage)
        <input
          type="text"
          value={modsRoot}
          onChange={(e) => setModsRoot(e.target.value)}
        />
      </label>

      <div className="checkbox-row">
        <label style={{ fontSize: "11px" }}>
          <input
            type="checkbox"
            checked={strictRegistry}
            onChange={(e) => setStrictRegistry(e.target.checked)}
          />
          Strict Registry
        </label>
        <label style={{ fontSize: "11px" }}>
          <input
            type="checkbox"
            checked={includeDds}
            onChange={(e) => setIncludeDds(e.target.checked)}
          />
          Include .dds
        </label>
      </div>

      <div className="btn-row" style={{ flexWrap: "wrap" }}>
        <button type="button" className="btn-secondary small" disabled={busy} onClick={checkBridge}>
          <RefreshCw size={12} /> Ping
        </button>
        <button
          type="button"
          className="btn-secondary small"
          disabled={busy}
          onClick={() => runBridgeImport(true)}
        >
          <Play size={12} /> Dry-Run
        </button>
        <button
          type="button"
          className="btn-primary small"
          disabled={busy}
          onClick={() => runBridgeImport(false)}
        >
          Apply
        </button>
        <button
          type="button"
          className="btn-danger-ghost small"
          disabled={busy}
          onClick={runBridgeRevert}
        >
          <RotateCcw size={12} /> 1-Click Revert
        </button>
      </div>

      <hr className="divider" />

      <label className="field-label">
        Deploy Mode
        <select
          value={deployMode}
          onChange={(e) => setDeployMode(e.target.value as "replace" | "standalone")}
        >
          <option value="replace">Replace Stock Livery (Fast .ttpf)</option>
          <option value="standalone">Standalone Slot (Experimental · packs.rpf)</option>
        </select>
      </label>

      {deployMode === "standalone" && (
        <label className="field-label">
          In-Game Livery Display Name (global.json)
          <input
            type="text"
            placeholder="e.g. Ibuki Itasha"
            value={standaloneLabel}
            onChange={(e) => setStandaloneLabel(e.target.value)}
          />
        </label>
      )}

      {deployMode === "replace" && hashCandidates.length > 0 && (
        <label className="field-label">
          Stock Livery Hash Slot ({hashCandidates.length} matched)
          <select
            value={selectedCandidateId}
            onChange={(e) => {
              const cid = e.target.value;
              setSelectedCandidateId(cid);
              if (!cid) {
                setTargetHash("");
                setTargetStore("");
                setMaskHash("");
                setMaskStore("");
                return;
              }
              const cand = hashCandidates.find((c) => c.id === cid);
              if (cand) {
                setTargetHash(cand.targetHash);
                setTargetStore(cand.targetStore ?? "");
                setMaskHash(cand.maskHash ?? "");
                setMaskStore(cand.maskStore ?? "");
              }
            }}
          >
            <option value="">
              Auto Default ({defaultTargetHash ? `${defaultTargetHash.slice(0, 8)}…` : "none"})
            </option>
            {hashCandidates.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
      )}

      <div className="grid-2">
        <label className="field-label">
          Target Diffuse Hash
          <input
            type="text"
            placeholder={defaultTargetHash ? `auto: ${defaultTargetHash}` : "16-hex hash"}
            value={targetHash}
            onChange={(e) => setTargetHash(e.target.value)}
          />
        </label>
        <label className="field-label">
          Companion Mask Hash
          <input
            type="text"
            placeholder={defaultMaskHash ? `auto: ${defaultMaskHash}` : "optional 16-hex"}
            value={maskHash}
            onChange={(e) => setMaskHash(e.target.value)}
          />
        </label>
      </div>

      <label className="field-label">
        vicerpf Mod Package Name (optional)
        <input
          type="text"
          placeholder={`vitasha-${(activeVehicleId || "custom").toLowerCase()}`}
          value={customModName}
          onChange={(e) => setCustomModName(e.target.value)}
        />
      </label>

      <div className="btn-row" style={{ flexWrap: "wrap" }}>
        <button
          type="button"
          className="btn-primary small"
          disabled={busy}
          onClick={runVicerpfInstall}
        >
          <HardDriveDownload size={12} />{" "}
          {deployMode === "standalone"
            ? `Install Slot to ${runner.toUpperCase()}`
            : `Install to ${runner.toUpperCase()}`}
        </button>
        <button
          type="button"
          className="btn-secondary small"
          disabled={busy}
          onClick={runVicerpfExportZip}
        >
          <Download size={12} /> Export Mod .zip
        </button>
        {deployMode === "standalone" && (
          <button
            type="button"
            className="btn-secondary small"
            disabled={busy}
            onClick={runVicerpfStandaloneCheck}
          >
            <ShieldCheck size={12} /> Check XML Slot
          </button>
        )}
        <button
          type="button"
          className={liveActive ? "btn-danger-ghost small" : "btn-secondary small"}
          disabled={busy}
          onClick={runVicerpfLiveToggle}
          title="Watch a temporary mod folder via vicerpf mod live for instant texture hot-writes"
        >
          {liveActive ? <Square size={12} /> : <Radio size={12} />}{" "}
          {liveActive ? "Stop Live" : "Start Live"}
        </button>
        {liveActive && (
          <button
            type="button"
            className="btn-primary small"
            disabled={busy}
            onClick={runVicerpfLivePush}
          >
            Push Live
          </button>
        )}
      </div>

      {installedMods.length > 0 && (
        <div className="mask-box" style={{ marginTop: "6px" }}>
          <div className="panel-title-row">
            <span className="muted-note">
              Installed {runner.toUpperCase()} Mods ({installedMods.length})
              {modConflictCount > 0 ? ` · ${modConflictCount} overlap` : ""}
            </span>
            <button
              type="button"
              className="btn-secondary small"
              disabled={busy}
              onClick={() => void refreshInstalledMods()}
            >
              <RefreshCw size={11} />
            </button>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
            {installedMods.map((m) => (
              <div
                key={m.name}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "6px",
                  fontSize: "11px",
                }}
              >
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  <code>{m.name}</code> ({m.files ?? 1}f)
                </span>
                <button
                  type="button"
                  className="btn-danger-ghost small"
                  disabled={busy}
                  title={`Uninstall ${m.name}`}
                  onClick={() => void runVicerpfUninstallMod(m.name)}
                >
                  <Trash2 size={11} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {statusText && (
        <div className={statusOk ? "status-ok" : "status-err"}>{statusText}</div>
      )}
    </div>
  );
};
