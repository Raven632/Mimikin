import { useSyncExternalStore } from 'react';

// Подходит ли окно под условие CSS (например '(min-width: 701px) and (max-height: 500px)'): те же цифры, что в таблице стилей
export const useMedia = (query) => useSyncExternalStore(
  (onChange) => { const m = window.matchMedia(query); m.addEventListener('change', onChange); return () => m.removeEventListener('change', onChange); },
  () => window.matchMedia(query).matches,
);
