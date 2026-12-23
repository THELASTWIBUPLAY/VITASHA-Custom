#include "vitasha_asi.hpp"

#include <cctype>
#include <fstream>
#include <sstream>

namespace vitasha {
namespace {

std::string ReadWholeFile(const std::filesystem::path& p) {
  std::ifstream ifs(p, std::ios::in | std::ios::binary);
  if (!ifs) return {};
  std::ostringstream oss;
  oss << ifs.rdbuf();
  return oss.str();
}

// Lightweight JSON string property extractor for flat/nested manifest fields without external deps.
std::string ExtractJsonStringField(const std::string& json, const std::string& key) {
  const std::string needle = "\"" + key + "\"";
  std::size_t pos = json.find(needle);
  if (pos == std::string::npos) return {};
  pos = json.find(':', pos + needle.size());
  if (pos == std::string::npos) return {};
  pos++;
  while (pos < json.size() && std::isspace(static_cast<unsigned char>(json[pos]))) {
    pos++;
  }
  if (pos >= json.size() || json[pos] != '"') return {};
  pos++;
  std::string out;
  while (pos < json.size() && json[pos] != '"') {
    if (json[pos] == '\\' && pos + 1 < json.size()) {
      pos++;
    }
    out.push_back(json[pos]);
    pos++;
  }
  return out;
}

bool ExtractJsonBoolField(const std::string& json, const std::string& key, bool default_val) {
  const std::string needle = "\"" + key + "\"";
  std::size_t pos = json.find(needle);
  if (pos == std::string::npos) return default_val;
  pos = json.find(':', pos + needle.size());
  if (pos == std::string::npos) return default_val;
  pos++;
  while (pos < json.size() && std::isspace(static_cast<unsigned char>(json[pos]))) {
    pos++;
  }
  if (json.compare(pos, 4, "true") == 0) return true;
  if (json.compare(pos, 5, "false") == 0) return false;
  return default_val;
}

std::filesystem::path PreferDdsIfPresent(const std::filesystem::path& png_path) {
  std::filesystem::path dds_path = png_path;
  dds_path.replace_extension(".dds");
  std::error_code ec;
  if (std::filesystem::is_regular_file(dds_path, ec)) {
    return dds_path;
  }
  return png_path;
}

}  // namespace

bool BootstrapVitashaDirectory(const std::filesystem::path& runner_root, std::string* error_out) {
  std::error_code ec;
  const std::filesystem::path vitasha_dir = runner_root / kVitashaFolderName;
  const bool existed = std::filesystem::exists(vitasha_dir, ec);

  if (!existed) {
    if (!std::filesystem::create_directories(vitasha_dir, ec)) {
      if (error_out) *error_out = "Failed to create VITASHA directory: " + ec.message();
      return false;
    }
  }

  const std::filesystem::path config_path = vitasha_dir / "vitasha_config.json";
  if (!std::filesystem::exists(config_path, ec)) {
    std::ofstream ofs(config_path, std::ios::out | std::ios::trunc);
    if (ofs) {
      ofs << "{\n"
          << "  \"schema_version\": \"1.0.0\",\n"
          << "  \"expected_game_build\": \"" << kSupportedGameBuild << "\",\n"
          << "  \"offline_only\": true,\n"
          << "  \"prefer_dds\": true,\n"
          << "  \"note\": \"Place exported decal folders inside VITASHA/<DecalName>/ via ITASHA Custom Importer.\"\n"
          << "}\n";
    }
  }

  return !existed;
}

void AppendLogLine(const std::filesystem::path& vitasha_root, const std::string& line) {
  std::ofstream ofs(vitasha_root / "vitasha.log", std::ios::out | std::ios::app);
  if (ofs) {
    ofs << line << "\n";
  }
}

ScanReport ScanVitashaPackages(const std::filesystem::path& runner_root) {
  ScanReport report;
  report.vitasha_root = runner_root / kVitashaFolderName;
  report.created_on_first_run = BootstrapVitashaDirectory(runner_root);

  std::error_code ec;
  for (const auto& dir_entry : std::filesystem::directory_iterator(report.vitasha_root, ec)) {
    if (!dir_entry.is_directory(ec)) continue;
    const std::string folder_name = dir_entry.path().filename().string();
    if (!folder_name.empty() && folder_name[0] == '.') continue;

    const std::filesystem::path manifest_path = dir_entry.path() / "mod_manifest.json";
    const std::filesystem::path vicerpf_path = dir_entry.path() / "vicerpf-mod.json";
    const bool has_manifest = std::filesystem::is_regular_file(manifest_path, ec);
    const bool has_vicerpf = std::filesystem::is_regular_file(vicerpf_path, ec);

    if (!has_manifest && !has_vicerpf) {
      report.warnings.push_back("Skipping '" + folder_name + "': missing mod_manifest.json and vicerpf-mod.json");
      continue;
    }

    DecalPackageEntry item;
    item.folder_name = folder_name;
    item.package_dir = dir_entry.path();
    item.has_vicerpf_mod = has_vicerpf;

    if (has_vicerpf) {
      const std::string vraw = ReadWholeFile(vicerpf_path);
      item.vicerpf_mod_name = ExtractJsonStringField(vraw, "name");
      if (item.vicerpf_mod_name.empty()) {
        item.vicerpf_mod_name = folder_name;
      }
      if (!has_manifest) {
        item.mod_id = item.vicerpf_mod_name;
        item.game_build = ExtractJsonStringField(vraw, "build");
        if (item.game_build.empty()) item.game_build = kSupportedGameBuild;
        item.vehicle_id = "custom";
        item.livery_slot = "rpf_mod";
        item.offline_only = true;
        if (item.game_build != kSupportedGameBuild) {
          report.warnings.push_back(
              "Rejected '" + folder_name + "': vicerpf-mod build '" + item.game_build + "' != '" + kSupportedGameBuild + "'"
          );
          continue;
        }
        report.valid_entries.push_back(std::move(item));
        continue;
      }
    }

    const std::string raw = ReadWholeFile(manifest_path);
    item.mod_id = ExtractJsonStringField(raw, "mod_id");
    item.game_build = ExtractJsonStringField(raw, "game_build");
    item.vehicle_id = ExtractJsonStringField(raw, "vehicle_id");
    item.livery_slot = ExtractJsonStringField(raw, "livery_slot");
    item.offline_only = ExtractJsonBoolField(raw, "offline_only", false);

    if (!item.offline_only) {
      report.warnings.push_back("Rejected '" + folder_name + "': offline_only must be true");
      continue;
    }
    if (item.game_build != kSupportedGameBuild) {
      report.warnings.push_back(
          "Rejected '" + folder_name + "': game_build '" + item.game_build + "' != '" + kSupportedGameBuild + "'"
      );
      continue;
    }

    const std::string diff_rel = ExtractJsonStringField(raw, "diffuse");
    if (diff_rel.empty()) {
      report.warnings.push_back("Rejected '" + folder_name + "': missing files.diffuse");
      continue;
    }

    const std::filesystem::path diff_png = dir_entry.path() / diff_rel;
    const std::filesystem::path resolved_diff = PreferDdsIfPresent(diff_png);
    if (!std::filesystem::is_regular_file(resolved_diff, ec)) {
      report.warnings.push_back("Rejected '" + folder_name + "': diffuse file missing on disk");
      continue;
    }

    item.diffuse_path = resolved_diff;
    item.has_dds = (resolved_diff.extension() == ".dds");

    const std::string mask_rel = ExtractJsonStringField(raw, "mask");
    if (!mask_rel.empty()) {
      const std::filesystem::path resolved_mask = PreferDdsIfPresent(dir_entry.path() / mask_rel);
      if (std::filesystem::is_regular_file(resolved_mask, ec)) {
        item.mask_path = resolved_mask;
      }
    }

    report.valid_entries.push_back(std::move(item));
  }

  return report;
}

}  // namespace vitasha
