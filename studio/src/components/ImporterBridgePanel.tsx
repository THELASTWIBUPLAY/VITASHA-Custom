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

interface InstalledVitashaPackage {
  folderName: string;
  displayName: string;
  vehicleId: string;
  targetHash: string;
  targetStore?: string;
  maskHash?: string | null;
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
  onBuildExportZip: (options?: { forceTransparentAlpha?: boolean }) => Promise<Uint8Array>;
  bakeResolutionSize?: number;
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
  bakeResolutionSize,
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
  const [vitashaPackages, setVitashaPackages] = useState<InstalledVitashaPackage[]>([]);
  const [modConflictCount, setModConflictCount] = useState(0);
  const [bridgeVicerpfLabel, setBridgeVicerpfLabel] = useState<string>("");
  const [liveActive, setLiveActive] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [statusOk, setStatusOk] = useState<boolean>(true);

  const hasExplicitTarget = Boolean(selectedCandidateId) || Boolean(targetHash.trim());
  const effectiveTargetHash = targetHash.trim().toLowerCase() || defaultTargetHash || "";
  const effectiveTargetStore = hasExplicitTarget
    ? targetStore.trim()
    : (targetStore.trim() || defaultTargetStore || "");
  const effectiveMaskHash = hasExplicitTarget
    ? maskHash.trim().toLowerCase()
    : (maskHash.trim().toLowerCase() || defaultMaskHash || "");
  const effectiveMaskStore = hasExplicitTarget
    ? maskStore.trim()
    : (maskStore.trim() || defaultMaskStore || "");

  const activeCandidate =
    hashCandidates.find((c) => c.id === selectedCandidateId) ??
    hashCandidates.find((c) => c.targetHash.toLowerCase() === effectiveTargetHash);
  const expectedWidth = activeCandidate?.width;
  const expectedHeight = activeCandidate?.height;
  const hasResolutionMismatch =
    Boolean(bakeResolutionSize && expectedWidth && expectedHeight) &&
    (bakeResolutionSize !== expectedWidth || bakeResolutionSize !== expectedHeight);

  const buildBridgeExportZipBase64 = useCallback(async () => {
    const zipBytes = await onBuildExportZip({ forceTransparentAlpha: !effectiveMaskHash });
    return uint8ToBase64(zipBytes);
  }, [onBuildExportZip, effectiveMaskHash]);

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

