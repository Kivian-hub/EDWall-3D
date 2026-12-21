const DB_NAME = '3d-portal-mesh-cache-v1';
const STORE = 'meshes';

function budgetBytes() {
  const isMobile = (navigator.maxTouchPoints > 0 && window.innerWidth < 960) || /Android|iPhone|iPad/i.test(navigator.userAgent);
  return isMobile ? 110 * 1024 * 1024 : 320 * 1024 * 1024;
}

function openDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 2);
      req.onupgradeneeded = () => {
        const db = req.result;
        const store = db.objectStoreNames.contains(STORE)
          ? req.transaction.objectStore(STORE)
          : db.createObjectStore(STORE, { keyPath: 'key' });
        store.createIndex('ageAndSize', ['usedAt', 'size']);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => {
        req.onsuccess = () => req.result.close();
        resolve(null);
      };
    } catch {
      resolve(null);
    }
  });
}

export async function getCachedMesh(key) {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readonly');
      tx.oncomplete = () => db.close();
      tx.onabort = () => db.close();
      const req = tx.objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result?.buffer || null);
      req.onerror = () => resolve(null);
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function putCachedMesh(key, buffer) {
  const size = buffer?.size ?? buffer?.byteLength;
  if (!size || size > budgetBytes() * 0.75) return;
  const db = await openDb();
  if (!db) return;
  const limit = budgetBytes();
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const items = [];
      let total = size;
      const listReq = store.index('ageAndSize').openKeyCursor();
      listReq.onsuccess = () => {
        const cursor = listReq.result;
        if (cursor) {
          if (cursor.primaryKey !== key) {
            const size = cursor.key[1];
            items.push({ key: cursor.primaryKey, size });
            total += size;
          }
          cursor.continue();
          return;
        }
        for (const old of items) {
          if (total <= limit) break;
          store.delete(old.key);
          total -= old.size || 0;
        }
        store.put({ key, size, usedAt: Date.now(), buffer });
      };
      tx.oncomplete = tx.onabort = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function clearMeshCache() {
  const db = await openDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).clear();
      tx.oncomplete = tx.onabort = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}
