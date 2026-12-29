import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { devNull } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { UUID, loadJournal, unionFiles } from './profile-journal.mjs';

const branch = 'refs/heads/profile';
const eventPath = /^events\/([0-9a-f-]{36}\.json)$/;

function runGit(args, cwd) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name)));
  Object.assign(env, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : devNull, GIT_TERMINAL_PROMPT: '0' });
  const result = spawnSync('git', [
    '-c', 'protocol.allow=never', '-c', 'protocol.file.allow=always', '-c', 'core.hooksPath=/dev/null',
    '-c', 'core.fsmonitor=false', '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false',
    '-c', 'user.name=Game Studio', '-c', 'user.email=game-studio@localhost', ...args,
  ], { cwd, env, encoding: 'utf8', timeout: 20_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true });
  if (result.error) throw new Error(`GIT_ERROR: ${result.error.message}`);
  return result;
}

function requireGit(args, cwd) {
  const result = runGit(args, cwd);
  if (result.status !== 0) throw new Error(`GIT_ERROR: ${args[0]}: ${result.stderr.trim() || result.stdout.trim()}`);
  return result.stdout;
}

function checkDirectory(path) {
  const stat = lstatSync(path);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`PATH_INVALID: нужен обычный каталог ${path}`);
}

function checkFile(path) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`PATH_INVALID: нужен обычный файл ${path}`);
}

// A managed profile repository deliberately has no remote URL or custom Git
// configuration. Reject additions, including URL remapping and config include,
// before running any Git operation that might follow them.
function checkGitConfig(directory) {
  const config = join(directory, 'config');
  checkFile(config);
  const keys = requireGit(['config', '--file', config, '--no-includes', '--name-only', '--list']).split(/\r?\n/).filter(Boolean);
  const allowed = new Set([
    'core.repositoryformatversion', 'core.filemode', 'core.bare', 'core.logallrefupdates',
    'core.symlinks', 'core.ignorecase', 'core.precomposeunicode', 'extensions.objectformat',
    'receive.denynonfastforwards', 'receive.denydeletes',
  ]);
  if (keys.some(key => !allowed.has(key.toLowerCase()))) {
    throw new Error('GIT_CONFIG_INVALID: обнаружены дополнительные настройки Git, сохранены для разбора');
  }
}

export function localDestination(path, verify = true) {
  if (typeof path !== 'string' || !isAbsolute(path) || /^(?:\\\\|\/\/)/.test(path) || /[\x00-\x1f]/.test(path)) {
    throw new Error('NETWORK_BLOCKED: поддерживается только абсолютный путь к локальному bare Git');
  }
  const absolute = resolve(path);
  if (!verify) return absolute;
  checkDirectory(absolute);
  const canonical = realpathSync(absolute);
  if (/^(?:\\\\|\/\/)/.test(canonical)) throw new Error('NETWORK_BLOCKED: сетевой путь запрещён');
  checkGitConfig(canonical);
  if (requireGit([`--git-dir=${canonical}`, 'rev-parse', '--is-bare-repository']).trim() !== 'true') {
    throw new Error('PATH_INVALID: назначение должно быть отдельным bare Git');
  }
  return canonical;
}

export function openRepository(home, create) {
  const repository = join(home, 'repository');
  if (!existsSync(repository)) {
    if (!create) return undefined;
    requireGit(['init', '--initial-branch=profile', '--template=', repository]);
  }
  checkDirectory(repository);
  checkDirectory(join(repository, '.git'));
  checkGitConfig(join(repository, '.git'));
  const top = requireGit(['rev-parse', '--show-toplevel'], repository).trim();
  if (realpathSync(top) !== realpathSync(repository) || requireGit(['symbolic-ref', 'HEAD'], repository).trim() !== branch) {
    throw new Error('GIT_ERROR: каталог профиля должен быть отдельным рабочим Git на ветке profile');
  }
  if (runGit(['rev-parse', '--verify', 'HEAD'], repository).status !== 0) {
    if (workingFiles(repository).size || requireGit(['status', '--porcelain', '--untracked-files=all'], repository).trim()) {
      throw new Error('JOURNAL_INVALID: прерванная инициализация содержит данные; нужен разбор');
    }
    requireGit(['commit', '--allow-empty', '-m', 'Initialize Game Studio profile'], repository);
  }
  return repository;
}

export function workingFiles(repository) {
  const files = new Map();
  for (const entry of readdirSync(repository)) {
    if (entry !== '.git' && entry !== 'events') throw new Error(`JOURNAL_INVALID: лишний файл в репозитории ${entry}`);
  }
  const directory = join(repository, 'events');
  if (!existsSync(directory)) return files;
  checkDirectory(directory);
  for (const filename of readdirSync(directory)) {
    if (!filename.endsWith('.json') || !UUID.test(filename.slice(0, -5))) throw new Error(`JOURNAL_INVALID: имя ${filename}`);
    const path = join(directory, filename);
    checkFile(path);
    files.set(filename, readFileSync(path, 'utf8'));
  }
  return files;
}

function treeFiles(repository, revision) {
  const files = new Map();
  const records = requireGit(['ls-tree', '-rz', '--full-tree', revision], repository).split('\0').filter(Boolean);
  for (const record of records) {
    const match = record.match(/^100644 blob ([0-9a-f]+)\t(.+)$/);
    const name = match?.[2].match(eventPath)?.[1];
    if (!name || !UUID.test(name.slice(0, -5))) throw new Error(`JOURNAL_INVALID: неожиданное содержимое дерева ${record}`);
    files.set(name, requireGit(['cat-file', 'blob', match[1]], repository));
  }
  loadJournal(files);
  return files;
}

