// Browser policy or full storage can deny either the storage getter or an individual operation.
const isExpectedStorageException = (error: unknown): boolean => {
  if (!(error instanceof DOMException)) return false;
  return (
    error.name === 'SecurityError' ||
    error.name === 'QuotaExceededError' ||
    error.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    error.name === 'InvalidStateError' ||
    error.code === 22 ||
    error.code === 1014
  );
};

function withStorage<T>(
  getStorage: () => Storage | undefined,
  operation: (storage: Storage) => T,
  unavailable: T
): T {
  try {
    const storage = getStorage();
    return storage ? operation(storage) : unavailable;
  } catch (error) {
    if (isExpectedStorageException(error)) return unavailable;
    throw error;
  }
}

const resolveLocalStorage = (): Storage | undefined => {
  if (typeof window !== 'undefined' && 'localStorage' in window) {
    return window.localStorage;
  }
  return globalThis.localStorage;
};

const resolveSessionStorage = (): Storage | undefined => {
  if (typeof window !== 'undefined' && 'sessionStorage' in window) {
    return window.sessionStorage;
  }
  return globalThis.sessionStorage;
};

export const optionalLocalStorage = {
  getItem: (key: string) =>
    withStorage(resolveLocalStorage, (storage) => storage.getItem(key), null),
  setItem: (key: string, value: string) =>
    withStorage(resolveLocalStorage, (storage) => storage.setItem(key, value), undefined),
  removeItem: (key: string) =>
    withStorage(resolveLocalStorage, (storage) => storage.removeItem(key), undefined),
};

export const optionalSessionStorage = {
  getItem: (key: string) =>
    withStorage(resolveSessionStorage, (storage) => storage.getItem(key), null),
  setItem: (key: string, value: string) =>
    withStorage(resolveSessionStorage, (storage) => storage.setItem(key, value), undefined),
  removeItem: (key: string) =>
    withStorage(resolveSessionStorage, (storage) => storage.removeItem(key), undefined),
};
