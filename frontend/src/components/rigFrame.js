// Мост к проигрывателям Spine и Live2D из самой игры. Своих проигрывателей в библиотеке нет: у Spine и Live2D не открытые лицензии.
// Анимацию играет проигрыватель игры (или запасной, загруженный владельцем, — Настройки → «Разбор» → «Spine и Live2D») в рамке на
// адресе игр (api/src/rig/: spine.js, live2d.js; сервер — services/spineRuntime.js, live2dRuntime.js, rigLibs.js): код игры работает
// там, как в самой игре, без входа и API библиотеки. Общий для просмотра альбома (SpineView, Live2DView), врезок в сцене (SceneSpine,
// SceneLive2D) и фоновых обложек (rigCapture). Что рамка присылает, проверяем: в ней работает чужой код
import { gameOrigin } from '../gameOrigin';
import { readRigMessage, rigInfoWhy } from '../rigMessage';

const CHECK_MS = 5000;     // ответ сервера игр (/ready) — обычно миллисекунды; закрытый порт браузер ждал бы минуту
const READY_MS = 20000;    // рамка грузит pixi игры и проигрыватель (1–2 МБ, у Live2D с движком игры), на телефоне — дольше

async function answers(url) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), CHECK_MS);
  try {
    const res = await fetch(url, { signal: ctl.signal, credentials: 'omit', cache: 'no-store' });
    return res.ok && (await res.json()).mimikin === true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

// Где рамка и что ей грузить (GET /api/gallery/:id/rig-frame[?kind=live2d]) → { origin, base, page, runtime, spare, lib, tex } или
// { runtime: null, why }. Рамка — только на сервере игр: на адресе библиотеки (GAME_ISOLATION=off) код игры получил бы её вход и API
// (rigInfoWhy). Помним на игру и вид несколько минут: альбомы листают подряд, а ключ к файлам меняется с обновлением игры. Сервер игр
// не ответил или сеть — спросим в следующий раз. Загрузили или удалили свой проигрыватель — память стирает forgetRigInfo
const INFO_MS = 5 * 60 * 1000;
const infos = new Map();
export function forgetRigInfo() { infos.clear(); }
export function rigInfo(gameId, kind = 'spine') {
  const k = `${kind}\n${gameId}`;
  const hit = infos.get(k);
  if (hit && Date.now() - hit.at < INFO_MS) return hit.p;
  const p = (async () => {
    const res = await fetch(`/api/gallery/${encodeURIComponent(gameId)}/rig-frame${kind === 'live2d' ? '?kind=live2d' : ''}`);
    if (!res.ok) throw new Error('rig');
    const d = await res.json();
    // none и isolation галерея так и пишет; остальные причины — «не открылась»
    const why = rigInfoWhy(d);
    if (why) return { runtime: null, spare: null, why };
    const origin = gameOrigin(d);
    if (d.check && !(await answers(`${origin}${d.check}`))) return { runtime: null, spare: null, why: 'server', retry: true };
    return { origin, base: d.base, page: d.page, runtime: d.runtime || null, spare: d.spare || null, lib: d.lib || '', tex: d.tex || '' };
  })();
  infos.set(k, { p, at: Date.now() });
  p.then((x) => { if (x.retry) infos.delete(k); }, () => infos.delete(k));
  return p;
}

// Рамка в host. kind — 'spine' | 'live2d'; init — первое сообщение рамке ({ mode: 'view' | 'scene', sets, speed, … }). on.fail(why) —
// не играет (нет проигрывателя, модель или набор не открылись, WebGL); on.message(m) — остальные ответы (synced). → { ready, send(m),
// snap(after), destroy() }: ready — рамка загрузила проигрыватель; snap — обложка через after мс после начала (JPEG-строка или null).
// Проигрыватель игры не встал (runtime, version) до ready, а свой загруженный есть — рамка открывается заново с ним, один раз
export function openRig(host, gameId, kind, init, on = {}) {
  const st = { dead: false, failed: false, frame: null, origin: '', up: false, queue: [], timer: 0, snaps: new Map(), snapId: 0, ready: false, info: null, spareUsed: false };
  let readyOk, readyBad;
  const ready = new Promise((ok, bad) => { readyOk = ok; readyBad = bad; });
  ready.catch(() => {});
  const fail = (why) => {
    if (st.dead || st.failed) return;
    // Запасной: свой проигрыватель владельца вместо не вставшего проигрывателя игры. Команды, что ждали рамку, уйдут новой
    if (!st.ready && !st.spareUsed && st.info?.spare && st.info.runtime && (why === 'runtime' || why === 'version')) {
      st.spareUsed = true;
      mount(st.info.spare);
      return;
    }
    st.failed = true;
    clearTimeout(st.timer);
    readyBad(new Error(why));
    for (const done of st.snaps.values()) done(null);
    st.snaps.clear();
    on.fail?.(why);
  };
  const onMessage = (e) => {
    if (st.dead || !st.frame || e.source !== st.frame.contentWindow || e.origin !== st.origin) return;
    const m = readRigMessage(e.data);
    if (!m) return;
    if (m.t === 'ready') { st.ready = true; clearTimeout(st.timer); readyOk(m); } else if (m.t === 'fail') fail(m.why);
    else if (m.t === 'snap') { st.snaps.get(m.id)?.(m.url); st.snaps.delete(m.id); } else on.message?.(m);
  };
  window.addEventListener('message', onMessage);
  const post = (m) => { try { st.frame.contentWindow.postMessage(m, st.origin); } catch { /* рамку уже убрали */ } };
  // Отправленное прежней рамке (sync, view…) новая получит заново: сообщения до её загрузки копятся
  const sent = [];

  // Рамка с проигрывателем runtime. Прежнюю (не вставший проигрыватель игры) убираем целиком — с её кучей и контекстом WebGL
  const mount = (runtime) => {
    const info = st.info;
    st.frame?.remove();
    st.up = false;
    st.queue = [...sent];
    clearTimeout(st.timer);
    const f = document.createElement('iframe');
    f.className = 'rig-frame';
    // Код игры в рамке не уводит страницу и не открывает окон; свой адрес ему нужен — файлы игры он читает с него. Адрес — всегда
    // сервер игр, не библиотеки (rigInfoWhy): иначе allow-same-origin отдал бы рамке страницу библиотеки
    f.setAttribute('sandbox', 'allow-scripts allow-same-origin');
    f.setAttribute('aria-hidden', 'true');
    f.tabIndex = -1;
    f.addEventListener('load', () => {
      if (st.dead || st.up || st.frame !== f) return;
      st.up = true;
      post({ ...init, t: 'init', base: info.base, lib: info.lib, tex: info.tex, runtime });
      for (const m of st.queue.splice(0)) post(m);
    });
    f.src = `${info.origin}${info.page}${info.page.includes('?') ? '&' : '?'}from=${encodeURIComponent(window.location.origin)}`;
    st.timer = setTimeout(() => fail('runtime'), READY_MS);
    st.frame = f;
    host.appendChild(f);
  };

  rigInfo(gameId, kind).then((info) => {
    if (st.dead) return;
    st.origin = info.origin;
    st.info = info;
    const runtime = info.runtime || info.spare;
    if (!runtime) { fail(info.why || 'none'); return; }
    mount(runtime);
  }, () => fail('server'));

  const send = (m) => {
    if (st.dead || st.failed) return;
    // Состояние слоёв и выбор движения нужны и рамке, открытой заново с запасным проигрывателем; снимок — только этой
    if (!st.ready && m.t !== 'snap') { sent.push(m); if (sent.length > 50) sent.shift(); }
    if (st.up) post(m); else st.queue.push(m);
  };
  return {
    ready,
    send,
    snap(after = 700) {
      if (st.dead || st.failed) return Promise.resolve(null);
      const id = ++st.snapId;
      return new Promise((done) => {
        const timer = setTimeout(() => { st.snaps.delete(id); done(null); }, after + READY_MS);
        st.snaps.set(id, (url) => { clearTimeout(timer); done(url); });
        send({ t: 'snap', id, after });
      });
    },
    // Рамку убираем целиком: с ней уходят куча, текстуры и контекст WebGL — надёжнее, чем освобождать по частям
    destroy() {
      if (st.dead) return;
      st.dead = true;
      clearTimeout(st.timer);
      window.removeEventListener('message', onMessage);
      for (const done of st.snaps.values()) done(null);
      st.snaps.clear();
      st.frame?.remove();
      st.frame = null;
    },
  };
}
