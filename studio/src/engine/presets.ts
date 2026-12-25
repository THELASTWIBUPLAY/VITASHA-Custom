import type { RecipeDocument } from "../../../core/schema/types.js";

export interface SavedStudioPresetSummary {
  id: string;
  name: string;
  savedAt: string;
  vehicleId: string;
  vehicleLabel: string;
  liverySlot: string;
  resolutionSize: 2048 | 4096;
  targetHash?: string;
  maskHash?: string;
  layerCount: number;
  thumbnailDataUrl?: string;
}

export interface SavedStudioPreset extends SavedStudioPresetSummary {
  projectId: string;
  author: string;
  recipe: RecipeDocument;
  assets: Array<{ ref: string; bytes: Uint8Array }>;
}

const DB_NAME = "vitasha_studio_v1";
const STORE_NAME = "presets";
const MEMORY_FALLBACK = new Map<string, SavedStudioPreset>();

function hasIndexedDb(): boolean {
  return typeof indexedDB !== "undefined";
}

function openPresetDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB open failed"));
  });
}

export async function saveStudioPreset(preset: SavedStudioPreset): Promise<void> {
  if (!hasIndexedDb()) {
    MEMORY_FALLBACK.set(preset.id, preset);
    return;
  }
  const db = await openPresetDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(preset);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Failed saving preset"));
    });
  } finally {
    db.close();
  }
}

export async function listStudioPresets(): Promise<SavedStudioPreset[]> {
  if (!hasIndexedDb()) {
    return Array.from(MEMORY_FALLBACK.values()).sort((a, b) =>
      b.savedAt.localeCompare(a.savedAt)
    );
  }
  const db = await openPresetDb();
  try {
    const items = await new Promise<SavedStudioPreset[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as SavedStudioPreset[]) ?? []);
      req.onerror = () => reject(req.error ?? new Error("Failed listing presets"));
    });
    return items.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  } finally {
    db.close();
  }
}

export async function deleteStudioPreset(id: string): Promise<void> {
  if (!hasIndexedDb()) {
    MEMORY_FALLBACK.delete(id);
    return;
  }
  const db = await openPresetDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Failed deleting preset"));
    });
  } finally {
    db.close();
  }
}
