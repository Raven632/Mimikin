import test from 'node:test';
import assert from 'node:assert/strict';
import { bannerSmall, BANNER_UPSCALE } from '../../src/bannerFit.js';

// Вид «Описание»: баннер 1100×360. Большая обложка заполняет его как есть, маленькая не растягивается в мыло
test('баннер: большая картинка заполняет его без размытой подложки', () => {
  assert.equal(bannerSmall(1920, 1080, 1100, 360), false);
  assert.equal(bannerSmall(1100, 700, 1100, 360), false);
});

test('баннер: растяжение до 15 % допустимо, больше — картинка маленькая', () => {
  assert.equal(bannerSmall(1100 / BANNER_UPSCALE, 700, 1100, 360), false);
  assert.equal(bannerSmall(900, 560, 1100, 360), true);
  assert.equal(bannerSmall(360, 225, 1100, 360), true);
});

test('баннер: узкая, но высокая картинка тоже маленькая, если по высоте её пришлось бы растянуть', () => {
  assert.equal(bannerSmall(1200, 200, 1100, 360), true);
});

test('баннер: размеров ещё нет — картинка не помечается', () => {
  assert.equal(bannerSmall(0, 0, 1100, 360), false);
  assert.equal(bannerSmall(500, 300, 0, 0), false);
});
