#include "vitasha_asi.hpp"

#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>

#include <algorithm>
#include <atomic>
#include <cmath>
#include <condition_variable>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <deque>
#include <fstream>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

namespace {

// ---- Exact ViceHook 0.34.0 ABI types (verified from sdk/inc/types.h & main.h) ----
#pragma pack(push, 1)
struct VhEntity {
  uint64_t a = 0;
  uint64_t b = 0;
  bool valid() const { return a != 0 || b != 0; }
};

struct VhVector3 {
  float x = 0.0f;
  float y = 0.0f;
  float z = 0.0f;
  float _w = 0.0f;
};

struct VhMouse {
  uint32_t size = sizeof(VhMouse);
  float x = 0.0f;
  float y = 0.0f;
  BOOL inside = FALSE;
  uint32_t buttons = 0;
  int32_t wheel = 0;
};

struct VhPad {
  WORD buttons = 0;
  BYTE leftTrigger = 0;
  BYTE rightTrigger = 0;
  SHORT thumbLX = 0;
  SHORT thumbLY = 0;
  SHORT thumbRX = 0;
  SHORT thumbRY = 0;
};
#pragma pack(pop)

static_assert(sizeof(VhEntity) == 16, "VhEntity must be 16 bytes");
static_assert(sizeof(VhVector3) == 16, "VhVector3 must be 16 bytes");
static_assert(sizeof(VhMouse) == 24, "VhMouse must be 24 bytes");
static_assert(sizeof(VhPad) == 12, "VhPad must be 12 bytes");

constexpr uint32_t VH_BLOCK_KEYBOARD = 1;
constexpr uint32_t VH_BLOCK_PAD_NAV = 2;
constexpr uint32_t VH_BLOCK_MOUSE = 4;

constexpr int VH_PAD_XBOX = 1;
constexpr int VH_PAD_PLAYSTATION = 2;
constexpr int VH_PAD_OTHER = 3;

// Hold all drawer action buttons/triggers and left stick while open; leave START & right stick free for camera orbit.
constexpr uint32_t VH_PAD_DRAWER_HOLD_MASK =
    vitasha::kPadDpadUp | vitasha::kPadDpadDown | vitasha::kPadDpadLeft | vitasha::kPadDpadRight |
    vitasha::kPadBack | vitasha::kPadLeftThumb | vitasha::kPadRightThumb |
    vitasha::kPadLeftShoulder | vitasha::kPadRightShoulder |
    vitasha::kPadA | vitasha::kPadB | vitasha::kPadX | vitasha::kPadY |
    vitasha::kPadLeftTrigger | vitasha::kPadRightTrigger | vitasha::kPadLeftStick;

constexpr int VH_ITEM_ACTION = 0;
constexpr int VH_ITEM_INFO = 5;

using KeyboardHandler = void (*)(DWORD key, WORD repeats, BYTE scanCode, BOOL isExtended,
                                 BOOL isWithAlt, BOOL wasDownBefore, BOOL isUpNow);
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
  using FnKeyboardHandlerRegister = void (*)(KeyboardHandler);
  using FnKeyboardHandlerUnregister = void (*)(KeyboardHandler);
  using FnInputOwnerPush = int (*)(HMODULE, const char*, uint32_t);
  using FnInputOwnerPop = BOOL (*)(int);
  using FnInputOwnerTop = int (*)(char*, int);
  using FnInputClaim = int (*)(HMODULE, const char*, const int*, int, const char*);
  using FnInputRelease = void (*)(int);
  using FnHoldGamePad = BOOL (*)(HMODULE, const char*, uint32_t);
  using FnGetPadState = BOOL (*)(VhPad*);
  using FnGetPadKind = int (*)();
  using FnGetMouseState = BOOL (*)(VhMouse*);
  using FnDrawRect = void (*)(float, float, float, float, uint32_t);
  using FnDrawGradient = void (*)(float, float, float, float, uint32_t, uint32_t, int, float, float);
  using FnDrawLine = void (*)(float, float, float, float, float, uint32_t);
  using FnDrawText = void (*)(const char*, float, float, float, uint32_t, int);
  using FnDrawTextFont = void (*)(const char*, float, float, float, uint32_t, int, int);
  using FnCreateTexture = int (*)(const char*);
  using FnReleaseTexture = void (*)(int);
  using FnDrawImage = void (*)(int, float, float, float, float, float);
  using FnShowNotification = void (*)(const char*);
  using FnLogLine = void (*)(const char*);
  using FnNativeInit = void (*)(uint64_t);
  using FnNativePush64 = void (*)(uint64_t);
  using FnNativeCall = uint64_t* (*)();
  using FnGetVehicleParts = int (*)(VhEntity, uint32_t*, int);
  using FnAddVehiclePart = BOOL (*)(VhEntity, uint32_t);
  using FnRemoveVehiclePart = BOOL (*)(VhEntity, uint32_t);
  using FnVehicleModFits = int (*)(VhEntity, uint32_t);
  using FnSpawnVehicle = BOOL (*)(uint64_t, VhVector3, float, VhEntity*);
  using FnTextureReplace = int (*)(const char*, uint64_t, const char*);
  using FnTextureSwapAdd = int (*)(const char*, uint64_t, uint32_t, uint32_t, const void*);
  using FnTextureSwapRemove = BOOL (*)(int);
  using FnTextureSwapReads = int (*)(int);
  using FnRpfModInfo = int (*)(char*, int);
  using FnHoldGameSaves = uint32_t (*)(DWORD);
  using FnDropHeldSaves = void (*)(uint32_t);
  using FnGetGameBase = void* (*)();
  using FnHoldPauseSave = BOOL (*)(DWORD, const char*);
  using FnAutosaveRunning = int (*)();
  using FnMenuPageAdd = int (*)(HMODULE, const char*);
  using FnMenuItemAdd = int (*)(int, const VhMenuItem*);

  HMODULE dll = nullptr;
  FnScriptRegister scriptRegister = nullptr;
  FnScriptUnregister scriptUnregister = nullptr;
  FnScriptWait scriptWait = nullptr;
  FnUnloadHandlerRegister unloadHandlerRegister = nullptr;
  FnKeyboardHandlerRegister keyboardHandlerRegister = nullptr;
  FnKeyboardHandlerUnregister keyboardHandlerUnregister = nullptr;
  FnInputOwnerPush inputOwnerPush = nullptr;
  FnInputOwnerPop inputOwnerPop = nullptr;
  FnInputOwnerTop inputOwnerTop = nullptr;
  FnInputClaim inputClaim = nullptr;
  FnInputRelease inputRelease = nullptr;
  FnHoldGamePad holdGamePad = nullptr;
  FnGetPadState getPadState = nullptr;
  FnGetPadKind getPadKind = nullptr;
  FnGetMouseState getMouseState = nullptr;
  FnDrawRect drawRect = nullptr;
  FnDrawGradient drawGradient = nullptr;
  FnDrawLine drawLine = nullptr;
  FnDrawText drawText = nullptr;
  FnDrawTextFont drawTextFont = nullptr;
  FnCreateTexture createTexture = nullptr;
  FnReleaseTexture releaseTexture = nullptr;
  FnDrawImage drawImage = nullptr;
  FnShowNotification showNotification = nullptr;
  FnLogLine logLine = nullptr;
  FnNativeInit nativeInit = nullptr;
  FnNativePush64 nativePush64 = nullptr;
  FnNativeCall nativeCall = nullptr;
  FnGetVehicleParts getVehicleParts = nullptr;
  FnAddVehiclePart addVehiclePart = nullptr;
  FnRemoveVehiclePart removeVehiclePart = nullptr;
  FnVehicleModFits vehicleModFits = nullptr;
  FnSpawnVehicle spawnVehicle = nullptr;
  FnTextureReplace textureReplace = nullptr;
  FnTextureSwapAdd textureSwapAdd = nullptr;
  FnTextureSwapRemove textureSwapRemove = nullptr;
  FnTextureSwapReads textureSwapReads = nullptr;
  FnRpfModInfo rpfModInfo = nullptr;
  FnHoldGameSaves holdGameSaves = nullptr;
  FnDropHeldSaves dropHeldSaves = nullptr;
  FnGetGameBase getGameBase = nullptr;
  FnHoldPauseSave holdPauseSave = nullptr;
  FnAutosaveRunning autosaveRunning = nullptr;
  FnMenuPageAdd menuPageAdd = nullptr;
  FnMenuItemAdd menuItemAdd = nullptr;

  bool Bind() {
    dll = GetModuleHandleW(L"ViceHook.dll");
    if (!dll) return false;
    auto gp = [this](const char* name) -> FARPROC { return GetProcAddress(dll, name); };
    scriptRegister = reinterpret_cast<FnScriptRegister>(gp("scriptRegister"));
    scriptUnregister = reinterpret_cast<FnScriptUnregister>(gp("scriptUnregister"));
    scriptWait = reinterpret_cast<FnScriptWait>(gp("scriptWait"));
    unloadHandlerRegister = reinterpret_cast<FnUnloadHandlerRegister>(gp("unloadHandlerRegister"));
    keyboardHandlerRegister = reinterpret_cast<FnKeyboardHandlerRegister>(gp("keyboardHandlerRegister"));
    keyboardHandlerUnregister = reinterpret_cast<FnKeyboardHandlerUnregister>(gp("keyboardHandlerUnregister"));
    inputOwnerPush = reinterpret_cast<FnInputOwnerPush>(gp("inputOwnerPush"));
    inputOwnerPop = reinterpret_cast<FnInputOwnerPop>(gp("inputOwnerPop"));
    inputOwnerTop = reinterpret_cast<FnInputOwnerTop>(gp("inputOwnerTop"));
    inputClaim = reinterpret_cast<FnInputClaim>(gp("inputClaim"));
    inputRelease = reinterpret_cast<FnInputRelease>(gp("inputRelease"));
    holdGamePad = reinterpret_cast<FnHoldGamePad>(gp("holdGamePad"));
    getPadState = reinterpret_cast<FnGetPadState>(gp("getPadState"));
    getPadKind = reinterpret_cast<FnGetPadKind>(gp("getPadKind"));
    getMouseState = reinterpret_cast<FnGetMouseState>(gp("getMouseState"));
    drawRect = reinterpret_cast<FnDrawRect>(gp("drawRect"));
    drawGradient = reinterpret_cast<FnDrawGradient>(gp("drawGradient"));
    drawLine = reinterpret_cast<FnDrawLine>(gp("drawLine"));
    drawText = reinterpret_cast<FnDrawText>(gp("drawText"));
    drawTextFont = reinterpret_cast<FnDrawTextFont>(gp("drawTextFont"));
    createTexture = reinterpret_cast<FnCreateTexture>(gp("createTexture"));
    releaseTexture = reinterpret_cast<FnReleaseTexture>(gp("releaseTexture"));
    drawImage = reinterpret_cast<FnDrawImage>(gp("drawImage"));
    showNotification = reinterpret_cast<FnShowNotification>(gp("showNotification"));
    logLine = reinterpret_cast<FnLogLine>(gp("logLine"));
    nativeInit = reinterpret_cast<FnNativeInit>(gp("nativeInit"));
    nativePush64 = reinterpret_cast<FnNativePush64>(gp("nativePush64"));
    nativeCall = reinterpret_cast<FnNativeCall>(gp("nativeCall"));
    getVehicleParts = reinterpret_cast<FnGetVehicleParts>(gp("getVehicleParts"));
    addVehiclePart = reinterpret_cast<FnAddVehiclePart>(gp("addVehiclePart"));
    removeVehiclePart = reinterpret_cast<FnRemoveVehiclePart>(gp("removeVehiclePart"));
    vehicleModFits = reinterpret_cast<FnVehicleModFits>(gp("vehicleModFits"));
    spawnVehicle = reinterpret_cast<FnSpawnVehicle>(gp("spawnVehicle"));
    textureReplace = reinterpret_cast<FnTextureReplace>(gp("textureReplace"));
    textureSwapAdd = reinterpret_cast<FnTextureSwapAdd>(gp("textureSwapAdd"));
    textureSwapRemove = reinterpret_cast<FnTextureSwapRemove>(gp("textureSwapRemove"));
    textureSwapReads = reinterpret_cast<FnTextureSwapReads>(gp("textureSwapReads"));
    rpfModInfo = reinterpret_cast<FnRpfModInfo>(gp("rpfModInfo"));
    holdGameSaves = reinterpret_cast<FnHoldGameSaves>(gp("holdGameSaves"));
    dropHeldSaves = reinterpret_cast<FnDropHeldSaves>(gp("dropHeldSaves"));
    getGameBase = reinterpret_cast<FnGetGameBase>(gp("getGameBase"));
    holdPauseSave = reinterpret_cast<FnHoldPauseSave>(gp("holdPauseSave"));
    autosaveRunning = reinterpret_cast<FnAutosaveRunning>(gp("autosaveRunning"));
    menuPageAdd = reinterpret_cast<FnMenuPageAdd>(gp("menuPageAdd"));
    menuItemAdd = reinterpret_cast<FnMenuItemAdd>(gp("menuItemAdd"));
    return scriptRegister && scriptWait;
  }
};

struct SwapKey {
  std::string store;
  uint64_t key64 = 0;
  bool operator<(const SwapKey& o) const {
    if (store != o.store) return store < o.store;
    return key64 < o.key64;
  }
};

struct SwapJobRequest {
  std::size_t pkg_index = 0;
  std::filesystem::path package_dir;
  std::string display_name;
  std::string vehicle_id;
  std::string target_hash_hex;
  std::string mask_hash_hex;
  std::string slot_label;
  uint32_t part_id = 0;
  std::string store_path;
  uint64_t diff_key64 = 0;
  std::string diff_png_utf8;
  std::string mask_store_path;
  uint64_t mask_key64 = 0;
  std::string mask_png_utf8;
  VhEntity vehicle;
  uint32_t auto_matched_part = 0;
  uint32_t preview_clone_part_id = 0;
  bool car_matches_pkg = true;
  bool respawn_refresh = false;
  bool is_revert = false;
};

struct SwapJobResult {
  SwapJobRequest req;
  std::vector<int> diff_swap_ids;
  std::vector<int> mask_swap_ids;
  bool ok = false;
  std::string message;
};

struct ActivePackageBinding {
  std::size_t pkg_index = 0;
  uint32_t part_id = 0;
  std::vector<int> diff_swap_ids;
  std::vector<int> mask_swap_ids;
  std::string store_path;
  uint64_t diff_key64 = 0;
  std::string donor_label;
};

struct VehicleBeforeSnapshot {
  bool valid = false;
  VhEntity vehicle{};
  uint64_t model_key = 0;
  std::string vehicle_id;
  std::vector<uint32_t> all_parts;
  std::vector<uint32_t> livery_parts;
};

HMODULE g_module = nullptr;
ViceHookApi g_vh;
std::atomic<bool> g_running{false};
std::thread g_fallback_worker;

std::filesystem::path g_runner_root;
vitasha::ScanReport g_report;
int g_toggle_vk = 0x7B;  // VK_F12
vitasha::PadCombo g_pad_combo;
int g_key_claim_id = 0;
int g_pad_claim_id = 0;

struct PadInputState {
  bool has_pad = false;
  int pad_kind = 0;
  uint32_t prev_mask = 0;
  int prev_nav_dir = 0;
  ULONGLONG nav_hold_start = 0;
  ULONGLONG nav_last_step = 0;
  ULONGLONG last_toggle_ms = 0;
  bool suppress_until_release = false;
} g_pad;

// Overlay & selection state (mutated on script thread)
bool g_drawer_open = false;
int g_input_owner_id = 0;
int g_selected_idx = 0;
int g_scroll_offset = 0;
bool g_filter_current_car = false;
uint64_t g_last_dir_sig = 0;
ULONGLONG g_last_dir_check_ms = 0;
std::vector<int> g_thumb_textures;
std::string g_status_banner = "Select a livery and press Enter/A (Apply Safe) or R/X (Fresh Clone).";
bool g_status_error = false;
uint32_t g_last_applied_part = 0;
uint32_t g_last_mouse_buttons = 0;
int32_t g_last_mouse_wheel = 0;
bool g_has_mouse_wheel_init = false;
ActivePackageBinding g_active_binding;
bool g_has_active_binding = false;
VehicleBeforeSnapshot g_before_snapshot;
VhEntity g_preview_clone{};
VhEntity g_locked_story_car{};
bool g_story_save_locked = false;
uint32_t g_held_save_bits = 0;

struct TempUnlockedSlotLock {
  VhEntity vehicle{};
  uint16_t slot_idx = 0xFFFFu;
};
std::vector<TempUnlockedSlotLock> g_temp_unlocked_slot_locks;
bool g_pinned_applied_in_session = false;
uint32_t g_last_cold_clone_part = 0;
std::vector<std::string> g_hot_diff_hashes;
ULONGLONG g_last_action_tick = 0;
DWORD g_last_action_vk = 0;

// Optional ViceMenu backing storage if enabled by config
std::vector<std::unique_ptr<std::string>> g_menu_strings;

// Background swap worker thread (instant ~5ms via pre-baked .chunk_cache + textureSwapAdd;
// auto-encodes uncached PNGs once via vicerpf texture encode)
std::mutex g_worker_mutex;
std::condition_variable g_worker_cv;
bool g_worker_stop = false;
bool g_worker_busy = false;
std::string g_worker_status_text;
bool g_worker_status_dirty = false;
std::deque<SwapJobRequest> g_pending_requests;
std::deque<SwapJobResult> g_completed_results;
std::map<SwapKey, std::vector<int>> g_swap_by_key;
std::thread g_swap_worker;
std::thread g_early_pin_thread;
std::atomic<bool> g_early_pin_scanned{false};
std::atomic<bool> g_early_pin_armed{false};

// Key transitions from KeyboardHandler queued to script tick for clean thread handling
std::mutex g_key_mutex;
std::deque<DWORD> g_pressed_keys;

void LogLine(const std::string& msg) {
  if (!g_report.vitasha_root.empty()) {
    vitasha::AppendLogLine(g_report.vitasha_root, "[VITASHA.asi] " + msg);
  }
  if (g_vh.logLine) {
    std::string full = "[VITASHA] " + msg;
    g_vh.logLine(full.c_str());
  }
}

void NotifyAndLog(const std::string& msg) {
  LogLine(msg);
  if (g_vh.showNotification) {
    g_vh.showNotification(msg.c_str());
  }
}

