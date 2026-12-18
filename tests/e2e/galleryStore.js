// Хранилище картинок галереи в браузере (frontend/src/galleryWork/store.js: IndexedDB «mimikin-gallery», склады files и meta с
// одними ключами) — для тестов строки «Сохранено на устройстве»: положить запись и посмотреть, что лежит. Число строки — учёт
// размеров (size в meta), поэтому для вида строки хватает записи с маленьким файлом и большим size

// Одна функция на странице: seed — положить запись весом size, иначе — ответить { files, meta, bytes } (записей в складах и
// сумма size по учёту)
const inPage = async ({ seed, size }) => {
  const db = await new Promise((resolve, reject) => {
    const r = indexedDB.open('mimikin-gallery', 1);
    r.onupgradeneeded = () => {
      if (!r.result.objectStoreNames.contains('files')) r.result.createObjectStore('files');
      if (!r.result.objectStoreNames.contains('meta')) r.result.createObjectStore('meta');
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(['files', 'meta'], seed ? 'readwrite' : 'readonly');
      tx.onerror = () => reject(tx.error);
      if (seed) {
        const key = 'raw:demo:1:img/pictures/a.png';
        tx.objectStore('files').put({ buf: new ArrayBuffer(16), type: 'image/png', at: Date.now(), size }, key);
        tx.objectStore('meta').put({ size, at: Date.now(), game: 'demo', v: '1' }, key);
        tx.oncomplete = () => resolve(null);
        return;
      }
      const files = tx.objectStore('files').count();
      const metas = tx.objectStore('meta').getAll();
      tx.oncomplete = () => resolve({ files: files.result, meta: metas.result.length, bytes: metas.result.reduce((s, m) => s + (m?.size || 0), 0) });
    });
  } finally {
    db.close();
  }
};

export const seedStore = (page, size) => page.evaluate(inPage, { seed: true, size });
export const storeOf = (page) => page.evaluate(inPage, { seed: false, size: 0 });
