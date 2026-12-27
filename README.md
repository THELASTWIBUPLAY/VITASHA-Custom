# VITASHA-Custom — ITASHA Custom Studio & Importer Pipeline (`v0.7.0`)

[English](README.md) | [Bahasa Indonesia](README.id.md)

> **Status: Active Development (`v0.7.0` Alpha)**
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

### What's New in `v0.7.0`
- **Save-Safe Maskless Alpha Preservation (`baker.ts` + `App.tsx` + `bridge.ts`):** When importing into a **Maskless RGBA** livery slot (`Companion Mask Hash` empty), Studio automatically exports true transparent alpha (`alpha = 0` outside dilated decal fringes) instead of opaque solid background fill, keeping vehicle base paint intact in-game.
- **In-Game Mod Shop Slot Names & Resolution Guard (`extract_vehicles.py --enrich-labels` + Studio UI):** Chains `vehicleinfo` → `catalog_sp` (`_0x00000106`) → `american_final.rpf` (`global.zldbmt.json` / text tables) to display authentic Vice Auto Customs livery titles (e.g., *CSI Anime Special Edition*, *Spymaid X Edition*, *Twin Stripe*, *Grease Nation Racer*) with explicit `[Masked]` vs `[RGBA Maskless]` tags and exact pixel dimensions, plus automatic mismatch blocking when Studio bake resolution differs from target slot dimensions.
- **Auto-Connect Studio Bridge:** `ImporterBridgePanel` automatically pings `127.0.0.1:47832` on startup and loads staged `VITASHA/` RAM packages without extra clicks.
- **`VITASHA.asi v0.7.0` Quality-of-Life (Car Filter, Startup Pin, Auto-Sync):**
  - **Current Car Filter (`Left/Right`, `Tab`, `D-Pad Left/Right`, or click `[Filter]`):** Automatically sorts matching liveries for your active vehicle to the top and toggles *Current Car Only* vs *All Cars*.
  - **Pin Auto-Load on Startup (`P` or `RT / R2`):** Persists your favorite livery in `VITASHA/vitasha_config.json` (`pinned_package`) to automatically arm its RAM swap on game launch.
  - **Live Studio Folder Watcher:** Polls `VITASHA/` timestamps every ~1.5s so new/updated imports from Web Studio appear and re-apply to the active slot without manually pressing `Rescan`.

### Highlights from `v0.6.0`
- **Save-Safe 1-Click External RAM Swap (`VITASHA.asi` + Studio `Import ke VITASHA` · `0 GB` RPF):**
  - Web Studio Bridge ([ImporterBridgePanel.tsx](studio/src/components/ImporterBridgePanel.tsx) + `/api/vitasha-install`) writes exported PNG + `mod_manifest.json` directly into `<VODKA|larp>/VITASHA/<DecalName>/` for whichever stock livery hash you pick (`115/115` vehicles) — **without editing `.rpf` files or injecting custom RPF `part_id`s into savedata**.
  - ViceHook C++17 plugin ([asi/](asi/README.md)) opens a floating Direct2D overlay via **`F6`** (keyboard) or **`LB + D-Pad Down`** / **`L1 + Down`** (Xbox & PlayStation controllers) — keeping **`F4`** (ViceMenu), **`F7`** (First Person), and **`F8`** (VODKA FPS) clean.
  - Full Door Mesh `UV2` coverage (`extract_vehicles.py`, `meshFilter.ts`, `Viewport3D.tsx`), `vicerpf mod live` watcher, `clip_to_zone`, 3D picking, and built-in typography/stripes.

### Highlights from `v0.5.0`
- **Full `115 / 115` Vehicle Stock Hash Mapping:** `scripts/extract_vehicles.py` parses `vehicle_metadata.rpf`, `texture-labels.tsv`, and silhouette fallbacks with native `TEXCOORD_2`, cab-over fixes (`iota`), per-panel `uv_zones.json`, and **`vicerpf 0.15.0`** / **`ViceHook 0.34.0`** support.

### Highlights from `v0.4.0` & `v0.3.0`
- **Pro 2D Canvas Manipulation & 3D Paint Finish Presets (`v0.4.0`):** Scroll-wheel **2D Zoom** (`100%–800%`), **Space+Drag / Middle-Drag Pan**, on-canvas resize/rotate handles, **Aspect Ratio Lock**, **3D Finish** presets (**Glossy**, **Satin**, **Matte**, **Metallic**), layered `.svg` / `.zip` template packs, and `VITASHA.asi` Auto-Switch / Rescan menu actions.
- **Local Vehicle UV2 Extractor (`v0.3.0`):** Extracts `*_hi.zft` → UV2-patched `.glb`, color-coded 3D-panel wireframes/heatmaps, and `2048×2048` / `4096×4096` transparent GFX templates with Anti-Fringe Bake & `vicerpf` `.zip` packaging.

### Prerequisites & Current Limitations (WIP)

- **Requires [`vicerpf`](https://github.com/0x000NULL/vicerpf) and [`ViceHook`](https://github.com/0x000NULL/vicehook):**
  - **`vicerpf` (`0.15.0+`)** extracts `.zft` → `.glb` + `UV2` templates (`npm run extract-vehicles`), encodes external `.ttpf` RAM textures in-game, and packs optional `.rpf`/`.zip` mods for `VODKA` / `larp`.
  - **`ViceHook` (`0.25.0+`, tested `0.34.0`)** runs [VITASHA.asi](asi/README.md) in-game for 0 GB External RAM livery swaps (`F6` or Xbox `LB+Down` / PS `L1+Down`).
- **External RAM Replace (`0 GB`, Savedata-Safe):** Replace stock livery slots directly in RAM (`VITASHA.asi`) without modifying `.rpf` archives or writing custom part IDs to your savedata — removing the mod leaves your savegame intact on vanilla stock liveries. *(Experimental RPF standalone slot injection is disabled in the UI/Bridge to protect savedata.)*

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
