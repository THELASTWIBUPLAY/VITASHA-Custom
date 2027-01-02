# VITASHA-Custom — ITASHA Custom Studio & Importer Pipeline (`v0.9.5`)

[English](README.md) | [Bahasa Indonesia](README.id.md)

> **Status: Active Development (`v0.9.5` Alpha)**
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

### What's New in `v0.9.5`
- **Dynamic In-Memory Slot-Lock Unlock & Restore for In-Place `Apply` (`VITASHA.asi v0.9.5`):**
  - **Root-Cause Fix for Pure-White Story Cars (`count=207 liv: (none)`):** On Story vehicles spawned from presets (such as Jason's `elegy` preset `0x0F7CEA84`), `presetApply` copies the kit's slot-lock bitmask into `[comp+0x3D0]`. Custom Mod Shop livery slots (`0x46268FEE`) have their lock bit set to `1` while the Story preset livery (`0x805D8F10`) does not, causing `sync_parts` → `commitPart` (`testBit`) to reject newly queued cold parts (`0x580D75B2`) right after stripping the stock part.
  - **Runtime Pattern-Resolved Unlock & Safe Restore:** `EnsureEnginePartCompBridge` dynamically locates `part_registry_ptr`, `pool_base_ptr`, and the `commitPart` → `testBit` offsets (`part+0x6C`, `comp+0x3D0`). Before adding a cold part and triggering `ForceSyncVehiclePartAppearance`, `EnsureTempPartSlotUnlocked` clears only the target slot bit in RAM while `Save-Lock ON` holds all saves, and `RestoreTempUnlockedSlotLocks` restores every originally locked bit on `Revert [Del / Y]` or `OnUnload`.

### Highlights from `v0.9.4`
- **ModShop Live Appearance Sync Pipeline & `getGameBase` Fix (`VITASHA.asi v0.9.4`):**
  - **Fixed Game Module Base Scanning (`ViceHook::getGameBase`):** `FindUniquePatternInExeText` now resolves patterns against `g_vh.getGameBase()` (`larp-image-*.dll` under VODKA) instead of `GetModuleHandleW(nullptr)` (`vodka-continued.exe`), plus fixes the 4-byte `handle_off` mask in `kPatDrainWrapper` so `EnginePartCompBridge` resolves dynamically without falling back to timed sleep.
  - **Added Synchronous ModShop Appearance Sync (`TryForceSyncVehicleAppearanceSeh`):** Normal frame ticks only run `syncParts(comp, dl=0, 0)`, which skips updating the vehicle's active TXD bitset (`[vehObj+0x680]`) and drawable/shader caches until vehicle respawn (causing newly added parts to show `reads: 0` / white body after removing the old livery). `Apply` and `Revert` now immediately run the dynamically resolved ModShop sync sequence (`syncParts(comp, 1, 0)` → dirty-marked `sync_txd_bitset(comp)` → `update_veh_shader` + `refresh_drawables`) alongside before/after part state logging (`LogVehiclePartsState`).

### Highlights from `v0.9.3`
- **Instant Multi-Frame Async Sync for In-Place `Apply` & `Revert` (`VITASHA.asi v0.9.3`):**
  - **Root-Cause Fix for White-Car / `reads: 0` on In-Place Swap:** Disassembly of the game's async vehicle part pipeline showed that `removeVehiclePart` allocates an async 3-worker staging buffer (`[comp+0x2A0]`) before removing conflicting livery parts, so calling `addVehiclePart` on the very same script tick clobbered the staging buffer and dropped the new part.
  - **Dynamic Runtime Pattern Resolution (`EnginePartCompBridge`):** Dynamically locates and rebases `GetVehicleFromVhEntity`, `GetPartCompFromHandle`, and the vehicle part component's async staging queue offsets (`veh+0x9C`, `comp+0x2A0`, `comp+0x2AC`, `comp+0x2CC`) inside `game_scarlett_master.exe` at runtime (SEH-guarded read-only polling + timed fallback wait).
  - **Zero-Clone Immediate Apply & Revert:** `Apply [Enter / A]` and `Revert [Del / Y]` now yield frame-by-frame (keeping Continuous Save-Lock active) until the part component's async queue goes idle before adding the target/original part and polling texture reads, eliminating both the white-car drop and Scooter Bros garage reloads while keeping Story `savedata` 100% untouched.

### Highlights from `v0.9.2`
- **Instant In-Place `Apply` & `Revert` Without Reloading via Garage/Scooter Bros (`VITASHA.asi v0.9.2`):**
  - Eliminates the need to store and recall your Story vehicle via Scooter Bros before `Apply` or `Revert` shows on screen: `Apply [Enter / A]` keeps you in the exact same car (`0` new cars spawned, `0` white front-bumper stream glitches) and swaps in-place to a clean cold pre-warmed Mod Shop slot (`FindColdPreviewPart`) while keeping your vehicle's original livery hash (`0x867D790E` Yago) completely untouched in VRAM/disk.
  - **`Revert [Del / Y]`** immediately restores the captured original livery part (`0x867D790E` or clean paint) directly in-place on screen—and automatically releases held saves (`dropHeldSaves`).
  - **Continuous Per-Frame Save-Lock (`holdGameSaves` + `holdPauseSave` + `autosaveRunning` + `OnUnload` restore):** While a Story/Personal car wears a temporary livery slot (`Story · Save-Lock ON`), every frame refreshes ViceHook's story/autosave and pause-save holds so temporary swaps never leak into your savegame even on autosave or reload (`Insert`).

### Highlights from `v0.9.1`
- **Pure RAM In-Place `Apply` (`0` New Cars Spawned on Story Vehicles):**
  - **`Apply [Enter / A]`** now targets your active vehicle's currently equipped livery slot in RAM (`0` `SpawnSandboxClone`, `0` `addVehiclePart`/`removeVehiclePart` mutations on Story/Personal cars) — preventing both unwanted duplicate vehicles and the temporary unshaded white/grey front-bumper glitch seen while Sandbox Clones streamed 200+ cloned parts.
  - On transient/spawned vehicles (`!IsEntityAMissionEntity`), `Apply` swaps cold `part_id` directly in-place on that same vehicle (`0` new clones). Explicit cloning remains available separately on **`Clone [R / X]`**.
  - Added automatic TSV companion-mask fallback (`ResolveMaskHashForDiffHash`) so even manifests omitting `mask_hash` still apply their `.chunk_cache` BC7 mask in-place.

### Highlights from `v0.9.0`
- **Instant `~5 ms` In-Game Livery Swap (`textureSwapAdd` + Persistent `.chunk_cache`):**
  - Eliminated the **~42-second** per-apply CPU `DXGI 98` BC7 mask encoding stall observed in previous builds when switching liveries (`textureReplace` re-encoded from scratch on every boot/apply and discarded chunks on exit).
  - `VITASHA.asi v0.9.0` validates `<DecalName>/.chunk_cache/<key16>/` (`chunks.json` + `.bin` chunks guarded by portable PNG SHA-256 `cache.sig`) and streams them straight into ViceHook via `textureSwapAdd` in **`~5 ms`** — including during early-boot Startup Pin before savegames finish streaming.
  - On first apply of any uncached PNG in-game, `VITASHA.asi` auto-encodes once via `vicerpf texture encode` (paths from `rpfModInfo`) while showing live `Step 1/2` / `Step 2/2` progress in the `F12` drawer, and saves `.chunk_cache/` so every future apply/reboot is instant.
- **Background Pre-Warm & CLI (`importer/bridge.ts` + `scripts/prewarm_cache.py`):**
  - Studio **Import to VITASHA** now schedules non-blocking background pre-baking for each car's top cold `modshop` slots right after writing `mod_manifest.json`.
  - Added `npm run prewarm-cache -- --runner vodka --max-slots 2` (`scripts/prewarm_cache.py`) to pre-encode all staged decals ahead of time outside the game.

### Highlights from `v0.8.1`
- **Clean Mod Shop UV2 Cold-Slot Priority (`export_part_map.py` + `vitasha_core.cpp`):** Excludes all 199 non-standard `0x3FCBD073` partial-overlay slots (e.g. `0x379DB02E` on `elegy`, `0x5FC83147` on `sultan`) that previously blended half-decal / half-story textures, prioritizing genuine full-car Mod Shop `0x46268FEE` customizable liveries (`Spymaid` / `CSI` on `elegy`, `Grease Nation` / `CSI` / `Guffy` on `sultan`) with auto-generated masks (`livery_01_mask.png`).
- **On-Foot VRAM Taint Guard & Full `256+` Part Strip (`dllmain.cpp`):** Requires sitting in the matching vehicle before live Free-Roam `Apply` (never polluting stock Mip 3..9 VRAM when triggered on foot), reads/strips all `>128` vehicle parts (`GetAllVehicleParts`), and ensures **`Revert [Del / Y]`** still restores `g_preview_clone` back to original livery/clean paint even if pressed while standing outside the clone.

### Highlights from `v0.8.0`
- **Hybrid Cold `part_id` Sandbox Engine (`VITASHA.asi v0.8.0`):**
  - Both **`Apply [Enter / A]`** and **`Preview [R / X]`** now switch cleanly to a cold/uncached `part_id` (`FindColdPreviewPart` + MRU/LRU `g_hot_diff_hashes` VRAM tracker) so both fresh spawned un-liveried vehicles (e.g. `sultan`) and cars after Pin/Unpin cycles render immediately (`reads > 0`).
  - **Automatic Story-Save Protection (`IS_ENTITY_A_MISSION_ENTITY` + ViceHook `holdGameSaves`):** Persistent Story/Personal Vehicles are automatically cloned once into a disposable **Sandbox Clone** (copying all `256+` paint/wheel/kit parts while leaving the real saved car & savedata 100% untouched). Once inside a Sandbox Clone or transient vehicle (`!IsEntityAMissionEntity`), subsequent **`Apply`** and **`Revert [Del / Y]`** swap `part_id` **instantaneously in-place (`<0.1s`)**—so `Revert` immediately restores stock vanilla (or clean paint) right on screen.

### Highlights from `v0.7.4`
- **Cold-Slot `Preview Clone [R / X]` (`FindColdPreviewPart`) & Full 256+ Part Copy:** Selects uncached full-color/masked livery slots strictly on disposable clones and leaves real Personal Vehicles untouched (`0%` savedata risk).
- **Early-Boot Pin Auto-Load (`EarlyBootPinMain`):** Arms pinned startup liveries ~0.3s after `VITASHA.asi` attaches before savegames stream vehicle textures into VRAM.

### Highlights from `v0.7.3`
- **Smart Equipped-Slot Auto-Match (`ResolvePartTextureBinding` + `scripts/export_part_map.py`):** `VITASHA.asi` reads your car's currently equipped livery part read-only (`getVehicleParts`) and automatically routes `textureReplace` (plus auto-generated `textures/livery_01_mask.png` in `bridge.ts`) directly onto your active slot's hash (`602` mapped part IDs via `part_hash_map.tsv`), so packs activate cleanly without calling `addVehiclePart`/`removeVehiclePart` on your Personal Vehicle.
- **Non-Destructive `Preview Clone [R / X]` (`g_preview_clone`):** Spawns a disposable preview clone 4.2m ahead cleanly with `SetVehicleAsNoLongerNeeded` on the clone alone—leaving your real saved vehicle intact and setting `part_id` on the clone only if starting from a plain un-liveried car.

### Highlights from `v0.7.2`
- **Strict Pure-RAM Savedata Lock (`VITASHA.asi v0.7.2`, `allow_part_edits: false`):** Fixed a critical savedata leak where legacy `part_id` overrides or manual part edits could leave a different vehicle livery slot persisted in savegames across autosave/reload even after `Revert`. `VITASHA.asi` now hard-ignores `part_id` and blocks `addVehiclePart`/`removeVehiclePart` by default (`textureReplace` + `textureSwapRemove` only in RAM).
- **117-Vehicle Asset-Free `uv_presets` Fallback (`scripts/export_uv_presets.py`):** Ships lightweight 2D UV2 wireframes, heatmaps, and `uv_zones.json` coordinates (`~16 MB`, `0` `.glb` meshes or Rockstar textures) so hosted Web Studio works out of the box for all 117 vehicles via the Reference Coupe 3D preview.

### Highlights from `v0.7.1`
- **Hosted Asset-Free Review & In-Browser Raw `.glb` UV2 Auto-Pipeline (`uvTemplateExport.ts` + `meshFilter.ts` + `App.tsx`):**
  - **Zero Rockstar Files Hosted, Instant Preview:** Even without running `extract_vehicles.py` (`studio/public/local_vehicles/` stays empty & gitignored), Web Studio launches cleanly in **Hosted Asset-Free Mode** on the built-in 3D Reference Coupe with all UI panels, 117 vehicle slot specs, BYOK AI, and PNG/SVG/Layered ZIP export active.
  - **Drag & Drop ANY `.glb` Straight Into Browser:** Users do **NOT** need to compile `vicerpf` or extract all 117 cars up front — download official **prebuilt** `vicerpf.exe` (or use `ViceHook 0.36.0`'s bundled `%LOCALAPPDATA%\ViceHook\vicerpf\vicerpf.exe`), run `vicerpf convert <car>_hi.zft --format glb`, and drag the `.glb` onto Studio. Studio automatically reads native `TEXCOORD_2` (`uv2`) or patched `livery_uv2`, builds crisp 2D UV Wireframe + UV Heatmap + per-panel `uv_zones`, and renders 3D preview client-side!
  - **Fast Single-Car Extraction (`--vehicle`):** Added `--vehicle <id>` (e.g., `npm run extract-vehicles -- --vehicle sultan,elegy`) to `scripts/extract_vehicles.py` for ~2–3s single-car local extraction.
- **`VITASHA.asi v0.7.1` Conflict-Free Hotkeys & `ViceHook 0.36.0` / `vicerpf 0.16.0` Update:**
  - Moved default keyboard drawer key from `F6` → **`F12`** so it no longer collides with `VODKA`/`larp` (`F5–F10`) or Garage (`F11`).
  - Changed default controller toggle from `LB+Down` → **`RB+Down`** / **`R1+Down`** (aligning cleanly alongside `ViceMenu` `RB+Right` and `Kerosene` `RB+Left`), with **asymmetric `holdGamePad`** so pressing `D-Pad Down` alone during normal driving never locks `RB`/`LB` or spams `ViceHook.log`.
  - Prebuilt release bundle packager (`scripts/package_release.ps1` / `npm run package:release`) outputs ready-to-drop `VITASHA-v0.7.1.zip` (`VITASHA.asi` + `vitasha_asi_probe.exe` + `.sha256`) so players don't need Visual Studio/CMake.

### Highlights from `v0.7.0`
- **Save-Safe Maskless Alpha Preservation (`baker.ts` + `App.tsx` + `bridge.ts`):** When importing into a **Maskless RGBA** livery slot (`Companion Mask Hash` empty), Studio automatically exports true transparent alpha (`alpha = 0` outside dilated decal fringes) instead of opaque solid background fill, keeping vehicle base paint intact in-game.
- **In-Game Mod Shop Slot Names & Resolution Guard (`extract_vehicles.py --enrich-labels` + Studio UI):** Chains `vehicleinfo` → `catalog_sp` (`_0x00000106`) → `american_final.rpf` (`global.zldbmt.json` / text tables) to display authentic Vice Auto Customs livery titles (e.g., *CSI Anime Special Edition*, *Spymaid X Edition*, *Twin Stripe*, *Grease Nation Racer*) with explicit `[Masked]` vs `[RGBA Maskless]` tags and exact pixel dimensions, plus automatic mismatch blocking when Studio bake resolution differs from target slot dimensions.
- **Auto-Connect Studio Bridge:** `ImporterBridgePanel` automatically pings `127.0.0.1:47832` on startup and loads staged `VITASHA/` RAM packages without extra clicks.
- **`VITASHA.asi` Quality-of-Life (Car Filter, Startup Pin, Auto-Sync):** Current-car priority sorting/filtering (`Left/Right`, `Tab`, `D-Pad Left/Right`), Startup Pin Auto-Load (`P` or `RT/R2` persisted in `vitasha_config.json`), and ~1.5s `VITASHA/` auto-sync watcher.

### Highlights from `v0.6.0`
- **Save-Safe 1-Click External RAM Swap (`VITASHA.asi` + Studio `Import ke VITASHA` · `0 GB` RPF):**
  - Web Studio Bridge ([ImporterBridgePanel.tsx](studio/src/components/ImporterBridgePanel.tsx) + `/api/vitasha-install`) writes exported PNG + `mod_manifest.json` directly into `<VODKA|larp>/VITASHA/<DecalName>/` for whichever stock livery hash you pick (`115/115` vehicles) — **without editing `.rpf` files or injecting custom RPF `part_id`s into savedata**.
  - ViceHook C++17 plugin ([asi/](asi/README.md)) opens a floating Direct2D overlay via **`F12`** (keyboard) or **`RB + D-Pad Down`** / **`R1 + Down`** (Xbox & PlayStation controllers) — keeping **`F4`** (ViceMenu), **`F5–F10`** (VODKA/larp), and **`F11`** (Garage) clean.
  - Full Door Mesh `UV2` coverage (`extract_vehicles.py`, `meshFilter.ts`, `Viewport3D.tsx`), `vicerpf mod live` watcher, `clip_to_zone`, 3D picking, and built-in typography/stripes.

### Highlights from `v0.5.0`
- **Full `115 / 115` Vehicle Stock Hash Mapping:** `scripts/extract_vehicles.py` parses `vehicle_metadata.rpf`, `texture-labels.tsv`, and silhouette fallbacks with native `TEXCOORD_2`, cab-over fixes (`iota`), per-panel `uv_zones.json`, and **`vicerpf 0.15.0`** / **`ViceHook 0.34.0`** support.

### Highlights from `v0.4.0` & `v0.3.0`
- **Pro 2D Canvas Manipulation & 3D Paint Finish Presets (`v0.4.0`):** Scroll-wheel **2D Zoom** (`100%–800%`), **Space+Drag / Middle-Drag Pan**, on-canvas resize/rotate handles, **Aspect Ratio Lock**, **3D Finish** presets (**Glossy**, **Satin**, **Matte**, **Metallic**), layered `.svg` / `.zip` template packs, and `VITASHA.asi` Auto-Switch / Rescan menu actions.
- **Local Vehicle UV2 Extractor (`v0.3.0`):** Extracts `*_hi.zft` → UV2-patched `.glb`, color-coded 3D-panel wireframes/heatmaps, and `2048×2048` / `4096×4096` transparent GFX templates with Anti-Fringe Bake & `vicerpf` `.zip` packaging.

### Prerequisites & Current Limitations (WIP)

- **Requires Prebuilt [`vicerpf`](https://github.com/0x000NULL/vicerpf) and [`ViceHook`](https://github.com/0x000NULL/vicehook) (No Compiling Required):**
  - **`vicerpf` (`0.15.0+`, prebuilt `0.16.0` is also bundled inside `ViceHook 0.36.0`)** converts `.zft` → `.glb` (drop 1 `.glb` directly onto Studio, or batch via `npm run extract-vehicles`), encodes external `.ttpf` RAM textures in-game, and packs optional `.rpf`/`.zip` mods for `VODKA` / `larp`.
  - **`ViceHook` (`0.25.0+`, tested `0.36.0`)** runs prebuilt [VITASHA.asi](asi/README.md) in-game for 0 GB External RAM livery swaps (`F12` or Xbox `RB+Down` / PS `R1+Down`).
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

### Installing / Building `VITASHA.asi` (In-Game Plugin)

Download the prebuilt **`VITASHA-v0.9.5.zip`** from GitHub Releases (no compiler required), or build from source with CMake + MSVC and bundle via `npm run package:release`:

```powershell
cmake -S asi -B asi/build
cmake --build asi/build --config Release
```

Copy `mods/VITASHA.asi` to your runner's `mods/` folder (`%LOCALAPPDATA%\VODKA\mods\`), place exported decal folders in `<runner>\VITASHA\<DecalName>\`, and press **`F12`** (keyboard) or **`RB + D-Pad Down`** / **`R1 + Down`** (controller) in-game. Run offline verification with `.\asi\build\Release\vitasha_asi_probe.exe "%LOCALAPPDATA%\VODKA"`. See [asi/README.md](asi/README.md) for all controller mappings.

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
