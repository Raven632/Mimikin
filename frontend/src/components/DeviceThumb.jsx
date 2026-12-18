import { useEffect, useState } from 'react';
import RetryImg from './RetryImg';
import { makeTile } from '../galleryDevice';
import { galleryUrl } from '../apiUrl';

const api = (game, file, extra = '') => galleryUrl(game, 'thumb', file, 0, extra);

// Плитка сетки галереи в режиме «это устройство». Сначала — готовая миниатюра сервера (thumb?ready=1; с версией оглавления браузер
// держит её год). Её ещё нет — сервер отвечает 204 сразу (картинка не открылась) и делает её фоном к следующему разу, а плитку
// сейчас собирает это устройство (galleryWork.tile). Не вышло и здесь — обычная миниатюра сервера, которую он сделает по запросу
// (RetryImg, с повторами). v — версия оглавления, '' — без неё
const DeviceThumb = ({ game, file, v, fallback = null, ...rest }) => {
  const [st, setSt] = useState({ of: `${game}\n${file}`, at: 'ready', url: '' });
  const of = `${game}\n${file}`;
  const cur = st.of === of ? st : { of, at: 'ready', url: '' };
  if (st.of !== of) setSt(cur);
  useEffect(() => {
    if (cur.at !== 'tile' || cur.url) return undefined;
    const ctl = new AbortController();
    makeTile(game, file, { signal: ctl.signal }).then(
      (url) => setSt((s) => (s.of === of ? { ...s, url } : s)),
      (err) => { if (err?.name !== 'AbortError') setSt((s) => (s.of === of ? { ...s, at: 'server' } : s)); },
    );
    return () => ctl.abort();
  }, [of, cur.at, cur.url]); // eslint-disable-line react-hooks/exhaustive-deps
  if (cur.at === 'server') return <RetryImg {...rest} src={api(game, file)} fallback={fallback} />;
  if (cur.at === 'tile') {
    // Пока устройство собирает плитку — пустая чёрная плитка, как пока грузится миниатюра
    if (!cur.url) return null;
    // Без loading=lazy: файл уже в памяти, а WebKit ленивую картинку, которую успели пролистать, так и не показывал (пустая плитка)
    return <img {...rest} loading="eager" src={cur.url} onError={() => setSt((s) => (s.of === of ? { ...s, at: 'server' } : s))} />;
  }
  return <img {...rest} src={api(game, file, `&ready=1${v ? `&v=${encodeURIComponent(v)}` : ''}`)} onError={() => setSt((s) => (s.of === of ? { ...s, at: 'tile' } : s))} />;
};

export default DeviceThumb;
