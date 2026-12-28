#include "vitasha_asi.hpp"

#include <algorithm>
#include <cctype>
#include <cstdlib>
#include <fstream>
#include <sstream>

namespace vitasha {
namespace {

std::string ToLowerAscii(std::string s) {
  for (char& ch : s) {
    ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
  }
  return s;
}

std::string ToUpperAscii(std::string s) {
  for (char& ch : s) {
    ch = static_cast<char>(std::toupper(static_cast<unsigned char>(ch)));
  }
  return s;
}

std::string NormalizePadToken(const std::string& raw) {
  std::string clean;
  for (char c : raw) {
    if (std::isspace(static_cast<unsigned char>(c)) || c == '-') {
      if (!clean.empty() && clean.back() != '_') clean.push_back('_');
    } else {
      clean.push_back(static_cast<char>(std::toupper(static_cast<unsigned char>(c))));
    }
  }
  while (!clean.empty() && clean.front() == '_') clean.erase(clean.begin());
  while (!clean.empty() && clean.back() == '_') clean.pop_back();
  if (clean.rfind("D_PAD_", 0) == 0) {
    clean = "DPAD_" + clean.substr(6);
  }
  return clean;
}

struct PadTokenDef {
  const char* token;
  uint32_t mask;
  int vk;
  const char* xbox_label;
  const char* ps_label;
};

const PadTokenDef* FindPadToken(const std::string& norm_token) {
  static constexpr PadTokenDef kPadTokens[] = {
      {"LB", kPadLeftShoulder, 0xC8, "LB", "L1"},
      {"L1", kPadLeftShoulder, 0xC8, "LB", "L1"},
      {"RB", kPadRightShoulder, 0xC7, "RB", "R1"},
      {"R1", kPadRightShoulder, 0xC7, "RB", "R1"},
      {"LT", kPadLeftTrigger, 0xC9, "LT", "L2"},
      {"L2", kPadLeftTrigger, 0xC9, "LT", "L2"},
      {"RT", kPadRightTrigger, 0xCA, "RT", "R2"},
      {"R2", kPadRightTrigger, 0xCA, "RT", "R2"},
      {"LS", kPadLeftThumb, 0xD1, "LS", "L3"},
      {"L3", kPadLeftThumb, 0xD1, "LS", "L3"},
      {"RS", kPadRightThumb, 0xD2, "RS", "R3"},
      {"R3", kPadRightThumb, 0xD2, "RS", "R3"},
      {"DPAD_UP", kPadDpadUp, 0xCB, "Up", "Up"},
      {"UP", kPadDpadUp, 0xCB, "Up", "Up"},
      {"DPAD_DOWN", kPadDpadDown, 0xCC, "Down", "Down"},
      {"DOWN", kPadDpadDown, 0xCC, "Down", "Down"},
      {"DPAD_LEFT", kPadDpadLeft, 0xCD, "Left", "Left"},
      {"LEFT", kPadDpadLeft, 0xCD, "Left", "Left"},
      {"DPAD_RIGHT", kPadDpadRight, 0xCE, "Right", "Right"},
      {"RIGHT", kPadDpadRight, 0xCE, "Right", "Right"},
      {"A", kPadA, 0xC3, "A", "Cross"},
      {"CROSS", kPadA, 0xC3, "A", "Cross"},
      {"B", kPadB, 0xC4, "B", "Circle"},
      {"CIRCLE", kPadB, 0xC4, "B", "Circle"},
      {"X", kPadX, 0xC5, "X", "Square"},
      {"SQUARE", kPadX, 0xC5, "X", "Square"},
      {"Y", kPadY, 0xC6, "Y", "Triangle"},
      {"TRIANGLE", kPadY, 0xC6, "Y", "Triangle"},
      {"BACK", kPadBack, 0xD0, "View", "Touchpad"},
      {"VIEW", kPadBack, 0xD0, "View", "Touchpad"},
      {"SHARE", kPadBack, 0xD0, "View", "Touchpad"},
      {"SELECT", kPadBack, 0xD0, "View", "Touchpad"},
  };
  for (const auto& def : kPadTokens) {
    if (norm_token == def.token) return &def;
  }
  return nullptr;
}

std::string InferHexHash16(const std::string& text) {
  std::string lower = ToLowerAscii(text);
  auto is_hex = [](char c) {
    return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f');
  };
  for (std::size_t i = 0; i + 16 <= lower.size(); i++) {
    if (i > 0 && is_hex(lower[i - 1])) continue;
    bool ok = true;
    for (std::size_t j = 0; j < 16; j++) {
      if (!is_hex(lower[i + j])) {
        ok = false;
        break;
      }
    }
    if (ok && (i + 16 == lower.size() || !is_hex(lower[i + 16]))) {
      return lower.substr(i, 16);
    }
  }
  return {};
}

std::string ReadWholeFile(const std::filesystem::path& p) {
  std::ifstream ifs(p, std::ios::in | std::ios::binary);
  if (!ifs) return {};
  std::ostringstream oss;
  oss << ifs.rdbuf();
  std::string data = oss.str();
  if (data.size() >= 3 && static_cast<unsigned char>(data[0]) == 0xEF &&
      static_cast<unsigned char>(data[1]) == 0xBB && static_cast<unsigned char>(data[2]) == 0xBF) {
    data.erase(0, 3);
  }
  return data;
}

std::size_t FindJsonKeyColon(const std::string& json, const std::string& key, std::size_t start_pos = 0) {
  const std::string needle = "\"" + key + "\"";
  std::size_t pos = start_pos;
  while (pos < json.size()) {
    pos = json.find(needle, pos);
    if (pos == std::string::npos) return std::string::npos;
    std::size_t after = pos + needle.size();
    while (after < json.size() && std::isspace(static_cast<unsigned char>(json[after]))) {
      after++;
    }
    if (after < json.size() && json[after] == ':') {
      return after + 1;
    }
    pos += needle.size();
  }
  return std::string::npos;
}

std::string ExtractJsonStringField(const std::string& json, const std::string& key) {
  std::size_t pos = FindJsonKeyColon(json, key);
  if (pos == std::string::npos) return {};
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
  std::size_t pos = FindJsonKeyColon(json, key);
  if (pos == std::string::npos) return default_val;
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

uint64_t Rotl64(uint64_t x, int8_t r) {
  return (x << r) | (x >> (64 - r));
}

uint64_t Fmix64(uint64_t k) {
  k ^= k >> 33;
  k *= 0xff51afd7ed558ccdULL;
  k ^= k >> 33;
  k *= 0xc4ceb9fe1a85ec53ULL;
  k ^= k >> 33;
  return k;
}

}  // namespace

uint64_t MurmurHash3Low64(const std::string& name) {
  const std::string lower = ToLowerAscii(name);
  const auto* data = reinterpret_cast<const uint8_t*>(lower.data());
  const std::size_t len = lower.size();
  const std::size_t nblocks = len / 16;

  uint64_t h1 = 0;
  uint64_t h2 = 0;
  constexpr uint64_t c1 = 0x87c37b91114253d5ULL;
  constexpr uint64_t c2 = 0x4cf5ad432745937fULL;

  for (std::size_t i = 0; i < nblocks; i++) {
    uint64_t k1 = 0;
    uint64_t k2 = 0;
    for (int b = 0; b < 8; b++) {
      k1 |= static_cast<uint64_t>(data[i * 16 + b]) << (b * 8);
      k2 |= static_cast<uint64_t>(data[i * 16 + 8 + b]) << (b * 8);
    }
    k1 *= c1;
    k1 = Rotl64(k1, 31);
    k1 *= c2;
    h1 ^= k1;
    h1 = Rotl64(h1, 27);
    h1 += h2;
    h1 = h1 * 5 + 0x52dce729ULL;

    k2 *= c2;
    k2 = Rotl64(k2, 33);
    k2 *= c1;
    h2 ^= k2;
    h2 = Rotl64(h2, 31);
    h2 += h1;
    h2 = h2 * 5 + 0x38495ab5ULL;
  }

  const uint8_t* tail = data + nblocks * 16;
  uint64_t k1 = 0;
  uint64_t k2 = 0;
  switch (len & 15) {
    case 15: k2 ^= static_cast<uint64_t>(tail[14]) << 48; [[fallthrough]];
    case 14: k2 ^= static_cast<uint64_t>(tail[13]) << 40; [[fallthrough]];
    case 13: k2 ^= static_cast<uint64_t>(tail[12]) << 32; [[fallthrough]];
    case 12: k2 ^= static_cast<uint64_t>(tail[11]) << 24; [[fallthrough]];
    case 11: k2 ^= static_cast<uint64_t>(tail[10]) << 16; [[fallthrough]];
    case 10: k2 ^= static_cast<uint64_t>(tail[9]) << 8; [[fallthrough]];
    case 9:
      k2 ^= static_cast<uint64_t>(tail[8]) << 0;
      k2 *= c2;
      k2 = Rotl64(k2, 33);
      k2 *= c1;
      h2 ^= k2;
      [[fallthrough]];
    case 8: k1 ^= static_cast<uint64_t>(tail[7]) << 56; [[fallthrough]];
    case 7: k1 ^= static_cast<uint64_t>(tail[6]) << 48; [[fallthrough]];
    case 6: k1 ^= static_cast<uint64_t>(tail[5]) << 40; [[fallthrough]];
    case 5: k1 ^= static_cast<uint64_t>(tail[4]) << 32; [[fallthrough]];
    case 4: k1 ^= static_cast<uint64_t>(tail[3]) << 24; [[fallthrough]];
    case 3: k1 ^= static_cast<uint64_t>(tail[2]) << 16; [[fallthrough]];
    case 2: k1 ^= static_cast<uint64_t>(tail[1]) << 8; [[fallthrough]];
    case 1:
      k1 ^= static_cast<uint64_t>(tail[0]) << 0;
      k1 *= c1;
      k1 = Rotl64(k1, 31);
      k1 *= c2;
      h1 ^= k1;
      break;
    default:
      break;
  }

  h1 ^= static_cast<uint64_t>(len);
  h2 ^= static_cast<uint64_t>(len);
  h1 += h2;
  h2 += h1;
  h1 = Fmix64(h1);
  h2 = Fmix64(h2);
  h1 += h2;
  return h1;
}

uint32_t Joaat32(const std::string& text) {
  uint32_t hash = 0;
  for (unsigned char c : text) {
    hash += static_cast<uint8_t>(std::tolower(c));
    hash += (hash << 10);
    hash ^= (hash >> 6);
  }
  hash += (hash << 3);
  hash ^= (hash >> 11);
  hash += (hash << 15);
  return hash;
}

bool ParseHexUInt32(const std::string& text, uint32_t* out) {
  if (!out) return false;
  std::string clean;
  for (char c : text) {
    if (!std::isspace(static_cast<unsigned char>(c))) clean.push_back(c);
  }
  if (clean.empty()) return false;
  char* end_ptr = nullptr;
  const unsigned long val = std::strtoul(clean.c_str(), &end_ptr, 16);
  if (!end_ptr || *end_ptr != '\0') return false;
  *out = static_cast<uint32_t>(val);
  return true;
}

bool ParseHexUInt64(const std::string& text, uint64_t* out) {
  if (!out) return false;
  std::string clean;
  for (char c : text) {
    if (!std::isspace(static_cast<unsigned char>(c))) clean.push_back(c);
  }
  if (clean.empty()) return false;
  char* end_ptr = nullptr;
  const unsigned long long val = std::strtoull(clean.c_str(), &end_ptr, 16);
  if (!end_ptr || *end_ptr != '\0') return false;
  *out = static_cast<uint64_t>(val);
  return true;
}

int ParseToggleKeyVk(const std::string& key_name) {
  const std::string upper = ToUpperAscii(key_name);
  if (upper == "F5") return 0x74;
  if (upper == "F6") return 0x75;
  if (upper == "F7") return 0x76;
  if (upper == "F8") return 0x77;
  if (upper == "F9") return 0x78;
  if (upper == "F10") return 0x79;
  if (upper == "F11") return 0x7A;
  if (upper == "F12" || upper.empty()) return 0x7B;
  if (upper == "INSERT") return 0x2D;
  if (upper == "HOME") return 0x24;
  uint32_t parsed = 0;
  if (ParseHexUInt32(upper, &parsed) && parsed > 0 && parsed < 255) {
    return static_cast<int>(parsed);
  }
  return 0x7B;  // VK_F12 default
}

PadCombo ParsePadCombo(const std::string& combo_spec) {
  const std::string norm = NormalizePadToken(combo_spec);
  if (norm == "NONE" || norm == "OFF" || norm == "FALSE" || norm == "DISABLED") {
    return PadCombo{};
  }
  if (!norm.empty()) {
    std::vector<const PadTokenDef*> tokens;
    std::size_t start = 0;
    while (start <= combo_spec.size()) {
      const std::size_t plus = combo_spec.find('+', start);
      const std::string part =
          plus == std::string::npos ? combo_spec.substr(start) : combo_spec.substr(start, plus - start);
      const std::string tok_name = NormalizePadToken(part);
      if (!tok_name.empty()) {
        const PadTokenDef* def = FindPadToken(tok_name);
        if (!def) {
          tokens.clear();
          break;
        }
        tokens.push_back(def);
      }
      if (plus == std::string::npos) break;
      start = plus + 1;
    }

    if (tokens.size() == 1) {
      PadCombo c;
      c.enabled = true;
      c.trigger_mask = tokens[0]->mask;
      c.trigger_vk = tokens[0]->vk;
      c.label_xbox = tokens[0]->xbox_label;
      c.label_ps = tokens[0]->ps_label;
      return c;
    }
    if (tokens.size() == 2 && tokens[0]->mask != tokens[1]->mask) {
      PadCombo c;
      c.enabled = true;
      c.modifier_mask = tokens[0]->mask;
      c.trigger_mask = tokens[1]->mask;
      c.modifier_vk = tokens[0]->vk;
      c.trigger_vk = tokens[1]->vk;
      c.label_xbox = std::string(tokens[0]->xbox_label) + "+" + tokens[1]->xbox_label;
      c.label_ps = std::string(tokens[0]->ps_label) + "+" + tokens[1]->ps_label;
      return c;
    }
  }

  PadCombo def;
  def.enabled = true;
  def.modifier_mask = kPadRightShoulder;
  def.trigger_mask = kPadDpadDown;
  def.modifier_vk = 0xC7;
  def.trigger_vk = 0xCC;
  def.label_xbox = "RB+Down";
  def.label_ps = "R1+Down";
  return def;
}

std::string InferStorePathFromHash16(const std::string& hex16) {
  const std::string clean = InferHexHash16(hex16);
  if (clean.empty()) {
    return "data/ttdb/vehicles/ttdb_vehicles_loose_0_1.ttpf";
  }
  const unsigned int lsb = static_cast<unsigned int>(std::strtoul(clean.substr(14, 2).c_str(), nullptr, 16));
  return (lsb & 1u) ? "data/ttdb/vehicles/ttdb_vehicles_loose_1_1.ttpf"
                    : "data/ttdb/vehicles/ttdb_vehicles_loose_0_1.ttpf";
}

std::string NormalizeVehicleStorePath(const std::string& store, const std::string& hash16) {
  if (store.empty()) {
    return InferStorePathFromHash16(hash16);
  }
  std::string normalized = store;
  std::replace(normalized.begin(), normalized.end(), '\\', '/');
  if (normalized.find('/') != std::string::npos) {
    return normalized;
  }
  return "data/ttdb/vehicles/" + normalized;
}

std::vector<uint32_t> GetKnownVehicleLiveryPartIds(const std::string& vehicle_id) {
  const std::string vid = ToLowerAscii(vehicle_id);
  if (vid == "elegy") {
    return {
        0x379DB02Eu, 0x859FBD0Bu, 0x867D790Eu,
        0xD129E425u, 0xE31DFE19u, 0xA91098E3u, 0x38E8F070u, 0xBD8BF998u,
        0x8D5BF22Eu, 0x1F91969Bu, 0x854890EDu, 0xFB8F7D79u, 0xEA9C5B93u,
        0x857632AAu, 0x9BB85F2Eu, 0xF92216A4u, 0x22E16A22u, 0x56C7D1EEu,
        0x088DB57Bu, 0xB05084FAu, 0x580D75B2u, 0x292697E5u, 0xC75D15E0u,
        0xD51CB15Fu, 0x7424DB9Du,
    };
  }
  if (vid == "sultan") {
    return {
        0x5FC83147u, 0x3854D4F0u, 0x4D85FF52u, 0xD3BE8BC5u, 0xE918B679u, 0xC034763Du,
        0x2382B905u, 0xC22C8620u, 0x5C0D732Cu, 0xCDBC706Du, 0xC69153AFu, 0xDC3B7F03u,
        0xD2AA5F62u, 0x617370EEu, 0x52B6D375u, 0xCDB832FDu, 0xA8BFE90Du, 0x60A177E3u,
        0x39F12A83u, 0x868749B9u, 0xF56515A3u, 0x251FF504u, 0xF7E59A90u, 0xA07024FBu,
        0xBCBFDD9Au, 0x8DFF801Au, 0x44F1BBE2u, 0x52BBD776u, 0x91255F9Eu,
    };
  }
  return {};
}

namespace {

struct BuiltinPartMapEntry {
  uint32_t part_id;
  const char* vehicle_id;
  const char* diff_hash;
  const char* mask_hash;
  bool modshop_uv2;
  bool exclude_cold;
};

constexpr BuiltinPartMapEntry kBuiltinPartMaps[] = {
    // Elegy (verified from vehicleinfo.zmt + vehicleinfostr.zmt)
    {0x867D790Eu, "elegy", "9020be3013f8e83b", "", false, true},                  // Jason/Yago Story Preset (keep for detection/strip only)
    {0x379DB02Eu, "elegy", "b9f8a5b64d66f739", "", false, true},                  // 0x3FCBD073 partial wrap — never pick for cold swap!
    {0x580D75B2u, "elegy", "f347e80ce4c06af7", "730af52e55712f34", true, false},  // Spymaid X Edition #1 (Mod Shop 0x46268FEE, C897=0)
    {0x292697E5u, "elegy", "f347e80ce4c06af7", "730af52e55712f34", true, false},  // Spymaid X Edition #2 (Mod Shop 0x46268FEE)
    {0x857632AAu, "elegy", "1e943e9494843fd3", "d927aaa97c351581", true, false},  // CSI Anime Special Edition #1 (Mod Shop 0x46268FEE)
    {0x9BB85F2Eu, "elegy", "1e943e9494843fd3", "d927aaa97c351581", true, false},  // CSI Anime Special Edition #2 (Mod Shop 0x46268FEE)
    // Sultan (verified from vehicleinfo.zmt + vehicleinfostr.zmt)
    {0x5FC83147u, "sultan", "45eea8864df5c2f1", "", false, true},                 // 0x3FCBD073 partial wrap — never pick for cold swap!
    {0x3854D4F0u, "sultan", "666ebf72da910eb6", "", false, false},                // Grease Nation Preset (Maskless fallback)
    {0xC69153AFu, "sultan", "666ebf72da910eb6", "48dadbb983d1d296", true, false}, // Grease Nation Racer #1 (Mod Shop)
    {0xDC3B7F03u, "sultan", "666ebf72da910eb6", "48dadbb983d1d296", true, false}, // Grease Nation Racer #2 (Mod Shop)
    {0xF56515A3u, "sultan", "673f7640deadc62f", "112e3ae48d41058c", true, false}, // CSI Splatter #1 (Mod Shop)
    {0x251FF504u, "sultan", "673f7640deadc62f", "112e3ae48d41058c", true, false}, // CSI Splatter #2 (Mod Shop)
    {0xF7E59A90u, "sultan", "673f7640deadc62f", "112e3ae48d41058c", true, false}, // CSI Splatter #3 (Mod Shop)
    {0x44F1BBE2u, "sultan", "e2cfb6b812f8f892", "2302a2cce5724211", true, false}, // Guffy Catgirl #1 (Mod Shop)
    {0x52BBD776u, "sultan", "e2cfb6b812f8f892", "2302a2cce5724211", true, false}, // Guffy Catgirl #2 (Mod Shop)
    {0xC034763Du, "sultan", "fe25baf5e2912d93", "49039398114d6d1d", false, false},
};

}  // namespace

bool ResolvePartTextureBinding(const std::filesystem::path& vitasha_root,
                               uint32_t part_id,
                               PartTextureBinding* out) {
  if (!out || part_id == 0) return false;
  for (const auto& entry : kBuiltinPartMaps) {
    if (entry.part_id == part_id) {
      out->part_id = part_id;
      out->vehicle_id = entry.vehicle_id;
      out->diff_hash = entry.diff_hash;
      out->mask_hash = entry.mask_hash;
      return true;
    }
  }
  if (!vitasha_root.empty()) {
    const std::string raw = ReadWholeFile(vitasha_root / "part_hash_map.tsv");
    if (!raw.empty()) {
      std::istringstream iss(raw);
      std::string line;
      while (std::getline(iss, line)) {
        if (line.empty() || line[0] == '#') continue;
        std::istringstream ls(line);
        std::string phex, dhex, mhex, vid;
        if (!std::getline(ls, phex, '\t')) continue;
        if (!std::getline(ls, dhex, '\t')) continue;
        std::getline(ls, mhex, '\t');
        std::getline(ls, vid, '\t');
        uint32_t pid = 0;
        if (ParseHexUInt32(phex, &pid) && pid == part_id) {
          out->part_id = pid;
          out->diff_hash = InferHexHash16(dhex);
          out->mask_hash = InferHexHash16(mhex);
          out->vehicle_id = ToLowerAscii(vid);
          return !out->diff_hash.empty();
        }
      }
    }
  }
  return false;
}

uint32_t FindPreferredPartForHash(const std::filesystem::path& vitasha_root,
                                  const std::string& vehicle_id,
                                  const std::string& diff_hash16) {
  const std::string target = InferHexHash16(diff_hash16);
  const std::string vid = ToLowerAscii(vehicle_id);
  if (target.empty()) return 0;
  for (const auto& entry : kBuiltinPartMaps) {
    if (target == entry.diff_hash && (vid.empty() || vid == "custom" || vid == entry.vehicle_id)) {
      return entry.part_id;
    }
  }
  if (!vitasha_root.empty()) {
    const std::string raw = ReadWholeFile(vitasha_root / "part_hash_map.tsv");
    if (!raw.empty()) {
      std::istringstream iss(raw);
      std::string line;
      while (std::getline(iss, line)) {
        if (line.empty() || line[0] == '#') continue;
        std::istringstream ls(line);
        std::string phex, dhex, mhex, rvid;
        if (!std::getline(ls, phex, '\t')) continue;
        if (!std::getline(ls, dhex, '\t')) continue;
        std::getline(ls, mhex, '\t');
        std::getline(ls, rvid, '\t');
        uint32_t pid = 0;
        if (InferHexHash16(dhex) == target && ParseHexUInt32(phex, &pid) &&
            (vid.empty() || vid == "custom" || ToLowerAscii(rvid) == vid)) {
          return pid;
        }
      }
    }
  }
  return 0;
}

bool FindColdPreviewPart(const std::filesystem::path& vitasha_root,
                         const std::string& vehicle_id,
                         uint32_t hot_part_id,
                         const std::string& hot_diff_hash,
                         uint32_t also_avoid_part_id,
                         bool has_mask_png,
                         PartTextureBinding* out,
                         const std::vector<std::string>& extra_hot_hashes) {
  if (!out || vehicle_id.empty()) return false;
  const std::string vid = ToLowerAscii(vehicle_id);
  const std::string hot_diff = InferHexHash16(hot_diff_hash);

  std::vector<std::string> extra_hot;
  extra_hot.reserve(extra_hot_hashes.size());
  for (const auto& h : extra_hot_hashes) {
    const std::string h16 = InferHexHash16(h);
    if (!h16.empty()) extra_hot.push_back(h16);
  }

  struct ColdCandidate {
    PartTextureBinding binding;
    bool is_modshop = false;
  };
  std::vector<ColdCandidate> candidates;
  auto is_excluded_builtin = [&](uint32_t pid) -> bool {
    for (const auto& entry : kBuiltinPartMaps) {
      if (entry.part_id == pid && entry.exclude_cold) return true;
    }
    return false;
  };
  for (const auto& entry : kBuiltinPartMaps) {
    if (vid == entry.vehicle_id && !entry.exclude_cold) {
      candidates.push_back(ColdCandidate{
          PartTextureBinding{entry.part_id, entry.vehicle_id, entry.diff_hash, entry.mask_hash},
          entry.modshop_uv2,
      });
    }
  }
  if (!vitasha_root.empty()) {
    const std::string raw = ReadWholeFile(vitasha_root / "part_hash_map.tsv");
    if (!raw.empty()) {
      std::istringstream iss(raw);
      std::string line;
      while (std::getline(iss, line)) {
        if (line.empty() || line[0] == '#') continue;
        std::istringstream ls(line);
        std::string phex, dhex, mhex, rvid, skind;
        if (!std::getline(ls, phex, '\t')) continue;
        if (!std::getline(ls, dhex, '\t')) continue;
        std::getline(ls, mhex, '\t');
        std::getline(ls, rvid, '\t');
        std::getline(ls, skind, '\t');
        uint32_t pid = 0;
        const std::string d16 = InferHexHash16(dhex);
        const std::string m16 = InferHexHash16(mhex);
        if (ToLowerAscii(rvid) == vid && ParseHexUInt32(phex, &pid) && !d16.empty() && !is_excluded_builtin(pid)) {
          const bool modshop = (ToLowerAscii(skind) == "modshop") || (skind.empty() && !m16.empty());
          candidates.push_back(ColdCandidate{PartTextureBinding{pid, vid, d16, m16}, modshop});
        }
      }
    }
  }

  auto try_pick = [&](bool require_modshop, bool require_maskless, bool enforce_also_avoid,
                      bool enforce_extra_hot) -> bool {
    const PartTextureBinding* best_lru = nullptr;
    std::size_t best_lru_pos = static_cast<std::size_t>(-1);
    for (const auto& cand : candidates) {
      const auto& c = cand.binding;
      if (c.part_id == 0 || c.part_id == hot_part_id) continue;
      if (require_modshop && !cand.is_modshop) continue;
      if (enforce_also_avoid && also_avoid_part_id != 0 && c.part_id == also_avoid_part_id) continue;
      if (!hot_diff.empty() && c.diff_hash == hot_diff) continue;
      if (require_maskless && !c.mask_hash.empty()) continue;
      if (!c.mask_hash.empty() && !has_mask_png) continue;
      const auto it = std::find(extra_hot.begin(), extra_hot.end(), c.diff_hash);
      if (enforce_extra_hot && it != extra_hot.end()) continue;
      if (it == extra_hot.end()) {
        *out = c;
        return true;
      }
      const std::size_t pos = static_cast<std::size_t>(std::distance(extra_hot.begin(), it));
      if (!best_lru || pos < best_lru_pos) {
        best_lru = &c;
        best_lru_pos = pos;
      }
    }
    if (best_lru) {
      *out = *best_lru;
      return true;
    }
    return false;
  };

  // Prefer genuine Mod Shop customizable UV2 wraps (0x46268FEE, clean c5d0=0) when mask PNG is present;
  // avoid 0x3FCBD073 partial wraps and prefer uncached hashes before LRU fallback.
  for (bool enforce_hot : {true, false}) {
    if (has_mask_png) {
      if (try_pick(true, false, true, enforce_hot)) return true;
      if (try_pick(true, false, false, enforce_hot)) return true;
    }
    if (try_pick(false, true, true, enforce_hot)) return true;
    if (try_pick(false, false, true, enforce_hot)) return true;
    if (try_pick(false, true, false, enforce_hot)) return true;
    if (try_pick(false, false, false, enforce_hot)) return true;
  }
  return false;
}

std::string IdentifyVehicleIdByModelKey(uint64_t model_key) {
  static const char* const kKnownVehicles[] = {
      "elegy",     "sultan",    "akane",     "banshee",  "jester",   "feroci",
      "comet",     "infernus2", "ruiner",    "coquette", "sabre",    "futo",
      "paragon",   "zorrusso",  "penumbra",  "schafters","tampa",    "dominator",
      "buffalo",   "kuruma",    "growler",   "zentorno",
  };
  for (const char* name : kKnownVehicles) {
    if (MurmurHash3Low64(name) == model_key) {
      return name;
    }
  }
  return {};
}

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
    VitashaConfig defaults;
    SaveVitashaConfig(vitasha_dir, defaults);
  }

