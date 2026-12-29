import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const cli = fileURLToPath(new URL('../skills/game-docs/scripts/docs.mjs', import.meta.url));
const hash = (text) => createHash('sha256').update(text).digest('hex');

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'game-docs-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (path, text) => {
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  };
  const get = (path) => readFileSync(join(root, path), 'utf8');
  const run = (...args) => spawnSync(process.execPath, [cli, args[0], root, ...args.slice(1)], { encoding: 'utf8' });
  return {root, put, get, run};
}

test('init создаёт только три документа, повтор сохраняет авторский текст', (t) => {
  const {root, get, put, run} = fixture(t);
  assert.equal(run('init').status, 0);
  assert.deepEqual(readdirSync(root).sort(), ['AGENTS.md', 'docs']);
  assert.deepEqual(readdirSync(join(root, 'docs')).sort(), ['README.md', 'shared']);
  assert.deepEqual(readdirSync(join(root, 'docs/shared')), ['VISION.md']);
  assert.match(get('AGENTS.md'), /docs\/README\.md/);
  assert.match(get('docs/README.md'), /main/);
  put('docs/shared/VISION.md', 'Замысел автора.\n');
  assert.equal(run('init').status, 0);
  assert.equal(get('docs/shared/VISION.md'), 'Замысел автора.\n');
  assert.equal(run('check').status, 0);
});

test('образец проверяется без записи, перенос требует согласования и свежего отпечатка', (t) => {
  const {root, put, get, run} = fixture(t);
  const source = 'Старое правило\n';
  const target = 'Новое правило\n';
  const plan = {
    schema: 1,
    approval: '',
    files: [{from:'old.md', to:'docs/versions/main/design/GAME_DESIGN.md', sha256:hash(source), text:target}],
    sample: {from:'old.md', before:'Старое правило', after:'Новое правило', rationale:'Проверка формата'},
  };
  put('old.md', source);
  put('plan.json', JSON.stringify(plan));
  const preview = run('sample', 'plan.json');
  assert.equal(preview.status, 0, preview.stderr);
  assert.match(preview.stdout, /Старое правило/);
  assert.match(preview.stdout, /Новое правило/);
  assert.equal(run('migrate', 'plan.json').status, 1);
  assert.equal(get('old.md'), source);
  assert.equal(existsSync(join(root, plan.files[0].to)), false);
  plan.approval = 'Автор одобрил образец и план, запись 17';
  put('plan.json', JSON.stringify(plan));
  put('old.md', 'Новая правка автора');
  assert.match(run('migrate', 'plan.json').stderr, /отпечаток/i);
  assert.equal(existsSync(join(root, plan.files[0].to)), false);
  put('old.md', source);
  assert.equal(run('migrate', 'plan.json').status, 0);
  assert.equal(get(plan.files[0].to), target);
  assert.equal(existsSync(join(root, 'old.md')), false);
  assert.match(run('migrate', 'plan.json').stdout, /уже/i);
  put(plan.files[0].to, 'Изменённый результат');
  assert.equal(run('migrate', 'plan.json').status, 1);
  assert.equal(get(plan.files[0].to), 'Изменённый результат');
});

test('занятая цель и попытка выхода из корня блокируют все изменения', (t) => {
  const {put, get, run} = fixture(t);
  const files = [
    {from:'one.md', to:'dest.md', sha256:hash('один'), text:'новый'},
    {from:'two.md', to:'occupied.md', sha256:hash('два'), text:'ещё один'},
  ];
  const plan = {schema:1, approval:'одобрено', files, sample:{from:'one.md', before:'один', after:'новый', rationale:'Перенос'}};
  put('one.md','один'); put('two.md','два'); put('occupied.md','важно');
  put('plan.json', JSON.stringify(plan));
  assert.match(run('migrate','plan.json').stderr, /occupied\.md/);
  assert.equal(get('one.md'), 'один');
  assert.equal(get('occupied.md'), 'важно');
  files[1].to = '../escape.md';
  put('plan.json', JSON.stringify(plan));
  assert.match(run('migrate','plan.json').stderr, /корн/i);
  assert.equal(get('one.md'), 'один');
});

test('после сбоя второй записи первая возвращается и исходники сохраняются', (t) => {
  const {root,put,get,run} = fixture(t);
  put('source-one.md','Один');
  put('source-two.md','Два');
  put('blocked','Существующий файл');
  const plan = {schema:1, approval:'Согласованный опыт', files:[
    {from:'source-one.md',to:'new/nested/one.md',sha256:hash('Один'),text:'Новое правило'},
    {from:'source-two.md',to:'blocked/two.md',sha256:hash('Два'),text:'Вторая правка'},
  ],sample:{from:'source-one.md',before:'Один',after:'Новое правило',rationale:'Образец'}};
  put('plan.json', JSON.stringify(plan));
  const result = run('migrate','plan.json');
  assert.notEqual(result.status,0);
  assert.equal(get('source-one.md'),'Один');
  assert.equal(get('source-two.md'),'Два');
  assert.equal(get('blocked'),'Существующий файл');
  assert.equal(existsSync(join(root,'new')),false);
});

