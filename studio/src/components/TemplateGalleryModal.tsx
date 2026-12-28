import React, { useMemo, useState } from "react";
import { Download, Search, Sparkles, X } from "lucide-react";
import { PANEL_STYLES } from "../engine/uvTemplateExport.js";

export interface TemplateGalleryVehicle {
  id: string;
  label: string;
  category?: string;
  heatmap?: string;
  wireframe?: string;
  template_2048?: string;
  uv_zones?: string;
  glb?: string;
  defaultTargetHash?: string;
  defaultMaskHash?: string;
}

interface TemplateGalleryModalProps {
  open: boolean;
  onClose: () => void;
  vehicles: TemplateGalleryVehicle[];
  activeVehicleId: string;
  onSelectVehicle: (vehicle: TemplateGalleryVehicle) => void;
  onDownloadTemplatePng: (vehicle: TemplateGalleryVehicle, size: 2048 | 4096) => Promise<void>;
  onDownloadTemplateSvg?: (vehicle: TemplateGalleryVehicle, size: 2048 | 4096) => Promise<void>;
  onDownloadLayeredZip?: (vehicle: TemplateGalleryVehicle, size: 2048 | 4096) => Promise<void>;
}

const LEGEND_PANELS = [
  PANEL_STYLES.hood,
  PANEL_STYLES.roof,
  PANEL_STYLES.trunk,
  PANEL_STYLES.body_left,
  PANEL_STYLES.body_right,
  PANEL_STYLES.front_bumper,
  PANEL_STYLES.rear_bumper,
];

