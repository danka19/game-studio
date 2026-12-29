import { createHash } from 'node:crypto';
import {
  existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync,
  rmSync, rmdirSync, writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/;
const mandatory = ['AGENTS.md', 'docs/README.md', 'docs/shared/VISION.md'];

function validateId(value, label) {
  if (!idPattern.test(value ?? '')) throw new Error(`Недопустимое имя ${label}: ${value}`);
  return value;
}

function localPath(root, path) {
  if (typeof path !== 'string' || !path || isAbsolute(path) || path.includes('\\') ||
      path.includes(':') || path.split('/').some((part) => !part || part === '.' || part === '..')) {
    throw new Error(`Путь вне допустимого корня: ${path}`);
  }
  let location = root;
  for (const part of path.split('/')) {
    if (/[. ]$/.test(part) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)) {
      throw new Error(`Недопустимое имя файла: ${part}`);
    }
    location = join(location, part);
    const stat = lstatSync(location, {throwIfNoEntry:false});
    if (stat?.isSymbolicLink() || (stat?.isFile() && stat.nlink > 1)) {
      throw new Error(`Ссылка/перенаправление пути в корне: ${path}`);
    }
  }
  return location;
}

function fileData(root, path) {
  const location = localPath(root, path);
  if (!existsSync(location)) return undefined;
  if (!lstatSync(location).isFile()) throw new Error(`Ожидался файл: ${path}`);
  return readFileSync(location);
}

function put(root, path, data) {
  const location = localPath(root, path);
  mkdirSync(dirname(location), {recursive:true});
  writeFileSync(location, data);
}

function init(root, version) {
  validateId(version, 'версии');
  const files = {
    'AGENTS.md': `# Порядок работы над игрой\n\n1. Начинай с [карты документов](docs/README.md) и точно назови версию игры. Без выбора при нескольких версиях уточни область.\n2. Открой принятые правила в design/ этой версии, историю решений в IDEA_LOG.md, а состояние сборки — в её STATUS.md, когда эти документы появятся. При конфликте сохрани обе формулировки и источники, выясни область действия. Существенный выбор согласуй.\n3. TDD и независимая игровая QA обязательны для изменения проверяемого поведения. Проверяй обратные ссылки, код, тесты, совместимость и откат. После решения обнови правило, журнал и ссылки в пределах полномочий.\n4. Правила игры живут в профильных документах, а утверждения о сборке — в STATUS.md своей версии.\n`,
    'docs/README.md': `# Карта игры\n\n[Замысел](shared/VISION.md)\n\nВерсия **${version}**. Первое принятое правило оформляется в versions/${version}/design/GAME_DESIGN.md. Добавляй ссылки на дизайн, технику, план, статус, эксперименты и архив по мере появления. При двух версиях отдельные ссылки для каждой. Обзор и навигация здесь, состояние сборки в STATUS.md соответствующей версии.\n`,
    'docs/shared/VISION.md': '# Замысел игры\n\nЗаполняется из авторского питча. Открытые вопросы, голос автора и желаемый игровой опыт.\n',
  };
  const pending = mandatory.filter(path => fileData(root, path) === undefined);
  const created = [];
  const directories = [];
  try {
    for (const path of pending) {
      const location = localPath(root, path);
      let dir = root;
      for (const segment of path.split('/').slice(0,-1)) {
        dir = join(dir,segment);
        if (!existsSync(dir)) { mkdirSync(dir); directories.push(dir); }
      }
      writeFileSync(location, files[path], {flag:'wx'});
      created.push(path);
    }
  } catch (error) {
    for (const path of created.reverse()) {
      if (fileData(root,path)?.equals(Buffer.from(files[path]))) rmSync(localPath(root,path));
    }
    for (const dir of directories.reverse()) {
      try { rmdirSync(dir); } catch { /* keep populated directories */ }
    }
    throw error;
  }
  console.log(pending.includes('docs/README.md')
    ? `Создана карта документов (${version}).`
    : 'Существующая карта сохранена. Проверь версии в docs/README.md.');
}

function readPlan(root, argument) {
  if (!argument) throw new Error('Укажи путь к плану JSON.');
  const path = isAbsolute(argument) ? argument : resolve(root, argument);
  const plan = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
  if (plan.schema !== 1 || !Array.isArray(plan.files) || !plan.files.length) {
    throw new Error('План должен иметь schema=1 и непустой список files.');
  }
  const sources = new Set();
  const targets = new Set();
  for (const file of plan.files) {
    localPath(root, file.to);
    if (targets.has(file.to.toLowerCase())) throw new Error(`Дубль назначения ${file.to}`);
    targets.add(file.to.toLowerCase());
    if (typeof file.text !== 'string') throw new Error(`Укажи конечный текст ${file.to}`);
    if (file.from !== undefined) {
      localPath(root, file.from);
      if (sources.has(file.from.toLowerCase())) throw new Error(`Дубль источника ${file.from}`);
      sources.add(file.from.toLowerCase());
      if (!/^[a-f0-9]{64}$/i.test(file.sha256 ?? '')) throw new Error(`Нет SHA256: ${file.from}`);
    }
  }
  for (const file of plan.files) {
    if (file.from !== file.to && sources.has(file.to.toLowerCase())) {
      throw new Error(`Пересекающиеся источник и назначение ${file.to}`);
    }
  }
  const sample = plan.sample;
  if (!sample || !['from', 'before', 'after', 'rationale'].every((key) => typeof sample[key] === 'string' && sample[key].trim())) {
    throw new Error('План должен содержать реальный образец до и после и основание.');
  }
  const sampleFile = plan.files.find((file) => file.from === sample.from);
  if (!sampleFile || !sampleFile.text.includes(sample.after)) throw new Error('Образец не совпадает с планом.');
  return {plan, sampleFile};
}

