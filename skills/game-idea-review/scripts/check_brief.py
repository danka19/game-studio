"""Compare a complete pitch and the actual quoted text in the shared brief."""
import argparse
import re
from pathlib import Path


def read(path):
    text = path.read_text(encoding="utf-8-sig")
    # Ignore line wrapping and outside whitespace, preserve words, numbers and punctuation.
    return re.sub(r"\s+", " ", text).strip()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("original", type=Path, help="Полный текст питча без команды вызова")
    parser.add_argument("quoted", type=Path, help="Цитата из задания без обрамления и инструкций")
    args = parser.parse_args()
    try:
        if args.original.samefile(args.quoted):
            parser.error("Нужны два независимых источника, указан один файл.")
        original, quoted = read(args.original), read(args.quoted)
    except (OSError, UnicodeError) as error:
        parser.error(f"Не удалось прочитать файлы в UTF-8. {error}")
    if not original or not quoted:
        parser.error("Один из текстов пуст. Полноту подтвердить нельзя.")
    if original == quoted:
        print("Тексты совпадают с учётом нормализации пробелов. Проверьте редакцию и трактовку условий.")
        return 0
    if original.startswith(quoted):
        print("В брифе отсутствует конец исходного сообщения.")
    elif quoted.startswith(original):
        print("К исходному тексту в цитате добавлен фрагмент.")
    else:
        print("Цитата отличается от исходного сообщения.")
    pos = next((i for i,(a,b) in enumerate(zip(original,quoted)) if a != b),
               min(len(original),len(quoted)))
    print(f"Первое расхождение на позиции {pos+1} после нормализации пробелов. Сверьте условия до использования.")
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
