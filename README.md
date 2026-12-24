# VITASHA-Custom — ITASHA Custom Studio & Importer Pipeline (`v0.2.0`)

[English](README.md) | [Bahasa Indonesia](README.id.md)

> **Status: Active Development (`v0.2.0` Alpha)**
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

### What's New in `v0.2.0`
- **True `TEXCOORD_2` (`UV2`) Support:** Direct `UV2` extraction & patching pipeline for `.zft` → `.glb` models, matching in-game vehicle livery layouts 1:1.
- **Category & Search Vehicle Browser:** Filter vehicles by in-game RPF category (`Sedan`, `Compact`, `Sport`, `Muscle`, `Coupe`, `SUV`, `Off-Road`, etc.) and search by vehicle name or ID.
- **Live Body Paint Color & Transparent Decal Masking:** Preview transparent decals over selectable car paint colors in 2D/3D and automatically map Studio alpha masks (`0..255`) to GTA VI's livery opacity mask (`R = 128..255`).
- **Offline Local BG Remover (`BYOKPanel`):** Instant browser-side flood-fill outer background remover (no API key or cost required) alongside BYOK AI adapters.
- **1-Click `vicerpf` Bridge Install:** Pack & deploy diffuse + companion mask PNGs cleanly into the `VODKA` / `larp` `mods` layer via `vicerpf mod init` + `vicerpf mod install --mods ...` without modifying original game files.

---

## Prerequisites & Current Limitations (WIP)

- **Requires [`vicerpf`](https://github.com/0x000NULL/vicerpf):** You need `vicerpf` installed locally to:
  1. **Extract & load vehicle assets** (`.zft` → `.glb` + `UV2` templates) into `studio/public/local_vehicles/`, and
  2. **Pack & install baked mods** into your `VODKA` / `larp` `mods` folder (`vicerpf mod init` + `vicerpf mod install`).
- **Bake & Pack Pipeline is Still Raw:** In-game rendering works end-to-end, but the bake/pack workflow is still experimental — it currently replaces an existing livery texture by 16-hex target hash (auto-mapped for `sultan`, `elegy`, and `akane`; manual hash input for other vehicles) rather than adding standalone livery slots.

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