  const refreshVitashaPackages = useCallback(
    async (baseUrl = bridgeUrl, targetRunner = runner) => {
      try {
        const res = await fetchBridgeJson(
          `/api/vitasha-packages?runner=${encodeURIComponent(targetRunner)}`,
          undefined,
          baseUrl
        );
        if (!res.ok) return;
        const data = (await res.json()) as { packages?: InstalledVitashaPackage[] };
        if (Array.isArray(data.packages)) {
          setVitashaPackages(
            data.packages.filter((p) => typeof p?.folderName === "string" && p.folderName.length > 0)
          );
        }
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

  const checkBridge = useCallback(
    async (silentIfOffline = false) => {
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
        await Promise.all([refreshInstalledMods(), refreshVitashaPackages()]);
      } catch {
        setConnected(false);
        setBridgeVicerpfLabel("");
        if (!silentIfOffline) {
          setStatusOk(false);
          setStatusText("Bridge offline. Start locally with: npm run bridge");
        }
      } finally {
        setBusy(false);
      }
    },
    [fetchBridgeJson, refreshInstalledMods, refreshVitashaPackages]
  );

  useEffect(() => {
    void checkBridge(true);
    // Auto-check local bridge once on Studio mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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

  const runVitashaImport = async () => {
    if (hasResolutionMismatch && expectedWidth && expectedHeight) {
      setStatusOk(false);
      setStatusText(
        `Resolusi Bake (${bakeResolutionSize}×${bakeResolutionSize}) tidak cocok dengan target slot (${expectedWidth}×${expectedHeight}). Ubah Bake Resolution ke ${expectedWidth}×${expectedHeight} di panel kiri.`
      );
      return;
    }
    setBusy(true);
    setStatusText(`Importing into ${runner.toUpperCase()}/VITASHA/ (0 GB · Save-Safe)...`);
    try {
      const exportZipBase64 = await buildBridgeExportZipBase64();
      const resp = await fetchBridgeJson("/api/vitasha-install", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          runner,
          targetHash: effectiveTargetHash,
          targetStore: effectiveTargetStore || undefined,
          maskHash: effectiveMaskHash || undefined,
          maskStore: effectiveMaskStore || undefined,
          expectedWidth,
          expectedHeight,
          folderName: customModName.trim() || undefined,
          displayName: customModName.trim() || undefined,
          exportZipBase64,
        }),
      });
      const result = (await resp.json()) as {
        ok?: boolean;
        folderName?: string;
        targetHash?: string;
        maskHash?: string | null;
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
        `Imported '${result.folderName}' -> VITASHA/ (${result.targetHash}${
          result.maskHash ? ` + mask ${result.maskHash}` : ""
        }). Press F6 / LB+Down (F5 to Rescan) in-game!`
      );
      await refreshVitashaPackages();
    } catch (err) {
      setConnected(false);
      setStatusOk(false);
      setStatusText(err instanceof Error ? `${err.message} (run: npm run bridge)` : String(err));
    } finally {
      setBusy(false);
    }
  };

  const runVitashaRemove = async (folderName: string) => {
    setBusy(true);
    setStatusText(`Removing '${folderName}' from ${runner.toUpperCase()}/VITASHA/...`);
    try {
      const resp = await fetchBridgeJson("/api/vitasha-remove", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ runner, folderName }),
      });
      const result = (await resp.json()) as { ok?: boolean; error?: string };
      setConnected(true);
      if (!resp.ok || result.error) {
        setStatusOk(false);
        setStatusText(result.error ?? `HTTP ${resp.status}`);
        return;
      }
      setStatusOk(true);
      setStatusText(`Removed '${folderName}' from VITASHA/.`);
      await refreshVitashaPackages();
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
    setStatusText(`Packing & installing .ttpf via vicerpf (--layer ${runner})...`);
    try {
      const exportZipBase64 = await buildBridgeExportZipBase64();
      const resp = await fetchBridgeJson("/api/vicerpf-install", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          runner,
          targetHash: effectiveTargetHash,
          targetStore: effectiveTargetStore || undefined,
          maskHash: effectiveMaskHash || undefined,
          maskStore: effectiveMaskStore || undefined,
          modName: customModName.trim() || undefined,
          exportZipBase64,
        }),
      });
      const result = (await resp.json()) as {
        ok?: boolean;
        modName?: string;
        targetHash?: string;
        targetStore?: string;
        maskHash?: string;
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
        `Installed '${result.modName}' (${result.targetHash} -> ${result.targetStore}${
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
        const exportZipBase64 = await buildBridgeExportZipBase64();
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
      const exportZipBase64 = await buildBridgeExportZipBase64();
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
      const exportZipBase64 = await buildBridgeExportZipBase64();
      const resp = await fetchBridgeJson("/api/vicerpf-export-zip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetHash: effectiveTargetHash,
          targetStore: effectiveTargetStore || undefined,
          maskHash: effectiveMaskHash || undefined,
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
              void refreshVitashaPackages(bridgeUrl, r);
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
        <button type="button" className="btn-secondary small" disabled={busy} onClick={() => void checkBridge(false)}>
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

      <div className="panel-title-row">
        <span className="panel-title" style={{ fontSize: "12px" }}>
          <ShieldCheck size={13} /> Replace Stock Livery (0 GB · Save-Safe)
        </span>
      </div>

      {hashCandidates.length > 0 && (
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
            placeholder={
              hasExplicitTarget
                ? "none (Maskless RGBA)"
                : (defaultMaskHash ? `auto: ${defaultMaskHash}` : "optional 16-hex")
            }
            value={maskHash}
            onChange={(e) => setMaskHash(e.target.value)}
          />
        </label>
      </div>

      <div className="muted-note" style={{ fontSize: "10.5px", lineHeight: 1.35 }}>
        {effectiveMaskHash ? (
          <>Mode: <strong>Masked 2-Texture</strong> (diffuse + cutout mask)</>
        ) : (
          <>Mode: <strong>Maskless RGBA</strong> (alpha transparan dipertahankan agar cat mobil tetap terlihat)</>
        )}
        {expectedWidth && expectedHeight ? <> · Target: <code>{expectedWidth}×{expectedHeight}</code></> : null}
      </div>

      {hasResolutionMismatch && (
        <div className="status-err" style={{ fontSize: "11px" }}>
          Ukuran Bake ({bakeResolutionSize}×{bakeResolutionSize}) ≠ target slot ({expectedWidth}×{expectedHeight}). Ubah Bake Resolution di panel kiri!
        </div>
      )}

      <label className="field-label">
        Livery Package Name (optional)
        <input
          type="text"
          placeholder={`vitasha_${(activeVehicleId || "custom").toLowerCase()}`}
          value={customModName}
          onChange={(e) => setCustomModName(e.target.value)}
        />
      </label>

      <div className="btn-row" style={{ flexWrap: "wrap" }}>
        <button
          type="button"
          className="btn-primary small"
          disabled={busy}
          onClick={runVitashaImport}
          title="Stage directly to VODKA/VITASHA/ for 0 GB in-game RAM swap (zero RPF edits, safe for savedata)"
        >
          <ShieldCheck size={12} /> Import ke VITASHA (0 GB)
        </button>
        <button
          type="button"
          className="btn-secondary small"
          disabled={busy}
          onClick={runVicerpfExportZip}
        >
          <Download size={12} /> Export .zip
        </button>
        <button
          type="button"
          className="btn-secondary small"
          disabled={busy}
          onClick={runVicerpfInstall}
          title="Optional: pack and install via vicerpf (.ttpf mod)"
        >
          <HardDriveDownload size={12} /> Install via vicerpf
        </button>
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

      {vitashaPackages.length > 0 && (
        <div className="mask-box" style={{ marginTop: "6px" }}>
          <div className="panel-title-row">
            <span className="muted-note">
              VITASHA RAM Packages ({vitashaPackages.length}) · Safe for Savedata
            </span>
            <button
              type="button"
              className="btn-secondary small"
              disabled={busy}
              onClick={() => void refreshVitashaPackages()}
            >
              <RefreshCw size={11} />
            </button>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
            {vitashaPackages.map((p) => (
              <div
                key={p.folderName}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "6px",
                  fontSize: "11px",
                }}
              >
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  <code>{p.folderName}</code> ({p.vehicleId} · {p.targetHash.slice(0, 8)})
                </span>
                <button
                  type="button"
                  className="btn-danger-ghost small"
                  disabled={busy}
                  title={`Remove ${p.folderName}`}
                  onClick={() => void runVitashaRemove(p.folderName)}
                >
                  <Trash2 size={11} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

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
