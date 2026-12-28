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
import xml.etree.ElementTree as ET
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


def resolve_vicerpf_exe(cli_arg: str = "") -> str:
    """Finds vicerpf.exe from CLI override, env VICERPF_EXE, C:\\Games\\gta6-emu, ViceHook, or PATH."""
    if cli_arg and cli_arg != "vicerpf":
        return cli_arg
    env_exe = os.environ.get("VICERPF_EXE", "").strip()
    if env_exe and Path(env_exe).is_file():
        return env_exe

    emu_root = Path(r"C:\Games\gta6-emu")
    if emu_root.is_dir():
        candidates: list[tuple[tuple[int, ...], float, str]] = []
        for exe in emu_root.glob("vicerpf-*\\**\\vicerpf.exe"):
            m = re.search(r"vicerpf-v?(\d+(?:\.\d+)*)", str(exe), re.IGNORECASE)
            ver = tuple(int(p) for p in m.group(1).split(".")) if m else (0,)
            candidates.append((ver, exe.stat().st_mtime, str(exe)))
        if candidates:
            candidates.sort(key=lambda r: (r[0], r[1]), reverse=True)
            return candidates[0][2]

    local_app = os.environ.get("LOCALAPPDATA", "")
    if local_app:
        vh_exe = Path(local_app) / "ViceHook" / "vicerpf" / "vicerpf.exe"
        if vh_exe.is_file():
            return str(vh_exe)

    return cli_arg or "vicerpf"


PAINT_SHADER_RE = re.compile(r"shader([012])(?:_|$)")
EXCLUDED_JOINT_RE = re.compile(
    r"^(?:window|windscreen|foglight|headlight(?!case)|brakelight|indicator|reverselight|taillight|doorlight)",
    re.IGNORECASE,
)
NON_BODY_TRI_JOINT_RE = re.compile(
    r"(wheel|tire|tyre|archliner|arcliner|brake|caliper|disc|hub|glass|window|windscreen|"
    r"^(?:foglight|headlight(?!case)|brakelight|indicator|reverselight|taillight|doorlight)|"
    r"interior|seat|dash|doorcard|doorcad|doorpad|steering|shifter|handbrake|pedal|"
    r"exhaust_pipe|exhaust_mid|engine|radiator|intercooler|belt|suspension|subframe|"
    r"drivetrain|driveshaft|slipjoint|axle|anti_roll|shock|bumpstop|"
    r"deform_skinbone|cmn_suspension|spacer_sus|control_arm)",
    re.IGNORECASE,
)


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


def find_uv0_location_fallback(
    zft: bytes,
    uv0: np.ndarray,
    tri_idx: np.ndarray,
    claimed_ranges: list[tuple[int, int]],
) -> tuple[str, int] | None:
    """Fallback locator for collapsed TEXCOORD_0 primitives using SOA boundaries and UV2 geometry."""
    v = len(uv0)
    if v < 16 or len(tri_idx) == 0:
        return None
    uv_i = np.round(uv0 * 8192.0).astype(np.int64)
    if not np.all((uv_i >= -32768) & (uv_i <= 32767)):
        return None
    pat = uv_i[:16].astype("<i2").tobytes()
    first4 = pat[:4]
    in_rng = np.max(np.abs(uv0), axis=1) < 3.9
    if not np.any(in_rng):
        return None
    best: tuple[float, int] | None = None
    pos = 0
    while True:
        h = zft.find(pat, pos)
        if h == -1 or h + v * 4 > len(zft):
            break
        pos = h + 4
        if h >= 4 and zft[h - 4 : h] == first4:
            continue
        if any(lo <= h < hi for lo, hi in claimed_ranges):
            continue
        chk = np.frombuffer(zft, dtype="<i2", count=v * 2, offset=h).reshape(v, 2) / 8192.0
        match_frac = float(np.mean(np.max(np.abs(chk[in_rng] - uv0[in_rng]), axis=1) < 0.003))
        if match_frac < 0.98:
            continue
        off2 = h + v * 8
        if off2 + v * 4 > len(zft):
            continue
        uv2 = np.frombuffer(zft, dtype="<i2", count=v * 2, offset=off2).reshape(v, 2) / 8192.0
        u0, u1, u2 = uv2[tri_idx[:, 0]], uv2[tri_idx[:, 1]], uv2[tri_idx[:, 2]]
        e_max = np.maximum(
            np.linalg.norm(u1 - u0, axis=1),
            np.maximum(np.linalg.norm(u2 - u1, axis=1), np.linalg.norm(u0 - u2, axis=1)),
        )
        ar = (
            np.abs(
                (u1[:, 0] - u0[:, 0]) * (u2[:, 1] - u0[:, 1])
                - (u2[:, 0] - u0[:, 0]) * (u1[:, 1] - u0[:, 1])
            )
            * 0.5
        )
        in_t = (
            np.all((u0 >= -0.03) & (u0 <= 1.03), axis=1)
            & np.all((u1 >= -0.03) & (u1 <= 1.03), axis=1)
            & np.all((u2 >= -0.03) & (u2 <= 1.03), axis=1)
        )
        vm = in_t & (ar > 1e-7) & (e_max < 0.35)
        nv = int(np.sum(vm))
        if nv < 30:
            continue
        score = match_frac * 1000.0 + float(nv)
        if best is None or score > best[0]:
            best = (score, h)
    return ("int16", best[1]) if best is not None else None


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
    all_cent_z = np.concatenate(
        [((b["pos"][b["idx"][:, 0], 2] + b["pos"][b["idx"][:, 1], 2] + b["pos"][b["idx"][:, 2], 2]) / 3.0) for b in prim_batches]
    )
    pmin = all_pos.min(axis=0)
    pmax = all_pos.max(axis=0)
    x_mid = float((pmin[0] + pmax[0]) * 0.5)
    x_span = max(0.01, float(pmax[0] - pmin[0]))
    z_min, z_max = float(pmin[2]), float(pmax[2])
    z_span = max(0.01, z_max - z_min)
    # Use 2nd..98th percentile Z body core so cab-over trucks / long tow hitches don't skew hood/roof splits
    zp2, zp98 = float(np.percentile(all_cent_z, 2)), float(np.percentile(all_cent_z, 98))
    body_z_min, body_z_max = (zp2, zp98) if (zp98 - zp2) < z_span * 0.78 else (z_min, z_max)
    body_z_span = max(0.01, body_z_max - body_z_min)
    z_mid_body = (body_z_min + body_z_max) * 0.5
    y_min, y_max = float(pmin[1]), float(pmax[1])
    y_span = max(0.01, y_max - y_min)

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
    hood_end_z = (body_z_min + body_z_span * 0.36) if front_is_neg_z else (body_z_max - body_z_span * 0.36)
    trunk_start_z = (body_z_min + body_z_span * 0.72) if front_is_neg_z else (body_z_max - body_z_span * 0.72)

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

            # Position determines left/right body flank so inward mirrors/vents on right don't flip left
            if cx < x_mid - 0.12:
                side_label = "body_left"
            elif cx > x_mid + 0.12:
                side_label = "body_right"
            else:
                side_label = "body_left" if nx <= 0 else "body_right"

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
            elif ax >= ay * 0.72 and ax >= az * 0.72:
                labels[ti] = side_label
            elif ny > 0.28 and ay >= az * 0.85:
                in_hood = cz < hood_end_z if front_is_neg_z else cz > hood_end_z
                in_trunk = cz > trunk_start_z if front_is_neg_z else cz < trunk_start_z
                # High top-of-cab surfaces belong to roof even on cab-over trucks/kei vans
                if cy > y_min + y_span * 0.68:
                    labels[ti] = "roof"
                elif in_hood:
                    labels[ti] = "hood"
                elif in_trunk:
                    labels[ti] = "trunk"
                elif cy > y_min + y_span * 0.45:
                    labels[ti] = "roof"
                else:
                    labels[ti] = side_label
            elif abs(cx - x_mid) > x_span * 0.28 and ax >= az * 0.55 and az < 0.50:
                labels[ti] = side_label
            else:
                is_front_norm = nz < 0 if front_is_neg_z else nz > 0
                in_front_half = cz < z_mid_body if front_is_neg_z else cz > z_mid_body
                if is_front_norm and in_front_half:
                    labels[ti] = "front_bumper"
                elif (not is_front_norm) and (not in_front_half):
                    labels[ti] = "rear_bumper"
                elif abs(cx - x_mid) > x_span * 0.22 and ax > 0.25:
                    labels[ti] = side_label
                else:
                    labels[ti] = "front_bumper" if in_front_half else "rear_bumper"

        b["labels"] = labels

    return front_is_neg_z, {}


