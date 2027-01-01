# Разбор картинки (pipeline.py) без моделей: синтетические «надписи» и распознаватели понарошку.
# Запуск: python -m unittest discover -s ocr -p 'test_*.py' (нужны numpy, pillow, opencv-python-headless)
import base64
import io
import threading
import time
import types
import unittest
from unittest import mock

import cv2
import numpy as np
from PIL import Image

import pipeline as P
import server

ENGINE = server.Engine


def png(arr):
    buf = io.BytesIO()
    Image.fromarray(arr).save(buf, format='PNG')
    return buf.getvalue()


def letters(w=220, h=60, xs=(20, 50, 80), fill=(255, 255, 255), outline=(30, 30, 30), bg=None):
    """«Буквы»: тёмная обводка, внутри — светлая заливка. bg — непрозрачный фон, иначе прозрачный."""
    img = np.zeros((h, w, 4), np.uint8)
    if bg is not None:
        img[:, :] = (*bg, 255)
    for x in xs:
        cv2.rectangle(img, (x, 15), (x + 18, 45), (*outline, 255), -1)
        cv2.rectangle(img, (x + 4, 19), (x + 14, 41), (*fill, 255), -1)
    return img


def quad(x0, y0, x1, y1):
    return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]


class Engine:
    """Распознаватели понарошку. detect: картинка как есть — lines, та же картинка со стёртыми подписями (leftovers) — after:
    так тест говорит, что видно после заплаток."""
    has_manga = True

    def __init__(self, lines, rec=('', 0.0), manga='', after=()):
        self.lines, self._rec, self._manga, self.after = lines, rec, manga, list(after)
        self.calls = 0
        self.seen = None

    def detect(self, rgb):
        self.calls += 1
        if self.seen is None or self.seen.shape != rgb.shape:
            self.seen = rgb.copy()
        return self.lines if np.array_equal(self.seen, rgb) else self.after

    def rec(self, rgb):
        return self._rec

    def manga(self, rgb):
        return self._manga


def unpatch(label):
    """Заплатка → (новые пиксели, маска «где заменить»)."""
    arr = np.array(Image.open(io.BytesIO(base64.b64decode(label['patch']))).convert('RGBA'))
    h = arr.shape[0] // 2
    return arr[:h], arr[h:, :, 3] > 127