void SetDrawerStatus(const std::string& msg, bool is_error) {
  g_status_banner = msg;
  g_status_error = is_error;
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

// ---- Verified GTA VI 1.0.2.1 native wrappers ----
VhEntity GetPlayerPed() {
  VhEntity none{};
  if (!g_vh.nativeInit || !g_vh.nativeCall) return none;
  g_vh.nativeInit(0x6471F11FF69D8A77ull);  // PLAYER::PLAYER_PED_ID
  uint64_t* ret = g_vh.nativeCall();
  if (!ret) return none;
  VhEntity ped{};
  std::memcpy(&ped, ret, sizeof(VhEntity));
  return ped;
}

VhEntity GetCurrentPlayerVehicle() {
  VhEntity none{};
  const VhEntity ped = GetPlayerPed();
  if (!ped.valid() || !g_vh.nativePush64) return none;
  g_vh.nativeInit(0xE5D157829F6B52FEull);  // PED::GET_VEHICLE_PED_IS_USING
  g_vh.nativePush64(ped.a);
  g_vh.nativePush64(ped.b);
  g_vh.nativePush64(0);
  uint64_t* ret = g_vh.nativeCall();
  if (!ret) return none;
  VhEntity veh{};
  std::memcpy(&veh, ret, sizeof(VhEntity));
  return veh;
}

uint64_t GetEntityModelKey64(VhEntity ent) {
  if (!ent.valid() || !g_vh.nativeInit || !g_vh.nativePush64 || !g_vh.nativeCall) return 0;
  g_vh.nativeInit(0x6DEF2C9A2589560Cull);  // ENTITY::GET_ENTITY_MODEL
  g_vh.nativePush64(ent.a);
  g_vh.nativePush64(ent.b);
  uint64_t* ret = g_vh.nativeCall();
  return ret ? ret[0] : 0;
}

VhVector3 GetEntityCoords(VhEntity ent) {
  VhVector3 out{};
  if (!ent.valid() || !g_vh.nativeInit || !g_vh.nativePush64 || !g_vh.nativeCall) return out;
  g_vh.nativeInit(0x6C660BB25792A0F9ull);  // ENTITY::GET_ENTITY_COORDS
  g_vh.nativePush64(ent.a);
  g_vh.nativePush64(ent.b);
  g_vh.nativePush64(1);
  uint64_t* ret = g_vh.nativeCall();
  if (ret) std::memcpy(&out, ret, sizeof(VhVector3));
  return out;
}

float GetEntityHeading(VhEntity ent) {
  if (!ent.valid() || !g_vh.nativeInit || !g_vh.nativePush64 || !g_vh.nativeCall) return 0.0f;
  g_vh.nativeInit(0x91D0AAF83DCF226Aull);  // ENTITY::GET_ENTITY_HEADING
  g_vh.nativePush64(ent.a);
  g_vh.nativePush64(ent.b);
  uint64_t* ret = g_vh.nativeCall();
  float h = 0.0f;
  if (ret) std::memcpy(&h, ret, sizeof(float));
  return h;
}

void SetPedIntoVehicle(VhEntity ped, VhEntity veh, int seat_idx = -1) {
  if (!ped.valid() || !veh.valid() || !g_vh.nativeInit || !g_vh.nativePush64 || !g_vh.nativeCall) return;
  g_vh.nativeInit(0x61E3F9C208A4F29Dull);  // PED::SET_PED_INTO_VEHICLE
  g_vh.nativePush64(ped.a);
  g_vh.nativePush64(ped.b);
  g_vh.nativePush64(veh.a);
  g_vh.nativePush64(veh.b);
  g_vh.nativePush64(static_cast<uint64_t>(static_cast<int64_t>(seat_idx)));
  g_vh.nativeCall();
}

void SetVehicleAsNoLongerNeeded(VhEntity veh) {
  if (!veh.valid() || !g_vh.nativeInit || !g_vh.nativePush64 || !g_vh.nativeCall) return;
  g_vh.nativeInit(0xBE729DC69D64058Bull);  // ENTITY::SET_VEHICLE_AS_NO_LONGER_NEEDED(&veh)
  g_vh.nativePush64(reinterpret_cast<uint64_t>(&veh));
  g_vh.nativeCall();
}

bool DoesEntityExist(VhEntity ent) {
  if (!ent.valid() || !g_vh.nativeInit || !g_vh.nativePush64 || !g_vh.nativeCall) return false;
  g_vh.nativeInit(0xD1F0E9882BD42914ull);  // ENTITY::DOES_ENTITY_EXIST
  g_vh.nativePush64(ent.a);
  g_vh.nativePush64(ent.b);
  uint64_t* ret = g_vh.nativeCall();
  return ret && (ret[0] & 0xFFu) != 0;
}

bool IsEntityAMissionEntity(VhEntity ent) {
  if (!ent.valid() || !g_vh.nativeInit || !g_vh.nativePush64 || !g_vh.nativeCall) return false;
  g_vh.nativeInit(0xB24B442EEC7E6F09ull);  // ENTITY::IS_ENTITY_A_MISSION_ENTITY
  g_vh.nativePush64(ent.a);
  g_vh.nativePush64(ent.b);
  uint64_t* ret = g_vh.nativeCall();
  return ret && (ret[0] & 0xFFu) != 0;
}

bool IsCurrentPreviewClone(VhEntity car) {
  return car.valid() && g_preview_clone.valid() && car.a == g_preview_clone.a && car.b == g_preview_clone.b;
}

bool IsSandboxVehicle(VhEntity car) {
  return car.valid() && (IsCurrentPreviewClone(car) || !IsEntityAMissionEntity(car));
}

void MarkDiffHashHot(const std::string& raw_hex) {
  if (raw_hex.size() < 16) return;
  std::string h;
  h.reserve(16);
  for (std::size_t i = 0; i < 16; i++) {
    h.push_back(static_cast<char>(std::tolower(static_cast<unsigned char>(raw_hex[i]))));
  }
  auto it = std::find(g_hot_diff_hashes.begin(), g_hot_diff_hashes.end(), h);
  if (it != g_hot_diff_hashes.end()) g_hot_diff_hashes.erase(it);
  g_hot_diff_hashes.push_back(std::move(h));
  if (g_hot_diff_hashes.size() > 64) {
    g_hot_diff_hashes.erase(g_hot_diff_hashes.begin());
  }
}

void RefreshStorySaveLockTick() {
  if (!g_story_save_locked) return;
  if (g_vh.holdGameSaves) {
    const uint32_t bits = g_vh.holdGameSaves(2000);
    if (bits != 0xFFFFFFFFu) g_held_save_bits |= bits;
  }
  if (g_vh.holdPauseSave) {
    g_vh.holdPauseSave(2000, "VITASHA: Revert [Del/Y] before save");
  }
}

void WaitIfAutosaveBusyMs(DWORD max_wait_ms) {
  if (!g_vh.autosaveRunning || !g_vh.scriptWait) return;
  DWORD waited = 0;
  while (g_vh.autosaveRunning() == 1 && waited < max_wait_ms) {
    g_vh.scriptWait(50);
    waited += 50;
  }
}

void ReleaseStorySaveLockAndDrop() {
  if (!g_story_save_locked) return;
  g_story_save_locked = false;
  g_locked_story_car = VhEntity{};
  if (g_held_save_bits != 0 && g_vh.dropHeldSaves) {
    g_vh.dropHeldSaves(g_held_save_bits);
  }
  g_held_save_bits = 0;
  if (g_vh.holdGameSaves) {
    g_vh.holdGameSaves(0);
  }
  if (g_vh.holdPauseSave) {
    g_vh.holdPauseSave(0, nullptr);
  }
}

// ---- Texture thumbnail lifecycle ----
void ReleaseThumbnails() {
  if (g_vh.releaseTexture) {
    for (int tex : g_thumb_textures) {
      if (tex >= 0) g_vh.releaseTexture(tex);
    }
  }
  g_thumb_textures.clear();
}

void EnsureThumbnailLoaded(std::size_t idx) {
  if (idx >= g_report.valid_entries.size()) return;
  if (g_thumb_textures.size() != g_report.valid_entries.size()) {
    g_thumb_textures.assign(g_report.valid_entries.size(), -1);
  }
  if (g_thumb_textures[idx] >= 0 || !g_vh.createTexture) return;
  const auto& png_path = g_report.valid_entries[idx].diffuse_png_path;
  if (png_path.empty()) return;
  g_thumb_textures[idx] = g_vh.createTexture(png_path.u8string().c_str());
}

void RescanPackages() {
  ReleaseThumbnails();
  g_report = vitasha::ScanVitashaPackages(g_runner_root);
  g_toggle_vk = vitasha::ParseToggleKeyVk(g_report.config.toggle_key);
  g_pad_combo = vitasha::ParsePadCombo(g_report.config.toggle_pad_combo);
  g_thumb_textures.assign(g_report.valid_entries.size(), -1);
  if (g_report.valid_entries.empty()) {
    g_selected_idx = 0;
    g_scroll_offset = 0;
  } else {
    g_selected_idx = std::clamp(g_selected_idx, 0, static_cast<int>(g_report.valid_entries.size()) - 1);
    EnsureThumbnailLoaded(static_cast<std::size_t>(g_selected_idx));
  }
  g_last_dir_sig = vitasha::ComputeVitashaDirectorySignature(g_report.vitasha_root);
  bool worker_busy_now = false;
  {
    std::lock_guard<std::mutex> lk(g_worker_mutex);
    worker_busy_now = g_worker_busy;
  }
  if (!worker_busy_now) {
    SetDrawerStatus("Scanned " + std::to_string(g_report.valid_entries.size()) + " external packages in VITASHA/", false);
  }
  LogLine("Rescanned VITASHA/: " + std::to_string(g_report.valid_entries.size()) + " packages.");
}

std::string GetCurrentVehicleId() {
  const VhEntity car = GetCurrentPlayerVehicle();
  if (!car.valid()) return {};
  return vitasha::IdentifyVehicleIdByModelKey(GetEntityModelKey64(car));
}

std::vector<int> GetVisiblePackageIndices(const std::string& cur_vid) {
  std::vector<int> matched;
  std::vector<int> others;
  const int n = static_cast<int>(g_report.valid_entries.size());
  for (int i = 0; i < n; i++) {
    const auto& ev = g_report.valid_entries[static_cast<std::size_t>(i)].vehicle_id;
    const bool is_match = !cur_vid.empty() && (ev == cur_vid || ev.empty() || ev == "custom");
    if (is_match) matched.push_back(i);
    else others.push_back(i);
  }
  if (g_filter_current_car && !cur_vid.empty()) {
    return matched;
  }
  if (!cur_vid.empty()) {
    matched.insert(matched.end(), others.begin(), others.end());
    return matched;
  }
  return others;
}

void StepVisibleSelection(int delta) {
  const std::vector<int> vis = GetVisiblePackageIndices(GetCurrentVehicleId());
  if (vis.empty()) return;
  auto it = std::find(vis.begin(), vis.end(), g_selected_idx);
  const int vn = static_cast<int>(vis.size());
  int pos = (it == vis.end()) ? 0 : static_cast<int>(std::distance(vis.begin(), it));
  pos = ((pos + delta) % vn + vn) % vn;
  g_selected_idx = vis[static_cast<std::size_t>(pos)];
  EnsureThumbnailLoaded(static_cast<std::size_t>(g_selected_idx));
}

void ToggleFilterCurrentCar() {
  const std::string cur_vid = GetCurrentVehicleId();
  if (cur_vid.empty()) {
    g_filter_current_car = false;
    SetDrawerStatus("Sit in a recognized vehicle first to filter by car.", false);
    return;
  }
  g_filter_current_car = !g_filter_current_car;
  const std::vector<int> vis = GetVisiblePackageIndices(cur_vid);
  if (!vis.empty() && std::find(vis.begin(), vis.end(), g_selected_idx) == vis.end()) {
    g_selected_idx = vis[0];
    EnsureThumbnailLoaded(static_cast<std::size_t>(g_selected_idx));
  }
  SetDrawerStatus(
      g_filter_current_car ? ("Filter: " + cur_vid + " only (" + std::to_string(vis.size()) + ")")
                           : ("Filter: All cars (" + std::to_string(g_report.valid_entries.size()) + ")"),
      false);
}

void TogglePinSelected() {
  if (g_report.valid_entries.empty()) return;
  const std::size_t idx =
      static_cast<std::size_t>(std::clamp(g_selected_idx, 0, static_cast<int>(g_report.valid_entries.size()) - 1));
  const auto& sel = g_report.valid_entries[idx];
  if (g_report.config.pinned_package == sel.folder_name) {
    g_report.config.pinned_package.clear();
    vitasha::SaveVitashaConfig(g_report.vitasha_root, g_report.config);
    SetDrawerStatus("Unpinned auto-load startup livery.", false);
    NotifyAndLog("Unpinned auto-load livery");
  } else {
    g_report.config.pinned_package = sel.folder_name;
    g_report.config.auto_apply_pinned = true;
    vitasha::SaveVitashaConfig(g_report.vitasha_root, g_report.config);
    SetDrawerStatus("Pinned Auto-Load on start: " + sel.display_name, false);
    NotifyAndLog("Pinned startup livery: " + sel.display_name);
  }
}

// ---- Vehicle part helpers ----
std::vector<uint32_t> GetAllVehicleParts(VhEntity car) {
  std::vector<uint32_t> out;
  if (!car.valid() || !g_vh.getVehicleParts) return out;
  int cap = std::clamp(g_vh.getVehicleParts(car, nullptr, 0), 256, 1024);
  out.assign(static_cast<std::size_t>(cap), 0);
  int count = g_vh.getVehicleParts(car, out.data(), cap);
  if (count < 0) count = 0;
  if (count > cap) count = cap;
  out.resize(static_cast<std::size_t>(count));
  return out;
}

bool IsKnownLiveryPart(uint32_t part_id, const std::string& vid) {
  if (part_id == 0) return false;
  if (part_id == g_last_applied_part) return true;
  for (const auto& v : {vid, std::string("elegy"), std::string("sultan")}) {
    const auto known = vitasha::GetKnownVehicleLiveryPartIds(v);
    if (std::find(known.begin(), known.end(), part_id) != known.end()) return true;
  }
  vitasha::PartTextureBinding binding;
  return vitasha::ResolvePartTextureBinding(g_report.vitasha_root, part_id, &binding);
}

// ---- Dynamic GTA VI async part-component & ModShop appearance sync resolver (rebased at runtime; never hardcoded) ----
struct EnginePartCompBridge {
  using FnGetVehicleFromVhEntity = void*(__fastcall*)(const VhEntity*);
  using FnGetPartCompFromHandle = void*(__fastcall*)(uint32_t);
  using FnSyncParts = void(__fastcall*)(void* comp, uint8_t force_sync, uint8_t is_spawn);
  using FnSyncTxdBitset = void(__fastcall*)(void* comp);
  using FnGetModelInfo = void*(__fastcall*)(uint32_t arch_handle);
  using FnVehShader = void(__fastcall*)(void* entity_ext, void* veh, void* model_drawable);
  using FnDrawableRefresh = void(__fastcall*)(void* entity_ext, void* donor_ext);

  bool initialized = false;
  bool resolved = false;
  bool sync_resolved = false;
  bool slot_lock_resolved = false;
  FnGetVehicleFromVhEntity get_vehicle = nullptr;
  FnGetPartCompFromHandle get_part_comp = nullptr;
  FnSyncParts sync_parts = nullptr;
  FnSyncTxdBitset sync_txd_bitset = nullptr;
  FnGetModelInfo get_model_info = nullptr;
  FnVehShader update_veh_shader = nullptr;
  FnDrawableRefresh refresh_drawables = nullptr;
  void* const* part_registry_ptr = nullptr;     // global CVehicleModPart table (+0x14=count, +0x18=offsets)
  const uint8_t* const* pool_base_ptr = nullptr;  // global PSO pool base for part table offsets
  uint32_t veh_comp_handle_off = 0;   // CVehicle::compHandle (+0x9C on 1.0.2.1)
  uint32_t veh_entity_ext_off = 0;    // CVehicle::entityExt (+0x28 on 1.0.2.1)
  uint32_t model_drawable_off = 0;    // CVehicleModelInfo::drawable (+0x10 on 1.0.2.1)
  uint32_t comp_async_buf_off = 0;    // comp::activeAsyncBuf (+0x2A0 on 1.0.2.1)
  uint32_t comp_pending_add_off = 0;  // comp::pendingAddCount (+0x2AC on 1.0.2.1)
  uint32_t comp_pending_rem_off = 0;  // comp::pendingRemoveCount (+0x2CC on 1.0.2.1)
  uint32_t comp_txd_dirty_off = 0;    // comp::txdBitsetDirty (+0x4EC on 1.0.2.1)
  uint32_t part_slot_idx_off = 0;     // CVehiclePart::slotControlIdx (+0x6C on 1.0.2.1)
  uint32_t comp_slot_max_bit = 0;     // testBit upper bound (+0x41F on 1.0.2.1)
  uint32_t comp_slot_lock_bitset_off = 0;  // comp::lockedSlotsBitset (+0x3D0 on 1.0.2.1)
};

EnginePartCompBridge g_comp_bridge;

const uint8_t* GetGameModuleBase() {
  if (g_vh.getGameBase) {
    if (const void* p = g_vh.getGameBase()) {
      return static_cast<const uint8_t*>(p);
    }
  }
  HMODULE exe = GetModuleHandleW(nullptr);
  return exe ? reinterpret_cast<const uint8_t*>(exe) : nullptr;
}

const uint8_t* FindPatternRange(const uint8_t* begin, size_t size, const uint8_t* pat,
                                const char* mask, size_t pat_len, size_t* out_count = nullptr) {
  if (!begin || !pat || !mask || pat_len == 0 || size < pat_len) {
    if (out_count) *out_count = 0;
    return nullptr;
  }
  const uint8_t* first_hit = nullptr;
  size_t hits = 0;
  const size_t limit = size - pat_len;
  for (size_t i = 0; i <= limit; ++i) {
    bool ok = true;
    for (size_t j = 0; j < pat_len; ++j) {
      if (mask[j] != '?' && begin[i + j] != pat[j]) {
        ok = false;
        break;
      }
    }
    if (ok) {
      if (!first_hit) first_hit = begin + i;
      ++hits;
      if (!out_count && hits > 1) return nullptr;
    }
  }
  if (out_count) *out_count = hits;
  return first_hit;
}

const uint8_t* FindUniquePatternInExeText(const uint8_t* pat, const char* mask, size_t pat_len) {
  const uint8_t* base = GetGameModuleBase();
  if (!base) return nullptr;
  const auto* dos = reinterpret_cast<const IMAGE_DOS_HEADER*>(base);
  if (dos->e_magic != IMAGE_DOS_SIGNATURE) return nullptr;
  const auto* nt = reinterpret_cast<const IMAGE_NT_HEADERS*>(base + dos->e_lfanew);
  if (nt->Signature != IMAGE_NT_SIGNATURE) return nullptr;
  const IMAGE_SECTION_HEADER* sec = IMAGE_FIRST_SECTION(nt);
  for (WORD i = 0; i < nt->FileHeader.NumberOfSections; ++i) {
    if ((sec[i].Characteristics & IMAGE_SCN_MEM_EXECUTE) == 0) continue;
    if (std::memcmp(sec[i].Name, ".text", 5) == 0) {
      const size_t span = sec[i].Misc.VirtualSize ? sec[i].Misc.VirtualSize : sec[i].SizeOfRawData;
      size_t hits = 0;
      const uint8_t* hit = FindPatternRange(base + sec[i].VirtualAddress, span, pat, mask, pat_len, &hits);
      return (hits == 1) ? hit : nullptr;
    }
  }
  return nullptr;
}

const uint8_t* ResolveRel32Target(const uint8_t* rel32_addr) {
  if (!rel32_addr) return nullptr;
  int32_t disp = 0;
  std::memcpy(&disp, rel32_addr, sizeof(disp));
  return rel32_addr + 4 + disp;
}

void EnsureEnginePartCompBridge() {
  if (g_comp_bridge.initialized) return;
  if (!GetGameModuleBase()) return;
  g_comp_bridge.initialized = true;

  static const uint8_t kPatGetVeh[] = {
      0x56, 0x48, 0x83, 0xEC, 0x20, 0xE8, 0x00, 0x00, 0x00, 0x00, 0x48, 0x85, 0xC0,
      0x74, 0x1E, 0x48, 0x89, 0xC6, 0x48, 0x8B, 0x00, 0xBA, 0xA9, 0xAA, 0x20, 0xF8};
  static const char kMaskGetVeh[] = "xxxxxx????xxxxxxxxxxxxxxxx";
  static_assert(sizeof(kMaskGetVeh) - 1 == sizeof(kPatGetVeh), "kMaskGetVeh mismatch");

  static const uint8_t kPatDrainWrapper[] = {
      0x48, 0x83, 0xEC, 0x28, 0x48, 0x85, 0xC9, 0x74, 0x1C, 0x8B, 0x89, 0x00, 0x00, 0x00, 0x00, 0xE8,
      0x00, 0x00, 0x00, 0x00, 0x48, 0x85, 0xC0, 0x74, 0x0C, 0x48, 0x89, 0xC1, 0x48, 0x83, 0xC4, 0x28,
      0xE9, 0x00, 0x00, 0x00, 0x00, 0x90, 0x48, 0x83, 0xC4, 0x28, 0xC3, 0xCC, 0xCC, 0xCC, 0xCC, 0xCC,
      0x41, 0x57, 0x41, 0x56, 0x41, 0x55, 0x41, 0x54, 0x56, 0x57, 0x55, 0x53, 0x48, 0x81, 0xEC, 0x88,
      0x08, 0x00, 0x00};
  static const char kMaskDrainWrapper[] =
      "xxxxxxxxxxx????x????xxxxxxxxxxxxx????xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx";
  static_assert(sizeof(kMaskDrainWrapper) - 1 == sizeof(kPatDrainWrapper), "kMaskDrainWrapper mismatch");

  static const uint8_t kPatComplete[] = {
      0x56, 0x57, 0x48, 0x83, 0xEC, 0x68, 0x48, 0x8B, 0x79, 0x08, 0x48, 0x89, 0xCE, 0x48,
      0x83, 0xE7, 0xF0, 0x0F, 0x84, 0x00, 0x00, 0x00, 0x00, 0x80, 0x7F, 0x30, 0x02};
  static const char kMaskComplete[] = "xxxxxxxxxxxxxxxxxxx????xxxx";
  static_assert(sizeof(kMaskComplete) - 1 == sizeof(kPatComplete), "kMaskComplete mismatch");

  const uint8_t* p_get_veh =
      FindUniquePatternInExeText(kPatGetVeh, kMaskGetVeh, sizeof(kPatGetVeh));
  const uint8_t* p_drain_wrap =
      FindUniquePatternInExeText(kPatDrainWrapper, kMaskDrainWrapper, sizeof(kPatDrainWrapper));
  const uint8_t* p_complete =
      FindUniquePatternInExeText(kPatComplete, kMaskComplete, sizeof(kPatComplete));

  if (!p_get_veh || !p_drain_wrap || !p_complete) {
    char mlog[160];
    std::snprintf(mlog, sizeof(mlog),
                  "PartCompBridge: pattern mismatch (base=0x%llX getVeh=%d drain=%d complete=%d; timed fallback).",
                  static_cast<unsigned long long>(reinterpret_cast<uintptr_t>(GetGameModuleBase())),
                  p_get_veh ? 1 : 0, p_drain_wrap ? 1 : 0, p_complete ? 1 : 0);
    LogLine(mlog);
    return;
  }

  uint32_t handle_off = 0;
  std::memcpy(&handle_off, p_drain_wrap + 0x0B, sizeof(handle_off));
  const uint8_t* p_get_comp = ResolveRel32Target(p_drain_wrap + 0x10);
  const uint8_t* p_drain_body = ResolveRel32Target(p_drain_wrap + 0x21);

  static const uint8_t kSubRem[] = {0x8B, 0xB6, 0x00, 0x00, 0x00, 0x00, 0x48, 0x85, 0xF6};
  static const char kMaskRem[] = "xx??xxxxx";
  static_assert(sizeof(kMaskRem) - 1 == sizeof(kSubRem), "kMaskRem mismatch");
  const uint8_t* rem_hit =
      FindPatternRange(p_drain_body, 0x90, kSubRem, kMaskRem, sizeof(kSubRem));

  static const uint8_t kSubAdd[] = {0x83, 0xBE, 0x00, 0x00, 0x00, 0x00, 0x00, 0x0F, 0x84};
  static const char kMaskAdd[] = "xx??xxxxx";
  static_assert(sizeof(kMaskAdd) - 1 == sizeof(kSubAdd), "kMaskAdd mismatch");
  const uint8_t* add_hit =
      FindPatternRange(p_drain_body + 0x120, 0x100, kSubAdd, kMaskAdd, sizeof(kSubAdd));

  static const uint8_t kSubBuf[] = {0x48, 0x8B, 0xBE, 0x00, 0x00, 0x00, 0x00, 0x48, 0x85, 0xFF, 0x74};
  static const char kMaskBuf[] = "xxx??xxxxxx";
  static_assert(sizeof(kMaskBuf) - 1 == sizeof(kSubBuf), "kMaskBuf mismatch");
  const uint8_t* buf_hit =
      FindPatternRange(p_complete + 0xC0, 0x90, kSubBuf, kMaskBuf, sizeof(kSubBuf));

  if (!p_get_comp || !rem_hit || !add_hit || !buf_hit) {
    LogLine("PartCompBridge: sub-offset mismatch (using timed fallback wait).");
    return;
  }

  uint32_t rem_off = 0, add_off = 0, buf_off = 0;
  std::memcpy(&rem_off, rem_hit + 2, sizeof(rem_off));
  std::memcpy(&add_off, add_hit + 2, sizeof(add_off));
  std::memcpy(&buf_off, buf_hit + 3, sizeof(buf_off));

  if (handle_off == 0 || handle_off > 0x2000 || buf_off < 0x100 || buf_off > 0x2000 ||
      add_off < 0x100 || add_off > 0x2000 || rem_off < 0x100 || rem_off > 0x2000) {
    LogLine("PartCompBridge: out-of-range offsets rejected (using timed fallback wait).");
    return;
  }

  g_comp_bridge.get_vehicle = reinterpret_cast<EnginePartCompBridge::FnGetVehicleFromVhEntity>(
      const_cast<uint8_t*>(p_get_veh));
  g_comp_bridge.get_part_comp = reinterpret_cast<EnginePartCompBridge::FnGetPartCompFromHandle>(
      const_cast<uint8_t*>(p_get_comp));
  g_comp_bridge.veh_comp_handle_off = handle_off;
  g_comp_bridge.comp_async_buf_off = buf_off;
  g_comp_bridge.comp_pending_add_off = add_off;
  g_comp_bridge.comp_pending_rem_off = rem_off;
  g_comp_bridge.resolved = true;

  // ModShop live appearance pipeline: syncParts(comp, 1, 0) + rebuildTxdBitset(comp) + vehShader + drawableRefresh
  static const uint8_t kPatModshopSync[] = {
      0x4C, 0x89, 0xE9, 0xB2, 0x01, 0x45, 0x31, 0xC0, 0xE8, 0x00, 0x00,
      0x00, 0x00, 0x4C, 0x89, 0xE9, 0xE8, 0x00, 0x00, 0x00, 0x00};
  static const char kMaskModshopSync[] = "xxxxxxxxx????xxxx????";
  static_assert(sizeof(kMaskModshopSync) - 1 == sizeof(kPatModshopSync), "kMaskModshopSync mismatch");

  static const uint8_t kPatModshopModel[] = {
      0x8B, 0x8E, 0x9C, 0x00, 0x00, 0x00, 0xE8, 0x00, 0x00, 0x00, 0x00, 0x48,
      0x85, 0xC0, 0x0F, 0x84, 0x00, 0x00, 0x00, 0x00, 0x4C, 0x8B, 0x68, 0x10};
  static const char kMaskModshopModel[] = "xxxxxxx????xxxxx????xxxx";
  static_assert(sizeof(kMaskModshopModel) - 1 == sizeof(kPatModshopModel), "kMaskModshopModel mismatch");

  static const uint8_t kPatModshopShader[] = {
      0x48, 0x8B, 0x4E, 0x28, 0x48, 0x89, 0xF2, 0x4D, 0x89, 0xE8, 0xE8, 0x00, 0x00, 0x00, 0x00, 0x48,
      0x8B, 0x44, 0x24, 0x48, 0x48, 0x8B, 0x4E, 0x28, 0x48, 0x8B, 0x10, 0xE8, 0x00, 0x00, 0x00, 0x00};
  static const char kMaskModshopShader[] = "xxxxxxxxxxx????xxxxxxxxxxxxx????";
  static_assert(sizeof(kMaskModshopShader) - 1 == sizeof(kPatModshopShader), "kMaskModshopShader mismatch");

  static const uint8_t kPatRebuildBitset[] = {
      0x41, 0x57, 0x41, 0x56, 0x41, 0x54, 0x56, 0x57, 0x53, 0x48,
      0x83, 0xEC, 0x28, 0x80, 0xB9, 0xEC, 0x04, 0x00, 0x00, 0x01};
  static const char kMaskRebuildBitset[] = "xxxxxxxxxxxxxxxxxxxx";
  static_assert(sizeof(kMaskRebuildBitset) - 1 == sizeof(kPatRebuildBitset), "kMaskRebuildBitset mismatch");

  const uint8_t* p_sync_site = FindUniquePatternInExeText(kPatModshopSync, kMaskModshopSync, sizeof(kPatModshopSync));
  const uint8_t* p_model_site = FindUniquePatternInExeText(kPatModshopModel, kMaskModshopModel, sizeof(kPatModshopModel));
  const uint8_t* p_shader_site =
      FindUniquePatternInExeText(kPatModshopShader, kMaskModshopShader, sizeof(kPatModshopShader));
  const uint8_t* p_rebuild_fn =
      FindUniquePatternInExeText(kPatRebuildBitset, kMaskRebuildBitset, sizeof(kPatRebuildBitset));

  const uint8_t* p_sync_parts = p_sync_site ? ResolveRel32Target(p_sync_site + 0x09) : nullptr;
  const uint8_t* p_sync_txd_bitset = p_sync_site ? ResolveRel32Target(p_sync_site + 0x11) : nullptr;
  const uint8_t* p_get_model_info = p_model_site ? ResolveRel32Target(p_model_site + 0x07) : nullptr;
  const uint8_t* p_veh_shader = p_shader_site ? ResolveRel32Target(p_shader_site + 0x0B) : nullptr;
  const uint8_t* p_drawable_refresh = p_shader_site ? ResolveRel32Target(p_shader_site + 0x1C) : nullptr;

  if (p_sync_parts && p_sync_txd_bitset && p_rebuild_fn && p_model_site && p_shader_site) {
    uint32_t dirty_off = 0;
    std::memcpy(&dirty_off, p_rebuild_fn + 0x0F, sizeof(dirty_off));
    const uint32_t ext_off = p_shader_site[3];
    const uint32_t drv_off = p_model_site[23];
    if (dirty_off >= 0x100 && dirty_off <= 0x2000 && ext_off != 0 && ext_off <= 0x200 && drv_off <= 0x200) {
      g_comp_bridge.sync_parts =
          reinterpret_cast<EnginePartCompBridge::FnSyncParts>(const_cast<uint8_t*>(p_sync_parts));
      g_comp_bridge.sync_txd_bitset =
          reinterpret_cast<EnginePartCompBridge::FnSyncTxdBitset>(const_cast<uint8_t*>(p_sync_txd_bitset));
      g_comp_bridge.get_model_info =
          reinterpret_cast<EnginePartCompBridge::FnGetModelInfo>(const_cast<uint8_t*>(p_get_model_info));
      g_comp_bridge.update_veh_shader =
          reinterpret_cast<EnginePartCompBridge::FnVehShader>(const_cast<uint8_t*>(p_veh_shader));
      g_comp_bridge.refresh_drawables =
          reinterpret_cast<EnginePartCompBridge::FnDrawableRefresh>(const_cast<uint8_t*>(p_drawable_refresh));
      g_comp_bridge.comp_txd_dirty_off = dirty_off;
      g_comp_bridge.veh_entity_ext_off = ext_off;
      g_comp_bridge.model_drawable_off = drv_off;
      g_comp_bridge.sync_resolved = true;
    }
  }

  // Slot-lock bitset resolver: extract part registry + pool base inside p_drain_body and
  // slot-index/bitset offsets from commitPart -> testBit(comp, word [part+6Ch]).
  static const uint8_t kSubPartReg[] = {
      0x48, 0x8B, 0x15, 0x00, 0x00, 0x00, 0x00, 0x85, 0xDB, 0x0F, 0x94, 0xC1, 0x48, 0x85, 0xD2};
  static const char kMaskPartReg[] = "xxx????xxxxxxxx";
  static_assert(sizeof(kMaskPartReg) - 1 == sizeof(kSubPartReg), "kMaskPartReg mismatch");

  static const uint8_t kSubPoolBase[] = {0x4C, 0x8B, 0x05, 0x00, 0x00, 0x00, 0x00, 0x48, 0xC1, 0xE1, 0x02};
  static const char kMaskPoolBase[] = "xxx????xxxx";
  static_assert(sizeof(kMaskPoolBase) - 1 == sizeof(kSubPoolBase), "kMaskPoolBase mismatch");

  static const uint8_t kPatCommitPartSlotBit[] = {
      0x41, 0x0F, 0xB7, 0x50, 0x6C, 0x49, 0x89, 0xCE, 0x4C, 0x89,
      0xC6, 0x48, 0x89, 0xF9, 0xE8, 0x00, 0x00, 0x00, 0x00};
  static const char kMaskCommitPartSlotBit[] = "xxxx?xxxxxxxxxx????";
  static_assert(sizeof(kMaskCommitPartSlotBit) - 1 == sizeof(kPatCommitPartSlotBit),
                "kMaskCommitPartSlotBit mismatch");

  const uint8_t* reg_hit =
      FindPatternRange(p_drain_body, 0x600, kSubPartReg, kMaskPartReg, sizeof(kSubPartReg));
  const uint8_t* pool_hit =
      FindPatternRange(p_drain_body, 0x600, kSubPoolBase, kMaskPoolBase, sizeof(kSubPoolBase));
  const uint8_t* p_commit_site = FindUniquePatternInExeText(
      kPatCommitPartSlotBit, kMaskCommitPartSlotBit, sizeof(kPatCommitPartSlotBit));

  if (reg_hit && pool_hit && p_commit_site) {
    const uint8_t* p_test_bit = ResolveRel32Target(p_commit_site + 0x0F);
    const uint32_t slot_idx_off = p_commit_site[4];
    if (p_test_bit && p_test_bit[0] == 0x81 && p_test_bit[1] == 0xFA && p_test_bit[10] == 0xC1 &&
        p_test_bit[11] == 0xE8 && p_test_bit[12] == 0x05 && p_test_bit[13] == 0x8B &&
        p_test_bit[14] == 0x84 && p_test_bit[15] == 0x81 && p_test_bit[20] == 0x0F &&
        p_test_bit[21] == 0xA3) {
      uint32_t max_bit = 0;
      uint32_t bitset_off = 0;
      std::memcpy(&max_bit, p_test_bit + 2, sizeof(max_bit));
      std::memcpy(&bitset_off, p_test_bit + 16, sizeof(bitset_off));
      if (slot_idx_off != 0 && slot_idx_off <= 0x400 && max_bit > 0 && max_bit <= 0x2000 &&
          bitset_off >= 0x100 && bitset_off <= 0x2000) {
        g_comp_bridge.part_registry_ptr =
            reinterpret_cast<void* const*>(ResolveRel32Target(reg_hit + 3));
        g_comp_bridge.pool_base_ptr =
            reinterpret_cast<const uint8_t* const*>(ResolveRel32Target(pool_hit + 3));
        g_comp_bridge.part_slot_idx_off = slot_idx_off;
        g_comp_bridge.comp_slot_max_bit = max_bit;
        g_comp_bridge.comp_slot_lock_bitset_off = bitset_off;
        g_comp_bridge.slot_lock_resolved =
            (g_comp_bridge.part_registry_ptr != nullptr && g_comp_bridge.pool_base_ptr != nullptr);
      }
    }
  }

  const auto base_addr = reinterpret_cast<uintptr_t>(GetGameModuleBase());
  char logbuf[320];
  std::snprintf(
      logbuf, sizeof(logbuf),
      "PartCompBridge resolved (base=0x%llX): getVeh=+0x%llX getComp=+0x%llX modshopSync=%d sync=+0x%llX bitset=+0x%llX dirty=0x%X slotLock=%d lockOff=0x%X",
      static_cast<unsigned long long>(base_addr),
      static_cast<unsigned long long>(reinterpret_cast<uintptr_t>(p_get_veh) - base_addr),
      static_cast<unsigned long long>(reinterpret_cast<uintptr_t>(p_get_comp) - base_addr),
      g_comp_bridge.sync_resolved ? 1 : 0,
      p_sync_parts ? static_cast<unsigned long long>(reinterpret_cast<uintptr_t>(p_sync_parts) - base_addr) : 0ULL,
      p_sync_txd_bitset
          ? static_cast<unsigned long long>(reinterpret_cast<uintptr_t>(p_sync_txd_bitset) - base_addr)
          : 0ULL,
      g_comp_bridge.comp_txd_dirty_off,
      g_comp_bridge.slot_lock_resolved ? 1 : 0,
      g_comp_bridge.comp_slot_lock_bitset_off);
  LogLine(logbuf);
}

bool TryReadCompQueueStateSeh(const EnginePartCompBridge* b, const VhEntity* ent,
                              bool* out_has_comp, bool* out_busy,
                              uint32_t* out_pending_add, uint32_t* out_pending_rem,
                              uintptr_t* out_async_buf) {
  if (!b || !b->resolved || !ent || !ent->valid()) return false;
  __try {
    void* veh = b->get_vehicle(ent);
    if (!veh) {
      if (out_has_comp) *out_has_comp = false;
      if (out_busy) *out_busy = false;
      return true;
    }
    const auto* veh_bytes = static_cast<const uint8_t*>(veh);
    const uint32_t handle = *reinterpret_cast<const uint32_t*>(veh_bytes + b->veh_comp_handle_off);
    if (handle == 0 || handle == 0xFFFFFFFFu) {
      if (out_has_comp) *out_has_comp = false;
      if (out_busy) *out_busy = false;
      return true;
    }
    void* comp = b->get_part_comp(handle);
    if (!comp) {
      if (out_has_comp) *out_has_comp = false;
      if (out_busy) *out_busy = false;
      return true;
    }
    const auto* cb = static_cast<const uint8_t*>(comp);
    const uintptr_t async_buf = *reinterpret_cast<const uintptr_t*>(cb + b->comp_async_buf_off);
    const uint32_t p_add = *reinterpret_cast<const uint32_t*>(cb + b->comp_pending_add_off);
    const uint32_t p_rem = *reinterpret_cast<const uint32_t*>(cb + b->comp_pending_rem_off);
    if (out_has_comp) *out_has_comp = true;
    if (out_async_buf) *out_async_buf = async_buf;
    if (out_pending_add) *out_pending_add = p_add;
    if (out_pending_rem) *out_pending_rem = p_rem;
    if (out_busy) *out_busy = (async_buf != 0 || p_add != 0 || p_rem != 0);
    return true;
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    return false;
  }
}

bool TryForceSyncVehicleAppearanceSeh(const EnginePartCompBridge* b, const VhEntity* ent,
                                       bool force_txd_dirty, int* out_stage) {
  if (out_stage) *out_stage = 0;
  if (!b || !b->resolved || !b->sync_resolved || !ent || !ent->valid()) return false;
  __try {
    void* veh = b->get_vehicle(ent);
    if (!veh) return false;
    auto* veh_bytes = static_cast<uint8_t*>(veh);
    const uint32_t handle = *reinterpret_cast<const uint32_t*>(veh_bytes + b->veh_comp_handle_off);
    if (handle == 0 || handle == 0xFFFFFFFFu) return false;
    void* comp = b->get_part_comp(handle);
    if (!comp) return false;

    *out_stage = 1;
    b->sync_parts(comp, 1, 0);

    *out_stage = 2;
    if (force_txd_dirty && b->comp_txd_dirty_off != 0) {
      *(static_cast<uint8_t*>(comp) + b->comp_txd_dirty_off) = 1;
    }
    b->sync_txd_bitset(comp);

    *out_stage = 3;
    void* entity_ext = *reinterpret_cast<void**>(veh_bytes + b->veh_entity_ext_off);
    void* model_info = b->get_model_info ? b->get_model_info(handle) : nullptr;
    void* model_drawable =
        model_info ? *reinterpret_cast<void**>(static_cast<uint8_t*>(model_info) + b->model_drawable_off) : nullptr;
    if (entity_ext && model_drawable) {
      b->update_veh_shader(entity_ext, veh, model_drawable);
      *out_stage = 4;
      b->refresh_drawables(entity_ext, nullptr);
    }
    return true;
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    return false;
  }
}

void ForceSyncVehiclePartAppearance(VhEntity car, bool force_txd_dirty, const char* tag) {
  if (!car.valid()) return;
  EnsureEnginePartCompBridge();
  if (!g_comp_bridge.resolved || !g_comp_bridge.sync_resolved) return;
  int stage = 0;
  const bool ok = TryForceSyncVehicleAppearanceSeh(&g_comp_bridge, &car, force_txd_dirty, &stage);
  char buf[128];
  std::snprintf(buf, sizeof(buf), "ModShopSync(%s): ok=%d stage=%d", tag ? tag : "?", ok ? 1 : 0, stage);
  LogLine(buf);
}

bool TryLookupPartSlotIndexSeh(const EnginePartCompBridge* b, uint32_t part_hash,
                               bool* out_found, bool* out_loaded, uint16_t* out_slot_idx) {
  if (out_found) *out_found = false;
  if (out_loaded) *out_loaded = false;
  if (out_slot_idx) *out_slot_idx = 0xFFFFu;
  if (!b || !b->slot_lock_resolved || !b->part_registry_ptr || !b->pool_base_ptr || part_hash == 0) {
    return false;
  }
  __try {
    const uint8_t* reg = static_cast<const uint8_t*>(*b->part_registry_ptr);
    const uint8_t* pool_base = *b->pool_base_ptr;
    if (!reg || !pool_base) return false;
    const uint32_t count = *reinterpret_cast<const uint32_t*>(reg + 0x14);
    const uint32_t* offsets = *reinterpret_cast<const uint32_t* const*>(reg + 0x18);
    if (!offsets || count == 0 || count > 250000) return false;

    const uint8_t* matched = nullptr;
    const bool sorted = (reg[0x20] == 1 && reg[0x21] != 1);
    if (sorted) {
      int lo = 0;
      int hi = static_cast<int>(count) - 1;
      while (lo <= hi) {
        const int mid = lo + ((hi - lo) >> 1);
        const uint32_t off = offsets[mid];
        const uint8_t* entry = (off != 0) ? (pool_base + off) : nullptr;
        if (!entry) {
          matched = nullptr;
          break;
        }
        const uint32_t h = *reinterpret_cast<const uint32_t*>(entry + 0x20);
        if (h == part_hash) {
          matched = entry;
          break;
        }
        if (h < part_hash) lo = mid + 1;
        else hi = mid - 1;
      }
    }
    if (!matched) {
      for (uint32_t i = 0; i < count; ++i) {
        const uint32_t off = offsets[i];
        if (off == 0) continue;
        const uint8_t* entry = pool_base + off;
        if (*reinterpret_cast<const uint32_t*>(entry + 0x20) == part_hash) {
          matched = entry;
          break;
        }
      }
    }
    if (!matched) return true;
    if (out_found) *out_found = true;
    if (out_loaded) *out_loaded = (matched[0x19] == 1);
    if (out_slot_idx) {
      *out_slot_idx = *reinterpret_cast<const uint16_t*>(matched + b->part_slot_idx_off);
    }
    return true;
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    return false;
  }
}

bool TrySetCompSlotLockBitSeh(const EnginePartCompBridge* b, const VhEntity* ent,
                              uint16_t slot_idx, bool set_locked, bool* out_prev_locked) {
  if (out_prev_locked) *out_prev_locked = false;
  if (!b || !b->resolved || !b->slot_lock_resolved || !ent || !ent->valid()) return false;
  if (slot_idx == 0xFFFFu || slot_idx > b->comp_slot_max_bit) return false;
  __try {
    void* veh = b->get_vehicle(ent);
    if (!veh) return false;
    const auto* veh_bytes = static_cast<const uint8_t*>(veh);
    const uint32_t handle = *reinterpret_cast<const uint32_t*>(veh_bytes + b->veh_comp_handle_off);
    if (handle == 0 || handle == 0xFFFFFFFFu) return false;
    void* comp = b->get_part_comp(handle);
    if (!comp) return false;
    uint32_t* word_ptr = reinterpret_cast<uint32_t*>(
        static_cast<uint8_t*>(comp) + b->comp_slot_lock_bitset_off) + (slot_idx >> 5);
    const uint32_t mask = 1u << (slot_idx & 31u);
    const uint32_t old_word = *word_ptr;
    if (out_prev_locked) *out_prev_locked = ((old_word & mask) != 0);
    *word_ptr = set_locked ? (old_word | mask) : (old_word & ~mask);
    return true;
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    return false;
  }
}

void EnsureTempPartSlotUnlocked(VhEntity car, uint32_t part_id, bool log_details) {
  if (!car.valid() || part_id == 0) return;
  EnsureEnginePartCompBridge();
  if (!g_comp_bridge.slot_lock_resolved) {
    if (log_details) LogLine("TempUnlockSlot: bridge slot_lock not resolved.");
    return;
  }
  bool found = false;
  bool loaded = false;
  uint16_t slot_idx = 0xFFFFu;
  const bool lookup_ok = TryLookupPartSlotIndexSeh(&g_comp_bridge, part_id, &found, &loaded, &slot_idx);
  if (!lookup_ok || !found || slot_idx == 0xFFFFu) {
    if (log_details) {
      char buf[160];
      std::snprintf(buf, sizeof(buf),
                    "TempUnlockSlot(0x%08X): lookupOk=%d found=%d loaded=%d slotIdx=%u",
                    part_id, lookup_ok ? 1 : 0, found ? 1 : 0, loaded ? 1 : 0,
                    static_cast<unsigned>(slot_idx));
      LogLine(buf);
    }
    return;
  }
  bool prev_locked = false;
  const bool set_ok = TrySetCompSlotLockBitSeh(&g_comp_bridge, &car, slot_idx, false, &prev_locked);
  if (set_ok && prev_locked) {
    bool already_tracked = false;
    for (const auto& entry : g_temp_unlocked_slot_locks) {
      if (entry.vehicle.a == car.a && entry.vehicle.b == car.b && entry.slot_idx == slot_idx) {
        already_tracked = true;
        break;
      }
    }
    if (!already_tracked) {
      g_temp_unlocked_slot_locks.push_back(TempUnlockedSlotLock{car, slot_idx});
    }
  }
  if (log_details || (set_ok && prev_locked)) {
    char buf[192];
    std::snprintf(buf, sizeof(buf),
                  "TempUnlockSlot(0x%08X): loaded=%d slotIdx=%u setOk=%d wasLocked=%d nowLocked=0",
                  part_id, loaded ? 1 : 0, static_cast<unsigned>(slot_idx),
                  set_ok ? 1 : 0, prev_locked ? 1 : 0);
    LogLine(buf);
  }
}

void RestoreTempUnlockedSlotLocks(VhEntity target_car) {
  if (g_temp_unlocked_slot_locks.empty()) return;
  EnsureEnginePartCompBridge();
  std::vector<TempUnlockedSlotLock> remaining;
  for (const auto& entry : g_temp_unlocked_slot_locks) {
    const bool matches =
        !target_car.valid() || (entry.vehicle.a == target_car.a && entry.vehicle.b == target_car.b);
    if (!matches) {
      remaining.push_back(entry);
      continue;
    }
    if (entry.vehicle.valid() && DoesEntityExist(entry.vehicle) && g_comp_bridge.slot_lock_resolved) {
      bool prev_locked = false;
      const bool ok = TrySetCompSlotLockBitSeh(&g_comp_bridge, &entry.vehicle, entry.slot_idx, true, &prev_locked);
      char buf[144];
      std::snprintf(buf, sizeof(buf),
                    "RestoreSlotLock(slotIdx=%u): ok=%d wasLocked=%d nowLocked=1",
                    static_cast<unsigned>(entry.slot_idx), ok ? 1 : 0, prev_locked ? 1 : 0);
      LogLine(buf);
    }
  }
  g_temp_unlocked_slot_locks.swap(remaining);
}

void LogVehiclePartsState(VhEntity car, const std::string& vid, const char* tag) {
  if (!car.valid() || !g_vh.getVehicleParts) return;
  const auto parts = GetAllVehicleParts(car);
  std::string line = std::string("Parts[") + (tag ? tag : "?") + "] count=" + std::to_string(parts.size()) + " liv:";
  int liv_cnt = 0;
  for (uint32_t p : parts) {
    if (p != 0 && IsKnownLiveryPart(p, vid)) {
      char buf[16];
      std::snprintf(buf, sizeof(buf), " 0x%08X", p);
      line += buf;
      ++liv_cnt;
    }
  }
  if (liv_cnt == 0) line += " (none)";
  LogLine(line);
}

void WaitFramesWithSaveLock(int frames) {
  if (!g_vh.scriptWait) return;
  for (int i = 0; i < frames; ++i) {
    RefreshStorySaveLockTick();
    g_vh.scriptWait(0);
  }
}

DWORD WaitCompSwapIdle(VhEntity car, DWORD max_wait_ms, const char* phase_tag) {
  if (!car.valid() || !g_vh.scriptWait) return 0;
  EnsureEnginePartCompBridge();
  const ULONGLONG t0 = GetTickCount64();
  if (!g_comp_bridge.resolved) {
    const DWORD fallback_ms = std::min<DWORD>(max_wait_ms, 260);
    while ((GetTickCount64() - t0) < fallback_ms) {
      RefreshStorySaveLockTick();
      g_vh.scriptWait(0);
    }
    return static_cast<DWORD>(GetTickCount64() - t0);
  }

  int frames = 0;
  while (true) {
    bool has_comp = false;
    bool busy = false;
    uint32_t p_add = 0, p_rem = 0;
    uintptr_t async_buf = 0;
    const bool ok = TryReadCompQueueStateSeh(&g_comp_bridge, &car, &has_comp, &busy, &p_add, &p_rem, &async_buf);
    const DWORD elapsed = static_cast<DWORD>(GetTickCount64() - t0);
    if (ok && (!has_comp || !busy)) {
      if (frames > 0) {
        char buf[128];
        std::snprintf(buf, sizeof(buf), "WaitCompSwapIdle(%s): idle in %u ms (%d frames).",
                      phase_tag ? phase_tag : "?", static_cast<unsigned>(elapsed), frames);
        LogLine(buf);
      }
      return elapsed;
    }
    if (elapsed >= max_wait_ms) {
      char buf[160];
      std::snprintf(buf, sizeof(buf),
                    "WaitCompSwapIdle(%s): timeout after %u ms (ok=%d hasComp=%d async=0x%llX add=%u rem=%u).",
                    phase_tag ? phase_tag : "?", static_cast<unsigned>(elapsed), ok ? 1 : 0,
                    has_comp ? 1 : 0, static_cast<unsigned long long>(async_buf), p_add, p_rem);
      LogLine(buf);
      return elapsed;
    }
    RefreshStorySaveLockTick();
    g_vh.scriptWait(0);
    ++frames;
  }
}

int SumSwapReads(const std::vector<int>& ids);

int WaitForSwapReadsAfterPartAdd(const std::vector<int>& swap_ids, DWORD max_wait_ms) {
  if (!g_vh.textureSwapReads) return 0;
  const ULONGLONG t0 = GetTickCount64();
  while (true) {
    const int reads = SumSwapReads(swap_ids);
    if (reads > 0) return reads;
    if ((GetTickCount64() - t0) >= max_wait_ms || !g_vh.scriptWait) return reads;
    RefreshStorySaveLockTick();
    g_vh.scriptWait(0);
  }
}

bool VehicleHasPart(VhEntity car, uint32_t target_part) {
  if (!car.valid() || target_part == 0) return false;
  for (uint32_t p : GetAllVehicleParts(car)) {
    if (p == target_part) return true;
  }
  return false;
}

bool StripExistingLiveryParts(VhEntity car, const std::string& vid, uint32_t extra_strip_part = 0) {
  if (!car.valid() || !g_vh.getVehicleParts || !g_vh.removeVehiclePart) return false;
  bool removed_any = false;
  for (uint32_t p : GetAllVehicleParts(car)) {
    if (p != 0 && (IsKnownLiveryPart(p, vid) || (extra_strip_part != 0 && p == extra_strip_part))) {
      if (g_vh.removeVehiclePart(car, p)) removed_any = true;
    }
  }
  if (g_last_applied_part != 0 && g_last_applied_part != extra_strip_part) {
    if (g_vh.removeVehiclePart(car, g_last_applied_part)) removed_any = true;
  }
  if (removed_any) {
    ForceSyncVehiclePartAppearance(car, true, "strip");
  }
  return removed_any;
}

void CaptureBeforeSnapshotIfNeeded(VhEntity car, const std::string& vid) {
  if (!car.valid() || !g_vh.getVehicleParts) return;
  const uint64_t mk = GetEntityModelKey64(car);
  if (g_before_snapshot.valid && g_before_snapshot.vehicle.a == car.a &&
      g_before_snapshot.vehicle.b == car.b && g_before_snapshot.model_key == mk) {
    return;
  }

  VehicleBeforeSnapshot snap;
  snap.valid = true;
  snap.vehicle = car;
  snap.model_key = mk;
  snap.vehicle_id = vid;

  for (uint32_t p : GetAllVehicleParts(car)) {
    if (p == 0) continue;
    snap.all_parts.push_back(p);
    if (IsKnownLiveryPart(p, vid) &&
        std::find(snap.livery_parts.begin(), snap.livery_parts.end(), p) == snap.livery_parts.end()) {
      snap.livery_parts.push_back(p);
    }
  }

  std::string summary = "Captured BEFORE snapshot (" + (vid.empty() ? "car" : vid) + "): " +
                        std::to_string(snap.all_parts.size()) + " parts, " +
                        std::to_string(snap.livery_parts.size()) + " original livery";
  for (uint32_t lp : snap.livery_parts) {
    char buf[16];
    std::snprintf(buf, sizeof(buf), " 0x%08X", lp);
    summary += buf;
  }
  LogLine(summary);
  g_before_snapshot = std::move(snap);
}

bool SpawnSandboxClone(VhEntity src_car, const std::string& vid, uint32_t new_livery_part, VhEntity* out_clone) {
  if (!src_car.valid() || !g_vh.spawnVehicle || !g_vh.getVehicleParts || !g_vh.addVehiclePart) return false;
  CaptureBeforeSnapshotIfNeeded(src_car, vid);

  const uint64_t model_key = GetEntityModelKey64(src_car);
  if (model_key == 0) return false;
  const VhVector3 cur_pos = GetEntityCoords(src_car);
  const float heading = GetEntityHeading(src_car);
  const std::vector<uint32_t> saved_parts = GetAllVehicleParts(src_car);

  const float rad = heading * (3.14159265f / 180.0f);
  VhVector3 spawn_pos = cur_pos;
  spawn_pos.x += std::cos(rad) * 4.2f;
  spawn_pos.y += std::sin(rad) * 4.2f;

  const bool was_already_clone = IsCurrentPreviewClone(src_car);
  VhEntity new_car{};
  if (!g_vh.spawnVehicle(model_key, spawn_pos, heading, &new_car) || !new_car.valid()) {
    return false;
  }

  StripExistingLiveryParts(new_car, vid);
  const uint32_t roof_spoiler_hash = vitasha::Joaat32("elegy_roof_spoiler_histr_01");
  const bool old_had_roof_spoiler =
      std::find(saved_parts.begin(), saved_parts.end(), roof_spoiler_hash) != saved_parts.end();
  if (!old_had_roof_spoiler && g_vh.removeVehiclePart) {
    g_vh.removeVehiclePart(new_car, roof_spoiler_hash);
  }

  const bool replace_livery = (new_livery_part != 0);
  for (uint32_t p : saved_parts) {
    if (p == 0) continue;
    if (replace_livery && IsKnownLiveryPart(p, vid)) continue;
    g_vh.addVehiclePart(new_car, p);
  }
  if (replace_livery) {
    g_vh.addVehiclePart(new_car, new_livery_part);
  }
  if (g_vh.scriptWait) g_vh.scriptWait(50);

  const VhEntity me = GetPlayerPed();
  if (me.valid()) SetPedIntoVehicle(me, new_car, -1);
  if (was_already_clone) {
    SetVehicleAsNoLongerNeeded(src_car);
  }
  SetVehicleAsNoLongerNeeded(new_car);
  g_preview_clone = new_car;
  if (g_before_snapshot.valid && g_before_snapshot.model_key == model_key) {
    g_before_snapshot.vehicle = new_car;
  }
  if (out_clone) *out_clone = new_car;
  return true;
}

void RemoveWhiteRoofSpoilerFromCar(VhEntity car) {
  if (!g_report.config.allow_part_edits) {
    SetDrawerStatus("Safe Mode ON: part edits blocked to protect savedata (use Vice Auto Customs).", false);
    NotifyAndLog("Blocked part edit (allow_part_edits=false) to protect savedata.");
    return;
  }
  if (!car.valid()) {
    SetDrawerStatus("Sit inside Elegy first to remove roof spoiler.", true);
    return;
  }
  if (!g_vh.removeVehiclePart) return;
  const uint32_t roof_spoiler_hash = vitasha::Joaat32("elegy_roof_spoiler_histr_01");
  const BOOL ok = g_vh.removeVehiclePart(car, roof_spoiler_hash);
  if (ok) {
    SetDrawerStatus("Removed preset white roof spoiler (elegy_roof_spoiler_histr_01).", false);
    NotifyAndLog("Removed white roof spoiler!");
  } else {
    SetDrawerStatus("No white roof spoiler (0x" + std::to_string(roof_spoiler_hash) + ") active on car.", false);
  }
}

bool BuildApplyRequest(std::size_t pkg_idx, VhEntity car, bool pick_cold_part, bool respawn_refresh,
                       SwapJobRequest* out, std::string* err_out) {
  if (pkg_idx >= g_report.valid_entries.size() || !out) return false;
  const auto& entry = g_report.valid_entries[pkg_idx];
  if (entry.diffuse_png_path.empty()) {
    if (err_out) *err_out = "Package has no .png diffuse texture for textureReplace.";
    return false;
  }

  std::string eff_vid = entry.vehicle_id;
  std::string active_vid;
  if (car.valid()) {
    active_vid = vitasha::IdentifyVehicleIdByModelKey(GetEntityModelKey64(car));
    if (!active_vid.empty() && (eff_vid.empty() || eff_vid == "custom")) {
      eff_vid = active_vid;
    }
  }
  if (pick_cold_part && !car.valid()) {
    if (err_out) {
      *err_out = "Sit inside " + (eff_vid.empty() ? "vehicle" : eff_vid) + " first! (Protects stock VRAM).";
    }
    return false;
  }
  const bool car_matches_pkg = !car.valid() || active_vid.empty() || eff_vid.empty() || eff_vid == "custom" ||
                               active_vid == eff_vid;
  if (pick_cold_part && !car_matches_pkg) {
    if (err_out) {
      *err_out = "Enter a " + eff_vid + " first (currently in " + active_vid + ").";
    }
    return false;
  }

  std::string target_hash = entry.target_hash;
  std::string target_store = vitasha::NormalizeVehicleStorePath(entry.target_store, target_hash);
  std::string slot_label = entry.livery_slot;
  if (slot_label.empty()) slot_label = target_hash;

  std::string mask_hash = entry.mask_hash;
  std::string mask_store = entry.mask_store;
  std::filesystem::path mask_file_path = entry.mask_png_path;
  if (mask_file_path.empty()) mask_file_path = entry.auto_mask_png_path;

  uint32_t auto_matched_part = 0;
  std::string equipped_diff_hash;
  uint32_t preview_clone_part_id = 0;

  // Read-only inspection of vehicle parts currently equipped on car (all 256+ parts).
  if (car.valid() && car_matches_pkg && g_vh.getVehicleParts) {
    vitasha::PartTextureBinding binding;
    for (uint32_t p : GetAllVehicleParts(car)) {
      if (p != 0 && vitasha::ResolvePartTextureBinding(g_report.vitasha_root, p, &binding) &&
          !binding.diff_hash.empty()) {
        auto_matched_part = p;
        equipped_diff_hash = binding.diff_hash;
        if (!pick_cold_part) {
          const bool can_mask = binding.mask_hash.empty() || !mask_file_path.empty();
          if (binding.diff_hash == target_hash && binding.mask_hash.empty()) {
            mask_hash.clear();
            mask_store.clear();
            slot_label = "car:" + binding.diff_hash.substr(0, 8);
          } else if (can_mask) {
            target_hash = binding.diff_hash;
            target_store = vitasha::NormalizeVehicleStorePath("", binding.diff_hash);
            mask_hash = binding.mask_hash;
            mask_store = !mask_hash.empty() ? vitasha::NormalizeVehicleStorePath("", mask_hash) : std::string();
            slot_label = "car:" + binding.diff_hash.substr(0, 8);
          }
        }
        break;
      }
    }
  }

  // Hybrid Cold Part Switching: always target an uncached livery part + hash when inside a matching car
  // so both live in-place sandbox edits and clones bypass GTA VI's ~60s VRAM texture cache cleanly.
  if (pick_cold_part && car.valid() && car_matches_pkg && !eff_vid.empty()) {
    vitasha::PartTextureBinding cold;
    if (vitasha::FindColdPreviewPart(g_report.vitasha_root, eff_vid, auto_matched_part, equipped_diff_hash,
                                     g_last_cold_clone_part, !mask_file_path.empty(), &cold, g_hot_diff_hashes)) {
      target_hash = cold.diff_hash;
      target_store = vitasha::NormalizeVehicleStorePath("", cold.diff_hash);
      mask_hash = cold.mask_hash;
      mask_store = !mask_hash.empty() ? vitasha::NormalizeVehicleStorePath("", mask_hash) : std::string();
      slot_label = "cold:" + cold.diff_hash.substr(0, 8);
      preview_clone_part_id = cold.part_id;
      char pbuf[16];
      std::snprintf(pbuf, sizeof(pbuf), "0x%08X", cold.part_id);
      LogLine(std::string("Targeting cold slot ") + pbuf + " -> " + target_hash +
              " (avoiding equipped + cached VRAM hashes).");
    } else if (auto_matched_part != 0) {
      target_hash = equipped_diff_hash;
      target_store = vitasha::NormalizeVehicleStorePath("", equipped_diff_hash);
      slot_label = "car:" + equipped_diff_hash.substr(0, 8);
    }
  }
  if (preview_clone_part_id == 0 && auto_matched_part == 0 && car_matches_pkg) {
    preview_clone_part_id = vitasha::FindPreferredPartForHash(g_report.vitasha_root, eff_vid, target_hash);
  }

  uint32_t part_id = 0;
  if (g_report.config.allow_part_edits && !entry.part_id_hex.empty()) {
    vitasha::ParseHexUInt32(entry.part_id_hex, &part_id);
  }

  uint64_t diff_key64 = 0;
  if (target_hash.empty() || !vitasha::ParseHexUInt64(target_hash, &diff_key64) || diff_key64 == 0) {
    if (err_out) *err_out = "Package missing 16-hex target_hash in mod_manifest.json.";
    return false;
  }

  if (mask_hash.empty() && !mask_file_path.empty()) {
    mask_hash = vitasha::ResolveMaskHashForDiffHash(g_report.vitasha_root, target_hash);
    if (!mask_hash.empty()) {
      mask_store = vitasha::NormalizeVehicleStorePath("", mask_hash);
    }
  }

  uint64_t mask_key64 = 0;
  if (!mask_hash.empty() && !mask_file_path.empty()) {
    vitasha::ParseHexUInt64(mask_hash, &mask_key64);
  }

  out->pkg_index = pkg_idx;
  out->package_dir = entry.package_dir;
  out->display_name = entry.display_name;
  out->vehicle_id = eff_vid;
  out->target_hash_hex = target_hash;
  out->mask_hash_hex = mask_hash;
  out->slot_label = slot_label;
  out->part_id = part_id;
  out->store_path = target_store;
  out->diff_key64 = diff_key64;
  out->diff_png_utf8 = entry.diffuse_png_path.u8string();
  out->mask_store_path =
      mask_key64 != 0 ? vitasha::NormalizeVehicleStorePath(mask_store, mask_hash) : std::string();
  out->mask_key64 = mask_key64;
  out->mask_png_utf8 = mask_key64 != 0 ? mask_file_path.u8string() : std::string();
  out->vehicle = car;
  out->auto_matched_part = auto_matched_part;
  out->preview_clone_part_id = preview_clone_part_id;
  out->car_matches_pkg = car_matches_pkg;
  out->respawn_refresh = respawn_refresh;
  out->is_revert = false;
  return true;
}

void SetWorkerStatus(const std::string& msg) {
  std::lock_guard<std::mutex> lk(g_worker_mutex);
  g_worker_status_text = msg;
  g_worker_status_dirty = true;
}

std::string SwapStoreKey(const std::string& store_path) {
  const size_t sep = store_path.find_last_of("\\/");
  std::string name = (sep == std::string::npos) ? store_path : store_path.substr(sep + 1);
  for (char& c : name) {
    c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
  }
  return name;
}

void RemoveSwapIds(const std::vector<int>& ids) {
  if (!g_vh.textureSwapRemove) return;
  for (int id : ids) {
    if (id > 0) g_vh.textureSwapRemove(id);
  }
}

int SumSwapReads(const std::vector<int>& ids) {
  if (!g_vh.textureSwapReads) return 0;
  int total = 0;
  for (int id : ids) {
    if (id > 0) total += g_vh.textureSwapReads(id);
  }
  return total;
}

std::string FormatHex16Lower(uint64_t val) {
  char buf[20];
  std::snprintf(buf, sizeof(buf), "%016llx", static_cast<unsigned long long>(val));
  return std::string(buf);
}

bool ReadBinaryFileBytes(const std::filesystem::path& path, std::vector<uint8_t>* out) {
  std::ifstream ifs(path, std::ios::binary | std::ios::ate);
  if (!ifs.is_open()) return false;
  const std::streamoff end_pos = ifs.tellg();
  if (end_pos <= 0) return false;
  out->resize(static_cast<size_t>(end_pos));
  ifs.seekg(0, std::ios::beg);
  return ifs.read(reinterpret_cast<char*>(out->data()), end_pos).good();
}

std::string TrimWhitespaceAndQuotes(std::string s) {
  auto is_trim = [](unsigned char c) { return c == ' ' || c == '\t' || c == '\r' || c == '\n' || c == '"'; };
  while (!s.empty() && is_trim(static_cast<unsigned char>(s.front()))) s.erase(s.begin());
  while (!s.empty() && is_trim(static_cast<unsigned char>(s.back()))) s.pop_back();
  return s;
}

bool ResolveRpfPathsFromViceHook(std::filesystem::path* out_vicerpf, std::filesystem::path* out_game_dir) {
  if (!g_vh.rpfModInfo) return false;
  char info_buf[4096] = {};
  const int n = g_vh.rpfModInfo(info_buf, static_cast<int>(sizeof(info_buf)));
  if (n <= 0) return false;

  std::vector<std::string> lines;
  std::string cur;
  for (int i = 0; i < n && info_buf[i] != '\0'; ++i) {
    if (info_buf[i] == '\n') {
      std::string trimmed = TrimWhitespaceAndQuotes(cur);
      if (!trimmed.empty()) lines.push_back(std::move(trimmed));
      cur.clear();
    } else {
      cur.push_back(info_buf[i]);
    }
  }
  std::string tail = TrimWhitespaceAndQuotes(cur);
  if (!tail.empty()) lines.push_back(std::move(tail));
  if (lines.size() < 2) return false;

  std::error_code ec;
  std::filesystem::path exe_p = std::filesystem::u8path(lines[0]);
  std::filesystem::path game_p = std::filesystem::u8path(lines[1]);
  if (!std::filesystem::is_regular_file(exe_p, ec) || !std::filesystem::is_directory(game_p, ec)) {
    return false;
  }
  *out_vicerpf = std::move(exe_p);
  *out_game_dir = std::move(game_p);
  return true;
}

bool EncodeChunksViaVicerpf(const std::filesystem::path& pkg_dir,
                            const std::string& store_path,
                            const std::string& key_hex16,
                            const std::filesystem::path& png_path) {
  std::filesystem::path vicerpf_exe;
  std::filesystem::path game_dir;
  if (!ResolveRpfPathsFromViceHook(&vicerpf_exe, &game_dir)) return false;

  std::error_code ec;
  std::vector<std::filesystem::path> candidate_stores;
  auto push_store = [&](std::filesystem::path p) {
    p.make_preferred();
    if (!std::filesystem::is_regular_file(p, ec)) return;
    std::string key_cmp = p.filename().string();
    for (char& c : key_cmp) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    for (const auto& existing : candidate_stores) {
      std::string ex = existing.filename().string();
      for (char& c : ex) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
      if (ex == key_cmp) return;
    }
    candidate_stores.push_back(std::move(p));
  };

  if (!store_path.empty()) {
    push_store(game_dir / std::filesystem::u8path(store_path));
  }
  const std::filesystem::path veh_dir = game_dir / "data" / "ttdb" / "vehicles";
  if (std::filesystem::is_directory(veh_dir, ec)) {
    std::vector<std::filesystem::path> loose_files;
    std::vector<std::filesystem::path> base_files;
    for (const auto& de : std::filesystem::directory_iterator(veh_dir, ec)) {
      if (!de.is_regular_file(ec)) continue;
      std::string fn = de.path().filename().string();
      std::string low = fn;
      for (char& c : low) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
      if (low.rfind("ttdb_vehicles", 0) == 0 && low.size() > 5 &&
          low.compare(low.size() - 5, 5, ".ttpf") == 0) {
        if (low.find("_loose_") != std::string::npos) {
          loose_files.push_back(de.path());
        } else {
          base_files.push_back(de.path());
        }
      }
    }
    std::sort(loose_files.begin(), loose_files.end());
    std::sort(base_files.begin(), base_files.end());
    for (const auto& p : loose_files) push_store(p);
    for (const auto& p : base_files) push_store(p);
  }
  if (candidate_stores.empty()) return false;

  std::string lower_key = key_hex16;
  for (char& c : lower_key) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));

  const std::filesystem::path cache_root = pkg_dir / ".chunk_cache";
  const std::filesystem::path tmp_dir = cache_root / (lower_key + ".tmp");
  const std::filesystem::path final_dir = cache_root / lower_key;

  for (const auto& store_full : candidate_stores) {
    if (!g_running.load()) return false;
    std::filesystem::remove_all(tmp_dir, ec);
    std::filesystem::create_directories(tmp_dir, ec);
    if (ec) return false;

    const std::wstring cmd_w = L"\"" + vicerpf_exe.wstring() + L"\" texture encode --store \"" +
                               store_full.wstring() + L"\" --key " + std::filesystem::u8path(lower_key).wstring() +
                               L" --out \"" + tmp_dir.wstring() + L"\" \"" + png_path.wstring() + L"\"";
    std::vector<wchar_t> cmd_buf(cmd_w.begin(), cmd_w.end());
    cmd_buf.push_back(L'\0');

    STARTUPINFOW si{};
    si.cb = sizeof(si);
    si.dwFlags = STARTF_USESHOWWINDOW;
    si.wShowWindow = SW_HIDE;
    PROCESS_INFORMATION pi{};
    const std::wstring cwd_w = game_dir.wstring();
    if (!CreateProcessW(vicerpf_exe.c_str(), cmd_buf.data(), nullptr, nullptr, FALSE, CREATE_NO_WINDOW, nullptr,
                        cwd_w.c_str(), &si, &pi)) {
      continue;
    }

    DWORD exit_code = 1;
    bool finished = false;
    const ULONGLONG deadline = GetTickCount64() + 180000ULL;
    while (GetTickCount64() < deadline) {
      const DWORD wait_rc = WaitForSingleObject(pi.hProcess, 200);
      if (wait_rc == WAIT_OBJECT_0) {
        GetExitCodeProcess(pi.hProcess, &exit_code);
        finished = true;
        break;
      }
      if (!g_running.load()) {
        break;
      }
    }
    if (!finished) {
      TerminateProcess(pi.hProcess, 1);
    }
    CloseHandle(pi.hProcess);
    CloseHandle(pi.hThread);

    if (finished && exit_code == 0 && std::filesystem::is_regular_file(tmp_dir / "chunks.json", ec)) {
      std::filesystem::remove_all(final_dir, ec);
      std::filesystem::rename(tmp_dir, final_dir, ec);
      if (ec) {
        std::filesystem::remove_all(tmp_dir, ec);
        return false;
      }
      return vitasha::WriteChunkCacheSignature(pkg_dir, lower_key, png_path);
    }
    std::filesystem::remove_all(tmp_dir, ec);
  }
  return false;
}

