import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import ru from '../../src/locales/ru.js';
import en from '../../src/locales/en.js';
import de from '../../src/locales/de.js';

// jdJobs.js тянет модули без расширения и в node не грузится — как в jobsView.test.js, смотрим на текст и на языки.
// Все байты есть, а JDownloader ещё собирает файл — это «Скачивание»; обрыв связи при переносе назван
const src = readFileSync(new URL('../../src/jdJobs.js', import.meta.url), 'utf8');

test('строка хода загрузки: «JDownloader собирает файл» при полной полосе скачивания и «связь оборвалась» при переносе', () => {
  assert.match(src, /case 'download': return job\.total && job\.loaded >= job\.total \? t\.jd_now_download_finish/);
  assert.match(src, /job\.total \? t\.jd_now_transfer_bytes\([^\n]*\) : job\.lost \? t\.jd_now_transfer_lost/);
});

for (const [lang, t] of Object.entries({ ru, en, de })) {
  test(`${lang}: тексты сборки файла и обрыва связи есть, причина seedbox-lost названа`, () => {
    assert.ok(t.jd_now_transfer_lost && t.jd_now_download_finish);
    assert.match(t.err_reason['seedbox-lost']({ why: 'close' }), /close/);
  });
}
