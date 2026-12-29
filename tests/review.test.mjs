import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync, readdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve, dirname} from 'node:path'
import {spawnSync} from 'node:child_process'

const skills = process.env.STUDIO_SKILLS || 'skills'
const review = join(skills, 'game-idea-review')
const market = join(skills, 'game-market')
const read = path => readFileSync(path, 'utf8')

test('v2.5 preserves the three modes, seven experts, audit and bounded consent', () => {
  const skill = read(join(review, 'SKILL.md'))
  const yaml = read(join(review, 'agents/openai.yaml'))
  assert.match(skill, /version: "2\.5"/)
  assert.match(yaml, /display_name: .*v2\.5/)
  assert.match(skill, /references\/protocol\.md/)
  for (const mode of ['быстрый', 'стандартный', 'максимальный']) {
    assert.ok(skill.includes('$game-idea-review ' + mode), mode)
  }
  const rows = [
    '| Ведущий | Sol medium | Astra high | Astra xhigh |',
    '| 1. Геймдизайнер | Sol high | Astra high | Astra xhigh |',
    '| 2. Исследователь игрового опыта, мотивации и UX | Sol medium | Sol high | Astra high |',
    '| 3. Аналитик рынка | Sol medium | Sol high | Astra high |',
    '| 4. Технический продюсер | Sol high | Astra high | Astra xhigh |',
    '| 5. Издатель | Sol medium | Sol high | Astra high |',
    '| 6. Прогрессия и экономика | Sol high | Astra high | Astra xhigh |',
    '| 7. Независимый критик | Sol high | Sol high | Astra xhigh |',
    '| 8. Аудитор отчёта | Sol high | Astra high | Astra xhigh |',
  ]
  for (const row of rows) assert.ok(skill.includes(row), row)
  assert.match(skill, /fork_turns: "none"/)
  assert.match(skill, /аудитора 8 подключай после черновика/)
  assert.match(skill, /Согласие на запуск экспертов[\s\S]*Общий порядок[\s\S]*без дополнительного вопроса/i)
  assert.match(skill, /До фиксации диагноза[^\n]*мастерск/i)
  assert.match(skill, /точечн[^\n]*\$game-simulation/i)
  const auditor = read(join(review, 'references/auditor.md'))
  assert.match(auditor, /изоляци[ию] материалов/i)
  assert.match(auditor, /первичн[^\n]*диагноз[^\n]*мастерск/i)
})

test('market owns the search, reusable dated sources, and independent comparison', () => {
  const direct = read(join(market, 'SKILL.md'))
  const methods = read(join(market, 'references/market.md'))
  assert.match(direct, /name: game-market/)
  assert.match(direct, /references\/protocol\.md/)
  assert.match(direct, /references\/market\.md/)
  assert.match(methods, /Первый проход\. Независимый поиск/)
  assert.match(methods, /Второй проход\. Проверка пропусков/)
  assert.match(methods, /Вынеси три самостоятельных вывода/)
  assert.match(methods, /После независимого диагноза/)
  assert.match(methods, /источник[\s\S]*дат[\s\S]*расч[её]т/i)
  assert.ok(!existsSync(join(review, 'references/market.md')))
  const linked = /\.{2}\/\.{2}\/game-market\/references\/market\.md/
  for (const file of ['references/concept.md', 'references/reviewers.md']) {
    assert.match(read(join(review, file)), linked, file)
  }
  assert.match(read(join(review, 'SKILL.md')), /\.\.\/game-market\/references\/market\.md/)
  assert.doesNotMatch(read(join(review, 'references/concept.md')), /Вынеси три самостоятельных вывода/)
})

