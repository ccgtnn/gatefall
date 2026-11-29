import assert from 'node:assert/strict';
import { statSync } from 'node:fs';
import test from 'node:test';
import { chooseBotTurn, pickBotTarget } from '../../docs/game/bot/bot.js';
import { handReturnPriority } from '../../docs/game/bot/bot-effect-value.js';
import { CATALOG_CARDS, cardsForFaction, findCardDefinition } from '../../docs/game/cards/card-registry.js';
import { collection, PRESETS, STARTER_DECKS } from '../../docs/game/cards/decks.js';
import { availableOrders } from '../../docs/game/effects/effects.js';
import { createCard, findUnit, ROW_LIMIT, statusCount } from '../../docs/game/engine/board.js';
import { applyAction, confirmMulligan } from '../../docs/game/engine/match.js';
import { emptyPlayingMatch, pick, play, unit } from '../helpers/battle-helpers.js';

const random = () => 0;
const card = (id, instance = id) => createCard(instance, findCardDefinition(id));
const get = (match, id) => findUnit(match, id)?.card;
const act = (match, type, cardId) => applyAction(match, match.turn, { type, cardId }, { random });
const orders = (match) => availableOrders(match, match.turn).map(({ card }) => card.id);
const simpleOrder = (id, opts = {}) => unit(id, 3, {
  type: 'unit', ...opts,
  order: { steps: [{ action: 'boost', target: { scope: 'source' }, amount: 1 }], ...opts.order },
});
const cooling = (entry, readyAt) => Object.assign(entry, { readyAt, orderActivated: true });
const marked = (entry) => Object.assign(entry, { statuses: { target: 1 } });
const spent = (entry) => Object.assign(entry, { orderCharges: 0 });

function setup(side = 'human') {
  const match = emptyPlayingMatch({ side, random });
  for (const [key, player] of Object.entries(match.players)) {
    player.hand = [unit(`${key}-reserve`, 3)];
    player.leader = null;
  }
  return match;
}

test('the four cards enter the catalog and Protectorate booster pool with their art, outside starter decks and presets', () => {
  for (const [id, type, rarity, provision, power] of [
    ['virgil-arden', 'unit', 'gold', 12, 6],
    ['punisher', 'unit', 'epic', 10, 5],
    ['battle-standard', 'artifact', 'epic', 7, undefined],
    ['spearhead', 'unit', 'epic', 7, 4],
  ]) {
    const definition = findCardDefinition(id);
    assert.deepEqual([definition.faction, definition.type, definition.rarity, definition.provision, definition.power, definition.art],
      ['protectorate', type, rarity, provision, power, `${id}.webp`]);
    assert.ok(statSync(new URL(`../../docs/art/${definition.art}`, import.meta.url)).size > 0);
    assert.ok(CATALOG_CARDS.includes(definition));
    assert.ok(collection('protectorate').includes(definition));
    assert.ok(cardsForFaction('protectorate').includes(definition));
    assert.ok([...PRESETS, ...STARTER_DECKS].every(({ cardIds }) => !cardIds.includes(id)));
  }
  assert.ok(findCardDefinition('virgil-arden').categories.includes('Командор'));
});

test('Virgil restores all charges and same-turn readiness of a used allied unit Order', () => {
  let match = setup();
  match.players.human.hand.push(card('virgil-arden'));
  const charged = simpleOrder('charged', { order: { charges: 3 } });
  const locked = spent(simpleOrder('locked', { order: { charges: 1 } }));
  locked.statuses = { lock: 1 };
  match.players.human.board.orbit = [charged, locked, spent(card('battle-standard')), card('overseer')];
  match.players.bot.board.surface = [spent(card('overseer', 'enemy-overseer'))];
  match = act(match, 'order', 'charged');
  assert.equal(get(match, 'charged').orderCharges, 2);
  assert.equal(play(match, 'virgil-arden', { row: 'orbit', random }), match);
  match = play(match, 'virgil-arden', { random });
  assert.ok(orders(match).includes('virgil-arden'));
  match = act(match, 'order', 'virgil-arden');
  assert.deepEqual(match.pending.options, ['charged']);
  match = pick(match, 'charged', { random });
  assert.equal(get(match, 'charged').orderCharges, 3);
  assert.ok(orders(match).includes('charged'));
  assert.equal(get(match, 'virgil-arden').orderCharges, 0);
  assert.equal(get(act(match, 'order', 'charged'), 'charged').power, 5);
});

