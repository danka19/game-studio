import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { ID, UUID, checkText, conflictReport, hash, loadJournal, newEvent, projection } from './profile-journal.mjs';
import { appendEvent, commitPending, localDestination, openRepository, synchronize, workingFiles } from './profile-git.mjs';

const usage = `profile.mjs <команда> [--home <каталог профиля>]
  sync
  show
  connect --local <абсолютный путь к отдельному bare Git>
  set <id> --text <пожелание> --conditions <условия> --source <источник> --reason <основание>
  delete <id> --reason <основание>
  resolve <id> (--event <ревизия> | --delete) --reason <решение автора>`;

function parseArgs(argv) {
  const [command, ...args] = argv;
  if (!command || command === '--help') return { command: 'help' };
  const allowed = {
    sync: [], show: [], connect: ['local'], set: ['text', 'conditions', 'source', 'reason'],
    delete: ['reason'], resolve: ['event', 'delete', 'reason'],
  };
  if (!Object.hasOwn(allowed, command)) throw new Error(usage);
  const options = {};
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    const name = arg.slice(2);
    if ((name !== 'home' && !allowed[command].includes(name)) || Object.hasOwn(options, name)) throw new Error(`Неизвестный или повторный параметр ${arg}`);
    if (name === 'delete') options[name] = true;
    else {
      if (!args[i + 1] || args[i + 1].startsWith('--')) throw new Error(`Требуется значение ${arg}`);
      options[name] = args[++i];
    }
  }
  const needsId = ['set', 'delete', 'resolve'].includes(command);
  if (positional.length !== Number(needsId) || (needsId && !ID.test(positional[0]))) {
    throw new Error('id: 1–64 строчных латинских букв, цифр, точек, дефисов и подчёркиваний, начиная с буквы/цифры');
  }
  if (needsId) options.reason = checkText(options.reason, 'reason');
  if (command === 'set') {
    for (const name of ['text', 'conditions', 'source']) options[name] = checkText(options[name], name);
  }
  if (command === 'resolve' && (Boolean(options.event) === Boolean(options.delete) || (options.event && !UUID.test(options.event)))) {
    throw new Error('Укажите одну ревизию --event или подтвердите --delete');
  }
  if (command === 'connect') options.local = localDestination(options.local);
  return { command, id: positional[0], options, home: resolve(options.home ?? join(homedir(), '.codex', 'game-studio')) };
}

function regularFile(path) {
  let info;
  try {
    info = lstatSync(path);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  if (!info.isFile() || info.isSymbolicLink()) throw new Error(`PATH_INVALID: ${path} не является обычным файлом`);
  return readFileSync(path);
}

function atomicWrite(path, value) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, value, { flag: 'wx' });
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

function assertManualUnchanged(home, journal) {
  const path = join(home, 'preferences.md');
  const current = regularFile(path);
  if (!current) return;
  const previousHash = regularFile(join(home, 'projection.sha256'))?.toString('utf8').trim();
  const currentHash = hash(current);
  if (!journal || (currentHash !== hash(projection(journal)) && currentHash !== previousHash)) {
    throw new Error('MANUAL_EDIT: preferences.md содержит ручную редакцию. Файл сохранён. Согласуйте её, сохраните копию, восстановите последнюю управляемую редакцию и перенесите нужные записи через CLI.');
  }
}

function writeProjection(home, journal) {
  assertManualUnchanged(home, journal);
  const contents = projection(journal);
  atomicWrite(join(home, 'preferences.md'), contents);
  atomicWrite(join(home, 'projection.sha256'), `${hash(contents)}\n`);
}

function connection(home) {
  const config = regularFile(join(home, 'connection.json'));
  if (!config) return null;
  const value = JSON.parse(config.toString('utf8'));
  if (value.schema !== 1 || value.kind !== 'local') throw new Error('NETWORK_BLOCKED: неподдерживаемое назначение синхронизации');
  return localDestination(value.path, false);
}

function report(journal, pending = null, status = 'LOCAL') {
  const conflicts = conflictReport(journal);
  if (pending !== null) console.error(`PENDING: локальные ревизии сохранены; повторите sync при следующем обращении. ${pending}`);
  else console.log(status === 'SYNCED' ? 'SYNCED: обмен проверен' : 'LOCAL: профиль локальный');
  if (conflicts) console.error(conflicts);
  return pending !== null || conflicts ? 2 : 0;
}

