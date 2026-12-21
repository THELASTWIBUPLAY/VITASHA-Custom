import type { ByokProviderId } from "./types.js";

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export class MemoryKeyStorage implements KeyValueStorage {
  private readonly store = new Map<string, string>();
  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
}

export function maskApiKey(apiKey: string): string {
  const trimmed = apiKey.trim();
  if (!trimmed) return "(not set)";
  if (trimmed.length <= 8) return "••••••••";
  return `${trimmed.slice(0, 4)}••••••••${trimmed.slice(-4)}`;
}

const STORAGE_PREFIX = "itasha_custom.byok.key.";

export interface StoredProviderKey {
  providerId: ByokProviderId;
  apiKey: string;
  endpointUrl?: string;
  model?: string;
}

/**
 * Local-only API key store. Keys stay exclusively in browser localStorage / in-memory storage
 * and are never included in exported .g6decal manifests or mod packages.
 */
export class ByokKeyStore {
  constructor(private readonly storage: KeyValueStorage) {}

  saveKey(entry: StoredProviderKey): void {
    const trimmedKey = entry.apiKey.trim();
    if (!trimmedKey) {
      throw new Error("API key cannot be empty.");
    }
    this.storage.setItem(
      `${STORAGE_PREFIX}${entry.providerId}`,
      JSON.stringify({
        providerId: entry.providerId,
        apiKey: trimmedKey,
        endpointUrl: entry.endpointUrl?.trim() || undefined,
        model: entry.model?.trim() || undefined,
      })
    );
  }

  loadKey(providerId: ByokProviderId): StoredProviderKey | null {
    const raw = this.storage.getItem(`${STORAGE_PREFIX}${providerId}`);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as StoredProviderKey;
      if (!parsed.apiKey) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  clearKey(providerId: ByokProviderId): void {
    this.storage.removeItem(`${STORAGE_PREFIX}${providerId}`);
  }

  clearAll(providers: ByokProviderId[]): void {
    for (const p of providers) {
      this.clearKey(p);
    }
  }
}
