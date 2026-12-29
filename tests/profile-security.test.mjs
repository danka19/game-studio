import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

test('profile: local Git configuration cannot redirect a profile to another repository', t => {
  const root = mkdtempSync(join(tmpdir(), 'studio-profile-security-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const allowed = join(root, 'allowed');
  const unrelated = join(root, 'unrelated');
  const home = join(root, 'copy');
  const repository = join(home, 'repository');
  const cli = resolve('skills/game-studio/scripts/profile.mjs');
  function git(...args) {
    const result = spawnSync('git', args, { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  }
  function profile(...args) {
    const result = spawnSync(process.execPath, [cli, ...args, '--home', home], { encoding: 'utf8' });
    return { status: result.status, output: result.stdout + result.stderr };
  }
  git('init', '--bare', allowed);
  git('init', '--bare', unrelated);
  const connection = profile('connect', '--local', allowed);
  assert.equal(connection.status, 0, connection.output);
  git('-C', repository, 'config', '--local', `url.${unrelated}.insteadOf`, allowed);
  const config = readFileSync(join(repository, '.git', 'config'), 'utf8');
  const result = profile('set', 'feedback', '--text', 'Личная тестовая запись', '--conditions', 'Пример', '--source', 'Автор', '--reason', 'Цель');
  assert.notEqual(result.status, 0, result.output);
  assert.match(result.output, /GIT_CONFIG_INVALID/);
  assert.equal(git('-C', unrelated, 'for-each-ref'), '');
  assert.equal(readFileSync(join(repository, '.git', 'config'), 'utf8'), config);
});