bool SwapPrebakedCache(const vitasha::PrebakedTextureCache& cache,
                       std::vector<int>* out_ids,
                       std::string* out_err) {
  if (!g_vh.textureSwapAdd) return false;
  out_ids->clear();
  for (const auto& chunk : cache.chunks) {
    std::vector<uint8_t> bytes;
    if (!ReadBinaryFileBytes(std::filesystem::u8path(chunk.bin_path_utf8), &bytes)) {
      RemoveSwapIds(*out_ids);
      out_ids->clear();
      if (out_err) *out_err = "Failed reading cached .bin: " + chunk.bin_path_utf8;
      return false;
    }
    const int id = g_vh.textureSwapAdd(cache.store_filename.c_str(), chunk.offset, chunk.stored_size, chunk.size,
                                       bytes.data());
    if (id <= 0) {
      RemoveSwapIds(*out_ids);
      out_ids->clear();
      if (out_err) *out_err = "textureSwapAdd returned 0 for " + cache.store_filename;
      return false;
    }
    out_ids->push_back(id);
  }
  return !out_ids->empty();
}

bool ApplyTextureFastOrFallback(const std::filesystem::path& pkg_dir,
                                const std::string& store_path,
                                uint64_t key64,
                                const std::string& key_hex16,
                                const std::string& png_utf8,
                                const std::string& status_label,
                                bool allow_auto_prebake,
                                std::vector<int>* out_ids,
                                std::string* out_mode,
                                std::string* out_err) {
  out_ids->clear();
  const SwapKey sk{SwapStoreKey(store_path), key64};
  auto prev_it = g_swap_by_key.find(sk);
  if (prev_it != g_swap_by_key.end()) {
    RemoveSwapIds(prev_it->second);
    g_swap_by_key.erase(prev_it);
  }

  const std::string eff_key = !key_hex16.empty() ? key_hex16 : FormatHex16Lower(key64);
  const std::filesystem::path png_path = std::filesystem::u8path(png_utf8);

  if (g_vh.textureSwapAdd && !pkg_dir.empty() && !eff_key.empty()) {
    vitasha::PrebakedTextureCache cache;
    std::string cache_err;
    if (vitasha::LoadChunkCacheForKey(pkg_dir, eff_key, png_path, &cache, &cache_err)) {
      if (SwapPrebakedCache(cache, out_ids, &cache_err)) {
        g_swap_by_key[sk] = *out_ids;
        if (out_mode) *out_mode = "cache";
        return true;
      }
      LogLine("[ChunkCache] Swap failed (" + cache_err + "); falling back to textureReplace.");
    } else if (allow_auto_prebake && g_running.load()) {
      SetWorkerStatus(status_label + ": Pre-baking 1x chunk cache (next Apply ~5ms)...");
      LogLine("[ChunkCache] Miss for " + eff_key + " (" + cache_err + "); pre-baking once via vicerpf...");
      if (EncodeChunksViaVicerpf(pkg_dir, store_path, eff_key, png_path)) {
        if (vitasha::LoadChunkCacheForKey(pkg_dir, eff_key, png_path, &cache, &cache_err) &&
            SwapPrebakedCache(cache, out_ids, &cache_err)) {
          g_swap_by_key[sk] = *out_ids;
          if (out_mode) *out_mode = "prebaked";
          return true;
        }
      }
    }
  }

  if (!g_vh.textureReplace) {
    if (out_err) *out_err = "Neither textureSwapAdd cache nor textureReplace is available.";
    return false;
  }

  const int raw_id = g_vh.textureReplace(store_path.c_str(), key64, png_utf8.c_str());
  if (raw_id <= 0) {
    if (out_err) {
      *out_err = "textureReplace returned 0 for " + store_path + " (check PNG dimensions & ViceHook.log).";
    }
    return false;
  }
  out_ids->push_back(raw_id);
  g_swap_by_key[sk] = *out_ids;
  if (out_mode) *out_mode = "raw";
  return true;
}

