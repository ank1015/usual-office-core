import { useCallback, useInsertionEffect, useRef } from 'react';

/**
 * A function that gives `value` as of the last render: for what runs later (a click, a key),
 * from something kept across renders that are not drawn again for it.
 */
export function useLatest<T>(value: T): () => T {
  const ref = useRef(value);
  // Before any layout effect: what runs in one already reads this render's value.
  useInsertionEffect(() => {
    ref.current = value;
  });
  return useCallback(() => ref.current, []);
}
