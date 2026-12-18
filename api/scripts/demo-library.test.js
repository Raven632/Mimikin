// Демо-библиотека (scripts/demo-library.js): быстрый старт README зовёт её после `docker compose up`, когда сервер уже завёл
// свою базу. Пустую базу скрипт дополняет, базу с играми не трогает, метку демо ставит только папке, которую создал сам
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const API = path.join(__dirname, '..');
const SCRIPT = path.join(__dirname, 'demo-library.js');
const env = { ...process.env, REDIS_URL: 'memory', OFFLINE: '1' };
const run = (dir, ...args) => spawnSync(process.execPath, [SCRIPT, dir, ...args], { cwd: API, env, encoding: 'utf8', timeout: 120000 });
const sql = (dir, query) => execFileSync(process.execPath, ['-e', `
  const sqlite3 = require('sqlite3');
  const db = new sqlite3.Database(process.argv[1], sqlite3.OPEN_READONLY);
  db.all(process.argv[2], (e, rows) => { if (e) throw e; process.stdout.write(JSON.stringify(rows)); db.close(); });
`, path.join(dir, 'library.db'), query], { cwd: API, env, encoding: 'utf8' });
const games = (dir) => JSON.parse(sql(dir, 'SELECT COUNT(*) AS n FROM games'))[0].n;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mimikin-demo-'));

test('демо: свежая папка — 16 игр и метка; второй запуск отказывает, --reset пересоздаёт', (t) => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const first = run(dir, '--user', 'demo1', '--password', 'demo-pass-1');
  assert.strictEqual(first.status, 0, first.stderr);
  assert.strictEqual(games(dir), 16);
  assert.ok(fs.existsSync(path.join(dir, '.mimikin-demo')));
  const again = run(dir);
  assert.strictEqual(again.status, 1);
  assert.match(again.stderr, /--reset/);
  assert.strictEqual(run(dir, '--reset').status, 0);
  assert.strictEqual(games(dir), 16);
});

test('демо: база без игр от первого старта сервера — дополняется без метки, владелец цел; с играми — не трогается', (t) => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // Как первый старт сервера: та же init, затем владелец (routes/auth.js, /setup/init)
  execFileSync(process.execPath, ['-e', `
    const db = require(process.argv[2]);
    db.init(process.argv[1]).then(async () => {
      await db.get().run("INSERT INTO settings (key, value) VALUES ('admin_user', 'keeper')");
      await db.get().close();
      process.exit(0);
    });
  `, dir, path.join(API, 'src', 'db', 'database.js')], { cwd: API, env, encoding: 'utf8', timeout: 60000 });
  assert.strictEqual(games(dir), 0);
  const withUser = run(dir, '--user', 'other', '--password', 'other-pass-1');
  assert.strictEqual(withUser.status, 1, 'владелец есть — --user не подменяет его вход');
  assert.strictEqual(games(dir), 0);
  const adopt = run(dir);
  assert.strictEqual(adopt.status, 0, adopt.stderr);
  assert.strictEqual(games(dir), 16);
  assert.ok(!fs.existsSync(path.join(dir, '.mimikin-demo')), 'без метки: --reset такую папку не сотрёт');
  assert.deepStrictEqual(JSON.parse(sql(dir, "SELECT value FROM settings WHERE key = 'admin_user'")), [{ value: 'keeper' }]);
  for (const args of [[], ['--reset']]) {
    const r = run(dir, ...args);
    assert.strictEqual(r.status, 1);
    assert.match(r.stderr, /не демо-библиотека/);
  }
  assert.strictEqual(games(dir), 16);
});
