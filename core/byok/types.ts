export type ByokOperation =
  | "remove_background"
  | "upscale"
  | "color_match"
  | "inpaint_outpaint";

export type ByokProviderId = "mock-local" | "openai-compatible" | "stability-compatible";

export interface ByokProviderConfig {
  providerId: ByokProviderId;
  /** Stored locally in client only; never persisted to preset/export manifests or studio server. */
  apiKey: string;
  endpointUrl?: string;
  model?: string;
}

export interface ByokRequest {
  operation: ByokOperation;
  sourceImagePng: Uint8Array;
  /** Optional UV mask PNG (required for inpaint_outpaint). */
  maskImagePng?: Uint8Array;
  maskRef?: string;
  prompt?: string;
  targetHexColor?: string;
  upscaleFactor?: 2 | 4;
  targetWidth?: number;
  targetHeight?: number;
}

export interface ByokCostEstimate {
  providerId: ByokProviderId;
  operation: ByokOperation;
  estimatedUsd: number;
  currency: "USD";
  warningLevel: "none" | "moderate" | "high";
  summary: string;
}

export interface ByokConnectionTestResult {
  ok: boolean;
  providerId: ByokProviderId;
  maskedKey: string;
  latencyMs: number;
  message: string;
}

export interface ByokAssetMetadata {
  ai_assisted: true;
  prompt_hash: string;
  mask_ref?: string;
  provider_id: ByokProviderId;
  asset_sha256: string;
  operation: ByokOperation;
}

export interface ByokResult {
  imagePng: Uint8Array;
  width: number;
  height: number;
  metadata: ByokAssetMetadata;
}

export interface ByokProviderAdapter {
  readonly providerId: ByokProviderId;
  readonly displayName: string;
  readonly requiresApiKey: boolean;
  testConnection(config: ByokProviderConfig): Promise<ByokConnectionTestResult>;
  estimateCost(request: ByokRequest): ByokCostEstimate;
  execute(request: ByokRequest, config: ByokProviderConfig): Promise<ByokResult>;
}