function equalFiles(first, second) {
  return first.size === second.size && [...first].every(([name, value]) => second.get(name) === value);
}

function validateHistory(repository, revision) {
  // Every merge must preserve the events of each parent. Validate the history,
  // not only the latest tree, including on a newly connected empty copy.
  const changed = requireGit(['log', '-m', '--format=', '--name-status', '--diff-filter=DMRT', '--no-renames', revision, '--', 'events/'], repository);
  if (changed.trim()) throw new Error('JOURNAL_INVALID: в истории удалена или изменена неизменяемая ревизия');
}

export function commitPending(repository, message = 'Recover local profile revisions') {
  validateHistory(repository, 'HEAD');
  const previous = treeFiles(repository, 'HEAD');
  const working = workingFiles(repository);
  if (!equalFiles(unionFiles(previous, working), working)) throw new Error('JOURNAL_INVALID: удалена ревизия из рабочего каталога');
  const status = requireGit(['status', '--porcelain=v1', '--untracked-files=all', '--no-renames'], repository)
    .split(/\r?\n/).filter(Boolean);
  if (status.some(line => !/^(?:\?\?|A ) events\/[0-9a-f-]{36}\.json$/.test(line))) {
    throw new Error('JOURNAL_INVALID: неожиданные локальные изменения Git, сохранены для разбора');
  }
  if (!equalFiles(previous, working)) {
    requireGit(['add', '--', 'events'], repository);
    requireGit(['commit', '-m', message], repository);
  } else if (status.length) {
    throw new Error('JOURNAL_INVALID: неожиданный индекс Git');
  }
  return working;
}

export function appendEvent(repository, event) {
  const directory = join(repository, 'events');
  mkdirSync(directory, { recursive: true });
  checkDirectory(directory);
  const target = join(directory, `${event.revision}.json`);
  const temporary = join(repository, '.git', `profile-event-${event.revision}.tmp`);
  if (existsSync(target)) throw new Error('JOURNAL_INVALID: повторный идентификатор ревизии');
  try {
    writeFileSync(temporary, `${JSON.stringify(event, null, 2)}\n`, { flag: 'wx' });
    renameSync(temporary, target);
  } finally {
    rmSync(temporary, { force: true });
  }
  return commitPending(repository, `${event.kind} ${event.id}`);
}

function isAncestor(repository, first, second) {
  const result = runGit(['merge-base', '--is-ancestor', first, second], repository);
  if (result.status === 0) return true;
  if (result.status === 1) return false;
  throw new Error(`GIT_ERROR: merge-base: ${result.stderr}`);
}

function mergeFetched(repository, incoming) {
  validateHistory(repository, incoming);
  const local = requireGit(['rev-parse', 'HEAD'], repository).trim();
  const localFiles = treeFiles(repository, local);
  const incomingFiles = treeFiles(repository, incoming);
  const combined = unionFiles(localFiles, incomingFiles);
  if (isAncestor(repository, incoming, local)) return localFiles;
  let next = incoming;
  if (!isAncestor(repository, local, incoming)) {
    // Prepare and validate a merge commit without changing the current checkout.
    const tree = requireGit(['merge-tree', '--write-tree', '--allow-unrelated-histories', local, incoming], repository).trim();
    if (!equalFiles(combined, treeFiles(repository, tree))) throw new Error('JOURNAL_INVALID: объединение потеряло ревизии');
    next = requireGit(['commit-tree', tree, '-p', local, '-p', incoming, '-m', 'Merge profile histories'], repository).trim();
  }
  if (!equalFiles(combined, treeFiles(repository, next))) throw new Error('JOURNAL_INVALID: входящая история потеряла ревизии');
  requireGit(['merge', '--ff-only', next], repository);
  return combined;
}

export function synchronize(repository, destination, onMerged) {
  // Verify at every attempt. An unplugged directory is a local offline simulation.
  let remote;
  try {
    remote = localDestination(destination);
    if (remote !== destination) throw new Error('назначение изменилось');
  } catch (error) {
    if (/^(GIT_CONFIG_INVALID|NETWORK_BLOCKED)/.test(error.message)) throw error;
    return { pending: `назначение недоступно: ${error.message}` };
  }

  let failure = '';
  for (let attempt = 0; attempt < 3; attempt++) {
    const advertised = runGit(['ls-remote', '--heads', '--', remote, branch], repository);
    if (advertised.status !== 0) return { pending: advertised.stderr.trim() };
    if (advertised.stdout.trim()) {
      const fetch = runGit(['fetch', '--no-tags', '--', remote, branch], repository);
      if (fetch.status !== 0) return { pending: fetch.stderr.trim() };
      const incoming = requireGit(['rev-parse', 'FETCH_HEAD'], repository).trim();
      onMerged(mergeFetched(repository, incoming));
    }
    const pushed = runGit(['push', '--', remote, `${branch}:${branch}`], repository);
    if (pushed.status === 0) {
      const expected = requireGit(['rev-parse', 'HEAD'], repository).trim();
      const verify = runGit(['ls-remote', '--heads', '--', remote, branch], repository);
      if (verify.status === 0 && verify.stdout.split(/\s/)[0] === expected) return { pending: null };
      failure = verify.stderr.trim() || 'удалённая ветка изменилась после отправки';
    } else {
      failure = pushed.stderr.trim();
    }
  }
  return { pending: failure || 'синхронизация требует повторной попытки' };
}
