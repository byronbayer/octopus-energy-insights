import { useCallback, useState } from 'react';

/** State saved to localStorage as JSON. Passing null removes the stored value. */
export const useStoredState = <T>(key: string, fallback: T): [T, (value: T | null) => void] => {
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = localStorage.getItem(key);
      return saved === null ? fallback : (JSON.parse(saved) as T);
    } catch {
      localStorage.removeItem(key);
      return fallback;
    }
  });

  const store = useCallback(
    (next: T | null) => {
      if (next === null) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(next));
      setValue(next ?? fallback);
    },
    // `fallback` is left out on purpose: callers pass a constant, and an inline object would
    // otherwise give a new setter on every render.
    [key],
  );

  return [value, store];
};
