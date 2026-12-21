const SHA256_PREFIX = "sha256:";
const SHA256_PATTERN = /^sha256:[a-f0-9]{64}$/;

export function formatSha256(hex: string): string {
  const normalized = hex.trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(normalized)) {
    throw new Error(`Invalid SHA-256 hex digest: ${hex}`);
  }
  return `${SHA256_PREFIX}${normalized}`;
}

export function isValidSha256String(value: string): boolean {
  return SHA256_PATTERN.test(value);
}

export function parseSha256Hex(value: string): string {
  if (!isValidSha256String(value)) {
    throw new Error(`Expected sha256:<64-hex> string, got '${value}'`);
  }
  return value.slice(SHA256_PREFIX.length);
}

/**
 * Computes SHA-256 digest in 'sha256:<hex>' format using Web Crypto API
 * (available in Node.js >= 20 globalThis.crypto and modern browsers).
 */
export async function sha256Bytes(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const hashBuffer = await globalThis.crypto.subtle.digest("SHA-256", copy);
  const hashArray = new Uint8Array(hashBuffer);
  let hex = "";
  for (let i = 0; i < hashArray.length; i++) {
    hex += (hashArray[i] ?? 0).toString(16).padStart(2, "0");
  }
  return `${SHA256_PREFIX}${hex}`;
}

export async function sha256Text(text: string): Promise<string> {
  const encoded = new TextEncoder().encode(text);
  return sha256Bytes(encoded);
}
