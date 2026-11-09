import { useEffect, useState } from 'react';

/** Current time, refreshed every `intervalMs` (countdowns switch screens on their own when time runs out). */
export function useNow(intervalMs = 30000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}
