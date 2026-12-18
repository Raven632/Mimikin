import { useRef } from 'react';
import { useLayer } from '../layers';

// Запись в истории браузера для открытой вкладки шапки («Библиотека», «Найти»): «Назад» уходит на вкладку, с которой пришли,
// а не сразу на «Главную». Не окно: горячие клавиши страницы молчат только под настоящими окнами. onClose — вернуться на шаг
const ViewLayer = ({ onClose }) => {
  const ref = useRef(null);
  useLayer(ref, onClose, { modal: false, escape: false, trap: false, focus: false });
  return null;
};

export default ViewLayer;