test('all review and market relative links resolve; no stale version or escaped backtick', () => {
  for (const folder of [review, market]) {
    for (const file of readdirSync(folder, {recursive: true}).filter(file => file.endsWith('.md'))) {
      const path = join(folder, file)
      const content = read(path)
      assert.doesNotMatch(content, /v2\.3|v2\.4|\\`/, path)
      for (const [, link] of content.matchAll(/\]\(([^)]+)\)/g)) {
        if (link.includes('://')) continue
        assert.ok(existsSync(resolve(dirname(path), link.split('#')[0])), `${path}: ${link}`)
      }
    }
  }
})

function runChecker(name, ...args) {
  const result = spawnSync('python', ['-X', 'utf8', join(review, 'scripts', name), ...args], {encoding: 'utf8'})
  assert.ifError(result.error)
  return {code: result.status, text: result.stdout + result.stderr, stdout: result.stdout}
}

test('brief checker distinguishes truncated final condition, changes and independent copies', () => {
  const dir = mkdtempSync(join(tmpdir(), 'studio-brief-'))
  try {
    const original = join(dir, 'original.txt')
    const quoted = join(dir, 'quoted.txt')
    const pitch = 'Ручная распаковка.\nРобот приносит коробку.\nНе вскрывает её.'
    writeFileSync(original, pitch)
    for (const [content, code, pattern] of [
      [pitch.replaceAll('\n', '  '), 0, /Тексты совпадают/],
      ['Ручная распаковка. Робот приносит коробку.', 1, /отсутствует конец/],
      [pitch + ' Затем продаёт.', 1, /добавлен фрагмент/],
      [pitch.replace('Не вскрывает', 'Вскрывает'), 1, /отличается/],
      ['', 2, /пуст/],
    ]) {
      writeFileSync(quoted, content)
      const result = runChecker('check_brief.py', original, quoted)
      assert.equal(result.code, code, result.text)
      assert.match(result.text, pattern)
    }
    const same = runChecker('check_brief.py', original, original)
    assert.equal(same.code, 2)
    assert.match(same.text, /два независимых источника/)
    const missing = runChecker('check_brief.py', original, join(dir, 'absent.txt'))
    assert.equal(missing.code, 2)
    assert.match(missing.text, /прочитать файлы/)
  } finally {
    rmSync(dir, {recursive: true, force: true})
  }
})

const names = [
  '00-executive-summary.md', '01-game-design.md', '02-player-research.md',
  '03-market-analysis.md', '04-production.md', '05-publisher.md',
  '06-progression-economy.md', '07-independent-criticism.md', '08-system-conflicts.md',
  '09-alternatives.md', '10-final-verdict.md', '11-report-audit.md',
]
const table = (header, rows) => [header, header.map(() => '---'), ...rows]
  .map(row => `| ${row.join(' | ')} |`).join('\n') + '\n'

// Synthetic report mirrors the positive v2.4 fixture, without retaining any game documents.
function makeReport(dir) {
  const audit = '**Аудит —** возврат на доработку. Ведущий исправил без новой приёмки.'
  const labels = ['Замысел', 'Действие', 'Механика', 'Опыт', 'Рынок', 'Производство', 'Экономика', 'Риск']
  const summary = table(['Область', 'Статус', 'Основание'], labels.map(label => [label, 'Гипотеза', 'Проверить']))
  const variants = table(['Вариант', 'Что даёт', 'Риск и решение'],
    ['Оригинал', 'А', 'Б', 'В', 'Г'].map(name => [name, 'Эпизод', 'Проверить']))
  const chat = ['# Учебная игра', summary, audit,
    '**Возможные претензии —** гипотезы о скуке и цене.',
    '**Календарь —** срок не задан, оценка условная.',
    '**Ближайший шаг —** самостоятельно проверить одно действие.', variants].join('\n\n')
  const comparison = table(['Критерий', 'Оригинал', 'А', 'Б', 'В', 'Г'],
    ['Соответствие замыслу', 'Сильная реализация', 'Граница отказа'].map(label => [label, ...Array(5).fill('Пример')]))
  const levels = table(['Уровень', 'Что сделать и сколько стоит', 'Что наблюдать', 'Решение и предел вывода'],
    ['Самостоятельно', 'Со знакомыми', 'Контролируемое сравнение'].map(level => [level, 'Один ход', 'Мотив', 'Проверить']))
  const stages = table(['Этап', 'Действия игрока и системы', 'Изменение', 'Мотив', 'Уход'],
    [['Начало', 'Ручной ход', 'Учится', 'Жест', 'Ввод'], ['Финал', 'Назначение', 'Делегирует', 'Результат', 'Ожидание']])
  for (let i = 0; i < names.length; i++) writeFileSync(join(dir, names[i]), `# Учебный материал ${i}\n`)
  writeFileSync(join(dir, names[0]), `${chat}\n\n## Материалы\n${names.slice(1).map(name => `[${name}](${name})`).join('\n')}\n`)
  writeFileSync(join(dir, names[8]), `Сверка брифа — Р2, уточнены цены.\n\n${table(['Метка', 'Доказательство', 'Что меняет', 'Решение ведущего', 'Где видно'], [['ГД-1', 'Проба', 'Ход', 'Учтено', '10']])}`)
  writeFileSync(join(dir, names[9]), comparison)
  writeFileSync(join(dir, names[10]), `${comparison}\n${levels}\n${stages}`)
  writeFileSync(join(dir, names[11]), audit + '\n')
  return chat.trim()
}

test('report checker retains all v2.4 mutation regressions and both formats of G', () => {
  const dir = mkdtempSync(join(tmpdir(), 'studio-report-'))
  const run = (...args) => runChecker('check_report.py', dir, ...args)
  const file = n => join(dir, names[n])
  try {
    const chat = makeReport(dir)
    assert.equal(run().code, 0)
    const exported = run('--chat')
    assert.equal(exported.code, 0, exported.text)
    assert.equal(exported.stdout.replaceAll('\r\n', '\n').trim(), chat)
    // Exact 19 mutation cases from work/v24/test.py, kept with their required diagnostics.
    const cases = [
      [8, 'Сверка брифа —', 'Старая версия —', 'Сверка брифа'],
      [10, '| Действия игрока и системы |', '| Даты |', 'пути игрока'],
      [9, 'Соответствие замыслу', 'Прочее', 'соответствие замыслу'],
      [10, 'Соответствие замыслу', 'Прочее', 'соответствие замыслу'],
      [0, '| Г |', '| Д |', 'оригинал'],
      [0, '| Б |', '| А |', 'оригинал'],
      [0, 'Возможные претензии', 'Претензии', 'Возможные'],
      [0, 'Календарь', 'Срок', 'Календарь'],
      [0, 'Ближайший шаг', 'Потом', 'Ближайший'],
      [0, 'возврат на доработку', 'предварительно', 'строка'],
      [11, 'возврат на доработку', 'принято', 'итоговые'],
      [0, '## Материалы', '## Ссылки', 'Материалы'],
      [10, '| Самостоятельно |', '| Первый |', 'трёх'],
      [10, '| Со знакомыми |', '| Первый |', 'трёх'],
      [10, '| Контролируемое сравнение |', '| Первый |', 'трёх'],
      [9, '| Сильная реализация |', '| Слабая |', 'сильная'],
      [10, '| Граница отказа |', '| Вопрос |', 'граница'],
      [0, '09-alternatives.md', 'none.md', 'ссылки'],
      [0, '| Область | Статус |', '| Поле | Статус |', 'сводка'],
    ]
    for (const [n, from, to, diagnostic] of cases) {
      const before = read(file(n))
      assert.ok(before.includes(from), from)
      writeFileSync(file(n), before.replaceAll(from, to))
      const result = run('--chat')
      assert.equal(result.code, 1, from)
      assert.ok(result.text.includes(diagnostic), `${from}: ${result.text}`)
      writeFileSync(file(n), before)
    }
    for (const n of [9, 10]) {
      const lines = read(file(n)).split('\n')
      let j = lines.findIndex(line => line.startsWith('| Критерий | Оригинал'))
      while (lines[j]?.startsWith('|')) {
        lines[j] = lines[j].replace(/\|[^|]+\|$/, '|')
        j++
      }
      writeFileSync(file(n), `${lines.join('\n')}\nГ не выделена — дальнейшее сокращение лишает игру финала.\n`)
      if (n === 9) assert.match(run().text, /разные столбцы/)
    }
    assert.equal(run().code, 0, run().text)
    writeFileSync(file(9), read(file(9)).split('Г не выделена —')[0])
    const absentG = run('--chat')
    assert.equal(absentG.code, 1)
    assert.match(absentG.text, /добавьте вариант/)
    writeFileSync(file(9), read(file(9)) + '\nГ не выделена — дальнейшее сокращение лишает игру финала.\n')
    writeFileSync(file(1), '')
    assert.match(run().text, /01-game-design\.md отсутствует, пуст/)
  } finally {
    rmSync(dir, {recursive: true, force: true})
  }
})
