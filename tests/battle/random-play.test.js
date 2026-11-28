import assert from 'node:assert/strict';
import test from 'node:test';
import { FACTIONS } from '../../docs/game/cards/cards.js';
import { collection, copyLimit, inspectDeck, PRESETS, STARTER_DECKS } from '../../docs/game/cards/decks.js';
import { availableFees, availableOrders, canUseLeader } from '../../docs/game/effects/effects.js';
import { cardType, placementSide } from '../../docs/game/engine/board.js';
import { applyAction, availableRows, canEndTurn, canPass, confirmMulligan, createMatch, HAND_LIMIT, mulliganLimit,
  playableCards, ROW_LIMIT, totalScore } from '../../docs/game/engine/match.js';

// Seeded random-legal-move matches: every listed action is accepted, nothing throws,
// matches end, card ids stay unique and power stays a non-negative integer.
const seeded = (seed) => () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);

function randomDeck(random, factionId) {
  const pick = (list) => list[Math.floor(random() * list.length)];
  const pool = collection(factionId);
  for (let attempt = 0; attempt < 100; attempt++) {
    const counts = new Map();
    const cardIds = [];
    while (cardIds.length < 25) {
      const card = pick(pool);
      if ((counts.get(card.id) ?? 0) >= copyLimit(card)) continue;
      counts.set(card.id, (counts.get(card.id) ?? 0) + 1);
      cardIds.push(card.id);
    }
    const deck = { id: 'random', name: 'random', factionId, leaderId: pick(FACTIONS[factionId].leaders).id, cardIds };
    if (inspectDeck(deck).valid) return deck;
  }
  return STARTER_DECKS.find((deck) => deck.factionId === factionId);
}

function legalActions(match, side, random) {
  if (match.pending) {
    return match.pending.kind === 'deck-placement'
      ? match.pending.options.map((row) => ({ type: 'place', row, position: 0 }))
      : match.pending.options.map((cardId) => ({ type: 'target', cardId }));
  }
  const actions = [];
  for (const card of match.playedCard ? [] : playableCards(match, side)) {
    if (cardType(card) === 'effect') {
      actions.push({ type: 'play', cardId: card.id });
      continue;
    }
    const owner = match.players[placementSide(side, card)];
    for (const row of availableRows(owner, card)) {
      if (card.definition.requiredRow && card.definition.requiredRow !== row) continue;
      actions.push({ type: 'play', cardId: card.id, row, position: Math.floor(random() * (owner.board[row].length + 1)) });
    }
  }
  actions.push(...availableOrders(match, side).map(({ card }) => ({ type: 'order', cardId: card.id })));
  actions.push(...availableFees(match, side).map(({ card }) => ({ type: 'fee', cardId: card.id })));
  if (canUseLeader(match, side)) actions.push({ type: 'leader' });
  if (canEndTurn(match, side)) actions.push({ type: 'end-turn' });
  if (canPass(match, side)) actions.push({ type: 'pass' });
  return actions;
}

const cardsOf = (match) => ['human', 'bot'].flatMap((side) => {
  const player = match.players[side];
  return [...player.hand, ...player.deck, ...(player.graveyard ?? []), ...Object.values(player.board).flat()];
});

test('random legal play keeps the match consistent across starter, preset and random decks', () => {
  const random = seeded(20261128);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const factions = Object.keys(FACTIONS);
  const sources = [...STARTER_DECKS, ...PRESETS];
  for (let game = 0; game < 40; game++) {
    const decks = ['human', 'bot'].map(() => {
      const faction = pick(factions);
      return random() < .5 ? randomDeck(random, faction) : pick(sources);
    });
    const [human, bot] = decks.map((deck) => inspectDeck(deck));
    let match = createMatch({ decks: { human: human.cards, bot: bot.cards }, humanFaction: decks[0].factionId,
      botFaction: decks[1].factionId, humanLeader: human.leader.id, botLeader: bot.leader.id, random });
    const label = `game ${game}: ${decks[0].id}/${decks[0].factionId} vs ${decks[1].id}/${decks[1].factionId}`;
    let steps = 0;
    while (match.phase !== 'finished') {
      assert.ok(++steps < 800, label + ' ends');
      if (match.phase === 'mulligan') {
        const ids = match.players.human.hand.filter(() => random() < .3).slice(0, mulliganLimit(match, 'human')).map(({ id }) => id);
        match = confirmMulligan(match, ids, { random });
        continue;
      }
      const side = match.pending?.side ?? match.turn;
      const actions = legalActions(match, side, random);
      assert.ok(actions.length, label + ' always offers an action');
      const action = pick(actions);
      const next = applyAction(match, side, action, { random });
      assert.notEqual(next, match, `${label}: listed ${JSON.stringify(action)} is accepted`);
      match = next;
      const ids = new Set();
      for (const card of cardsOf(match)) {
        assert.ok(!ids.has(card.id), `${label}: card id ${card.id} is unique`);
        ids.add(card.id);
        if (card.power !== undefined) assert.ok(Number.isInteger(card.power) && card.power >= 0, `${label}: ${card.definition.id} power ${card.power}`);
      }
      for (const player of Object.values(match.players)) {
        assert.ok(Object.values(player.board).every((row) => row.length <= ROW_LIMIT), label + ' row limit');
        assert.ok(player.hand.length <= HAND_LIMIT, label + ' hand limit');
        assert.ok(Number.isFinite(totalScore(player)), label + ' finite score');
      }
    }
  }
});
