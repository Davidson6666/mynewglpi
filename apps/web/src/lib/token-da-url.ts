import { useEffect, useState } from 'react';

/**
 * Reads `#token=...` and then removes it from the address bar. Tokens travel in the URL
 * fragment, which browsers never send to servers or in the Referer header.
 */
export function useTokenDaUrl(): string | null {
  const [token] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('token'));
  useEffect(() => {
    if (token) history.replaceState(history.state, '', window.location.pathname);
  }, [token]);
  return token;
}