void EnqueueSwapJob(SwapJobRequest req) {
  {
    std::lock_guard<std::mutex> lk(g_worker_mutex);
    g_pending_requests.push_back(std::move(req));
    g_worker_busy = true;
  }
  g_worker_cv.notify_one();
}

void SwapWorkerLoop() {
  for (;;) {
    SwapJobRequest req;
    {
      std::unique_lock<std::mutex> lk(g_worker_mutex);
      g_worker_cv.wait(lk, [] { return g_worker_stop || !g_pending_requests.empty(); });
      if (g_worker_stop && g_pending_requests.empty()) return;
      req = std::move(g_pending_requests.front());
      g_pending_requests.pop_front();
    }

    SwapJobResult res;
    res.req = req;
    if (req.is_revert) {
      for (const auto& kv : g_swap_by_key) {
        RemoveSwapIds(kv.second);
      }
      g_swap_by_key.clear();
      res.ok = true;
      res.message = "Reverted active RAM texture swaps.";
    } else if (!g_vh.textureReplace && !g_vh.textureSwapAdd) {
      res.ok = false;
      res.message = "ViceHook texture swap exports unavailable (needs ViceHook >= 0.25.0).";
    } else {
      SetWorkerStatus("Applying 1/2: Diffuse (" + req.target_hash_hex + ")...");
      std::string diff_mode;
      std::string diff_err;
      if (!ApplyTextureFastOrFallback(req.package_dir, req.store_path, req.diff_key64, req.target_hash_hex,
                                      req.diff_png_utf8, "Step 1/2 Diffuse", true, &res.diff_swap_ids, &diff_mode,
                                      &diff_err)) {
        res.ok = false;
        res.message = diff_err;
      } else {
        std::string mask_mode;
        if (req.mask_key64 != 0 && !req.mask_png_utf8.empty()) {
          SetWorkerStatus("Applying 2/2: Livery Mask (" +
                          (!req.mask_hash_hex.empty() ? req.mask_hash_hex : FormatHex16Lower(req.mask_key64)) +
                          ")...");
          std::string mask_err;
          ApplyTextureFastOrFallback(req.package_dir, req.mask_store_path, req.mask_key64, req.mask_hash_hex,
                                     req.mask_png_utf8, "Step 2/2 Mask (BC7)", true, &res.mask_swap_ids, &mask_mode,
                                     &mask_err);
          if (!mask_err.empty()) {
            LogLine("[WARN] Mask swap failed: " + mask_err);
          }
        }
        res.ok = true;
        res.message = "Loaded in RAM [" + diff_mode +
                      (mask_mode.empty() ? "" : "+" + mask_mode) + "] -> " + req.target_hash_hex;
      }
    }

    {
      std::lock_guard<std::mutex> lk(g_worker_mutex);
      g_completed_results.push_back(std::move(res));
      g_worker_busy = !g_pending_requests.empty();
    }
  }
}

