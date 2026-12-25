#!/usr/bin/env python3
"""
VITASHA-Custom Local Vehicle & UV2 Livery Extractor

Builds studio/public/local_vehicles/ from a user's local GTA VI dump via vicerpf:
  1. Extracts & converts vehicle *_hi.zft models into UV2-patched model.glb (TEXCOORD_2 -> UV0)
  2. Renders 1024x1024 UV2 wireframe.png & heatmap.png overlays + uv_zones.json
  3. Optionally extracts & matches ttdb_vehicles_loose_*.ttpf textures against UV2 silhouettes
     to auto-map stock diffuse & companion mask 16-hex hashes into index.json

Zero proprietary assets are shipped with this script; output stays gitignored under studio/public/local_vehicles/.
Requires Python 3.10+, numpy, and Pillow (`pip install numpy pillow`), plus `vicerpf`.
"""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
import glob
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, ImageDraw

KNOWN_LIVERY_MAP: dict[str, dict[str, Any]] = {
    "sultan": {
        "display": "Emperor Sultan (UV2 Stock)",
        "defaultTargetHash": "e2cfb6b812f8f892",
        "defaultMaskHash": "2302a2cce5724211",
        "liveries": [
            {
                "id": "guffy",
                "label": "Guffy Catgirl (Stock e2cfb6b8)",
                "image": "/local_vehicles/sultan/liveries/guffy.png",
                "targetHash": "e2cfb6b812f8f892",
                "maskHash": "2302a2cce5724211",
            },
            {
                "id": "ibuki_wip",
                "label": "Tanga Ibuki (WIP Custom)",
                "image": "/local_vehicles/sultan/liveries/ibuki_wip.png",
                "targetHash": "e2cfb6b812f8f892",
                "maskHash": "2302a2cce5724211",
            },
        ],
    },
    "elegy": {
        "display": "Annis Elegy (UV2 Stock)",
        "defaultTargetHash": "9020be3013f8e83b",
        "defaultMaskHash": "b96522aa8a780e8f",
        "liveries": [
            {
                "id": "yago_octopus",
                "label": "Yago Octopus Anime (Stock 9020be30)",
                "image": "/local_vehicles/elegy/liveries/yago_octopus.png",
                "targetHash": "9020be3013f8e83b",
                "maskHash": "b96522aa8a780e8f",
            },
            {
                "id": "guffy_sliders",
                "label": "Guffy Sliders/Meds (Stock 9381aee8)",
                "image": "/local_vehicles/elegy/liveries/guffy_sliders.png",
                "targetHash": "9381aee8c6937a60",
            },
        ],
    },
    "akane": {
        "display": "Declasse Akane (UV2 Stock)",
        "defaultTargetHash": "9d7415f7ddac4c1c",
        "defaultMaskHash": "d88fa86c2a641bbc",
        "liveries": [
            {
                "id": "catgirl_manga",
                "label": "Slittari Catgirl Manga (Stock 9d7415f7)",
                "image": "/local_vehicles/akane/liveries/catgirl_manga.png",
                "targetHash": "9d7415f7ddac4c1c",
                "maskHash": "d88fa86c2a641bbc",
            },
        ],
    },
}

ARCHIVE_CATEGORY_RULES: list[tuple[str, str]] = [
    ("vehicles_cars_sedan", "Sedan"),
    ("vehicles_cars_compact", "Compact"),
    ("vehicles_cars_coupe", "Coupe"),
    ("vehicles_cars_convertible", "Convertible"),
    ("vehicles_cars_classic", "Classic"),
    ("vehicles_cars_custom", "Custom"),
    ("vehicles_cars_electric", "Electric"),
    ("vehicles_cars_hyper", "Hyper"),
    ("vehicles_cars_luxury", "Luxury"),
    ("vehicles_cars_muscle", "Muscle"),
    ("vehicles_cars_sportclassic", "Sport Classic"),
    ("vehicles_cars_sport", "Sport"),
    ("vehicles_cars_super", "Super"),
    ("vehicles_cars_suv", "SUV"),
    ("vehicles_offroad", "Off-Road"),
    ("vehicles_quads", "Quads"),
    ("vehicles_vans", "Vans"),
]


