#include "vitasha_asi.hpp"

#include <iomanip>
#include <iostream>

int main(int argc, char** argv) {
  const std::filesystem::path root =
      argc > 1 ? std::filesystem::path(argv[1]) : std::filesystem::current_path();

  const vitasha::ScanReport report = vitasha::ScanVitashaPackages(root);
  std::cout << "VITASHA root: " << report.vitasha_root.string()
            << " (first_run_created=" << (report.created_on_first_run ? "true" : "false") << ")\n";
  std::cout << "Config: build=" << report.config.expected_game_build
            << " toggle_key=" << report.config.toggle_key
            << " register_vicemenu=" << (report.config.register_vicemenu ? "true" : "false")
            << " prefer_dds=" << (report.config.prefer_dds ? "true" : "false") << "\n";
  std::cout << "Sanity Murmur3('banshee')=0x" << std::hex << std::uppercase
            << vitasha::MurmurHash3Low64("banshee") << std::dec << "\n";

  for (const auto& warn : report.warnings) {
    std::cout << "  [WARN] " << warn << "\n";
  }

  std::cout << "Discovered valid decals: " << report.valid_entries.size() << "\n";
  for (const auto& entry : report.valid_entries) {
    const auto donors = vitasha::GetNonAnimeDonorSlots(entry.vehicle_id);
    std::cout << "  - " << entry.folder_name
              << " | name=" << entry.display_name
              << " | vehicle=" << entry.vehicle_id
              << " | part=" << (entry.part_id_hex.empty() ? (donors.empty() ? "-" : donors[0].part_hex) : entry.part_id_hex)
              << " | hash=" << (entry.target_hash.empty() ? (donors.empty() ? "-" : donors[0].target_hash) : entry.target_hash)
              << " | store=" << (entry.target_store.empty() ? (donors.empty() ? "-" : donors[0].target_store) : entry.target_store)
              << " | png=" << entry.diffuse_png_path.string() << "\n";
  }
  return 0;
}
