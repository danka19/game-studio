import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const cli = resolve('skills/game-studio/scripts/profile.mjs');

function git(...args) {
  const result = spawnSync('git', ['-c', 'user.name=Profile test', '-c', 'user.email=test@localhost', ...args], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

function call(home, ...args) {
  const result = spawnSync(process.execPath, [cli, ...args, '--home', home], { encoding: 'utf8', timeout: 30_000 });
  assert.ifError(result.error);
  return { status: result.status, output: result.stdout + result.stderr };
}

function success(home, ...args) {
  const result = call(home, ...args);
  assert.equal(result.status, 0, result.output);
}

function temp(t) {
  const root = mkdtempSync(join(tmpdir(), 'studio-profile-integrity-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  return root;
}

test('profile: recover after interruption immediately following git init or event creation', t => {
  const root = temp(t);
  const home = join(root, 'copy');
  const repository = join(home, 'repository');
  mkdirSync(home);
  git('init', '--initial-branch=profile', repository);
  success(home, 'sync');
  const event = {
    schema: 1, revision: randomUUID(), id: 'recovery', kind: 'set', parents: [],
    when: '2026-12-29T00:00:00.000Z', reason: 'Восстановление тестовой транзакции',
    preference: { text: 'Сохранённое пожелание', conditions: 'Учебный пример', source: 'Имитируем прерывание' },
  };
  const events = join(repository, 'events');
  mkdirSync(events);
  writeFileSync(join(events, `${event.revision}.json`), JSON.stringify(event) + '\n');
  success(home, 'sync');
  assert.match(readFileSync(join(home, 'preferences.md'), 'utf8'), /Сохранённое пожелание/);
  assert.equal(git('-C', repository, 'status', '--porcelain'), '');
  assert.match(git('-C', repository, 'log', '--oneline'), /Recover local profile revisions/);
});

test('profile: a remote history erasing a tombstone is rejected even by a new copy', t => {
  const root = temp(t);
  const remote = join(root, 'profile.git');
  const first = join(root, 'first');
  const second = join(root, 'second');
  const tamper = join(root, 'tamper');
  git('init', '--bare', remote);
  success(first, 'connect', '--local', remote);
  success(first, 'set', 'feedback', '--text', 'Устаревшая отдача', '--conditions', 'Пример', '--source', 'Автор', '--reason', 'Решение');
  success(first, 'delete', 'feedback', '--reason', 'Устарело');
  git('clone', '--branch', 'profile', remote, tamper);
  const files = readdirSync(join(tamper, 'events'));
  const tombstone = files.find(file => JSON.parse(readFileSync(join(tamper, 'events', file), 'utf8')).kind === 'delete');
  assert.ok(tombstone);
  git('-C', tamper, 'rm', `events/${tombstone}`);
  git('-C', tamper, 'commit', '-m', 'Tamper: erase deletion');
  git('-C', tamper, 'push', remote, 'profile');
  const before = readFileSync(join(first, 'preferences.md'), 'utf8');
  const existing = call(first, 'sync');
  assert.notEqual(existing.status, 0);
  assert.match(existing.output, /JOURNAL_INVALID/);
  assert.equal(readFileSync(join(first, 'preferences.md'), 'utf8'), before);
  const fresh = call(second, 'connect', '--local', remote);
  assert.notEqual(fresh.status, 0, fresh.output);
  assert.match(fresh.output, /JOURNAL_INVALID/);
  assert.doesNotMatch(readFileSync(join(second, 'preferences.md'), 'utf8'), /Устаревшая отдача/);
});

test('profile: intentional corruption of local event is preserved for recovery', t => {
  const root = temp(t);
  const home = join(root, 'copy');
  success(home, 'set', 'feedback', '--text', 'Сохранённая запись', '--conditions', 'Пример', '--source', 'Автор', '--reason', 'Решение');
  const directory = join(home, 'repository', 'events');
  const file = join(directory, readdirSync(directory)[0]);
  writeFileSync(file, '{ corrupted');
  const result = call(home, 'sync');
  assert.notEqual(result.status, 0);
  assert.match(result.output, /JOURNAL_INVALID/);
  assert.equal(readFileSync(file, 'utf8'), '{ corrupted');
  assert.match(readFileSync(join(home, 'preferences.md'), 'utf8'), /Сохранённая запись/);
});
