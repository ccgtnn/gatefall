import assert from 'node:assert/strict';
import test from 'node:test';
import { CATALOG_CARDS, cardsForFaction, findCardDefinition } from '../../docs/game/cards/card-registry.js';
import { collection, PRESETS, STARTER_DECKS } from '../../docs/game/cards/decks.js';
import { availableOrders } from '../../docs/game/effects/effects.js';
import { createCard, findUnit, statusCount } from '../../docs/game/engine/board.js';
import { applyAction } from '../../docs/game/engine/match.js';
import { emptyPlayingMatch, pick, play, unit } from '../helpers/battle-helpers.js';

const random = () => 0;
const card = (id) => createCard(id, findCardDefinition(id));
const get = (match, id) => findUnit(match, id)?.card;
const act = (match, type, cardId) => applyAction(match, match.turn, { type, cardId }, { random });
const ready = (match, id) => availableOrders(match, match.turn).some(({ card }) => card.id === id);

function setup(id) {
  const match = emptyPlayingMatch({ random });
  for (const [side, player] of Object.entries(match.players)) {
    player.leader = null;
    player.hand = Array.from({ length: 7 }, (_, i) => unit(`${side}-reserve-${i}`, 3));
  }
  match.players.human.hand.unshift(card(id));
  return match;
}

function playReserve(match) {
  const { hand, board } = match.players[match.turn];
  const reserve = hand.find(({ id }) => id.startsWith(`${match.turn}-reserve-`));
  return play(match, reserve.id, { row: 'orbit', position: board.orbit.length, random });
}

test('new Protectorate cards enter the catalog and faction booster pool without entering presets', () => {
  const cards = [
    ['overseer', 'epic', 6, 5],
    ['retribution-battery', 'epic', 8, 3],
    ['unbreakable', 'bronze', 4, 7],
    ['destroyer', 'bronze', 5, 5],
  ];
  for (const [id, rarity, provision, power] of cards) {
    const definition = findCardDefinition(id);
    assert.deepEqual([definition.faction, definition.type, definition.rarity, definition.provision, definition.power, definition.art],
      ['protectorate', 'unit', rarity, provision, power, `${id}.webp`]);
    assert.ok(CATALOG_CARDS.includes(definition));
    assert.ok(collection('protectorate').includes(definition));
    assert.ok(cardsForFaction('protectorate').includes(definition));
    assert.ok([...PRESETS, ...STARTER_DECKS].every(({ cardIds }) => !cardIds.includes(id)));
  }
});

test('Overseer can immediately lock one chosen enemy and spends its only Order charge', () => {
  let match = setup('overseer');
  match.players.bot.board.surface = [card('orbital-shield'), unit('other-enemy', 8)];
  match.players.human.board.surface = [unit('ally', 3)];
  match = play(match, 'overseer', { row: 'orbit', random });
  assert.equal(get(match, 'overseer').armor, 1);
  assert.equal(ready(match, 'overseer'), true);

  match = act(match, 'order', 'overseer');
  assert.deepEqual(match.pending.options, ['orbital-shield', 'other-enemy']);
  match = pick(match, 'orbital-shield', { random });
  assert.equal(statusCount(get(match, 'orbital-shield'), 'lock'), 1);
  assert.equal(statusCount(get(match, 'other-enemy'), 'lock'), 0);
  assert.equal(get(match, 'overseer').orderCharges, 0);
  match = playReserve(match);
  assert.equal(match.turn, 'human');
  assert.equal(ready(match, 'overseer'), false);
  assert.equal(get(match, 'other-enemy').armor, 0);
});

test('Retribution Battery hits both neighbors when its primary target dies', () => {
  let match = setup('retribution-battery');
  match.players.bot.board.surface = [unit('far-left', 8), unit('left', 7), unit('center', 3), unit('right', 4), unit('far-right', 8)];
  match.players.bot.board.orbit = [unit('other-row', 8)];
  const playedTurn = match.players.human.turns;
  match = play(match, 'retribution-battery', { row: 'orbit', random });
  assert.equal(get(match, 'retribution-battery').armor, 1);
  assert.equal(match.turn, 'bot');
  assert.equal(get(match, 'retribution-battery').readyAt, playedTurn + 1);
  match = playReserve(match);
  assert.equal(ready(match, 'retribution-battery'), true);

  match = pick(act(match, 'order', 'retribution-battery'), 'center', { random });
  assert.equal(get(match, 'center'), undefined);
  assert.equal(get(match, 'left').power, 6);
  assert.equal(get(match, 'right').power, 3);
  for (const id of ['far-left', 'far-right', 'other-row']) assert.equal(get(match, id).power, 8);
  assert.equal(get(match, 'retribution-battery').readyAt, match.players.human.turns + 4);
});

test('Destroyer plays only on the Surface and fires again after three full own turns', () => {
  let match = setup('destroyer');
  match.players.bot.board.orbit = [unit('target', 9)];
  assert.equal(play(match, 'destroyer', { row: 'orbit', random }), match);
  const playedTurn = match.players.human.turns;
  match = play(match, 'destroyer', { row: 'surface', random });
  assert.equal(findUnit(match, 'destroyer').row, 'surface');
  assert.equal(match.turn, 'bot');
  assert.equal(get(match, 'destroyer').readyAt, playedTurn + 1);
  match = playReserve(match);
  match = pick(act(match, 'order', 'destroyer'), 'target', { random });
  assert.equal(get(match, 'target').power, 7);
  const usedTurn = match.players.human.turns;

  for (let i = 0; i < 4; i += 1) {
    assert.equal(match.turn, 'human');
    assert.equal(match.players.human.turns, usedTurn + i);
    assert.equal(ready(match, 'destroyer'), false);
    match = playReserve(playReserve(match));
  }

  assert.equal(ready(match, 'destroyer'), true);
  match = pick(act(match, 'order', 'destroyer'), 'target', { random });
  assert.equal(get(match, 'target').power, 5);
});

test('Unbreakables take three deploy damage and gain one Armor per own turn up to three', () => {
  let match = setup('unbreakable');
  assert.equal(get(play(match, 'unbreakable', { row: 'orbit', random }), 'unbreakable').power, 4);
  match = play(match, 'unbreakable', { random });
  assert.equal(get(match, 'unbreakable').power, 4);
  assert.equal(get(match, 'unbreakable').basePower, 7);
  const hit = match.log.find(({ type, cardId }) => type === 'damage' && cardId === 'unbreakable');
  assert.equal(hit?.lost, 3);

  for (const expected of [1, 2, 3, 3]) {
    assert.equal(match.turn, 'bot');
    assert.equal(get(match, 'unbreakable').armor, expected);
    match = playReserve(match);
    assert.equal(get(match, 'unbreakable').armor, expected);
    match = playReserve(match);
  }

  get(match, 'unbreakable').armor = 2;
  match = playReserve(playReserve(match));
  assert.equal(get(match, 'unbreakable').armor, 3);
  get(match, 'unbreakable').armor = 5;
  match = playReserve(playReserve(match));
  assert.equal(get(match, 'unbreakable').armor, 5);
});

test('Forgotten Gates summon Unbreakables at full strength and they still gain Armor', () => {
  const match = setup('forgotten-gates');
  match.players.human.deck = [card('unbreakable')];
  const summoned = play(match, 'forgotten-gates', { random });
  assert.deepEqual(summoned.players.human.board.surface.map(({ id }) => id), ['unbreakable', 'forgotten-gates']);
  assert.equal(get(summoned, 'unbreakable').power, 7);
  assert.equal(get(summoned, 'unbreakable').armor, 1);
});
