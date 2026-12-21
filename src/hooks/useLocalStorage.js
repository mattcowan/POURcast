import { useState, useEffect, useRef, useCallback } from 'react';

// readRaw() result when storage itself cannot be read (disabled, sandboxed).
const UNAVAILABLE = Symbol('storage unavailable');

function readRaw(key) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return UNAVAILABLE;
  }
}

/**
 * Decode a stored string. Missing or empty means "use the initial value";
 * anything JSON.parse rejects is reported as invalid so callers can decide.
 */
function decode(raw) {
  if (raw === UNAVAILABLE || raw === null || raw === '') return { empty: true };
  try {
    return { value: JSON.parse(raw) };
  } catch {
    return { invalid: true };
  }
}

function isLocalStorageArea(area) {
  try {
    return area === window.localStorage;
  } catch {
    return false;
  }
}

/**
 * A piece of React state persisted to localStorage under `key`, kept in step
 * with every other tab of the app.
 *
 * - Reads the stored value once at mount (missing, empty or invalid JSON means
 *   `initialValue`). If the key is missing or invalid, writes the value back at
 *   mount, as before.
 * - Writes happen inside the setter, synchronously, and never in response to
 *   a storage event. So applying another tab's value never writes it back, and
 *   two tabs cannot start a write loop.
 * - On a `storage` event for this key, or `key === null` (another tab cleared
 *   storage), the hook re-reads storage and takes what is there now: the new
 *   value, or `initialValue` when the key is gone. Reading storage, not
 *   `event.newValue`, means an event that arrives late cannot roll the state
 *   back past a newer write. A value that is not valid JSON is ignored: the
 *   tab keeps what it has, and its next write replaces the bad value.
 * - Before each update, the setter checks storage. If another tab wrote since
 *   this tab last synced and its event has not arrived yet, a functional update
 *   is applied to that newer value, not to this tab's stale copy. A missing key
 *   there counts as `initialValue`, so cleared data does not come back.
 *
 * Unlike React's own setter, a functional updater runs synchronously inside
 * the setter call (once, also under StrictMode), against the freshest value.
 * Callers may rely on that: code after the call sees the updater's effects.
 *
 * Two instances of the same key in one tab still do not update each other's
 * state (the browser sends no storage event to the tab that wrote), though
 * each one's functional updates build on the other's writes.
 *
 * `initialValue` is captured on the first render; later values are ignored.
 * `key` must not change for the life of the component.
 */
export function useLocalStorage(key, initialValue) {
  const [initial] = useState(() => initialValue);
  const [mountRaw] = useState(() => readRaw(key));
  const [value, setValue] = useState(() => {
    const decoded = decode(mountRaw);
    return 'value' in decoded ? decoded.value : initial;
  });
  // The raw string this tab last saw in storage for `key` (read, written, or
  // adopted from another tab), and the value that goes with it. Updated
  // synchronously so a second setter call in the same tick builds on the first.
  const rawRef = useRef(mountRaw);
  const valueRef = useRef(value);

  // Take whatever storage holds now, if it differs from what this tab last saw
  // and is valid JSON (or missing, which means the initial value).
  const syncFromStorage = useCallback(() => {
    const raw = readRaw(key);
    if (raw === UNAVAILABLE || raw === rawRef.current) return;
    const decoded = decode(raw);
    if (decoded.invalid) return;
    const next = 'value' in decoded ? decoded.value : initial;
    rawRef.current = raw;
    valueRef.current = next;
    setValue(next);
  }, [key, initial]);

  useEffect(() => {
    const onStorage = (event) => {
      if (!isLocalStorageArea(event.storageArea)) return;
      if (event.key === null || event.key === key) syncFromStorage();
    };
    window.addEventListener('storage', onStorage);

    // A write from another tab between the first render and now fired its
    // event before the listener above existed. Catch up with it. This sets
    // state only in that rare case; otherwise storage matches and it returns.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    syncFromStorage();

    // Missing or invalid at mount: persist what we show (the initial value).
    // A no-op on the second StrictMode run, once the first has written.
    const raw = readRaw(key);
    if (raw !== UNAVAILABLE && !('value' in decode(raw))) {
      try {
        const serialized = JSON.stringify(valueRef.current);
        window.localStorage.setItem(key, serialized);
        rawRef.current = serialized;
      } catch {
        // Storage full or unavailable — fail silently
      }
    }

    return () => window.removeEventListener('storage', onStorage);
  }, [key, syncFromStorage]);

  const setStoredValue = useCallback((next) => {
    let base = valueRef.current;
    const raw = readRaw(key);
    if (raw !== UNAVAILABLE && raw !== rawRef.current) {
      // Storage changed under us (another tab whose event is still queued, or
      // site data cleared). Build on that. Invalid JSON: keep our copy, and
      // the write below replaces it.
      const decoded = decode(raw);
      if (!decoded.invalid) base = 'value' in decoded ? decoded.value : initial;
      rawRef.current = raw;
    }

    const resolved = typeof next === 'function' ? next(base) : next;
    valueRef.current = resolved;
    setValue(resolved);

    const serialized = JSON.stringify(resolved);
    if (serialized === undefined || serialized === rawRef.current) return;
    try {
      window.localStorage.setItem(key, serialized);
      rawRef.current = serialized;
    } catch {
      // Storage full or unavailable — fail silently; the state still updates
    }
  }, [key, initial]);

  return [value, setStoredValue];
}
