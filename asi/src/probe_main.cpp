#include "vitasha_asi.hpp"

#include <iomanip>
#include <iostream>

int main(int argc, char** argv) {
  const std::filesystem::path root =
      argc > 1 ? std::filesystem::path(argv[1]) : std::filesystem::current_path();

  const vitasha::ScanReport report = vitasha::ScanVitashaPackages(root);
  std::cout << "VITASHA root: " << report.vitasha_root.string()
            << " (first_run_created=" << (report.created_on_first_run ? "true" : "false") << ")\n";
  const vitasha::PadCombo pad = vitasha::ParsePadCombo(report.config.toggle_pad_combo);
  std::cout << "Config: build=" << report.config.expected_game_build
            << " toggle_key=" << report.config.toggle_key
            << " pad_combo=" << report.config.toggle_pad_combo
            << " (" << (pad.enabled ? ("Xbox:" + pad.label_xbox + "/PS:" + pad.label_ps) : "disabled") << ")"
            << " register_vicemenu=" << (report.config.register_vicemenu ? "true" : "false")
            << " prefer_dds=" << (report.config.prefer_dds ? "true" : "false")
            << " pinned=" << (report.config.pinned_package.empty() ? "-" : report.config.pinned_package)
            << " auto_apply=" << (report.config.auto_apply_pinned ? "true" : "false") << "\n";
  std::cout << "Directory signature=0x" << std::hex << std::uppercase
            << vitasha::ComputeVitashaDirectorySignature(report.vitasha_root) << std::dec << "\n";
  std::cout << "Sanity Murmur3('banshee')=0x" << std::hex << std::uppercase
            << vitasha::MurmurHash3Low64("banshee") << std::dec << "\n";
  vitasha::PartTextureBinding b_elegy;
  const bool found_yago = vitasha::ResolvePartTextureBinding(report.vitasha_root, 0x867D790Eu, &b_elegy);
  vitasha::PartTextureBinding cold_elegy;
  const bool found_cold = vitasha::FindColdPreviewPart(report.vitasha_root, "elegy", 0x867D790Eu, "9020be3013f8e83b", 0, true, &cold_elegy);
  vitasha::PartTextureBinding cold_elegy2;
  const bool found_cold2 = found_cold && vitasha::FindColdPreviewPart(
      report.vitasha_root, "elegy", 0x867D790Eu, "9020be3013f8e83b", cold_elegy.part_id, true, &cold_elegy2,
      {cold_elegy.diff_hash});
  vitasha::PartTextureBinding cold_sultan;
  const bool found_sultan = vitasha::FindColdPreviewPart(report.vitasha_root, "sultan", 0, "", 0, true, &cold_sultan);
  std::cout << "Sanity PartMap: 0x867D790E=" << (found_yago ? b_elegy.diff_hash : "missing")
            << " rev_part=0x" << std::hex << vitasha::FindPreferredPartForHash(report.vitasha_root, "elegy", "9020be3013f8e83b")
            << " cold_preview=" << (found_cold ? cold_elegy.diff_hash : "none")
            << " cold_next=" << (found_cold2 ? cold_elegy2.diff_hash : "none")
            << " cold_sultan=" << (found_sultan ? cold_sultan.diff_hash : "none")
            << " sultan_mask=" << vitasha::ResolveMaskHashForDiffHash(report.vitasha_root, "666ebf72da910eb6")
            << std::dec << "\n";
  const vitasha::PadCombo c_ps = vitasha::ParsePadCombo("L1+Down");
  const vitasha::PadCombo c_rb = vitasha::ParsePadCombo("RB+DPAD_DOWN");
  const vitasha::PadCombo c_rs = vitasha::ParsePadCombo("RB+RS");
  const vitasha::PadCombo c_off = vitasha::ParsePadCombo("NONE");
  std::cout << "Sanity PadCombo: L1+Down=(mod=0x" << std::hex << c_ps.modifier_mask
            << ",trig=0x" << c_ps.trigger_mask << ",ps=" << c_ps.label_ps << ")"
            << " RB+DPAD_DOWN=(mod=0x" << c_rb.modifier_mask << ",trig=0x" << c_rb.trigger_mask
            << ",ps=" << c_rb.label_ps << ")"
            << " RB+RS=(mod=0x" << c_rs.modifier_mask << ",trig=0x" << c_rs.trigger_mask << ")"
            << " NONE=(enabled=" << (c_off.enabled ? "true" : "false") << ")" << std::dec << "\n";

  for (const auto& warn : report.warnings) {
    std::cout << "  [WARN] " << warn << "\n";
  }

  std::cout << "Discovered valid decals: " << report.valid_entries.size() << "\n";
  for (const auto& entry : report.valid_entries) {
    vitasha::PrebakedTextureCache cache_probe;
    std::string cache_err;
    const bool cached = !entry.target_hash.empty() &&
                        vitasha::LoadChunkCacheForKey(entry.package_dir, entry.target_hash,
                                                      entry.diffuse_png_path, &cache_probe, &cache_err);
    vitasha::PartTextureBinding cold_slot;
    const std::filesystem::path mask_png = entry.package_dir / "textures" / "livery_01_mask.png";
    const bool has_mask = std::filesystem::is_regular_file(mask_png);
    const bool has_cold = vitasha::FindColdPreviewPart(
        report.vitasha_root, entry.vehicle_id, 0, entry.target_hash, 0, has_mask, &cold_slot);
    vitasha::PrebakedTextureCache cold_diff_cache;
    vitasha::PrebakedTextureCache cold_mask_cache;
    const bool cold_diff_hit = has_cold && vitasha::LoadChunkCacheForKey(
        entry.package_dir, cold_slot.diff_hash, entry.diffuse_png_path, &cold_diff_cache);
    const bool cold_mask_hit = has_cold && has_mask && !cold_slot.mask_hash.empty() &&
        vitasha::LoadChunkCacheForKey(entry.package_dir, cold_slot.mask_hash, mask_png, &cold_mask_cache);
    std::cout << "  - " << entry.folder_name
              << " | name=" << entry.display_name
              << " | vehicle=" << entry.vehicle_id
              << " | part=" << (entry.part_id_hex.empty() ? "-" : entry.part_id_hex)
              << " | hash=" << (entry.target_hash.empty() ? "-" : entry.target_hash)
              << " | store=" << (entry.target_store.empty() ? "-" : entry.target_store)
              << " | cache=" << (cached ? ("HIT(" + std::to_string(cache_probe.chunks.size()) + ")") : cache_err)
              << " | cold=" << (has_cold ? cold_slot.diff_hash : "-")
              << (cold_diff_hit ? ("[diff:HIT:" + std::to_string(cold_diff_cache.chunks.size()) + "]") : "[diff:miss]")
              << (has_mask ? (cold_mask_hit ? ("[mask:HIT:" + cold_mask_cache.store_filename + ":" +
                                               std::to_string(cold_mask_cache.chunks.size()) + "]")
                                            : "[mask:miss]")
                           : "")
              << " | png=" << entry.diffuse_png_path.string() << "\n";
  }
  return 0;
}
