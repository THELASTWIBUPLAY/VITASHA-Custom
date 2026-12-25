#include "vitasha_asi.hpp"

#include <iostream>

int main(int argc, char** argv) {
  const std::filesystem::path root =
      argc > 1 ? std::filesystem::path(argv[1]) : std::filesystem::current_path();

  const vitasha::ScanReport report = vitasha::ScanVitashaPackages(root);
  std::cout << "VITASHA root: " << report.vitasha_root.string()
            << " (first_run_created=" << (report.created_on_first_run ? "true" : "false") << ")\n";
  std::cout << "Config: build=" << report.config.expected_game_build
            << " prefer_dds=" << (report.config.prefer_dds ? "true" : "false")
            << " auto_uninstall_conflicts=" << (report.config.auto_uninstall_conflicts ? "true" : "false") << "\n";

  for (const auto& warn : report.warnings) {
    std::cout << "  [WARN] " << warn << "\n";
  }

  std::cout << "Discovered valid decals: " << report.valid_entries.size() << "\n";
  for (const auto& entry : report.valid_entries) {
    std::cout << "  - " << entry.folder_name
              << " | vehicle=" << entry.vehicle_id
              << " | slot=" << entry.livery_slot
              << " | hash=" << (entry.target_hash.empty() ? "-" : entry.target_hash)
              << " | rpf=" << (entry.has_vicerpf_mod ? entry.vicerpf_mod_name : "none")
              << " | dds=" << (entry.has_dds ? "yes" : "no")
              << " | diffuse=" << entry.diffuse_path.string() << "\n";
  }
  return 0;
}
