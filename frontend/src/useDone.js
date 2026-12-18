import { useCallback, useEffect, useRef, useState } from 'react';

// «Готово» на кнопке: дело сделано — её значок на секунду становится отметкой (DoneMark.jsx), и кнопка возвращается как была.
// Тост для этого слишком громок и далеко от пальца, а без знака не понять, принято ли нажатие.
// const [done, markDone] = useDone(); markDone() зовут после удачного ответа; markDone('ключ') — когда кнопок несколько,
// done тогда равен ключу
const MS = 1100;

export default function useDone(ms = MS) {
  const [done, setDone] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const mark = useCallback((key = true) => {
    clearTimeout(timer.current);
    setDone(key);
    timer.current = setTimeout(() => setDone(false), ms);
  }, [ms]);
  return [done, mark];
}