  return !existed;
}

bool SaveVitashaConfig(const std::filesystem::path& vitasha_root, const VitashaConfig& cfg) {
  std::error_code ec;
  std::filesystem::create_directories(vitasha_root, ec);
  const std::filesystem::path config_path = vitasha_root / "vitasha_config.json";
  std::ofstream ofs(config_path, std::ios::out | std::ios::trunc);
  if (!ofs) return false;

  auto bool_str = [](bool v) { return v ? "true" : "false"; };
  ofs << "{\n"
      << "  \"schema_version\": \"1.0.0\",\n"
      << "  \"expected_game_build\": \"" << (cfg.expected_game_build.empty() ? kSupportedGameBuild : cfg.expected_game_build) << "\",\n"
      << "  \"offline_only\": " << bool_str(cfg.offline_only) << ",\n"
      << "  \"prefer_dds\": " << bool_str(cfg.prefer_dds) << ",\n"
      << "  \"auto_uninstall_conflicts\": " << bool_str(cfg.auto_uninstall_conflicts) << ",\n"
      << "  \"allow_part_edits\": " << bool_str(cfg.allow_part_edits) << ",\n"
      << "  \"toggle_key\": \"" << (cfg.toggle_key.empty() ? "F12" : cfg.toggle_key) << "\",\n"
      << "  \"toggle_pad_combo\": \"" << (cfg.toggle_pad_combo.empty() ? "RB+DPAD_DOWN" : cfg.toggle_pad_combo) << "\",\n"
      << "  \"register_vicemenu\": " << bool_str(cfg.register_vicemenu) << ",\n"
      << "  \"pinned_package\": \"" << cfg.pinned_package << "\",\n"
      << "  \"auto_apply_pinned\": " << bool_str(cfg.auto_apply_pinned) << ",\n"
      << "  \"note\": \"Place exported decal folders inside VITASHA/<DecalName>/ via Studio Import (F12 or RB+DPAD_DOWN).\"\n"
      << "}\n";
  return static_cast<bool>(ofs);
}

