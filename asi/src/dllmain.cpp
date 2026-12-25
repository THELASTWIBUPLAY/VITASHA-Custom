#include "vitasha_asi.hpp"

#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>

#include <atomic>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

namespace {

// ---- Exact ViceHook 0.12.0+ / 0.19.0+ ABI types (verified from sdk/inc/types.h & main.h) ----
#pragma pack(push, 1)
struct VhEntity {
  uint64_t a = 0;
  uint64_t b = 0;
  bool valid() const { return a != 0 || b != 0; }
};
#pragma pack(pop)
static_assert(sizeof(VhEntity) == 16, "VhEntity must be 16 bytes");

constexpr int VH_ITEM_ACTION = 0;
constexpr int VH_ITEM_LINK = 4;
constexpr int VH_ITEM_INFO = 5;

constexpr int VH_RPFMOD_FAILED = -1;
constexpr int VH_RPFMOD_QUEUED = 0;
constexpr int VH_RPFMOD_RUNNING = 1;
constexpr int VH_RPFMOD_DONE = 2;

using VhMenuCallback = void (*)(int page, int item, int value, void* ctx);

struct VhMenuItem {
  uint32_t size;
  int kind;
  const char* label;
  const char* options;
  int value, min, max, step;
  int link;
  VhMenuCallback callback;
  void* ctx;
};

struct ViceHookApi {
  using FnScriptRegister = void (*)(HMODULE, void (*)());
  using FnScriptUnregister = void (*)(HMODULE);
  using FnScriptWait = void (*)(DWORD);
  using FnUnloadHandlerRegister = void (*)(HMODULE, void (*)());
  using FnMenuPageAdd = int (*)(HMODULE, const char*);
  using FnMenuItemAdd = int (*)(int, const VhMenuItem*);
  using FnShowNotification = void (*)(const char*);
  using FnLogLine = void (*)(const char*);
  using FnNativeInit = void (*)(uint64_t);
  using FnNativePush64 = void (*)(uint64_t);
  using FnNativeCall = uint64_t* (*)();
  using FnGetVehicleParts = int (*)(VhEntity, uint32_t*, int);
  using FnAddVehiclePart = BOOL (*)(VhEntity, uint32_t);
  using FnRpfModInstall = int (*)(const char*);
  using FnRpfModUninstall = int (*)(const char*);
  using FnRpfModList = int (*)();
  using FnRpfModJobState = int (*)(int);
  using FnRpfModJobOutput = int (*)(int, char*, int);

  HMODULE dll = nullptr;
  FnScriptRegister scriptRegister = nullptr;
  FnScriptUnregister scriptUnregister = nullptr;
  FnScriptWait scriptWait = nullptr;
  FnUnloadHandlerRegister unloadHandlerRegister = nullptr;
  FnMenuPageAdd menuPageAdd = nullptr;
  FnMenuItemAdd menuItemAdd = nullptr;
  FnShowNotification showNotification = nullptr;
  FnLogLine logLine = nullptr;
  FnNativeInit nativeInit = nullptr;
  FnNativePush64 nativePush64 = nullptr;
  FnNativeCall nativeCall = nullptr;
  FnGetVehicleParts getVehicleParts = nullptr;
  FnAddVehiclePart addVehiclePart = nullptr;
  FnRpfModInstall rpfModInstall = nullptr;
  FnRpfModUninstall rpfModUninstall = nullptr;
  FnRpfModList rpfModList = nullptr;
  FnRpfModJobState rpfModJobState = nullptr;
  FnRpfModJobOutput rpfModJobOutput = nullptr;

