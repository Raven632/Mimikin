import { useSyncExternalStore } from 'react';

// Телефонная ширина (как в «Настройках»): там длинные пояснения сворачиваются до первой фразы и «?» (LeadHint, SetToggle)
const NARROW = '(max-width: 700px)';
const subscribe = (onChange) => {
  const media = window.matchMedia(NARROW);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
};
const isNarrow = () => window.matchMedia(NARROW).matches;

export const useNarrow = () => useSyncExternalStore(subscribe, isNarrow);
