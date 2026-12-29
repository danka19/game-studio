// Повторяемая предметная проверка учебной копии The Stamper, без записи в исходный проект.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const studio = fileURLToPath(new URL('..', import.meta.url));
const source = join(homedir(), 'Documents', 'stamp-room');
const game = join(studio,'.local','stamper');
const planPath = join(studio,'.local','stamper-migration.json');
const plan = JSON.parse(readFileSync(planPath,'utf8'));
const cli = join(studio,'skills','game-docs','scripts','docs.mjs');
const run = (root,...args) => spawnSync(process.execPath,[cli,args[0],root,...args.slice(1)],{encoding:'utf8'});
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

function assertBrowserRule(root) {
  const result = run(root,'resolve','browser','zones');
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stdout,/обязательных координат и отдельной шкалы качества нет/);
  assert.doesNotMatch(result.stdout,/mandatory requirements without which/);
  return result.stdout.trim();
}
const expected = plan.files.map((file) => [file.to,hash(Buffer.from(file.text))]);
const snapshot = () => expected.map(([file]) => [file,hash(readFileSync(join(game,file)))]);
assert.deepEqual(snapshot(),expected);
const moves = plan.files.filter((file) => file.from && file.from !== file.to);
assert.ok(moves.every((file) => !existsSync(join(game,file.from))));
const repeat = run(game,'migrate',planPath);
assert.equal(repeat.status,0,repeat.stderr);
assert.match(repeat.stdout,/План уже применён/);
assert.deepEqual(snapshot(),expected);
assert.ok(moves.every((file) => !existsSync(join(game,file.from))));
for (const file of plan.files.filter((entry) => entry.from)) {
  assert.equal(hash(readFileSync(join(source,file.from))),file.sha256.toLowerCase(),file.from);
}
console.log(`Повтор: без изменений ${plan.files.length} результатов; ${moves.length} исходных путей отсутствуют в копии, отпечатки исходников реального проекта совпадают.`);

const check = run(game,'check');
assert.equal(check.status,0,check.stderr);
console.log(check.stdout.trim());
console.log(assertBrowserRule(game));
const godot = run(game,'resolve','godot','zones');
assert.equal(godot.status,0,godot.stderr);
assert.match(godot.stdout,/several working zones; mandatory requirements/);
assert.doesNotMatch(godot.stdout,/координат и отдельной шкалы качества нет/);
console.log(godot.stdout.trim());

const testCopy = mkdtempSync(join(tmpdir(),'stamper-docs-negative-'));
try {
  const target = join(testCopy,'docs/versions/browser/design/GAME_DESIGN.md');
  mkdirSync(join(testCopy,'docs/versions/browser/design'),{recursive:true});
  cpSync(join(game,'docs/versions/godot/design/GAME_DESIGN.md'),target);
  let wrong = run(testCopy,'resolve','browser','zones');
  assert.notEqual(wrong.status,0);
  assert.match(wrong.stderr,/чужой версии godot/);
  console.log(`Отрицательный контроль чужого маркера: ${wrong.stderr.trim()}`);
  // Подмена под правильной меткой также должна быть поймана предметной проверкой.
  writeFileSync(target,readFileSync(target,'utf8').replace('id=zones version=godot','id=zones version=browser'));
  wrong = run(testCopy,'resolve','browser','zones');
  assert.equal(wrong.status,0,wrong.stderr);
  assert.throws(() => assertBrowserRule(testCopy),/The input did not match/);
  console.log('Отрицательный контроль смысла: правило Godot с меткой browser отвергнуто предметной проверкой.');
} finally {
  rmSync(testCopy,{recursive:true,force:true});
}
assert.deepEqual(snapshot(),expected);
console.log('Итоговая учебная копия после отрицательных проверок совпадает с планом.');