function showSample(root, argument) {
  const {plan, sampleFile} = readPlan(root, argument);
  const {sample} = plan;
  const content = fileData(root, sample.from);
  if (!content || sha256(content) !== sampleFile.sha256.toLowerCase() || !content.toString().includes(sample.before)) {
    throw new Error(`Образец не совпадает с отпечатком или текстом ${sample.from}`);
  }
  console.log(`До (${sample.from}):\n${sample.before}\n\nПосле (${sampleFile.to}):\n${sample.after}\n\nОснование: ${sample.rationale}`);
}

function applyMigration(root, argument) {
  const {plan, sampleFile} = readPlan(root, argument);
  if (typeof plan.approval !== 'string' || !plan.approval.trim()) throw new Error('Запиши основание согласования образца и полного плана.');
  const final = (file) => Buffer.from(file.text, 'utf8');
  const applied = plan.files.every((file) => {
    const destination = fileData(root, file.to);
    return destination?.equals(final(file)) && (!file.from || file.from === file.to || fileData(root, file.from) === undefined);
  });
  if (applied) {
    console.log('План уже применён.');
    return;
  }
  const original = new Map();
  for (const file of plan.files) {
    if (file.from) {
      const source = fileData(root, file.from);
      if (!source || sha256(source) !== file.sha256.toLowerCase()) throw new Error(`Изменился отпечаток источника ${file.from}`);
      original.set(file.from, source);
    }
    if (file.from !== file.to) {
      if (fileData(root, file.to) !== undefined) throw new Error(`Назначение уже занято: ${file.to}`);
      original.set(file.to, undefined);
    }
  }
  if (!original.get(sampleFile.from).toString('utf8').includes(plan.sample.before)) {
    throw new Error('Образец «до» расходится с источником.');
  }
  // Сохраняем данные до первой записи, возвращаем все затронутые файлы при ошибке записи.
  const touched = new Set();
  const missingDirs = new Set();
  try {
    for (const file of plan.files) {
      for (let dir = dirname(file.to).replaceAll('\\', '/'); dir !== '.' && !existsSync(localPath(root, dir)); dir = dirname(dir).replaceAll('\\', '/')) {
        missingDirs.add(dir);
      }
      touched.add(file.to);
      put(root, file.to, final(file));
    }
    for (const file of plan.files) {
      if (!file.from || file.from === file.to) continue;
      touched.add(file.from);
      rmSync(localPath(root, file.from));
    }
  } catch (error) {
    const rollbackErrors = [];
    for (const path of [...touched].reverse()) {
      try {
        const data = original.get(path);
        if (data === undefined) rmSync(localPath(root, path), {force:true});
        else put(root, path, data);
      } catch (rollbackError) {
        rollbackErrors.push(`${path}: ${rollbackError.message}`);
      }
    }
    for (const dir of [...missingDirs].sort((left, right) => right.length - left.length)) {
      try { rmdirSync(localPath(root, dir)); } catch { /* непустая или уже отсутствующая папка */ }
    }
    const detail = rollbackErrors.length ? `; ошибки восстановления: ${rollbackErrors.join('; ')}` : '; исходные файлы восстановлены';
    throw new Error(`${error.message}${detail}`);
  }
  console.log(`Перенесено ${plan.files.length} файлов. Основание: ${plan.approval}`);
}

function mdFiles(root, directory) {
  const location = localPath(root, directory);
  if (!existsSync(location)) return [];
  return readdirSync(location, {withFileTypes:true}).flatMap((entry) => {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) return mdFiles(root, path);
    if (entry.isFile() && path.toLowerCase().endsWith('.md')) return [path];
    return [];
  });
}

function markedRules(root, paths) {
  const rules = new Map();
  for (const path of paths) {
    const scope = /^docs\/versions\/([^/]+)\/design\//.exec(path);
    if (!scope) continue;
    const lines = fileData(root, path).toString('utf8').split(/\r?\n/);
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index];
      if (!line.includes('<!-- game-docs:rule')) continue;
      const marker = /^\s*<!-- game-docs:rule id=([a-zA-Z0-9_-]+) version=([a-zA-Z0-9_-]+) -->\s*$/.exec(line);
      if (!marker) throw new Error(`Некорректный маркер ${path}:${index+1}`);
      const [, id, version] = marker;
      if (version !== scope[1]) throw new Error(`Правило ${id} чужой версии ${version} в ${path}:${index+1}`);
      const key = `${version}/${id}`;
      if (rules.has(key)) throw new Error(`Дубль правила ${key} в ${path}:${index+1}`);
      const text = lines[index+1]?.trim();
      if (!text || text.startsWith('<!--')) throw new Error(`Нет текста правила ${key} в ${path}:${index+1}`);
      rules.set(key, {path, line:index+2, text});
    }
  }
  return rules;
}

