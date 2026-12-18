import { useEffect, useState } from 'react';
import { loadTrouble, troubleDay } from '../gameTrouble';
import { Notice } from './GameNotice';
import { IconInfo } from './icons';

// Тихая строка в окне игры: «Не запускается с 27.11» — игра уже падала на старте (с любого устройства) и после этого ни разу
// не дошла до сцены; «Mimikin обновился — попробуйте снова» — с тех пор Mimikin стал новее, сбой мог уйти. Нет сбоя — строки нет
const TroubleLine = ({ id, t }) => {
  const [info, setInfo] = useState(null);
  useEffect(() => {
    let alive = true;
    loadTrouble(id).then((x) => { if (alive) setInfo(x); });
    return () => { alive = false; };
  }, [id]);
  if (!info) return null;
  // Одна строка сообщений окна (GameNotice): подробностей у неё нет, действие — «Играть» выше
  return <Notice kind="trouble" t={t} icon={<IconInfo />} text={info.updated ? t.launch_trouble.updated : t.launch_trouble.since(troubleDay(info.since, t))} />;
};

export default TroubleLine;
