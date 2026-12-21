import { createContext, useCallback, useContext } from 'react';

// Provided by LiveRegion. It lives here, not in LiveRegion.jsx, so that file
// exports only a component and keeps Vite fast refresh.
export const AnnounceContext = createContext(null);

export function useAnnounce() {
  const announce = useContext(AnnounceContext);
  return useCallback(
    (message, priority) => {
      if (announce) announce(message, priority);
    },
    [announce]
  );
}
