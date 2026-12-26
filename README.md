# VITASHA-Custom — ITASHA Custom Studio & Importer Pipeline (`v0.6.0`)

[English](README.md) | [Bahasa Indonesia](README.id.md)

> **Status: Active Development (`v0.6.0` Alpha)**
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

### What's New in `v0.6.0`
- **External In-Game Livery Drawer via `VITASHA.asi` (`0 GB` RPF Rebuild) + Controller Support:**
  - Full ViceHook C++17 plugin ([asi/](asi/README.md)) adding a floating Direct2D overlay toggled via **`F6`** (keyboard) or **`LB + D-Pad Down`** / **`L1 + Down`** (Xbox & PlayStation controllers) — keeping **`F4`** (ViceMenu), **`F7`** (First Person), and **`F8`** (VODKA FPS) completely clean.
  - Drop exported `<DecalName>/` folders (`mod_manifest.json` + `2048×2048` `.png`) into `<VODKA|larp>/VITASHA/` and apply live into RAM using `textureReplace` + `addVehiclePart` on verified **non-anime maskless donor slots** (`elegy` `0x379DB02E`, `sultan` `0x3854D4F0` ↔ `0x5FC83147` ping-pong rotation) without rebuilding 25+ GB `.rpf` archives.
  - Includes live PNG preview, **Before/After snapshot** for 1-click **Revert** to original/stock liveries, **Refresh Car** clean copy respawn, **No RoofWing** removal (`elegy_roof_spoiler_histr_01`), anti-bleed `holdGamePad` (leaving **Right Stick** free to orbit the camera), adaptive Xbox/PlayStation button prompts (`getPadKind`), and configurable `toggle_key` / `toggle_pad_combo` in `VITASHA/vitasha_config.json`.
- **Full Door Mesh & Experimental Standalone RPF Mode (`packs.rpf` + `global.json`):**
  - Updated `extract_vehicles.py`, `meshFilter.ts`, and `Viewport3D.tsx` to render vehicle **door UV2 islands** in 2D templates and 3D previews.
  - Expanded [standaloneSlot.ts](importer/standaloneSlot.ts) + Bridge `/api/vicerpf-standalone-check` (`Deploy Mode`: *Replace Stock Livery* vs *Standalone Slot*, patching `lights_and_vehicleinfo`, `story000` catalog, unlocks, and `idb_vehiclemod`, verified offline via `vicerpf 0.15.0 mod check` -> `0 errors`).
- **`vicerpf mod live` Watcher + Vite Dev Proxy & Chrome PNA:** Local Importer Bridge includes `Access-Control-Allow-Private-Network: true`, `/bridge-proxy` dev routing in `vite.config.ts`, and **Start Live / Push Live / Stop Live** endpoints to hot-write PNG revisions while testing.
- **Studio Forza-Grade Tools (Clip-to-Panel, 3D Click/Cameras, Text & Stripes, UV2 Badges):**
  - **Clip Layer to Panel Silhouette (`clip_to_zone`)**: Clips rendered pixels cleanly inside the active panel mask derived from `heatmap.png` both during preview and final bake.
  - **3D Click-to-Select Panel & Quick Camera Angles:** Click directly on any body panel in `Viewport3D` (`Iso`, `Top`, `Left`, `Right`, `Front`, `Rear`) to target its UV zone cleanly.
  - **Built-in Typography Decal & Dual Racing Stripes Tool:** Generate crisp outlined text layers and clipped racing stripes directly inside Studio.
  - **Mapped UV2 Panels Badges & Enriched Slot Labels:** `extract_vehicles.py` records per-car `uvPanels` (`115/115` vehicles) and kit `Slot #` / `--lang-dir` / shader role tags.

### Highlights from `v0.5.0`
- **Full `115 / 115` Vehicle Stock Hash Mapping:** `scripts/extract_vehicles.py` parses `vehicle_metadata.rpf`, `texture-labels.tsv`, and silhouette fallbacks with native `TEXCOORD_2`, cab-over fixes (`iota`), per-panel `uv_zones.json`, and **`vicerpf 0.15.0`** / **`ViceHook 0.34.0`** support.

