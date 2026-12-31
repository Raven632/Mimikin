import { useSyncExternalStore } from 'react';

// Подходит ли окно под условие CSS (например '(min-width: 701px) and (max-height: 500px)'): те же цифры, что в таблице стилей
export const useMedia = (query) => useSyncExternalStore(
  (onChange) => { const m = window.matchMedia(query); m.addEventListener('change', onChange); return () => m.removeEventListener('change', onChange); },
  () => window.matchMedia(query).matches,
);

// Телефон стоя и лёжа: меню ряда над играми выезжают листом снизу, а сам ряд уходит при прокрутке вниз. То же условие — в стилях листа
// (catalog.css, .find-fsheet) и ряда (toolbar.css, library.css)
export const PHONE = '(max-width: 700px), (max-height: 500px) and (pointer: coarse)';