void ApplyResultOnScriptThread(const SwapJobResult& res) {
  if (res.req.is_revert) {
    g_pinned_applied_in_session = true;
    VhEntity car = GetCurrentPlayerVehicle();
    if (!car.valid()) car = res.req.vehicle;
    std::string status_msg = res.message;
    bool is_sandbox = IsSandboxVehicle(car);
    VhEntity revert_car = car;

    // Prioritize our active Save-Locked Story Car or Sandbox Clone even if user stepped outside on foot.
    if (g_story_save_locked && g_locked_story_car.valid() && DoesEntityExist(g_locked_story_car)) {
      revert_car = g_locked_story_car;
      is_sandbox = IsSandboxVehicle(revert_car);
    } else if ((!revert_car.valid() || !is_sandbox) && g_preview_clone.valid() && DoesEntityExist(g_preview_clone)) {
      revert_car = g_preview_clone;
      is_sandbox = true;
    }

    const bool can_revert_parts =
        revert_car.valid() && DoesEntityExist(revert_car) &&
        (is_sandbox || g_story_save_locked || g_report.config.allow_part_edits) &&
        (g_has_active_binding || g_last_applied_part != 0 || IsCurrentPreviewClone(revert_car) ||
         (g_before_snapshot.valid && g_before_snapshot.vehicle.a == revert_car.a &&
          g_before_snapshot.vehicle.b == revert_car.b));

    if (can_revert_parts) {
      const uint64_t mk = GetEntityModelKey64(revert_car);
      const std::string detected_vid = vitasha::IdentifyVehicleIdByModelKey(mk);
      const std::string vid = !detected_vid.empty() ? detected_vid : res.req.vehicle_id;
      LogVehiclePartsState(revert_car, vid, "revert-before");
      const bool stripped_revert = StripExistingLiveryParts(revert_car, vid);

      WaitCompSwapIdle(revert_car, 1500, "revert-after-strip");
      if (stripped_revert) WaitFramesWithSaveLock(2);
      if (g_before_snapshot.valid && g_before_snapshot.model_key == mk && !g_before_snapshot.livery_parts.empty() &&
          g_vh.addVehiclePart) {
        int restored = 0;
        for (uint32_t orig_part : g_before_snapshot.livery_parts) {
          if (g_vh.addVehiclePart(revert_car, orig_part)) {
            ForceSyncVehiclePartAppearance(revert_car, true, "revert-restore");
            restored++;
            WaitCompSwapIdle(revert_car, 1500, "revert-after-restore");
          }
        }
        LogVehiclePartsState(revert_car, vid, "revert-after");
        char buf[112];
        std::snprintf(buf, sizeof(buf), "Reverted to original livery (%d part: 0x%08X · Save-Lock OFF).", restored,
                      g_before_snapshot.livery_parts[0]);
        status_msg = buf;
      } else {
        LogVehiclePartsState(revert_car, vid, "revert-after");
        status_msg = is_sandbox ? "Reverted car to clean paint (Save-Safe)."
                                : "Reverted Story car to clean paint (Save-Lock OFF).";
      }
      RestoreTempUnlockedSlotLocks(revert_car);
    } else {
      status_msg = "Reverted active RAM texture swaps (Save-Safe).";
    }
    ReleaseStorySaveLockAndDrop();
    g_has_active_binding = false;
    g_last_applied_part = 0;
    SetDrawerStatus(status_msg, false);
    NotifyAndLog(status_msg);
    return;
  }

  if (!res.ok) {
    SetDrawerStatus(res.message, true);
    NotifyAndLog(res.message);
    return;
  }

  MarkDiffHashHot(res.req.target_hash_hex);
  g_active_binding = ActivePackageBinding{
      res.req.pkg_index, res.req.part_id, res.diff_swap_ids, res.mask_swap_ids,
      res.req.store_path, res.req.diff_key64, res.req.slot_label,
  };
  g_has_active_binding = true;

  VhEntity car = GetCurrentPlayerVehicle();
  if (!car.valid()) car = res.req.vehicle;

  if (!car.valid()) {
    const std::string arm_msg =
        "Armed (" + res.req.target_hash_hex + ") in RAM! Sit in " +
        (res.req.vehicle_id.empty() ? "car" : res.req.vehicle_id) + " & press Apply.";
    SetDrawerStatus(arm_msg, false);
    NotifyAndLog("RAM Active: " + res.req.display_name + " (" + res.req.target_hash_hex + ")");
    return;
  }

  if (!res.req.car_matches_pkg) {
    const std::string mismatch_msg =
        "Armed " + res.req.vehicle_id + " in RAM; sit in " + res.req.vehicle_id + " & press Apply.";
    SetDrawerStatus(mismatch_msg, false);
    NotifyAndLog(mismatch_msg);
    return;
  }

  const uint32_t desired_part = (res.req.part_id != 0) ? res.req.part_id : res.req.preview_clone_part_id;
  const bool is_sandbox = IsSandboxVehicle(car);

  if (res.req.respawn_refresh && (desired_part != 0 || res.req.respawn_refresh)) {
    VhEntity new_car{};
    if (SpawnSandboxClone(car, res.req.vehicle_id, desired_part, &new_car)) {
      g_last_applied_part = desired_part;
      if (res.req.preview_clone_part_id != 0) g_last_cold_clone_part = res.req.preview_clone_part_id;
      const std::string clone_msg =
          "Sandbox Clone Live (" + res.req.slot_label + " · real car & save safe): " + res.req.display_name;
      SetDrawerStatus(clone_msg, false);
      NotifyAndLog(clone_msg);
      return;
    }
  }

  if (desired_part != 0 && g_vh.addVehiclePart) {
    CaptureBeforeSnapshotIfNeeded(car, res.req.vehicle_id);
    if (!is_sandbox) {
      WaitIfAutosaveBusyMs(1500);
      g_story_save_locked = true;
      g_locked_story_car = car;
      RefreshStorySaveLockTick();
    }
    const bool same_part_reapply = (g_last_applied_part == desired_part) || VehicleHasPart(car, desired_part);
    LogVehiclePartsState(car, res.req.vehicle_id, "apply-before");
    const bool stripped = StripExistingLiveryParts(car, res.req.vehicle_id, desired_part);
    const DWORD strip_wait_ms = WaitCompSwapIdle(car, 1500, "apply-after-strip");
    LogVehiclePartsState(car, res.req.vehicle_id, "apply-after-strip");
    if (same_part_reapply) {
      // Allow DX12 / strStreaming deferred release queue (~10 frames) to evict old TXD before re-adding
      WaitFramesWithSaveLock(10);
    } else if (stripped) {
      WaitFramesWithSaveLock(2);
    }
    // Temporarily clear any kit slot-lock bit in [comp+3D0h] so sync_parts -> commitPart
    // accepts custom Mod Shop slots (e.g. 0x46268FEE) on Story cars in RAM; restored on Revert.
    EnsureTempPartSlotUnlocked(car, desired_part, true);
    const BOOL added = g_vh.addVehiclePart(car, desired_part);
    if (added) {
      EnsureTempPartSlotUnlocked(car, desired_part, false);
      ForceSyncVehiclePartAppearance(car, true, "apply-add");
      const DWORD add_wait_ms = WaitCompSwapIdle(car, 1500, "apply-after-add");
      const int swap_reads = WaitForSwapReadsAfterPartAdd(res.diff_swap_ids, 900);
      LogVehiclePartsState(car, res.req.vehicle_id, "apply-after-add");
      g_last_applied_part = desired_part;
      if (res.req.preview_clone_part_id != 0) g_last_cold_clone_part = res.req.preview_clone_part_id;
      char dbg[160];
      std::snprintf(dbg, sizeof(dbg),
                    "In-Place addVehiclePart=0x%08X stripWait=%ums addWait=%ums reads=%d samePart=%d",
                    desired_part, static_cast<unsigned>(strip_wait_ms),
                    static_cast<unsigned>(add_wait_ms), swap_reads, same_part_reapply ? 1 : 0);
      LogLine(dbg);
      const std::string live_msg =
          is_sandbox ? ("In-Place Live (" + res.req.slot_label + " · Save-Safe): " + res.req.display_name)
                     : ("In-Place Active (" + res.req.slot_label + " · Save-Lock ON, Revert to Save): " +
                        res.req.display_name);
      SetDrawerStatus(live_msg, false);
      NotifyAndLog(live_msg);
      return;
    }
  }

  const std::string fallback_msg =
      "RAM Armed (" + res.req.target_hash_hex + ") · no cold Mod Shop part found (press R/X to Clone).";
  SetDrawerStatus(fallback_msg, false);
  NotifyAndLog("RAM Active: " + res.req.display_name + " (" + res.req.target_hash_hex + ")");
}

