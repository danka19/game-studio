// Учебная миграция. Исходный проект только читается, все записи в .local студии.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { posix, relative as physicalRelative, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const studio = fileURLToPath(new URL('..', import.meta.url));
import { homedir } from 'node:os';
const source = join(homedir(), 'Documents', 'stamp-room');
const local = join(studio, '.local');
const root = join(local, 'stamper');
const planFile = join(local, 'stamper-migration.json');
if (existsSync(root)) throw new Error('Копия уже существует, сохранена для проверки');
mkdirSync(local, {recursive:true});
cpSync(source, root, {recursive:true, filter:(name) => name !== join(source, '.godot') && !name.replaceAll('\\','/').includes('/.godot/')});

const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');
const read = (name) => readFileSync(join(root, name));
const exists = (name) => existsSync(join(root, name));
const readText = (name) => read(name).toString('utf8');
const files = [];
const moves = new Map();
const browser = 'docs/versions/browser';
const godot = 'docs/versions/godot';
function move(from, to) { moves.set(from, to); }
function place(names, folder) { for (const name of names.split(' ')) move(`docs/${name}.md`, `${folder}/${name}.md`); }

move('docs/00_DOC_INDEX.md', 'docs/shared/archive/00_DOC_INDEX.md');
move('docs/DESIGN_REFERENCE.md', `${godot}/design/GAME_DESIGN.md`);
move('docs/14_GLOBAL_PROJECT_PLAN.md', `${godot}/PLAN.md`);
move('docs/BROWSER_PROTOTYPE_GAME_DESIGN.md', `${browser}/design/GAME_DESIGN.md`);
move('docs/BROWSER_PROTOTYPE_PLAN.md', `${browser}/PLAN.md`);
move('DEVELOPMENT_STATUS.md', `${browser}/STATUS.md`);
move('IDEA_LOG.md', 'docs/shared/IDEA_LOG.md');
move('GAMEPLAY_AUDIT.md', `${godot}/experiments/GAMEPLAY_AUDIT.md`);
place('01_LOGIC_SHEET 02_CONTENT_MVP 03_UI_AND_RESOLUTION 05_DECISIONS 31_VISUAL_DIRECTION 32_UX_QUESTIONS_AND_ASSUMPTIONS 34_DESIGN_SYSTEM 37_UI_SCREENS 38_UI_INTERACTION_AND_MOTION', `${godot}/design`);
place('04_DATA_SCHEMAS 07_GLOSSARY 08_DOCUMENT_STATE_MACHINE 09_CONDITION_DSL 10_RUNTIME_MODEL_FOR_GODOT 11_GODOT_SCENE_MAPPING 12_DEVELOPMENT_RULES 15_UNIT_TEST_COVERAGE 16_RUNTIME_METRICS 19_REALTIME_RUNNER_PROTOCOL 30_UI_ROADMAP 33_UI_ARCHITECTURE 35_THEME_ARCHITECTURE 36_UI_COMPONENTS 39_UI_AUDIT_AND_POLISH PXX_ROADMAP DXX_ROADMAP', `${godot}/tech`);
place('13_ARCHITECTURE_BOOTSTRAP_REPORT PXX_STAGE_HISTORY', `${godot}/archive`);
place('06_CHANGELOG', 'docs/shared/archive');
place('20_PXX_EXECUTION_PROTOCOL 21_AGENT_TASK_INTAKE 22_AGENT_REVIEW_PROTOCOL 23_DXX_EXECUTION_PROTOCOL 24_AGENT_OPERATING_MODEL 25_AGENT_ROLE_PROTOCOL 26_AGENT_STATE_AND_HANDOFFS 27_AGENT_SKILLS_AND_SYNC 28_AGENT_COMMANDS_AND_AUTOMATION 29_AGENT_WORKFLOW_PILOTS TASK_QUEUE','docs/shared/workflow');
place('BROWSER_PROTOTYPE_ARCHITECTURE BROWSER_PROTOTYPE_CORE BROWSER_PROTOTYPE_CONTRACTS BROWSER_PROTOTYPE_CASES', `${browser}/tech`);
place('BROWSER_PROTOTYPE_BALANCE BROWSER_PROTOTYPE_BALANCE_EXPERIMENT_DRAFT', `${browser}/experiments`);
place('BROWSER_PROTOTYPE_REVIEW BROWSER_PROTOTYPE_SIMPLIFICATION', `${browser}/archive`);

