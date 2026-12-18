// Состояние тоста живёт здесь, а не в App: показ тоста перерисовывает только сам Toast, а не всё приложение
import { useSyncExternalStore } from 'react';

let state = { message: '', type: 'success', visible: false, action: null };
let timer = null;
const listeners = new Set();

const set = (next) => { state = next; listeners.forEach((l) => l()); };

export const showToastNow = (message, type, action, ms) => {
  set({ message, type, visible: true, action });
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => set({ ...state, visible: false }), ms || (action ? 10000 : 4000));
};

export const hideToastNow = () => {
  clearTimeout(timer);
  if (state.visible) set({ ...state, visible: false });
};

export const useToast = () => useSyncExternalStore(
  (l) => { listeners.add(l); return () => listeners.delete(l); },
  () => state,
);