void TriggerApplySelected(bool respawn_refresh) {
  if (g_report.valid_entries.empty()) {
    SetDrawerStatus("No packages found in VODKA/VITASHA/", true);
    return;
  }
  {
    std::lock_guard<std::mutex> lk(g_worker_mutex);
    if (g_worker_busy) {
      SetDrawerStatus("Encoding previous PNG... wait 1s", false);
      return;
    }
  }
  VhEntity car = GetCurrentPlayerVehicle();
  if (!car.valid() && g_story_save_locked && g_locked_story_car.valid() && DoesEntityExist(g_locked_story_car)) {
    car = g_locked_story_car;
  }
  const bool pick_cold = respawn_refresh || car.valid();
  SwapJobRequest req;
  std::string err;
  if (!BuildApplyRequest(static_cast<std::size_t>(g_selected_idx), car, pick_cold, respawn_refresh, &req, &err)) {
    SetDrawerStatus(err, true);
    NotifyAndLog(err);
    return;
  }
  SetDrawerStatus("Applying " + req.target_hash_hex + " (chunk cache / RAM)...", false);
  EnqueueSwapJob(std::move(req));
}

void TriggerRevertAll() {
  SwapJobRequest req;
  req.is_revert = true;
  const VhEntity car = GetCurrentPlayerVehicle();
  if (car.valid()) {
    req.vehicle_id = vitasha::IdentifyVehicleIdByModelKey(GetEntityModelKey64(car));
  }
  EnqueueSwapJob(std::move(req));
}

void SetDrawerOpen(bool open) {
  if (g_drawer_open == open) return;
  g_drawer_open = open;
  if (open) {
    if (g_vh.inputOwnerPush && g_input_owner_id == 0) {
      g_input_owner_id =
          g_vh.inputOwnerPush(g_module, "VITASHA Livery Studio", VH_BLOCK_KEYBOARD | VH_BLOCK_PAD_NAV | VH_BLOCK_MOUSE);
    }
    if (!g_report.valid_entries.empty()) {
      EnsureThumbnailLoaded(static_cast<std::size_t>(g_selected_idx));
    }
    g_has_mouse_wheel_init = false;
  } else {
    if (g_vh.inputOwnerPop && g_input_owner_id > 0) {
      g_vh.inputOwnerPop(g_input_owner_id);
    }
    g_input_owner_id = 0;
    g_pad.prev_nav_dir = 0;
  }
}

std::string ActivePadComboLabel() {
  if (!g_pad_combo.enabled) return "";
  return (g_pad.pad_kind == VH_PAD_PLAYSTATION) ? g_pad_combo.label_ps : g_pad_combo.label_xbox;
}

void ReleaseInputClaims() {
  if (g_vh.inputRelease) {
    if (g_key_claim_id > 0) g_vh.inputRelease(g_key_claim_id);
    if (g_pad_claim_id > 0) g_vh.inputRelease(g_pad_claim_id);
  }
  g_key_claim_id = 0;
  g_pad_claim_id = 0;
}

void RegisterInputClaims() {
  ReleaseInputClaims();
  if (!g_vh.inputClaim) return;
  if (g_toggle_vk > 0) {
    const int keys[1] = {g_toggle_vk};
    g_key_claim_id = g_vh.inputClaim(g_module, "VITASHA", keys, 1, "Open / close Livery Studio");
  }
  if (g_pad_combo.enabled && g_pad_combo.trigger_vk > 0) {
    if (g_pad_combo.modifier_vk > 0) {
      const int pad_keys[2] = {g_pad_combo.modifier_vk, g_pad_combo.trigger_vk};
      g_pad_claim_id = g_vh.inputClaim(g_module, "VITASHA", pad_keys, 2, "Open / close Livery Studio (Pad)");
    } else {
      const int pad_keys[1] = {g_pad_combo.trigger_vk};
      g_pad_claim_id = g_vh.inputClaim(g_module, "VITASHA", pad_keys, 1, "Open / close Livery Studio (Pad)");
    }
  }
}

uint32_t ExtractPadMask(const VhPad& pad) {
  uint32_t mask = static_cast<uint32_t>(pad.buttons);
  if (pad.leftTrigger > 140) mask |= vitasha::kPadLeftTrigger;
  if (pad.rightTrigger > 140) mask |= vitasha::kPadRightTrigger;
  return mask;
}

void PollGamepadInput(bool* out_has_pad) {
  if (out_has_pad) *out_has_pad = false;
  if (!g_vh.getPadState) {
    g_pad.has_pad = false;
    g_pad.prev_mask = 0;
    g_pad.prev_nav_dir = 0;
    g_pad.suppress_until_release = false;
    return;
  }

  // Respect another top menu (e.g. ViceMenu / Kerosene) when our drawer is closed.
  if (!g_drawer_open && g_vh.inputOwnerTop) {
    char top_name[64] = {};
    if (g_vh.inputOwnerTop(top_name, sizeof(top_name)) > 0) {
      g_pad.prev_mask = 0;
      g_pad.prev_nav_dir = 0;
      g_pad.suppress_until_release = false;
      return;
    }
  }

  VhPad pad{};
  const BOOL connected = g_vh.getPadState(&pad);
  g_pad.has_pad = (connected != FALSE);
  if (out_has_pad) *out_has_pad = g_pad.has_pad;
  if (g_vh.getPadKind) {
    const int k = g_vh.getPadKind();
    if (k > 0) g_pad.pad_kind = k;
  }

  if (!g_pad.has_pad) {
    g_pad.prev_mask = 0;
    g_pad.prev_nav_dir = 0;
    g_pad.suppress_until_release = false;
    return;
  }

  const uint32_t mask = ExtractPadMask(pad);
  const uint32_t pressed = mask & ~g_pad.prev_mask;

  const uint32_t combo_bits = g_pad_combo.modifier_mask | g_pad_combo.trigger_mask;
  const bool combo_now = g_pad_combo.enabled && combo_bits != 0 && ((mask & combo_bits) == combo_bits);
  const bool combo_prev = g_pad_combo.enabled && combo_bits != 0 && ((g_pad.prev_mask & combo_bits) == combo_bits);

  if (g_vh.holdGamePad) {
    if (g_drawer_open) {
      g_vh.holdGamePad(g_module, "VITASHA Livery Studio", VH_PAD_DRAWER_HOLD_MASK);
    } else if (g_pad_combo.enabled && g_pad_combo.modifier_mask != 0) {
      // Only suppress the trigger button (D-Pad Down) while the shoulder modifier (RB) is held.
      // Never suppress RB/LB when D-Pad Down is tapped alone during normal gameplay.
      uint32_t hold = 0;
      if ((mask & g_pad_combo.modifier_mask) == g_pad_combo.modifier_mask) {
        hold |= g_pad_combo.trigger_mask;
      }
      hold &= ~vitasha::kPadStart;
      if (hold != 0) g_vh.holdGamePad(g_module, "VITASHA Livery Studio", hold);
    }
  }

  if (combo_now && !combo_prev) {
    const ULONGLONG now = GetTickCount64();
    if ((now - g_pad.last_toggle_ms) >= 250) {
      g_pad.last_toggle_ms = now;
      SetDrawerOpen(!g_drawer_open);
      g_pad.suppress_until_release = true;
      g_pad.prev_mask = mask;
      g_pad.prev_nav_dir = 0;
      return;
    }
  }

  if (g_pad.suppress_until_release) {
    if ((mask & combo_bits) == 0) {
      g_pad.suppress_until_release = false;
    }
    g_pad.prev_mask = mask;
    return;
  }

  if (!g_drawer_open) {
    g_pad.prev_mask = mask;
    g_pad.prev_nav_dir = 0;
    return;
  }

  if (pressed & vitasha::kPadB) {
    SetDrawerOpen(false);
    g_pad.prev_mask = mask;
    return;
  }
  if (pressed & vitasha::kPadRightShoulder) {
    RescanPackages();
    RegisterInputClaims();
    g_pad.prev_mask = mask;
    return;
  }
  if (pressed & vitasha::kPadY) {
    TriggerRevertAll();
    g_pad.prev_mask = mask;
    return;
  }
  if (pressed & vitasha::kPadLeftTrigger) {
    RemoveWhiteRoofSpoilerFromCar(GetCurrentPlayerVehicle());
    g_pad.prev_mask = mask;
    return;
  }
  if (pressed & vitasha::kPadRightTrigger) {
    TogglePinSelected();
    g_pad.prev_mask = mask;
    return;
  }
  if (pressed & (vitasha::kPadDpadLeft | vitasha::kPadDpadRight)) {
    ToggleFilterCurrentCar();
    g_pad.prev_mask = mask;
    return;
  }

  const int count = static_cast<int>(g_report.valid_entries.size());
  if (count > 0) {
    if (pressed & vitasha::kPadA) {
      TriggerApplySelected(false);
    } else if (pressed & vitasha::kPadX) {
      TriggerApplySelected(true);
    }
  }

  int nav_dir = 0;
  if ((mask & vitasha::kPadDpadUp) || pad.thumbLY > 18000) {
    nav_dir = -1;
  } else if ((mask & vitasha::kPadDpadDown) || pad.thumbLY < -18000) {
    nav_dir = +1;
  }

  if (nav_dir == 0) {
    g_pad.prev_nav_dir = 0;
  } else if (count > 0) {
    const ULONGLONG now = GetTickCount64();
    bool step = false;
    if (nav_dir != g_pad.prev_nav_dir) {
      step = true;
      g_pad.nav_hold_start = now;
      g_pad.nav_last_step = now;
    } else if ((now - g_pad.nav_hold_start) >= 320 && (now - g_pad.nav_last_step) >= 115) {
      step = true;
      g_pad.nav_last_step = now;
    }
    g_pad.prev_nav_dir = nav_dir;
    if (step) {
      StepVisibleSelection(nav_dir);
    }
  }

  g_pad.prev_mask = mask;
}

