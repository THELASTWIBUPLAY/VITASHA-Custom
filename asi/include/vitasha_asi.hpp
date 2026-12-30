#pragma once

#include <cstdint>
#include <filesystem>
#include <string>
#include <vector>

namespace vitasha {

constexpr const char* kSupportedGameBuild = "1.0.2.1";
constexpr const char* kVitashaFolderName = "VITASHA";

struct DecalPackageEntry {
  std::string folder_name;
  std::string display_name;
  std::string mod_id;
  std::string game_build;
  std::string vehicle_id;
  std::string livery_slot;
  std::string part_id_hex;
  std::string target_hash;
  std::string target_store;
  std::string mask_hash;
  std::string mask_store;
  std::filesystem::path package_dir;
  std::filesystem::path diffuse_path;
  std::filesystem::path diffuse_png_path;
  std::filesystem::path mask_path;
  std::filesystem::path mask_png_path;
  std::filesystem::path auto_mask_png_path;
  bool offline_only = false;
  bool has_dds = false;
  bool has_vicerpf_mod = false;
  std::string vicerpf_mod_name;
};

struct VitashaConfig {
  std::string expected_game_build = kSupportedGameBuild;
  bool offline_only = true;
  bool prefer_dds = false;
  bool auto_uninstall_conflicts = true;
  bool allow_part_edits = false;  // Hard-disabled by default so VITASHA never mutates vehicle parts / savedata
  std::string toggle_key = "F12";
  std::string toggle_pad_combo = "RB+DPAD_DOWN";
  bool register_vicemenu = false;
  std::string pinned_package;
  bool auto_apply_pinned = true;
};

// Bitmasks matching XINPUT_GAMEPAD_* plus ViceHook VH_PADMASK_* extensions.
constexpr uint32_t kPadDpadUp = 0x0001u;
constexpr uint32_t kPadDpadDown = 0x0002u;
constexpr uint32_t kPadDpadLeft = 0x0004u;
constexpr uint32_t kPadDpadRight = 0x0008u;
constexpr uint32_t kPadStart = 0x0010u;
constexpr uint32_t kPadBack = 0x0020u;
constexpr uint32_t kPadLeftThumb = 0x0040u;
constexpr uint32_t kPadRightThumb = 0x0080u;
constexpr uint32_t kPadLeftShoulder = 0x0100u;
constexpr uint32_t kPadRightShoulder = 0x0200u;
constexpr uint32_t kPadA = 0x1000u;
constexpr uint32_t kPadB = 0x2000u;
constexpr uint32_t kPadX = 0x4000u;
constexpr uint32_t kPadY = 0x8000u;
constexpr uint32_t kPadLeftTrigger = 0x10000u;   // VH_PADMASK_LT
constexpr uint32_t kPadRightTrigger = 0x20000u;  // VH_PADMASK_RT
constexpr uint32_t kPadLeftStick = 0x40000u;     // VH_PADMASK_LEFT_STICK
constexpr uint32_t kPadRightStick = 0x80000u;    // VH_PADMASK_RIGHT_STICK

struct PadCombo {
  bool enabled = false;
  uint32_t modifier_mask = 0;
  uint32_t trigger_mask = 0;
  int modifier_vk = 0;
  int trigger_vk = 0;
  std::string label_xbox;
  std::string label_ps;
};

struct ScanReport {
  std::filesystem::path vitasha_root;
  bool created_on_first_run = false;
  VitashaConfig config;
  std::vector<DecalPackageEntry> valid_entries;
  std::vector<std::string> warnings;
};

/**
 * Abstract runtime hook interface.
 */
class IRuntimeTextureHook {
 public:
  virtual ~IRuntimeTextureHook() = default;
  virtual bool OnInitialize(const std::filesystem::path& vitasha_root) = 0;
  virtual bool RegisterVehicleLivery(const DecalPackageEntry& entry) = 0;
  virtual void OnShutdown() = 0;
};

/**
 * Computes the lower 64 bits of MurmurHash3_x64_128 (seed = 0) of lowercased ASCII name,
 * matching GTA VI's 64-bit model keys (e.g. "banshee" -> 0x4892BE1F9E76DE37).
 */
uint64_t MurmurHash3Low64(const std::string& name);

/**
 * Computes classic GTA RAGE JOAAT 32-bit hash of lowercased ASCII string.
 */
uint32_t Joaat32(const std::string& text);

bool ParseHexUInt32(const std::string& text, uint32_t* out);
bool ParseHexUInt64(const std::string& text, uint64_t* out);

/**
 * Maps a configured toggle key name (e.g. "F12", "F7", "F9", "0x7B") to a Win32 VK code.
 */
int ParseToggleKeyVk(const std::string& key_name);

/**
 * Parses a configured gamepad toggle combo (e.g. "RB+DPAD_DOWN", "LB+RS", "RB+LEFT", "NONE").
 * Supports Xbox (LB/RB/LT/RT/LS/RS/A/B/X/Y/BACK) and PlayStation (L1/R1/L2/R2/L3/R3/CROSS/CIRCLE/SQUARE/TRIANGLE/SHARE).
 */
PadCombo ParsePadCombo(const std::string& combo_spec);

/**
 * Infers relative vehicle store path ("data/ttdb/vehicles/ttdb_vehicles_loose_{0|1}_1.ttpf")
 * from the least-significant byte parity of a 16-hex texture hash.
 */
std::string InferStorePathFromHash16(const std::string& hex16);

/**
 * Normalizes a store filename or relative path into "data/ttdb/vehicles/<store>.ttpf".
 */
std::string NormalizeVehicleStorePath(const std::string& store, const std::string& hash16);

struct PartTextureBinding {
  uint32_t part_id = 0;
  std::string vehicle_id;
  std::string diff_hash;
  std::string mask_hash;
};

/**
 * Resolves a runtime vehicle livery part_id (e.g. 0x867D790E on Elegy) to its underlying
 * 16-hex diffuse & mask texture hashes so Pure-RAM swap can auto-target any equipped slot.
 */
bool ResolvePartTextureBinding(const std::filesystem::path& vitasha_root,
                               uint32_t part_id,
                               PartTextureBinding* out);

/**
 * Resolves the companion mask hash for a given diffuse texture hash from part_hash_map.tsv
 * (used when a package has textures/livery_01_mask.png on disk without explicit mask_hash).
 */
std::string ResolveMaskHashForDiffHash(const std::filesystem::path& vitasha_root,
                                       const std::string& diff_hash);

/**
 * Reverse-maps a 16-hex diffuse hash to a compatible vehicle part_id for disposable Preview Clones.
 */
uint32_t FindPreferredPartForHash(const std::filesystem::path& vitasha_root,
                                  const std::string& vehicle_id,
                                  const std::string& diff_hash16);

/**
 * Selects a different ("cold", uncached in VRAM) full-color livery part for Preview Clone
 * so `textureReplace` streams immediately without touching or mutating the player's real car.
 */
bool FindColdPreviewPart(const std::filesystem::path& vitasha_root,
                         const std::string& vehicle_id,
                         uint32_t hot_part_id,
                         const std::string& hot_diff_hash,
                         uint32_t also_avoid_part_id,
                         bool has_mask_png,
                         PartTextureBinding* out,
                         const std::vector<std::string>& extra_hot_hashes = {});

/**
 * Returns known stock livery part IDs (customizable + bespoke slots) for optional clean part switching.
 */
std::vector<uint32_t> GetKnownVehicleLiveryPartIds(const std::string& vehicle_id);

/**
 * Resolves vehicle id ("elegy", "sultan", ...) from a 64-bit runtime model key if known.
 */
std::string IdentifyVehicleIdByModelKey(uint64_t model_key);

/**
 * First-run bootstrap: ensures <runner_root>/VITASHA/ and vitasha_config.json exist.
 * Returns true if the VITASHA directory was freshly created on this run.
 */
bool BootstrapVitashaDirectory(const std::filesystem::path& runner_root, std::string* error_out = nullptr);

/**
 * Loads settings from <vitasha_root>/vitasha_config.json (falls back to defaults if absent).
 */
VitashaConfig LoadVitashaConfig(const std::filesystem::path& vitasha_root);

/**
 * Persists VitashaConfig settings (e.g. pinned_package) cleanly to <vitasha_root>/vitasha_config.json.
 */
bool SaveVitashaConfig(const std::filesystem::path& vitasha_root, const VitashaConfig& cfg);

/**
 * Metadata for a single pre-encoded ViceHook texture chunk stored on disk.
 */
struct PrebakedChunk {
  uint64_t offset = 0;
  uint32_t stored_size = 0;
  uint32_t size = 0;
  std::string bin_path_utf8;
};

/**
 * Validated set of pre-encoded chunks for a single texture key inside a decal package.
 */
struct PrebakedTextureCache {
  std::string store_filename;
  std::vector<PrebakedChunk> chunks;
};

/**
 * Computes a portable content signature ("v1:<bytes>:<sha256_16>") for a file.
 * Returns an empty string if the file cannot be read.
 */
std::string ComputeFileContentSignature(const std::filesystem::path& file_path);

/**
 * Loads a validated pre-encoded .chunk_cache/<key16>/ entry matching source_png_path's signature.
 */
bool LoadChunkCacheForKey(const std::filesystem::path& package_dir,
                          const std::string& key_hex16,
                          const std::filesystem::path& source_png_path,
                          PrebakedTextureCache* out_cache,
                          std::string* out_error = nullptr);

/**
 * Persists cache.sig inside .chunk_cache/<key16>/ after successful encoding.
 */
bool WriteChunkCacheSignature(const std::filesystem::path& package_dir,
                              const std::string& key_hex16,
                              const std::filesystem::path& source_png_path,
                              std::string* out_error = nullptr);

/**
 * Computes a lightweight 64-bit signature of package manifests and PNG timestamps/sizes
 * for automatic Studio update detection.
 */
uint64_t ComputeVitashaDirectorySignature(const std::filesystem::path& vitasha_root);

/**
 * Scans <runner_root>/VITASHA/<DecalFolder>/ for mod_manifest.json packages,
 * validates game_build == "1.0.2.1" and offline_only == true, and resolves texture paths.
 */
ScanReport ScanVitashaPackages(const std::filesystem::path& runner_root);

/**
 * Extracts installed `vitasha-*` mod names from ViceHook/vicerpf JSONL output lines.
 */
std::vector<std::string> ParseInstalledVitashaModNames(const std::string& jsonl_output);

/**
 * Appends a diagnostic line to <runner_root>/VITASHA/vitasha.log.
 */
void AppendLogLine(const std::filesystem::path& vitasha_root, const std::string& line);

}  // namespace vitasha