def infer_category_from_path(file_path: str) -> str:
    norm = file_path.lower().replace("\\", "/")
    for key, cat in ARCHIVE_CATEGORY_RULES:
        if key in norm:
            return cat
    return "Other"


def store_for_hash(tex_hash: str) -> str:
    lsb = int(tex_hash[-2:], 16)
    return f"ttdb_vehicles_loose_{lsb & 1}_1.ttpf"


def read_glb(path: str) -> tuple[dict[str, Any], bytearray]:
    with open(path, "rb") as f:
        f.read(12)
        c0_len, _ = struct.unpack("<II", f.read(8))
        gltf = json.loads(f.read(c0_len))
        c1_len, _ = struct.unpack("<II", f.read(8))
        bdata = bytearray(f.read(c1_len))
    return gltf, bdata


def read_accessor(gltf: dict[str, Any], bdata: bytearray, idx: int) -> tuple[np.ndarray, int]:
    acc = gltf["accessors"][idx]
    bv = gltf["bufferViews"][acc["bufferView"]]
    off = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
    cnt, ct, tp = acc["count"], acc["componentType"], acc["type"]
    nc = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}[tp]
    dt = {
        5120: np.int8,
        5121: np.uint8,
        5122: np.int16,
        5123: np.uint16,
        5125: np.uint32,
        5126: np.float32,
    }[ct]
    return np.frombuffer(bdata, dtype=dt, count=cnt * nc, offset=off).reshape(cnt, nc), off


