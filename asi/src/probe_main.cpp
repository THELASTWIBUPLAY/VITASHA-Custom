#include "vitasha_asi.hpp"

#include <iostream>

int main(int argc, char** argv) {
  const std::filesystem::path root =
      argc > 1 ? std::filesystem::path(argv[1]) : std::filesystem::current_path();

  const vitasha::ScanReport report = vitasha::ScanVitashaPackages(root);
  std::cout << "VITASHA root: " << report.vitasha_root.string()
            << " (first_run_created=" << (report.created_on_first_run ? "true" : "false") << ")\n";

  for (const auto& warn : report.warnings) {
    std::cout << "  [WARN] " << warn << "\n";
  }

  std::cout << "Discovered valid decals: " << report.valid_entries.size() << "\n";
  for (const auto& entry : report.valid_entries) {
    std::cout << "  - " << entry.folder_name
              << " | vehicle=" << entry.vehicle_id
              << " | slot=" << entry.livery_slot
              << " | dds=" << (entry.has_dds ? "yes" : "no")
              << " | diffuse=" << entry.diffuse_path.string() << "\n";
  }
  return 0;
}