ZONE_DISPLAY_LABELS: dict[str, str] = {
    "hood": "Hood",
    "roof": "Roof",
    "trunk": "Trunk",
    "body_left": "Body Left",
    "body_right": "Body Right",
    "front_bumper": "Front Bumper",
    "rear_bumper": "Rear Bumper",
    "spoiler": "Spoiler",
    "full_uv": "Full UV Canvas",
}


def compute_panel_uv_zones(
    prim_batches: list[dict[str, Any]],
) -> dict[str, dict[str, Any]]:
    """Derives real per-panel [0..1] UV bounding boxes from classified triangles, ignoring stray UV shards."""
    panel_pts: dict[str, list[tuple[float, float, float, float, float, float]]] = {}
    for b in prim_batches:
        uv2 = b["uv2"]
        tri_idx = b["idx"]
        labels = b["labels"]
        for ti, (ia, ib, ic) in enumerate(tri_idx):
            lbl = labels[ti]
            if lbl not in ZONE_DISPLAY_LABELS or lbl == "full_uv":
                continue
            u0, v0 = float(uv2[ia, 0]), float(uv2[ia, 1])
            u1, v1 = float(uv2[ib, 0]), float(uv2[ib, 1])
            u2, v2 = float(uv2[ic, 0]), float(uv2[ic, 1])
            area_uv = max(1e-7, abs((u1 - u0) * (v2 - v0) - (u2 - u0) * (v1 - v0)) * 0.5)
            umin = max(0.0, min(1.0, min(u0, u1, u2)))
            umax = max(0.0, min(1.0, max(u0, u1, u2)))
            vmin = max(0.0, min(1.0, min(v0, v1, v2)))
            vmax = max(0.0, min(1.0, max(v0, v1, v2)))
            cu = max(0.0, min(1.0, (u0 + u1 + u2) / 3.0))
            cv = max(0.0, min(1.0, (v0 + v1 + v2) / 3.0))
            panel_pts.setdefault(lbl, []).append((umin, vmin, umax, vmax, cu, cv, area_uv))  # type: ignore[arg-type]

    zones_out: dict[str, dict[str, Any]] = {}
    for lbl, pts in panel_pts.items():
        if len(pts) < 12:
            continue
        arr = np.array(pts, dtype=np.float32)
        total_area = float(arr[:, 6].sum())
        if total_area < 0.0015:
            continue

        # Isolate primary contiguous UV island via 24x24 connected component BFS from peak cell
        gsz = 24
        gx = np.clip((arr[:, 4] * gsz).astype(int), 0, gsz - 1)
        gy = np.clip((arr[:, 5] * gsz).astype(int), 0, gsz - 1)
        grid = np.zeros((gsz, gsz), dtype=np.float32)
        np.add.at(grid, (gy, gx), arr[:, 6])
        peak_val = float(grid.max())
        py, px = np.unravel_index(int(np.argmax(grid)), grid.shape)
        thresh = max(1e-6, peak_val * 0.04)
        comp = np.zeros((gsz, gsz), dtype=bool)
        queue: list[tuple[int, int]] = [(int(py), int(px))]
        comp[int(py), int(px)] = True
        while queue:
            cy_i, cx_i = queue.pop()
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    if dy == 0 and dx == 0:
                        continue
                    ny_i, nx_i = cy_i + dy, cx_i + dx
                    if 0 <= ny_i < gsz and 0 <= nx_i < gsz and not comp[ny_i, nx_i] and grid[ny_i, nx_i] >= thresh:
                        comp[ny_i, nx_i] = True
                        queue.append((ny_i, nx_i))

        kept = comp[gy, gx]
        if int(np.sum(kept)) < max(8, len(arr) // 5):
            kept = grid[gy, gx] >= thresh
        sub = arr[kept] if int(np.sum(kept)) >= 8 else arr

        pad = 0.008
        x0 = max(0.0, min(0.98, float(sub[:, 0].min()) - pad))
        y0 = max(0.0, min(0.98, float(sub[:, 1].min()) - pad))
        x1 = max(x0 + 0.02, min(1.0, float(sub[:, 2].max()) + pad))
        y1 = max(y0 + 0.02, min(1.0, float(sub[:, 3].max()) + pad))
        _, rgb = PANEL_STYLES.get(lbl, PANEL_STYLES["trim"])
        zones_out[lbl] = {
            "id": lbl,
            "label": ZONE_DISPLAY_LABELS[lbl],
            "x": round(x0, 4),
            "y": round(y0, 4),
            "width": round(min(1.0 - x0, x1 - x0), 4),
            "height": round(min(1.0 - y0, y1 - y0), 4),
            "color": f"#{rgb[0]:02x}{rgb[1]:02x}{rgb[2]:02x}",
        }

    zones_out["full_uv"] = {
        "id": "full_uv",
        "label": "Full UV Canvas",
        "x": 0.0,
        "y": 0.0,
        "width": 1.0,
        "height": 1.0,
        "color": "#94a3b8",
    }
    return zones_out


def render_uv_assets(
    prim_batches: list[dict[str, Any]],
    front_is_neg_z: bool,
    vid: str,
    label: str,
    wf_out: Path,
    hm_out: Path,
    template_2048_out: Path | None = None,
) -> dict[str, dict[str, Any]]:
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
    panel_zones = compute_panel_uv_zones(prim_batches)

    if template_2048_out is None:
        return panel_zones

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
    return panel_zones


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


def rev16_hex(val: str) -> str:
    h = val.strip().lower()
    if len(h) == 16 and re.fullmatch(r"[0-9a-f]{16}", h):
        return bytes.fromhex(h)[::-1].hex()
    return ""


def is_nonzero_hash16(h: str) -> bool:
    return bool(h) and len(h) == 16 and h != "0" * 16


def load_texture_labels(labels_tsv: Path | None) -> dict[str, list[tuple[str, str]]]:
    """Parses vicerpf texture-labels.tsv into per-model (hash16, label) lists."""
    out: dict[str, list[tuple[str, str]]] = {}
    if not labels_tsv or not labels_tsv.is_file():
        return out
    try:
        lines = labels_tsv.read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        return out
    for line in lines:
        if "\t" not in line:
            continue
        h, lbl = line.split("\t", 1)
        h = h.strip().lower()
        lbl = lbl.strip()
        if not re.fullmatch(r"[0-9a-f]{16}", h):
            continue
        m = re.match(r"^([a-z0-9_]+)/(?:livery|sticker)_", lbl, re.IGNORECASE)
        if m:
            out.setdefault(m.group(1).lower(), []).append((h, lbl))
    return out


def load_lang_strings(lang_dir: Path | None, catalog_sp_path: Path | None = None) -> dict[str, str]:
    """Loads 0x-prefixed text keys from extracted *.json tables and chains catalog_sp _0x00000106 -> Mod Shop names."""
    out: dict[str, str] = {}
    if not lang_dir or not lang_dir.is_dir():
        return out
    for jp in glob.glob(str(lang_dir / "**" / "*.json"), recursive=True):
        try:
            data = json.loads(Path(jp).read_text(encoding="utf-8"))
        except Exception:
            continue
        if not isinstance(data, dict):
            continue
        for k, v in data.items():
            if isinstance(k, str) and isinstance(v, str) and k.startswith("0x") and v.strip():
                out[k.lower()] = v.strip()

    if catalog_sp_path and catalog_sp_path.is_file():
        try:
            c_root = ET.parse(catalog_sp_path).getroot()
            type_priority = {"0x00dca6e6": 0, "0x73186832": 1, "0x1e32a1bb": 2}
            part_to_catalog: dict[str, str] = {}
            for item in c_root.findall('.//Item[@type="_0x00000101"]'):
                cat_key = (item.findtext("_0x6098A50E") or "").strip().lower()
                part_id = (item.findtext("_0x063FA3F2/_0x6C42F444") or "").strip().lower()
                if cat_key and part_id and part_id != "0x00000000":
                    part_to_catalog[part_id] = cat_key

            cat_labels: dict[str, str] = {}
            for item in c_root.findall('.//Item[@type="_0x00000106"]'):
                cat_key = (item.findtext("_0x6098A50E") or "").strip().lower()
                if not cat_key:
                    continue
                best_rank = 99
                best_txt = ""
                for row in item.findall("./_0x063FA3F2/_0xC9B8217D/Item"):
                    t_hash = (row.findtext("type") or "").strip().lower()
                    rank = type_priority.get(t_hash, 99)
                    if rank >= best_rank:
                        continue
                    str_hash = (row.findtext("_0x33429E55/Item") or "").strip().lower()
                    resolved = out.get(str_hash, "").strip()
                    if resolved and resolved != "Mystery Paint Job":
                        best_rank = rank
                        best_txt = resolved
                if best_txt:
                    cat_labels[cat_key] = best_txt
                    out.setdefault(cat_key, best_txt)

            for part_id, cat_key in part_to_catalog.items():
                if cat_key in cat_labels:
                    out.setdefault(part_id, cat_labels[cat_key])
        except Exception:
            pass

    return out


def resolve_vehicle_hash_labels(
    meta_dir: Path | None,
    vid: str,
    lang_strings: dict[str, str],
) -> tuple[dict[str, str], dict[str, str]]:
    """Returns (infostr_id -> label, diff_hash16 -> label) for a vehicle from vehicleinfo + vehicleinfostr."""
    slot_meta = load_vehicleinfo_slot_meta(meta_dir, vid, lang_strings)
    hash_to_label: dict[str, str] = {}
    for diff_h, mask_h, inf_name in load_vehicleinfostr_pairs(meta_dir, vid):
        lbl = slot_meta.get(inf_name, "")
        if lbl and diff_h:
            hash_to_label[diff_h] = lbl
        if lbl and mask_h:
            hash_to_label.setdefault(mask_h, lbl)
    return slot_meta, hash_to_label


def load_vehicleinfo_slot_meta(
    meta_dir: Path | None,
    vid: str,
    lang_strings: dict[str, str],
) -> dict[str, str]:
    """Maps vehicleinfostr record id (e.g. 0x755D5EEE) -> readable Slot # + label tag."""
    if not meta_dir or not meta_dir.is_dir():
        return {}
    vi_path = meta_dir / vid / "vehicleinfo.zmt.xml"
    if not vi_path.is_file():
        return {}
    try:
        root = ET.parse(vi_path).getroot()
    except Exception:
        return {}

    wrap_to_infostr: dict[str, str] = {}
    for w in root.findall(".//Item[@type='_0x44CC9D8C']"):
        wname = (w.findtext("name") or "").strip().lower()
        inf_id = (w.findtext("data") or "").strip().lower()
        if wname and inf_id:
            wrap_to_infostr[wname] = inf_id

    part_info: dict[str, tuple[str, str]] = {}
    for p in root.findall(".//Item[@type='_0x0CAEF606']"):
        slot = (p.findtext("slot") or "").strip().lower()
        if slot != "0x46268fee":
            continue
        pname = (p.findtext("name") or "").strip().lower()
        lbl_h = (p.findtext("_0x73B59518") or "").strip()
        first_wrap = (p.findtext("_0x61E1E572/Item") or "").strip().lower()
        if pname and first_wrap:
            part_info[pname] = (lbl_h, first_wrap)

    kit_order: dict[str, int] = {}
    for kit in root.findall(".//Item[@type='_0x78814510']"):
        slot_idx = 0
        for child in kit.findall("_0x381BAF1B/Item"):
            ref = (child.text or "").strip().lower()
            if ref in part_info and ref not in kit_order:
                slot_idx += 1
                kit_order[ref] = slot_idx

    out: dict[str, str] = {}
    for pname, (lbl_h, wrap_id) in part_info.items():
        inf_id = wrap_to_infostr.get(wrap_id)
        if not inf_id:
            continue
        idx = kit_order.get(pname)
        idx_prefix = f"Slot #{idx}" if idx else "Livery"
        resolved_txt = lang_strings.get(lbl_h.lower(), "") if lbl_h else ""
        if not resolved_txt:
            resolved_txt = lang_strings.get(pname.lower(), "")
        if resolved_txt:
            out[inf_id] = f"{idx_prefix} · {resolved_txt[:34]}"
        elif lbl_h and lbl_h != "0x00000000":
            out[inf_id] = f"{idx_prefix} ({lbl_h})"
        else:
            out[inf_id] = idx_prefix
    return out


def load_vehicleinfostr_pairs(meta_dir: Path | None, vid: str) -> list[tuple[str, str, str]]:
    """Reads byte-reversed (diffuse_hash, mask_hash, infostr_name) tuples from <meta_dir>/<vid>/vehicleinfostr.zmt.xml."""
    if not meta_dir or not meta_dir.is_dir():
        return []
    vstr = meta_dir / vid / "vehicleinfostr.zmt.xml"
    if not vstr.is_file():
        return []
    try:
        root = ET.parse(vstr).getroot()
    except Exception:
        return []
    pairs: list[tuple[str, str, str]] = []
    seen: set[tuple[str, str]] = set()
    for item in root.findall(".//Item[@type='_0xB07176AB']") + root.findall(".//Item[@type='_0xD62C0436']"):
        inf_name = (item.findtext("name") or "").strip().lower()
        diff_h = rev16_hex(item.findtext("_0x5985B36D") or "")
        mask_h = rev16_hex(item.findtext("_0x8AA8268C") or "")
        if not is_nonzero_hash16(diff_h) and not is_nonzero_hash16(mask_h):
            continue
        pair = (diff_h if is_nonzero_hash16(diff_h) else "", mask_h if is_nonzero_hash16(mask_h) else "")
        if pair not in seen:
            seen.add(pair)
            pairs.append((pair[0], pair[1], inf_name))
    return pairs


def match_vehicle_hashes(
    out_root: Path,
    built_ids: list[str],
    store_dirs: list[Path],
    size: int = 64,
    meta_dir: Path | None = None,
    labels_tsv: Path | None = None,
    lang_dir: Path | None = None,
    catalog_sp_path: Path | None = None,
) -> dict[str, dict[str, Any]]:
    veh_ids: list[str] = []
    veh_masks: list[np.ndarray] = []
    veh_idx_by_id: dict[str, int] = {}
    for vid in built_ids:
        hp = out_root / vid / "heatmap.png"
        if not hp.exists():
            continue
        arr = np.array(Image.open(hp).convert("RGBA").resize((size, size), Image.Resampling.NEAREST))
        m = arr[:, :, 3] > 20
        if float(m.mean()) < 0.02:
            continue
        veh_idx_by_id[vid] = len(veh_ids)
        veh_ids.append(vid)
        veh_masks.append(m.reshape(-1))

    v_mat = np.stack(veh_masks).astype(np.float32) if veh_ids else np.zeros((0, size * size), dtype=np.float32)
    v_sum = v_mat.sum(axis=1) if veh_ids else np.zeros((0,), dtype=np.float32)

    seen_paths: set[str] = set()
    all_png_by_hash: dict[str, tuple[str, int, int, str]] = {}
    cands: list[tuple[str, int, int]] = []
    for sdir in store_dirs:
        if not sdir.exists():
            continue
        for f in glob.glob(str(sdir / "**" / "*.png"), recursive=True):
            rf = os.path.normcase(os.path.abspath(f))
            if rf in seen_paths:
                continue
            tex_hash = Path(f).stem.split(".")[0].lower()
            if not re.fullmatch(r"[0-9a-f]{16}", tex_hash):
                continue
            try:
                with open(f, "rb") as fp:
                    hdr = fp.read(24)
                if len(hdr) >= 24 and hdr[:8] == b"\x89PNG\r\n\x1a\n":
                    w, h = struct.unpack(">II", hdr[16:24])
                    seen_paths.add(rf)
                    all_png_by_hash.setdefault(tex_hash, (f, int(w), int(h), infer_store_from_path(f, tex_hash)))
                    if (w, h) in TARGET_PNG_DIMS:
                        cands.append((f, int(w), int(h)))
            except OSError:
                continue

    labels_by_model = load_texture_labels(labels_tsv)
    lang_strings = load_lang_strings(lang_dir, catalog_sp_path=catalog_sp_path)
    if lang_strings:
        print(f"[match] Loaded {len(lang_strings)} language strings from {lang_dir}", flush=True)

    def silhouette_score_for_path(vi: int, fpath: str) -> float:
        if vi < 0 or vi >= len(veh_ids):
            return 0.0
        try:
            with Image.open(fpath) as im:
                arr = np.array(im.convert("RGBA").resize((size, size), Image.Resampling.NEAREST))
        except Exception:
            return 0.0
        a_min = int(arr[:, :, 3].min())
        if a_min < 200:
            fg = arr[:, :, 3] > 30
        else:
            c00 = arr[0, 0, :3].astype(np.int16)
            fg = ~np.all(np.abs(arr[:, :, :3].astype(np.int16) - c00) < 18, axis=2)
        f0 = fg.reshape(-1).astype(np.float32)
        f1 = fg[::-1].reshape(-1).astype(np.float32)
        fsum = float(f0.sum())
        if fsum < 1.0:
            return 0.0
        inter = float(max(v_mat[vi] @ f0, v_mat[vi] @ f1))
        return round(inter / max(1.0, float(v_sum[vi]) + fsum - inter), 3)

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
    # Metadata-authoritative matching from vehicleinfostr.zmt.xml + texture-labels.tsv first
    for vid in built_ids:
        vi = veh_idx_by_id.get(vid, -1)
        meta_pairs = load_vehicleinfostr_pairs(meta_dir, vid)
        slot_meta = load_vehicleinfo_slot_meta(meta_dir, vid, lang_strings)
        lbl_rows = labels_by_model.get(vid, [])
        if not meta_pairs and not lbl_rows:
            continue

        existing_entry = matched.setdefault(
            vid,
            {
                "diff_hash": None,
                "diff_path": None,
                "diff_store": None,
                "diff_score": 0.0,
                "mask_hash": None,
                "mask_store": None,
                "mask_score": 0.0,
                "candidates": [],
            },
        )
        cands_out: list[dict[str, Any]] = []
        seen_c: set[str] = set()
        seen_masks: list[tuple[str, str, int, int, str]] = []

        # Collect paired diffuse + mask entries from vehicleinfostr.zmt.xml
        diff_records: list[tuple[int, float, str, str, int, int, str, str | None, str | None, str]] = []
        for diff_h, mask_h, inf_name in meta_pairs:
            slot_tag = slot_meta.get(inf_name, "")
            m_info_tup = all_png_by_hash.get(mask_h) if mask_h else None
            resolved_mask_h = mask_h or None
            resolved_mask_store = m_info_tup[3] if m_info_tup else (store_for_hash(mask_h) if mask_h else None)
            if mask_h and m_info_tup:
                seen_masks.append((mask_h, m_info_tup[3], m_info_tup[1], m_info_tup[2], slot_tag))

            if diff_h:
                d_tup = all_png_by_hash.get(diff_h)
                if d_tup:
                    dpath, dw, dh_dim, dstore = d_tup
                    sc = silhouette_score_for_path(vi, dpath) if vi >= 0 else 0.5
                    diff_records.append((dw * dh_dim, sc, diff_h, dpath, dw, dh_dim, dstore, resolved_mask_h, resolved_mask_store, slot_tag))
                else:
                    diff_records.append((0, 0.25, diff_h, "", 2048, 2048, store_for_hash(diff_h), resolved_mask_h, resolved_mask_store, slot_tag))

        # Prefer highest resolution + higher silhouette IoU among metadata diff_records
        diff_records.sort(key=lambda r: (1 if r[3] else 0, r[0], r[1]), reverse=True)
        for _, sc, dh, dpath, dw, dh_dim, dstore, mh, mstore, slot_tag in diff_records[:8]:
            if dh in seen_c:
                continue
            seen_c.add(dh)
            fallback_mask = mh or (seen_masks[0][0] if seen_masks else None)
            fallback_mstore = mstore or (seen_masks[0][1] if seen_masks else None)
            kind_lbl = f"Masked {dw}x{dh_dim}" if fallback_mask else f"RGBA Maskless {dw}x{dh_dim}"
            prefix = f"{slot_tag} [{kind_lbl}]" if slot_tag else f"Stock [{kind_lbl}]"
            cands_out.append(
                {
                    "id": f"meta_{dh[:8]}",
                    "label": f"{prefix} · {dh[:8]} ({dstore.replace('.ttpf', '')})",
                    "slotLabel": slot_tag or None,
                    "targetHash": dh,
                    "targetStore": dstore,
                    **({"targetPath": dpath} if dpath else {}),
                    "maskHash": fallback_mask,
                    "maskStore": fallback_mstore,
                    "width": dw,
                    "height": dh_dim,
                    "score": round(max(sc, 0.75 if dpath else 0.5), 3),
                    "kind": "diffuse",
                }
            )

        # Merge texture-labels.tsv sticker/livery entries if present on disk
        for lh, lbl_txt in lbl_rows:
            if lh in seen_c:
                continue
            ltup = all_png_by_hash.get(lh)
            if not ltup:
                continue
            lpath, lw, lh_dim, lstore = ltup
            seen_c.add(lh)
            if lw >= 1024 and lh_dim >= 1024:
                cands_out.append(
                    {
                        "id": f"lbl_{lh[:8]}",
                        "label": f"{lbl_txt} ({lw}x{lh_dim} · {lstore.replace('.ttpf', '')})",
                        "slotLabel": lbl_txt,
                        "targetHash": lh,
                        "targetStore": lstore,
                        "targetPath": lpath,
                        "maskHash": seen_masks[0][0] if seen_masks else None,
                        "maskStore": seen_masks[0][1] if seen_masks else None,
                        "width": lw,
                        "height": lh_dim,
                        "score": 0.7,
                        "kind": "diffuse",
                    }
                )

        # Add standalone mask entries for mask-only overrides / multi-tone liveries
        for _, mask_h, inf_name in meta_pairs:
            if not mask_h or mask_h in seen_c:
                continue
            seen_c.add(mask_h)
            mtup = all_png_by_hash.get(mask_h)
            mw, mh_dim = (mtup[1], mtup[2]) if mtup else (2048, 2048)
            mstore = mtup[3] if mtup else store_for_hash(mask_h)
            slot_tag = slot_meta.get(inf_name, "")
            mprefix = f"{slot_tag} · Vector Mask" if slot_tag else "Mask"
            cands_out.append(
                {
                    "id": f"mask_{mask_h[:8]}",
                    "label": f"{mprefix} {mask_h[:8]} ({mw}x{mh_dim} · {mstore.replace('.ttpf', '')})",
                    "slotLabel": slot_tag or None,
                    "targetHash": mask_h,
                    "targetStore": mstore,
                    "maskHash": mask_h,
                    "maskStore": mstore,
                    "width": mw,
                    "height": mh_dim,
                    "score": 0.85,
                    "kind": "mask",
                }
            )
            if len([c for c in cands_out if c["kind"] == "mask"]) >= 4:
                break

        # Append any unique silhouette-matched candidates not already from metadata
        for sc_cand in existing_entry.get("candidates") or []:
            sh = str(sc_cand.get("targetHash") or "")
            if sh and sh not in seen_c:
                seen_c.add(sh)
                cands_out.append(sc_cand)

        if cands_out:
            first_diff = next((c for c in cands_out if c["kind"] == "diffuse"), None)
            first_mask = next((c for c in cands_out if c["kind"] == "mask"), None)
            if first_diff:
                existing_entry["diff_hash"] = first_diff["targetHash"]
                existing_entry["diff_path"] = first_diff.get("targetPath")
                existing_entry["diff_store"] = first_diff["targetStore"]
                existing_entry["diff_score"] = first_diff.get("score", 0.75)
            elif first_mask:
                # Mask-only vehicle: promote primary mask hash so it still appears selectable
                existing_entry["diff_hash"] = first_mask["targetHash"]
                existing_entry["diff_store"] = first_mask["targetStore"]
                existing_entry["diff_score"] = first_mask.get("score", 0.75)
            if first_mask:
                existing_entry["mask_hash"] = first_mask["targetHash"]
                existing_entry["mask_store"] = first_mask["targetStore"]
                existing_entry["mask_score"] = first_mask.get("score", 0.85)
            elif first_diff and first_diff.get("maskHash"):
                existing_entry["mask_hash"] = first_diff["maskHash"]
                existing_entry["mask_store"] = first_diff.get("maskStore") or store_for_hash(str(first_diff["maskHash"]))
                existing_entry["mask_score"] = 0.75
            existing_entry["candidates"] = cands_out

    return matched


def main() -> int:
    parser = argparse.ArgumentParser(description="Build studio/public/local_vehicles UV2 library & 2048px GFX templates.")
    parser.add_argument("--game", default=os.environ.get("GTA6_GAME_DIR", ""), help="Path to GTA VI game folder")
    parser.add_argument("--vicerpf", default=os.environ.get("VICERPF_EXE", "vicerpf"), help="Path to vicerpf executable")
    parser.add_argument("--out", default="studio/public/local_vehicles", help="Output directory")
    parser.add_argument("--work", default="", help="Scratch working folder for extracted .zft/.glb/.ttpf files")
    parser.add_argument("--glb-dir", default="", help="Optional pre-extracted directory containing *_hi.zft.glb files")
    parser.add_argument("--zft-dir", default="", help="Optional pre-extracted directory containing *_hi.zft files")
    parser.add_argument("--meta-dir", default="", help="Optional extracted vehicle_metadata.rpf directory containing <vehicle>/vehicleinfostr.zmt.xml")
    parser.add_argument("--lang-dir", default="", help="Optional extracted language *.json directory (american_final.rpf)")
    parser.add_argument("--catalog-sp", default="", help="Optional extracted catalog_sp.zmt.xml path for modshop livery display names")
    parser.add_argument(
        "--labels-tsv",
        default=str(Path(os.environ.get("LOCALAPPDATA", "")) / "vicerpf" / "texture-labels.tsv") if os.environ.get("LOCALAPPDATA") else "",
        help="Optional path to vicerpf texture-labels.tsv",
    )
    parser.add_argument("--store-dir", action="append", default=[], help="Extra store PNG directories to include during --match-hashes")
    parser.add_argument("--skip-convert", action="store_true", help="Reuse already extracted files inside --work without running vicerpf")
    parser.add_argument("--match-only", action="store_true", help="Reuse existing --out vehicle directories and only re-run hash matching")
    parser.add_argument("--enrich-labels", action="store_true", help="Enrich existing index.json hashCandidates/liveries with in-game modshop names and mask tags")
    parser.add_argument("--match-hashes", action="store_true", help="Scan ttdb_vehicles*.ttpf + metadata to auto-map diffuse & mask hashes")
    parser.add_argument("--templates", action="store_true", help="Generate 2048x2048 3D-labeled transparent GFX template PNG per vehicle")
    parser.add_argument("--templates-zip", default="", help="Optional output ZIP path packing all generated 2048x2048 templates by category (for GitHub Releases)")
    parser.add_argument("--vehicle", default="", help="Optional comma-separated vehicle IDs (e.g. sultan,elegy) for fast ~2s single-car extraction")
    args = parser.parse_args()

    vicerpf_exe = resolve_vicerpf_exe(args.vicerpf)
    out_root = Path(args.out).resolve()
    out_root.mkdir(parents=True, exist_ok=True)
    work_dir = Path(args.work).resolve() if args.work else (out_root.parent / ".extract_work")
    work_dir.mkdir(parents=True, exist_ok=True)

    if args.enrich_labels:
        idx_file = out_root / "index.json"
        if not idx_file.is_file():
            print(f"Error: {idx_file} not found.", file=sys.stderr)
            return 2
        meta_dir = Path(args.meta_dir).resolve() if args.meta_dir and Path(args.meta_dir).is_dir() else None
        lang_dir = Path(args.lang_dir).resolve() if args.lang_dir and Path(args.lang_dir).is_dir() else None
        catalog_sp = Path(args.catalog_sp).resolve() if args.catalog_sp and Path(args.catalog_sp).is_file() else None
        lang_strings = load_lang_strings(lang_dir, catalog_sp_path=catalog_sp)
        labels_tsv = Path(args.labels_tsv).resolve() if args.labels_tsv and Path(args.labels_tsv).is_file() else None
        labels_by_model = load_texture_labels(labels_tsv)

        entries_data = json.loads(idx_file.read_text(encoding="utf-8"))
        updated_cands = 0
        updated_cars = 0
        for entry in entries_data:
            vid = str(entry.get("id") or "")
            if not vid:
                continue
            _, hash_lbl_map = resolve_vehicle_hash_labels(meta_dir, vid, lang_strings)
            tsv_lbl_map = {h: lbl for h, lbl in labels_by_model.get(vid, [])}
            car_changed = False
            for cand in entry.get("hashCandidates") or []:
                ch = str(cand.get("targetHash") or "").lower()
                if not ch:
                    continue
                cw = int(cand.get("width") or 2048)
                ch_dim = int(cand.get("height") or 2048)
                has_mask = bool(cand.get("maskHash"))
                mode_tag = f"Masked {cw}x{ch_dim}" if has_mask else f"RGBA Maskless {cw}x{ch_dim}"
                slot_lbl = hash_lbl_map.get(ch) or tsv_lbl_map.get(ch)
                if cand.get("kind") == "preset":
                    base_lbl = str(cand.get("label") or "").split(" [")[0]
                    new_lbl = f"{base_lbl} [{mode_tag}]"
                elif cand.get("kind") == "mask":
                    new_lbl = f"{slot_lbl} · Mask [{cw}x{ch_dim}] · {ch[:8]}" if slot_lbl else f"Mask Only [{cw}x{ch_dim}] · {ch[:8]}"
                elif slot_lbl:
                    new_lbl = f"{slot_lbl} [{mode_tag}] · {ch[:8]}"
                else:
                    store_short = str(cand.get("targetStore") or store_for_hash(ch)).replace(".ttpf", "")
                    new_lbl = f"Stock [{mode_tag}] · {ch[:8]} ({store_short})"
                if cand.get("label") != new_lbl:
                    cand["label"] = new_lbl
                    updated_cands += 1
                    car_changed = True
                if not cand.get("width"):
                    cand["width"] = cw
                    cand["height"] = ch_dim
                    car_changed = True
            for liv in entry.get("liveries") or []:
                lh = str(liv.get("targetHash") or "").lower()
                slot_lbl = hash_lbl_map.get(lh)
                if slot_lbl and str(liv.get("id") or "").startswith("stock_"):
                    new_l = f"{slot_lbl} ({lh[:8]})"
                    if liv.get("label") != new_l:
                        liv["label"] = new_l
                        car_changed = True
            if car_changed:
                updated_cars += 1
        idx_file.write_text(json.dumps(entries_data, indent=2) + "\n", encoding="utf-8")
        print(f"[enrich] Updated {updated_cands} slot labels across {updated_cars}/{len(entries_data)} vehicles (lang_keys={len(lang_strings)}).", flush=True)
        return 0

    only_vehicles = {
        v.strip().lower()
        for v in str(args.vehicle).split(",")
        if v.strip()
    }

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

        print(f"[1/4] Exporting catalog metadata using {vicerpf_exe}...", flush=True)
        run_vicerpf(vicerpf_exe, ["catalog", "export", args.game, "--out", str(catalog_dir)])

        if only_vehicles:
            print(f"[2/4] Extracting selected vehicle(s) {sorted(only_vehicles)} *_hi.zft & converting to .glb...", flush=True)
            for vid_filter in sorted(only_vehicles):
                run_vicerpf(vicerpf_exe, ["extract", str(levels_rpf), "-r", "-p", f"{vid_filter}_hi.zft", "-o", str(zft_dir)])
        else:
            print("[2/4] Extracting vehicle *_hi.zft & converting to glTF (.glb)...", flush=True)
            run_vicerpf(vicerpf_exe, ["extract", str(levels_rpf), "-r", "-p", "*_hi.zft", "-o", str(zft_dir)])
        for zft_p in sorted(zft_dir.rglob("*_hi.zft")):
            vid_zft = zft_p.name.replace("_hi.zft", "").lower()
            if only_vehicles and vid_zft not in only_vehicles:
                continue
            rel_inside = zft_p.relative_to(zft_dir).as_posix()
            # Keep convert target rooted inside levels.rpf so vicerpf 0.10+ resolves shader/skeleton keys cleanly
            target = str(Path(args.game) / rel_inside) if rel_inside.startswith("levels.rpf/") else f"{levels_rpf}/{rel_inside}"
            run_vicerpf(vicerpf_exe, ["convert", target, "-o", str(glb_dir)])

        if args.match_hashes:
            print("[3/4] Converting ttdb_vehicles*.ttpf and vehicle_metadata.rpf...", flush=True)
            for store_name in ("ttdb_vehicles.ttpf", "ttdb_vehicles_loose_0_1.ttpf", "ttdb_vehicles_loose_1_1.ttpf"):
                store_path = Path(args.game) / "data" / "ttdb" / "vehicles" / store_name
                if store_path.exists():
                    run_vicerpf(vicerpf_exe, ["convert", str(store_path), "-o", str(work_dir / "stores" / store_name)])
            meta_rpf = Path(args.game) / "packs.rpf" / "packs" / "base" / "data" / "vehicles" / "vehicle_metadata.rpf"
            if (Path(args.game) / "packs.rpf").exists():
                run_vicerpf(vicerpf_exe, ["convert", str(meta_rpf), "-r", "-o", str(work_dir / "meta")])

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

    glb_search_root = Path(args.glb_dir).resolve() if args.glb_dir else work_dir
    zft_search_root = Path(args.zft_dir).resolve() if args.zft_dir else work_dir

    glbs: dict[str, str] = {}
    for g in glob.glob(str(glb_search_root / "**" / "*_hi.zft.glb"), recursive=True):
        vid = os.path.basename(g).replace("_hi.zft.glb", "").lower()
        glbs.setdefault(vid, g)

    zfts: dict[str, str] = {}
    for z in glob.glob(str(zft_search_root / "**" / "*_hi.zft"), recursive=True):
        vid = os.path.basename(z).replace("_hi.zft", "").lower()
        zfts.setdefault(vid, z)

    common = [] if args.match_only else sorted(k for k in glbs.keys() if not only_vehicles or k in only_vehicles)
    print(
        f"[build] {'Reusing existing out_root vehicles (--match-only)' if args.match_only else f'Patching UV2 & 3D panel classification across {len(common)} GLBs ({len(zfts)} ZFT fallbacks available)'}...",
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
        zft_path = zfts.get(vid)
        zft = Path(zft_path).read_bytes() if zft_path else None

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
        claimed_ranges_cache: list[tuple[int, int]] | None = None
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

                tri_idx, _ = read_accessor(gltf, bdata, pr["indices"])
                tri_idx = tri_idx.flatten().reshape(-1, 3)

                if "TEXCOORD_2" in attrs:
                    uv2, _ = read_accessor(gltf, bdata, attrs["TEXCOORD_2"])
                    uv2 = uv2.astype(np.float32, copy=False)
                elif zft is not None:
                    loc = find_uv0_location(zft, uv0)
                    if loc is None:
                        if claimed_ranges_cache is None:
                            claimed_ranges_cache = []
                            for c_mi in range(min(2, len(gltf.get("meshes", [])))):
                                for c_pr in gltf["meshes"][c_mi].get("primitives", []):
                                    c_attrs = c_pr.get("attributes", {})
                                    if "TEXCOORD_0" not in c_attrs:
                                        continue
                                    c_uv0, _ = read_accessor(gltf, bdata, c_attrs["TEXCOORD_0"])
                                    c_loc = find_uv0_location(zft, c_uv0)
                                    if c_loc is not None:
                                        claimed_ranges_cache.append((c_loc[1], c_loc[1] + len(c_uv0) * 32))
                        loc = find_uv0_location_fallback(zft, uv0, tri_idx, claimed_ranges_cache)
                    if loc is None:
                        continue
                    uv0_kind, base = loc
                    uv0_bytes = v_cnt * 8 if uv0_kind == "f32" else v_cnt * 4
                    off2 = base + uv0_bytes + v_cnt * 4
                    if off2 + v_cnt * 4 > len(zft):
                        continue
                    uv2 = np.frombuffer(zft, dtype="<i2", count=v_cnt * 2, offset=off2).reshape(v_cnt, 2) / 8192.0
                else:
                    continue

                u0, u1, u2 = uv2[tri_idx[:, 0]], uv2[tri_idx[:, 1]], uv2[tri_idx[:, 2]]
                in_t = (
                    (u0[:, 0] >= -0.03) & (u0[:, 0] <= 1.03) & (u0[:, 1] >= -0.03) & (u0[:, 1] <= 1.03) &
                    (u1[:, 0] >= -0.03) & (u1[:, 0] <= 1.03) & (u1[:, 1] >= -0.03) & (u1[:, 1] <= 1.03) &
                    (u2[:, 0] >= -0.03) & (u2[:, 0] <= 1.03) & (u2[:, 1] >= -0.03) & (u2[:, 1] <= 1.03)
                )
                edge_max = np.maximum(
                    np.linalg.norm(u1 - u0, axis=1),
                    np.maximum(np.linalg.norm(u2 - u1, axis=1), np.linalg.norm(u0 - u2, axis=1)),
                )
                areas = np.abs((u1[:, 0] - u0[:, 0]) * (u2[:, 1] - u0[:, 1]) - (u2[:, 0] - u0[:, 0]) * (u1[:, 1] - u0[:, 1])) * 0.5
                valid_tri_mask = in_t & (areas > 1e-7) & (edge_max < 0.35)

                bones = None
                if "JOINTS_0" in attrs:
                    j_arr, _ = read_accessor(gltf, bdata, attrs["JOINTS_0"])
                    bones = j_arr[:, 0]
                    if joint_names:
                        bad_j = [idx_j for idx_j, jn in enumerate(joint_names) if NON_BODY_TRI_JOINT_RE.search(jn)]
                        if bad_j:
                            is_non_body_tri = (
                                np.isin(bones[tri_idx[:, 0]], bad_j)
                                | np.isin(bones[tri_idx[:, 1]], bad_j)
                                | np.isin(bones[tri_idx[:, 2]], bad_j)
                            )
                            valid_tri_mask &= ~is_non_body_tri

                n_val = int(np.sum(valid_tri_mask))
                area_sum = float(np.sum(areas[valid_tri_mask]))
                diff = float(np.median(np.abs(uv2 - uv0)))
                # Some paint shader0 door shells share UV0 and UV2 coordinates directly; only enforce diff > 0.02 on secondary shaders.
                if n_val < 30 or area_sum < 0.015:
                    continue
                if shader_idx > 0 and (diff < 0.02 or n_val < 120):
                    continue
                if bones is not None and joint_names:
                    used_j = {joint_names[int(ji)] for ji in np.unique(bones[tri_idx[valid_tri_mask, 0]]) if int(ji) < len(joint_names)}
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
        panel_zones = render_uv_assets(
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
        uz = {
            "vehicle_id": vid,
            "uv_template_version": "2.1.0",
            "notes": f"Extracted native UV2 (TEXCOORD_2) from {vid}_hi.zft with per-panel bounds.",
            "zones": panel_zones,
        }
        uz_path.write_text(json.dumps(uz, indent=2) + "\n", encoding="utf-8")

        inferred = infer_category_from_path(glbs[vid])
        if inferred == "Other" and zft_path:
            inferred = infer_category_from_path(zft_path)
        if inferred == "Other" and vid in existing_index:
            inferred = str(existing_index[vid].get("category") or "Other")
        categories[vid] = inferred
        built_ids.append(vid)

        if (idx_v + 1) % 25 == 0:
            print(f"  [{idx_v+1}/{len(common)}] built ({time.time()-t0:.1f}s)", flush=True)

    matched_hashes: dict[str, dict[str, Any]] = {}
    if args.match_hashes:
        store_dirs: list[Path] = [Path(p).resolve() for p in args.store_dir if Path(p).is_dir()]
        if not store_dirs:
            for pat in ("ttdb_vehicles*.ttpf", "ttdb_loose*", "ttdb_base*"):
                for p in glob.glob(str(work_dir / "**" / pat), recursive=True):
                    pd = Path(p)
                    if pd.is_dir() and pd not in store_dirs:
                        store_dirs.append(pd)
        meta_dir_resolved: Path | None = None
        if args.meta_dir and Path(args.meta_dir).is_dir():
            meta_dir_resolved = Path(args.meta_dir).resolve()
        else:
            for candidate_meta in (
                work_dir / "meta" / "packs.rpf" / "packs" / "base" / "data" / "vehicles" / "vehicle_metadata.rpf",
                work_dir / "meta",
            ):
                if (candidate_meta / "sultan" / "vehicleinfostr.zmt.xml").is_file():
                    meta_dir_resolved = candidate_meta
                    break
        labels_tsv_resolved = Path(args.labels_tsv).resolve() if args.labels_tsv and Path(args.labels_tsv).is_file() else None
        lang_dir_resolved: Path | None = None
        if args.lang_dir and Path(args.lang_dir).is_dir():
            lang_dir_resolved = Path(args.lang_dir).resolve()
        elif (work_dir / "lang").is_dir():
            lang_dir_resolved = (work_dir / "lang").resolve()
        catalog_sp_resolved = Path(args.catalog_sp).resolve() if args.catalog_sp and Path(args.catalog_sp).is_file() else None
        if store_dirs or meta_dir_resolved:
            matched_hashes = match_vehicle_hashes(
                out_root,
                built_ids,
                store_dirs,
                meta_dir=meta_dir_resolved,
                labels_tsv=labels_tsv_resolved,
                lang_dir=lang_dir_resolved,
                catalog_sp_path=catalog_sp_resolved,
            )
            print(f"[match] Mapped stock hashes for {len(matched_hashes)}/{len(built_ids)} vehicles (meta={'yes' if meta_dir_resolved else 'no'}).", flush=True)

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
        uz_file = out_root / vid / "uv_zones.json"
        if uz_file.is_file():
            try:
                uz_json = json.loads(uz_file.read_text(encoding="utf-8"))
                panels = [k for k in (uz_json.get("zones") or {}).keys() if k != "full_uv"]
                if panels:
                    entry["uvPanels"] = panels
            except Exception:
                pass

        liveries = list(known.get("liveries") or [])
        m_info = matched_hashes.get(vid, {})
        default_diff = known.get("defaultTargetHash") or m_info.get("diff_hash") or prev.get("defaultTargetHash")
        default_mask = known.get("defaultMaskHash") or m_info.get("mask_hash") or prev.get("defaultMaskHash")

        if default_diff:
            entry["defaultTargetHash"] = default_diff
            entry["defaultTargetStore"] = (
                m_info.get("diff_store")
                if m_info.get("diff_hash") == default_diff and m_info.get("diff_store")
                else (
                    prev.get("defaultTargetStore")
                    if not m_info and prev.get("defaultTargetHash") == default_diff and prev.get("defaultTargetStore")
                    else store_for_hash(default_diff)
                )
            )
        if default_mask:
            entry["defaultMaskHash"] = default_mask
            entry["defaultMaskStore"] = (
                m_info.get("mask_store")
                if m_info.get("mask_hash") == default_mask and m_info.get("mask_store")
                else (
                    prev.get("defaultMaskStore")
                    if not m_info and prev.get("defaultMaskHash") == default_mask and prev.get("defaultMaskStore")
                    else store_for_hash(default_mask)
                )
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
            clean_cand = {k: v for k, v in cand.items() if k not in ("targetPath", "slotLabel")}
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
                    slot_lbl = cand.get("slotLabel")
                    liv_title = f"{slot_lbl} ({ch[:8]})" if slot_lbl else f"Stock {cand.get('width', 2048)}px ({ch[:8]})"
                    liv_entry: dict[str, Any] = {
                        "id": f"stock_{ch[:8]}",
                        "label": liv_title,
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
        if not m_info and prev.get("liveries"):
            seen_liv_keys = {
                str(l.get("targetHash") or l.get("id") or "")
                for l in liveries
            }
            seen_liv_ids = {str(l.get("id") or "") for l in liveries}
            for pl in prev["liveries"]:
                pk = str(pl.get("targetHash") or pl.get("id") or "")
                pid = str(pl.get("id") or "")
                if (pid and pid not in seen_liv_ids) and (not pk or pk not in seen_liv_keys or str(pid).startswith("stock_")):
                    liveries.append(pl)
                    seen_liv_ids.add(pid)
                    if pk:
                        seen_liv_keys.add(pk)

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
