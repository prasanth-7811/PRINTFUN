/**
 * Small key-value store in the browser's IndexedDB.
 *
 * Used for the guest cart and the Design Studio draft: both can hold uploaded
 * artwork (several MB), which is too big for localStorage. Every call fails
 * soft (private mode, storage full), so the site keeps working without it.
 */
const DB_NAME = 'printheaven'
const STORE = 'kv'

let dbPromise: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB unavailable')); return }
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => req.result.createObjectStore(STORE)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    dbPromise.catch(() => { dbPromise = null })
  }
  return dbPromise
}

function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return openDb().then(db => new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode)
    const req = fn(tx.objectStore(STORE))
    tx.oncomplete = () => resolve(req.result as T)
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  }))
}

export async function loadLocal<T>(key: string): Promise<T | undefined> {
  try { return await run<T | undefined>('readonly', s => s.get(key)) } catch { return undefined }
}

export async function saveLocal(key: string, value: unknown): Promise<boolean> {
  try { await run('readwrite', s => s.put(value, key)); return true } catch { return false }
}

export async function removeLocal(key: string): Promise<void> {
  try { await run('readwrite', s => s.delete(key)) } catch { /* ignore */ }
}