VitashaConfig LoadVitashaConfig(const std::filesystem::path& vitasha_root) {
  VitashaConfig cfg;
  const std::string raw = ReadWholeFile(vitasha_root / "vitasha_config.json");
  if (raw.empty()) return cfg;
  const std::string build = ExtractJsonStringField(raw, "expected_game_build");
  if (!build.empty()) cfg.expected_game_build = build;
  cfg.offline_only = ExtractJsonBoolField(raw, "offline_only", true);
  cfg.prefer_dds = ExtractJsonBoolField(raw, "prefer_dds", false);
  cfg.auto_uninstall_conflicts = ExtractJsonBoolField(raw, "auto_uninstall_conflicts", true);
  cfg.allow_part_edits = ExtractJsonBoolField(raw, "allow_part_edits", false);
  const std::string key = ExtractJsonStringField(raw, "toggle_key");
  if (!key.empty()) cfg.toggle_key = key;
  const std::string pad_combo = ExtractJsonStringField(raw, "toggle_pad_combo");
  if (!pad_combo.empty()) cfg.toggle_pad_combo = pad_combo;
  cfg.register_vicemenu = ExtractJsonBoolField(raw, "register_vicemenu", false);
  cfg.pinned_package = ExtractJsonStringField(raw, "pinned_package");
  cfg.auto_apply_pinned = ExtractJsonBoolField(raw, "auto_apply_pinned", true);
  return cfg;
}