class Choose(unittest.TestCase):
    def test_paddle_is_the_base_manga_fixes_known_confusions(self):
        self.assertEqual(P.choose('きつぷ', 'きっぷ')[0], 'きっぷ')          # маленькая кана
        self.assertEqual(P.choose('攻擊力:', '攻撃力:')[0], '攻撃力:')            # японское начертание
        self.assertEqual(P.choose('为らえ!', 'ねらえ!')[0], 'ねらえ!')            # китайский знак у Paddle
        self.assertEqual(P.choose('ソウに対する', 'ソウタに対する')[0], 'ソウタに対する')  # пропущенный знак в середине
        self.assertEqual(P.choose('オルダン領', 'アルダン領')[0], 'オルダン領')      # прочее — как у Paddle
        self.assertEqual(P.choose('水をあげる', '、水をあげる')[0], '水をあげる')     # лишнее по краям — нет
        self.assertEqual(P.choose('身長', '長身')[0], '身長')                      # знаки не переставляем

    def test_three_readers_vote(self):
        # Даты пиксельного шрифта: у каждого распознавателя свои путаницы, голосование их снимает
        self.assertEqual(P.resolve('1987年10月728', 0.9, '1日87年10月12日', '1987年10月72日', 'x'), ('1987年10月12日', False))
        self.assertEqual(P.resolve('2026年2月258', 0.97, '2012日年2月25日', '2026年2月25日', 'x'), ('2026年2月25日', False))
        self.assertEqual(P.resolve('3000年72月318', 0.9, '3000年12月31日', '3000年12月31日', 'x'), ('3000年12月31日', False))
        # Не сошлись — правдоподобная дата судьи; неправдоподобная — «проверь»
        self.assertEqual(P.resolve('2026年7月715日', 0.9, '2012日年7月15日', '2026年7月15日', 'x'), ('2026年7月15日', False))
        self.assertEqual(P.resolve('2026年7月715日', 0.9, '', '2026年7月715日', 'x'), ('x', True))
        # Двое из трёх совпали (с точностью до похожих знаков) — это и есть надпись
        self.assertEqual(P.resolve('おま8', 0.75, 'おまもり', 'おまもり', 'おま8'), ('おまもり', False))
        self.assertEqual(P.resolve('おわリ!', 0.87, 'おわり。', 'おわり!', 'おわり!'), ('おわり!', False))
        self.assertEqual(P.resolve('マテ', 0.75, 'マテ', 'マデ', 'マテ'), ('マテ', False))
        # Paddle уверен почти наверняка или почти совпал с судьёй — его ответ
        self.assertEqual(P.resolve('止まらない←→止まる', 0.999, '止まらないと、今止まる', '止ま止まる', '止まらない←→止まる'), ('止まらない←→止まる', False))
        self.assertEqual(P.resolve('てすとすぱーと!', 0.9, 'デすそすばーと!', 'くすとすぱーと!', 'てすとすぱーと!'), ('てすとすぱーと!', False))
        # Все трое разные — «проверь»
        self.assertTrue(P.resolve('薬草', 0.9, '粟蛍', '薬葉', '薬草')[1])
        # Paddle и судья буквально совпали — manga-ocr с похожей катаканой их не перебивает
        self.assertEqual(P.resolve('魔力', 0.9, '魔カ', '魔力', P.choose('魔力', '魔カ')[0]), ('魔力', False))
        self.assertEqual(P.choose('入口', '入ロ')[0], '入口')
        # manga-ocr и судья буквально совпали — их ответ, а не Paddle
        self.assertEqual(P.resolve('魔カ', 0.9, '魔力', '魔力', '魔カ'), ('魔力', False))
        # Трое разные, но Paddle уверен почти наверняка — его (manga-ocr на рисунке дописывает своё)
        self.assertEqual(P.resolve('止まらないと', 0.98, '止まらないと、今止まる', '止まらなレ', '止まらないと'), ('止まらないと', False))
        # Настоящая «7»: судья читает «7» — уверенно «7»; судья против голосования — его ответ, но «проверь»
        self.assertEqual(P.resolve('2026年7月5日', 0.9, '2026年1月5日', '2026年7月5日', 'x'), ('2026年7月5日', False))
        self.assertEqual(P.resolve('1892年8月5日', 0.95, '1日目2年8月5日', '1992年8月5日', 'x'), ('1992年8月5日', True))
        self.assertEqual(P.resolve('2026年1月5日', 0.9, '2026年1月5日', '2026年7月5日', 'x'), ('2026年7月5日', True))
        # Не даты: «3年», «10月» — даты; «1年目» — нет
        self.assertTrue(P.plausible_date('3年') and P.plausible_date('10月'))
        self.assertEqual(P.resolve('1年目', 0.9, '1年目', '', 'x'), ('1年目', False))

    def test_merge_does_not_take_digits_from_manga(self):
        self.assertEqual(P.choose('2026年2月258', '2012日年2月25日')[0][:5], '2026年')

    def test_disagreement_is_unsure(self):
        text, unsure, share = P.choose('足', 'それは、')
        self.assertTrue(unsure)
        self.assertEqual(share, 0.0)
        self.assertEqual(P.choose('ラベル', '')[1:], (False, 1.0))