export const TemplateGalleryModal: React.FC<TemplateGalleryModalProps> = ({
  open,
  onClose,
  vehicles,
  activeVehicleId,
  onSelectVehicle,
  onDownloadTemplatePng,
  onDownloadTemplateSvg,
  onDownloadLayeredZip,
}) => {
  const [category, setCategory] = useState("All");
  const [query, setQuery] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const categories = useMemo(() => {
    const map = new Map<string, number>();
    for (const v of vehicles) {
      const c = v.category ?? "Other";
      map.set(c, (map.get(c) ?? 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [vehicles]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return vehicles.filter((v) => {
      if (category !== "All" && (v.category ?? "Other") !== category) return false;
      if (!q) return true;
      return (
        v.label.toLowerCase().includes(q) ||
        v.id.toLowerCase().includes(q) ||
        (v.category ?? "").toLowerCase().includes(q)
      );
    });
  }, [vehicles, category, query]);

  if (!open) return null;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="1:1 GFX UV Templates">
      <div className="modal-card">
        <div className="modal-header">
          <div>
            <h2 style={{ margin: 0, fontSize: "15px" }}>
              1:1 GFX UV Templates ({vehicles.length} Vehicles)
            </h2>
            <p className="muted-note" style={{ marginTop: "3px" }}>
              Download 2048×2048 or 4096×4096 color-coded transparent guide PNGs for Photoshop, Clip
              Studio Paint, GIMP, or ibisPaint. Arrows inside panels point toward <strong>FRONT</strong>.
            </p>
          </div>
          <button type="button" className="btn-secondary small" onClick={onClose} title="Close">
            <X size={15} /> Close
          </button>
        </div>

        <div className="legend-bar">
          {LEGEND_PANELS.map((p) => (
            <span key={p.id} className="legend-chip">
              <span className="legend-swatch" style={{ background: p.hex }} />
              {p.title}
            </span>
          ))}
        </div>

        <div className="modal-filters">
          <label className="field-label" style={{ minWidth: "170px" }}>
            Category
            <select value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="All">All ({vehicles.length})</option>
              {categories.map(([cat, cnt]) => (
                <option key={cat} value={cat}>
                  {cat} ({cnt})
                </option>
              ))}
            </select>
          </label>
          <label className="field-label" style={{ flex: 1 }}>
            Search Vehicle Template
            <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
              <Search size={13} color="#94a3b8" />
              <input
                type="text"
                placeholder="Search sultan, elegy, akane, coupe..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          </label>
        </div>

        <div className="template-grid">
          {vehicles.length === 0 && (
            <div className="template-card" style={{ gridColumn: "1 / -1" }}>
              <strong>Static Demo Mode (No Local Vehicles Indexed)</strong>
              <p className="muted-note" style={{ margin: "4px 0" }}>
                Game <code>.glb</code> models are excluded from Git for copyright compliance. Run{" "}
                Drop any converted <code>.glb</code> directly onto Studio (using prebuilt{" "}
                <code>vicerpf.exe convert</code> — no compiling needed), run{" "}
                <code>npm run extract-vehicles -- --vehicle sultan</code> locally for 1 car, or
                download the <strong>Reference Coupe</strong> layered guide pack below.
              </p>
              <div className="btn-row" style={{ flexWrap: "wrap", marginTop: "6px" }}>
                <button
                  type="button"
                  className="btn-primary small"
                  onClick={() =>
                    void onDownloadTemplatePng(
                      { id: "reference_coupe", label: "Synthetic Reference Coupe" },
                      2048
                    )
                  }
                >
                  <Download size={11} /> PNG 2048
                </button>
                {onDownloadTemplateSvg && (
                  <button
                    type="button"
                    className="btn-secondary small"
                    onClick={() =>
                      void onDownloadTemplateSvg(
                        { id: "reference_coupe", label: "Synthetic Reference Coupe" },
                        2048
                      )
                    }
                  >
                    SVG Vector
                  </button>
                )}
                {onDownloadLayeredZip && (
                  <button
                    type="button"
                    className="btn-secondary small"
                    onClick={() =>
                      void onDownloadLayeredZip(
                        { id: "reference_coupe", label: "Synthetic Reference Coupe" },
                        2048
                      )
                    }
                  >
                    Layered ZIP
                  </button>
                )}
              </div>
            </div>
          )}
          {filtered.map((v) => {
            const isActive = v.id === activeVehicleId;
            const previewSrc = v.template_2048 || v.heatmap || v.wireframe;
            const isBusy = busyId === v.id;
            return (
              <div key={v.id} className={`template-card ${isActive ? "active" : ""}`}>
                <div className="template-thumb-box">
                  {previewSrc ? (
                    <img src={previewSrc} alt={`${v.label} UV template`} loading="lazy" />
                  ) : (
                    <span className="muted-note">No preview</span>
                  )}
                </div>
                <div className="template-card-meta">
                  <strong className="layer-name" title={v.label}>
                    {v.label}
                  </strong>
                  <span className="layer-meta">
                    {v.category ?? "Other"}
                    {v.defaultTargetHash ? ` · Hash ${v.defaultTargetHash.slice(0, 8)}` : ""}
                  </span>
                </div>
                <div className="btn-row" style={{ flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="btn-secondary small"
                    onClick={() => {
                      onSelectVehicle(v);
                      onClose();
                    }}
                  >
                    <Sparkles size={11} /> Load 3D
                  </button>
                  <button
                    type="button"
                    className="btn-primary small"
                    disabled={isBusy}
                    onClick={async () => {
                      setBusyId(v.id);
                      try {
                        await onDownloadTemplatePng(v, 2048);
                      } finally {
                        setBusyId(null);
                      }
                    }}
                  >
                    <Download size={11} /> 2048
                  </button>
                  <button
                    type="button"
                    className="btn-secondary small"
                    disabled={isBusy}
                    onClick={async () => {
                      setBusyId(v.id);
                      try {
                        await onDownloadTemplatePng(v, 4096);
                      } finally {
                        setBusyId(null);
                      }
                    }}
                  >
                    4096
                  </button>
                  {onDownloadTemplateSvg && (
                    <button
                      type="button"
                      className="btn-secondary small"
                      disabled={isBusy}
                      title="Download layered vector SVG (opens with layer groups in Illustrator/Inkscape/Photopea)"
                      onClick={async () => {
                        setBusyId(v.id);
                        try {
                          await onDownloadTemplateSvg(v, 2048);
                        } finally {
                          setBusyId(null);
                        }
                      }}
                    >
                      SVG
                    </button>
                  )}
                  {onDownloadLayeredZip && (
                    <button
                      type="button"
                      className="btn-secondary small"
                      disabled={isBusy}
                      title="Download multi-layer PNG + vector SVG + README ZIP pack"
                      onClick={async () => {
                        setBusyId(v.id);
                        try {
                          await onDownloadLayeredZip(v, 2048);
                        } finally {
                          setBusyId(null);
                        }
                      }}
                    >
                      Layered ZIP
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
