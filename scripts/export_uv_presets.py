#!/usr/bin/env python3
"""Exports lightweight, Rockstar-asset-free 2D UV presets (uv_zones.json + wireframe.png + heatmap.png)
from studio/public/local_vehicles/ into studio/public/uv_presets/ for hosted web deployments."""

from __future__ import annotations

import json
import shutil
from pathlib import Path


def main() -> int:
    repo_root = Path(__file__).resolve().parent.parent
    src_root = repo_root / "studio" / "public" / "local_vehicles"
    dst_root = repo_root / "studio" / "public" / "uv_presets"

    src_index = src_root / "index.json"
    if not src_index.is_file():
        raise FileNotFoundError(f"Missing source index: {src_index}")

    if dst_root.exists():
        shutil.rmtree(dst_root)
    dst_root.mkdir(parents=True, exist_ok=True)

    entries = json.loads(src_index.read_text(encoding="utf-8"))
    out_entries: list[dict] = []

    for entry in entries:
        vid = str(entry.get("id") or "").strip()
        if not vid:
            continue
        v_src = src_root / vid
        v_dst = dst_root / vid
        v_dst.mkdir(parents=True, exist_ok=True)

        out_item: dict = {
            "id": vid,
            "label": entry.get("label", vid),
            "category": entry.get("category", "Other"),
        }
        if "uvPanels" in entry:
            out_item["uvPanels"] = entry["uvPanels"]
        if "projection_mode" in entry:
            out_item["projection_mode"] = entry["projection_mode"]
        for key in ("defaultTargetHash", "defaultTargetStore", "defaultMaskHash", "defaultMaskStore", "hashCandidates"):
            if key in entry and entry[key]:
                out_item[key] = entry[key]

        for fname, field in (
            ("uv_zones.json", "uv_zones"),
            ("wireframe.png", "wireframe"),
            ("heatmap.png", "heatmap"),
        ):
            src_f = v_src / fname
            if src_f.is_file():
                shutil.copy2(src_f, v_dst / fname)
                out_item[field] = f"/uv_presets/{vid}/{fname}"

        out_entries.append(out_item)

    (dst_root / "index.json").write_text(
        json.dumps(out_entries, indent=2) + "\n",
        encoding="utf-8",
    )
    print(f"Exported {len(out_entries)} lightweight UV presets to {dst_root}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
