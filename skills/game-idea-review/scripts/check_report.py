"""Read-only structural check for a game-idea-review 2.5 Markdown bundle."""
import argparse
import re
from pathlib import Path


def tables(text):
    """Yield pipe tables written with the headings in the skill templates."""
    rows = []
    for line in text.splitlines() + ['']:
        if line.lstrip().startswith('|'):
            row = re.split(r'(?<!\\)\|', line.strip().strip('|'))
            rows.append([v.strip(' *`_').casefold() for v in row])
        else:
            if len(rows) >= 2 and all(re.fullmatch(r':?-{2,}:?', v) for v in rows[1]):
                yield rows[0], rows[2:]
            rows = []


def chat_parts(summary):
    return re.split(r'(?m)^##[ \t]+Материалы[ \t]*$', summary)


def field(text, label):
    pattern = r'(?im)^[ \t]*' + re.escape(label) + r'[ \t]+[—–-][ \t]+(\S[^\n]*)'
    return [s.strip() for s in re.findall(pattern, text.replace('**', ''))]


def complete_table(text, heading, keys, width):
    for header, rows in tables(text):
        if header[0] != heading or len(header) != width:
            continue
        if len(rows) != len(keys) or any(len(row) != width or not all(row) for row in rows):
            continue
        if all(re.match(re.escape(k) + r'\b', row[0]) for k, row in zip(keys, rows)):
            return True
    return False


def problems(directory):
    spec = (Path(__file__).resolve().parents[1] / 'references' / 'report.md').read_text(encoding='utf-8')
    names = re.findall(r'^\| (\d\d-[a-z-]+\.md) \|', spec, re.M)
    if len(names) != 12:
        yield 'Невозможно прочитать состав комплекта из references/report.md'
        return
    docs = []
    for name in names:
        try:
            doc = (directory / name).read_text(encoding='utf-8-sig')
        except (OSError, UnicodeError):
            doc = ''
        if not doc.strip():
            yield f'{name} отсутствует, пуст или не читается как UTF-8'
        docs.append(doc)
    parts = chat_parts(docs[0])
    if len(parts) != 2:
        yield '00 — отделите текст для чата одним заголовком «## Материалы»'
    chat = parts[0]
    links = re.findall(r'\]\((?:\./)?([\w.-]+\.md)(?:#[^)]*)?\)', parts[-1])
    for name in names[1:]:
        if name not in links:
            yield f'00 — нет относительной ссылки на {name}'
    entries = [row for h, rows in tables(docs[8]) if len(h)==5 and 'решени' in h[3] for row in rows]
    if not entries:
        yield '08 — нет заполненного реестра доводов'
    for i,row in enumerate(entries,1):
        if len(row)!=5 or not all(row) or not re.match(r'^(учтено|отклонено|открыто)\b',row[3]):
            yield f'08 — проверьте решение и заполнение строки {i}'
    if not field(docs[8], 'Сверка брифа'):
        yield '08 — укажите редакцию и охват в строке «Сверка брифа — …»'
    summaries = [rows for h, rows in tables(chat)
                 if len(h)==3 and h[:2]==['область','статус']]
    if not summaries or not any(
            len({row[0] for row in rows if row}) >= 8
            and all(len(row)==3 and all(row) for row in rows)
            for rows in summaries):
        yield '00 — нужна сводка по восьми областям с основаниями'
    for label in ('Возможные претензии', 'Календарь', 'Ближайший шаг'):
        if not field(chat, label):
            yield f'00 — в тексте для чата нет строки «{label} — …»'
    audit = field(chat, 'Аудит')
    if len(audit) != 1 or 'предварительн' in audit[0].casefold():
        yield '00 — нужна одна итоговая строка «Аудит — …»'
    elif field(docs[11], 'Аудит')[-1:] != audit:
        yield '00 и 11 — итоговые строки аудита должны совпадать'
    if not complete_table(chat, 'вариант', ('оригинал', 'а', 'б', 'в', 'г'), 3):
        yield '00 — в чате нужны оригинал и решения по А, Б, В, Г'
    levels = ('самостоятельно', 'со знакомыми', 'контролируемое сравнение')
    if not complete_table(docs[10], 'уровень', levels, 4):
        yield '10 — нужна заполненная таблица трёх уровней проверки'
    stages = [rows for h, rows in tables(docs[10])
              if len(h)==5 and h[0]=='этап' and 'игрок' in h[1]]
    if not any(len(rows) >= 2 and all(len(row)==5 and all(row) for row in rows)
               for rows in stages):
        yield '10 — нужна таблица пути игрока от начала до зрелой игры или финала'
    headings = []
    for num in (9,10):
        omitted = re.search(r'(?im)^\s*(?:\*\*)?г не выделена(?:\*\*)?\s*[—–-]\s*(?:\*\*)?\s*\w',docs[num])
        for header, rows in tables(docs[num]):
            if len(header) not in (5,6) or header[1]!='оригинал':
                continue
            if not all(re.match(letter+r'\b',v) for letter,v in zip('абвг',header[2:])):
                continue
            headings.append(header[1:])
            if not rows or any(len(row)!=len(header) or not all(row) for row in rows):
                yield f'{num:02} — в сравнении есть незаполненные строки'
            for label in ('сильная реализация', 'граница отказа', 'соответствие замыслу'):
                if not any(row and row[0] == label for row in rows):
                    yield f'{num:02} — отсутствует строка «{label}»'
            if len(header)==5 and not omitted:
                yield f'{num:02} — добавьте вариант Г либо строку «Г не выделена — причина»'
            if len(header)==6 and omitted:
                yield f'{num:02} — Г одновременно включена и исключена'
            break
        else:
            yield f'{num:02} — нет сравнения оригинала, А, Б, В и применимой Г'
    if len(headings)==2 and headings[0]!=headings[1]:
        yield '09 и 10 — разные столбцы версий'


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    parser.add_argument('--chat', action='store_true', help='Вывести часть 00 для чата после проверки')
    args = parser.parse_args()
    errors = list(problems(args.directory))
    if errors:
        for message in errors:
            print(message)
        raise SystemExit(1)
    if args.chat:
        summary = (args.directory / '00-executive-summary.md').read_text(encoding='utf-8-sig')
        print(chat_parts(summary)[0].strip())
    else:
        print('Структура комплекта проверена. Содержание требует отдельной сверки.')