  bool Bind() {
    dll = GetModuleHandleW(L"ViceHook.dll");
    if (!dll) return false;
    auto gp = [this](const char* name) -> FARPROC { return GetProcAddress(dll, name); };
    scriptRegister = reinterpret_cast<FnScriptRegister>(gp("scriptRegister"));
    scriptUnregister = reinterpret_cast<FnScriptUnregister>(gp("scriptUnregister"));
    scriptWait = reinterpret_cast<FnScriptWait>(gp("scriptWait"));
    unloadHandlerRegister = reinterpret_cast<FnUnloadHandlerRegister>(gp("unloadHandlerRegister"));
    menuPageAdd = reinterpret_cast<FnMenuPageAdd>(gp("menuPageAdd"));
    menuItemAdd = reinterpret_cast<FnMenuItemAdd>(gp("menuItemAdd"));
    showNotification = reinterpret_cast<FnShowNotification>(gp("showNotification"));
    logLine = reinterpret_cast<FnLogLine>(gp("logLine"));
    nativeInit = reinterpret_cast<FnNativeInit>(gp("nativeInit"));
    nativePush64 = reinterpret_cast<FnNativePush64>(gp("nativePush64"));
    nativeCall = reinterpret_cast<FnNativeCall>(gp("nativeCall"));
    getVehicleParts = reinterpret_cast<FnGetVehicleParts>(gp("getVehicleParts"));
    addVehiclePart = reinterpret_cast<FnAddVehiclePart>(gp("addVehiclePart"));
    rpfModInstall = reinterpret_cast<FnRpfModInstall>(gp("rpfModInstall"));
    rpfModUninstall = reinterpret_cast<FnRpfModUninstall>(gp("rpfModUninstall"));
    rpfModList = reinterpret_cast<FnRpfModList>(gp("rpfModList"));
    rpfModJobState = reinterpret_cast<FnRpfModJobState>(gp("rpfModJobState"));
    rpfModJobOutput = reinterpret_cast<FnRpfModJobOutput>(gp("rpfModJobOutput"));
    return scriptRegister && scriptWait && menuPageAdd && menuItemAdd;
  }
};

struct ActiveRpfJob {
  int job_id = -1;
  std::string label;
  bool is_list = false;
  bool silent_notify = false;
  std::string chained_install_dir;
  std::string chained_install_label;
};

HMODULE g_module = nullptr;
ViceHookApi g_vh;
std::atomic<bool> g_running{false};
std::thread g_fallback_worker;

std::filesystem::path g_runner_root;
vitasha::ScanReport g_report;
std::vector<std::unique_ptr<std::string>> g_menu_strings;
std::vector<std::size_t> g_pkg_indices;
std::mutex g_job_mutex;
std::vector<ActiveRpfJob> g_active_jobs;
std::vector<std::string> g_installed_vitasha_mods;

const char* KeepStr(std::string s) {
  g_menu_strings.push_back(std::make_unique<std::string>(std::move(s)));
  return g_menu_strings.back()->c_str();
}

std::filesystem::path GetModuleParentDirectory(HMODULE module_handle) {
  wchar_t buffer[MAX_PATH] = {};
  const DWORD len = GetModuleFileNameW(module_handle, buffer, MAX_PATH);
  if (len == 0) {
    return std::filesystem::current_path();
  }
  return std::filesystem::path(buffer).parent_path();
}

std::filesystem::path ResolveRunnerRoot(HMODULE module_handle) {
  const std::filesystem::path plugin_dir = GetModuleParentDirectory(module_handle);
  if (plugin_dir.filename() == L"mods" || plugin_dir.filename() == L"plugins") {
    return plugin_dir.parent_path();
  }
  return plugin_dir;
}

void NotifyAndLog(const std::string& msg) {
  if (!g_report.vitasha_root.empty()) {
    vitasha::AppendLogLine(g_report.vitasha_root, "[VITASHA.asi] " + msg);
  }
  if (g_vh.logLine) {
    std::string line = "[VITASHA] " + msg;
    g_vh.logLine(line.c_str());
  }
  if (g_vh.showNotification) {
    g_vh.showNotification(msg.c_str());
  }
}

void AddMenuItem(int page, int kind, const std::string& label, VhMenuCallback cb = nullptr,
                 void* ctx = nullptr, int link = 0) {
  if (page <= 0 || !g_vh.menuItemAdd) return;
  VhMenuItem item{};
  item.size = sizeof(VhMenuItem);
  item.kind = kind;
  item.label = KeepStr(label);
  item.options = nullptr;
  item.link = link;
  item.callback = cb;
  item.ctx = ctx;
  g_vh.menuItemAdd(page, &item);
}

VhEntity GetCurrentPlayerVehicle() {
  VhEntity none{};
  if (!g_vh.nativeInit || !g_vh.nativePush64 || !g_vh.nativeCall) return none;
  // PLAYER::PLAYER_PED_ID() = 0x6471F11FF69D8A77
  g_vh.nativeInit(0x6471F11FF69D8A77ull);
  uint64_t* ped_ret = g_vh.nativeCall();
  if (!ped_ret) return none;
  VhEntity ped{};
  std::memcpy(&ped, ped_ret, sizeof(VhEntity));
  if (!ped.valid()) return none;

  // PED::GET_VEHICLE_PED_IS_USING(Entity ped, BOOL considerEntering) = 0xE5D157829F6B52FE
  g_vh.nativeInit(0xE5D157829F6B52FEull);
  g_vh.nativePush64(ped.a);
  g_vh.nativePush64(ped.b);
  g_vh.nativePush64(0);
  uint64_t* veh_ret = g_vh.nativeCall();
  if (!veh_ret) return none;
  VhEntity veh{};
  std::memcpy(&veh, veh_ret, sizeof(VhEntity));
  return veh;
}

void QueueRpfJob(int job_id, const std::string& label, bool is_list = false, bool silent_notify = false,
                 std::string chained_install_dir = {}, std::string chained_install_label = {}) {
  if (job_id < 0) {
    NotifyAndLog(label + ": failed to start ViceHook job");
    return;
  }
  {
    std::lock_guard<std::mutex> lock(g_job_mutex);
    g_active_jobs.push_back(
        {job_id, label, is_list, silent_notify, std::move(chained_install_dir), std::move(chained_install_label)});
  }
  if (!silent_notify) {
    NotifyAndLog(label + ": started (job #" + std::to_string(job_id) + ")...");
  }
}

std::string FindConflictingInstalledMod(const vitasha::DecalPackageEntry& entry) {
  if (!g_report.config.auto_uninstall_conflicts) return {};
  std::lock_guard<std::mutex> lock(g_job_mutex);
  const std::string& self_mod = entry.vicerpf_mod_name;
  for (const auto& installed : g_installed_vitasha_mods) {
    if (installed == self_mod) continue;
    if (!entry.target_hash.empty()) {
      const std::string short_hash = entry.target_hash.substr(0, 8);
      if (installed.find(entry.target_hash) != std::string::npos ||
          installed.find(short_hash) != std::string::npos) {
        return installed;
      }
    }
  }
  return {};
}

void OnInstallPackage(int /*page*/, int /*item*/, int /*value*/, void* ctx) {
  const std::size_t idx = *reinterpret_cast<const std::size_t*>(ctx);
  if (idx >= g_report.valid_entries.size()) return;
  const auto& entry = g_report.valid_entries[idx];
  if (!g_vh.rpfModInstall) {
    NotifyAndLog("rpfModInstall export unavailable on this ViceHook build");
    return;
  }
  if (!entry.has_vicerpf_mod) {
    NotifyAndLog("'" + entry.folder_name + "' needs vicerpf-mod.json + data/ to install via RPF");
    return;
  }

  const std::string path_utf8 = entry.package_dir.u8string();
  const std::string install_label = "Install '" + entry.folder_name + "'";
  const std::string conflict = FindConflictingInstalledMod(entry);
  if (!conflict.empty() && g_vh.rpfModUninstall) {
    const int uninstall_job = g_vh.rpfModUninstall(conflict.c_str());
    QueueRpfJob(uninstall_job, "Uninstall conflict '" + conflict + "'", false, false, path_utf8, install_label);
    return;
  }

  const int job = g_vh.rpfModInstall(path_utf8.c_str());
  QueueRpfJob(job, install_label);
}

void OnUninstallPackage(int /*page*/, int /*item*/, int /*value*/, void* ctx) {
  const std::size_t idx = *reinterpret_cast<const std::size_t*>(ctx);
  if (idx >= g_report.valid_entries.size()) return;
  const auto& entry = g_report.valid_entries[idx];
  if (!g_vh.rpfModUninstall) {
    NotifyAndLog("rpfModUninstall export unavailable");
    return;
  }
  const std::string& mod_name = entry.vicerpf_mod_name.empty() ? entry.folder_name : entry.vicerpf_mod_name;
  const int job = g_vh.rpfModUninstall(mod_name.c_str());
  QueueRpfJob(job, "Uninstall '" + mod_name + "'");
}

void OnUninstallAllVitasha(int /*page*/, int /*item*/, int /*value*/, void* /*ctx*/) {
  if (!g_vh.rpfModUninstall) {
    NotifyAndLog("rpfModUninstall export unavailable");
    return;
  }
  std::vector<std::string> targets;
  {
    std::lock_guard<std::mutex> lock(g_job_mutex);
    targets = g_installed_vitasha_mods;
  }
  if (targets.empty()) {
    NotifyAndLog("No active vitasha-* RPF mods cached yet; run List Installed RPF Mods first.");
    return;
  }
  for (const auto& mod_name : targets) {
    const int job = g_vh.rpfModUninstall(mod_name.c_str());
    QueueRpfJob(job, "Uninstall '" + mod_name + "'");
  }
}

void OnRescanPackages(int /*page*/, int /*item*/, int /*value*/, void* /*ctx*/) {
  const vitasha::ScanReport scanned = vitasha::ScanVitashaPackages(g_runner_root);
  vitasha::AppendLogLine(scanned.vitasha_root,
                         "[VITASHA.asi] Manual rescan: " + std::to_string(scanned.valid_entries.size()) +
                             " valid packages (" + std::to_string(scanned.warnings.size()) + " warnings).");
  for (const auto& entry : scanned.valid_entries) {
    vitasha::AppendLogLine(scanned.vitasha_root,
                           "  - " + entry.folder_name + " [" + entry.vehicle_id +
                               (entry.target_hash.empty() ? "" : (" #" + entry.target_hash)) + "]");
  }
  if (g_vh.rpfModList) {
    QueueRpfJob(g_vh.rpfModList(), "Refresh RPF Mod Registry", true, true);
  }
  NotifyAndLog("Rescanned VITASHA/: " + std::to_string(scanned.valid_entries.size()) +
               " packages (restart/reload plugin if new folders added).");
}

void OnInspectVehicleParts(int /*page*/, int /*item*/, int /*value*/, void* /*ctx*/) {
  if (!g_vh.getVehicleParts) {
    NotifyAndLog("getVehicleParts export unavailable");
    return;
  }
  const VhEntity veh = GetCurrentPlayerVehicle();
  if (!veh.valid()) {
    NotifyAndLog("Get inside a vehicle first to inspect its parts");
    return;
  }
  uint32_t parts[128] = {};
  const int count = g_vh.getVehicleParts(veh, parts, 128);
  if (count < 0) {
    NotifyAndLog("getVehicleParts failed (see ViceHook.log)");
    return;
  }
  std::string line = "Active vehicle parts (" + std::to_string(count) + "):";
  const int shown = count < 128 ? count : 128;
  for (int i = 0; i < shown; i++) {
    char buf[16];
    std::snprintf(buf, sizeof(buf), " %08X", parts[i]);
    line += buf;
  }
  vitasha::AppendLogLine(g_report.vitasha_root, "[VITASHA.asi] " + line);
  if (g_vh.logLine) g_vh.logLine(("[VITASHA] " + line).c_str());
  if (g_vh.showNotification) {
    std::string toast = "VITASHA: Logged " + std::to_string(count) + " vehicle parts to vitasha.log";
    g_vh.showNotification(toast.c_str());
  }
}

void OnListRpfMods(int /*page*/, int /*item*/, int /*value*/, void* /*ctx*/) {
  if (!g_vh.rpfModList) {
    NotifyAndLog("rpfModList export unavailable");
    return;
  }
  const int job = g_vh.rpfModList();
  QueueRpfJob(job, "List installed RPF mods", true);
}

void BuildVitashaMenu() {
  g_menu_strings.clear();
  g_pkg_indices.clear();

  const int root_page = g_vh.menuPageAdd(g_module, "VITASHA Livery Studio");
  if (root_page <= 0) {
    vitasha::AppendLogLine(g_report.vitasha_root, "[WARN] menuPageAdd returned <= 0");
    return;
  }

  AddMenuItem(root_page, VH_ITEM_INFO, "Folder: VITASHA/ | Build " + g_report.config.expected_game_build);
  AddMenuItem(root_page, VH_ITEM_INFO, "Discovered packages: " + std::to_string(g_report.valid_entries.size()));

  g_pkg_indices.resize(g_report.valid_entries.size());
  for (std::size_t i = 0; i < g_report.valid_entries.size(); i++) {
    g_pkg_indices[i] = i;
    const auto& entry = g_report.valid_entries[i];
    const std::string sub_title = "VITASHA: " + entry.folder_name;
    const int sub_page = g_vh.menuPageAdd(g_module, KeepStr(sub_title));
    if (sub_page > 0) {
      AddMenuItem(sub_page, VH_ITEM_INFO, "Vehicle: " + entry.vehicle_id + " | Slot: " + entry.livery_slot);
      if (!entry.target_hash.empty()) {
        AddMenuItem(sub_page, VH_ITEM_INFO, "Target Hash: " + entry.target_hash);
      }
      AddMenuItem(sub_page, VH_ITEM_INFO,
                  entry.has_vicerpf_mod ? ("RPF Package: " + entry.vicerpf_mod_name)
                                        : "Mode: Studio Decal (needs vicerpf-mod.json + data/)");
      if (!entry.diffuse_path.empty()) {
        AddMenuItem(sub_page, VH_ITEM_INFO, "Texture: " + entry.diffuse_path.filename().string());
      }
      AddMenuItem(sub_page, VH_ITEM_ACTION,
                  g_report.config.auto_uninstall_conflicts ? "Activate Livery (Auto-Switch)" : "Install / Activate Livery",
                  OnInstallPackage, &g_pkg_indices[i]);
      if (entry.has_vicerpf_mod) {
        AddMenuItem(sub_page, VH_ITEM_ACTION, "Uninstall Livery", OnUninstallPackage, &g_pkg_indices[i]);
      }
      AddMenuItem(root_page, VH_ITEM_LINK, entry.folder_name + " (" + entry.vehicle_id + ")", nullptr, nullptr, sub_page);
    }
  }

  if (g_report.valid_entries.empty()) {
    AddMenuItem(root_page, VH_ITEM_INFO, "Drop packages into VITASHA/<Name>/");
  }

  AddMenuItem(root_page, VH_ITEM_ACTION, "Rescan VITASHA/ & Refresh Mods (Log)", OnRescanPackages);
  AddMenuItem(root_page, VH_ITEM_ACTION, "Inspect Current Vehicle Parts (Log)", OnInspectVehicleParts);
  AddMenuItem(root_page, VH_ITEM_ACTION, "List Installed RPF Mods (Log)", OnListRpfMods);
  AddMenuItem(root_page, VH_ITEM_ACTION, "Uninstall All Active VITASHA Mods", OnUninstallAllVitasha);
}

void PollActiveRpfJobs() {
  if (!g_vh.rpfModJobState || !g_vh.rpfModJobOutput) return;
  std::vector<ActiveRpfJob> pending;
  {
    std::lock_guard<std::mutex> lock(g_job_mutex);
    if (g_active_jobs.empty()) return;
    pending.swap(g_active_jobs);
  }

  std::vector<ActiveRpfJob> still_running;
  bool should_refresh_registry = false;
  for (const auto& job : pending) {
    const int st = g_vh.rpfModJobState(job.job_id);
    if (st == VH_RPFMOD_QUEUED || st == VH_RPFMOD_RUNNING) {
      still_running.push_back(job);
      continue;
    }
    char out_buf[4096] = {};
    g_vh.rpfModJobOutput(job.job_id, out_buf, sizeof(out_buf));
    vitasha::AppendLogLine(g_report.vitasha_root,
                           "[VITASHA.asi] Job '" + job.label + "' finished (state=" + std::to_string(st) + "):\n" +
                               std::string(out_buf));
    if (st == VH_RPFMOD_DONE) {
      if (job.is_list) {
        std::vector<std::string> found = vitasha::ParseInstalledVitashaModNames(out_buf);
        {
          std::lock_guard<std::mutex> lock(g_job_mutex);
          g_installed_vitasha_mods = found;
        }
        vitasha::AppendLogLine(g_report.vitasha_root,
                               "[VITASHA.asi] Cached active vitasha-* RPF mods: " + std::to_string(found.size()));
        if (!job.silent_notify) {
          NotifyAndLog(job.label + " complete (" + std::to_string(found.size()) + " vitasha-* active)");
        }
      } else if (!job.chained_install_dir.empty() && g_vh.rpfModInstall) {
        const int next_job = g_vh.rpfModInstall(job.chained_install_dir.c_str());
        QueueRpfJob(next_job, job.chained_install_label);
      } else {
        should_refresh_registry = true;
        NotifyAndLog(job.label + " done! Restart game to load updated RPF.");
      }
    } else {
      NotifyAndLog(job.label + " failed (see VITASHA/vitasha.log)");
    }
  }

  if (!still_running.empty()) {
    std::lock_guard<std::mutex> lock(g_job_mutex);
    g_active_jobs.insert(g_active_jobs.end(), still_running.begin(), still_running.end());
  }
  if (should_refresh_registry && g_vh.rpfModList) {
    QueueRpfJob(g_vh.rpfModList(), "Refresh RPF Mod Registry", true, true);
  }
}

void ScriptMain() {
  g_runner_root = ResolveRunnerRoot(g_module);
  g_report = vitasha::ScanVitashaPackages(g_runner_root);
  vitasha::AppendLogLine(g_report.vitasha_root,
                         "[VITASHA.asi] Initialized with ViceHook (" +
                             std::to_string(g_report.valid_entries.size()) + " packages discovered).");
  for (const auto& warn : g_report.warnings) {
    vitasha::AppendLogLine(g_report.vitasha_root, "[WARN] " + warn);
  }

  BuildVitashaMenu();
  if (g_vh.rpfModList) {
    QueueRpfJob(g_vh.rpfModList(), "Initial RPF Mod Registry Scan", true, true);
  }

  while (g_running.load()) {
    PollActiveRpfJobs();
    g_vh.scriptWait(250);
  }
}

void OnUnload() {
  g_running.store(false);
  g_menu_strings.clear();
}

}  // namespace

