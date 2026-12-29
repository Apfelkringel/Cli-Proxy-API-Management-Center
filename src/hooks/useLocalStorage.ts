/**
 * LocalStorage Hook
 */

import { useCallback, useState } from 'react';
import { optionalLocalStorage } from '@/services/storage/optionalLocalStorage';

export function useLocalStorage<T>(
  key: string,
  initialValue: T
): [T, (value: T | ((val: T) => T)) => void] {
  const [storedValue, setStoredValue] = useState<T>(() => {
    try {
      const item = optionalLocalStorage.getItem(key);
      return item !== null ? (JSON.parse(item) as T) : initialValue;
    } catch {
      return initialValue;
    }
  });

  const setValue = useCallback(
    (value: T | ((val: T) => T)) => {
      setStoredValue((currentValue) => {
        const valueToStore = value instanceof Function ? value(currentValue) : value;

        try {
          optionalLocalStorage.setItem(key, JSON.stringify(valueToStore));
        } catch {
          // Ignore non-serializable values; storage errors are handled by optionalLocalStorage.
        }

        return valueToStore;
      });
    },
    [key]
  );

  return [storedValue, setValue];
}