class Analyze(unittest.TestCase):
    def test_outlined_label_on_transparent_layer(self):
        img = letters()
        out = P.analyze(Engine([(quad(16, 12, 104, 48), 'ラベル', 0.98)], manga='ラベル'), png(img))
        self.assertEqual(len(out['labels']), 1)
        lab = out['labels'][0]
        self.assertEqual(lab['text'], 'ラベル')
        self.assertFalse(lab['unsure'])
        self.assertGreater(P.lum([int(lab['color'][i:i + 2], 16) for i in (1, 3, 5)]), 200)
        self.assertIsNotNone(lab['outline'])
        self.assertLess(P.lum([int(lab['outline'][i:i + 2], 16) for i in (1, 3, 5)]), 100)
        self.assertGreaterEqual(lab['outlineWidth'], 2)
        self.assertTrue(lab['bold'])
        # Заплатка стирает буквы (прозрачно) — и только их
        new, marks = unpatch(lab)
        px, py, pw, ph = lab['patchBox']
        letter = img[py:py + ph, px:px + pw, 3] > 0
        self.assertTrue(marks[letter].all())
        self.assertTrue((new[marks][:, 3] == 0).all())

    def test_flat_background_is_filled_with_its_colour(self):
        img = letters(bg=(20, 30, 90))
        lab = P.analyze(Engine([(quad(16, 12, 104, 48), 'ラベル', 0.98)], manga='ラベル'), png(img))['labels'][0]
        new, marks = unpatch(lab)
        self.assertTrue(np.abs(new[marks][:, :3].astype(int) - [20, 30, 90]).max() <= 2)
        self.assertTrue((new[marks][:, 3] == 255).all())

    def test_blobs_of_art_are_not_labels(self):
        img = letters()
        # Paddle видит один «знак» — пятно рисунка
        self.assertEqual(P.analyze(Engine([(quad(16, 12, 104, 48), '足', 0.9)], manga='それは、'), png(img))['labels'], [])
        # Ответы не сходятся, а «надпись» пёстрая — рисунок
        art = np.zeros((60, 220, 4), np.uint8)
        art[10:50, 10:110] = np.random.default_rng(1).integers(0, 255, (40, 100, 4), dtype=np.uint8) | np.array([0, 0, 0, 255], np.uint8)
        self.assertEqual(P.analyze(Engine([(quad(10, 10, 110, 50), '日酒', 0.95)], manga='この'), png(art))['labels'], [])
        # Наклонённая надпись (анимация) — тоже нет
        tilted = [[16, 12], [104, 30], [100, 60], [12, 42]]
        self.assertEqual(P.analyze(Engine([(tilted, 'ラベル', 0.99)], manga='ラベル'), png(img))['labels'], [])

    def test_translated_picture_is_bilingual(self):
        img = letters()
        lines = [(quad(16, 12, 104, 48), 'ラベル', 0.98), (quad(16, 12, 104, 48), 'This is a label', 0.98),
                 (quad(16, 12, 104, 48), 'Another line here', 0.98)]
        self.assertTrue(P.analyze(Engine(lines, manga='ラベル'), png(img))['bilingual'])

    def test_two_labels_in_one_box_are_split(self):
        img = letters(w=320, xs=(20, 50, 200, 230))
        out = P.analyze(Engine([(quad(16, 12, 252, 48), 'リナ　攻撃', 0.95)], rec=('リナ', 0.99), manga='リナ'), png(img))
        self.assertEqual(len(out['labels']), 2)
        self.assertLess(out['labels'][0]['x'] + out['labels'][0]['w'], out['labels'][1]['x'])

    def test_box_drawn_by_hand_is_read_even_if_short(self):
        img = letters()
        out = P.read_boxes(Engine([], rec=('ラ', 0.6), manga='ラ'), png(img), [[16, 12, 30, 36], [500, 500, 10, 10]])
        self.assertEqual(len(out['labels']), 1, 'рамка за пределами картинки — мимо')
        self.assertEqual(out['labels'][0]['text'], 'ラ')

    def test_huge_or_broken_picture_is_bad_image(self):
        with self.assertRaises(P.BadImage):
            P.decode(png(np.zeros((6000, 5000, 4), np.uint8)))
        with self.assertRaises(P.BadImage):
            P.decode(b'not a picture')
        with self.assertRaises(P.BadImage):
            P.decode(png(letters())[:200])          # обрезанный PNG

    # Сервер присылает только PNG — остальные форматы Pillow закрыты. Целая картинка в другом формате для службы то же, что испорченная
    def test_only_png_is_opened(self):
        img = Image.fromarray(letters(bg=(40, 40, 90))).convert('RGB')
        for fmt in ('TIFF', 'BMP', 'GIF', 'JPEG', 'JPEG2000', 'WEBP', 'PPM', 'TGA'):
            with self.subTest(fmt):
                buf = io.BytesIO()
                img.save(buf, format=fmt)
                with self.assertRaises(P.BadImage):
                    P.decode(buf.getvalue())

    def test_every_kind_of_png_is_opened(self):
        img = Image.fromarray(letters(bg=(40, 40, 90)))
        for mode in ('RGBA', 'RGB', 'LA', 'L', 'P', '1', 'I;16'):
            with self.subTest(mode):
                buf = io.BytesIO()
                img.convert('RGB' if mode == 'P' else 'L' if mode == 'I;16' else mode).convert(mode).save(buf, format='PNG')
                self.assertEqual(P.decode(buf.getvalue()).shape, (60, 220, 4))
        buf = io.BytesIO()                          # анимированный PNG — первый кадр
        img.save(buf, format='PNG', save_all=True, append_images=[img.rotate(180)])
        np.testing.assert_array_equal(P.decode(buf.getvalue()), np.array(img))

    def test_vertical_columns_are_one_label(self):
        img = np.zeros((220, 200, 4), np.uint8)
        for x in (120, 70):                        # два столбца «букв»: правый читается первым
            for y in range(20, 180, 32):
                cv2.rectangle(img, (x, y), (x + 24, y + 24), (30, 30, 30, 255), -1)
                cv2.rectangle(img, (x + 4, y + 4), (x + 20, y + 20), (255, 255, 255, 255), -1)
        eng = Engine([(quad(116, 16, 148, 184), 'トイレは', 0.97), (quad(66, 16, 98, 184), 'キレイに', 0.97)])
        eng.has_manga = False
        labels = P.analyze(eng, png(img))['labels']
        self.assertEqual([lab['text'] for lab in labels], ['トイレはキレイに'])
        lab = labels[0]
        self.assertTrue(lab['vertical'])
        self.assertTrue(lab['unsure'], 'без третьего судьи вертикаль — на проверку')
        eng.has_judge = True
        shapes = []
        eng.judge = lambda rgb: shapes.append(rgb.shape) or ''
        self.assertFalse(P.analyze(eng, png(img))['labels'][0]['unsure'], 'с судьёй — уверенно')
        self.assertTrue(shapes and all(w > h for h, w, *_ in shapes), f'судье — повёрнутый столбец: {shapes}')
        self.assertEqual(lab['align'], 'center')
        self.assertLess(lab['size'], 40, 'размер — по одному столбцу')

    def test_labels_of_one_kind_share_boldness(self):
        labels = [{'color': '#ffffff', 'outline': '#202020', 'bold': b} for b in (True, True, False)]
        P.harmonize(labels)
        self.assertEqual([lab['bold'] for lab in labels], [True, True, True])