BOOL APIENTRY DllMain(HMODULE hModule, DWORD ul_reason_for_call, LPVOID /*lpReserved*/) {
  if (ul_reason_for_call == DLL_PROCESS_ATTACH) {
    DisableThreadLibraryCalls(hModule);
    g_module = hModule;
    g_running.store(true);

    if (g_vh.Bind()) {
      g_vh.scriptRegister(hModule, ScriptMain);
      if (g_vh.unloadHandlerRegister) {
        g_vh.unloadHandlerRegister(hModule, OnUnload);
      }
    } else {
      // Fallback when loaded outside ViceHook (e.g., standalone first-run probe)
      g_fallback_worker = std::thread([hModule]() {
        g_runner_root = ResolveRunnerRoot(hModule);
        g_report = vitasha::ScanVitashaPackages(g_runner_root);
        vitasha::AppendLogLine(g_report.vitasha_root,
                               "[VITASHA.asi] ViceHook.dll not loaded; completed offline folder scan (" +
                                   std::to_string(g_report.valid_entries.size()) + " packages).");
      });
    }
  } else if (ul_reason_for_call == DLL_PROCESS_DETACH) {
    g_running.store(false);
    if (g_vh.scriptUnregister) {
      g_vh.scriptUnregister(hModule);
    }
    if (g_fallback_worker.joinable()) {
      g_fallback_worker.join();
    }
    g_menu_strings.clear();
  }
  return TRUE;
}

#endif
