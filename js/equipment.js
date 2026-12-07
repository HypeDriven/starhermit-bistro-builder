/* Optional equipment for the extended dinner services. Every effect uses
 * the rules clock and state; original services never acquire this state. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BBEquipment = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var COSTS = { prep: 16, oven: 23, conveyor: 19 };
  var APPLIANCES = ['prep', 'oven', 'conveyor'];
  var CHECK_AT = 3;
  var STALL_AT = 5;
  var DIRTY_AT = 2;
  var SPILL_AT = 4;
  var CLOSING_TICKS = 150;

  function setup(state) {
    var cfg = state.cfg.equipment;
    if (!cfg || !(cfg.belt || cfg.chain || cfg.chores)) return;
    state.equipment = {
      belt: null,
      linked: { prep: false, oven: false, conveyor: false },
      passDirt: 0,
      stoves: [],
      closing: state.dayTicks <= CLOSING_TICKS && !!cfg.chores
    };
  }

  function linkStatus(state, appliance) {
    if (!state.cfg.equipment.chain) return { ok: false, reason: 'mechanic-not-available' };
    var at = APPLIANCES.indexOf(appliance);
    if (at < 0) return { ok: false, reason: 'malformed-command' };
    var linked = state.equipment.linked;
    if (linked[appliance]) return { ok: false, reason: 'cap-reached' };
    if (at && !linked[APPLIANCES[at - 1]]) return { ok: false, reason: 'equipment-order' };
    var cost = COSTS[appliance];
    if (state.coins < cost) return { ok: false, reason: 'insufficient-coins' };
    return { ok: true, cost: cost };
  }

  function applyCommand(state, cmd) {
    if (cmd.type !== 'link' && cmd.type !== 'clean' && cmd.type !== 'check') return null;
    var equipment = state.equipment;
    if (!equipment) return { ok: false, reason: 'mechanic-not-available' };
    if (cmd.type === 'link') {
      var link = linkStatus(state, cmd.appliance);
      if (!link.ok) return link;
      state.coins -= link.cost;
      equipment.linked[cmd.appliance] = true;
      state.events.push({ t: 'link', appliance: cmd.appliance, cost: link.cost });
      return { ok: true };
    }
    if (!state.cfg.equipment.chores) return { ok: false, reason: 'mechanic-not-available' };
    if (cmd.type === 'clean') {
      if (!equipment.passDirt) return { ok: false, reason: 'equipment-clear' };
      equipment.passDirt = 0;
      state.events.push({ t: 'clean' });
      return { ok: true };
    }

    var stoveId = cmd.stove == null ? equipment.stoves.findIndex(function (service) {
      return service && service.due;
    }) : cmd.stove;
    if (!Number.isInteger(stoveId)) return { ok: false, reason: 'malformed-command' };
    if (!equipment.stoves[stoveId] || !equipment.stoves[stoveId].load)
      return { ok: false, reason: 'equipment-clear' };
    equipment.stoves[stoveId] = { load: 0, due: false, stalled: false };
    state.events.push({ t: 'check', stove: stoveId });
    return { ok: true };
  }

  function legalActions(state) {
    var equipment = state.equipment;
    if (!equipment || state.terminal) return [];
    var actions = [];
    for (var i = 0; i < APPLIANCES.length; i++) {
      var appliance = APPLIANCES[i];
      var link = linkStatus(state, appliance);
      if (link.ok) actions.push({ type: 'link', appliance: appliance, cost: link.cost });
    }
    if (equipment.passDirt >= DIRTY_AT || (equipment.closing && equipment.passDirt))
      actions.push({ type: 'clean' });
    equipment.stoves.forEach(function (service, stove) {
      if (service && (service.due || (equipment.closing && service.load)))
        actions.push({ type: 'check', stove: stove });
    });
    return actions;
  }

  function canSend(state) {
    return !!(state.equipment && !state.terminal && !state.equipment.belt &&
      (state.cfg.equipment.belt || state.equipment.linked.conveyor));
  }

  function send(state, order) {
    if (!canSend(state)) return { ok: false, reason: state.equipment && state.equipment.belt
      ? 'equipment-belt-busy' : 'mechanic-not-available' };
    var table = state.tables.find(function (candidate) { return candidate.id === order.table; });
    if (!table || !table.open || table.guestId !== order.guestId) return { ok: false, reason: 'no-waiting-guest' };
    var equipment = state.equipment;
    var distance = Math.abs(table.x - (state.cfg.grid.w - 1) / 2) + table.y;
    var duration = Math.max(8, Math.round(distance * (equipment.linked.conveyor ? 2 : 3)));
    if (equipment.passDirt >= DIRTY_AT) duration += (equipment.passDirt >= SPILL_AT ? 7 : 4);
    equipment.belt = { table: order.table, dish: order.dish, guestId: order.guestId, duration: duration, elapsed: 0 };
    state.events.push({ t: 'belt-load', table: order.table, dish: order.dish });
    return { ok: true };
  }

  function step(state, deliver) {
    var equipment = state.equipment;
    if (!equipment) return;
    var closing = !!state.cfg.equipment.chores && state.dayTicks - state.tick <= CLOSING_TICKS;
    if (closing && !equipment.closing) state.events.push({ t: 'equipment-closing' });
    equipment.closing = closing;
    var load = equipment.belt;
    if (load && ++load.elapsed >= load.duration) {
      equipment.belt = null;
      deliver(load.table, load.dish, load.guestId);
    }
  }

  function recordCook(state, stove) {
    var equipment = state.equipment;
    if (!equipment || !state.cfg.equipment.chores) return;
    equipment.passDirt = Math.min(SPILL_AT, equipment.passDirt + 1);
    if (equipment.passDirt === DIRTY_AT) state.events.push({ t: 'equipment-dirty' });
    var previous = equipment.stoves[stove.id];
    var load = (previous ? previous.load : 0) + 1;
    equipment.stoves[stove.id] = { load: load, due: load >= CHECK_AT, stalled: load >= STALL_AT };
    if (load === CHECK_AT) state.events.push({ t: 'equipment-due', stove: stove.id });
    if (load === STALL_AT) state.events.push({ t: 'equipment-stalled', stove: stove.id });
  }

  function stoveCookTicks(state, stove, ticks) {
    var equipment = state.equipment;
    if (!equipment) return ticks;
    var service = equipment.stoves[stove.id];
    if (service && service.stalled) return Infinity;
    var faster = equipment.linked.oven ? Math.round(ticks * 0.65) : ticks;
    if (equipment.passDirt >= SPILL_AT) return faster + 12;
    if (equipment.passDirt >= DIRTY_AT) return faster + 6;
    return faster;
  }

  function assistPrep(state) {
    return !!(state.equipment && state.equipment.linked.prep && state.tick % 8 === 0);
  }

  return { setup: setup, applyCommand: applyCommand, legalActions: legalActions, canSend: canSend,
    send: send, step: step, recordCook: recordCook, stoveCookTicks: stoveCookTicks, assistPrep: assistPrep };
});
