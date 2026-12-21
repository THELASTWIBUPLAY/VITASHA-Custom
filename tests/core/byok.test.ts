import { describe, expect, it } from "vitest";
import {
  ByokKeyStore,
  MemoryKeyStorage,
  MockByokProvider,
  OpenAiCompatibleByokProvider,
  StabilityCompatibleByokProvider,
  createByokAdapter,
  maskApiKey,
} from "../../core/byok/index.js";
import { encodeRgbaPng, parsePngHeader, sha256Bytes } from "../../core/schema/index.js";

function makeSamplePng(w = 64, h = 64): Uint8Array {
  const rgba = new Uint8Array(w * h * 4);
  rgba.fill(200);
  return encodeRgbaPng(w, h, rgba);
}

describe("BYOK AI Adapters & Local Keystore", () => {
  it("stores, masks, loads, and clears API keys locally without exposing raw key in mask", () => {
    const store = new ByokKeyStore(new MemoryKeyStorage());
    store.saveKey({
      providerId: "openai-compatible",
      apiKey: "sk-test-secret-987654321",
      model: "gpt-image-1",
    });

    const loaded = store.loadKey("openai-compatible");
    expect(loaded?.apiKey).toBe("sk-test-secret-987654321");
    expect(maskApiKey(loaded!.apiKey)).toBe("sk-t••••••••4321");
    expect(maskApiKey("")).toBe("(not set)");

    store.clearKey("openai-compatible");
    expect(store.loadKey("openai-compatible")).toBeNull();
  });

  it("runs all 4 BYOK operations on MockByokProvider without any real API key", async () => {
    const adapter = createByokAdapter("mock-local");
    const src = makeSamplePng(64, 64);
    const mask = makeSamplePng(64, 64);

    const conn = await adapter.testConnection({ providerId: "mock-local", apiKey: "" });
    expect(conn.ok).toBe(true);

    const est = adapter.estimateCost({ operation: "upscale", sourceImagePng: src });
    expect(est.estimatedUsd).toBe(0);
    expect(est.warningLevel).toBe("none");

    const bgRes = await adapter.execute(
      { operation: "remove_background", sourceImagePng: src },
      { providerId: "mock-local", apiKey: "" }
    );
    expect(parsePngHeader(bgRes.imagePng)).toMatchObject({ width: 64, height: 64 });
    expect(bgRes.metadata.asset_sha256).toBe(await sha256Bytes(bgRes.imagePng));
    expect(bgRes.metadata.ai_assisted).toBe(true);

    const upRes = await adapter.execute(
      { operation: "upscale", sourceImagePng: src, upscaleFactor: 2 },
      { providerId: "mock-local", apiKey: "" }
    );
    expect(upRes.width).toBe(128);
    expect(upRes.height).toBe(128);

    const cmRes = await adapter.execute(
      { operation: "color_match", sourceImagePng: src, targetHexColor: "#38bdf8" },
      { providerId: "mock-local", apiKey: "" }
    );
    expect(cmRes.metadata.operation).toBe("color_match");

    const inpRes = await adapter.execute(
      {
        operation: "inpaint_outpaint",
        sourceImagePng: src,
        maskImagePng: mask,
        maskRef: "assets/uv_mask_hood.png",
        prompt: "seamless sakura decal edge",
      },
      { providerId: "mock-local", apiKey: "" }
    );
    expect(inpRes.metadata.mask_ref).toBe("assets/uv_mask_hood.png");
    expect(inpRes.metadata.prompt_hash).toMatch(/^sha256:[a-f0-9]{64}$/);
  });

  it("rejects inpaint_outpaint when UV mask is missing", async () => {
    const adapter = new MockByokProvider();
    await expect(
      adapter.execute(
        { operation: "inpaint_outpaint", sourceImagePng: makeSamplePng() },
        { providerId: "mock-local", apiKey: "" }
      )
    ).rejects.toThrow(/requires UV maskImagePng/i);
  });

  it("supports OpenAI-compatible and Stability-compatible adapters with mocked direct fetch", async () => {
    const fakePng = makeSamplePng(32, 32);
    const fakePngB64 = Buffer.from(fakePng).toString("base64");

    const mockOpenAiFetch: typeof fetch = async (url, init) => {
      const auth = new Headers(init?.headers).get("Authorization");
      expect(auth).toBe("Bearer sk-direct-client-key");
      if (String(url).endsWith("/models")) {
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ data: [{ b64_json: fakePngB64 }] }), { status: 200 });
    };

    const oai = new OpenAiCompatibleByokProvider(mockOpenAiFetch);
    const conn = await oai.testConnection({
      providerId: "openai-compatible",
      apiKey: "sk-direct-client-key",
    });
    expect(conn.ok).toBe(true);
    expect(conn.maskedKey).toBe("sk-d••••••••-key");

    const cost = oai.estimateCost({
      operation: "inpaint_outpaint",
      sourceImagePng: fakePng,
      maskImagePng: fakePng,
    });
    expect(cost.warningLevel).toBe("high");

    const oaiOut = await oai.execute(
      { operation: "color_match", sourceImagePng: fakePng, prompt: "match body cyan" },
      { providerId: "openai-compatible", apiKey: "sk-direct-client-key" }
    );
    expect(oaiOut.metadata.asset_sha256).toBe(await sha256Bytes(fakePng));

    const mockStabilityFetch: typeof fetch = async (_url, init) => {
      const auth = new Headers(init?.headers).get("Authorization");
      expect(auth).toBe("Bearer sk-stab-key");
      const copy = new Uint8Array(fakePng.byteLength);
      copy.set(fakePng);
      return new Response(copy, { status: 200, headers: { "Content-Type": "image/png" } });
    };

    const stab = new StabilityCompatibleByokProvider(mockStabilityFetch);
    const stabOut = await stab.execute(
      { operation: "remove_background", sourceImagePng: fakePng },
      { providerId: "stability-compatible", apiKey: "sk-stab-key" }
    );
    expect(stabOut.width).toBe(32);
    expect(stabOut.metadata.provider_id).toBe("stability-compatible");
  });
});
