'use strict';

const { strict: assert } = require('node:assert');
const { test } = require('node:test');
const Content = require('../js/content.js');
const Rules = require('../js/rules.js');

function service(options = {}) {
  const kitchen = { menu: ['soup', 'grill', 'bake'], extras: true, prep: true, ...options.kitchen };
  return Rules.createGame({
    ...Content.JOURNEY[0], spawnSec: [999, 999], goal: 0, daySec: 120, startCapacity: 1,
    openTables: 2, closedTables: 0, ...options, kitchen,
  });
}

function command(state, command) {
  assert.equal(Rules.applyCommand(state, command).ok, true, JSON.stringify(command));
}

function throughTask(state) {
  for (let count = 0; state.waiters[0].task && count < 150; count++) Rules.step(state);
  assert.equal(state.waiters[0].task, null);
}

test('recipe mismatch preserves stock and serving a side completes the order', () => {
  const state = service({
    setup: {
      tray: ['grill'], stock: { soup: 1, side: 1 },
      seated: [{ table: 0, order: ['soup', 'side'] }, { table: 1, order: ['grill'] }],
    },
  });
  const before = Rules.hashState(state);
  assert.deepEqual(Rules.applyCommand(state, { type: 'serve', table: 0, dish: 'grill' }), { ok: false, reason: 'wrong-dish' });
  assert.equal(Rules.hashState(state), before);

  command(state, { type: 'serve', table: 0 }); // exchanges the full tray at the pass
  throughTask(state);
  assert.deepEqual(state.waiters[0].tray, []);
  assert.deepEqual(state.guests[0].delivered, ['soup']);
  assert.equal(state.score.served, 0);
  assert.equal(state.earned, 0);
  assert.equal(state.kitchen.stock.grill, 1);

  command(state, { type: 'serve', table: 0 });
  throughTask(state);
  assert.deepEqual(state.guests[0].delivered, ['soup', 'side']);
  assert.equal(state.guests[0].status, 'eating');
  assert.equal(state.score.served, 1);
  assert.ok(state.earned > 0);

  command(state, { type: 'pickup', dish: 'grill' });
  throughTask(state);
  assert.deepEqual(state.waiters[0].tray, ['grill']);
  command(state, { type: 'serve', table: 1 });
  throughTask(state);
  assert.equal(state.score.served, 2);
});

test('prep consumes pan ingredients and cooked stock contains only prepared recipes', () => {
  const state = service({ setup: { seated: [{ table: 0, order: ['grill'] }] } });
  state.spawnTimer = 999;
  for (let count = 0; count < 60; count++) Rules.step(state);
  assert.equal(state.stock, 0);
  assert.equal(state.stoves[0].progress, 0);
  assert.equal(Rules.hint(state).action.dish, 'grill');
  command(state, { type: 'prep', dish: 'grill' });
  throughTask(state);
  const prep = state.events.find(event => event.t === 'kitchen-prep');
  assert.equal(prep.dish, 'grill');
  assert.equal(prep.n, 2);
  assert.ok(state.kitchen.ingredients.hot < state.kitchen.ingredients.cold);
  for (let count = 0; state.stock === 0 && count < 100; count++) Rules.step(state);
  assert.equal(state.kitchen.stock.grill, 1);
  assert.equal(state.kitchen.stock.soup + state.kitchen.stock.bake + state.kitchen.stock.side, 0);
});

test('a same-dish larger party is paid once and resumes with its outstanding plate', () => {
  const state = service({
    kitchen: { menu: ['soup', 'grill'], extras: false, largerPartyPercent: 100 },
    setup: { stock: { soup: 2 }, seated: [{ table: 0 }] },
  });
  assert.deepEqual(state.guests[0].order, ['soup', 'soup']);
  command(state, { type: 'serve', table: 0 });
  throughTask(state);
  assert.equal(state.score.served, 0);

  const restored = Rules.deserialize(Rules.serialize(state));
  assert.equal(Rules.hashState(restored), Rules.hashState(state));
  [restored, state].forEach(save => { command(save, { type: 'serve', table: 0 }); throughTask(save); });
  assert.equal(Rules.hashState(restored), Rules.hashState(state));
  assert.equal(restored.score.served, 1);
  assert.deepEqual(restored.guests[0].delivered, ['soup', 'soup']);
});
