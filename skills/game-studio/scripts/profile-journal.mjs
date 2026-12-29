import { createHash, randomUUID } from 'node:crypto';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;

export function checkText(value, name, max = 1000) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\x00-\x1f\x7f]/.test(value)) {
    throw new Error(`${name}: нужна непустая одна строка до ${max} символов`);
  }
  return value.trim();
}

export function hash(value) {
  return createHash('sha256').update(value).digest('hex');
}

function checkEvent(event, filename) {
  if (!event || event.schema !== 1 || typeof event.revision !== 'string' || !UUID.test(event.revision) || filename !== `${event.revision}.json` ||
      typeof event.id !== 'string' || !ID.test(event.id) || !['set', 'delete'].includes(event.kind) || !Array.isArray(event.parents) ||
      event.parents.some(parent => typeof parent !== 'string' || !UUID.test(parent)) || new Set(event.parents).size !== event.parents.length ||
      typeof event.when !== 'string' || !Number.isFinite(Date.parse(event.when)) || new Date(event.when).toISOString() !== event.when) {
    throw new Error(`JOURNAL_INVALID: повреждена ревизия ${filename}`);
  }
  checkText(event.reason, 'reason');
  if (event.kind === 'set') {
    checkText(event.preference?.text, 'text');
    checkText(event.preference?.conditions, 'conditions');
    checkText(event.preference?.source, 'source');
  } else if (event.preference !== undefined) {
    throw new Error(`JOURNAL_INVALID: удаление ${filename} содержит активную запись`);
  }
}

// Parents describe the revisions known at write time. A union of two valid
// journals, including all ancestors, retains both independent histories.
export function loadJournal(files) {
  const events = new Map();
  const groups = new Map();
  for (const [filename, contents] of files) {
    let event;
    try {
      event = JSON.parse(contents);
      checkEvent(event, filename);
    } catch (error) {
      throw new Error(`JOURNAL_INVALID: ${filename}: ${error.message}`);
    }
    events.set(event.revision, event);
    if (!groups.has(event.id)) groups.set(event.id, []);
    groups.get(event.id).push(event);
  }

  const entries = new Map();
  for (const [id, revisions] of groups) {
    const referenced = new Set();
    const remaining = new Set(revisions.map(event => event.revision));
    for (const event of revisions) {
      for (const parent of event.parents) {
        if (events.get(parent)?.id !== id) {
          throw new Error(`JOURNAL_INVALID: ${id} без родительской ревизии ${parent}`);
        }
        referenced.add(parent);
      }
    }
    // In topological order, detect both cycles and any edit descending from a deletion.
    const descendantsOfDelete = new Set();
    while (remaining.size) {
      const ready = [...remaining].filter(revision => events.get(revision).parents.every(parent => !remaining.has(parent)));
      if (!ready.length) throw new Error(`JOURNAL_INVALID: цикл ревизий ${id}`);
      for (const revision of ready) {
        const event = events.get(revision);
        const afterDelete = event.parents.some(parent => descendantsOfDelete.has(parent));
        if (afterDelete && event.kind === 'set') throw new Error(`JOURNAL_INVALID: попытка восстановить ${id}`);
        if (afterDelete || event.kind === 'delete') descendantsOfDelete.add(revision);
        remaining.delete(revision);
      }
    }
    const heads = revisions.filter(event => !referenced.has(event.revision))
      .sort((a, b) => a.revision.localeCompare(b.revision));
    const hasDeletion = revisions.some(event => event.kind === 'delete');
    const contents = new Set(heads.map(event => JSON.stringify([event.kind, event.preference, event.kind === 'set' ? event.reason : ''])));
    const conflict = contents.size > 1;
    const active = !hasDeletion && !conflict ? heads.at(-1) : undefined;
    entries.set(id, { id, heads, hasDeletion, conflict, active });
  }
  return { files, entries };
}

export function unionFiles(first, second) {
  const result = new Map(first);
  for (const [name, value] of second) {
    if (result.has(name) && result.get(name) !== value) {
      throw new Error(`JOURNAL_INVALID: изменена неизменяемая ревизия ${name}`);
    }
    result.set(name, value);
  }
  loadJournal(result);
  return result;
}

export function newEvent(id, entry, kind, reason, preference) {
  return {
    schema: 1, revision: randomUUID(), id, kind,
    parents: entry?.heads.map(event => event.revision) ?? [],
    when: new Date().toISOString(), reason,
    ...(kind === 'set' ? { preference } : {}),
  };
}

function sortedEntries(journal) {
  return [...journal.entries.values()].sort((a, b) => a.id.localeCompare(b.id));
}

// Quote Markdown syntax in user fields so each field stays visibly a single value.
function markdown(value) {
  return value.replace(/[\\`*_{}\[\]()<>#!|]/g, '\\$&');
}

export function projection(journal) {
  const lines = ['# Личные предпочтения Game Studio', '', 'Актуальные общие пожелания. Управление через profile.mjs.', ''];
  for (const { id, active } of sortedEntries(journal)) {
    if (!active) continue;
    lines.push(`## ${id}`, '', `- Пожелание: ${markdown(active.preference.text)}`,
      `- Условия применения: ${markdown(active.preference.conditions)}`,
      `- Источник: ${markdown(active.preference.source)}`, `- Дата: ${active.when}`,
      `- Основание: ${markdown(active.reason)}`, '');
  }
  if (!lines.some(line => line.startsWith('## '))) lines.push('Нет активных предпочтений.', '');
  const conflicts = sortedEntries(journal).filter(entry => entry.conflict);
  if (conflicts.length) {
    lines.push('Требуется решение автора. Записи исключены из применения:', '',
      ...conflicts.map(entry => `- ${entry.id}`), '');
  }
  return lines.join('\n');
}

export function conflictReport(journal) {
  return sortedEntries(journal).filter(entry => entry.conflict).flatMap(entry => [
    `CONFLICT ${entry.id}${entry.hasDeletion ? ': удаление, запись исключена из применения' : ': обе редакции исключены из применения'}`,
    ...entry.heads.flatMap(event => [
      `${event.revision} ${event.kind === 'set' ? `правка — ${event.preference.text}` : 'удаление'}`,
      ...(event.preference ? [`  Условия: ${event.preference.conditions}`, `  Источник: ${event.preference.source}`] : []),
      `  Основание: ${event.reason}, дата: ${event.when}`,
    ]),
  ]).join('\n');
}