for (const name of readdirSync(join(root,'docs'))) {
  if (name.endsWith('.md') && !moves.has(`docs/${name}`)) throw new Error(`Не определено назначение ${name}`);
}
const route = new Map(moves);
route.set('docs/00_DOC_INDEX.md','docs/README.md');
const relative = (from,to) => posix.relative(posix.dirname(from),to);
const esc = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function rewriteLinks(body, from, to) {
  const replacements = [];
  body = body.replace(/(\[[^\]\n]+\]\()(<[^>\n]+>|[^\s)]+)((?:\s+"[^"\n]*")?\))/g, (all, prefix, destination, suffix) => {
    const href = destination.replace(/^<|>$/g, '');
    const hashAt = href.indexOf('#');
    const path = hashAt < 0 ? href : href.slice(0,hashAt);
    const fragment = hashAt < 0 ? '' : href.slice(hashAt);
    if (!path || /^[a-z]+:/i.test(path) || path.startsWith('//')) return all;
    const direct = decodeURI(path).replaceAll('\\','/');
    let original = posix.normalize(posix.join(posix.dirname(from),direct));
    if (!exists(original) && !moves.has(original) && (exists(direct) || moves.has(direct))) original = direct;
    // Links to the old router with a heading retain the historical target.
    const target = (fragment && original === 'docs/00_DOC_INDEX.md' ? moves.get(original) : route.get(original)) ?? original;
    const external = original.startsWith('../') && existsSync(join(source,original));
    const link = (external ? physicalRelative(join(root,posix.dirname(to)),join(source,original)).replaceAll('\\','/') : relative(to,target)) + fragment;
    const token = `GAME_DOCS_LINK_TOKEN_${replacements.length}_END`;
    replacements.push([token, `${prefix}${destination.startsWith('<') ? `<${link}>` : link}${suffix}`]);
    return token;
  });
  // Non-link project-relative paths in code, scripts, configuration and documentation.
  const names = [...route].flatMap(([from,to]) => [[from,to],...(from.startsWith('docs/') ? [[posix.basename(from),to]] : [])]);
  const mapping = new Map(names.sort(([left],[right]) => right.length-left.length));
  const pattern = new RegExp(`(?<![A-Za-z0-9_/.\\\\-])(?:${[...mapping.keys()].map(esc).join('|')})(?![A-Za-z0-9_.-])`,'g');
  body = body.replace(pattern, (match) => mapping.get(match));
  body = body.replaceAll('docs/BROWSER_PROTOTYPE_*.md', `${browser}/design/**`);
  for (const [token,replacement] of replacements) body = body.replace(token, replacement);
  return body;
}

const before = '| Обязательные зоны, обязательные требования и категории «безопасно / идеально / грязно» из исходного Godot | В браузерном срезе действие оценивается по очкам, давлению и понятным последствиям; обязательных координат и отдельной шкалы качества нет |';
const after = `<!-- game-docs:rule id=zones version=browser -->\nВ браузерном срезе действие оценивается по очкам, давлению и понятным последствиям; обязательных координат и отдельной шкалы качества нет. [Старое правило относится к Godot](../../godot/design/GAME_DESIGN.md).`;
const godotBefore = '- several working zones;\n- mandatory requirements without which the document cannot be credited;';
const godotAfter = '<!-- game-docs:rule id=zones version=godot -->\n- several working zones; mandatory requirements without which the document cannot be credited;';
const index = readText('docs/00_DOC_INDEX.md').replaceAll('\r\n','\n');
const godotStatus = index.split('### Основная дорожная карта Godot')[1].split('\n---')[0].trim();
let browserStatusExcerpt;

