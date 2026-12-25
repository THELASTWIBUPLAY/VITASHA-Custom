# VITASHA-Custom — ITASHA Custom Studio & Importer Pipeline (`v0.3.0`)

[English](README.md) | [Bahasa Indonesia](README.id.md)

> **Status: Active Development (`v0.3.0` Alpha)**
> This project is still under active development. Features, schemas, and tooling may change frequently.

> **Disclaimer:**
> This mod is designed to work on a **NON-OFFICIAL** port of GTA VI on PC.
> It may be unstable or not work properly.
>
> This mod contains:
> – No files belonging to Rockstar Games
> – No port or files required for a port
> – No bypassing of anti-piracy protections

---

## Overview

Web-based decal/livery tuning studio and mod importer pipeline targeting **GTA VI Xbox Series build `1.0.2.1`** (**VODKA** / **larp** via `vicerpf` & `vicerpf-modloader`), for **offline story** mode only.

### What's New in `v0.3.0`
- **Local Vehicle UV2 Extractor + Auto-Hash Matcher (`npm run extract-vehicles`):** Portable Python CLI extracting `*_hi.zft` → UV2-patched `.glb`, color-coded 3D-panel wireframes/heatmaps (`Hood`, `Roof`, `Left`, `Right`, `Trunk`, `Front`, `Rear`), printable `2048x2048` GFX template packs (`--templates --templates-zip ...`), and automatic 16-hex diffuse + companion mask hash mapping from `ttdb_vehicles_loose_*.ttpf` (with automatic even/odd `_0_1` / `_1_1` parity store routing in the bridge).
- **1:1 GFX Template Gallery & 1-Click PNG Download:** Browse all loaded vehicles in the **UV Templates** modal with color-coded panel legends + **FRONT** orientation arrows, and export clean transparent `2048×2048` or `4096×4096` guide PNGs directly for Photoshop, Clip Studio Paint, GIMP, or ibisPaint.
- **Anti-Fringe Bake Polish & Shareable Mod `.zip` Export:** Clean cutout mask baking with **Mask Cutoff** + **Anti-Fringe RGB Edge Bleed** dilation, live **Mask Preview** toggle in 2D/3D, and 1-click **Export Mod `.zip`** (`vicerpf mod zip`) ready to share/install.
- **Installed Mod Manager & Preset Library:** View & uninstall any installed `vicerpf` mod right from the Studio Bridge (`GET /api/vicerpf-mods`), plus IndexedDB **Saved Presets** gallery with thumbnails for 1-click design switching. *(Note: `vehicleinfo.zmt` modkit livery records live in changeset-mounted `packs.rpf` using un-named joaat refs, so `v0.3.0` prioritizes fast multi-preset switching and `vicerpf` mod management.)*
- **Pro Editor UX:** **Undo / Redo** (`Ctrl+Z` / `Ctrl+Y`), **Center Snap & Alignment Guides**, **Arrow Key Nudging**, **Duplicate Layer**, **Flip H / Flip V**, **Fit Zone**, **UV Zone Reassign**, and inline **Layer Rename**.

### Prerequisites & Current Limitations (WIP)

- **Requires [`vicerpf`](https://github.com/0x000NULL/vicerpf):** You need `vicerpf` installed locally to:
  1. **Extract & load vehicle assets** via `npm run extract-vehicles -- --game <GTA6_DIR> --match-hashes` (`.zft` → `.glb` + `UV2` templates into gitignored `studio/public/local_vehicles/`), and
  2. **Pack, export `.zip`, & install baked mods** into your `VODKA` / `larp` `mods` folder (`vicerpf mod init` / `install` / `zip` / `list`).
- **Loose Texture Replacement:** In-game rendering works end-to-end across vehicles whose stock diffuse/mask hashes are mapped automatically or entered manually (16-hex); native standalone modkit slot injection remains a future research target.

---

## Project Structure

```text
core/
  schema/      # JSON Schemas (manifest, recipe, mod_manifest, backup_meta), TS types, PNG parser/encoder, SHA-256 & validators
  byok/        # Uniform BYOK AI adapters (mock-local, openai-compatible, stability-compatible) + local-only KeyStore
importer/      # Local Importer Bridge (127.0.0.1:47832), vicerpf loose-mod pack/install, dry-run, snapshots & 1-click revert
studio/        # Web Studio UI (2D UV canvas, UV Heatmap, 3D Wireframe, Three.js 3D previewer, BYOK & Bridge panels)
asi/           # C++17 VITASHA.asi loader skeleton & runtime texture hook interfaces
samples/       # Synthetic UV reference + valid & invalid presets for negative testing
tests/         # Unit & integration tests (core schema, importer + fixtures, byok, studio engine & mesh filter)
```

*(Note: `studio/public/local_vehicles/` is gitignored; users supply or extract their own local `.glb` / UV templates from their own legal dump.)*

---

## Running Tests & Verification

```bash
npm install
npm run typecheck
npm test
```

To run only the core schema & importer pipeline tests:

```bash
npm run test:core
```

---

## Running Studio UI & Bridge

```bash
# 1. Start the Web Studio UI (http://localhost:5173)
npm run studio

# 2. Start the Local Importer Bridge (http://127.0.0.1:47832) for 1-click Dry-Run / Apply / vicerpf Install
npm run bridge

# Production build
npm run studio:build
```

### Using the Importer CLI (VODKA & larp)

The default mode is **`--dry-run`** (no files are written to any runner `mods` folder).

```bash
npm run importer -- vehicles
npm run importer -- runners
npm run importer -- validate-preset samples/valid-preset
npm run importer -- validate-export tests/fixtures/export-valid
npm run importer -- import tests/fixtures/export-valid --runner vodka --mods-root ./mock_mods/vodka --apply
npm run importer -- revert ./mock_mods/vodka
```

---

## Credits & Acknowledgments

- **Tooling:** Uses external CLI integration with [`vicerpf`](https://github.com/0x000NULL/vicerpf) by `0x000NULL` for local archive inspection, `.zft` → `.glb` conversion, and `VODKA` / `larp` (`vicerpf-modloader`) mod deployment. No `vicerpf` binaries or source files are bundled in this repository.
- **Game Assets:** No original game models, textures, or RPF files are distributed here. Users provide or extract local meshes from their own copy.
- **Studio & Pipeline Code:** Built by `THELASTWIBUPLAY`.
