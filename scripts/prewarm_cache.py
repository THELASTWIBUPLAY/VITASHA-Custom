#!/usr/bin/env python3
"""Pre-encodes ViceHook .chunk_cache/<key16>/ chunks + cache.sig for VITASHA packages.

Eliminates the ~42s runtime CPU BC7 encoding stall inside GTA VI so VITASHA.asi
can stream every decal via textureSwapAdd in ~5 milliseconds.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

from extract_vehicles import resolve_vicerpf_exe


def compute_content_sig(file_path: Path) -> str:
    data = file_path.read_bytes()
    h16 = hashlib.sha256(data).hexdigest()[:16]
    return f"v1:{len(data)}:{h16}"


def resolve_vitasha_root(runner: str, override: str = "") -> Path:
    if override:
        return Path(override)
    local_app = os.environ.get("LOCALAPPDATA", "")
    runner_map = {
        "vodka": "VODKA",
        "larp": "larp",
        "victory": "Victory",
    }
    folder = runner_map.get(runner.lower(), "VODKA")
    return Path(local_app) / folder / "VITASHA"


def load_part_hash_map(vitasha_root: Path) -> dict[str, list[tuple[str, str, str, str]]]:
    tsv = vitasha_root / "part_hash_map.tsv"
    by_vehicle: dict[str, list[tuple[str, str, str, str]]] = {}
    if not tsv.is_file():
        return by_vehicle
    for raw in tsv.read_text(encoding="utf-8-sig", errors="ignore").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        cols = line.split("\t")
        if len(cols) < 5:
            continue
        part_id, diff_h, mask_h, vid, slot_kind = [c.strip().lower() for c in cols[:5]]
        if not diff_h or not vid:
            continue
        by_vehicle.setdefault(vid, []).append((part_id, diff_h, mask_h, slot_kind))
    return by_vehicle


def list_candidate_stores(game_dir: Path, preferred_rel: str) -> list[Path]:
    veh_dir = game_dir / "data" / "ttdb" / "vehicles"
    candidates: list[Path] = []
    seen: set[str] = set()

    def add_path(p: Path) -> None:
        key = str(p.resolve()).lower() if p.exists() else str(p).lower()
        if key not in seen and p.is_file():
            seen.add(key)
            candidates.append(p)

    if preferred_rel:
        add_path(game_dir / preferred_rel.replace("/", os.sep))

    if veh_dir.is_dir():
        for p in sorted(veh_dir.glob("ttdb_vehicles_loose_*.ttpf")):
            add_path(p)
        add_path(veh_dir / "ttdb_vehicles.ttpf")
    return candidates


def find_store_for_key(vicerpf_exe: Path, game_dir: Path, candidates: list[Path], key16: str) -> Path | None:
    if not key16 or len(key16) != 16:
        return None
    for store in candidates:
        rc = subprocess.run(
            [str(vicerpf_exe), "texture", "chunks", str(store), key16],
            cwd=str(game_dir),
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        ).returncode
        if rc == 0:
            return store
    return None


def collect_targets_for_package(
    manifest: dict,
    pkg_dir: Path,
    part_map: dict[str, list[tuple[str, str, str, str]]],
    max_slots: int,
) -> list[tuple[str, Path, str, str]]:
    """Returns list of (key16, png_path, preferred_store_rel, role_label)."""
    targets: list[tuple[str, Path, str, str]] = []
    seen_keys: set[str] = set()

    files = manifest.get("files") if isinstance(manifest.get("files"), dict) else {}
    diff_rel = str(files.get("diffuse") or "textures/livery_01_diff.png")
    mask_rel = str(files.get("mask") or "textures/livery_01_mask.png")
    diff_png = pkg_dir / diff_rel.replace("/", os.sep)
    mask_png = pkg_dir / mask_rel.replace("/", os.sep)

    pref_store = str(manifest.get("target_store") or "")
    pref_mask_store = str(manifest.get("mask_store") or pref_store)

    def push_target(key_hex: str, png: Path, store_rel: str, role: str) -> None:
        k = key_hex.strip().lower().removeprefix("0x")
        if len(k) != 16 or not png.is_file() or k in seen_keys:
            return
        seen_keys.add(k)
        targets.append((k, png, store_rel, role))

    manifest_diff = str(manifest.get("target_hash") or "")
    manifest_mask = str(manifest.get("mask_hash") or "")
    if manifest_diff:
        push_target(manifest_diff, diff_png, pref_store, "manifest-diff")
    if manifest_mask and mask_png.is_file():
        push_target(manifest_mask, mask_png, pref_mask_store, "manifest-mask")

    vid = str(manifest.get("vehicle_id") or "").strip().lower()
    rows = part_map.get(vid, [])
    # Prioritize genuine Mod Shop slots first, matching VITASHA.asi FindColdPreviewPart()
    modshop_rows = [r for r in rows if r[3] == "modshop" and (not r[2] or mask_png.is_file())]
    preset_rows = [r for r in rows if r[3] != "modshop"]
    ordered_rows = modshop_rows + preset_rows

    added_slots = 0
    seen_diff_hashes: set[str] = set()
    for _, diff_h, mask_h, slot_kind in ordered_rows:
        if diff_h in seen_diff_hashes:
            continue
        seen_diff_hashes.add(diff_h)
        push_target(diff_h, diff_png, pref_store, f"{slot_kind}-diff#{added_slots + 1}")
        if mask_h and mask_png.is_file():
            push_target(mask_h, mask_png, pref_mask_store, f"{slot_kind}-mask#{added_slots + 1}")
        added_slots += 1
        if added_slots >= max_slots:
            break

    return targets


def prewarm_one_key(
    vicerpf_exe: Path,
    game_dir: Path,
    pkg_dir: Path,
    key16: str,
    png_path: Path,
    pref_store: str,
    role: str,
    force: bool = False,
) -> str:
    cache_root = pkg_dir / ".chunk_cache"
    final_dir = cache_root / key16
    tmp_dir = cache_root / f"{key16}.tmp"
    sig_path = final_dir / "cache.sig"
    chunks_json = final_dir / "chunks.json"

    expected_sig = compute_content_sig(png_path)
    if (
        not force
        and sig_path.is_file()
        and chunks_json.is_file()
        and sig_path.read_text(encoding="utf-8", errors="ignore").strip() == expected_sig
    ):
        return "cached"

    candidates = list_candidate_stores(game_dir, pref_store)
    store_path = find_store_for_key(vicerpf_exe, game_dir, candidates, key16)
    if store_path is None:
        return f"skip(not-in-store:{role})"

    if tmp_dir.exists():
        shutil.rmtree(tmp_dir, ignore_errors=True)
    tmp_dir.mkdir(parents=True, exist_ok=True)

    print(f"  [encode] {pkg_dir.name} :: {key16} ({role}) from {store_path.name} ...", flush=True)
    proc = subprocess.run(
        [
            str(vicerpf_exe),
            "texture",
            "encode",
            "--store",
            str(store_path),
            "--key",
            key16,
            "--out",
            str(tmp_dir),
            str(png_path),
        ],
        cwd=str(game_dir),
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    if proc.returncode != 0 or not (tmp_dir / "chunks.json").is_file():
        shutil.rmtree(tmp_dir, ignore_errors=True)
        err_tail = (proc.stdout or "").strip().splitlines()[-1:] or ["unknown error"]
        return f"error({err_tail[0]})"

    if final_dir.exists():
        shutil.rmtree(final_dir, ignore_errors=True)
    tmp_dir.rename(final_dir)
    (final_dir / "cache.sig").write_text(expected_sig + "\n", encoding="utf-8")
    return "encoded"


def main() -> int:
    parser = argparse.ArgumentParser(description="Pre-warm VITASHA .chunk_cache for instant ~5ms in-game swaps")
    parser.add_argument("--runner", default="vodka", choices=["vodka", "larp", "victory"])
    parser.add_argument("--vitasha-root", default="", help="Override VITASHA root directory")
    parser.add_argument(
        "--game",
        default=os.environ.get("GTA6_GAME_DIR", r"C:\Games\GTA6.Xbox.v1.0.2.1-CYBERLEEK"),
        help="Path to GTA VI game directory",
    )
    parser.add_argument("--vicerpf", default="", help="Optional explicit path to vicerpf.exe")
    parser.add_argument("--max-slots", type=int, default=2, help="Cold Mod Shop slots per vehicle to pre-warm")
    parser.add_argument("--package", default="", help="Optional single package folder name")
    parser.add_argument("--force", action="store_true", help="Re-encode even if cache.sig matches")
    args = parser.parse_args()

    game_dir = Path(args.game)
    if not (game_dir / "data").is_dir():
        print(f"ERROR: GTA VI data directory not found under {game_dir}", file=sys.stderr)
        return 1

    vicerpf_exe = Path(resolve_vicerpf_exe(args.vicerpf))
    vitasha_root = resolve_vitasha_root(args.runner, args.vitasha_root)
    if not vitasha_root.is_dir():
        print(f"ERROR: VITASHA root not found: {vitasha_root}", file=sys.stderr)
        return 1

    part_map = load_part_hash_map(vitasha_root)
    pkg_dirs = [
        d for d in sorted(vitasha_root.iterdir())
        if d.is_dir() and not d.name.startswith(".") and (d / "mod_manifest.json").is_file()
    ]
    if args.package:
        pkg_dirs = [d for d in pkg_dirs if d.name.lower() == args.package.lower()]

    if not pkg_dirs:
        print(f"No valid decal packages found in {vitasha_root}")
        return 0

    total_encoded = 0
    total_cached = 0
    total_errors = 0

    for pkg_dir in pkg_dirs:
        try:
            manifest = json.loads((pkg_dir / "mod_manifest.json").read_text(encoding="utf-8-sig"))
        except Exception as exc:
            print(f"[WARN] Skipping {pkg_dir.name}: invalid mod_manifest.json ({exc})")
            continue
        targets = collect_targets_for_package(manifest, pkg_dir, part_map, max(1, args.max_slots))
        print(f"[{pkg_dir.name}] Checking {len(targets)} texture keys (max-slots={args.max_slots})...")
        for key16, png_path, pref_store, role in targets:
            status = prewarm_one_key(
                vicerpf_exe,
                game_dir,
                pkg_dir,
                key16,
                png_path,
                pref_store,
                role,
                force=args.force,
            )
            print(f"  -> {key16} ({role}): {status}")
            if status == "encoded":
                total_encoded += 1
            elif status == "cached":
                total_cached += 1
            elif status.startswith("error"):
                total_errors += 1

    print(
        f"Done: {total_encoded} encoded, {total_cached} already cached, {total_errors} errors "
        f"(future in-game Apply ~5ms)."
    )
    return 1 if total_errors > 0 else 0


if __name__ == "__main__":
    raise SystemExit(main())
