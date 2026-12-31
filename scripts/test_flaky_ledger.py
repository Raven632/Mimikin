"""Тесты разбора для scripts/flaky-ledger.py: python3 -I -B scripts/test_flaky_ledger.py (секунды, без docker и сети)"""
import importlib.util
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location('ledger', Path(__file__).with_name('flaky-ledger.py'))
ledger = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ledger)

# Хвост настоящего журнала node:test: заголовок блока, «test at», имя с временем, вложенная ошибка с отступом
LOG = """2026-11-13T10:30:01.1Z ℹ tests 5
2026-11-13T10:30:01.2Z ✖ failing tests:
2026-11-13T10:30:01.3Z
2026-11-13T10:30:01.4Z test at tests/server.translate.test.js:100:1
2026-11-13T10:30:01.5Z ✖ перевод игры: включили (123.55ms)
2026-11-13T10:30:01.6Z   AssertionError: x
2026-11-13T10:30:01.7Z       ✖ вложенное с отступом (1ms)
2026-11-13T10:30:01.8Z test at http.test.js:7:3
2026-11-13T10:30:01.9Z ✖ галерея: лёгкая копия (2.5s)
"""


class Ledger(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        ledger.LEDGER = Path(self.dir.name) / 'l.tsv'

    def test_block_parsing(self):
        self.assertEqual(ledger.blocks(LOG), [[('tests/server.translate.test.js', 'перевод игры: включили'), ('http.test.js', 'галерея: лёгкая копия')]])

    def test_header_is_not_a_test_and_no_block_is_empty(self):
        self.assertEqual(ledger.blocks('ℹ pass 5\n'), [])
        gh = 'API tests, run 3\tUNKNOWN STEP\t2026-11-13T10:23:39.3848738Z ✖ failing tests:\nAPI tests, run 3\tUNKNOWN STEP\t2026-11-13T10:23:39.38Z test at http.test.js:2200:1\nAPI tests, run 3\tUNKNOWN STEP\t2026-11-13T10:23:39.38Z ✖ имя (5ms)\n'
        self.assertEqual(ledger.blocks(gh), [[('http.test.js', 'имя')]], 'формат журнала Actions с именем задания')
        self.assertNotIn('failing tests:', [t for b in ledger.blocks(LOG) for _, t in b])

    def test_two_sets_of_one_npm_test_are_one_run(self):
        # npm test: сначала server.* разом, потом остальные. Второй набор печатает «✖ имя» и по ходу — это не ещё одно падение
        fail = '✖ failing tests:\ntest at {}:1:1\n✖ {} (5ms)\n'
        run = '> rpg-library-api@7.0.0 test\n> npm run -s test:server\n' + fail.format('tests/server.game.test.js', 'а') + '✖ б (5ms)\nℹ tests 9\n' + fail.format('http.test.js', 'б')
        self.assertEqual(ledger.blocks(run), [[('tests/server.game.test.js', 'а'), ('http.test.js', 'б')]])
        self.assertEqual(ledger.blocks(run + '> rpg-library-api@7.0.0 test\n' + fail.format('http.test.js', 'б')),
                         [[('tests/server.game.test.js', 'а'), ('http.test.js', 'б')], [('http.test.js', 'б')]], 'второй npm test — второй прогон')

    def test_rules(self):
        a, b = ('f', 'a'), ('f', 'b')
        self.assertEqual(ledger.classify([{a}, set()]), [('flaky', 'f', 'a')], 'упал в одном, прошёл в другом')
        self.assertEqual(ledger.classify([{a}, {a}]), [('fail', 'f', 'a')], 'упал в обоих — поломка')
        self.assertEqual(ledger.classify([{a, b}, {a}]), [('fail', 'f', 'a'), ('flaky', 'f', 'b')])
        self.assertEqual(ledger.classify([{a}]), [('fail', 'f', 'a')], 'прогон один — сравнивать не с чем')
        self.assertEqual(ledger.classify([set(), set()]), [])

    def test_local_writes_once_and_report_counts(self):
        one, two = Path(self.dir.name) / 'a1.log', Path(self.dir.name) / 'a2.log'
        one.write_text(LOG)
        two.write_text('ℹ pass 5\n')
        self.assertEqual(ledger.local([str(one), str(two)]), 2)
        rows = ledger.read_rows()
        self.assertEqual({r[4] for r in rows}, {'flaky'})
        ledger.add_rows([rows[0]])
        self.assertEqual(len(ledger.read_rows()), 2, 'повтор того же запуска ничего не дописывает')
        two.write_text(LOG)
        ledger.LEDGER.unlink()
        self.assertEqual(ledger.local([str(one), str(two)]), 2)
        self.assertEqual({r[4] for r in ledger.read_rows()}, {'fail'})


if __name__ == '__main__':
    unittest.main()
