#include "vitasha_asi.hpp"

#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>

#include <atomic>
#include <thread>

namespace {

/**
 * Placeholder hook implementation.
 * Replace RegisterVehicleLivery() body with your local VODKA / larp SDK calls
 * to mount entry.diffuse_path (.dds / .png) onto entry.vehicle_id / entry.livery_slot.
 */
class StubRuntimeTextureHook final : public vitasha::IRuntimeTextureHook {
 public:
  bool OnInitialize(const std::filesystem::path& vitasha_root) override {
    vitasha::AppendLogLine(vitasha_root, "[VITASHA.asi] Initialized (stub runtime hook).");
    return true;
  }

  bool RegisterVehicleLivery(const vitasha::DecalPackageEntry& entry) override {
    vitasha::AppendLogLine(
        entry.diffuse_path.parent_path().parent_path().parent_path(),
        "[VITASHA.asi] Discovered decal '" + entry.mod_id + "' -> vehicle=" + entry.vehicle_id +
            " slot=" + entry.livery_slot + " file=" + entry.diffuse_path.filename().string()
    );
    return true;
  }

  void OnShutdown() override {}
};

std::atomic<bool> g_running{false};
std::thread g_worker;

std::filesystem::path GetModuleParentDirectory(HMODULE module_handle) {
  wchar_t buffer[MAX_PATH] = {};
  const DWORD len = GetModuleFileNameW(module_handle, buffer, MAX_PATH);
  if (len == 0) {
    return std::filesystem::current_path();
  }
  return std::filesystem::path(buffer).parent_path();
}

void RunPluginLifecycle(HMODULE module_handle) {
  // VODKA / larp ASI plugins commonly live in <runner_root>/ or <runner_root>/mods/
  const std::filesystem::path plugin_dir = GetModuleParentDirectory(module_handle);
  const std::filesystem::path runner_root =
      (plugin_dir.filename() == L"mods" || plugin_dir.filename() == L"plugins")
          ? plugin_dir.parent_path()
          : plugin_dir;

  const vitasha::ScanReport report = vitasha::ScanVitashaPackages(runner_root);

  StubRuntimeTextureHook hook;
  if (!hook.OnInitialize(report.vitasha_root)) {
    return;
  }

  if (report.created_on_first_run) {
    vitasha::AppendLogLine(
        report.vitasha_root,
        "[VITASHA.asi] First-run setup created VITASHA directory and vitasha_config.json."
    );
  }

  for (const auto& warn : report.warnings) {
    vitasha::AppendLogLine(report.vitasha_root, "[WARN] " + warn);
  }

  for (const auto& entry : report.valid_entries) {
    if (!g_running.load()) break;
    hook.RegisterVehicleLivery(entry);
  }

  hook.OnShutdown();
}

}  // namespace

BOOL APIENTRY DllMain(HMODULE hModule, DWORD ul_reason_for_call, LPVOID /*lpReserved*/) {
  if (ul_reason_for_call == DLL_PROCESS_ATTACH) {
    DisableThreadLibraryCalls(hModule);
    g_running.store(true);
    g_worker = std::thread([hModule]() { RunPluginLifecycle(hModule); });
  } else if (ul_reason_for_call == DLL_PROCESS_DETACH) {
    g_running.store(false);
    if (g_worker.joinable()) {
      g_worker.join();
    }
  }
  return TRUE;
}

#endif
