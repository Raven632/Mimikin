import { useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useMedia } from './useMedia';

// Кнопки вкладки Галереи («Теги», «По картинке», «Смотреть подряд») на компьютере стоят в ряду вкладок справа, а не отдельным рядом
// под ними: ряд ради одной кнопки съедал 45 px, а между вкладками кнопка прыгала. Место — пустой .lib-tools после вкладок в голове
// окна (LibraryGallery); та же ширина, что в gallery.css (.lib-tools). Уже или нет места — кнопки остаются в теле вкладки, как были
export const WIDE_TABS = '(min-width: 900px)';

// → put(node): кладёт кнопки в ряд вкладок, если он есть и экран широкий, иначе возвращает их на месте
export function useToolsSlot(rootRef, inTabs) {
  const wide = useMedia(WIDE_TABS);
  const [slot, setSlot] = useState(null);
  const find = () => rootRef.current?.querySelector(':scope > .gallery-head > .lib-tools') || null;
  useLayoutEffect(() => {
    setSlot(inTabs ? rootRef.current?.querySelector(':scope > .gallery-head > .lib-tools') || null : null);
  }, [inTabs]); // eslint-disable-line react-hooks/exhaustive-deps
  // Голова окна перерисовалась с новым .lib-tools — прежнее место отвалилось от страницы, и кнопки пропали бы молча: ищем заново при каждом показе
  return (node) => {
    const at = !inTabs ? null : slot?.isConnected ? slot : find();
    return wide && at ? createPortal(node, at) : node;
  };
}
