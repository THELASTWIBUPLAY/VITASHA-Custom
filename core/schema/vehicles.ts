import type { ColorSpace, TargetSpec, ValidationIssue } from "./types.js";

export interface VehicleProfile {
  vehicle_id: string;
  display_name: string;
  uv_template_version: string;
  supported_slots: string[];
  supported_resolutions: number[];
  default_color_space: ColorSpace;
  uv_zones_ref: string;
  notes: string;
}

/**
 * Centralized synthetic/reference vehicle target registry for GTA 6 Xbox Series 1.0.2.1.
 * Contains zero original game assets or proprietary identifiers.
 */
export const VEHICLE_REGISTRY: readonly VehicleProfile[] = [
  {
    vehicle_id: "sample_coupe_01",
    display_name: "ITASHA Reference Coupe 01",
    uv_template_version: "1.0.0",
    supported_slots: ["livery_01", "livery_02", "livery_custom"],
    supported_resolutions: [2048, 4096],
    default_color_space: "sRGB",
    uv_zones_ref: "samples/reference-vehicle-uv/uv_zones.json",
    notes: "Primary 2-door reference coupe matching samples/reference-vehicle-uv.",
  },
  {
    vehicle_id: "drift_sedan_01",
    display_name: "Reference Drift Sedan 01",
    uv_template_version: "1.0.0",
    supported_slots: ["livery_01", "livery_drift", "livery_street"],
    supported_resolutions: [2048, 4096],
    default_color_space: "sRGB",
    uv_zones_ref: "samples/reference-vehicle-uv/uv_zones.json",
    notes: "4-door drift reference profile sharing normalized UV zone conventions.",
  },
  {
    vehicle_id: "gt_widebody_01",
    display_name: "Reference GT Widebody 01",
    uv_template_version: "1.1.0",
    supported_slots: ["livery_01", "livery_race", "livery_gt"],
    supported_resolutions: [2048, 4096],
    default_color_space: "sRGB",
    uv_zones_ref: "samples/reference-vehicle-uv/uv_zones.json",
    notes: "Widebody track reference profile requiring uv_template_version 1.1.0.",
  },
] as const;

export function getVehicleProfile(vehicleId: string): VehicleProfile | undefined {
  return VEHICLE_REGISTRY.find((v) => v.vehicle_id === vehicleId);
}

export interface TargetRegistryCheckResult {
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  profile?: VehicleProfile;
}

/**
 * Validates a TargetSpec against VEHICLE_REGISTRY.
 * - Unknown vehicle_id: error when strictRegistry=true, warning otherwise.
 * - Known vehicle_id: strictly checks supported_slots and uv_template_version.
 */
export function validateTargetAgainstRegistry(
  target: TargetSpec,
  strictRegistry = false
): TargetRegistryCheckResult {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  const profile = getVehicleProfile(target.vehicle_id);

  if (!profile) {
    const issue: ValidationIssue = {
      code: "UNREGISTERED_VEHICLE_ID",
      path: "/target/vehicle_id",
      message: `Vehicle '${target.vehicle_id}' is not in VEHICLE_REGISTRY (${VEHICLE_REGISTRY.map((v) => v.vehicle_id).join(", ")})`,
    };
    if (strictRegistry) errors.push(issue);
    else warnings.push(issue);
    return { errors, warnings };
  }

  if (!profile.supported_slots.includes(target.livery_slot)) {
    errors.push({
      code: "UNSUPPORTED_LIVERY_SLOT",
      path: "/target/livery_slot",
      message: `Slot '${target.livery_slot}' is not supported for '${profile.vehicle_id}' (allowed: ${profile.supported_slots.join(", ")})`,
    });
  }

  if (target.uv_template_version !== profile.uv_template_version) {
    errors.push({
      code: "UV_TEMPLATE_VERSION_MISMATCH",
      path: "/target/uv_template_version",
      message: `Vehicle '${profile.vehicle_id}' expects uv_template_version '${profile.uv_template_version}', got '${target.uv_template_version}'`,
    });
  }

  return { errors, warnings, profile };
}
