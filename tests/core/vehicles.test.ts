import { describe, expect, it } from "vitest";
import {
  VEHICLE_REGISTRY,
  getVehicleProfile,
  validateTargetAgainstRegistry,
} from "../../core/schema/vehicles.js";
import type { TargetSpec } from "../../core/schema/types.js";

function makeTarget(overrides: Partial<TargetSpec> = {}): TargetSpec {
  return {
    game_build: "1.0.2.1",
    vehicle_id: "sample_coupe_01",
    livery_slot: "livery_01",
    uv_template_version: "1.0.0",
    texture_resolution: { width: 2048, height: 2048 },
    color_space: "sRGB",
    ...overrides,
  };
}

describe("Vehicle Registry & Target Compatibility Validation", () => {
  it("contains synthetic reference vehicle profiles for 1.0.2.1", () => {
    expect(VEHICLE_REGISTRY.length).toBeGreaterThanOrEqual(3);
    expect(getVehicleProfile("sample_coupe_01")?.supported_slots).toContain("livery_01");
    expect(getVehicleProfile("gt_widebody_01")?.uv_template_version).toBe("1.1.0");
  });

  it("passes valid registered vehicle + slot + uv_template_version", () => {
    const res = validateTargetAgainstRegistry(makeTarget());
    expect(res.errors).toEqual([]);
    expect(res.warnings).toEqual([]);
    expect(res.profile?.vehicle_id).toBe("sample_coupe_01");
  });

  it("rejects unsupported livery_slot and uv_template_version mismatch", () => {
    const badSlot = validateTargetAgainstRegistry(
      makeTarget({ livery_slot: "livery_99_invalid" })
    );
    expect(badSlot.errors.map((e) => e.code)).toContain("UNSUPPORTED_LIVERY_SLOT");

    const badUv = validateTargetAgainstRegistry(
      makeTarget({ vehicle_id: "gt_widebody_01", uv_template_version: "1.0.0" })
    );
    expect(badUv.errors.map((e) => e.code)).toContain("UV_TEMPLATE_VERSION_MISMATCH");
  });

  it("warns on unregistered vehicle by default and rejects when strictRegistry=true", () => {
    const target = makeTarget({ vehicle_id: "custom_mod_car" });

    const permissive = validateTargetAgainstRegistry(target, false);
    expect(permissive.errors).toEqual([]);
    expect(permissive.warnings.map((w) => w.code)).toContain("UNREGISTERED_VEHICLE_ID");

    const strict = validateTargetAgainstRegistry(target, true);
    expect(strict.errors.map((e) => e.code)).toContain("UNREGISTERED_VEHICLE_ID");
  });
});