function resolveRule(root, version, id) {
  validateId(version, 'версии');
  validateId(id, 'правила');
  const rules = markedRules(root, mdFiles(root, `docs/versions/${version}/design`));
  const rule = rules.get(`${version}/${id}`);
  if (!rule) throw new Error(`Правило ${id} не найдено в версии ${version}`);
  console.log(`${version}/${id}\n${rule.path}:${rule.line}\n${rule.text}`);
}

function hasAnchor(path, fragment) {
  if (!lstatSync(path).isFile()) return false;
  const body = readFileSync(path, 'utf8');
  const lineRange = /^L(\d+)(?:-L(\d+))?$/.exec(fragment);
  if (lineRange) {
    const last = Number(lineRange[2] ?? lineRange[1]);
    return Number(lineRange[1]) > 0 && last >= Number(lineRange[1]) && last <= body.split(/\r?\n/).length;
  }
  if (!/\.md$/i.test(path)) return true;
  const used = new Map();
  for (const [, title] of body.matchAll(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/gm)) {
    const slug = title.toLowerCase().replace(/[^\p{L}\p{N}\- _]/gu, '').replaceAll(' ', '-');
    const count = used.get(slug) ?? 0;
    used.set(slug, count + 1);
    if (fragment === (count ? `${slug}-${count}` : slug)) return true;
  }
  for (const [, name] of body.matchAll(/(?:id|name)=["']([^"']+)["']/g)) {
    if (name === fragment) return true;
  }
  return false;
}

function checkLinks(root, paths) {
  const failures = [];
  const external = [];
  for (const path of paths) {
    const body = fileData(root, path).toString('utf8');
    for (const link of body.matchAll(/\[[^\]\n]+\]\((<[^>\n]+>|[^\s)]+)(?:\s+"[^"\n]*")?\)/g)) {
      const destination = link[1].replace(/^<|>$/g, '');
      const [rawName, fragment] = destination.split('#', 2);
      const name = rawName.split('?', 1)[0];
      if (/^[a-z]+:/i.test(name) || name.startsWith('//')) continue;
      const decoded = decodeURI(name);
      const target = !name ? join(root, path) : decoded.startsWith('/') ? resolve(root, decoded.slice(1)) : resolve(root, dirname(path), decoded);
      const scoped = relative(root, target);
      if (scoped === '..' || scoped.startsWith(`..${sep}`) || isAbsolute(scoped)) {
        external.push(`${path} -> ${destination}`);
        continue;
      }
      if (!existsSync(target) || (fragment && !hasAnchor(target, decodeURIComponent(fragment)))) failures.push(`${path} -> ${destination}`);
    }
  }
  for (const warning of [...new Set(external)]) console.log(`Внешняя ссылка, проверяется отдельно: ${warning}`);
  if (failures.length) throw new Error(`Отсутствуют цели локальных ссылок или якорей:\n${[...new Set(failures)].join('\n')}`);
}

function check(root) {
  for (const path of mandatory) {
    if (!fileData(root, path)?.toString('utf8').trim()) throw new Error(`Нет обязательного документа ${path}`);
  }
  const paths = mdFiles(root, 'docs');
  for (const path of paths) {
    if (path.startsWith('docs/versions/')) {
      const [, , version, section] = path.split('/');
      validateId(version, 'версии');
      if (!['design', 'tech', 'experiments', 'archive', 'PLAN.md', 'STATUS.md'].includes(section)) {
        throw new Error(`Неразмеченный раздел версии: ${path}`);
      }
    }
  }
  markedRules(root, paths);
  checkLinks(root, ['AGENTS.md', ...paths]);
  console.log(`Документы и локальные ссылки проверены: ${paths.length + 1}.`);
}

try {
  const [, , command, directory, ...args] = process.argv;
  if (!directory) throw new Error('Укажи команду и корень игры.');
  const root = resolve(directory);
  if (command === 'init') mkdirSync(root, {recursive:true});
  const canonicalRoot = realpathSync(root);
  switch (command) {
    case 'init':
      if (args.length !== 0 && (args.length !== 2 || args[0] !== '--version')) throw new Error('init <корень> [--version имя]');
      init(canonicalRoot, args[1] ?? 'main'); break;
    case 'sample': showSample(canonicalRoot, args[0]); break;
    case 'migrate': applyMigration(canonicalRoot, args[0]); break;
    case 'check': check(canonicalRoot); break;
    case 'resolve': resolveRule(canonicalRoot, args[0], args[1]); break;
    default: throw new Error(`Неизвестная команда: ${command}`);
  }
} catch (error) {
  console.error(`game-docs: ${error.message}`);
  process.exitCode = 1;
}