uint64_t ComputeVitashaDirectorySignature(const std::filesystem::path& vitasha_root) {
  uint64_t sig = 14695981039346656037ULL;
  auto mix_byte = [&sig](uint64_t val) {
    sig ^= val;
    sig *= 1099511628211ULL;
  };
  auto mix_str = [&mix_byte](const std::string& s) {
    for (unsigned char c : s) mix_byte(c);
    mix_byte(0xFFu);
  };
  auto mix_path_stat = [&](const std::filesystem::path& p) {
    std::error_code sec;
    if (!std::filesystem::is_regular_file(p, sec)) return;
    const auto sz = std::filesystem::file_size(p, sec);
    const auto wt = std::filesystem::last_write_time(p, sec).time_since_epoch().count();
    mix_str(p.filename().string());
    mix_byte(static_cast<uint64_t>(sz));
    mix_byte(static_cast<uint64_t>(wt));
  };

  std::error_code ec;
  std::vector<std::filesystem::path> folders;
  for (const auto& dir_entry : std::filesystem::directory_iterator(vitasha_root, ec)) {
    if (!dir_entry.is_directory(ec)) continue;
    const std::string fname = dir_entry.path().filename().string();
    if (!fname.empty() && fname[0] == '.') continue;
    folders.push_back(dir_entry.path());
  }
  std::sort(folders.begin(), folders.end());
  for (const auto& dir : folders) {
    mix_str(dir.filename().string());
    mix_path_stat(dir / "mod_manifest.json");
    mix_path_stat(dir / "textures" / "livery_01_diff.png");
    mix_path_stat(dir / "textures" / "livery_01_mask.png");
    mix_path_stat(dir / "vicerpf-mod.json");
  }
  return sig;
}

