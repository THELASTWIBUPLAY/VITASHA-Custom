#!/usr/bin/env python3
"""
VITASHA-Custom Local Vehicle & UV2 Livery Extractor

Builds studio/public/local_vehicles/ from a user's local GTA VI dump via vicerpf:
  1. Extracts & converts vehicle *_hi.zft models into UV2-patched model.glb (TEXCOORD_2 -> UV0)
  2. Classifies every triangle in 3D (Hood, Roof, Trunk, Left, Right, Bumpers, Spoiler) and renders:
     - 1024x1024 3D-color-coded heatmap.png & wireframe.png
     - Optional 2048x2048 transparent GFX Designer Templates (--templates) + GitHub Release Pack (--templates-zip)
       complete with color-coded panel overlays, wireframe seams, 256px ruler grid, and FRONT orientation arrows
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
import math
import os
import re
import shutil
import struct
import subprocess
import sys
import time
import zipfile
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, ImageDraw, ImageFont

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

PANEL_STYLES: dict[str, tuple[str, tuple[int, int, int]]] = {
    "hood": ("HOOD", (167, 139, 250)),
    "roof": ("ROOF", (52, 211, 153)),
    "trunk": ("TRUNK", (251, 191, 36)),
    "body_left": ("LEFT", (56, 189, 248)),
    "body_right": ("RIGHT", (244, 114, 182)),
    "front_bumper": ("FRONT", (251, 113, 133)),
    "rear_bumper": ("REAR", (96, 165, 250)),
    "spoiler": ("SPOILER", (20, 184, 166)),
    "trim": ("TRIM", (148, 163, 184)),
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


def infer_store_from_path(file_path: str, tex_hash: str) -> str:
    norm = file_path.lower().replace("\\", "/")
    if "ttdb_vehicles_loose_0_1" in norm or "/ttdb_loose0/" in norm:
        return "ttdb_vehicles_loose_0_1.ttpf"
    if "ttdb_vehicles_loose_1_1" in norm or "/ttdb_loose1/" in norm:
        return "ttdb_vehicles_loose_1_1.ttpf"
    if "ttdb_vehicles.ttpf" in norm or "/ttdb_base/" in norm:
        return "ttdb_vehicles.ttpf"
    return store_for_hash(tex_hash)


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


PAINT_SHADER_RE = re.compile(r"shader([012])(?:_|$)")
EXCLUDED_JOINT_RE = re.compile(r"^(?:window|windscreen|foglight|headlight|brakelight|indicator|reverselight|taillight)", re.IGNORECASE)


def find_uv0_location(zft: bytes, uv0: np.ndarray) -> tuple[str, int] | None:
    """Locates primitive's TEXCOORD_0 SOA buffer inside .zft (int16/8192 or float32)."""
    v = len(uv0)
    if v < 16:
        return None
    uv_i = np.round(uv0 * 8192.0).astype(np.int64)
    for step_t in (8, 4, 2, 1):
        w = 16 if step_t >= 4 else (24 if step_t == 2 else 32)
        if v < w:
            continue
        stride = max(1, (v - w) // 48)
        for s in range(0, max(1, v - w), stride):
            blk = uv0[s : s + w]
            blk_i = uv_i[s : s + w]
            if np.all((blk_i >= -32768) & (blk_i <= 32767)) and len(set(map(tuple, blk_i))) >= step_t:
                for cand_blk in (
                    blk_i,
                    np.floor(blk * 8192.0).astype(np.int64),
                    np.trunc(blk * 8192.0).astype(np.int64),
                ):
                    hit = zft.find(cand_blk.astype("<i2").tobytes())
                    if hit != -1:
                        cand = hit - s * 4
                        if cand >= 0 and cand + v * 4 <= len(zft):
                            chk = (
                                np.frombuffer(zft, dtype="<i2", count=v * 2, offset=cand).reshape(v, 2)
                                / 8192.0
                            )
                            in_rng = np.max(np.abs(uv0), axis=1) < 3.9
                            if np.any(in_rng):
                                match_frac = float(np.mean(np.max(np.abs(chk[in_rng] - uv0[in_rng]), axis=1) < 0.003))
                                if match_frac >= 0.85:
                                    return ("int16", cand)
            # Some body shells with tiled UV0 store float32 (8 bytes/vertex) for TEXCOORD_0
            if step_t <= 4 and len(set(map(tuple, np.round(blk * 1000.0)))) >= max(2, step_t):
                hit32 = zft.find(blk.astype("<f4").tobytes())
                if hit32 != -1:
                    cand = hit32 - s * 8
                    if cand >= 0 and cand + v * 8 <= len(zft):
                        chk32 = np.frombuffer(zft, dtype="<f4", count=v * 2, offset=cand).reshape(v, 2)
                        if float(np.median(np.abs(chk32 - uv0))) < 1e-4:
                            return ("f32", cand)
    return None


def find_uv0_offset(zft: bytes, uv0: np.ndarray) -> int:
    loc = find_uv0_location(zft, uv0)
    return loc[1] if loc else -1


def resolve_joint_names(gltf: dict[str, Any], mesh_idx: int) -> list[str]:
    nodes = gltf.get("nodes", [])
    skins = gltf.get("skins", [])
    for node in nodes:
        if node.get("mesh") == mesh_idx and "skin" in node:
            skin = skins[node["skin"]]
            return [str(nodes[j].get("name", "")) for j in skin.get("joints", [])]
    return []


def classify_triangles_for_prims(
    prim_batches: list[dict[str, Any]],
) -> tuple[bool, dict[str, list[np.ndarray]]]:
    """Classifies all triangles across body primitives into 3D car panels."""
    all_pos = np.vstack([b["pos"] for b in prim_batches])
    pmin = all_pos.min(axis=0)
    pmax = all_pos.max(axis=0)
    x_mid = float((pmin[0] + pmax[0]) * 0.5)
    y_min, y_max = float(pmin[1]), float(pmax[1])
    y_span = max(0.01, y_max - y_min)
    z_min, z_max = float(pmin[2]), float(pmax[2])
    z_span = max(0.01, z_max - z_min)

    bonnet_zs: list[float] = []
    boot_zs: list[float] = []
    for b in prim_batches:
        bones = b["bones"]
        if bones is None:
            continue
        pos = b["pos"]
        tri_idx = b["idx"]
        jnames = b["joint_names"]
        for ci, jname in enumerate(jnames):
            low = jname.lower()
            if "bonnet" in low or "hood" in low:
                mask = bones[tri_idx[:, 0]] == ci
                if np.any(mask):
                    bonnet_zs.extend(pos[tri_idx[mask, 0], 2].tolist())
            elif "boot" in low or "trunk" in low:
                mask = bones[tri_idx[:, 0]] == ci
                if np.any(mask):
                    boot_zs.extend(pos[tri_idx[mask, 0], 2].tolist())

    front_is_neg_z = (
        (sum(bonnet_zs) / len(bonnet_zs)) < (sum(boot_zs) / len(boot_zs))
        if (bonnet_zs and boot_zs)
        else True
    )
    hood_end_z = (z_min + z_span * 0.36) if front_is_neg_z else (z_max - z_span * 0.36)
    trunk_start_z = (z_min + z_span * 0.72) if front_is_neg_z else (z_max - z_span * 0.72)

    for b in prim_batches:
        pos = b["pos"]
        tri_idx = b["idx"]
        bones = b["bones"]
        jnames = b["joint_names"]
        p0 = pos[tri_idx[:, 0]]
        p1 = pos[tri_idx[:, 1]]
        p2 = pos[tri_idx[:, 2]]
        cent = (p0 + p1 + p2) / 3.0
        fn = np.cross(p1 - p0, p2 - p0)
        fl = np.linalg.norm(fn, axis=1, keepdims=True)
        fn = fn / np.maximum(1e-7, fl)

        n = len(tri_idx)
        labels = ["trim"] * n
        bnames: list[str] | None = None
        if bones is not None and jnames:
            first_bones = bones[tri_idx[:, 0]]
            bnames = [jnames[int(bi)] if 0 <= int(bi) < len(jnames) else "" for bi in first_bones]

        abs_x = np.abs(fn[:, 0])
        abs_y = np.abs(fn[:, 1])
        abs_z = np.abs(fn[:, 2])

        for ti in range(n):
            bname = bnames[ti].lower() if bnames is not None else ""
            nx, ny, nz = float(fn[ti, 0]), float(fn[ti, 1]), float(fn[ti, 2])
            cx, cy, cz = float(cent[ti, 0]), float(cent[ti, 1]), float(cent[ti, 2])
            ax, ay, az = float(abs_x[ti]), float(abs_y[ti]), float(abs_z[ti])

            if "spoiler" in bname:
                labels[ti] = "spoiler"
            elif "bumper_f" in bname:
                labels[ti] = "front_bumper"
            elif "bumper_r" in bname:
                labels[ti] = "rear_bumper"
            elif ("bonnet" in bname or "hood" in bname) and ny > 0.2:
                labels[ti] = "hood"
            elif ("boot" in bname or "trunk" in bname) and ny > 0.2:
                labels[ti] = "trunk"
            elif ax >= ay * 0.75 and ax >= az * 0.75:
                labels[ti] = "body_left" if (nx < -0.15 or cx < x_mid - 0.1) else "body_right"
            elif ny > 0.25 and ay >= az:
                in_hood = cz < hood_end_z if front_is_neg_z else cz > hood_end_z
                in_trunk = cz > trunk_start_z if front_is_neg_z else cz < trunk_start_z
                if in_hood:
                    labels[ti] = "hood"
                elif in_trunk:
                    labels[ti] = "trunk"
                elif cy > y_min + y_span * 0.48:
                    labels[ti] = "roof"
                else:
                    labels[ti] = "body_left" if cx < x_mid else "body_right"
            else:
                is_front = nz < 0 if front_is_neg_z else nz > 0
                in_front_end = cz < hood_end_z if front_is_neg_z else cz > hood_end_z
                in_rear_end = cz > trunk_start_z if front_is_neg_z else cz < trunk_start_z
                if is_front or in_front_end:
                    labels[ti] = "front_bumper"
                elif not is_front or in_rear_end:
                    labels[ti] = "rear_bumper"
                else:
                    labels[ti] = "body_left" if cx < x_mid else "body_right"

        b["labels"] = labels

    return front_is_neg_z, {}


def render_uv_assets(
    prim_batches: list[dict[str, Any]],
    front_is_neg_z: bool,
    vid: str,
    label: str,
    wf_out: Path,
    hm_out: Path,
    template_2048_out: Path | None = None,
) -> None:
    sz_hm = 1024
    wf_img = Image.new("RGBA", (sz_hm, sz_hm), (0, 0, 0, 0))
    hm_img = Image.new("RGBA", (sz_hm, sz_hm), (0, 0, 0, 0))
    wf_draw = ImageDraw.Draw(wf_img)
    hm_draw = ImageDraw.Draw(hm_img)

    for b in prim_batches:
        uv2 = b["uv2"]
        tri_idx = b["idx"]
        labels = b["labels"]
        xs = uv2[:, 0] * sz_hm
        ys = uv2[:, 1] * sz_hm
        for ti, (ia, ib, ic) in enumerate(tri_idx):
            rgb = PANEL_STYLES.get(labels[ti], PANEL_STYLES["trim"])[1]
            p0 = (float(xs[ia]), float(ys[ia]))
            p1 = (float(xs[ib]), float(ys[ib]))
            p2 = (float(xs[ic]), float(ys[ic]))
            hm_draw.polygon([p0, p1, p2], fill=(rgb[0], rgb[1], rgb[2], 82))
            wf_draw.line([p0, p1, p2, p0], fill=(rgb[0], rgb[1], rgb[2], 210), width=1)

    wf_img.save(wf_out)
    hm_img.save(hm_out)

    if template_2048_out is None:
        return

    sz = 2048
    tpl = Image.new("RGBA", (sz, sz), (0, 0, 0, 0))
    draw = ImageDraw.Draw(tpl)

    # Subtle 256px reference pixel grid (transparent-friendly for Photoshop/CSP/ibisPaint overlays)
    for g in range(256, sz, 256):
        draw.line([(g, 0), (g, sz)], fill=(148, 163, 184, 34), width=1)
        draw.line([(0, g), (sz, g)], fill=(148, 163, 184, 34), width=1)

    # Collect per-panel UV centroids, UV triangle area, and forward vector for artist callouts
    panel_uvs: dict[str, list[tuple[float, float, float, float]]] = {}

    for b in prim_batches:
        uv2 = b["uv2"]
        pos = b["pos"]
        tri_idx = b["idx"]
        labels = b["labels"]
        xs = uv2[:, 0] * sz
        ys = uv2[:, 1] * sz
        for ti, (ia, ib, ic) in enumerate(tri_idx):
            lbl = labels[ti]
            rgb = PANEL_STYLES.get(lbl, PANEL_STYLES["trim"])[1]
            u0, v0 = float(uv2[ia, 0]), float(uv2[ia, 1])
            u1, v1 = float(uv2[ib, 0]), float(uv2[ib, 1])
            u2, v2 = float(uv2[ic, 0]), float(uv2[ic, 1])
            p0 = (float(xs[ia]), float(ys[ia]))
            p1 = (float(xs[ib]), float(ys[ib]))
            p2 = (float(xs[ic]), float(ys[ic]))
            draw.polygon([p0, p1, p2], fill=(rgb[0], rgb[1], rgb[2], 56))
            draw.line([p0, p1, p2, p0], fill=(rgb[0], rgb[1], rgb[2], 200), width=1)
            area_uv = abs((u1 - u0) * (v2 - v0) - (u2 - u0) * (v1 - v0)) * 0.5
            cu = (u0 + u1 + u2) / 3.0
            cv = (v0 + v1 + v2) / 3.0
            cz = float((pos[ia, 2] + pos[ib, 2] + pos[ic, 2]) / 3.0)
            fwd = -cz if front_is_neg_z else cz
            panel_uvs.setdefault(lbl, []).append((cu, cv, fwd, max(1e-7, area_uv)))

    try:
        font = ImageFont.load_default(size=18)
        stamp_font = ImageFont.load_default(size=15)
    except TypeError:
        font = ImageFont.load_default()
        stamp_font = font

    for lbl, pts in panel_uvs.items():
        if lbl == "trim" or len(pts) < 40:
            continue
        arr = np.array(pts, dtype=np.float32)
        total_area = float(arr[:, 3].sum())
        if total_area < 0.004:
            continue

        # Locate the largest UV island peak via area-weighted 16x16 density grid
        gx = np.clip((arr[:, 0] * 16).astype(int), 0, 15)
        gy = np.clip((arr[:, 1] * 16).astype(int), 0, 15)
        grid = np.zeros((16, 16), dtype=np.float32)
        np.add.at(grid, (gy, gx), arr[:, 3])
        py, px = np.unravel_index(int(np.argmax(grid)), grid.shape)
        peak_u = (px + 0.5) / 16.0
        peak_v = (py + 0.5) / 16.0

        near = arr[(np.abs(arr[:, 0] - peak_u) < 0.16) & (np.abs(arr[:, 1] - peak_v) < 0.16)]
        if len(near) < 15:
            near = arr
        w = near[:, 3]
        w_sum = float(w.sum())
        cx_px = float((near[:, 0] * w).sum() / w_sum * sz)
        cy_px = float((near[:, 1] * w).sum() / w_sum * sz)

        title, rgb = PANEL_STYLES[lbl]
        fwd_mean = float((near[:, 2] * w).sum() / w_sum)
        u_mean = cx_px / sz
        v_mean = cy_px / sz
        fwd_vals = near[:, 2] - fwd_mean
        du = float((w * (near[:, 0] - u_mean) * fwd_vals).sum() / w_sum)
        dv = float((w * (near[:, 1] - v_mean) * fwd_vals).sum() / w_sum)
        mag = math.hypot(du, dv)

        bw, bh = 136, 38
        bx0 = int(max(8, min(sz - bw - 8, cx_px - bw * 0.5)))
        by0 = int(max(8, min(sz - bh - 8, cy_px - bh * 0.5)))
        draw.rounded_rectangle([bx0, by0, bx0 + bw, by0 + bh], radius=7, fill=(9, 13, 22, 215), outline=(rgb[0], rgb[1], rgb[2], 245), width=2)
        draw.text((bx0 + 12, by0 + 9), f"{title}", fill=(241, 245, 249, 255), font=font)
        if mag > 1e-6:
            ax, ay = bx0 + bw - 22, by0 + bh // 2
            ux, uy = du / mag, dv / mag
            ex, ey = ax + ux * 12, ay + uy * 12
            draw.line([(ax - ux * 6, ay - uy * 6), (ex, ey)], fill=(rgb[0], rgb[1], rgb[2], 255), width=3)
            draw.ellipse([ex - 4, ey - 4, ex + 4, ey + 4], fill=(rgb[0], rgb[1], rgb[2], 255))

    # Top-left compact non-destructive canvas stamp
    draw.rectangle([10, 10, 520, 42], fill=(9, 13, 22, 200), outline=(56, 189, 248, 190), width=1)
    draw.text((18, 17), f"VITASHA UV 2048x2048 | {vid} | {label[:28]}", fill=(241, 245, 249, 255), font=stamp_font)

    template_2048_out.parent.mkdir(parents=True, exist_ok=True)
    tpl.save(template_2048_out)


def run_vicerpf(vicerpf_exe: str, args: list[str]) -> None:
    cmd = [vicerpf_exe, *args]
    print(f"[vicerpf] {' '.join(cmd)}", flush=True)
    res = subprocess.run(cmd, check=False)
    if res.returncode != 0:
        raise RuntimeError(f"vicerpf exited with code {res.returncode}: {' '.join(cmd)}")


TARGET_PNG_DIMS: set[tuple[int, int]] = {
    (2048, 2048),
    (1024, 1024),
    (2048, 1024),
    (1024, 2048),
}


def classify_and_extract_feature(item: tuple[str, int, int], size: int = 64) -> tuple[Any, ...] | None:
    file_path, orig_w, orig_h = item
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
        orig_w,
        orig_h,
        infer_store_from_path(file_path, tex_hash),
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

    seen_paths: set[str] = set()
    cands: list[tuple[str, int, int]] = []
    for sdir in store_dirs:
        if not sdir.exists():
            continue
        for f in glob.glob(str(sdir / "**" / "*.png"), recursive=True):
            rf = os.path.normcase(os.path.abspath(f))
            if rf in seen_paths:
                continue
            try:
                with open(f, "rb") as fp:
                    hdr = fp.read(24)
                if len(hdr) >= 24 and hdr[:8] == b"\x89PNG\r\n\x1a\n":
                    w, h = struct.unpack(">II", hdr[16:24])
                    if (w, h) in TARGET_PNG_DIMS:
                        seen_paths.add(rf)
                        cands.append((f, int(w), int(h)))
            except OSError:
                continue

    if not cands:
        return {}

    print(
        f"[match] Scanning {len(cands)} PNGs (2048x2048 & 1024x1024 across {len(store_dirs)} stores) against {len(veh_ids)} UV2 vehicles...",
        flush=True,
    )
    feats: list[tuple[Any, ...]] = []
    with ThreadPoolExecutor(max_workers=max(4, min(12, os.cpu_count() or 8))) as ex:
        for r in ex.map(lambda item: classify_and_extract_feature(item, size), cands, chunksize=32):
            if r is not None:
                feats.append(r)

    diffs = [x for x in feats if not x[2]]
    masks = [x for x in feats if x[2]]
    d_mat = np.stack([x[3] for x in diffs]) if diffs else np.zeros((0, size * size), dtype=np.float32)
    d_sum = d_mat.sum(axis=1) if diffs else np.zeros((0,), dtype=np.float32)
    m_mat = np.stack([x[3] for x in masks]) if masks else np.zeros((0, size * size), dtype=np.float32)
    m_sum = m_mat.sum(axis=1) if masks else np.zeros((0,), dtype=np.float32)

    veh_masks_found: dict[str, list[tuple[Any, ...]]] = {v: [] for v in veh_ids}
    for mi_idx, (mh, mpath, _, mm0, mm1, mw, mh_dim, mstore) in enumerate(masks):
        msum = float(mm0.sum())
        inter = np.maximum(v_mat @ mm0, v_mat @ mm1)
        iou = inter / np.maximum(1.0, v_sum + msum - inter)
        if len(iou) < 2:
            bi, biou, margin = 0, float(iou[0]), float(iou[0])
        else:
            top2 = np.argsort(iou)[-2:]
            bi, bi2 = int(top2[-1]), int(top2[-2])
            biou = float(iou[bi])
            margin = biou - float(iou[bi2])
        if (biou >= 0.70 and margin >= 0.05) or (biou >= 0.62 and margin >= 0.10):
            veh_masks_found[veh_ids[bi]].append((biou, mi_idx, mh, mpath, mm0, mm1, mw, mh_dim, mstore))

    diff_best_veh: dict[int, tuple[int, float, float]] = {}
    veh_diffs_found: dict[str, list[tuple[Any, ...]]] = {v: [] for v in veh_ids}
    for di, (dh, dpath, _, dm0, dm1, dw, dh_dim, dstore) in enumerate(diffs):
        dsum = float(dm0.sum())
        inter = np.maximum(v_mat @ dm0, v_mat @ dm1)
        iou = inter / np.maximum(1.0, v_sum + dsum - inter)
        prec = inter / max(1.0, dsum)
        if len(iou) < 2:
            bi, biou, margin = 0, float(iou[0]), float(iou[0])
        else:
            top2 = np.argsort(iou)[-2:]
            bi, bi2 = int(top2[-1]), int(top2[-2])
            biou = float(iou[bi])
            margin = biou - float(iou[bi2])
        diff_best_veh[di] = (bi, biou, float(prec[bi]))
        if (biou >= 0.64 and margin >= 0.05) or (biou >= 0.56 and margin >= 0.09):
            veh_diffs_found[veh_ids[bi]].append((biou, di, dh, dpath, dm0, dm1, dw, dh_dim, dstore))

    matched: dict[str, dict[str, Any]] = {}
    for vi, vid in enumerate(veh_ids):
        ms = sorted(veh_masks_found[vid], reverse=True)
        ds = sorted(veh_diffs_found[vid], reverse=True)
        if not ms and not ds:
            continue

        candidates: list[dict[str, Any]] = []
        seen_diff_hashes: set[str] = set()

        def find_best_mask_for_diff(dm0: np.ndarray) -> tuple[str, str, float, str] | None:
            if len(masks) == 0:
                return None
            mi = m_mat @ dm0
            mi_flip = m_mat @ dm0[::-1]
            best_m = np.maximum(mi, mi_flip)
            miou = best_m / np.maximum(1.0, m_sum + float(dm0.sum()) - best_m)
            mi_idx = int(np.argmax(miou))
            m_inter = float(max((v_mat[vi] @ masks[mi_idx][3]), (v_mat[vi] @ masks[mi_idx][4])))
            m_prec = m_inter / max(1.0, float(masks[mi_idx][3].sum()))
            if float(miou[mi_idx]) >= 0.72 and m_prec >= 0.65:
                return (masks[mi_idx][0], masks[mi_idx][1], float(miou[mi_idx]), masks[mi_idx][7])
            return None

        # Prefer high-res candidates slightly over tiny diffs, while keeping strong scores ordered first
        def cand_rank(row: tuple[Any, ...]) -> tuple[float, int]:
            return (round(float(row[0]), 2), int(row[6]) * int(row[7]))

        for row in sorted(ds, key=cand_rank, reverse=True)[:6]:
            biou, _, dh, dpath, dm0, _, dw, dh_dim, dstore = row
            if dh in seen_diff_hashes:
                continue
            seen_diff_hashes.add(dh)
            paired = find_best_mask_for_diff(dm0)
            pm_hash = paired[0] if paired else (ms[0][2] if ms else None)
            pm_store = paired[3] if paired else (ms[0][8] if ms else None)
            candidates.append(
                {
                    "id": f"slot_{dh[:8]}",
                    "label": f"Diffuse {dh[:8]} ({dw}x{dh_dim} · {dstore.replace('.ttpf', '')})",
                    "targetHash": dh,
                    "targetStore": dstore,
                    "targetPath": dpath,
                    "maskHash": pm_hash,
                    "maskStore": pm_store,
                    "width": dw,
                    "height": dh_dim,
                    "score": round(float(biou), 3),
                    "kind": "diffuse",
                }
            )

        # Fallback: when a mask matched cleanly, synthesize paired diffuse candidate
        if ms and not candidates and len(diffs) > 0:
            mm0 = ms[0][4]
            mi = np.maximum(d_mat @ mm0, d_mat @ ms[0][5])
            miou = mi / np.maximum(1.0, d_sum + float(mm0.sum()) - mi)
            di = int(np.argmax(miou))
            d_inter = float(max((v_mat[vi] @ diffs[di][3]), (v_mat[vi] @ diffs[di][4])))
            d_iou_this = d_inter / max(1.0, float(v_sum[vi] + diffs[di][3].sum() - d_inter))
            d_prec_this = d_inter / max(1.0, float(diffs[di][3].sum()))
            _, top_biou, _ = diff_best_veh[di]
            if float(miou[di]) >= 0.62 and d_prec_this >= 0.65 and (top_biou - d_iou_this) <= 0.04:
                dh = diffs[di][0]
                candidates.append(
                    {
                        "id": f"slot_{dh[:8]}",
                        "label": f"Paired {dh[:8]} ({diffs[di][5]}x{diffs[di][6]} · {diffs[di][7].replace('.ttpf', '')})",
                        "targetHash": dh,
                        "targetStore": diffs[di][7],
                        "targetPath": diffs[di][1],
                        "maskHash": ms[0][2],
                        "maskStore": ms[0][8],
                        "width": diffs[di][5],
                        "height": diffs[di][6],
                        "score": round(float(d_iou_this), 3),
                        "kind": "diffuse",
                    }
                )

        # Include standalone mask candidates for manual inspection / slot override
        for _, _, mh, _, _, _, mw, mh_dim, mstore in ms[:3]:
            candidates.append(
                {
                    "id": f"mask_{mh[:8]}",
                    "label": f"Mask Only {mh[:8]} ({mw}x{mh_dim} · {mstore.replace('.ttpf', '')})",
                    "targetHash": mh,
                    "targetStore": mstore,
                    "maskHash": mh,
                    "maskStore": mstore,
                    "width": mw,
                    "height": mh_dim,
                    "score": round(float(ms[0][0]), 3),
                    "kind": "mask",
                }
            )

        best_diff_c = next((c for c in candidates if c["kind"] == "diffuse"), None)
        best_mask = (ms[0][2], ms[0][3], ms[0][0], ms[0][8]) if ms else None
        if not best_mask and best_diff_c and best_diff_c.get("maskHash"):
            best_mask = (
                str(best_diff_c["maskHash"]),
                "",
                float(best_diff_c["score"]),
                str(best_diff_c.get("maskStore") or store_for_hash(str(best_diff_c["maskHash"]))),
            )

        matched[vid] = {
            "diff_hash": best_diff_c["targetHash"] if best_diff_c else None,
            "diff_path": best_diff_c.get("targetPath") if best_diff_c else None,
            "diff_store": best_diff_c["targetStore"] if best_diff_c else None,
            "diff_score": best_diff_c["score"] if best_diff_c else 0.0,
            "mask_hash": best_mask[0] if best_mask else None,
            "mask_store": best_mask[3] if best_mask else None,
            "mask_score": round(float(best_mask[2]), 3) if best_mask else 0.0,
            "candidates": candidates,
        }
    return matched


def main() -> int:
    parser = argparse.ArgumentParser(description="Build studio/public/local_vehicles UV2 library & 2048px GFX templates.")
    parser.add_argument("--game", default=os.environ.get("GTA6_GAME_DIR", ""), help="Path to GTA VI game folder")
    parser.add_argument("--vicerpf", default=os.environ.get("VICERPF_EXE", "vicerpf"), help="Path to vicerpf executable")
    parser.add_argument("--out", default="studio/public/local_vehicles", help="Output directory")
    parser.add_argument("--work", default="", help="Scratch working folder for extracted .zft/.glb/.ttpf files")
    parser.add_argument("--store-dir", action="append", default=[], help="Extra store PNG directories to include during --match-hashes")
    parser.add_argument("--skip-convert", action="store_true", help="Reuse already extracted files inside --work without running vicerpf")
    parser.add_argument("--match-only", action="store_true", help="Reuse existing --out vehicle directories and only re-run hash matching")
    parser.add_argument("--match-hashes", action="store_true", help="Scan ttdb_vehicles*.ttpf (2048x2048 & 1024x1024) to auto-map diffuse & mask hashes")
    parser.add_argument("--templates", action="store_true", help="Generate 2048x2048 3D-labeled transparent GFX template PNG per vehicle")
    parser.add_argument("--templates-zip", default="", help="Optional output ZIP path packing all generated 2048x2048 templates by category (for GitHub Releases)")
    args = parser.parse_args()

    out_root = Path(args.out).resolve()
    out_root.mkdir(parents=True, exist_ok=True)
    work_dir = Path(args.work).resolve() if args.work else (out_root.parent / ".extract_work")
    work_dir.mkdir(parents=True, exist_ok=True)

    if not args.skip_convert and not args.match_only:
        if not args.game:
            print("Error: --game <GTA6_GAME_DIR> (or env GTA6_GAME_DIR) is required unless --skip-convert or --match-only is set.", file=sys.stderr)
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
            print("[3/4] Converting ttdb_vehicles*.ttpf for hash matching...", flush=True)
            for store_name in ("ttdb_vehicles.ttpf", "ttdb_vehicles_loose_0_1.ttpf", "ttdb_vehicles_loose_1_1.ttpf"):
                store_path = Path(args.game) / "data" / "ttdb" / "vehicles" / store_name
                if store_path.exists():
                    run_vicerpf(args.vicerpf, ["convert", str(store_path), "-o", str(work_dir / "stores" / store_name)])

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

    common = [] if args.match_only else sorted(set(glbs) & set(zfts))
    print(
        f"[build] {'Reusing existing out_root vehicles (--match-only)' if args.match_only else f'Patching UV2 & 3D panel classification across {len(common)} GLB+ZFT pairs'}...",
        flush=True,
    )

    built_ids: list[str] = []
    categories: dict[str, str] = {}
    labels_by_id: dict[str, str] = {}
    want_tpl = bool(args.templates or args.templates_zip)
    t0 = time.time()

    if args.match_only:
        for vid, prev in existing_index.items():
            if (out_root / vid / "heatmap.png").exists():
                built_ids.append(vid)
                categories[vid] = str(prev.get("category") or "Other")
                labels_by_id[vid] = str(prev.get("label") or vid)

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

        prim_batches: list[dict[str, Any]] = []
        for mi in range(min(2, len(gltf.get("meshes", [])))):
            joint_names = resolve_joint_names(gltf, mi)
            for pr in gltf["meshes"][mi].get("primitives", []):
                mat_name = mats[pr["material"]].get("name", "") if "material" in pr else ""
                attrs = pr.get("attributes", {})
                if "TEXCOORD_0" not in attrs or "POSITION" not in attrs or "indices" not in pr:
                    continue
                sh_match = PAINT_SHADER_RE.search(mat_name)
                if not sh_match:
                    continue
                shader_idx = int(sh_match.group(1))

                uv0, uv0_off = read_accessor(gltf, bdata, attrs["TEXCOORD_0"])
                v_cnt = len(uv0)
                if v_cnt < 100:
                    continue

                loc = find_uv0_location(zft, uv0)
                if loc is None:
                    continue
                uv0_kind, base = loc
                uv0_bytes = v_cnt * 8 if uv0_kind == "f32" else v_cnt * 4
                off2 = base + uv0_bytes + v_cnt * 4
                if off2 + v_cnt * 4 > len(zft):
                    continue

                uv2 = np.frombuffer(zft, dtype="<i2", count=v_cnt * 2, offset=off2).reshape(v_cnt, 2) / 8192.0
                tri_idx, _ = read_accessor(gltf, bdata, pr["indices"])
                tri_idx = tri_idx.flatten().reshape(-1, 3)

                u0, u1, u2 = uv2[tri_idx[:, 0]], uv2[tri_idx[:, 1]], uv2[tri_idx[:, 2]]
                in_t = (
                    (u0[:, 0] >= -0.03) & (u0[:, 0] <= 1.03) & (u0[:, 1] >= -0.03) & (u0[:, 1] <= 1.03) &
                    (u1[:, 0] >= -0.03) & (u1[:, 0] <= 1.03) & (u1[:, 1] >= -0.03) & (u1[:, 1] <= 1.03) &
                    (u2[:, 0] >= -0.03) & (u2[:, 0] <= 1.03) & (u2[:, 1] >= -0.03) & (u2[:, 1] <= 1.03)
                )
                areas = np.abs((u1[:, 0] - u0[:, 0]) * (u2[:, 1] - u0[:, 1]) - (u2[:, 0] - u0[:, 0]) * (u1[:, 1] - u0[:, 1])) * 0.5
                valid_tri_mask = in_t & (areas > 1e-7)
                n_val = int(np.sum(valid_tri_mask))
                area_sum = float(np.sum(areas[valid_tri_mask]))
                tri_ratio = n_val / max(1, len(tri_idx))
                diff = float(np.median(np.abs(uv2 - uv0)))
                if diff < 0.02 or n_val < 30 or area_sum < 0.015:
                    continue

                bones = None
                if "JOINTS_0" in attrs:
                    j_arr, _ = read_accessor(gltf, bdata, attrs["JOINTS_0"])
                    bones = j_arr[:, 0]

                if shader_idx > 0:
                    is_sultan_doors = vid == "sultan" and mat_name == "drawable0_shader1"
                    if not is_sultan_doors and (n_val < 120 or area_sum < 0.04 or tri_ratio < 0.25):
                        continue
                    if bones is not None and joint_names:
                        used_j = {joint_names[int(ji)] for ji in np.unique(bones) if int(ji) < len(joint_names)}
                        if used_j and all(EXCLUDED_JOINT_RE.match(jn) for jn in used_j):
                            continue

                uv2_bytes = uv2.astype("<f4").tobytes()
                bdata[uv0_off : uv0_off + len(uv2_bytes)] = uv2_bytes
                pr["material"] = livery_mat_idx

                pos, _ = read_accessor(gltf, bdata, attrs["POSITION"])

                prim_batches.append(
                    {
                        "uv2": uv2,
                        "pos": pos,
                        "idx": tri_idx[valid_tri_mask],
                        "bones": bones,
                        "joint_names": joint_names,
                    }
                )

        if not prim_batches:
            continue

        known = KNOWN_LIVERY_MAP.get(vid, {})
        prev = existing_index.get(vid, {})
        dname = display_names.get(vid)
        v_label = known.get("display") or prev.get("label") or (f"{dname} ({vid})" if dname else f"{vid.capitalize()} ({vid})")
        labels_by_id[vid] = v_label

        front_is_neg_z, _ = classify_triangles_for_prims(prim_batches)
        vdir = out_root / vid
        vdir.mkdir(parents=True, exist_ok=True)
        tpl_out = (vdir / "template_2048.png") if want_tpl else None
        render_uv_assets(
            prim_batches,
            front_is_neg_z,
            vid,
            v_label,
            vdir / "wireframe.png",
            vdir / "heatmap.png",
            tpl_out,
        )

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
            print(f"  [{idx_v+1}/{len(common)}] built ({time.time()-t0:.1f}s)", flush=True)

    matched_hashes: dict[str, dict[str, Any]] = {}
    if args.match_hashes:
        store_dirs: list[Path] = [Path(p).resolve() for p in args.store_dir if Path(p).is_dir()]
        for pat in ("ttdb_vehicles*.ttpf", "ttdb_loose*", "ttdb_base*"):
            for p in glob.glob(str(work_dir / "**" / pat), recursive=True):
                pd = Path(p)
                if pd.is_dir() and pd not in store_dirs:
                    store_dirs.append(pd)
        if store_dirs:
            matched_hashes = match_vehicle_hashes(out_root, built_ids, store_dirs)
            print(f"[match] Mapped stock hashes for {len(matched_hashes)}/{len(built_ids)} vehicles.", flush=True)

    entries: list[dict[str, Any]] = []
    for vid in built_ids:
        known = KNOWN_LIVERY_MAP.get(vid, {})
        prev = existing_index.get(vid, {})
        label = labels_by_id.get(vid, vid)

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
        if want_tpl or (out_root / vid / "template_2048.png").exists():
            entry["template_2048"] = f"/local_vehicles/{vid}/template_2048.png"

        liveries = list(known.get("liveries") or [])
        m_info = matched_hashes.get(vid, {})
        default_diff = known.get("defaultTargetHash") or m_info.get("diff_hash") or prev.get("defaultTargetHash")
        default_mask = known.get("defaultMaskHash") or m_info.get("mask_hash") or prev.get("defaultMaskHash")

        if default_diff:
            entry["defaultTargetHash"] = default_diff
            entry["defaultTargetStore"] = (
                m_info.get("diff_store")
                if m_info.get("diff_hash") == default_diff and m_info.get("diff_store")
                else store_for_hash(default_diff)
            )
        if default_mask:
            entry["defaultMaskHash"] = default_mask
            entry["defaultMaskStore"] = (
                m_info.get("mask_store")
                if m_info.get("mask_hash") == default_mask and m_info.get("mask_store")
                else store_for_hash(default_mask)
            )

        candidates_out: list[dict[str, Any]] = []
        seen_cand_hashes: set[str] = set()
        known_mask_hashes: set[str] = {h for h in [default_mask] if isinstance(h, str) and len(h) == 16}
        for kl in liveries:
            kh = kl.get("targetHash")
            kmask = kl.get("maskHash")
            if isinstance(kmask, str) and len(kmask) == 16:
                known_mask_hashes.add(kmask)
            if isinstance(kh, str) and len(kh) == 16 and kh not in seen_cand_hashes:
                seen_cand_hashes.add(kh)
                kstore = str(kl.get("targetStore") or store_for_hash(kh))
                candidates_out.append(
                    {
                        "id": str(kl.get("id") or f"preset_{kh[:8]}"),
                        "label": str(kl.get("label") or f"Preset {kh[:8]}"),
                        "targetHash": kh,
                        "targetStore": kstore,
                        **({"maskHash": kmask, "maskStore": kl.get("maskStore") or store_for_hash(kmask)} if kmask else {}),
                        "kind": "preset",
                    }
                )

        copied_stock = 0
        for cand in m_info.get("candidates") or []:
            ch = str(cand.get("targetHash") or "")
            if not ch or ch in seen_cand_hashes:
                continue
            if cand.get("kind") == "diffuse" and ch in known_mask_hashes:
                continue
            seen_cand_hashes.add(ch)
            clean_cand = {k: v for k, v in cand.items() if k != "targetPath"}
            candidates_out.append(clean_cand)
            cpath = cand.get("targetPath")
            if cand.get("kind") == "diffuse" and copied_stock < 3 and cpath and Path(cpath).exists():
                if not any(l.get("targetHash") == ch for l in liveries):
                    ldir = out_root / vid / "liveries"
                    ldir.mkdir(parents=True, exist_ok=True)
                    dst_png = ldir / f"stock_{ch[:8]}.png"
                    if not dst_png.exists():
                        shutil.copy2(cpath, dst_png)
                    copied_stock += 1
                    liv_entry: dict[str, Any] = {
                        "id": f"stock_{ch[:8]}",
                        "label": f"Auto-Matched {cand.get('width', 2048)}px ({ch[:8]})",
                        "image": f"/local_vehicles/{vid}/liveries/{dst_png.name}",
                        "targetHash": ch,
                        "targetStore": cand.get("targetStore") or store_for_hash(ch),
                    }
                    if cand.get("maskHash"):
                        liv_entry["maskHash"] = cand["maskHash"]
                        liv_entry["maskStore"] = cand.get("maskStore") or store_for_hash(cand["maskHash"])
                    liveries.append(liv_entry)

        if not m_info and prev.get("hashCandidates"):
            candidates_out = list(prev["hashCandidates"])
        if not liveries and prev.get("liveries"):
            liveries = list(prev["liveries"])

        if liveries:
            entry["liveries"] = liveries
        if candidates_out:
            entry["hashCandidates"] = candidates_out

        entries.append(entry)

    priority = {"sultan": 0, "elegy": 1, "akane": 2}
    entries.sort(key=lambda e: (priority.get(e["id"], 99), e["label"].lower()))

    (out_root / "index.json").write_text(json.dumps(entries, indent=2) + "\n", encoding="utf-8")

    if args.templates_zip:
        zip_path = Path(args.templates_zip).resolve()
        zip_path.parent.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
            readme_txt = (
                "VITASHA-Custom 1:1 UV2 GFX Templates Pack (2048x2048 Transparent PNG)\n"
                "======================================================================\n\n"
                "Color Guide:\n"
                "  - HOOD   : Violet (#a78bfa)\n"
                "  - ROOF   : Emerald (#34d399)\n"
                "  - LEFT   : Cyan (#38bdf8)\n"
                "  - RIGHT  : Pink (#f472b6)\n"
                "  - TRUNK  : Amber (#fbbf24)\n"
                "  - FRONT  : Coral (#fb7185)\n"
                "  - REAR   : Blue (#60a5fa)\n"
                "  - Arrow  : Points toward the FRONT (-Z) of the vehicle inside each panel\n\n"
                "How to use:\n"
                "  1. Open <Category>/<vehicle_id>_uv_2048.png in Photoshop, Clip Studio Paint, GIMP, or ibisPaint.\n"
                "  2. Keep this template layer on top at ~35% opacity as your placement guide.\n"
                "  3. Paint your itasha decal artwork on layers underneath on a transparent canvas.\n"
                "  4. Hide the template layer and export a 2048x2048 transparent PNG.\n"
                "  5. Load it in VITASHA Custom Studio (+ Decal -> Full 1:1) to preview in 3D and pack for VODKA/larp.\n"
            )
            zf.writestr("README.txt", readme_txt)
            catalog_list = [
                {
                    "id": e["id"],
                    "label": e["label"],
                    "category": e["category"],
                    "file": f"{re.sub(r'[^a-zA-Z0-9_-]', '_', e['category'])}/{e['id']}_uv_2048.png",
                    "defaultTargetHash": e.get("defaultTargetHash"),
                    "defaultMaskHash": e.get("defaultMaskHash"),
                }
                for e in entries
            ]
            zf.writestr("templates_manifest.json", json.dumps(catalog_list, indent=2) + "\n")
            for e in entries:
                vid = e["id"]
                tpl_file = out_root / vid / "template_2048.png"
                if tpl_file.exists():
                    cat_dir = re.sub(r"[^a-zA-Z0-9_-]", "_", str(e["category"]))
                    zf.write(tpl_file, arcname=f"{cat_dir}/{vid}_uv_2048.png")
        print(f"[zip] Packaged {len(entries)} GFX templates -> {zip_path}", flush=True)

    print(f"DONE! Built {len(entries)} vehicles in {time.time()-t0:.1f}s.", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
