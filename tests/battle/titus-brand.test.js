import assert from 'node:assert/strict';
import test from 'node:test';
import { CATALOG_CARDS, cardsForFaction, findCardDefinition } from '../../docs/game/cards/card-registry.js';
import { collection, STARTER_DECKS } from '../../docs/game/cards/decks.js';
import { createCard, findUnit } from '../../docs/game/engine/board.js';
import { applyAction } from '../../docs/game/engine/match.js';
import { KEYWORDS } from '../../docs/game/shared/card-keywords.js';
import { eventText } from '../../docs/ui/match-log.js';
import { applyJournalEvent, createPlaybackState } from '../../docs/ui/turn-playback.js';
import { emptyPlayingMatch, pick, unit } from '../helpers/battle-helpers.js';

const definition = findCardDefinition('titus-brand');
const order = { type: 'order', cardId: definition.id };
const get = (match, id) => findUnit(match, id)?.card;

function startDuel(enemyPower, { armor = 0, enemy = unit('enemy', enemyPower) } = {}) {
  const match = emptyPlayingMatch();
  const titus = createCard(definition.id, definition);
  titus.armor = armor;
  match.players.human.board.surface = [titus];
  match.players.bot.board.orbit = [enemy];
  return applyAction(match, 'human', order);
}

test('Titus Brand is a 5-power gold Protectorate unit for 9 provision in the catalog and booster pool', () => {
  assert.deepEqual([definition.name, definition.type, definition.faction, definition.rarity, definition.provision,
    definition.power, definition.art], ['Тит Бранд', 'unit', 'protectorate', 'gold', 9, 5, 'titus-brand.webp']);
  assert.ok(CATALOG_CARDS.includes(definition));
  assert.ok(collection('protectorate').includes(definition));
  assert.ok(cardsForFaction('protectorate').includes(definition));
  assert.ok(STARTER_DECKS.every(({ cardIds }) => !cardIds.includes(definition.id)));
  assert.ok(definition.keywords.includes('Дуэль') && KEYWORDS.Дуэль);
});

for (const [enemyPower, titusLeft, enemyLeft] of [[7, 3, undefined], [8, 1, undefined], [9, undefined, 3]]) {
  test(`Titus at 5 duels a ${enemyPower}-power enemy`, () => {
    const before = startDuel(enemyPower);
    assert.deepEqual(before.pending.options, ['enemy']);
    const after = pick(before, 'enemy');
    assert.equal(get(after, definition.id)?.power, titusLeft);
    assert.equal(get(after, 'enemy')?.power, enemyLeft);
    if (titusLeft) assert.equal(get(after, definition.id).orderCharges, 0);
  });
}

test('the journal and playback show ordinary damage for every alternating strike', () => {
  const before = startDuel(7);
  const after = pick(before, 'enemy');
  const events = after.log.slice(before.log.length);
  const hits = events.filter(({ type }) => type === 'damage');
  assert.deepEqual(hits.map(({ attacker, cardId, amount, lost }) => [attacker, cardId, amount, lost]), [
    ['human', 'enemy', 5, 5], ['bot', definition.id, 2, 2], ['human', 'enemy', 3, 2],
  ]);
  for (const hit of hits) assert.match(eventText(hit), /урон/);
  const playback = createPlaybackState(before);
  for (const event of events) applyJournalEvent(playback, event);
  assert.equal(get(playback, definition.id).power, 3);
  assert.equal(get(playback, 'enemy'), undefined);
});

test('armor absorbs incoming damage before the target strikes back', () => {
  const after = pick(startDuel(6, { enemy: unit('enemy', 6, { armor: 2 }) }), 'enemy');
  const hits = after.log.filter(({ type }) => type === 'damage');
  assert.deepEqual(hits.slice(0, 2).map(({ amount, absorbed, lost }) => [amount, absorbed, lost]),
    [[5, 2, 3], [3, 0, 3]]);
  assert.equal(hits[2].absorbed, 0);
  assert.equal(get(after, 'enemy'), undefined);
  assert.equal(get(after, definition.id).power, 1);
});

test('the target’s shield blocks the first strike and then the duel continues', () => {
  const enemy = unit('enemy', 3);
  enemy.statuses = { shield: 1 };
  const after = pick(startDuel(3, { enemy }), 'enemy');
  const blocked = after.log.find(({ type, blockedDamage }) => type === 'status' && blockedDamage);
  assert.equal(blocked.cardId, 'enemy');
  assert.equal(blocked.blockedDamage, 5);
  assert.match(eventText(blocked), /силовой щит поглотил 5 урона/);
  const firstHit = after.log.find(({ type }) => type === 'damage');
  assert.equal(firstHit.cardId, definition.id);
  assert.equal(firstHit.amount, 3);
  assert.equal(get(after, 'enemy'), undefined);
  assert.equal(get(after, definition.id).power, 1);
});

test('the duel ends after both strikes are fully absorbed by armor', () => {
  const after = pick(startDuel(7, { armor: 7, enemy: unit('enemy', 7, { armor: 5 }) }), 'enemy');
  const hits = after.log.filter(({ type }) => type === 'damage');
  assert.deepEqual(hits.map(({ amount, absorbed, lost }) => [amount, absorbed, lost]), [[5, 5, 0], [7, 7, 0]]);
  assert.equal(get(after, definition.id).power, 5);
  assert.equal(get(after, 'enemy').power, 7);
  assert.equal(after.effects.length, 0);
});

test('damage reactions change the strength of the next strike', () => {
  const enemy = unit('enemy', 7, {
    events: { damage: { steps: [{ action: 'boost', target: { scope: 'source' }, amount: 2 }] } },
  });
  const after = pick(startDuel(7, { enemy }), 'enemy');
  const events = after.log.filter(({ type }) => type === 'damage' || type === 'boost');
  assert.deepEqual(events.slice(0, 3).map(({ type, cardId, amount }) => [type, cardId, amount]), [
    ['damage', 'enemy', 5], ['boost', 'enemy', 2], ['damage', definition.id, 4],
  ]);
});