void AppendLogLine(const std::filesystem::path& vitasha_root, const std::string& line) {
  std::ofstream ofs(vitasha_root / "vitasha.log", std::ios::out | std::ios::app);
  if (ofs) {
    ofs << line << "\n";
  }
}

std::vector<std::string> ParseInstalledVitashaModNames(const std::string& jsonl_output) {
  std::vector<std::string> mods;
  std::istringstream iss(jsonl_output);
  std::string line;
  while (std::getline(iss, line)) {
    const std::string name = ExtractJsonStringField(line, "name");
    if (name.rfind("vitasha-", 0) == 0 &&
        std::find(mods.begin(), mods.end(), name) == mods.end()) {
      mods.push_back(name);
    }
  }
  return mods;
}

ScanReport ScanVitashaPackages(const std::filesystem::path& runner_root) {
  ScanReport report;
  report.vitasha_root = runner_root / kVitashaFolderName;
  report.created_on_first_run = BootstrapVitashaDirectory(runner_root);
  report.config = LoadVitashaConfig(report.vitasha_root);
  const std::string expected_build =
      report.config.expected_game_build.empty() ? kSupportedGameBuild : report.config.expected_game_build;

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
    item.display_name = folder_name;
    item.package_dir = dir_entry.path();
    item.has_vicerpf_mod = has_vicerpf;

    if (has_vicerpf) {
      const std::string vraw = ReadWholeFile(vicerpf_path);
      item.vicerpf_mod_name = ExtractJsonStringField(vraw, "name");
      if (item.vicerpf_mod_name.empty()) {
        item.vicerpf_mod_name = folder_name;
      }
      item.target_hash = InferHexHash16(item.vicerpf_mod_name);
      if (!has_manifest) {
        item.mod_id = item.vicerpf_mod_name;
        item.game_build = ExtractJsonStringField(vraw, "build");
        if (item.game_build.empty()) item.game_build = expected_build;
        item.vehicle_id = "custom";
        item.livery_slot = "rpf_mod";
        item.offline_only = true;
        if (item.game_build != expected_build) {
          report.warnings.push_back(
              "Rejected '" + folder_name + "': vicerpf-mod build '" + item.game_build + "' != '" + expected_build + "'"
          );
          continue;
        }
        report.valid_entries.push_back(std::move(item));
        continue;
      }
    }

    const std::string raw = ReadWholeFile(manifest_path);
    const std::string explicit_name = ExtractJsonStringField(raw, "display_name");
    const std::string fallback_name = ExtractJsonStringField(raw, "name");
    if (!explicit_name.empty()) {
      item.display_name = explicit_name;
    } else if (!fallback_name.empty()) {
      item.display_name = fallback_name;
    }
    item.mod_id = ExtractJsonStringField(raw, "mod_id");
    item.game_build = ExtractJsonStringField(raw, "game_build");
    item.vehicle_id = ToLowerAscii(ExtractJsonStringField(raw, "vehicle_id"));
    item.livery_slot = ExtractJsonStringField(raw, "livery_slot");
    item.part_id_hex = ExtractJsonStringField(raw, "part_id");
    if (!item.part_id_hex.empty() && !report.config.allow_part_edits) {
      report.warnings.push_back(
          "Package '" + folder_name + "' contains legacy part_id (" + item.part_id_hex +
          ") — ignored in Pure-RAM mode to protect savedata.");
      item.part_id_hex.clear();
    }
    item.target_store = ExtractJsonStringField(raw, "target_store");
    item.mask_hash = InferHexHash16(ExtractJsonStringField(raw, "mask_hash"));
    item.mask_store = ExtractJsonStringField(raw, "mask_store");
    item.offline_only = ExtractJsonBoolField(raw, "offline_only", false);
    if (item.target_hash.empty()) {
      item.target_hash = InferHexHash16(ExtractJsonStringField(raw, "target_hash"));
    }
    if (item.target_hash.empty()) {
      item.target_hash = InferHexHash16(item.livery_slot);
    }
    if (item.target_hash.empty() && has_vicerpf) {
      const std::filesystem::path data_dir = dir_entry.path() / "data";
      if (std::filesystem::is_directory(data_dir, ec)) {
        for (const auto& f : std::filesystem::recursive_directory_iterator(data_dir, ec)) {
          if (!f.is_regular_file(ec)) continue;
          const std::string ext = ToLowerAscii(f.path().extension().string());
          if (ext == ".png" || ext == ".dds") {
            const std::string h = InferHexHash16(f.path().stem().string());
            if (!h.empty()) {
              item.target_hash = h;
              break;
            }
          }
        }
      }
    }
    if (!item.target_hash.empty()) {
      item.target_store = NormalizeVehicleStorePath(item.target_store, item.target_hash);
    }
    if (!item.mask_hash.empty()) {
      item.mask_store = NormalizeVehicleStorePath(item.mask_store, item.mask_hash);
    }

    if (!item.offline_only) {
      report.warnings.push_back("Rejected '" + folder_name + "': offline_only must be true");
      continue;
    }
    if (item.game_build != expected_build) {
      report.warnings.push_back(
          "Rejected '" + folder_name + "': game_build '" + item.game_build + "' != '" + expected_build + "'"
      );
      continue;
    }

    const std::string diff_rel = ExtractJsonStringField(raw, "diffuse");
    if (diff_rel.empty()) {
      report.warnings.push_back("Rejected '" + folder_name + "': missing files.diffuse");
      continue;
    }

    const std::filesystem::path diff_png = dir_entry.path() / diff_rel;
    if (std::filesystem::is_regular_file(diff_png, ec)) {
      item.diffuse_png_path = diff_png;
    }
    const std::filesystem::path resolved_diff = report.config.prefer_dds ? PreferDdsIfPresent(diff_png) : diff_png;
    if (!std::filesystem::is_regular_file(resolved_diff, ec) && item.diffuse_png_path.empty()) {
      report.warnings.push_back("Rejected '" + folder_name + "': diffuse file missing on disk");
      continue;
    }

    item.diffuse_path = std::filesystem::is_regular_file(resolved_diff, ec) ? resolved_diff : item.diffuse_png_path;
    item.has_dds = (item.diffuse_path.extension() == ".dds");

    const std::string mask_rel = ExtractJsonStringField(raw, "mask");
    if (!mask_rel.empty()) {
      const std::filesystem::path mask_png = dir_entry.path() / mask_rel;
      if (std::filesystem::is_regular_file(mask_png, ec)) {
        item.mask_png_path = mask_png;
      }
      const std::filesystem::path resolved_mask = report.config.prefer_dds ? PreferDdsIfPresent(mask_png) : mask_png;
      if (std::filesystem::is_regular_file(resolved_mask, ec)) {
        item.mask_path = resolved_mask;
      }
    }
    const std::filesystem::path auto_mask_candidate = dir_entry.path() / "textures" / "livery_01_mask.png";
    if (!item.mask_png_path.empty()) {
      item.auto_mask_png_path = item.mask_png_path;
    } else if (std::filesystem::is_regular_file(auto_mask_candidate, ec)) {
      item.auto_mask_png_path = auto_mask_candidate;
    }

    report.valid_entries.push_back(std::move(item));
  }

  std::sort(report.valid_entries.begin(), report.valid_entries.end(),
            [](const DecalPackageEntry& a, const DecalPackageEntry& b) {
              return ToLowerAscii(a.folder_name) < ToLowerAscii(b.folder_name);
            });

  return report;
}

}  // namespace vitasha
