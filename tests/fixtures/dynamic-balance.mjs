// Run with Node from the The Stamper repository root:
// node --test <path-to-this-file>/dynamic-balance.test.mjs
// Uses the browser prototype's public loader and in-memory sessions only.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const prototype = pathToFileURL(resolve('browser-prototype') + '/');
const { loadBalance } = await import(new URL('balance.mjs', prototype));
const { createGame, commandFor } = await import(new URL('game.mjs', prototype));
const { settlement } = await import(new URL('finance.mjs', prototype));
const source = await readFile(new URL('config/balance.json', prototype), 'utf8');

async function playFirstShift(pressure, stamps) {
  // Fix the input for this experiment so later tuning of the shift plan
  // or urgent stamp does not change the expected pressure at the boundary.
  const overrides = {
    pressure: { warning: 2, audit: 4, dismissal: 5, relief: 2, ...pressure },
    shifts: { replace: [{ capacity: 3, plan: '1' }, { capacity: 3, plan: '1' }] },
    effects: { urgent_heat: { value: { numerator: '2', denominator: '1' } } },
  };
  const snapshot = await loadBalance(source, { overrides });
  const game = await createGame(snapshot, { seed: '3' });
  let counter = 0;
  function send(action, target) {
    const command = commandFor(game, 'trial_' + ++counter, action, target);
    const reply = game.dispatch(command);
    assert.equal(reply.accepted, true, reply.reason_ru);
    return reply.receipt;
  }
  send('start_shift');
  let result;
  for (const stamp of stamps) {
    send('append', stamp);
    const forecast = game.preview();
    result = send('sign').result;
    assert.deepEqual(result, forecast);
    send('advance');
  }
  return { outcome: result.outcome, heat: game.read().run.heat };
}

test('pressure.dismissal — при давлении 6 исход зависит от порога', async () => {
  const stamps = Array(3).fill('stamp_urgent');
  for (const [dismissal, expected] of [[5, 'dismissed'], [6, 'dismissed'], [7, 'shift_success']]) {
    const result = await playFirstShift({ dismissal }, stamps);
    assert.equal(result.outcome, expected, 'dismissal=' + dismissal);
  }
});

test('pressure.relief — снижение между сменами до нижней границы 0', async () => {
  const stamps = ['stamp_urgent', 'stamp_redirect', 'stamp_redirect'];
  for (const [relief, expected] of [[0, 2], [1, 1], [2, 0], [3, 0]]) {
    const result = await playFirstShift({ relief }, stamps);
    assert.equal(result.outcome, 'shift_success');
    assert.equal(result.heat, expected, 'relief=' + relief);
  }
});

async function financeForTrial(changes) {
  const finance = { cut: '30', cut_at: '60', minimum: '30', ...changes };
  const snapshot = await loadBalance(source, { overrides: { finance } });
  return snapshot.balance.finance;
}

test('finance.cut_at — удержание начинается ровно с заданного остатка', async () => {
  for (const [cutAt, expected] of [['60', '30'], ['80', '30'], ['81', '0']]) {
    const config = await financeForTrial({ cut_at: cutAt });
    const result = settlement(config, { plan: '155', points: '155', grant: '60', wallet: '80' });
    assert.equal(result.deduction, expected, 'cut_at=' + cutAt);
  }
});

test('finance.minimum — результат после удержания ограничен заданным минимумом', async () => {
  for (const [minimum, expected] of [['43', '44'], ['44', '44'], ['45', '45']]) {
    const config = await financeForTrial({ minimum });
    const result = settlement(config, { plan: '155', points: '155', grant: '74', wallet: '60' });
    assert.equal(result.grant, expected, 'minimum=' + minimum);
  }
});
