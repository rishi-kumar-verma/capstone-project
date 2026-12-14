import { useCallback, useEffect, useRef, useState } from "react";

interface LoadState<T> {
  data?: T;
  error?: unknown;
  loading: boolean;
}

/**
 * Loads data for a key (a URL query or an id). It loads again when the key changes or on reload(),
 * and ignores answers that arrive after the key has changed. replace() shows data a change returned.
 */
export function useLoad<T>(key: string, load: () => Promise<T>) {
  const loader = useRef(load);
  const [state, setState] = useState<LoadState<T>>({ loading: true });
  const [version, setVersion] = useState(0);

  useEffect(() => {
    loader.current = load;
  });

  useEffect(() => {
    let cancelled = false;
    setState((current) => ({ ...current, loading: true, error: undefined }));
    loader.current().then(
      (data) => !cancelled && setState({ data, loading: false }),
      (error: unknown) => !cancelled && setState((current) => ({ ...current, error, loading: false })),
    );
    return () => {
      cancelled = true;
    };
  }, [key, version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const replace = useCallback((data: T) => setState({ data, loading: false }), []);
  return { ...state, reload, replace };
}
