import { sha256Bytes, sha256Text } from "../schema/checksum.js";
import { parsePngHeader } from "../schema/png.js";
import { encodeRgbaPng } from "../schema/pngEncoder.js";
import type {
  ByokConnectionTestResult,
  ByokCostEstimate,
  ByokOperation,
  ByokProviderAdapter,
  ByokProviderConfig,
  ByokRequest,
  ByokResult,
} from "./types.js";
import { maskApiKey } from "./keystore.js";

function parseHexColor(hex?: string): [number, number, number] {
  const clean = (hex ?? "#ec4899").replace("#", "");
  if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return [r, g, b];
    }
  }
  return [236, 72, 153];
}

function validateByokRequest(request: ByokRequest): void {
  if (!request.sourceImagePng || request.sourceImagePng.byteLength === 0) {
    throw new Error("BYOK request requires non-empty sourceImagePng.");
  }
  parsePngHeader(request.sourceImagePng);

  if (request.operation === "inpaint_outpaint") {
    if (!request.maskImagePng || request.maskImagePng.byteLength === 0) {
      throw new Error("Operation 'inpaint_outpaint' requires UV maskImagePng.");
    }
    parsePngHeader(request.maskImagePng);
  }
}

async function buildPromptHash(request: ByokRequest): Promise<string> {
  const canonical = JSON.stringify({
    operation: request.operation,
    prompt: request.prompt ?? "",
    targetHexColor: request.targetHexColor ?? "",
    upscaleFactor: request.upscaleFactor ?? 2,
    maskRef: request.maskRef ?? "",
  });
  return sha256Text(canonical);
}

/**
 * Deterministic local stub adapter for testing and offline development without any API key.
 */
export class MockByokProvider implements ByokProviderAdapter {
  readonly providerId = "mock-local" as const;
  readonly displayName = "Mock Local Stub (Offline Test)";
  readonly requiresApiKey = false;

  async testConnection(config: ByokProviderConfig): Promise<ByokConnectionTestResult> {
    return {
      ok: true,
      providerId: this.providerId,
      maskedKey: config.apiKey ? maskApiKey(config.apiKey) : "offline-stub",
      latencyMs: 1,
      message: "Mock BYOK adapter ready (zero network calls, zero cost).",
    };
  }

  estimateCost(request: ByokRequest): ByokCostEstimate {
    return {
      providerId: this.providerId,
      operation: request.operation,
      estimatedUsd: 0,
      currency: "USD",
      warningLevel: "none",
      summary: `Mock stub for ${request.operation}: $0.00 (local deterministic PNG synthesis).`,
    };
  }

  async execute(request: ByokRequest, _config?: ByokProviderConfig): Promise<ByokResult> {
    validateByokRequest(request);
    const srcHeader = parsePngHeader(request.sourceImagePng);

    let outW = request.targetWidth ?? srcHeader.width;
    let outH = request.targetHeight ?? srcHeader.height;
    if (request.operation === "upscale") {
      const factor = request.upscaleFactor ?? 2;
      outW = Math.min(4096, srcHeader.width * factor);
      outH = Math.min(4096, srcHeader.height * factor);
    }

    const rgba = new Uint8Array(outW * outH * 4);
    const [tintR, tintG, tintB] = parseHexColor(request.targetHexColor);

    for (let y = 0; y < outH; y++) {
      for (let x = 0; x < outW; x++) {
        const idx = (y * outW + x) * 4;
        const border = x < 8 || y < 8 || x >= outW - 8 || y >= outH - 8;

        if (request.operation === "remove_background") {
          const inSubject =
            x > outW * 0.18 && x < outW * 0.82 && y > outH * 0.18 && y < outH * 0.82;
          rgba[idx] = inSubject ? tintR : 0;
          rgba[idx + 1] = inSubject ? tintG : 0;
          rgba[idx + 2] = inSubject ? tintB : 0;
          rgba[idx + 3] = inSubject ? 255 : 0;
        } else if (request.operation === "color_match") {
          rgba[idx] = border ? 255 : tintR;
          rgba[idx + 1] = border ? 255 : tintG;
          rgba[idx + 2] = border ? 255 : tintB;
          rgba[idx + 3] = 255;
        } else if (request.operation === "inpaint_outpaint") {
          const checker = ((x >> 4) + (y >> 4)) % 2 === 0;
          rgba[idx] = checker ? tintR : Math.min(255, tintR + 40);
          rgba[idx + 1] = checker ? tintG : Math.min(255, tintG + 40);
          rgba[idx + 2] = checker ? tintB : 245;
          rgba[idx + 3] = 240;
        } else {
          // upscale
          const grad = Math.floor((x / Math.max(1, outW)) * 255);
          rgba[idx] = border ? 56 : grad;
          rgba[idx + 1] = border ? 189 : tintG;
          rgba[idx + 2] = border ? 248 : tintB;
          rgba[idx + 3] = 255;
        }
      }
    }

    const imagePng = encodeRgbaPng(outW, outH, rgba);
    const assetSha256 = await sha256Bytes(imagePng);
    const promptHash = await buildPromptHash(request);

    return {
      imagePng,
      width: outW,
      height: outH,
      metadata: {
        ai_assisted: true,
        prompt_hash: promptHash,
        mask_ref: request.maskRef,
        provider_id: this.providerId,
        asset_sha256: assetSha256,
        operation: request.operation,
      },
    };
  }
}

