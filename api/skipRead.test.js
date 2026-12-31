// «Пропускать прочитанное» (api/public/rpg-fixes.js, setupTextSkip): код берём прямо из файла и запускаем на заглушках движка
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const FIXES = fs.readFileSync(path.join(__dirname, 'public', 'rpg-fixes.js'), 'utf8');

async function rig({ stored = '', skipRead = false, who = '' } = {}) {
  const start = FIXES.indexOf('    function setupTextSkip() {');
  const end = FIXES.indexOf('\n    }\n', start) + 7;
  assert.ok(start > 0 && end > start, 'setupTextSkip в rpg-fixes.js');
  const key = `rpgfix_read_${who ? who + '/' : ''}G`;
  const store = new Map(stored ? [[key, stored]] : []);
  const items = {};
  const timers = [];
  const settings = { skipRead };
  class Window_Message {
    isTriggered() { return false; }
    startPause() {}
    terminateMessage() {}
    newPage() {}
    updateWait() {}
  }
  const msg = { text: '' };
  const env = {
    Input: { pressed: false, isPressed(k) { return k === 'control' && this.pressed; } },
    $gameMessage: { hasText: () => !!msg.text, allText: () => msg.text },
    Window_Message,
    gameSettings: { get: (k) => settings[k], set: (k, v) => { settings[k] = v; } },
    GAME_ID: 'G',
    WHO: who,
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
    addMenuItem: (i) => { items[i.id] = i; },
    onOurKey() {}, keyHelp: [], gameNote() {}, renderMenu() {}, T: { paces: [] }, cleanView: false,
    performance: { now: () => 0 },
    AudioManager: { _seBuffers: [] },
    window: { addEventListener() {} },
    document: { addEventListener() {}, hidden: false },
    setInterval: () => 0,
    setTimeout: (f) => { timers.push(f); return timers.length; },
    clearTimeout: () => {},
  };
  const names = Object.keys(env);
  new Function(...names, `${FIXES.slice(start, end)}; setupTextSkip();`)(...names.map((k) => env[k]));
  await Promise.resolve();
  return { env, msg, items, store, settings, win: new Window_Message(), flush: () => timers.splice(0).forEach((f) => f()) };
}

test('только прочитанное: многостраничная реплика прочитана только на последней странице', async () => {
  const r = await rig({ skipRead: true });
  r.env.Input.pressed = true;
  r.msg.text = 'Страница один\fСтраница два';
  r.win._textState = { text: r.msg.text, index: 13 };
  r.win.startPause();
  assert.strictEqual(r.win.isTriggered(), false, 'после первой страницы реплика не прочитана');
  r.win._textState = { text: r.msg.text, index: r.msg.text.length };
  r.win.startPause();
  assert.strictEqual(r.win.isTriggered(), true, 'после последней — прочитана');
});

test('пропуск без переключателя — как раньше: Ctrl листает всё', async () => {
  const r = await rig();
  r.msg.text = 'Новая реплика';
  assert.strictEqual(r.win.isTriggered(), false, 'Ctrl не держат');
  r.env.Input.pressed = true;
  assert.strictEqual(r.win.isTriggered(), true);
  // Кнопка «Пропуск», палец на картинке и RT Ctrl не жмут — у них своё имя в состоянии движка
  r.env.Input.pressed = false;
  r.env.Input._currentState = { rpgSkip: true };
  assert.strictEqual(r.win.isTriggered(), true);
  r.env.Input._currentState.rpgSkip = false;
  assert.strictEqual(r.win.isTriggered(), false, 'отпустили');
});

test('только прочитанное: показанная страница запоминается, при Ctrl листается она, а первая новая — нет', async () => {
  const r = await rig({ skipRead: true });
  r.env.Input.pressed = true;
  r.msg.text = 'Привет, \\C[2]мир\\C[0]!';
  assert.strictEqual(r.win.isTriggered(), false, 'новая реплика — пропуск стоит');
  r.win.startPause();
  assert.strictEqual(r.win.isTriggered(), true, 'та же реплика прочитана');
  r.msg.text = 'Привет,   мир!';
  assert.strictEqual(r.win.isTriggered(), true, 'управляющие коды и пробелы на узнавание не влияют');
  r.msg.text = 'Другая реплика';
  assert.strictEqual(r.win.isTriggered(), false, 'первая новая — стоп');
  r.msg.text = '';
  assert.strictEqual(r.win.isTriggered(), true, 'не реплика (бой, титры) — по Ctrl, как раньше');
});

test('только прочитанное: реплика без паузы (terminateMessage) тоже прочитана; запомненное доезжает до хранилища и читается после перезагрузки', async () => {
  const r = await rig({ skipRead: true });
  r.env.Input.pressed = true;
  r.msg.text = 'Без паузы';
  r.win.terminateMessage();
  r.flush();
  const saved = r.store.get('rpgfix_read_G');
  assert.ok(saved && saved.split(',').length === 1, 'одна запись');
  const again = await rig({ skipRead: true, stored: saved });
  again.env.Input.pressed = true;
  again.msg.text = 'Без паузы';
  assert.strictEqual(again.win.isTriggered(), true, 'после перезагрузки реплика прочитана');
  again.msg.text = 'Незнакомая';
  assert.strictEqual(again.win.isTriggered(), false);
});

test('переключатель в меню ⚙ — «Пропускать прочитанное» на эту игру, на трёх языках; запоминается', async () => {
  const r = await rig();
  assert.strictEqual(r.items._sys_skipread.isOn(), false);
  r.items._sys_skipread.onClick();
  assert.strictEqual(r.items._sys_skipread.isOn(), true);
  assert.strictEqual(r.settings.skipRead, true);
  assert.strictEqual((FIXES.match(/\bskip_read: '/g) || []).length, 3);
  assert.strictEqual((FIXES.match(/\bgallery_menu: '/g) || []).length, 3);
});

test('прочитанное хранится отдельно у каждого человека (WHO в ключе)', async () => {
  const r = await rig({ skipRead: true, who: 'vera' });
  r.msg.text = 'Реплика';
  r.win.terminateMessage();
  r.flush();
  assert.ok(r.store.get('rpgfix_read_vera/G'));
  assert.ok(!r.store.has('rpgfix_read_G'));
});