def noise(h, w, seed=1, base=(30, 70, 30), amp=60):
    """Пёстрый непрозрачный фон (листва)."""
    rng = np.random.default_rng(seed)
    img = np.zeros((h, w, 4), np.uint8)
    img[:, :, :3] = np.clip(np.array(base) + rng.integers(-amp, amp, (h, w, 1)), 0, 255)
    img[:, :, 3] = 255
    return img


def row(img, x, y, n, height, fill=(250, 250, 250), shadow=(20, 20, 20), mark=False, ring=False):
    """Строка «букв»: n брусков с тенью справа-снизу (ring — с обводкой вокруг); mark — маленький знак над последним (как «゛»)."""
    for k in range(n):
        x0 = x + k * (height + 6)
        if ring:
            cv2.rectangle(img, (x0 - 2, y - 2), (x0 + height // 2 + 2, y + height + 2), (*shadow, 255), -1)
        else:
            cv2.rectangle(img, (x0 + 2, y + 2), (x0 + height // 2 + 2, y + height + 2), (*shadow, 255), -1)
        cv2.rectangle(img, (x0, y), (x0 + height // 2, y + height), (*fill, 255), -1)
    if mark:
        x0 = x + (n - 1) * (height + 6) + height // 2 + 3
        cv2.rectangle(img, (x0, y - 6), (x0 + 3, y - 2), (*fill, 255), -1)


class Pictures16(unittest.TestCase):
    """Разбор подписей: стиль по контрасту, списки, стирание с проверкой, надпись на рисунке, латиница на ровном фоне."""

    def test_list_on_busy_background_has_one_size_and_colour(self):
        img = noise(260, 420, amp=40)
        lines = []
        for i, (n, hgt, mark) in enumerate([(2, 24, False), (6, 28, True), (2, 22, False), (4, 20, False)]):
            y = 20 + i * 52
            row(img, 24, y + (28 - hgt), n, hgt, mark=mark)
            lines.append((quad(18, y - 8, 24 + n * (hgt + 6) + 8, y + 36), 'コマンド' + str(i), 0.98))
        eng = Engine(lines)
        eng.has_manga = False
        labels = P.analyze(eng, png(img))['labels']
        self.assertEqual(len(labels), 4)
        self.assertEqual(len({lab['size'] for lab in labels}), 1, [lab['size'] for lab in labels])
        self.assertEqual(len({lab['color'] for lab in labels}), 1, [lab['color'] for lab in labels])
        self.assertEqual(len({lab['maxW'] for lab in labels}), 1, 'место у столбца общее')
        self.assertGreater(P.lum([int(labels[0]['color'][i:i + 2], 16) for i in (1, 3, 5)]), 200, 'буквы белые, а не листва')
        self.assertLess(labels[0]['size'], 52 / 1.28 + 1, 'размер — от шага строк, не от самой высокой строки')

    def test_white_letters_on_a_light_plate_keep_their_colour(self):
        # Выбранная команда боя: подсветка светлее фона, на ней светлые пятна листвы крупнее штрихов букв; буквы белые, тонкие.
        # Прежде заливкой был цвет «внутри» (дальше от края) — пятна листвы
        img = noise(120, 320, base=(25, 45, 20), amp=10)
        img[30:90, 20:300] = (90, 110, 80, 255)
        for k in range(8):
            cv2.rectangle(img, (44 + k * 22, 58 + (k % 2) * 10), (54 + k * 22, 66 + (k % 2) * 10), (150, 175, 140, 255), -1)
        for k in range(10):
            cv2.rectangle(img, (40 + k * 18, 45), (42 + k * 18, 73), (255, 255, 255, 255), -1)
            cv2.rectangle(img, (40 + k * 18, 45), (50 + k * 18, 47), (255, 255, 255, 255), -1)
        eng = Engine([(quad(32, 38, 236, 80), 'メニュー', 0.98)])
        eng.has_manga = False
        lab = P.analyze(eng, png(img))['labels'][0]
        self.assertGreater(P.lum([int(lab['color'][i:i + 2], 16) for i in (1, 3, 5)]), 220, lab['color'])

    def test_mask_stays_inside_the_detector_box(self):
        img = np.zeros((120, 320, 4), np.uint8)
        img[:, :] = (20, 30, 90, 255)
        row(img, 40, 40, 4, 30)
        cv2.rectangle(img, (168, 44), (182, 70), (240, 160, 60, 255), -1)        # пятно рисунка заходит в рамку справа
        eng = Engine([(quad(34, 34, 178, 76), 'ラベル', 0.98)])
        eng.has_manga = False
        lab = P.analyze(eng, png(img))['labels'][0]
        self.assertLessEqual(lab['x'] + lab['w'], 178)
        new, marks = unpatch(lab)
        px, py = lab['patchBox'][:2]
        self.assertFalse(marks[:, 184 - px:].any(), 'пятно за рамкой не стирается')

    def test_trace_left_after_erasing_is_unsure(self):
        img = noise(120, 320, base=(60, 90, 60), amp=30)
        row(img, 40, 40, 4, 30)
        box = quad(34, 34, 160, 76)
        clean = Engine([(box, 'ラベル', 0.98)])
        clean.has_manga = False
        self.assertFalse(P.analyze(clean, png(img))['labels'][0]['unsure'])
        left = Engine([(box, 'ラベル', 0.98)], after=[(quad(40, 40, 150, 70), 'ラベ', 0.8)])
        left.has_manga = False
        lab = P.analyze(left, png(img))['labels'][0]
        self.assertTrue(lab['unsure'], 'поиск по стёртой картинке ещё видит надпись')
        self.assertEqual(left.calls, 2, 'один поиск на всю картинку после стирания')
        weak = Engine([(box, 'ラベル', 0.98)], after=[(quad(40, 40, 150, 70), 'ラ', 0.3)])
        weak.has_manga = False
        self.assertFalse(P.analyze(weak, png(img))['labels'][0]['unsure'], 'уверенность ниже 0.5 — не в счёт')

    def test_big_writing_on_art_is_art_without_patch(self):
        img = noise(400, 600, base=(200, 150, 130), amp=50)
        for k in range(3):                                         # крупные «буквы» маркером, до краёв рамки
            cv2.rectangle(img, (100 + k * 130, 130), (200 + k * 130, 280), (250, 240, 235, 255), -1)
            cv2.line(img, (100 + k * 130, 130), (200 + k * 130, 280), (90, 40, 30, 255), 9)
        eng = Engine([(quad(100, 130, 460, 280), '任務完了', 0.99)])
        eng.has_manga = False
        lab = P.analyze(eng, png(img))['labels'][0]
        self.assertEqual(lab.get('kind'), 'art')
        self.assertEqual(lab['patch'], '', 'надпись на рисунке не стираем')
        # Обычная кнопка меню — не рисунок
        btn = np.zeros((80, 240, 4), np.uint8)
        btn[:, :] = (30, 30, 50, 255)
        row(btn, 30, 25, 4, 28)
        eng = Engine([(quad(24, 18, 180, 62), 'つづきから', 0.99)])
        eng.has_manga = False
        lab = P.analyze(eng, png(btn))['labels'][0]
        self.assertNotIn('kind', lab)
        self.assertTrue(lab['patch'])

    def test_english_on_a_flat_bubble_is_one_label_per_message(self):
        img = np.zeros((200, 420, 4), np.uint8)
        img[:, :] = (160, 200, 240, 255)                          # экран телефона
        img[20:110, 20:400] = (130, 130, 130, 255)                # пузырь сообщения
        row(img, 40, 34, 10, 22, shadow=(15, 15, 15), ring=True)
        row(img, 80, 66, 7, 22, shadow=(15, 15, 15), ring=True)
        img[140:190, 20:400] = noise(50, 380, seed=3)             # фраза на пёстром — нет
        row(img, 40, 150, 6, 22, shadow=(15, 15, 15), ring=True)
        lines = [(quad(34, 30, 330, 60), "I've found out a few things,", 0.98), (quad(74, 62, 250, 92), 'so can we meet up?', 0.97),
                 (quad(34, 146, 260, 178), 'Go to the pool now', 0.98), (quad(300, 30, 380, 60), 'OK', 0.99)]
        eng = Engine(lines)
        eng.has_manga = False
        out = P.analyze(eng, png(img))
        self.assertFalse(out['bilingual'], 'японского нет — это не перевод рядом с оригиналом')
        self.assertEqual([lab['text'] for lab in out['labels']], ["I've found out a few things, so can we meet up?"])
        lab = out['labels'][0]
        self.assertTrue(lab['latin'])
        self.assertEqual(lab['lines'], 2)
        self.assertGreater(P.lum([int(lab['color'][i:i + 2], 16) for i in (1, 3, 5)]), 200, 'белые буквы, тёмная обводка')
        self.assertTrue(lab['patch'])


class Rapid:
    """RapidOCR понарошку: как настоящий (update_params), помнит use_det прошлого вызова, если не сказано иначе."""
    use_det = True

    def __call__(self, img, use_det=None, use_cls=None, use_rec=None):
        if use_det is not None:
            self.use_det = use_det
        found = {'boxes': np.array([quad(0, 0, 9, 9)])} if self.use_det else {}
        return types.SimpleNamespace(txts=('はい',), scores=(0.9,), **found)


class Service(unittest.TestCase):
    def setUp(self):
        self.made = 0
        self.slow = 0

        def load(models, threads):
            self.made += 1
            time.sleep(self.slow)
            return object()
        for name, value in (('Engine', load), ('ENGINE', None), ('USED', time.monotonic() - 601), ('IDLE_SECONDS', 600)):
            patch = mock.patch.object(server, name, value)
            patch.start()
            self.addCleanup(patch.stop)

    def test_lines_are_found_after_a_single_box_was_read(self):
        eng = object.__new__(ENGINE)
        eng.ocr = Rapid()
        img = np.zeros((20, 20, 3), np.uint8)
        self.assertEqual(len(eng.detect(img)), 1)
        self.assertEqual(eng.rec(img)[0], 'はい')
        self.assertEqual(len(eng.detect(img)), 1, 'после отдельной рамки поиск строк работает')

    def test_two_requests_at_once_load_models_once(self):
        self.slow = 0.2
        got = []
        threads = [threading.Thread(target=lambda: got.append(server.work(lambda eng: eng))) for _ in range(2)]
        for t in threads:
            t.start()
        for t in threads:
            t.join(5)
        self.assertEqual(self.made, 1)
        self.assertEqual(len(got), 2)
        self.assertIs(got[0], got[1])

    def test_idle_models_are_unloaded_but_never_under_a_picture(self):
        reading, finish = threading.Event(), threading.Event()
        self.addCleanup(finish.set)
        picture = threading.Thread(target=server.work, args=(lambda eng: (reading.set(), finish.wait(5)),))
        picture.start()
        self.assertTrue(reading.wait(5))
        # Прошлая картинка была давно, а эта ещё в работе: выгрузка ждёт её и потом видит, что простоя нет
        idle = threading.Thread(target=server.unload_idle)
        idle.start()
        idle.join(0.2)
        self.assertIsNotNone(server.ENGINE)
        finish.set()
        picture.join(5)
        idle.join(5)
        self.assertIsNotNone(server.ENGINE, 'простой считается от конца картинки')
        server.USED -= 601
        server.unload_idle()
        self.assertIsNone(server.ENGINE)
        server.work(lambda eng: eng)
        self.assertEqual(self.made, 2, 'следующая картинка загрузила модели снова')


if __name__ == '__main__':
    unittest.main()
