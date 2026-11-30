const DB_NAME = 'arch3d_assets_db';
const DB_VERSION = 1;
const STORE_NAME = 'files';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available in this environment.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function makeIdbRef(projectId: string, filename: string): string {
  return `idb://${projectId}/${filename}`;
}

export function isIdbRef(value?: string): value is string {
  return Boolean(value && value.startsWith('idb://'));
}

export async function saveIdbAsset(ref: string, blob: Blob): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(blob, ref);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function getIdbAsset(ref: string): Promise<Blob | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(ref);
    req.onsuccess = () => {
      db.close();
      resolve((req.result as Blob | undefined) ?? null);
    };
    req.onerror = () => {
      db.close();
      reject(req.error);
    };
  });
}

export async function deleteProjectIdbAssets(projectId: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const db = await openDb();
  const prefix = `idb://${projectId}/`;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (cursor) {
        if (typeof cursor.key === 'string' && cursor.key.startsWith(prefix)) {
          cursor.delete();
        }
        cursor.continue();
      }
    };
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function clearAllIdbAssets(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).clear();
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

/**
 * Resolves a project asset URL: returns direct path/data URL as-is,
 * or converts an `idb://...` key into a temporary browser `blob:` URL.
 */
export async function resolveAssetUrl(
  ref?: string
): Promise<{ url: string | null; isBlob: boolean }> {
  if (!ref) return { url: null, isBlob: false };
  if (!isIdbRef(ref)) return { url: ref, isBlob: false };
  try {
    const blob = await getIdbAsset(ref);
    if (!blob) return { url: null, isBlob: false };
    return { url: URL.createObjectURL(blob), isBlob: true };
  } catch {
    return { url: null, isBlob: false };
  }
}