const REMOTE_COST_MAP: Record<ByokOperation, number> = {
  remove_background: 0.02,
  color_match: 0.02,
  upscale: 0.04,
  inpaint_outpaint: 0.08,
};

/**
 * Direct client-to-provider BYOK adapter for OpenAI-compatible image endpoints.
 * Keys are sent only in the direct fetch Authorization header and never to any studio server.
 */
export class OpenAiCompatibleByokProvider implements ByokProviderAdapter {
  readonly providerId = "openai-compatible" as const;
  readonly displayName = "OpenAI-Compatible Images API (Direct BYOK)";
  readonly requiresApiKey = true;

  constructor(private readonly fetchImpl: typeof fetch = globalThis.fetch) {}

  async testConnection(config: ByokProviderConfig): Promise<ByokConnectionTestResult> {
    const start = Date.now();
    if (!config.apiKey.trim()) {
      return {
        ok: false,
        providerId: this.providerId,
        maskedKey: "(not set)",
        latencyMs: 0,
        message: "API key is required for OpenAI-Compatible provider.",
      };
    }

    const baseUrl = (config.endpointUrl ?? "https://api.openai.com/v1").replace(/\/+$/, "");
    try {
      const resp = await this.fetchImpl(`${baseUrl}/models`, {
        method: "GET",
        headers: { Authorization: `Bearer ${config.apiKey.trim()}` },
      });
      const latencyMs = Date.now() - start;
      if (!resp.ok) {
        return {
          ok: false,
          providerId: this.providerId,
          maskedKey: maskApiKey(config.apiKey),
          latencyMs,
          message: `Provider returned HTTP ${resp.status}`,
        };
      }
      return {
        ok: true,
        providerId: this.providerId,
        maskedKey: maskApiKey(config.apiKey),
        latencyMs,
        message: "Connected directly to provider endpoint.",
      };
    } catch (err) {
      return {
        ok: false,
        providerId: this.providerId,
        maskedKey: maskApiKey(config.apiKey),
        latencyMs: Date.now() - start,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }

  estimateCost(request: ByokRequest): ByokCostEstimate {
    const usd = REMOTE_COST_MAP[request.operation];
    return {
      providerId: this.providerId,
      operation: request.operation,
      estimatedUsd: usd,
      currency: "USD",
      warningLevel: usd >= 0.06 ? "high" : "moderate",
      summary: `Estimated provider charge ~$${usd.toFixed(2)} USD for ${request.operation}.`,
    };
  }

  async execute(request: ByokRequest, config: ByokProviderConfig): Promise<ByokResult> {
    validateByokRequest(request);
    if (!config.apiKey.trim()) {
      throw new Error("Missing local BYOK API key for OpenAI-Compatible provider.");
    }

    const baseUrl = (config.endpointUrl ?? "https://api.openai.com/v1").replace(/\/+$/, "");
    const form = new FormData();
    const srcCopy = new Uint8Array(request.sourceImagePng.byteLength);
    srcCopy.set(request.sourceImagePng);
    form.append("image", new Blob([srcCopy], { type: "image/png" }), "source.png");
    if (request.maskImagePng) {
      const maskCopy = new Uint8Array(request.maskImagePng.byteLength);
      maskCopy.set(request.maskImagePng);
      form.append("mask", new Blob([maskCopy], { type: "image/png" }), "mask.png");
    }
    form.append(
      "prompt",
      request.prompt?.trim() ||
        `ITASHA vehicle livery ${request.operation} cleanly within UV region`
    );
    form.append("model", config.model ?? "gpt-image-1");
    form.append("response_format", "b64_json");

    const resp = await this.fetchImpl(`${baseUrl}/images/edits`, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.apiKey.trim()}` },
      body: form,
    });

    if (!resp.ok) {
      throw new Error(`OpenAI-compatible endpoint failed with HTTP ${resp.status}`);
    }

    const payload = (await resp.json()) as { data?: Array<{ b64_json?: string }> };
    const b64 = payload.data?.[0]?.b64_json;
    if (!b64) {
      throw new Error("Provider response missing data[0].b64_json");
    }

    const binary = atob(b64);
    const outBytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      outBytes[i] = binary.charCodeAt(i);
    }

    const hdr = parsePngHeader(outBytes);
    const assetSha256 = await sha256Bytes(outBytes);
    const promptHash = await buildPromptHash(request);

    return {
      imagePng: outBytes,
      width: hdr.width,
      height: hdr.height,
      metadata: {
        ai_assisted: true,
        prompt_hash: promptHash,
        mask_ref: request.maskRef,
        provider_id: this.providerId,
        asset_sha256: assetSha256,
        operation: request.operation,
      },
    };
  }
}

/**
 * Direct client-to-provider BYOK adapter for Stability-compatible REST endpoints.
 */
export class StabilityCompatibleByokProvider implements ByokProviderAdapter {
  readonly providerId = "stability-compatible" as const;
  readonly displayName = "Stability-Compatible REST (Direct BYOK)";
  readonly requiresApiKey = true;

  constructor(private readonly fetchImpl: typeof fetch = globalThis.fetch) {}

  async testConnection(config: ByokProviderConfig): Promise<ByokConnectionTestResult> {
    const start = Date.now();
    if (!config.apiKey.trim()) {
      return {
        ok: false,
        providerId: this.providerId,
        maskedKey: "(not set)",
        latencyMs: 0,
        message: "API key is required for Stability-Compatible provider.",
      };
    }

    const baseUrl = (config.endpointUrl ?? "https://api.stability.ai/v2beta").replace(/\/+$/, "");
    try {
      const resp = await this.fetchImpl(`${baseUrl}/user/account`, {
        method: "GET",
        headers: { Authorization: `Bearer ${config.apiKey.trim()}` },
      });
      const latencyMs = Date.now() - start;
      return {
        ok: resp.ok,
        providerId: this.providerId,
        maskedKey: maskApiKey(config.apiKey),
        latencyMs,
        message: resp.ok
          ? "Connected directly to Stability-compatible endpoint."
          : `Provider returned HTTP ${resp.status}`,
      };
    } catch (err) {
      return {
        ok: false,
        providerId: this.providerId,
        maskedKey: maskApiKey(config.apiKey),
        latencyMs: Date.now() - start,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }

  estimateCost(request: ByokRequest): ByokCostEstimate {
    const usd = REMOTE_COST_MAP[request.operation];
    return {
      providerId: this.providerId,
      operation: request.operation,
      estimatedUsd: usd,
      currency: "USD",
      warningLevel: usd >= 0.06 ? "high" : "moderate",
      summary: `Estimated Stability credits ~$${usd.toFixed(2)} USD for ${request.operation}.`,
    };
  }

  async execute(request: ByokRequest, config: ByokProviderConfig): Promise<ByokResult> {
    validateByokRequest(request);
    if (!config.apiKey.trim()) {
      throw new Error("Missing local BYOK API key for Stability-Compatible provider.");
    }

    const baseUrl = (config.endpointUrl ?? "https://api.stability.ai/v2beta").replace(/\/+$/, "");
    const endpointMap: Record<ByokOperation, string> = {
      remove_background: `${baseUrl}/stable-image/edit/remove-background`,
      upscale: `${baseUrl}/stable-image/upscale/conservative`,
      inpaint_outpaint: `${baseUrl}/stable-image/edit/inpaint`,
      color_match: `${baseUrl}/stable-image/edit/search-and-recolor`,
    };

    const form = new FormData();
    const srcCopy = new Uint8Array(request.sourceImagePng.byteLength);
    srcCopy.set(request.sourceImagePng);
    form.append("image", new Blob([srcCopy], { type: "image/png" }), "source.png");
    if (request.maskImagePng) {
      const maskCopy = new Uint8Array(request.maskImagePng.byteLength);
      maskCopy.set(request.maskImagePng);
      form.append("mask", new Blob([maskCopy], { type: "image/png" }), "mask.png");
    }
    if (request.prompt) {
      form.append("prompt", request.prompt);
    }
    form.append("output_format", "png");

    const resp = await this.fetchImpl(endpointMap[request.operation], {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey.trim()}`,
        Accept: "image/png",
      },
      body: form,
    });

    if (!resp.ok) {
      throw new Error(`Stability-compatible endpoint failed with HTTP ${resp.status}`);
    }

    const outBytes = new Uint8Array(await resp.arrayBuffer());
    const hdr = parsePngHeader(outBytes);
    const assetSha256 = await sha256Bytes(outBytes);
    const promptHash = await buildPromptHash(request);

    return {
      imagePng: outBytes,
      width: hdr.width,
      height: hdr.height,
      metadata: {
        ai_assisted: true,
        prompt_hash: promptHash,
        mask_ref: request.maskRef,
        provider_id: this.providerId,
        asset_sha256: assetSha256,
        operation: request.operation,
      },
    };
  }
}

export function createByokAdapter(
  providerId: ByokProviderConfig["providerId"],
  fetchImpl?: typeof fetch
): ByokProviderAdapter {
  switch (providerId) {
    case "mock-local":
      return new MockByokProvider();
    case "openai-compatible":
      return new OpenAiCompatibleByokProvider(fetchImpl);
    case "stability-compatible":
      return new StabilityCompatibleByokProvider(fetchImpl);
  }
}