test('check ловит битые внутренние ссылки, дубли правил и чужую версию', (t) => {
  const {put, run} = fixture(t);
  assert.equal(run('init').status, 0);
  const browser = 'docs/versions/browser/design/GAME_DESIGN.md';
  const godot = 'docs/versions/godot/design/GAME_DESIGN.md';
  const marker = (version, rule) => `# Дизайн\n<!-- game-docs:rule id=zones version=${version} -->\n${rule}\n`;
  put(browser, marker('browser', 'Зоны отсутствуют.'));
  put(godot, marker('godot', 'Обязательные зоны.'));
  put('docs/README.md', '# Игра\n[Browser](versions/browser/design/GAME_DESIGN.md)\n[Godot](versions/godot/design/GAME_DESIGN.md)\n[Замысел](shared/VISION.md)\n');
  assert.match(run('resolve', 'browser', 'zones').stdout, /Зоны отсутствуют/);
  assert.match(run('resolve', 'godot', 'zones').stdout, /Обязательные зоны/);
  assert.notEqual(run('resolve', 'main', 'zones').status, 0);
  assert.equal(run('check').status, 0);
  put('docs/versions/browser/design/EXTRA.md', marker('browser', 'Дубликат'));
  assert.match(run('check').stderr, /дубл/i);
  put('docs/versions/browser/design/EXTRA.md', '[Ошибка](not-found.md)');
  assert.match(run('check').stderr, /not-found\.md/);
  put('docs/versions/browser/design/EXTRA.md', 'Без правил.');
  put(browser, marker('godot', 'Обязательные зоны.'));
  assert.match(run('resolve', 'browser', 'zones').stderr, /верс/i);
  assert.notEqual(run('check').status, 0);
});

test('check проверяет якорь внутри текущего и соседнего Markdown-файла', (t) => {
  const {put, run} = fixture(t);
  assert.equal(run('init').status, 0);
  put('docs/shared/VISION.md', '# Замысел игры\n\n## Что делает игрок\n');
  put('docs/README.md', '# Карта игры\n\n[Карта](#карта-игры) · [Правило](shared/VISION.md#что-делает-игрок)\n');
  assert.equal(run('check').status, 0);
  put('docs/README.md', '# Карта игры\n\n[Карта](#карта-игры) · [Правило](shared/VISION.md#ошибка)\n');
  assert.match(run('check').stderr, /shared\/VISION\.md#ошибка/);
});

test('init leaves no partial project when docs is a file',t=>{
 const {root,put,get,run}=fixture(t)
 put('docs','user text')
 assert.notEqual(run('init').status,0)
 assert.equal(get('docs'),'user text')
 assert.deepEqual(readdirSync(root),['docs'])
})

import {linkSync} from 'node:fs'
test('migration cannot overwrite a second name of the same document',t=>{
 const {root,put,get,run}=fixture(t)
 put('old.md','old')
 linkSync(join(root,'old.md'),join(root,'copy.md'))
 put('plan.json',JSON.stringify({schema:1,approval:'sample accepted',sample:{from:'old.md',before:'old',after:'new',rationale:'rename'},files:[{from:'old.md',to:'old.md',sha256:hash('old'),text:'new'}]}))
 assert.notEqual(run('migrate','plan.json').status,0)
 assert.equal(get('old.md'),'old')
 assert.equal(get('copy.md'),'old')
})
test('init never advertises a new version over an existing map',t=>{
 const {run,get}=fixture(t)
 assert.equal(run('init').status,0)
 const result=run('init','--version','godot')
 assert.doesNotMatch(result.stdout,/готов.*godot/)
 assert.match(get('docs/README.md'),/main/)
})
test('Windows aliases cannot collide with existing migration paths',t=>{
 const {run,put}=fixture(t)
 put('old.md','old')
 for(const to of ['old.md.','old.md ','aux.md']){
  put('plan.json',JSON.stringify({schema:1,approval:'sample accepted',sample:{from:'old.md',before:'old',after:'new',rationale:'rename'},files:[{from:'old.md',to,sha256:hash('old'),text:'new'}]}))
  assert.notEqual(run('sample','plan.json').status,0,to)
 }
})
