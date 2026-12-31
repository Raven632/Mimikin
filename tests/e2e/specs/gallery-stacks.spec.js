import { test, expect } from '../fixtures.js';
import { NEAR, openWall, tile, stacks, keys, inView } from '../nearMock.js';

// «Почти одинаковые картинки подряд — в стопке»: стопки есть всегда, нажатие раскрывает на месте,
// «Свернуть» собирает обратно. Что похоже, решает сервер (galleryNear.test.js), здесь — стена

test.describe('галерея: стопки похожих картинок', () => {
  test('девять похожих — одна плитка «9 похожих»; нажали — все на своих местах, «Свернуть» собирает; ничего не прыгает', async ({ page }) => {
    await openWall(page);
    await expect(stacks(page)).toHaveCount(2);
    const pile = stacks(page).first();
    await expect(pile).toHaveAttribute('aria-expanded', 'false');
    await expect(pile).toHaveAttribute('aria-label', /9 похожих/);
    await expect(page.locator('.near-stack .near-cap').first()).toHaveText('9 похожих');
    await expect(page.locator('.near-stack .near-cap').nth(1)).toHaveText('3 похожие');
    // Края двух следующих видны под плиткой, на самой картинке ничего нет
    await expect(page.locator('.near-stack').first().locator('.near-edge img')).toHaveCount(2);
    const t = await pile.boundingBox();
    expect((await page.locator('.near-stack').first().locator('.near-edges').boundingBox()).y).toBeGreaterThanOrEqual(t.y + t.height - 1);
    expect((await keys(page)).slice(0, 5)).toEqual(['c0', 'c1', 'c2', 'c11', 'c12']);
    const src = await pile.locator('img').evaluate((el) => { el.dataset.same = '1'; return el.src; });
    await pile.click();
    await expect(page.locator('.near-open')).toHaveCount(9);
    expect((await keys(page)).slice(0, 12)).toEqual(['c0', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c11']);
    // От мыши рамки фокуса на картинке не остаётся
    await expect(page.locator('.gallery-tile:focus')).toHaveCount(0);
    // Первая стоит там же, и картинка на ней та же самая — заново не грузилась
    const now = await tile(page, 'c2').boundingBox();
    expect([Math.round(now.x), Math.round(now.y)]).toEqual([Math.round(t.x), Math.round(t.y)]);
    await expect(tile(page, 'c2').locator('img[data-same="1"]')).toHaveAttribute('src', new URL(src).pathname + new URL(src).search);
    await expect(page.locator('.near-fold')).toHaveCount(2);
    await expect(page.locator('.near-fold').first()).toHaveAttribute('aria-expanded', 'true');
    await page.locator('.near-fold').first().click();
    await expect(page.locator('.near-open')).toHaveCount(0);
    const back = await stacks(page).first().boundingBox();
    expect([Math.round(back.x), Math.round(back.y)]).toEqual([Math.round(t.x), Math.round(t.y)]);
    // Плитка раскрытой стопки открывает просмотр, как любая
    await stacks(page).first().click();
    await tile(page, 'c4').click();
    await expect(page.locator('.gallery-view > img:not(.gallery-layer)')).toHaveAttribute('src', /c4\.png/);
  });

  test('клавиатура: Enter раскрывает и ставит на первую, «Свернуть» — следующая за ней; свернули снизу — стопка на экране и в фокусе', async ({ page }) => {
    await openWall(page);
    await stacks(page).first().focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.near-open')).toHaveCount(9);
    await expect(tile(page, 'c2')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('.near-fold').first()).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('.near-open')).toHaveCount(0);
    await expect(stacks(page).first()).toBeFocused();
    await expect(tile(page, 'c2')).toHaveAttribute('aria-expanded', 'false');
    // Низкое окно: конец раскрытого ряда — на другом экране
    await page.setViewportSize({ width: 700, height: 420 });
    await stacks(page).first().click();
    const last = page.locator('.near-fold').last();
    await last.scrollIntoViewIfNeeded();
    expect(await inView(tile(page, 'c2'))).toBe(false);
    await last.click();
    await expect(stacks(page).first()).toBeFocused();
    expect(await inView(stacks(page).first())).toBe(true);
  });

  test('анимация посередине рвёт ряд на две стопки: раскрывается одна, «Свернуть» возвращает к ней же; край картинки открывает картинку', async ({ page }) => {
    // Кадр c6 — кадр анимации: в CG на его месте играет она
    await openWall(page, { extra: [{ key: 'loop', kind: 'cg', anim: true, w: 816, h: 624, files: ['c6.png', 'c61x.png'] }] });
    await expect(page.locator('.near-n')).toHaveText(['4 похожие', '4 похожие', '3 похожие']);
    expect((await keys(page)).slice(0, 6)).toEqual(['c0', 'c1', 'c2', 'c6', 'c7', 'c11']);
    await tile(page, 'c7').click();
    await expect(page.locator('.near-open')).toHaveCount(4);
    expect((await keys(page)).slice(0, 9)).toEqual(['c0', 'c1', 'c2', 'c6', 'c7', 'c8', 'c9', 'c10', 'c11']);
    await page.locator('.near-fold').last().click();
    await expect(page.locator('.near-open')).toHaveCount(0);
    await expect(tile(page, 'c7')).toBeFocused();
    // Нижний край картинки над «Свернуть» — это картинка, а не «Свернуть»
    await tile(page, 'c7').click();
    const box = await tile(page, 'c7').boundingBox();
    await page.mouse.click(box.x + box.width - 25, box.y + box.height - 3);
    await expect(page.locator('.gallery-view > img:not(.gallery-layer)')).toHaveAttribute('src', /c7\.png/);
  });

  test('стрелки листают всё подряд, как без стопок; закрыли на картинке внутри — стопка раскрыта, картинка на экране и в фокусе', async ({ page }) => {
    await openWall(page);
    const shot = page.locator('.gallery-view > img:not(.gallery-layer)');
    await tile(page, 'c1').click();
    for (const name of ['c1', 'c2', 'c3', 'c4', 'c5', 'c5b', 'c6', 'c7']) {
      await expect(shot).toHaveAttribute('src', new RegExp(`${name}\\.png`));
      if (name !== 'c7') await page.keyboard.press('ArrowRight');
    }
    await page.keyboard.press('Escape');
    await expect(page.locator('.gallery-view')).toHaveCount(0);
    await expect(page.locator('.near-open')).toHaveCount(9);
    await expect(tile(page, 'c7')).toBeFocused();
    expect(await inView(tile(page, 'c7'))).toBe(true);
    // Стопка за первыми 48 плитками, ещё не догруженная: то же самое
    await tile(page, 'c12').click();
    for (let i = 13; i <= 61; i++) { await page.keyboard.press('ArrowRight'); await expect(shot).toHaveAttribute('src', new RegExp(`c${i}\\.png`)); }
    await page.keyboard.press('Escape');
    await expect(tile(page, 'c61')).toBeFocused();
    expect(await inView(tile(page, 'c61'))).toBe(true);
    await expect(tile(page, 'c61').locator('xpath=..')).toHaveClass(/near-open/);
  });

  test('подгрузка: первые 48 мест, стопка — одно место; раскрыли — показанный конец сетки не пропадает', async ({ page }) => {
    await openWall(page);
    await expect(page.locator('.gallery-grid .gallery-tile')).toHaveCount(48);
    const end = (await keys(page)).at(-1);
    expect(end).toBe('c57');
    await stacks(page).first().click();
    await expect(tile(page, end)).toHaveCount(1);
    await expect(page.locator('.gallery-grid .gallery-tile')).toHaveCount(56);
    await page.locator('.near-fold').first().click();
    // Дошли до низа — остальное догрузилось, и там третья стопка
    await page.locator('.gallery').evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await expect(stacks(page)).toHaveCount(3);
    await expect(page.locator('.gallery-grid .gallery-tile')).toHaveCount(70 - 8 - 2 - 3);
  });

  test('отбор по тегам: в стопке — только отобранное, меньше трёх — обычные плитки', async ({ page }) => {
    await openWall(page, { tags: { maid: ['c2', 'c3', 'c4', 'c6', 'c30'], nurse: ['c2', 'c4', 'c40'] } });
    const pick = async (tag) => {
      await page.locator('.gallery-tools .gallery-play', { hasText: 'Теги' }).click();
      await page.locator('.tag-panel .tag-row', { hasText: tag }).locator('.tag-row-main').click();
      await page.locator('.tag-panel .tag-apply').click();
    };
    await pick('maid');
    await expect(page.locator('.gallery-grid .gallery-tile')).toHaveCount(2);
    await expect(page.locator('.near-n')).toHaveText('4 похожие');
    await pick('nurse');
    await expect(page.locator('.near-stack')).toHaveCount(0);
    expect(await keys(page)).toEqual(['c2', 'c4']);
  });

  test('«Не показывать», размывать: на стопке и по её краям — только незакрытое; закрыты все — «Показать», а число видно', async ({ page }) => {
    await openWall(page, { tags: { gore: ['c2', 'c3', 'c20', 'c21', 'c22'] }, hide: { tags: ['gore'], mode: 'blur' } });
    const [first, second] = [page.locator('.near-stack').first(), page.locator('.near-stack').nth(1)];
    await expect(first.locator('.gallery-tile')).toHaveAttribute('data-akey', 'c4');
    await expect(first.locator('.gallery-tile')).not.toHaveAttribute('data-veil', /./);
    await expect(first.locator('.near-edge')).toHaveCount(2);
    await expect(first.locator('.near-edge img')).toHaveCount(0);
    await first.locator('.gallery-tile').click();
    await expect(page.locator('.near-open')).toHaveCount(9);
    await expect(tile(page, 'c2')).toHaveAttribute('data-veil', /./);
    await expect(tile(page, 'c4')).not.toHaveAttribute('data-veil', /./);
    await page.locator('.near-fold').first().click();
    // Закрыты все: первое нажатие — «Показать», второе раскрывает
    await expect(second.locator('.gallery-tile')).toHaveAttribute('data-veil', /./);
    await expect(second.locator('.near-n')).toBeVisible();
    await second.locator('.gallery-tile').click();
    await expect(second.locator('[data-veil]')).toHaveCount(0);
    await expect(page.locator('.near-open')).toHaveCount(0);
    await second.locator('.gallery-tile').click();
    await expect(page.locator('.near-open')).toHaveCount(3);
  });

  test('«Не показывать», убирать: скрытого нет ни в стопке, ни в числе; «Показать здесь» возвращает', async ({ page }) => {
    await openWall(page, { tags: { gore: ['c2', 'c3', 'c20'] }, hide: { tags: ['gore'], mode: 'hide' } });
    await expect(page.locator('.gallery-hid')).toContainText('3 скрыто');
    await expect(page.locator('.near-n')).toHaveText(['7 похожих']);
    await expect(stacks(page).first()).toHaveAttribute('data-akey', 'c4');
    expect((await keys(page)).filter((k) => ['c20', 'c21', 'c22'].includes(k))).toEqual(['c21', 'c22']);
    await page.locator('.gallery-hid').getByRole('button', { name: 'Показать здесь' }).click();
    await expect(page.locator('.near-n')).toHaveText(['9 похожих', '3 похожие']);
  });

  test('сердечко — на стопке, если внутри есть избранное; «Вперемешку» стопки разбирает и возвращает', async ({ page }) => {
    await openWall(page, { favs: ['c7.png'] });
    await expect(stacks(page).first().locator('.gallery-fav-badge')).toHaveCount(1);
    await expect(stacks(page).nth(1).locator('.gallery-fav-badge')).toHaveCount(0);
    const mix = page.getByRole('button', { name: 'Вперемешку' });
    await mix.click();
    await expect(page.locator('.near-stack')).toHaveCount(0);
    await mix.click();
    await expect(stacks(page)).toHaveCount(2);
    await stacks(page).first().click();
    await expect(page.locator('.near-open .gallery-fav-badge')).toHaveCount(1);
    await expect(tile(page, 'c7').locator('.gallery-fav-badge')).toHaveCount(1);
  });

  test('сходства ещё нет — стена как раньше и сама не меняется; со следующего открытия — стопки', async ({ page }) => {
    const reply = await openWall(page, { near: [] });
    await expect(page.locator('.near-stack')).toHaveCount(0);
    expect((await keys(page)).slice(0, 4)).toEqual(['c0', 'c1', 'c2', 'c3']);
    reply.near = NEAR;
    // Смотрели и вернулись — та же стена
    await tile(page, 'c1').click();
    await page.keyboard.press('Escape');
    await expect(page.locator('.near-stack')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('.gallery')).toHaveCount(0);
    await page.locator('.act-gallery').click();
    await expect(stacks(page)).toHaveCount(2);
  });

  test('режим «это устройство»: и плитка стопки, и её края — готовые миниатюры сервера или сборка браузера', async ({ page }) => {
    await openWall(page, { work: 'device' });
    const pile = page.locator('.near-stack').first();
    await expect(pile.locator('.gallery-tile img')).toHaveAttribute('src', /ready=1/);
    await expect(pile.locator('.near-edge img')).toHaveCount(2);
    for (const i of [0, 1]) await expect(pile.locator('.near-edge img').nth(i)).toHaveAttribute('src', /ready=1/);
    await pile.locator('.gallery-tile').click();
    await expect(page.locator('.near-open')).toHaveCount(9);
  });
});
