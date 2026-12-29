import { useEffect, useRef } from 'react';

/** A signal that aborts when the component unmounts, for loops that outlive an event handler. */
export function useUnmountSignal() {
  const signalRef = useRef<AbortSignal | undefined>(undefined);
  useEffect(() => {
    const controller = new AbortController();
    signalRef.current = controller.signal;
    return () => controller.abort();
  }, []);
  return signalRef;
}
