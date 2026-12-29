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

export const optionalLocalStorage = {
  getItem: (key: string) =>
    withStorage(() => globalThis.localStorage, (storage) => storage.getItem(key), null),
  setItem: (key: string, value: string) =>
    withStorage(() => globalThis.localStorage, (storage) => storage.setItem(key, value), undefined),
  removeItem: (key: string) =>
    withStorage(() => globalThis.localStorage, (storage) => storage.removeItem(key), undefined),
};

export const optionalSessionStorage = {
  getItem: (key: string) =>
    withStorage(() => globalThis.sessionStorage, (storage) => storage.getItem(key), null),
  setItem: (key: string, value: string) =>
    withStorage(
      () => globalThis.sessionStorage,
      (storage) => storage.setItem(key, value),
      undefined
    ),
  removeItem: (key: string) =>
    withStorage(() => globalThis.sessionStorage, (storage) => storage.removeItem(key), undefined),
};