def find_uv0_offset(zft: bytes, uv0: np.ndarray) -> int:
    v = len(uv0)
    if v < 16:
        return -1
    uv_i = np.round(uv0 * 8192.0).astype(np.int64)
    for step_t in (8, 4, 1):
        w = 16 if step_t >= 4 else 32
        if v < w:
            continue
        stride = max(1, (v - w) // 30)
        for s in range(0, max(1, v - w), stride):
            blk = uv_i[s : s + w]
            if np.all((blk >= -32768) & (blk <= 32767)) and len(set(map(tuple, blk))) >= step_t:
                needle = blk.astype("<i2").tobytes()
                hit = zft.find(needle)
                if hit != -1:
                    cand = hit - s * 4
                    if cand >= 0 and cand + v * 4 <= len(zft):
                        chk = (
                            np.frombuffer(zft, dtype="<i2", count=v * 2, offset=cand).reshape(v, 2)
                            / 8192.0
                        )
                        if float(np.abs(chk - uv0).max()) < 0.0025:
                            return cand
    return -1


def run_vicerpf(vicerpf_exe: str, args: list[str]) -> None:
    cmd = [vicerpf_exe, *args]
    print(f"[vicerpf] {' '.join(cmd)}", flush=True)
    res = subprocess.run(cmd, check=False)
    if res.returncode != 0:
        raise RuntimeError(f"vicerpf exited with code {res.returncode}: {' '.join(cmd)}")


def classify_and_extract_feature(file_path: str, size: int = 64) -> tuple[Any, ...] | None:
    try:
        with Image.open(file_path) as im:
            arr = np.array(im.convert("RGBA").resize((size, size), Image.Resampling.NEAREST))
    except Exception:
        return None

    c00 = arr[0, 0, :3].astype(np.int16)
    a_min = int(arr[:, :, 3].min())
    r_min = int(arr[:, :, 0].min())
    b_p95 = float(np.percentile(arr[:, :, 2], 95))
    r_corner_quantized = c00[0] <= 14 or abs(int(c00[0]) - 128) <= 14 or c00[0] >= 241
    is_mask = bool(
        a_min >= 240
        and r_corner_quantized
        and c00[2] <= 50
        and ((r_min >= 115 and b_p95 <= 115) or (c00[0] <= 12 and c00[1] <= 12 and b_p95 <= 60))
    )

    if a_min < 200:
        fg = arr[:, :, 3] > 30
    else:
        bg = np.all(np.abs(arr[:, :, :3].astype(np.int16) - c00) < 18, axis=2)
        fg = ~bg

    frac = float(fg.mean())
    if frac < 0.08 or frac > 0.90:
        return None

    tex_hash = Path(file_path).stem.split(".")[0].lower()
    if not re.fullmatch(r"[0-9a-f]{16}", tex_hash):
        return None

    return (
        tex_hash,
        file_path,
        is_mask,
        fg.reshape(-1).astype(np.float32),
        fg[::-1].reshape(-1).astype(np.float32),
    )


def match_vehicle_hashes(
    out_root: Path,
    built_ids: list[str],
    store_dirs: list[Path],
    size: int = 64,
) -> dict[str, dict[str, Any]]:
    veh_ids: list[str] = []
    veh_masks: list[np.ndarray] = []
    for vid in built_ids:
        hp = out_root / vid / "heatmap.png"
        if not hp.exists():
            continue
        arr = np.array(Image.open(hp).convert("RGBA").resize((size, size), Image.Resampling.NEAREST))
        m = arr[:, :, 3] > 20
        if float(m.mean()) < 0.08:
            continue
        veh_ids.append(vid)
        veh_masks.append(m.reshape(-1))

    if not veh_ids:
        return {}

    v_mat = np.stack(veh_masks).astype(np.float32)
    v_sum = v_mat.sum(axis=1)

    cands: list[str] = []
    for sdir in store_dirs:
        if not sdir.exists():
            continue
        for f in glob.glob(str(sdir / "**" / "*.png"), recursive=True):
            try:
                with open(f, "rb") as fp:
                    hdr = fp.read(24)
                if len(hdr) >= 24 and hdr[:8] == b"\x89PNG\r\n\x1a\n":
                    w, h = struct.unpack(">II", hdr[16:24])
                    if (w, h) == (2048, 2048):
                        cands.append(f)
            except OSError:
                continue

    if not cands:
        return {}

    print(f"[match] Scanning {len(cands)} 2048x2048 store PNGs against {len(veh_ids)} UV2 vehicles...", flush=True)
    feats: list[tuple[Any, ...]] = []
    with ThreadPoolExecutor(max_workers=max(4, min(12, os.cpu_count() or 8))) as ex:
        for r in ex.map(lambda p: classify_and_extract_feature(p, size), cands, chunksize=32):
            if r is not None:
                feats.append(r)

    diffs = [x for x in feats if not x[2]]
    masks = [x for x in feats if x[2]]
    d_mat = np.stack([x[3] for x in diffs]) if diffs else np.zeros((0, size * size), dtype=np.float32)
    d_sum = d_mat.sum(axis=1) if diffs else np.zeros((0,), dtype=np.float32)
    m_mat = np.stack([x[3] for x in masks]) if masks else np.zeros((0, size * size), dtype=np.float32)
    m_sum = m_mat.sum(axis=1) if masks else np.zeros((0,), dtype=np.float32)

    # First assign best vehicle per mask & per high-confidence diffuse (preventing cross-car theft)
    veh_masks_found: dict[str, list[tuple[float, str, str, np.ndarray, np.ndarray]]] = {v: [] for v in veh_ids}
    for mh, mpath, _, mm0, mm1 in masks:
        msum = float(mm0.sum())
        inter = np.maximum(v_mat @ mm0, v_mat @ mm1)
        iou = inter / np.maximum(1.0, v_sum + msum - inter)
        if len(iou) < 2:
            bi = 0
            biou = float(iou[0])
            margin = biou
        else:
            top2 = np.argsort(iou)[-2:]
            bi, bi2 = int(top2[-1]), int(top2[-2])
            biou = float(iou[bi])
            margin = biou - float(iou[bi2])
        if (biou >= 0.70 and margin >= 0.05) or (biou >= 0.62 and margin >= 0.10):
            veh_masks_found[veh_ids[bi]].append((biou, mh, mpath, mm0, mm1))

    diff_best_veh: dict[int, tuple[int, float, float]] = {}
    veh_diffs_found: dict[str, list[tuple[float, int, str, str, np.ndarray, np.ndarray]]] = {v: [] for v in veh_ids}
    for di, (dh, dpath, _, dm0, dm1) in enumerate(diffs):
        dsum = float(dm0.sum())
        inter = np.maximum(v_mat @ dm0, v_mat @ dm1)
        iou = inter / np.maximum(1.0, v_sum + dsum - inter)
        prec = inter / max(1.0, dsum)
        if len(iou) < 2:
            bi = 0
            biou = float(iou[0])
            margin = biou
        else:
            top2 = np.argsort(iou)[-2:]
            bi, bi2 = int(top2[-1]), int(top2[-2])
            biou = float(iou[bi])
            margin = biou - float(iou[bi2])
        diff_best_veh[di] = (bi, biou, float(prec[bi]))
        if (biou >= 0.64 and margin >= 0.05) or (biou >= 0.56 and margin >= 0.09):
            veh_diffs_found[veh_ids[bi]].append((biou, di, dh, dpath, dm0, dm1))

    matched: dict[str, dict[str, Any]] = {}
    for vi, vid in enumerate(veh_ids):
        ms = sorted(veh_masks_found[vid], reverse=True)
        ds = sorted(veh_diffs_found[vid], reverse=True)
        if not ms and not ds:
            continue

        best_diff: tuple[str, str, float] | None = (ds[0][2], ds[0][3], ds[0][0]) if ds else None
        best_mask: tuple[str, str, float] | None = (ms[0][1], ms[0][2], ms[0][0]) if ms else None

        if best_mask and not best_diff and len(diffs) > 0:
            mm0, mm1 = ms[0][3], ms[0][4]
            mi = np.maximum(d_mat @ mm0, d_mat @ mm1)
            miou = mi / np.maximum(1.0, d_sum + float(mm0.sum()) - mi)
            di = int(np.argmax(miou))
            # Guard: diffuse must belong primarily to this vehicle (top vehicle or within 0.04 IoU) & prec >= 0.65
            d_inter = float(max((v_mat[vi] @ diffs[di][3]), (v_mat[vi] @ diffs[di][4])))
            d_iou_this = d_inter / max(1.0, float(v_sum[vi] + diffs[di][3].sum() - d_inter))
            d_prec_this = d_inter / max(1.0, float(diffs[di][3].sum()))
            _, top_biou, _ = diff_best_veh[di]
            if float(miou[di]) >= 0.62 and d_prec_this >= 0.65 and (top_biou - d_iou_this) <= 0.04:
                best_diff = (diffs[di][0], diffs[di][1], d_iou_this)

        if best_diff and not best_mask and len(masks) > 0:
            _, di_idx, _, _, dm0, dm1 = ds[0]
            mi = np.maximum(m_mat @ dm0, m_mat @ dm1)
            miou = mi / np.maximum(1.0, m_sum + float(dm0.sum()) - mi)
            mi_idx = int(np.argmax(miou))
            m_inter = float(max((v_mat[vi] @ masks[mi_idx][3]), (v_mat[vi] @ masks[mi_idx][4])))
            m_prec = m_inter / max(1.0, float(masks[mi_idx][3].sum()))
            if float(miou[mi_idx]) >= 0.72 and m_prec >= 0.65:
                best_mask = (masks[mi_idx][0], masks[mi_idx][1], float(miou[mi_idx]))

        matched[vid] = {
            "diff_hash": best_diff[0] if best_diff else None,
            "diff_path": best_diff[1] if best_diff else None,
            "diff_score": round(best_diff[2], 3) if best_diff else 0.0,
            "mask_hash": best_mask[0] if best_mask else None,
            "mask_path": best_mask[1] if best_mask else None,
            "mask_score": round(best_mask[2], 3) if best_mask else 0.0,
        }
    return matched


def main() -> int:
    parser = argparse.ArgumentParser(description="Build studio/public/local_vehicles UV2 library from GTA VI dump.")
    parser.add_argument("--game", default=os.environ.get("GTA6_GAME_DIR", ""), help="Path to GTA VI game folder")
    parser.add_argument("--vicerpf", default=os.environ.get("VICERPF_EXE", "vicerpf"), help="Path to vicerpf executable")
    parser.add_argument("--out", default="studio/public/local_vehicles", help="Output directory")
    parser.add_argument("--work", default="", help="Scratch working folder for extracted .zft/.glb/.ttpf files")
    parser.add_argument("--skip-convert", action="store_true", help="Reuse already extracted files inside --work without running vicerpf")
    parser.add_argument("--match-hashes", action="store_true", help="Extract/scan ttdb_vehicles_loose_* to auto-map diffuse & mask 16-hex hashes")
    args = parser.parse_args()

    out_root = Path(args.out).resolve()
    out_root.mkdir(parents=True, exist_ok=True)
    work_dir = Path(args.work).resolve() if args.work else (out_root.parent / ".extract_work")
    work_dir.mkdir(parents=True, exist_ok=True)

    if not args.skip_convert:
        if not args.game:
            print("Error: --game <GTA6_GAME_DIR> (or env GTA6_GAME_DIR) is required unless --skip-convert is set.", file=sys.stderr)
            return 2
        levels_rpf = Path(args.game) / "levels.rpf"
        if not levels_rpf.exists():
            print(f"Error: levels.rpf not found at {levels_rpf}", file=sys.stderr)
            return 2

        zft_dir = work_dir / "zft"
        glb_dir = work_dir / "glb"
        catalog_dir = work_dir / "catalog"
        zft_dir.mkdir(parents=True, exist_ok=True)
        glb_dir.mkdir(parents=True, exist_ok=True)
        catalog_dir.mkdir(parents=True, exist_ok=True)

        print("[1/4] Exporting catalog metadata (display names)...", flush=True)
        run_vicerpf(args.vicerpf, ["catalog", "export", args.game, "--out", str(catalog_dir)])

        print("[2/4] Extracting vehicle *_hi.zft & converting to glTF (.glb)...", flush=True)
        run_vicerpf(args.vicerpf, ["extract", str(levels_rpf), "--glob", "levels/americas/vehicles/*/*_hi.zft", "-o", str(zft_dir)])
        run_vicerpf(args.vicerpf, ["convert", str(levels_rpf), "--glob", "levels/americas/vehicles/*/*_hi.zft", "-o", str(glb_dir)])

        if args.match_hashes:
            print("[3/4] Converting ttdb_vehicles_loose_*.ttpf for hash matching...", flush=True)
            for store_name in ("ttdb_vehicles_loose_0_1.ttpf", "ttdb_vehicles_loose_1_1.ttpf"):
                store_path = Path(args.game) / "data" / "ttdb" / "vehicles" / store_name
                if store_path.exists():
                    run_vicerpf(args.vicerpf, ["convert", str(store_path), "-o", str(work_dir / "stores" / store_name)])

    # Load existing index categories/liveries if present so re-runs are idempotent
    existing_index: dict[str, dict[str, Any]] = {}
    existing_index_path = out_root / "index.json"
    if existing_index_path.exists():
        try:
            for item in json.loads(existing_index_path.read_text(encoding="utf-8")):
                if isinstance(item, dict) and item.get("id"):
                    existing_index[str(item["id"]).lower()] = item
        except Exception:
            pass

    display_names: dict[str, str] = {}
    for veh_json in glob.glob(str(work_dir / "**" / "vehicle.json"), recursive=True):
        try:
            for row in json.loads(Path(veh_json).read_text(encoding="utf-8")):
                vid = str(row.get("id", "")).lower()
                name = str(row.get("name", "")).strip()
                if vid and name:
                    display_names[vid] = name
        except Exception:
            pass

    glbs: dict[str, str] = {}
    for g in glob.glob(str(work_dir / "**" / "*_hi.zft.glb"), recursive=True):
        vid = os.path.basename(g).replace("_hi.zft.glb", "").lower()
        glbs[vid] = g

    zfts: dict[str, str] = {}
    for z in glob.glob(str(work_dir / "**" / "*_hi.zft"), recursive=True):
        vid = os.path.basename(z).replace("_hi.zft", "").lower()
        zfts[vid] = z

    common = sorted(set(glbs) & set(zfts))
    print(f"[build] Patching UV2 across {len(common)} GLB+ZFT pairs...", flush=True)

    sz = 1024
    built_ids: list[str] = []
    categories: dict[str, str] = {}
    t0 = time.time()

    for idx_v, vid in enumerate(common):
        gltf, bdata = read_glb(glbs[vid])
        zft = Path(zfts[vid]).read_bytes()

        mats = gltf.setdefault("materials", [])
        livery_mat_idx = len(mats)
        mats.append(
            {
                "name": "livery_uv2",
                "pbrMetallicRoughness": {
                    "baseColorFactor": [1.0, 1.0, 1.0, 1.0],
                    "metallicFactor": 0.1,
                    "roughnessFactor": 0.35,
                },
            }
        )

        wf_img = Image.new("RGBA", (sz, sz), (0, 0, 0, 0))
        hm_img = Image.new("RGBA", (sz, sz), (0, 0, 0, 0))
        wf_draw = ImageDraw.Draw(wf_img)
        hm_draw = ImageDraw.Draw(hm_img)

        patched_prims = 0
        for mi in range(min(2, len(gltf.get("meshes", [])))):
            for pr in gltf["meshes"][mi].get("primitives", []):
                mat_name = mats[pr["material"]].get("name", "") if "material" in pr else ""
                if "TEXCOORD_0" not in pr.get("attributes", {}):
                    continue
                is_target = ("shader0" in mat_name) or (vid == "sultan" and mat_name == "drawable0_shader1")
                if not is_target:
                    continue

                uv0, uv0_off = read_accessor(gltf, bdata, pr["attributes"]["TEXCOORD_0"])
                v_cnt = len(uv0)
                if v_cnt < 100:
                    continue

                base = find_uv0_offset(zft, uv0)
                if base == -1:
                    continue

                off2 = base + 2 * v_cnt * 4
                if off2 + v_cnt * 4 > len(zft):
                    continue

                uv2 = np.frombuffer(zft, dtype="<i2", count=v_cnt * 2, offset=off2).reshape(v_cnt, 2) / 8192.0
                in01 = float(np.mean((uv2[:, 0] >= -0.05) & (uv2[:, 0] <= 1.05) & (uv2[:, 1] >= -0.05) & (uv2[:, 1] <= 1.05)))
                diff = float(np.abs(uv2 - uv0).max())
                span_u = float(uv2[:, 0].max() - uv2[:, 0].min())
                span_v = float(uv2[:, 1].max() - uv2[:, 1].min())
                if in01 < 0.78 or diff < 0.05 or span_u < 0.05 or span_v < 0.05:
                    continue

                uv2_bytes = uv2.astype("<f4").tobytes()
                bdata[uv0_off : uv0_off + len(uv2_bytes)] = uv2_bytes
                pr["material"] = livery_mat_idx
                patched_prims += 1

                tri_idx, _ = read_accessor(gltf, bdata, pr["indices"])
                tri_idx = tri_idx.flatten().reshape(-1, 3)
                hm_col = (244, 114, 182, 95) if v_cnt < 8000 else (56, 189, 248, 85)
                wf_col = (56, 189, 248, 210) if v_cnt >= 8000 else (250, 204, 21, 210)
                xs = uv2[:, 0] * sz
                ys = uv2[:, 1] * sz
                for a, b, c in tri_idx:
                    p0 = (float(xs[a]), float(ys[a]))
                    p1 = (float(xs[b]), float(ys[b]))
                    p2 = (float(xs[c]), float(ys[c]))
                    hm_draw.polygon([p0, p1, p2], fill=hm_col)
                    wf_draw.line([p0, p1, p2, p0], fill=wf_col, width=1)

        if patched_prims == 0:
            continue

        vdir = out_root / vid
        vdir.mkdir(parents=True, exist_ok=True)
        wf_img.save(vdir / "wireframe.png")
        hm_img.save(vdir / "heatmap.png")

        c0_bytes = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
        while len(c0_bytes) % 4 != 0:
            c0_bytes += b" "
        while len(bdata) % 4 != 0:
            bdata += b"\x00"
        total_len = 12 + 8 + len(c0_bytes) + 8 + len(bdata)
        with open(vdir / "model.glb", "wb") as f:
            f.write(struct.pack("<III", 0x46546C67, 2, total_len))
            f.write(struct.pack("<II", len(c0_bytes), 0x4E4F534A))
            f.write(c0_bytes)
            f.write(struct.pack("<II", len(bdata), 0x004E4942))
            f.write(bdata)

        uz_path = vdir / "uv_zones.json"
        if not uz_path.exists():
            uz = {
                "vehicle_id": vid,
                "uv_template_version": "2.0.0",
                "notes": f"Extracted native UV2 (TEXCOORD_2) from {vid}_hi.zft.",
                "zones": {
                    "full_uv": {
                        "id": "full_uv",
                        "label": "Full UV Canvas",
                        "x": 0.0,
                        "y": 0.0,
                        "width": 1.0,
                        "height": 1.0,
                        "color": "#94a3b8",
                    }
                },
            }
            uz_path.write_text(json.dumps(uz, indent=2) + "\n", encoding="utf-8")

        inferred = infer_category_from_path(zfts[vid])
        if inferred == "Other" and vid in existing_index:
            inferred = str(existing_index[vid].get("category") or "Other")
        categories[vid] = inferred
        built_ids.append(vid)

        if (idx_v + 1) % 25 == 0:
            print(f"  [{idx_v+1}/{len(common)}] patched ({time.time()-t0:.1f}s)", flush=True)

    # Match vehicle diffuse + companion mask hashes if stores are available
    matched_hashes: dict[str, dict[str, Any]] = {}
    if args.match_hashes:
        store_dirs = [
            Path(p)
            for p in glob.glob(str(work_dir / "**" / "ttdb_vehicles_loose_*.ttpf"), recursive=True)
            if Path(p).is_dir()
        ]
        if store_dirs:
            matched_hashes = match_vehicle_hashes(out_root, built_ids, store_dirs)
            print(f"[match] Mapped stock hashes for {len(matched_hashes)}/{len(built_ids)} vehicles.", flush=True)

    entries: list[dict[str, Any]] = []
    for vid in built_ids:
        known = KNOWN_LIVERY_MAP.get(vid, {})
        prev = existing_index.get(vid, {})
        dname = display_names.get(vid)
        label = known.get("display") or prev.get("label") or (f"{dname} ({vid})" if dname else f"{vid.capitalize()} ({vid})")

        entry: dict[str, Any] = {
            "id": vid,
            "label": label,
            "category": categories.get(vid, "Other"),
            "uv_zones": f"/local_vehicles/{vid}/uv_zones.json",
            "wireframe": f"/local_vehicles/{vid}/wireframe.png",
            "heatmap": f"/local_vehicles/{vid}/heatmap.png",
            "glb": f"/local_vehicles/{vid}/model.glb",
            "projection_mode": "raw",
        }

        liveries = list(known.get("liveries") or [])
        m_info = matched_hashes.get(vid, {})
        default_diff = known.get("defaultTargetHash") or m_info.get("diff_hash") or prev.get("defaultTargetHash")
        default_mask = known.get("defaultMaskHash") or m_info.get("mask_hash") or prev.get("defaultMaskHash")

        if default_diff:
            entry["defaultTargetHash"] = default_diff
            entry["defaultTargetStore"] = store_for_hash(default_diff)
        if default_mask:
            entry["defaultMaskHash"] = default_mask
            entry["defaultMaskStore"] = store_for_hash(default_mask)

        # Save auto-discovered stock diffuse preview locally if not already listed
        diff_hash = m_info.get("diff_hash")
        diff_path = m_info.get("diff_path")
        if diff_hash and diff_path and Path(diff_path).exists():
            if not any(l.get("targetHash") == diff_hash for l in liveries):
                ldir = out_root / vid / "liveries"
                ldir.mkdir(parents=True, exist_ok=True)
                dst_png = ldir / f"stock_{diff_hash[:8]}.png"
                if not dst_png.exists():
                    shutil.copy2(diff_path, dst_png)
                liv_entry: dict[str, Any] = {
                    "id": f"stock_{diff_hash[:8]}",
                    "label": f"Auto-Matched Stock ({diff_hash[:8]})",
                    "image": f"/local_vehicles/{vid}/liveries/{dst_png.name}",
                    "targetHash": diff_hash,
                    "targetStore": store_for_hash(diff_hash),
                }
                if default_mask:
                    liv_entry["maskHash"] = default_mask
                    liv_entry["maskStore"] = store_for_hash(default_mask)
                liveries.append(liv_entry)
        elif not liveries and prev.get("liveries"):
            liveries = list(prev["liveries"])

        if liveries:
            entry["liveries"] = liveries

        entries.append(entry)

    priority = {"sultan": 0, "elegy": 1, "akane": 2}
    entries.sort(key=lambda e: (priority.get(e["id"], 99), e["label"].lower()))

    (out_root / "index.json").write_text(json.dumps(entries, indent=2) + "\n", encoding="utf-8")
    print(f"DONE! Built {len(entries)} vehicles into {out_root} in {time.time()-t0:.1f}s.", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