function transform(body, from, to) {
  if (['docs/BROWSER_PROTOTYPE_REVIEW.md','docs/BROWSER_PROTOTYPE_SIMPLIFICATION.md'].includes(from)) {
    // Исторические номера строк относятся к прежней редакции, некоторые уже вне файла.
    // Сохраняем номер в подписи источника; ссылка ведёт к текущему документу целиком.
    body = body.replace(/\[([^\]\n]+)\]\((BROWSER_PROTOTYPE_[A-Z_]+\.md)#L(\d+(?:-L\d+)?)\)/g,
      (_,label,target,line) => `[${label}; историческая строка ${line}](${target})`);
    body = body.replace(/^(#[^\n]+\n)/,'$1\nИсторические ссылки на строки относятся к прежним редакциям документов; номер сохранён, ссылка ведёт к документу в текущей структуре.\n');
  }
  if (from === 'docs/BROWSER_PROTOTYPE_GAME_DESIGN.md') {
    if (!body.includes(before)) throw new Error('Браузерный образец изменился');
    body = body.replace(before, '| Обязательные зоны и требования из исходного Godot | [Правило браузерной версии](#игровые-зоны) |');
    // The marker is outside the table, keeping its exact canonical sentence in one place.
    body = body.replace('## 1. Граница согласования', `## Игровые зоны\n\n${after.replace('](../../godot/design/GAME_DESIGN.md)', '](DESIGN_REFERENCE.md)')}\n\n## 1. Граница согласования`);
    const realized = /^\| Реализовано \|[^\n]*\n/m.exec(body)?.[0];
    const results = /^\*\*Результат проверки\.\*\* .*?\[Фактическое состояние\]\([^\n]*?\)\./m.exec(body)?.[0];
    if (!realized || !results) throw new Error('Исходные сведения о состоянии изменились.');
    browserStatusExcerpt = `# Историческое состояние из прежнего геймдизайна\n\nСнимок на момент учебного переноса. Действующее состояние ведётся в [STATUS](../STATUS.md).\n\n| Состояние | Что входит |\n|---|---|\n${realized}\n${rewriteLinks(results,from,`${browser}/archive/DESIGN_STATUS.md`)}\n`;
    body = body.replace(realized,'').replace(results,'[Состояние сборки и результаты проверок](../DEVELOPMENT_STATUS.md#сейчас).');
  }
  if (from === 'docs/DESIGN_REFERENCE.md') {
    if (!body.includes(godotBefore)) throw new Error('Godot-образец изменился');
    body = body.replace(godotBefore,godotAfter);
  }
  body = rewriteLinks(body,from,to);
  if (from === 'AGENTS.md') {
    body = body.replace(/^(#.*\n)/, `$1\n## Выбор версии игры\n\nНачни с [карты документов](docs/README.md). Для browser действуют [дизайн](docs/versions/browser/design/GAME_DESIGN.md), [план](docs/versions/browser/PLAN.md) и [статус](docs/versions/browser/STATUS.md), для Godot — [дизайн](docs/versions/godot/design/GAME_DESIGN.md), [план](docs/versions/godot/PLAN.md) и [статус](docs/versions/godot/STATUS.md). Уточни версию, если область не задана. Правила, статус и доказательства относятся только к своей версии, перенос правил между версиями согласуется с автором. При конфликте покажи формулировки, источник и последствия. После принятия обнови правило, [журнал](docs/shared/IDEA_LOG.md), зависимости и ссылки. Действующие технические протоколы ниже сохраняются.\n`);
  }
  if (from === 'docs/00_DOC_INDEX.md') body = `# Архив карты до миграции\n\nИсторический снимок прежней структуры. Действующая маршрутизация — [карта игры](../../README.md), текущее состояние — STATUS каждой версии.\n\n${body}`;
  if (from === 'docs/14_GLOBAL_PROJECT_PLAN.md') body = `# Маршрут разработки Godot\n\nДействующие [PXX](tech/PXX_ROADMAP.md), [DXX](tech/DXX_ROADMAP.md), [очередь](../../shared/workflow/TASK_QUEUE.md). Текущее состояние сборки — [STATUS](STATUS.md). Ниже сохранён исходный план и его исторические отметки.\n\n${body}`;
  if (from === 'DEVELOPMENT_STATUS.md') body = body.replace('## Проверки', '## Проверки\n\nУчебное испытание миграции документов: актуальные правила перенесены без изменений игрового поведения, ссылки и проверки проекта обновлены по отдельному плану. Это изменение документации; новый игровой замер автора не проводился.');
  if (from === '.codex/commands/scripts/check_development_status.py') {
    body = body.replace(`"--", "browser-prototype/", "${browser}/design/**"],`, `"--", "browser-prototype/", "${browser}/design/",\n         "${browser}/tech/", "${browser}/experiments/", "${browser}/PLAN.md"],`);
  }
  if (from === '.github/workflows/docs-governance.yml') {
    body = body.replaceAll(`"${browser}/design/**"`, `"${browser}/**"`);
  }
  return body;
}

function sourceFiles(directory='') {
  return readdirSync(join(root,directory),{withFileTypes:true}).flatMap((entry) => {
    if (['.git','.godot','node_modules','__pycache__'].includes(entry.name)) return [];
    const path = posix.join(directory,entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    if (entry.isFile() && /\.(md|py|ps1|json|ya?ml|mjs|txt|toml)$/i.test(path)) return [path];
    return [];
  });
}

for (const from of sourceFiles()) {
  const bytes = read(from);
  const original = bytes.toString('utf8');
  if (!Buffer.from(original,'utf8').equals(bytes)) continue;
  const to = moves.get(from) ?? from;
  const text = transform(original,from,to);
  if (text !== original || to !== from) files.push({from,to,sha256:sha256(bytes),text});
}

files.push({to:'docs/shared/VISION.md',text:`# Замысел The Stamper\n\nАвтор хочет испытывать удивление от самостоятельно найденного взаимодействия печатей и его неожиданно мощного результата. [Слова автора и происхождение замысла](IDEA_LOG.md#13-какое-решение-игрока-усиливает-сборка).\n\nСуществуют отдельные версии Godot и browser. [Карта игры](../README.md) ведёт к их собственным правилам, ходу разработки и доказательствам.\n`});
files.push({to:'docs/README.md',text:`# The Stamper · карта документов\n\n[Общий замысел](shared/VISION.md) · [происхождение идей](shared/IDEA_LOG.md). Версию выбирай по задаче.\n\n| Версия | Правила | Техника | План | Состояние | Опыты |\n| --- | --- | --- | --- | --- | --- |\n| browser | [дизайн](versions/browser/design/GAME_DESIGN.md) | [архитектура](versions/browser/tech/BROWSER_PROTOTYPE_ARCHITECTURE.md), [контракты](versions/browser/tech/BROWSER_PROTOTYPE_CONTRACTS.md), [ядро](versions/browser/tech/BROWSER_PROTOTYPE_CORE.md), [примеры](versions/browser/tech/BROWSER_PROTOTYPE_CASES.md) | [план](versions/browser/PLAN.md) | [статус](versions/browser/STATUS.md) | [баланс и метод](versions/browser/experiments/BROWSER_PROTOTYPE_BALANCE.md) |\n| godot | [дизайн](versions/godot/design/GAME_DESIGN.md), [логика](versions/godot/design/01_LOGIC_SHEET.md), [принятые решения](versions/godot/design/05_DECISIONS.md) | [схемы](versions/godot/tech/04_DATA_SCHEMAS.md), [словарь](versions/godot/tech/07_GLOSSARY.md), [состояния](versions/godot/tech/08_DOCUMENT_STATE_MACHINE.md), [DSL](versions/godot/tech/09_CONDITION_DSL.md) | [план](versions/godot/PLAN.md) | [статус](versions/godot/STATUS.md) | [аудит игрового поведения](versions/godot/experiments/GAMEPLAY_AUDIT.md) |\n\nДействующий процесс: [вход задач](shared/workflow/21_AGENT_TASK_INTAKE.md), [очередь](shared/workflow/TASK_QUEUE.md), [агентская модель](shared/workflow/24_AGENT_OPERATING_MODEL.md), [протокол ревью](shared/workflow/22_AGENT_REVIEW_PROTOCOL.md); [историческая карта со старым контекстом](shared/archive/00_DOC_INDEX.md).\n`});
files.push({to:`${godot}/STATUS.md`,text:`# The Stamper · Godot · состояние из старой карты\n\nПеренесено для испытания структуры из раздела «Основная дорожная карта Godot» исходной карты от 2026-12-23. Сборка Godot повторно не запускалась в ходе переноса.\n\n${rewriteLinks(godotStatus,'docs/00_DOC_INDEX.md',`${godot}/STATUS.md`)}\n\nТочный перечень этапов — [PXX](tech/PXX_ROADMAP.md), [DXX](tech/DXX_ROADMAP.md). Ранее выполненные проверки — [история этапов](archive/PXX_STAGE_HISTORY.md).\n`});
files.push({to:`${browser}/archive/DESIGN_STATUS.md`,text:browserStatusExcerpt});

// Вычисляем ожидаемый отпечаток после переноса тем же контрактом, что и существующая проверка.
const workingNames = execFileSync('git',['ls-files','-z','--cached','--others','--exclude-standard','--','browser-prototype/'],{cwd:root}).toString('utf8').split('\0').filter(Boolean);
const entries = new Map(files.map((entry) => [entry.to,entry]));
const gameNames = files.filter((file) => file.to.startsWith(`${browser}/design/`) || file.to.startsWith(`${browser}/tech/`) || file.to.startsWith(`${browser}/experiments/`) || file.to === `${browser}/PLAN.md`).map((file) => file.to);
const digest = createHash('sha256');
for (const name of [...new Set([...workingNames,...gameNames])].sort()) {
  if (!entries.has(name) && !exists(name)) continue;
  let bytes = entries.has(name) ? Buffer.from(entries.get(name).text,'utf8') : read(name);
  if (!bytes.includes(0)) bytes = Buffer.from(bytes.toString('utf8').replaceAll('\r\n','\n'),'utf8');
  digest.update(name + '\0');
  digest.update(createHash('sha256').update(bytes).digest());
}
const status = entries.get(`${browser}/STATUS.md`);
status.text = status.text.replace(/<!-- prototype-sha256: [^>]+ -->/,`<!-- prototype-sha256: ${digest.digest('hex')} -->`);

const browserRule = files.find((entry) => entry.from === 'docs/BROWSER_PROTOTYPE_GAME_DESIGN.md');
const extracted = browserRule.text.match(/<!-- game-docs:rule id=zones version=browser -->\n[^\n]+/)[0];
const plan = {schema:1, approval:'', sample:{from:'docs/BROWSER_PROTOTYPE_GAME_DESIGN.md',before,after:extracted,rationale:'В каждой версии хранится своё действующее правило. Исходный выбор автора не изменён. Отличие браузера и Godot становится видимым из его версии.'},files};
writeFileSync(planFile, JSON.stringify(plan,null,2));
const copied = files.filter((file) => file.from).every(({from,sha256:expected}) => sha256(readFileSync(join(source,from)))===expected);
if (!copied) throw new Error('Исходные материалы изменились в ходе копирования');
console.log(JSON.stringify({root,planFile,files:files.length,moves:moves.size,sourceMatchesCopy:copied}));
