import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const cli = resolve('skills/game-studio/scripts/profile.mjs');

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'studio-profile-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const remote = join(root, 'remote');
  const result = spawnSync('git', ['init', '--bare', remote], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return { root, remote, a: join(root, 'a'), b: join(root, 'b') };
}

function invoke(home, ...args) {
  const result = spawnSync(process.execPath, [cli, ...args, '--home', home], {
    encoding: 'utf8', timeout: 30_000,
  });
  assert.ifError(result.error);
  return { status: result.status, output: result.stdout + result.stderr };
}

function ok(home, ...args) {
  const result = invoke(home, ...args);
  assert.equal(result.status, 0, result.output);
  return result.output;
}

function set(home, id, text, reason = 'Основание') {
  return invoke(home, 'set', id, '--text', text, '--conditions', 'В играх о посылках',
    '--source', 'Явное общее пожелание, пример', '--reason', reason);
}

function setOk(home, id, text) {
  const result = set(home, id, text);
  assert.equal(result.status, 0, result.output);
}

function active(home) {
  return readFileSync(join(home, 'preferences.md'), 'utf8');
}

function connect(f) {
  ok(f.a, 'connect', '--local', f.remote);
  ok(f.b, 'connect', '--local', f.remote);
}

test('profile: absent read is non-destructive; set, view, update, delete and validate locally', t => {
  const f = fixture(t);
  assert.match(ok(f.a, 'sync'), /NO_PROFILE/);
  assert.match(ok(f.a, 'show'), /NO_PROFILE/);
  assert.equal(existsSync(f.a), false);
  assert.notEqual(invoke(f.a, 'set', '..', '--text', 'bad').status, 0);
  assert.equal(existsSync(f.a), false);
  setOk(f.a, 'feedback', 'Явная отдача');
  assert.match(active(f.a), /Явная отдача/);
  assert.match(active(f.a), /В играх о посылках/);
  assert.match(active(f.a), /Явное общее пожелание/);
  assert.match(active(f.a), /\d{4}-\d{2}-\d{2}/);
  assert.match(ok(f.a, 'show'), /Явная отдача/);
  setOk(f.a, 'feedback', 'Короткая отдача');
  assert.doesNotMatch(active(f.a), /Явная отдача/);
  assert.match(active(f.a), /Короткая отдача/);
  ok(f.a, 'delete', 'feedback', '--reason', 'Устарело');
  assert.doesNotMatch(active(f.a), /Короткая отдача/);
  assert.notEqual(set(f.a, 'feedback', 'Вернуть старое').status, 0);
  assert.doesNotMatch(active(f.a), /Вернуть старое/);
});

test('profile: independent offline changes survive repeat sync between two real local Git copies', t => {
  const f = fixture(t);
  connect(f);
  setOk(f.a, 'feedback', 'Исходная отдача');
  ok(f.b, 'sync');
  assert.match(active(f.b), /Исходная отдача/);
  const unavailable = join(f.root, 'offline');
  renameSync(f.remote, unavailable);
  const aOffline = set(f.a, 'tempo', 'Быстрый темп');
  assert.notEqual(aOffline.status, 0);
  assert.match(aOffline.output, /PENDING/);
  assert.match(active(f.a), /Быстрый темп/);
  const bOffline = set(f.b, 'contrast', 'Читаемый контраст');
  assert.notEqual(bOffline.status, 0);
  assert.match(active(f.b), /Читаемый контраст/);
  assert.match(invoke(f.a, 'sync').output, /PENDING/);
  renameSync(unavailable, f.remote);
  ok(f.a, 'sync');
  ok(f.b, 'sync');
  ok(f.a, 'sync');
  assert.equal(active(f.a), active(f.b));
  assert.match(active(f.a), /Быстрый темп/);
  assert.match(active(f.a), /Читаемый контраст/);
  const logBefore = spawnSync('git', ['-C', f.remote, 'log', '--oneline', 'profile'], { encoding: 'utf8' });
  setOk(f.a, 'tempo', 'Быстрый темп');
  ok(f.b, 'sync');
  const logAfter = spawnSync('git', ['-C', f.remote, 'log', '--oneline', 'profile'], { encoding: 'utf8' });
  assert.equal(logBefore.status, 0, logBefore.stderr);
  assert.equal(logAfter.stdout, logBefore.stdout);
});