test('Virgil finishes a genuine cooldown and stays unavailable without eligible targets', () => {
  let match = setup();
  match.players.human.hand.push(card('virgil-arden'));
  const untouched = Object.assign(card('destroyer'), { readyAt: 1 });
  match.players.human.board.surface = [untouched];
  match = play(match, 'virgil-arden', { random });
  assert.ok(!orders(match).includes('virgil-arden'));
  assert.equal(act(match, 'order', 'virgil-arden'), match);
  assert.equal(get(match, 'virgil-arden').orderCharges, 1);

  match = setup();
  match.players.human.hand.push(card('virgil-arden'));
  match.players.human.board.surface = [cooling(simpleOrder('cooling', { order: { cooldown: 4 } }), 5)];
  match = play(match, 'virgil-arden', { random });
  match = pick(act(match, 'order', 'virgil-arden'), 'cooling', { random });
  assert.equal(get(match, 'cooling').readyAt, match.players.human.turns);
  assert.ok(orders(match).includes('cooling'));
});

test('Punisher marks three distinct enemies and its Zeal Order damages all marks on both rows', () => {
  let match = setup();
  match.players.human.hand.push(card('punisher'));
  match.players.human.board.orbit = [marked(unit('ally', 8))];
  match.players.bot.board.surface = [unit('one', 7), unit('two', 7), marked(unit('existing', 7))];
  match.players.bot.board.orbit = [unit('three', 7), unit('ignore', 7), card('shield-generator')];
  assert.equal(play(match, 'punisher', { random }), match);
  match = play(match, 'punisher', { row: 'orbit', random });
  assert.deepEqual(match.pending.options, ['three', 'ignore', 'one', 'two']);
  match = pick(match, 'one', { random });
  assert.ok(!match.pending.options.includes('one'));
  match = pick(match, 'two', { random });
  assert.deepEqual(match.pending.options, ['three', 'ignore']);
  match = pick(match, 'three', { random });
  assert.equal(match.players.human.marksPlaced, 3);
  const usedTurn = match.players.human.turns;
  match = act(match, 'order', 'punisher');
  for (const id of ['one', 'two', 'three', 'existing']) {
    assert.equal(statusCount(get(match, id), 'target'), 1);
    assert.equal(get(match, id).power, 5);
  }
  for (const id of ['ally', 'ignore']) assert.equal(get(match, id).power, id === 'ally' ? 8 : 7);
  assert.equal(get(match, 'punisher').readyAt, usedTurn + 6);
  assert.ok(!orders(match).includes('punisher'));
});

test('Punisher finishes deployment with fewer than three selectable enemies, including zero', () => {
  for (const count of [0, 1, 2]) {
    let match = setup();
    match.players.human.hand.push(card('punisher'));
    match.players.bot.board.orbit = Array.from({ length: count }, (_, index) => unit(`enemy-${index}`, 7));
    match = play(match, 'punisher', { row: 'orbit', random });
    for (let index = 0; index < count; index++) match = pick(match, `enemy-${index}`, { random });
    assert.equal(match.pending, null);
    assert.equal(match.players.human.marksPlaced, count);
    assert.equal(orders(match).includes('punisher'), count > 0);
  }
});

test('Battle Standard spends one charge and shortens only cooldowns of allied units in its row', () => {
  let match = setup();
  const onCooldown = (id, readyAt, type = 'unit') => cooling(simpleOrder(id, { type, order: { cooldown: 4 } }), readyAt);
  const newUnit = Object.assign(card('destroyer'), { readyAt: 1 });
  match.players.human.board.surface = [card('battle-standard'), simpleOrder('just-used', { order: { cooldown: 4 } }),
    onCooldown('almost-ready', 1), newUnit, onCooldown('artifact', 4, 'artifact')];
  match.players.human.board.orbit = [onCooldown('other-row', 4)];
  match.players.bot.board.surface = [onCooldown('enemy', 4)];
  match = act(match, 'order', 'just-used');
  match = act(match, 'order', 'battle-standard');
  assert.equal(get(match, 'battle-standard').orderCharges, 4);
  for (const [id, readyAt] of [['just-used', 4], ['almost-ready', 0], ['destroyer', 1], ['artifact', 4],
    ['other-row', 4], ['enemy', 4]]) {
    assert.equal(get(match, id).readyAt, readyAt, id);
  }
  assert.ok(orders(match).includes('almost-ready'));
  assert.ok(!orders(match).includes('battle-standard'));
});

test('Battle Standard cannot spend a charge in a row without cooling unit Orders', () => {
  const match = setup();
  match.players.human.board.surface = [card('battle-standard'), simpleOrder('ready')];
  match.players.human.board.orbit = [cooling(card('retribution-battery'), 4)];
  assert.ok(!orders(match).includes('battle-standard'));
  assert.equal(act(match, 'order', 'battle-standard'), match);
  assert.equal(get(match, 'battle-standard').orderCharges, 5);
});

