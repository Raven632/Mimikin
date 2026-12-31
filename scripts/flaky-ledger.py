#!/usr/bin/env python3
"""Учёт нестабильных тестов API: tests/flaky-ledger.tsv.

Нестабильный — упал в одном прогоне и прошёл в другом на том же дереве (две ночи подряд — это уже два дерева, не считаем).
Упал в обоих прогонах — это поломка (kind=fail), в «нестабильные» не идёт. Без новых служб: файл дописывается вручную
командами ниже.

  scripts/flaky-ledger.py local api-1.log [api-2.log]   дописать из журналов ci-local (его вызывает ci-local.sh)
  scripts/flaky-ledger.py pull [--days N]               забрать ночные и обычные запуски GitHub (нужен mimikin-ci, 90 дней логов)
  scripts/flaky-ledger.py report [--since ГГГГ-ММ-ДД]   сводка по именам тестов

Столбцы: дата UTC, источник (nightly | ci | ci-local), запуск, коммит (7 знаков), вид (flaky | fail | infra | clean),
файл теста, имя теста. infra — задание упало до тестов (сеть, раннер), clean — запуск проверен, ничего нет: чтобы
не качать его лог второй раз. Дубли отсекаются по ключу «источник + запуск + имя».
"""
import json
import re
import subprocess
import sys
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

LEDGER = Path(__file__).resolve().parent.parent / 'tests' / 'flaky-ledger.tsv'
HEADER = ['date', 'source', 'run', 'commit', 'kind', 'file', 'test']
ANSI = re.compile(r'\x1b\[[0-9;]*m')
# Журнал Actions: «задание<TAB>шаг<TAB>время текст» (в сыром журнале шага — только «время текст»)
STAMP = re.compile(r'^(?:[^\t]*\t[^\t]*\t)?\d{4}-\d\d-\d\dT[\d:.]+Z ')
RUN = re.compile(r'^> \S+ test\s*$')   # строка, которой npm начинает каждый npm test
TITLE = re.compile(r'^✖ failing tests:?\s*$')
AT = re.compile(r'^test at (\S+?):\d+:\d+\s*$')
FAIL = re.compile(r'^✖ (.+?)(?: \([\d.]+(?:ms|s)\))?\s*$')


def lines_of(text):
    return [STAMP.sub('', ANSI.sub('', x)).rstrip('\r') for x in text.splitlines()]


def blocks(text):
    """Упавшие тесты из «✖ failing tests:», по прогонам npm test: [(файл, имя)] листовых тестов. Наборов в прогоне два (server.* разом,
    остальные по одному), у каждого свой блок — складываем их вместе. Журнал без строк npm: блок — прогон"""
    out = []
    cur = None
    where = ''
    npm = same = False
    for line in lines_of(text):
        if RUN.match(line):
            npm, same = True, False
            continue
        if TITLE.match(line):
            if not same:
                cur = []
                out.append(cur)
            same, where = npm, ''
            continue
        if cur is None:
            continue
        m = AT.match(line)
        if m:
            where = m.group(1)
            continue
        m = FAIL.match(line)
        # Только строки с начала: ошибки и вложенные наборы идут с отступом. Без «test at» перед именем — это уже ход следующего набора
        if m and where and not line.startswith(' '):
            cur.append((where, m.group(1)))
            where = ''
    return out


def classify(runs):
    """runs — по одному набору упавших (файл, имя) на прогон одного дерева. → [(вид, файл, имя)]"""
    if not runs:
        return []
    names = set().union(*runs)
    out = []
    for item in sorted(names):
        failed_in = sum(1 for r in runs if item in r)
        out.append(('fail' if failed_in == len(runs) else 'flaky', item[0], item[1]))
    return out


def read_rows():
    if not LEDGER.exists():
        return []
    rows = [x.split('\t') for x in LEDGER.read_text().splitlines()[1:] if x.strip()]
    return [r + [''] * (7 - len(r)) for r in rows]


def add_rows(new):
    """Дописывает только то, чего ещё нет (источник + запуск + имя). → сколько добавлено"""
    seen = {(r[1], r[2], r[6]) for r in read_rows()}
    fresh = []
    for row in new:
        key = (row[1], row[2], row[6])
        if key not in seen:
            seen.add(key)
            fresh.append(row)
    if fresh:
        if not LEDGER.exists() or not LEDGER.read_text():
            LEDGER.write_text('\t'.join(HEADER) + '\n')
        with LEDGER.open('a') as f:
            for row in fresh:
                f.write('\t'.join(x.replace('\t', ' ').replace('\n', ' ') for x in row) + '\n')
    return len(fresh)


def now():
    return datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def local(paths):
    """Журналы прогонов ci-local на одном дереве: упал в одном, прошёл в другом — flaky; упал во всех или прогон один — fail"""
    runs = []
    for p in paths:
        if not Path(p).exists():
            continue
        found = blocks(Path(p).read_text(errors='replace'))
        runs.append(set(found[0]) if found else set())
    if not runs:
        return 0
    commit = subprocess.run(['git', 'rev-parse', '--short=7', 'HEAD'], capture_output=True, text=True, cwd=LEDGER.parent).stdout.strip()
    run_id = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S')
    # Прогон один (API_RUNS=1) — сравнивать не с чем: упавшее считаем поломкой
    result = classify(runs)
    return add_rows([[now(), 'ci-local', run_id, commit, kind, f, t] for kind, f, t in result])