### Highlights from `v0.4.0` & `v0.3.0`
- **Pro 2D Canvas Manipulation & 3D Paint Finish Presets (`v0.4.0`):** Scroll-wheel **2D Zoom** (`100%–800%`), **Space+Drag / Middle-Drag Pan**, on-canvas resize/rotate handles, **Aspect Ratio Lock**, **3D Finish** presets (**Glossy**, **Satin**, **Matte**, **Metallic**), layered `.svg` / `.zip` template packs, and `VITASHA.asi` Auto-Switch / Rescan menu actions.
- **Local Vehicle UV2 Extractor (`v0.3.0`):** Extracts `*_hi.zft` → UV2-patched `.glb`, color-coded 3D-panel wireframes/heatmaps, and `2048×2048` / `4096×4096` transparent GFX templates with Anti-Fringe Bake & `vicerpf` `.zip` packaging.

### Prerequisites & Current Limitations (WIP)

- **Requires [`vicerpf`](https://github.com/0x000NULL/vicerpf) and [`ViceHook`](https://github.com/0x000NULL/vicehook):**
  - **`vicerpf` (`0.15.0+`)** extracts `.zft` → `.glb` + `UV2` templates (`npm run extract-vehicles`), encodes external `.ttpf` RAM textures in-game, and packs optional `.rpf`/`.zip` mods for `VODKA` / `larp`.
  - **`ViceHook` (`0.25.0+`, tested `0.34.0`)** runs [VITASHA.asi](asi/README.md) in-game for 0 GB External RAM livery swaps (`F6` or Xbox `LB+Down` / PS `L1+Down`).
- **Loose & External RAM Replacement:** Non-anime `2048×2048` donor slots are pre-mapped for instant external swaps on `elegy` and `sultan`, while custom 16-hex diffuse/mask hashes work across mapped vehicles; `.rpf` standalone slot injection remains heavy (`25+ GB` rebuild) compared to the `0 GB` `VITASHA.asi` RAM workflow.

---

## Project Structure

```text
core/
  schema/      # JSON Schemas (manifest, recipe, mod_manifest, backup_meta), TS types, PNG parser/encoder, SHA-256 & validators
  byok/        # Uniform BYOK AI adapters (mock-local, openai-compatible, stability-compatible) + local-only KeyStore
importer/      # Local Importer Bridge (127.0.0.1:47832), vicerpf loose-mod pack/install, dry-run, snapshots & 1-click revert
studio/        # Web Studio UI (2D UV canvas, UV Heatmap, 3D Wireframe, Three.js 3D previewer, BYOK & Bridge panels)
asi/           # C++17 VITASHA.asi in-game Direct2D Livery Studio plugin (ViceHook RAM swap + Xbox/PS controller support)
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

### Building `VITASHA.asi` (In-Game Plugin)

```powershell
cmake -S asi -B asi/build
cmake --build asi/build --config Release
```

Copy `asi/build/Release/VITASHA.asi` to your runner's `mods/` folder (`%LOCALAPPDATA%\VODKA\mods\`), place exported decal folders in `<runner>\VITASHA\<DecalName>\`, and press **`F6`** (keyboard) or **`LB + D-Pad Down`** / **`L1 + Down`** (controller) in-game. Run offline verification with `.\asi\build\Release\vitasha_asi_probe.exe "%LOCALAPPDATA%\VODKA"`. See [asi/README.md](asi/README.md) for all controller mappings.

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

- **Tooling:** Uses external CLI/SDK integration with [`vicerpf`](https://github.com/0x000NULL/vicerpf) and [`ViceHook`](https://github.com/0x000NULL/vicehook) by `0x000NULL` for local archive inspection, `.zft` → `.glb` conversion, in-game Direct2D overlay/RAM swap hooks, and `VODKA` / `larp` mod deployment. No `vicerpf` or `ViceHook` binaries or source files are bundled in this repository.
- **Game Assets:** No original game models, textures, or RPF files are distributed here. Users provide or extract local meshes from their own copy.
- **Studio & Pipeline Code:** Built by `THELASTWIBUPLAY`.
