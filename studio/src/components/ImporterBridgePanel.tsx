import React, { useState } from "react";
import { HardDriveDownload, Play, RefreshCw, RotateCcw, ShieldCheck } from "lucide-react";
import type { RunnerKind } from "../../../core/schema/types.js";
import type { ImportResult, RevertResult } from "../../../importer/service.js";

interface ImporterBridgePanelProps {
  supportedRunners: RunnerKind[];
  onBuildExportZip: () => Promise<Uint8Array>;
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

export const ImporterBridgePanel: React.FC<ImporterBridgePanelProps> = ({
  supportedRunners,
  onBuildExportZip,
}) => {
  const [bridgeUrl, setBridgeUrl] = useState("http://127.0.0.1:47832");
  const [runner, setRunner] = useState<RunnerKind>(supportedRunners[0] ?? "vodka");
  const [modsRoot, setModsRoot] = useState("./mock_mods/vodka");
  const [strictRegistry, setStrictRegistry] = useState(false);
  const [includeDds, setIncludeDds] = useState(true);
  const [connected, setConnected] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [lastBackupMetaPath, setLastBackupMetaPath] = useState<string | null>(null);
  const [targetHash, setTargetHash] = useState("");
  const [lastVicerpfModName, setLastVicerpfModName] = useState<string | null>(null);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [statusOk, setStatusOk] = useState<boolean>(true);

  const checkBridge = async () => {
    setBusy(true);
    try {
      const resp = await fetch(`${bridgeUrl.replace(/\/+$/, "")}/health`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = (await resp.json()) as { ok?: boolean; supportedBuild?: string };
      setConnected(Boolean(data.ok));
      setStatusOk(true);
      setStatusText(`Bridge ready (build ${data.supportedBuild ?? "1.0.2.1"})`);
    } catch {
      setConnected(false);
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
      const resp = await fetch(`${bridgeUrl.replace(/\/+$/, "")}/api/import`, {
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
      const resp = await fetch(`${bridgeUrl.replace(/\/+$/, "")}/api/revert`, {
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
    setStatusText(`Packing & installing via vicerpf (--layer ${runner})...`);
    try {
      const zipBytes = await onBuildExportZip();
      const exportZipBase64 = uint8ToBase64(zipBytes);
      const resp = await fetch(`${bridgeUrl.replace(/\/+$/, "")}/api/vicerpf-install`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          runner,
          targetHash: targetHash.trim(),
          exportZipBase64,
        }),
      });
      const result = (await resp.json()) as {
        ok?: boolean;
        modName?: string;
        targetHash?: string;
        layer?: string;
        error?: string;
      };
      setConnected(true);
      if (!resp.ok || result.error) {
        setStatusOk(false);
        setStatusText(result.error ?? `HTTP ${resp.status}`);
        return;
      }
      setLastVicerpfModName(result.modName ?? null);
      setStatusOk(true);
      setStatusText(
        `Installed '${result.modName}' (${result.targetHash}) to ${result.layer} mods!`
      );
    } catch (err) {
      setConnected(false);
      setStatusOk(false);
      setStatusText(err instanceof Error ? `${err.message} (run: npm run bridge)` : String(err));
    } finally {
      setBusy(false);
    }
  };

  const runVicerpfUninstall = async () => {
    if (!lastVicerpfModName) return;
    setBusy(true);
    setStatusText(`Uninstalling '${lastVicerpfModName}' from ${runner}...`);
    try {
      const resp = await fetch(`${bridgeUrl.replace(/\/+$/, "")}/api/vicerpf-uninstall`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ runner, modName: lastVicerpfModName }),
      });
      const result = (await resp.json()) as { ok?: boolean; error?: string };
      setConnected(true);
      if (!resp.ok || result.error) {
        setStatusOk(false);
        setStatusText(result.error ?? `HTTP ${resp.status}`);
        return;
      }
      setStatusOk(true);
      setStatusText(`Uninstalled '${lastVicerpfModName}' from ${runner} mods.`);
      setLastVicerpfModName(null);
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
              <ShieldCheck size={12} /> Connected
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
        Runner Mods Folder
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

      <label className="field-label" style={{ marginTop: "6px" }}>
        vicerpf Target Texture Hash (16 hex, optional)
        <input
          type="text"
          placeholder="auto (sultan/elegy/akane) or 16-hex"
          value={targetHash}
          onChange={(e) => setTargetHash(e.target.value)}
        />
      </label>

      <div className="btn-row" style={{ flexWrap: "wrap" }}>
        <button
          type="button"
          className="btn-primary small"
          disabled={busy}
          onClick={runVicerpfInstall}
        >
          <HardDriveDownload size={12} /> Install to {runner.toUpperCase()} (vicerpf)
        </button>
        {lastVicerpfModName && (
          <button
            type="button"
            className="btn-danger-ghost small"
            disabled={busy}
            onClick={runVicerpfUninstall}
          >
            <RotateCcw size={12} /> Uninstall {lastVicerpfModName}
          </button>
        )}
      </div>

      {statusText && (
        <div className={statusOk ? "status-ok" : "status-err"}>{statusText}</div>
      )}
    </div>
  );
};