def gh(*args):
    r = subprocess.run(['mimikin-ci', *args], capture_output=True, text=True)
    if r.returncode:
        raise SystemExit(f'mimikin-ci {" ".join(args)}: {r.stderr.strip()[:300]}')
    return r.stdout


def job_log(run_id, job_id):
    return gh('run', 'view', str(run_id), '--log', '--job', str(job_id))


def pull(days):
    since = (datetime.now(timezone.utc) - timedelta(days=days)).strftime('%Y-%m-%d')
    done = {(r[1], r[2]) for r in read_rows()}
    new = []
    for flow, source in (('nightly.yml', 'nightly'), ('ci.yml', 'ci')):
        runs = json.loads(gh('run', 'list', '--workflow', flow, '--limit', '60', '--json', 'databaseId,conclusion,headSha,createdAt,status,event'))
        for run in runs:
            rid, day = str(run['databaseId']), run['createdAt'][:10]
            if day < since or run['status'] != 'completed' or run['conclusion'] in ('cancelled', 'skipped') or (source, rid) in done:
                continue
            # Запуск на ветке-черновике и пуши — те же тесты; берём все, ключ — номер запуска
            commit, date = run['headSha'][:7], run['createdAt']
            if source == 'nightly' and run['conclusion'] == 'success':
                continue   # четыре зелёных задания: смотреть нечего, и логи не нужны
            jobs = json.loads(gh('run', 'view', rid, '--json', 'jobs'))['jobs']
            if source == 'nightly':
                api = [j for j in jobs if j['name'].startswith('API tests')]
                failed = [j for j in api if j['conclusion'] == 'failure']
                kind = 'flaky' if len(failed) < len(api) else 'fail'   # упали все четыре — это поломка, а не нестабильность
                for j in failed:
                    found = blocks(job_log(rid, j['databaseId']))
                    if not found:
                        new.append([date, source, rid, commit, 'infra', '', f"{j['name']}: упало до тестов"])
                    for f, t in (found[0] if found else []):
                        new.append([date, source, rid, commit, kind, f, t])
            else:
                job = next((j for j in jobs if j['name'] == 'Run Tests'), None)
                if not job or job['conclusion'] not in ('success', 'failure'):
                    continue
                found = blocks(job_log(rid, job['databaseId']))
                if job['conclusion'] == 'failure' and not found:
                    new.append([date, source, rid, commit, 'infra', '', 'Run Tests: упало до тестов'])
                elif found:
                    # Успех при упавшем первом прогоне — flaky; красное задание: упавшее в обоих блоках — fail, только в первом — flaky
                    second = set(found[1]) if len(found) > 1 else set()
                    for f, t in found[0]:
                        kind = 'fail' if (f, t) in second or (job['conclusion'] == 'failure' and len(found) < 2) else 'flaky'
                        new.append([date, source, rid, commit, kind, f, t])
                else:
                    new.append([date, source, rid, commit, 'clean', '', '-'])
    return add_rows(new)


def report(since):
    flaky = defaultdict(list)
    fails = defaultdict(int)
    for date, source, run, commit, kind, f, test in read_rows():
        if date[:10] < since:
            continue
        if kind == 'flaky':
            flaky[test].append((date, source, commit))
        elif kind == 'fail':
            fails[test] += 1
    if not flaky and not fails:
        print('Нестабильных тестов в учёте нет')
        return
    ordered = sorted(flaky.items(), key=lambda kv: (-len({x[2] for x in kv[1]}), kv[0]))
    for title, pick in (('Повторяются (два раза и больше)', lambda n: n >= 2), ('Разовые', lambda n: n < 2)):
        part = [(t, v) for t, v in ordered if pick(len({x[2] for x in v}))]
        if part:
            print(f'{title}:')
            for test, v in part:
                print(f"  {len({x[2] for x in v})} раз(а) на разных коммитах, последний {max(x[0] for x in v)[:10]} ({'/'.join(sorted({x[1] for x in v}))}): {test}")
    only = {t: n for t, n in fails.items() if t not in flaky}
    if only:
        print('Только поломки (упали во всех прогонах, нестабильными не считаются):')
        for test, n in sorted(only.items()):
            print(f'  {n}: {test}')


def main(argv):
    if not argv or argv[0] not in ('local', 'pull', 'report'):
        print(__doc__)
        return 2
    cmd, rest = argv[0], argv[1:]
    if cmd == 'local':
        print(f'В учёт добавлено строк: {local(rest)}')
    elif cmd == 'pull':
        days = int(rest[rest.index('--days') + 1]) if '--days' in rest else 30
        print(f'В учёт добавлено строк: {pull(days)}')
    else:
        report(rest[rest.index('--since') + 1] if '--since' in rest else '0000-00-00')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
