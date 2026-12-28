#!/usr/bin/env python3
"""Exports part_id -> (diff_hash, mask_hash, vehicle_id) across vehicle_metadata.rpf
into VODKA/VITASHA/part_hash_map.tsv for zero-save-mutation auto-matching in VITASHA.asi."""

from __future__ import annotations

import argparse
import os
import subprocess
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path

from extract_vehicles import resolve_vicerpf_exe


def rev16(h: str | None) -> str:
    clean = (h or "").lower().replace("0x", "").strip()
    if len(clean) != 16:
        return ""
    return "".join(reversed([clean[i : i + 2] for i in range(0, 16, 2)]))


def main() -> int:
    parser = argparse.ArgumentParser(description="Export all vehicle part_id -> texture hash pairs for VITASHA.asi")
    parser.add_argument(
        "--game",
        default=os.environ.get("GTA6_GAME_DIR", r"C:\Games\GTA6.Xbox.v1.0.2.1-CYBERLEEK"),
        help="Path to GTA VI game folder",
    )
    parser.add_argument("--vicerpf", default="", help="Optional explicit vicerpf.exe path")
    parser.add_argument(
        "--out",
        default=str(Path(os.environ.get("LOCALAPPDATA", "")) / "VODKA" / "VITASHA" / "part_hash_map.tsv"),
        help="Output TSV path",
    )
    args = parser.parse_args()

    vh = resolve_vicerpf_exe(args.vicerpf)
    meta_rpf = Path(args.game) / "packs.rpf" / "packs" / "base" / "data" / "vehicles" / "vehicle_metadata.rpf"
    if not meta_rpf.exists():
        raise FileNotFoundError(f"vehicle_metadata.rpf not found at {meta_rpf}")

    rows: list[str] = []
    with tempfile.TemporaryDirectory() as td:
        subprocess.run([vh, "convert", str(meta_rpf), "-r", "-o", td], check=False)
        for vi_path in sorted(Path(td).rglob("vehicleinfo.zmt.xml")):
            vid = vi_path.parent.name.lower()
            vs_path = vi_path.parent / "vehicleinfostr.zmt.xml"
            if not vs_path.is_file():
                continue
            try:
                vi = ET.parse(vi_path).getroot()
                vs = ET.parse(vs_path).getroot()
            except Exception:
                continue
            wraps: dict[str, str] = {}
            for w in vi.findall(".//Item[@type='_0x44CC9D8C']"):
                wname = (w.findtext("name") or "").strip().lower()
                inf_id = (w.findtext("data") or "").strip().lower()
                if wname and inf_id:
                    wraps[wname] = inf_id
            inf_hashes: dict[str, tuple[str, str]] = {}
            for item in vs.findall(".//Item[@type='_0xB07176AB']") + vs.findall(".//Item[@type='_0xD62C0436']"):
                nm = (item.findtext("name") or "").strip().lower()
                m0 = rev16(item.findtext("_0x8AA8268C"))
                d0 = rev16(item.findtext("_0x5985B36D"))
                if d0 and d0 != "0" * 16:
                    inf_hashes[nm] = (d0, m0 if (m0 and m0 != "0" * 16) else "")
            for p in vi.findall(".//Item[@type='_0x0CAEF606']"):
                slot = (p.findtext("slot") or "").strip().lower()
                if slot not in ("0x805d8f10", "0x46268fee"):
                    continue
                pname = (p.findtext("name") or "").strip().lower()
                fw = (p.findtext("_0x61E1E572/Item") or "").strip().lower()
                pair = inf_hashes.get(wraps.get(fw, ""))
                if pname and pair:
                    rows.append(f"{pname}\t{pair[0]}\t{pair[1]}\t{vid}")

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text("# part_id\tdiff_hash\tmask_hash\tvehicle_id\n" + "\n".join(rows) + "\n", encoding="utf-8")
    print(f"Wrote {len(rows)} part mappings -> {out_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
