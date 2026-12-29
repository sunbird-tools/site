// Stores only the original encrypted `.p12`/`.pfx` bytes and public metadata, never passwords.

const DB_NAME = 'sunbird-keystore';
const DB_VERSION = 1;
const STORE_NAME = 'keystores';
const RECORD_KEY = 'active';

export interface SavedKeystore {
   fileName: string;
   bytes: Uint8Array;
   savedAt: number;
   alias: string | null;
   sha256Fingerprint: string | null;
   subject: string | null;
}

function openDb(): Promise<IDBDatabase> {
   return new Promise((resolve, reject) => {
      if (!('indexedDB' in globalThis)) {
         reject(new Error('IndexedDB is unavailable in this browser.'));
         return;
      }
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
         const db = request.result;
         if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME);
         }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('Could not open browser storage.'));
   });
}

export async function loadSavedKeystore(): Promise<SavedKeystore | null> {
   let db: IDBDatabase | null = null;
   try {
      db = await openDb();
      return await new Promise((resolve, reject) => {
         const tx = db?.transaction(STORE_NAME, 'readonly');
         if (!tx) return resolve(null);
         const request = tx.objectStore(STORE_NAME).get(RECORD_KEY);
         request.onsuccess = () => {
            const value: unknown = request.result;
            if (
               typeof value === 'object' &&
               value !== null &&
               'fileName' in value &&
               typeof value.fileName === 'string' &&
               'bytes' in value &&
               (value.bytes instanceof Uint8Array || value.bytes instanceof ArrayBuffer)
            ) {
               const rawBytes =
                  value.bytes instanceof Uint8Array ? value.bytes : new Uint8Array(value.bytes);
               resolve({
                  fileName: value.fileName,
                  bytes: new Uint8Array(rawBytes),
                  savedAt:
                     'savedAt' in value && typeof value.savedAt === 'number'
                        ? value.savedAt
                        : Date.now(),
                  alias: 'alias' in value && typeof value.alias === 'string' ? value.alias : null,
                  sha256Fingerprint:
                     'sha256Fingerprint' in value && typeof value.sha256Fingerprint === 'string'
                        ? value.sha256Fingerprint
                        : null,
                  subject:
                     'subject' in value && typeof value.subject === 'string' ? value.subject : null,
               });
               return;
            }
            resolve(null);
         };
         request.onerror = () =>
            reject(request.error ?? new Error('Could not read saved keystore.'));
      });
   } catch {
      return null;
   } finally {
      db?.close();
   }
}

export async function saveEncryptedKeystore(entry: SavedKeystore): Promise<void> {
   const db = await openDb();
   try {
      await new Promise<void>((resolve, reject) => {
         const tx = db.transaction(STORE_NAME, 'readwrite');
         const store = tx.objectStore(STORE_NAME);
         // Copy bytes into a standalone ArrayBuffer before storing to avoid detached views.
         store.put(
            {
               fileName: entry.fileName,
               bytes: entry.bytes.slice(),
               savedAt: entry.savedAt,
               alias: entry.alias,
               sha256Fingerprint: entry.sha256Fingerprint,
               subject: entry.subject,
            },
            RECORD_KEY,
         );
         tx.oncomplete = () => resolve();
         tx.onerror = () =>
            reject(tx.error ?? new Error('Could not save encrypted keystore in browser storage.'));
         tx.onabort = () => reject(tx.error ?? new Error('Saving encrypted keystore was aborted.'));
      });
   } finally {
      db.close();
   }
}

export async function deleteSavedKeystore(): Promise<void> {
   let db: IDBDatabase | null = null;
   try {
      db = await openDb();
      await new Promise<void>((resolve, reject) => {
         const tx = db?.transaction(STORE_NAME, 'readwrite');
         if (!tx) return resolve();
         tx.objectStore(STORE_NAME).delete(RECORD_KEY);
         tx.oncomplete = () => resolve();
         tx.onerror = () =>
            reject(tx.error ?? new Error('Could not remove saved keystore from browser storage.'));
      });
   } finally {
      db?.close();
   }
}
