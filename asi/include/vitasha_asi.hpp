#pragma once

#include <filesystem>
#include <string>
#include <vector>

namespace vitasha {

constexpr const char* kSupportedGameBuild = "1.0.2.1";
constexpr const char* kVitashaFolderName = "VITASHA";

struct DecalPackageEntry {
  std::string folder_name;
  std::string mod_id;
  std::string game_build;
  std::string vehicle_id;
  std::string livery_slot;
  std::string target_hash;
  std::filesystem::path package_dir;
  std::filesystem::path diffuse_path;
  std::filesystem::path mask_path;
  bool offline_only = false;
  bool has_dds = false;
  bool has_vicerpf_mod = false;
  std::string vicerpf_mod_name;
};

struct VitashaConfig {
  std::string expected_game_build = kSupportedGameBuild;
  bool offline_only = true;
  bool prefer_dds = true;
  bool auto_uninstall_conflicts = true;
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
 * Implement this using your local VODKA / larp native SDK headers (texture dictionary / RPF9 override)
 * without hardcoding unverified memory offsets in this repository.
 */
class IRuntimeTextureHook {
 public:
  virtual ~IRuntimeTextureHook() = default;
  virtual bool OnInitialize(const std::filesystem::path& vitasha_root) = 0;
  virtual bool RegisterVehicleLivery(const DecalPackageEntry& entry) = 0;
  virtual void OnShutdown() = 0;
};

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
