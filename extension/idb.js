import { migrationRecord, shotsToDelete } from "./capture-rules.js";

const DB_VERSION = 3;

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("wholepage", DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("shots")) db.createObjectStore("shots");
      const store = request.transaction.objectStore("shots");
      const cursor = store.openCursor();
      cursor.onsuccess = () => {
        const current = cursor.result;
        if (!current) return;
        const next = migrationRecord(current.value);
        if (next !== current.value) current.update(next);
        current.continue();
      };
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function putShot(id, value) {
  const db = await openDb();
  const stored = migrationRecord(value);
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction("shots", "readwrite");
      const store = tx.objectStore("shots");
      store.put(stored, id);
      const keysRequest = store.getAllKeys();
      const valuesRequest = store.getAll();
      tx.oncomplete = () => {
        const records = keysRequest.result.map((key, index) => {
          const item = valuesRequest.result[index] || {};
          return { key, created: Number(item.created) || 0, ok: Boolean(item.blob) };
        });
        const extra = shotsToDelete(records);
        if (!extra.length) {
          resolve();
          return;
        }
        const cleanup = db.transaction("shots", "readwrite");
        for (const key of extra) cleanup.objectStore("shots").delete(key);
        cleanup.oncomplete = () => resolve();
        cleanup.onerror = () => reject(cleanup.error);
      };
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function getShot(id) {
  const db = await openDb();
  const value = await new Promise((resolve, reject) => {
    const tx = db.transaction("shots", "readonly");
    const request = tx.objectStore("shots").get(id);
    request.onsuccess = () => resolve(migrationRecord(request.result ?? null));
    request.onerror = () => reject(request.error);
  });
  db.close();
  return value;
}

export async function deleteShot(id) {
  const db = await openDb();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction("shots", "readwrite");
      tx.objectStore("shots").delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