void OnKeyboard(DWORD key, WORD /*repeats*/, BYTE /*scanCode*/, BOOL /*isExtended*/, BOOL /*isWithAlt*/,
                BOOL wasDownBefore, BOOL isUpNow) {
  if (key >= 0xC3 && key <= 0xDA) return;  // VK_GAMEPAD_* handled cleanly via PollGamepadInput()
  if (isUpNow) return;
  const bool fresh = !wasDownBefore;
  const bool is_nav = (key == VK_UP || key == VK_DOWN || key == 'W' || key == 'S');
  if (!fresh && !(g_drawer_open && is_nav)) return;
  if (static_cast<int>(key) != g_toggle_vk && !g_drawer_open) return;
  std::lock_guard<std::mutex> lk(g_key_mutex);
  g_pressed_keys.push_back(key);
}

void HandleKeyAction(DWORD key) {
  const ULONGLONG now = GetTickCount64();
  const bool is_nav = (key == VK_UP || key == VK_DOWN || key == 'W' || key == 'S');
  if (!is_nav && key == g_last_action_vk && (now - g_last_action_tick) < 180) {
    return;
  }
  g_last_action_vk = key;
  g_last_action_tick = now;

  if (static_cast<int>(key) == g_toggle_vk) {
    SetDrawerOpen(!g_drawer_open);
    return;
  }
  if (!g_drawer_open) return;

  if (key == VK_ESCAPE || key == VK_BACK) {
    SetDrawerOpen(false);
    return;
  }
  if (key == VK_F5) {
    RescanPackages();
    RegisterInputClaims();
    return;
  }
  if (key == VK_DELETE || key == 'X') {
    TriggerRevertAll();
    return;
  }
  if (key == 'C') {
    RemoveWhiteRoofSpoilerFromCar(GetCurrentPlayerVehicle());
    return;
  }
  if (key == VK_LEFT || key == VK_RIGHT || key == VK_TAB) {
    ToggleFilterCurrentCar();
    return;
  }
  if (key == 'P') {
    TogglePinSelected();
    return;
  }
  const int count = static_cast<int>(g_report.valid_entries.size());
  if (count <= 0) return;

  if (key == VK_UP || key == 'W') {
    StepVisibleSelection(-1);
  } else if (key == VK_DOWN || key == 'S') {
    StepVisibleSelection(+1);
  } else if (key == VK_RETURN || key == VK_SPACE) {
    TriggerApplySelected(false);
  } else if (key == 'R') {
    TriggerApplySelected(true);
  }
}

void DrawButton(float x, float y, float w, float h, const char* label, uint32_t bg, uint32_t border,
                bool hovered) {
  const uint32_t fill = hovered ? 0x2563EBE6u : bg;
  if (g_vh.drawRect) g_vh.drawRect(x, y, w, h, fill);
  if (g_vh.drawLine) {
    g_vh.drawLine(x, y, x + w, y, 0.0018f, border);
    g_vh.drawLine(x, y + h, x + w, y + h, 0.0018f, border);
    g_vh.drawLine(x, y, x, y + h, 0.0012f, border);
    g_vh.drawLine(x + w, y, x + w, y + h, 0.0012f, border);
  }
  if (g_vh.drawTextFont) {
    g_vh.drawTextFont(label, x + w * 0.5f, y + h * 0.22f, 0.0155f, 0xF8FAFCFFu, 1, 2);
  }
}

bool PointInRect(float px, float py, float x, float y, float w, float h) {
  return px >= x && px <= (x + w) && py >= y && py <= (y + h);
}

void RenderF7Drawer() {
  if (!g_drawer_open || !g_vh.drawRect || !g_vh.drawTextFont) return;

  constexpr float px = 0.03f;
  constexpr float py = 0.08f;
  constexpr float pw = 0.52f;
  constexpr float ph = 0.72f;
  constexpr int kVisibleRows = 9;

  VhMouse mouse{};
  bool has_mouse = false;
  bool left_click = false;
  if (g_vh.getMouseState) {
    mouse.size = sizeof(VhMouse);
    has_mouse = g_vh.getMouseState(&mouse) != FALSE && mouse.inside != FALSE;
    const bool down_now = (mouse.buttons & 1u) != 0;
    const bool was_down = (g_last_mouse_buttons & 1u) != 0;
    left_click = has_mouse && down_now && !was_down;
    g_last_mouse_buttons = mouse.buttons;
    if (has_mouse) {
      if (!g_has_mouse_wheel_init) {
        g_last_mouse_wheel = mouse.wheel;
        g_has_mouse_wheel_init = true;
      } else if (mouse.wheel != g_last_mouse_wheel) {
        const int delta = (g_last_mouse_wheel - mouse.wheel) / 120;
        g_last_mouse_wheel = mouse.wheel;
        if (delta != 0) {
          StepVisibleSelection(delta);
        }
      }
    }
  }

  // Backdrop panel
  if (g_vh.drawGradient) {
    g_vh.drawGradient(px, py, pw, ph, 0x0B1020ECu, 0x111827F0u, 0, 0.0f, 0.0f);
  } else {
    g_vh.drawRect(px, py, pw, ph, 0x0F172AE8u);
  }
  if (g_vh.drawLine) {
    g_vh.drawLine(px, py, px + pw, py, 0.0025f, 0xEC4899FFu);
    g_vh.drawLine(px, py + ph, px + pw, py + ph, 0.0025f, 0x38BDF8FFu);
    g_vh.drawLine(px, py, px, py + ph, 0.0015f, 0x334155FFu);
    g_vh.drawLine(px + pw, py, px + pw, py + ph, 0.0015f, 0x334155FFu);
  }

  // Header
  g_vh.drawRect(px, py, pw, 0.055f, 0x1E293BE8u);
  const std::string pad_lbl = ActivePadComboLabel();
  std::string title =
      "VITASHA STUDIO  [" + g_report.config.toggle_key + (pad_lbl.empty() ? "" : " | " + pad_lbl) + "]";
  g_vh.drawTextFont(title.c_str(), px + 0.014f, py + 0.015f, 0.019f, 0xF8FAFCFFu, 0, 2);
  g_vh.drawTextFont("EXTERNAL RAM · 0 GB RPF", px + pw - 0.082f, py + 0.017f, 0.0135f, 0xF472B6FFu, 1, 2);

  // Close [X] button top-right
  const float close_x = px + pw - 0.032f;
  const float close_y = py + 0.011f;
  const bool hover_close = has_mouse && PointInRect(mouse.x, mouse.y, close_x, close_y, 0.024f, 0.032f);
  DrawButton(close_x, close_y, 0.024f, 0.032f, "X", 0x334155CCu, 0x64748BFFu, hover_close);
  if (left_click && hover_close) {
    SetDrawerOpen(false);
    return;
  }

  // Current vehicle bar + interactive car filter pill
  const VhEntity car = GetCurrentPlayerVehicle();
  std::string cur_vid;
  std::string veh_line = "Status: On Foot (RAM Swap Ready · Save-Safe)";
  uint32_t veh_color = 0x38BDF8FFu;
  if (car.valid()) {
    const uint64_t mk = GetEntityModelKey64(car);
    cur_vid = vitasha::IdentifyVehicleIdByModelKey(mk);
    const char* safe_mode_tag = IsCurrentPreviewClone(car) ? " (Sandbox Clone · Save-Safe)"
                                                           : (!IsEntityAMissionEntity(car) ? " (Transient Car · Save-Safe)"
                                                                                           : (g_story_save_locked ? " (Story · Save-Lock ON)"
                                                                                                                  : " (Story · In-Place Ready)"));
    if (!cur_vid.empty()) {
      veh_line = "Vehicle: " + cur_vid + safe_mode_tag;
      veh_color = 0x34D399FFu;
    } else {
      char buf[96];
      std::snprintf(buf, sizeof(buf), "Vehicle: 0x%016llX%s",
                    static_cast<unsigned long long>(mk), safe_mode_tag);
      veh_line = buf;
      veh_color = 0x34D399FFu;
    }
  }
  g_vh.drawTextFont(veh_line.c_str(), px + 0.014f, py + 0.064f, 0.0155f, veh_color, 0, 3);

  const float flt_w = 0.118f;
  const float flt_x = px + pw - flt_w - 0.014f;
  const float flt_y = py + 0.060f;
  const bool hover_flt = has_mouse && PointInRect(mouse.x, mouse.y, flt_x, flt_y, flt_w, 0.028f);
  const std::string flt_lbl =
      (g_filter_current_car && !cur_vid.empty()) ? ("Filter: " + cur_vid) : "Filter: All Cars";
  DrawButton(flt_x, flt_y, flt_w, 0.028f, flt_lbl.c_str(),
             g_filter_current_car ? 0x0284C7CCu : 0x1E293BCCu,
             g_filter_current_car ? 0x38BDF8FFu : 0x475569FFu, hover_flt);
  if (left_click && hover_flt) {
    ToggleFilterCurrentCar();
  }

  // Visible sorted/filtered package indices
  const std::vector<int> vis = GetVisiblePackageIndices(cur_vid);
  const int vis_total = static_cast<int>(vis.size());
  const int total = static_cast<int>(g_report.valid_entries.size());
  int vis_sel_pos = 0;
  if (vis_total > 0) {
    auto it = std::find(vis.begin(), vis.end(), g_selected_idx);
    if (it == vis.end()) {
      g_selected_idx = vis[0];
      vis_sel_pos = 0;
      EnsureThumbnailLoaded(static_cast<std::size_t>(g_selected_idx));
    } else {
      vis_sel_pos = static_cast<int>(std::distance(vis.begin(), it));
    }
    if (vis_sel_pos < g_scroll_offset) g_scroll_offset = vis_sel_pos;
    if (vis_sel_pos >= g_scroll_offset + kVisibleRows) g_scroll_offset = vis_sel_pos - kVisibleRows + 1;
    g_scroll_offset = std::clamp(g_scroll_offset, 0, std::max(0, vis_total - kVisibleRows));
  } else {
    g_scroll_offset = 0;
  }

  // Left Column: Scrollable Package List
  constexpr float lx = px + 0.014f;
  constexpr float ly = py + 0.095f;
  constexpr float lw = 0.255f;
  constexpr float row_h = 0.056f;
  g_vh.drawRect(lx, ly, lw, kVisibleRows * row_h, 0x090D18AAu);

  if (vis_total == 0) {
    const std::string empty_msg =
        (total > 0 && g_filter_current_car) ? ("No packs matching '" + cur_vid + "'.") : "No PNG liveries found.";
    const std::string empty_sub =
        (total > 0 && g_filter_current_car) ? "Press Left/Right for All Cars" : "Use Studio Import or VODKA/VITASHA/";
    g_vh.drawTextFont(empty_msg.c_str(), lx + 0.012f, ly + 0.025f, 0.0155f, 0x94A3B8FFu, 0, 3);
    g_vh.drawTextFont(empty_sub.c_str(), lx + 0.012f, ly + 0.055f, 0.014f, 0x64748BFFu, 0, 3);
  } else {
    const int end_vis = std::min(vis_total, g_scroll_offset + kVisibleRows);
    for (int vi = g_scroll_offset; vi < end_vis; vi++) {
      const int idx = vis[static_cast<std::size_t>(vi)];
      const auto& e = g_report.valid_entries[static_cast<std::size_t>(idx)];
      const int row = vi - g_scroll_offset;
      const float ry = ly + row * row_h + 0.002f;
      const float rh = row_h - 0.004f;
      const bool selected = (idx == g_selected_idx);
      const bool hovered = has_mouse && PointInRect(mouse.x, mouse.y, lx + 0.003f, ry, lw - 0.006f, rh);
      const bool active_here = g_has_active_binding && g_active_binding.pkg_index == static_cast<std::size_t>(idx);
      const bool is_pinned = !g_report.config.pinned_package.empty() && e.folder_name == g_report.config.pinned_package;

      uint32_t row_bg = selected ? 0xEC489944u : (hovered ? 0x1E293BCCu : 0x11182799u);
      g_vh.drawRect(lx + 0.003f, ry, lw - 0.006f, rh, row_bg);
      if (selected && g_vh.drawLine) {
        g_vh.drawLine(lx + 0.003f, ry, lx + 0.003f, ry + rh, 0.0025f, 0xEC4899FFu);
      }

      std::string title_lbl = (is_pinned ? "[PIN] " : "") + e.display_name;
      if (title_lbl.size() > 26) title_lbl = title_lbl.substr(0, 23) + "...";
      g_vh.drawTextFont(title_lbl.c_str(), lx + 0.012f, ry + 0.006f, 0.016f,
                        selected ? 0xFFFFFFFFu : (is_pinned ? 0xFBBF24FFu : 0xE2E8F0FFu), 0, 2);

      std::string sub_lbl = (e.vehicle_id.empty() ? "car" : e.vehicle_id);
      if (active_here && g_vh.textureSwapReads) {
        const int reads = SumSwapReads(g_active_binding.diff_swap_ids);
        sub_lbl += "  |  ACTIVE (reads: " + std::to_string(reads) + ")";
      } else {
        sub_lbl += "  |  " + (e.target_hash.empty() ? "PNG" : e.target_hash.substr(0, 8));
      }
      g_vh.drawTextFont(sub_lbl.c_str(), lx + 0.012f, ry + 0.028f, 0.013f,
                        active_here ? 0x34D399FFu : 0x94A3B8FFu, 0, 3);

      if (left_click && hovered) {
        if (selected) {
          TriggerApplySelected(false);
        } else {
          g_selected_idx = idx;
          EnsureThumbnailLoaded(static_cast<std::size_t>(idx));
        }
      }
    }
  }

  // Right Column: Live PNG Preview + Target Slot Details + Action Buttons
  constexpr float rx = lx + lw + 0.014f;
  constexpr float rw = px + pw - rx - 0.014f;
  g_vh.drawRect(rx, ly, rw, 0.275f, 0x090D18BBu);
  if (total > 0) {
    const std::size_t sel = static_cast<std::size_t>(g_selected_idx);
    EnsureThumbnailLoaded(sel);
    const int tex = (sel < g_thumb_textures.size()) ? g_thumb_textures[sel] : -1;
    if (tex >= 0 && g_vh.drawImage) {
      // h <= 0 keeps original 1:1 aspect ratio cleanly inside the right panel
      g_vh.drawImage(tex, rx + 0.038f, ly + 0.010f, 0.145f, 0.0f, 1.0f);
    } else {
      g_vh.drawTextFont("Preview Loading / Unavailable", rx + rw * 0.5f, ly + 0.125f, 0.015f, 0x64748BFFu, 1, 3);
    }

    const auto& sel_entry = g_report.valid_entries[sel];
    std::string target_txt = "Target: ";
    if (!sel_entry.target_hash.empty()) {
      target_txt += sel_entry.target_hash;
      if (!sel_entry.part_id_hex.empty()) {
        target_txt += " (" + sel_entry.part_id_hex + ")";
      }
    } else {
      target_txt += "Missing 16-hex target_hash";
    }
    if (target_txt.size() > 38) target_txt = target_txt.substr(0, 35) + "...";
    g_vh.drawTextFont(target_txt.c_str(), rx + 0.004f, ly + 0.285f, 0.0135f, 0x94A3B8FFu, 0, 3);

    const std::string fname = "File: " + sel_entry.diffuse_png_path.filename().string();
    g_vh.drawTextFont(fname.c_str(), rx + 0.004f, ly + 0.307f, 0.0135f, 0x64748BFFu, 0, 3);
  }

  // Action Buttons on Right Column
  const float by = ly + 0.332f;
  const float bh = 0.040f;
  const float bw = (rw - 0.008f) * 0.5f;

  const bool h_apply = has_mouse && PointInRect(mouse.x, mouse.y, rx, by, bw, bh);
  const bool h_respawn = has_mouse && PointInRect(mouse.x, mouse.y, rx + bw + 0.008f, by, bw, bh);
  const bool h_revert = has_mouse && PointInRect(mouse.x, mouse.y, rx, by + bh + 0.008f, bw, bh);
  const bool h_rescan = has_mouse && PointInRect(mouse.x, mouse.y, rx + bw + 0.008f, by + bh + 0.008f, bw, bh);

  const bool ps_pad = g_pad.has_pad && g_pad.pad_kind == VH_PAD_PLAYSTATION;
  const char* lbl_apply = g_pad.has_pad ? (ps_pad ? "Apply [Ent/Cross]" : "Apply [Enter / A]") : "Apply In-Place [Ent]";
  const char* lbl_respawn = g_pad.has_pad ? (ps_pad ? "Clone [R/Sq]" : "Clone [R / X]") : "Spawn Clone [R]";
  const char* lbl_revert = g_pad.has_pad ? (ps_pad ? "Revert [Del/Tri]" : "Revert [Del / Y]") : "Revert [Del]";
  const char* lbl_rescan = g_pad.has_pad ? (ps_pad ? "Rescan [F5/R1]" : "Rescan [F5 / RB]") : "Rescan [F5]";

  DrawButton(rx, by, bw, bh, lbl_apply, 0xDB2777CCu, 0xF472B6FFu, h_apply);
  DrawButton(rx + bw + 0.008f, by, bw, bh, lbl_respawn, 0x0284C7CCu, 0x38BDF8FFu, h_respawn);
  DrawButton(rx, by + bh + 0.008f, bw, bh, lbl_revert, 0x334155CCu, 0x94A3B8FFu, h_revert);
  DrawButton(rx + bw + 0.008f, by + bh + 0.008f, bw, bh, lbl_rescan, 0x1E293BCCu, 0x64748BFFu, h_rescan);

  const float pin_y = by + bh * 2.0f + 0.016f;
  const float pin_h = 0.036f;
  const bool sel_pinned =
      total > 0 && !g_report.config.pinned_package.empty() &&
      g_report.valid_entries[static_cast<std::size_t>(std::clamp(g_selected_idx, 0, total - 1))].folder_name ==
          g_report.config.pinned_package;
  const bool h_pin = has_mouse && PointInRect(mouse.x, mouse.y, rx, pin_y, rw, pin_h);
  const char* lbl_pin = g_pad.has_pad
                            ? (sel_pinned ? (ps_pad ? "Pinned Auto-Load [P/R2]" : "Pinned Auto-Load [P/RT]")
                                          : (ps_pad ? "Pin Auto-Load [P/R2]" : "Pin Auto-Load [P/RT]"))
                            : (sel_pinned ? "Pinned Auto-Load on Start [P]" : "Pin Auto-Load on Start [P]");
  DrawButton(rx, pin_y, rw, pin_h, lbl_pin,
             sel_pinned ? 0xB45309CCu : 0x1E293BCCu,
             sel_pinned ? 0xFBBF24FFu : 0x475569FFu, h_pin);

  if (left_click) {
    if (h_apply) TriggerApplySelected(false);
    else if (h_respawn) TriggerApplySelected(true);
    else if (h_revert) TriggerRevertAll();
    else if (h_rescan) {
      RescanPackages();
      RegisterInputClaims();
    } else if (h_pin) {
      TogglePinSelected();
    }
  }

  // Status banner + footer hints
  g_vh.drawRect(px + 0.014f, py + ph - 0.072f, pw - 0.028f, 0.032f, 0x090D18DDu);
  std::string msg = g_status_banner;
  if (msg.size() > 74) msg = msg.substr(0, 71) + "...";
  g_vh.drawTextFont(msg.c_str(), px + 0.022f, py + ph - 0.064f, 0.014f,
                    g_status_error ? 0xF87171FFu : 0x34D399FFu, 0, 3);

  std::string hints;
  if (g_pad.has_pad) {
    hints = ps_pad
                ? ("Cross:Apply | Sq:Clone | Tri:Revert | R2:Pin | L/R:Filter | O:Close")
                : ("A:Apply | X:Clone | Y:Revert | RT:Pin | L/R:Filter | B:Close");
  } else {
    hints = "Enter:Apply | R:Clone | Del:Revert | P:Pin | L/R:Filter | " +
            g_report.config.toggle_key + (pad_lbl.empty() ? "" : "/" + pad_lbl) + ":Close";
  }
  g_vh.drawTextFont(hints.c_str(), px + 0.014f, py + ph - 0.028f, 0.012f, 0x94A3B8FFu, 0, 3);
}

