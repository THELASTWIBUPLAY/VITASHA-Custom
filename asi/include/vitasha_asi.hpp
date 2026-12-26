#pragma once

#include <cstdint>
#include <filesystem>
#include <string>
#include <vector>

namespace vitasha {

constexpr const char* kSupportedGameBuild = "1.0.2.1";
constexpr const char* kVitashaFolderName = "VITASHA";

struct NonAnimeDonorSlot {
  std::string vehicle_id;
  uint32_t part_id = 0;
  std::string part_hex;
  std::string target_hash;
  std::string target_store;
  std::string mask_hash;
  std::string mask_store;
  std::string donor_name;
};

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
  std::string toggle_key = "F6";
  bool register_vicemenu = false;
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
 * Maps a configured toggle key name (e.g. "F7", "F6", "F9", "0x76") to a Win32 VK code.
 */
int ParseToggleKeyVk(const std::string& key_name);

/**
 * Infers relative vehicle store path ("data/ttdb/vehicles/ttdb_vehicles_loose_{0|1}_1.ttpf")
 * from the least-significant byte parity of a 16-hex texture hash.
 */
std::string InferStorePathFromHash16(const std::string& hex16);

/**
 * Returns verified non-anime 2048x2048 donor livery slots for supported vehicles (e.g. elegy, sultan).
 */
std::vector<NonAnimeDonorSlot> GetNonAnimeDonorSlots(const std::string& vehicle_id);

/**
 * Returns known stock livery part IDs (customizable + bespoke slots) for clean removal before applying.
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
