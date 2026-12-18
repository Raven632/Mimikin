import test from 'node:test';
import assert from 'node:assert/strict';
import { slotName } from '../../src/saveSlots.js';
import ru from '../../src/locales/ru.js';

test('slotName: слоты по номеру, настройки и общие данные — своими названиями', () => {
  assert.equal(slotName('RPG File3', ru), ru.saves_slot(3));
  assert.equal(slotName('MZ_file0', ru), ru.saves_autosave);
  assert.equal(slotName('MZ_global', ru), 'Общие данные');
  assert.equal(slotName('RPG Global', ru), 'Общие данные');
  assert.equal(slotName('RPG Моя игра Global', ru), 'Общие данные');
  assert.equal(slotName('MZ_config', ru), 'Настройки игры');
  assert.equal(slotName('RPG Config', ru), 'Настройки игры');
});

test('slotName: сейвы RPG Maker XP, VX и VX Ace — слот по номеру из имени, свои файлы игры — именем файла', () => {
  assert.equal(slotName('Save01.rvdata2', ru), ru.saves_slot(1));
  assert.equal(slotName('Save1.rxdata', ru), ru.saves_slot(1));
  assert.equal(slotName('Save12.rvdata', ru), ru.saves_slot(12));
  assert.equal(slotName('save3.RVDATA2', ru), ru.saves_slot(3));
  assert.equal(slotName('Global.rvdata2', ru), 'Global.rvdata2');
  assert.equal(slotName('SaveFile1.rvdata2', ru), 'SaveFile1.rvdata2');
});