// Optional minimal ViceMenu shortcut ONLY when user explicitly sets register_vicemenu=true
const char* KeepStr(std::string s) {
  g_menu_strings.push_back(std::make_unique<std::string>(std::move(s)));
  return g_menu_strings.back()->c_str();
}

void OnViceMenuOpenDrawer(int /*page*/, int /*item*/, int /*value*/, void* /*ctx*/) {
  SetDrawerOpen(true);
}

void MaybeRegisterMinimalViceMenu() {
  if (!g_report.config.register_vicemenu || !g_vh.menuPageAdd || !g_vh.menuItemAdd) return;
  const int page = g_vh.menuPageAdd(g_module, "VITASHA Livery Studio");
  if (page <= 0) return;
  VhMenuItem item{};
  item.size = sizeof(VhMenuItem);
  item.kind = VH_ITEM_ACTION;
  item.label = KeepStr("Open VITASHA Drawer (" + g_report.config.toggle_key + ")");
  item.callback = OnViceMenuOpenDrawer;
  g_vh.menuItemAdd(page, &item);
}

void StopSwapWorker() {
  {
    std::lock_guard<std::mutex> lk(g_worker_mutex);
    g_worker_stop = true;
  }
  g_worker_cv.notify_all();
  if (g_swap_worker.joinable()) {
    g_swap_worker.join();
  }
  if (g_vh.textureSwapRemove) {
    for (const auto& kv : g_swap_by_key) {
      for (int id : kv.second) {
        if (id > 0) g_vh.textureSwapRemove(id);
      }
    }
    g_swap_by_key.clear();
  }
}

void TriggerAutoApplyPinned() {
  if (g_report.config.pinned_package.empty() || !g_report.config.auto_apply_pinned) return;
  for (std::size_t i = 0; i < g_report.valid_entries.size(); i++) {
    if (g_report.valid_entries[i].folder_name == g_report.config.pinned_package) {
      g_selected_idx = static_cast<int>(i);
      const auto& entry = g_report.valid_entries[i];
      SwapJobRequest req;
      std::string err;
      if (BuildApplyRequest(i, VhEntity{}, false, false, &req, &err)) {
        // Keep stock story texture clean at boot by pre-arming the first cold Mod Shop slot instead
        // whenever one exists, then switching in-place once seated in the vehicle.
        vitasha::PartTextureBinding cold;
        const bool has_mask =
            !entry.mask_png_path.empty() || !entry.auto_mask_png_path.empty();
        if (!entry.vehicle_id.empty() &&
            vitasha::FindColdPreviewPart(g_report.vitasha_root, entry.vehicle_id, 0, "", 0, has_mask, &cold)) {
          req.target_hash_hex = cold.diff_hash;
          req.store_path = vitasha::NormalizeVehicleStorePath("", cold.diff_hash);
          vitasha::ParseHexUInt64(cold.diff_hash, &req.diff_key64);
          req.mask_hash_hex = cold.mask_hash;
          if (!cold.mask_hash.empty() && has_mask) {
            req.mask_store_path = vitasha::NormalizeVehicleStorePath("", cold.mask_hash);
            vitasha::ParseHexUInt64(cold.mask_hash, &req.mask_key64);
          } else {
            req.mask_key64 = 0;
            req.mask_store_path.clear();
          }
          req.slot_label = "cold:" + cold.diff_hash.substr(0, 8);
        }
        EnqueueSwapJob(std::move(req));
        LogLine("Pre-armed cold slot for pinned startup livery: " + entry.display_name);
      }
      return;
    }
  }
}

void PollPinnedAutoApplyInCar() {
  if (g_pinned_applied_in_session || g_report.config.pinned_package.empty() || !g_report.config.auto_apply_pinned) {
    return;
  }
  const VhEntity car = GetCurrentPlayerVehicle();
  if (!car.valid()) return;
  const std::string cur_vid = vitasha::IdentifyVehicleIdByModelKey(GetEntityModelKey64(car));
  if (cur_vid.empty()) return;

  for (std::size_t i = 0; i < g_report.valid_entries.size(); i++) {
    const auto& entry = g_report.valid_entries[i];
    if (entry.folder_name != g_report.config.pinned_package) continue;
    if (!entry.vehicle_id.empty() && entry.vehicle_id != "custom" && entry.vehicle_id != cur_vid) {
      return;
    }
    g_pinned_applied_in_session = true;
    g_selected_idx = static_cast<int>(i);
    SwapJobRequest req;
    std::string err;
    if (BuildApplyRequest(i, car, true, false, &req, &err)) {
      EnqueueSwapJob(std::move(req));
      LogLine("[Pin] Auto-applied in-place inside " + cur_vid + ": " + entry.display_name);
    }
    return;
  }
}

void PollAutoRescan() {
  const ULONGLONG now = GetTickCount64();
  if ((now - g_last_dir_check_ms) < 1500) return;
  g_last_dir_check_ms = now;

  const uint64_t sig = vitasha::ComputeVitashaDirectorySignature(g_report.vitasha_root);
  if (sig == g_last_dir_sig) return;

  std::string active_folder;
  if (g_has_active_binding && g_active_binding.pkg_index < g_report.valid_entries.size()) {
    active_folder = g_report.valid_entries[g_active_binding.pkg_index].folder_name;
  }

  RescanPackages();
  RegisterInputClaims();

  if (!active_folder.empty()) {
    for (std::size_t i = 0; i < g_report.valid_entries.size(); i++) {
      if (g_report.valid_entries[i].folder_name == active_folder) {
        g_selected_idx = static_cast<int>(i);
        SwapJobRequest req;
        std::string err;
        if (BuildApplyRequest(i, VhEntity{}, false, false, &req, &err)) {
          EnqueueSwapJob(std::move(req));
          SetDrawerStatus("Auto-synced update: " + req.display_name, false);
          NotifyAndLog("Auto-synced VITASHA update: " + req.display_name);
          return;
        }
      }
    }
  }
  SetDrawerStatus("Auto-synced VITASHA/ (" + std::to_string(g_report.valid_entries.size()) + " packs)", false);
}

void EarlyBootPinMain() {
  Sleep(250);
  if (!g_running.load()) return;

  g_runner_root = ResolveRunnerRoot(g_module);
  g_report = vitasha::ScanVitashaPackages(g_runner_root);
  g_early_pin_scanned.store(true);

  if (!g_report.config.auto_apply_pinned || g_report.config.pinned_package.empty() ||
      (!g_vh.textureReplace && !g_vh.textureSwapAdd)) {
    return;
  }

  for (std::size_t i = 0; i < g_report.valid_entries.size(); i++) {
    if (g_report.valid_entries[i].folder_name != g_report.config.pinned_package) continue;
    const auto& entry = g_report.valid_entries[i];
    SwapJobRequest req;
    std::string err;
    if (!BuildApplyRequest(i, VhEntity{}, false, false, &req, &err)) {
      LogLine("[EarlyPin] Skipped: " + err);
      return;
    }

    // Keep stock story texture clean for instant Revert by pre-arming the cold Mod Shop slot hash instead.
    vitasha::PartTextureBinding cold;
    const bool has_mask = !entry.mask_png_path.empty() || !entry.auto_mask_png_path.empty();
    if (!entry.vehicle_id.empty() &&
        vitasha::FindColdPreviewPart(g_report.vitasha_root, entry.vehicle_id, 0, "", 0, has_mask, &cold)) {
      req.target_hash_hex = cold.diff_hash;
      req.store_path = vitasha::NormalizeVehicleStorePath("", cold.diff_hash);
      vitasha::ParseHexUInt64(cold.diff_hash, &req.diff_key64);
      req.mask_hash_hex = cold.mask_hash;
      if (!cold.mask_hash.empty() && has_mask) {
        req.mask_store_path = vitasha::NormalizeVehicleStorePath("", cold.mask_hash);
        vitasha::ParseHexUInt64(cold.mask_hash, &req.mask_key64);
      } else {
        req.mask_key64 = 0;
        req.mask_store_path.clear();
      }
      req.slot_label = "cold:" + cold.diff_hash.substr(0, 8);
    }

    std::vector<int> diff_ids;
    std::string diff_mode;
    std::string diff_err;
    for (int attempt = 0; attempt < 2 && g_running.load() && diff_ids.empty(); attempt++) {
      if (!ApplyTextureFastOrFallback(req.package_dir, req.store_path, req.diff_key64, req.target_hash_hex,
                                      req.diff_png_utf8, "EarlyPin Diffuse", false, &diff_ids, &diff_mode,
                                      &diff_err) &&
          attempt == 0) {
        Sleep(400);
      }
    }

    if (!diff_ids.empty()) {
      std::vector<int> mask_ids;
      std::string mask_mode;
      if (req.mask_key64 != 0 && !req.mask_png_utf8.empty()) {
        ApplyTextureFastOrFallback(req.package_dir, req.mask_store_path, req.mask_key64, req.mask_hash_hex,
                                   req.mask_png_utf8, "EarlyPin Mask", false, &mask_ids, &mask_mode, nullptr);
      }
      SwapJobResult res;
      res.req = std::move(req);
      res.diff_swap_ids = std::move(diff_ids);
      res.mask_swap_ids = std::move(mask_ids);
      res.ok = true;
      res.message = "Early-boot Pin cold-armed [" + diff_mode + "] (" +
                    std::to_string(res.diff_swap_ids.size()) + " chunks)";
      {
        std::lock_guard<std::mutex> lk(g_worker_mutex);
        g_completed_results.push_back(std::move(res));
      }
      g_early_pin_armed.store(true);
      LogLine("[EarlyPin] Armed pinned livery '" + entry.display_name + "' [" + diff_mode + "] cleanly.");
    } else {
      LogLine("[EarlyPin] Deferred (" + diff_err + "; will retry in ScriptMain).");
    }
    return;
  }
}

void ScriptMain() {
  if (g_early_pin_thread.joinable()) {
    g_early_pin_thread.join();
  }
  if (!g_early_pin_scanned.load()) {
    g_runner_root = ResolveRunnerRoot(g_module);
    g_report = vitasha::ScanVitashaPackages(g_runner_root);
  }
  g_toggle_vk = vitasha::ParseToggleKeyVk(g_report.config.toggle_key);
  g_pad_combo = vitasha::ParsePadCombo(g_report.config.toggle_pad_combo);
  g_last_dir_sig = vitasha::ComputeVitashaDirectorySignature(g_report.vitasha_root);
  g_last_dir_check_ms = GetTickCount64();
  g_thumb_textures.assign(g_report.valid_entries.size(), -1);

  LogLine("Initialized VITASHA.asi v0.9.5 Instant In-Place + Dynamic Slot-Unlock + ModShop Sync + Save-Lock (key=" + g_report.config.toggle_key +
          ", pad=" + (g_pad_combo.enabled ? g_pad_combo.label_xbox : "off") +
          ", part_edits=" + (g_report.config.allow_part_edits ? "ON" : "save-locked-in-place") +
          ", pinned=" + (g_report.config.pinned_package.empty() ? "-" : g_report.config.pinned_package) +
          ", early_pin=" + (g_early_pin_armed.load() ? "armed" : "off") +
          ", vicemenu=" + (g_report.config.register_vicemenu ? "on" : "off") + ", packages=" +
          std::to_string(g_report.valid_entries.size()) + ").");
  for (const auto& warn : g_report.warnings) {
    LogLine("[WARN] " + warn);
  }

  g_swap_worker = std::thread(SwapWorkerLoop);
  if (!g_early_pin_armed.load()) {
    TriggerAutoApplyPinned();
  }
  if (g_vh.keyboardHandlerRegister) {
    g_vh.keyboardHandlerRegister(OnKeyboard);
  }
  RegisterInputClaims();
  MaybeRegisterMinimalViceMenu();

  if (g_vh.showNotification) {
    std::string toast = "VITASHA v0.9.5 (Instant In-Place): " + g_report.config.toggle_key +
                        (g_pad_combo.enabled ? " / " + g_pad_combo.label_xbox : "") +
                        " (" + std::to_string(g_report.valid_entries.size()) + " packs)";
    g_vh.showNotification(toast.c_str());
  }

  while (g_running.load()) {
    // Keep story/autosave lock refreshed every frame while a Story vehicle wears a temp livery slot.
    RefreshStorySaveLockTick();

    // Auto-apply pinned livery in-place the first time player enters matching car.
    PollPinnedAutoApplyInCar();

    // 0. Detect Studio updates written to VITASHA/ automatically every ~1.5s
    PollAutoRescan();

    // 1. Poll gamepad (Xbox / PlayStation via ViceHook getPadState) & apply holdGamePad anti-bleed
    bool has_pad = false;
    PollGamepadInput(&has_pad);

    // 2. Drain keyboard presses
    std::deque<DWORD> keys;
    {
      std::lock_guard<std::mutex> lk(g_key_mutex);
      keys.swap(g_pressed_keys);
    }
    for (DWORD k : keys) {
      HandleKeyAction(k);
    }

    // 3. Drain live worker progress & completed swap results on script thread
    std::string live_worker_status;
    bool has_live_worker_status = false;
    std::deque<SwapJobResult> done;
    {
      std::lock_guard<std::mutex> lk(g_worker_mutex);
      if (g_worker_status_dirty) {
        live_worker_status = std::move(g_worker_status_text);
        g_worker_status_dirty = false;
        has_live_worker_status = true;
      }
      done.swap(g_completed_results);
    }
    if (has_live_worker_status && done.empty()) {
      SetDrawerStatus(live_worker_status, false);
    }
    for (const auto& r : done) {
      ApplyResultOnScriptThread(r);
    }

    // 4. Render overlay when open; wait(0) whenever a pad is connected so holdGamePad runs every frame
    if (g_drawer_open) {
      RenderF7Drawer();
      g_vh.scriptWait(0);
    } else {
      g_vh.scriptWait(has_pad ? 0 : 50);
    }
  }
}

void OnUnload() {
  g_running.store(false);
  SetDrawerOpen(false);
  if (g_story_save_locked && g_locked_story_car.valid() && DoesEntityExist(g_locked_story_car)) {
    const uint64_t mk = GetEntityModelKey64(g_locked_story_car);
    const std::string detected_vid = vitasha::IdentifyVehicleIdByModelKey(mk);
    StripExistingLiveryParts(g_locked_story_car, detected_vid);
    if (g_before_snapshot.valid && g_before_snapshot.model_key == mk && g_vh.addVehiclePart) {
      for (uint32_t orig_part : g_before_snapshot.livery_parts) {
        g_vh.addVehiclePart(g_locked_story_car, orig_part);
      }
    }
    RestoreTempUnlockedSlotLocks(g_locked_story_car);
  }
  RestoreTempUnlockedSlotLocks(VhEntity{});
  ReleaseStorySaveLockAndDrop();
  if (g_vh.holdGamePad) {
    g_vh.holdGamePad(g_module, "VITASHA Livery Studio", 0);
  }
  ReleaseInputClaims();
  if (g_vh.keyboardHandlerUnregister) {
    g_vh.keyboardHandlerUnregister(OnKeyboard);
  }
  ReleaseThumbnails();
  if (g_early_pin_thread.joinable()) {
    g_early_pin_thread.join();
  }
  StopSwapWorker();
  g_menu_strings.clear();
}

}  // namespace

BOOL APIENTRY DllMain(HMODULE hModule, DWORD ul_reason_for_call, LPVOID lpReserved) {
  if (ul_reason_for_call == DLL_PROCESS_ATTACH) {
    DisableThreadLibraryCalls(hModule);
    g_module = hModule;
    g_running.store(true);

    if (g_vh.Bind()) {
      g_vh.scriptRegister(hModule, ScriptMain);
      if (g_vh.unloadHandlerRegister) {
        g_vh.unloadHandlerRegister(hModule, OnUnload);
      }
      g_early_pin_thread = std::thread(EarlyBootPinMain);
    } else {
      g_fallback_worker = std::thread([hModule]() {
        g_runner_root = ResolveRunnerRoot(hModule);
        g_report = vitasha::ScanVitashaPackages(g_runner_root);
        LogLine("ViceHook.dll not loaded; completed offline folder scan (" +
                std::to_string(g_report.valid_entries.size()) + " packages).");
      });
    }
  } else if (ul_reason_for_call == DLL_PROCESS_DETACH) {
    g_running.store(false);
    if (g_vh.scriptUnregister) {
      g_vh.scriptUnregister(hModule);
    }
    if (lpReserved == nullptr) {
      if (g_early_pin_thread.joinable()) {
        g_early_pin_thread.join();
      }
      StopSwapWorker();
      if (g_fallback_worker.joinable()) {
        g_fallback_worker.join();
      }
    }
    g_menu_strings.clear();
  }
  return TRUE;
}

#endif
