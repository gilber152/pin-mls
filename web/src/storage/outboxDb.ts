const OUTBOX_DB_NAME = 'pin_mls_outbox_v1';
const OUTBOX_DB_VERSION = 1;
const OUTBOX_STORE = 'outbox';

export interface OutboxItem {
  clientMsgId: string;
  groupIdB64: string;
  peerPin: string;
  displayText: string;
  wireText: string;
  attachment?: unknown;
  silent?: boolean;
  createdAtMs: number;
  attempts: number;
  lastError?: string;
  cachedEpoch?: number;
  cachedCiphertextB64?: string;
  cachedSentAtMs?: number;
}

function openOutboxDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB no disponible'));
      return;
    }
    const req = indexedDB.open(OUTBOX_DB_NAME, OUTBOX_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(OUTBOX_STORE)) {
        db.createObjectStore(OUTBOX_STORE, { keyPath: 'clientMsgId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadOutboxItems(): Promise<OutboxItem[]> {
  try {
    const db = await openOutboxDb();
    return await new Promise<OutboxItem[]>((resolve, reject) => {
      const tx = db.transaction(OUTBOX_STORE, 'readonly');
      const req = tx.objectStore(OUTBOX_STORE).getAll();
      req.onsuccess = () => {
        const raw = (req.result as OutboxItem[] | undefined) ?? [];
        raw.sort((a, b) => a.createdAtMs - b.createdAtMs);
        resolve(raw);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function putOutboxItem(item: OutboxItem): Promise<void> {
  const db = await openOutboxDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(OUTBOX_STORE, 'readwrite');
    tx.objectStore(OUTBOX_STORE).put(item);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteOutboxItem(clientMsgId: string): Promise<void> {
  try {
    const db = await openOutboxDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(OUTBOX_STORE, 'readwrite');
      tx.objectStore(OUTBOX_STORE).delete(clientMsgId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignorado si no existe
  }
}

export async function clearOutboxDb(): Promise<void> {
  try {
    const db = await openOutboxDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(OUTBOX_STORE, 'readwrite');
      tx.objectStore(OUTBOX_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignorado
  }
}