test('the seventh unit or artifact Order summons Spearhead once, and a leader Order never counts', () => {
  let match = setup();
  match.players.human.board.orbit = Array.from({ length: 8 }, (_, i) =>
    simpleOrder(`order-${i + 1}`, i === 6 ? { type: 'artifact', order: { steps: [] } } : {}));
  match.players.human.deck = [card('spearhead')];
  match.players.human.leader = { id: 'leader', name: 'Лидер', charges: 1, order: { cooldown: 0 }, ability: { steps: [] } };
  for (let i = 1; i <= 6; i++) match = act(match, 'order', `order-${i}`);
  assert.equal(match.players.human.ordersUsed, 6);
  assert.equal(get(match, 'spearhead'), undefined);
  match = act(match, 'leader');
  assert.equal(match.players.human.ordersUsed, 6);
  assert.equal(get(match, 'spearhead'), undefined);
  match = act(match, 'order', 'order-7');
  assert.equal(match.players.human.ordersUsed, 7);
  assert.equal(match.players.bot.ordersUsed, 0);
  assert.equal(findUnit(match, 'spearhead').row, 'surface');
  assert.equal(get(match, 'spearhead').power, 4);
  assert.ok(match.log.some(({ type, from }) => type === 'spawn' && from === 'deck'));
  assert.equal(match.players.human.deck.length, 0);
  match.players.human.deck.push(card('spearhead', 'late-copy'));
  match = act(match, 'order', 'order-8');
  assert.equal(match.players.human.ordersUsed, 8);
  assert.equal(get(match, 'late-copy'), undefined);
});

test('a full Surface keeps Spearhead in the deck and the eighth Order cannot retry', () => {
  let match = setup();
  match.players.human.ordersUsed = 6;
  match.players.human.board.surface = Array.from({ length: ROW_LIMIT }, (_, i) => unit(`slot-${i}`, 1));
  match.players.human.board.orbit = [simpleOrder('seven'), simpleOrder('eight')];
  match.players.human.deck = [card('spearhead')];
  match = act(match, 'order', 'seven');
  assert.equal(get(match, 'spearhead'), undefined);
  assert.equal(match.players.human.deck[0].id, 'spearhead');
  match.players.human.board.surface.pop();
  match = act(match, 'order', 'eight');
  assert.equal(get(match, 'spearhead'), undefined);
  assert.equal(match.players.human.deck[0].id, 'spearhead');
});

test('Order count survives a round change, and Spearhead in hand can only be played to the Surface', () => {
  let match = setup();
  match.players.human.ordersUsed = 6;
  match.players.human.hand.push(card('spearhead'));
  match = act(act(match, 'pass'), 'pass');
  assert.equal(match.round, 2);
  match = confirmMulligan(match, [], { random });
  assert.equal(match.players.human.ordersUsed, 6);
  match.turn = 'human';
  assert.equal(play(match, 'spearhead', { row: 'orbit', random }), match);
  assert.equal(findUnit(play(match, 'spearhead', { random }), 'spearhead').row, 'surface');
});

test('the bot picks valuable restoration and salvo targets, and uses the Standard to enable an Order', () => {
  let match = setup('bot');
  const strong = card('assault');
  strong.orderCharges = 0;
  match.players.bot.board.surface = [spent(simpleOrder('weak', { order: { charges: 1 } })), strong, card('virgil-arden')];
  match.players.human.board.surface = [unit('weak-enemy', 3), unit('strong-enemy', 8), unit('armored', 8, { armor: 5 })];
  match = act(match, 'order', 'virgil-arden');
  assert.deepEqual(pickBotTarget(match), { type: 'target', cardId: 'assault' });
  match = setup('bot');
  match.players.bot.hand.push(card('punisher'));
  match.players.human.board.surface = [unit('weak-enemy', 3), unit('strong-enemy', 8), unit('armored', 8, { armor: 5 })];
  match = play(match, 'punisher', { row: 'orbit', random });
  assert.deepEqual(pickBotTarget(match), { type: 'target', cardId: 'strong-enemy' });

  match = setup('bot');
  match.playedCard = true;
  match.players.bot.board.surface = [card('battle-standard'), cooling(simpleOrder('payoff', { order: { cooldown: 2 } }), 1)];
  assert.deepEqual(chooseBotTurn(match, 4, { random }), { type: 'order', cardId: 'battle-standard' });
});

test('the bot returns Spearhead in the mulligan or to the bottom of the deck when the trigger is near', () => {
  let match = setup('bot');
  const bot = match.players.bot;
  bot.ordersUsed = 5;
  const spearhead = card('spearhead');
  const filler = unit('filler', 7);
  bot.hand = [filler, spearhead, card('battle-standard')];
  assert.ok(handReturnPriority(match, 'bot', spearhead) > handReturnPriority(match, 'bot', filler));
  bot.deck = Array.from({ length: 4 }, (_, i) => unit(`deck-${i}`, 2));
  match.phase = 'mulligan';
  match = confirmMulligan(match, [], { random });
  assert.ok(match.players.bot.deck.some(({ id }) => id === 'spearhead'));
  match.players.bot.ordersUsed = 7;
  assert.ok(handReturnPriority(match, 'bot', spearhead) < handReturnPriority(match, 'bot', unit('small', 2)));
});