test('profile: conflicting edits are visible, not silently applied; explicit resolution converges', t => {
  const f = fixture(t);
  connect(f);
  setOk(f.a, 'feedback', 'Начальная отдача');
  ok(f.b, 'sync');
  const unavailable = join(f.root, 'offline');
  renameSync(f.remote, unavailable);
  assert.match(set(f.a, 'feedback', 'Вариант A').output, /PENDING/);
  assert.match(set(f.b, 'feedback', 'Вариант B').output, /PENDING/);
  renameSync(unavailable, f.remote);
  ok(f.a, 'sync');
  const conflict = invoke(f.b, 'sync');
  assert.notEqual(conflict.status, 0);
  assert.match(conflict.output, /CONFLICT/);
  assert.match(conflict.output, /Вариант A/);
  assert.match(conflict.output, /Вариант B/);
  assert.doesNotMatch(active(f.b), /Начальная отдача|Вариант A|Вариант B/);
  assert.match(invoke(f.a, 'sync').output, /CONFLICT/);
  assert.equal(active(f.a), active(f.b));
  const revision = conflict.output.match(/([0-9a-f-]{36})[^\r\n]*Вариант A/)?.[1];
  assert.ok(revision, conflict.output);
  assert.notEqual(set(f.a, 'feedback', 'Обход конфликта').status, 0);
  ok(f.a, 'resolve', 'feedback', '--event', revision, '--reason', 'Автор выбрала A');
  ok(f.b, 'sync');
  assert.equal(active(f.a), active(f.b));
  assert.match(active(f.b), /Вариант A/);
  assert.doesNotMatch(active(f.b), /Вариант B/);
});

test('profile: delete/edit conflict preserves both revisions but permanently suppresses deleted ID', t => {
  const f = fixture(t);
  connect(f);
  setOk(f.a, 'feedback', 'Исходный текст');
  ok(f.b, 'sync');
  const unavailable = join(f.root, 'offline');
  renameSync(f.remote, unavailable);
  assert.match(invoke(f.a, 'delete', 'feedback', '--reason', 'Устарело').output, /PENDING/);
  assert.match(set(f.b, 'feedback', 'Редакция офлайн').output, /PENDING/);
  renameSync(unavailable, f.remote);
  ok(f.a, 'sync');
  const bConflict = invoke(f.b, 'sync');
  assert.match(bConflict.output, /CONFLICT/);
  assert.match(bConflict.output, /Устарело/);
  assert.match(bConflict.output, /Редакция офлайн/);
  assert.match(invoke(f.a, 'sync').output, /CONFLICT/);
  assert.doesNotMatch(active(f.a), /Исходный текст|Редакция офлайн/);
  assert.doesNotMatch(active(f.b), /Исходный текст|Редакция офлайн/);
  const edit = bConflict.output.match(/([0-9a-f-]{36})[^\r\n]*Редакция офлайн/)?.[1];
  assert.ok(edit, bConflict.output);
  assert.notEqual(invoke(f.b, 'resolve', 'feedback', '--event', edit, '--reason', 'Вернуть').status, 0);
  ok(f.b, 'resolve', 'feedback', '--delete', '--reason', 'Автор подтвердила удаление');
  ok(f.a, 'sync');
  ok(f.b, 'sync');
  assert.equal(active(f.a), active(f.b));
  assert.doesNotMatch(active(f.a), /Исходный текст|Редакция офлайн/);
  assert.notEqual(set(f.a, 'feedback', 'Воскресший текст').status, 0);
  const history = spawnSync('git', ['-C', f.remote, 'log', '--oneline', 'profile'], { encoding: 'utf8' });
  assert.equal(history.status, 0, history.stderr);
  assert.match(history.stdout, /delete feedback/);
  assert.match(history.stdout, /set feedback/);
});

test('profile: manual Markdown changes and existing legacy file are preserved; network destinations rejected', t => {
  const f = fixture(t);
  connect(f);
  setOk(f.a, 'feedback', 'Перед ручной правкой');
  const before = active(f.a);
  const manual = before + '\nРучная строка автора\n';
  writeFileSync(join(f.a, 'preferences.md'), manual);
  assert.match(invoke(f.a, 'sync').output, /MANUAL_EDIT/);
  assert.notEqual(set(f.a, 'feedback', 'Затереть').status, 0);
  assert.equal(active(f.a), manual);
  writeFileSync(join(f.a, 'preferences.md'), before);
  ok(f.a, 'sync');
  const legacy = join(f.root, 'legacy');
  const result = invoke(legacy, 'connect', '--local', 'https://example.invalid/private.git');
  assert.notEqual(result.status, 0);
  assert.equal(existsSync(legacy), false);
  // A legacy Markdown profile has no managed history and requires author review.
  const fs = spawnSync('node', ['-e', 'require("node:fs").mkdirSync(process.argv[1], {recursive:true})', legacy]);
  assert.equal(fs.status, 0);
  writeFileSync(join(legacy, 'preferences.md'), 'Личный профиль автора\n');
  assert.match(invoke(legacy, 'sync').output, /MANUAL_EDIT/);
  assert.equal(active(legacy), 'Личный профиль автора\n');
  assert.equal(existsSync(join(legacy, 'repository')), false);
});