function chooseEvent(command, id, options, journal) {
  const entry = journal.entries.get(id);
  if (command === 'set') {
    if (entry?.hasDeletion) throw new Error(`DELETED: ${id} удалён; для нового предпочтения нужен новый id`);
    if (entry?.conflict) throw new Error(`CONFLICT: ${id}, используйте resolve после решения автора`);
    const preference = { text: options.text, conditions: options.conditions, source: options.source };
    if (JSON.stringify(entry?.active?.preference) === JSON.stringify(preference) && entry.active.reason === options.reason) return null;
    return newEvent(id, entry, 'set', options.reason, preference);
  }
  if (!entry) throw new Error(`Неизвестный id ${id}`);
  if (command === 'delete') {
    if (entry.conflict) throw new Error(`CONFLICT: ${id}, используйте resolve после решения автора`);
    return entry.hasDeletion ? null : newEvent(id, entry, 'delete', options.reason);
  }
  if (!entry.conflict) throw new Error(`Нет активного конфликта ${id}`);
  if (options.delete) return newEvent(id, entry, 'delete', options.reason);
  if (entry.hasDeletion) throw new Error(`DELETED: ${id} нельзя восстановить; подтвердите удаление или заведите новый id`);
  const chosen = entry.heads.find(event => event.revision === options.event);
  if (!chosen) throw new Error(`Ревизия ${options.event} отсутствует среди конкурирующих вариантов ${id}`);
  return newEvent(id, entry, 'set', options.reason, chosen.preference);
}

function isWithin(parent, path) {
  const rel = relative(parent, path);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function execute({ command, id, options, home }) {
  if (command === 'help') {
    console.log(usage);
    return 0;
  }
  if (command === 'connect' && (isWithin(home, options.local) || isWithin(options.local, home))) {
    throw new Error('PATH_INVALID: локальное назначение и каталог профиля должны быть раздельными');
  }
  const create = command === 'set' || command === 'connect';
  if (!existsSync(home)) {
    if (!create) {
      if (command === 'sync' || command === 'show') {
        console.log('NO_PROFILE: локальный профиль ещё не создан');
        return 0;
      }
      throw new Error('NO_PROFILE: локальный профиль ещё не создан');
    }
    mkdirSync(home, { recursive: true });
  }
  if (!lstatSync(home).isDirectory() || lstatSync(home).isSymbolicLink()) throw new Error(`PATH_INVALID: ${home}`);
  const lockPath = join(home, 'profile.lock');
  let lock;
  try {
    lock = openSync(lockPath, 'wx');
    writeFileSync(lock, `${process.pid}\n`);
  } catch (error) {
    if (lock !== undefined) {
      closeSync(lock);
      rmSync(lockPath, { force: true });
    }
    throw new Error(`LOCKED: профиль занят или требует проверки — ${error.message}`);
  }
  try {
    const existing = openRepository(home, false);
    assertManualUnchanged(home, existing ? loadJournal(workingFiles(existing)) : null);
    const repository = existing ?? openRepository(home, create);
    if (!repository) {
      if (command === 'sync' || command === 'show') {
        console.log('NO_PROFILE: локальный профиль ещё не создан');
        return 0;
      }
      throw new Error('NO_PROFILE: локальный профиль ещё не создан');
    }
    let journal = loadJournal(commitPending(repository));
    writeProjection(home, journal);
    let remote = connection(home);
    if (command === 'connect') {
      if (remote && remote !== options.local) throw new Error('Назначение уже задано. Для другого назначения требуется отдельная миграция профиля.');
      remote = options.local;
      atomicWrite(join(home, 'connection.json'), `${JSON.stringify({ schema: 1, kind: 'local', path: remote }, null, 2)}\n`);
    }
    if (command === 'show') {
      console.log(projection(journal));
      const conflicts = conflictReport(journal);
      if (conflicts) console.log(conflicts);
      return 0;
    }
    if (['set', 'delete', 'resolve'].includes(command)) {
      const event = chooseEvent(command, id, options, journal);
      if (event) {
        journal = loadJournal(appendEvent(repository, event));
        writeProjection(home, journal);
        console.log(`SAVED: локальная ревизия ${event.revision}`);
      }
    }
    if (!remote) return report(journal);
    const result = synchronize(repository, remote, merged => {
      journal = loadJournal(merged);
      writeProjection(home, journal);
    });
    return report(journal, result.pending, 'SYNCED');
  } finally {
    closeSync(lock);
    rmSync(lockPath, { force: true });
  }
}

try {
  process.exitCode = execute(parseArgs(process.argv.slice(2)));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
