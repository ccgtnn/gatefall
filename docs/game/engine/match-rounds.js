// @ts-check

/** @typedef {import('../../../types/contracts').MatchState} MatchState */
/** @typedef {import('../../../types/contracts').Side} Side */
/** @typedef {import('../../../types/contracts').RoundDrawEvent} RoundDrawEvent */
/** @typedef {import('../../../types/contracts').TurnStartEvent} TurnStartEvent */

import {
  availableRows, cardType, changeCoins, createCard, discardCard, opponent, placementSide, placeCards,
  refreshRowPower, refreshSidePower, spendResilience, statusCount, takeCards,
} from './board.js';
import { carriedCoins, FIRST_SIGNAL } from './match-setup.js';
import { ROWS } from '../shared/card-metadata.js';
import { rowScore, totalScore } from '../shared/score.js';
import { availableFees, availableOrders, canCast, canUseLeader, enqueueEndTurn, enqueueStartTurn, runEffect } from '../effects/effects.js';

export { rowScore, totalScore };

const SIDES = ['human', 'bot'];
export const ROUND_DRAW = 3;
export const MULLIGAN_LIMIT = 3;
const LATER_MULLIGAN_LIMIT = 2;

export function canPlayCard(match, side, card) {
  return cardType(card) === 'effect' ? canCast(match, side, card) : availableRows(match.players[placementSide(side, card)], card).length > 0;
}

export function playableCards(match, side) {
  return match.players[side].hand.filter((card) => canPlayCard(match, side, card));
}

/**
 * @param {MatchState} match
 * @param {Side} side
 */
export function canPass(match, side) {
  return match.phase === 'playing' && match.turn === side && !match.pending &&
    !match.playedCard && !match.players[side].passed;
}

/**
 * @param {MatchState} match
 * @param {Side} side
 */
export function canEndTurn(match, side) {
  return match.phase === 'playing' && match.turn === side && !match.pending &&
    !match.players[side].passed && match.playedCard;
}

export function mulliganLimit(match, side) {
  return (match.round === 1 ? MULLIGAN_LIMIT : LATER_MULLIGAN_LIMIT) + match.players[side].extraSwaps;
}

export function mulliganRemaining(match) {
  return match.phase === 'mulligan' ? mulliganLimit(match, 'human') - match.mulligan.used : 0;
}

function swapCards(player, selectedIds, random, excluded = []) {
  const blacklist = new Set(excluded);
  for (const card of player.hand) {
    if (selectedIds.has(card.id)) blacklist.add(card.definition.id);
  }
  const returned = [];
  player.hand = player.hand.map((card) => {
    if (!selectedIds.has(card.id)) return card;
    const index = player.deck.findIndex(({ definition }) => !blacklist.has(definition.id));
    if (index < 0) return card;
    returned.push(card);
    return player.deck.splice(index, 1)[0];
  });
  for (const card of returned) {
    const position = Math.floor(random() * (player.deck.length + 1));
    player.deck.splice(position, 0, card);
  }
  return returned.length;
}

export function replaceMulliganCard(match, cardId, { random = Math.random } = {}) {
  if (!mulliganRemaining(match)) return match;
  const card = match.players.human.hand.find(({ id }) => id === cardId);
  if (!card) return match;

  const next = structuredClone(match);
  const { mulligan } = next;
  if (!swapCards(next.players.human, new Set([cardId]), random, mulligan.excluded)) return match;
  mulligan.used += 1;
  if (!mulligan.excluded.includes(card.definition.id)) mulligan.excluded.push(card.definition.id);
  return next;
}

function beginRound(match) {
  for (const player of Object.values(match.players)) player.roundActed = false;
  match.phase = 'playing';
  match.turn = match.starter;
  match.log.push({ type: 'round-start', round: match.round, side: match.starter });
  if (match.round === 1) {
    const card = createCard(FIRST_SIGNAL.id, FIRST_SIGNAL);
    placeCards(match.players[match.starter], 'surface', 0, [card]);
    match.log.push({ type: 'stratagem', side: match.starter, name: FIRST_SIGNAL.name });
  }
}

export function ordersUntilDeckSummon(player, card) {
  const rule = card.definition.pileEvents?.order;
  return rule?.pile === 'deck' && rule.ordersUsed !== undefined
    ? rule.ordersUsed - (player.ordersUsed ?? 0) : Infinity;
}

// Prefer returning free summons in the mulligan while their trigger is still ahead.
function waitsInDeck(player, card) {
  const ordersLeft = ordersUntilDeckSummon(player, card);
  if (ordersLeft > 0 && ordersLeft <= 4) {
    return [...player.hand, ...player.deck, ...Object.values(player.board).flat()]
      .some(({ definition }) => !definition.stratagem && Boolean(definition.order));
  }
  const rule = card.definition.pileEvents?.play;
  return Boolean(rule?.pile === 'deck' && rule.firstLegendary && !player.playedLegendary &&
    [...player.hand, ...player.deck].some(({ definition }) => definition.rarity === 'gold'));
}

const mulliganValue = (player, card) => waitsInDeck(player, card) ? -1000 : card.power ?? card.definition.provision ?? 0;

export function confirmMulligan(match, cardIds = [], { random = Math.random } = {}) {
  if (match.phase !== 'mulligan') return match;

  const selectedIds = new Set(cardIds);
  if (selectedIds.size > mulliganRemaining(match)) return match;
  if (cardIds.some((id) => !match.players.human.hand.some((card) => card.id === id))) {
    return match;
  }

  const next = structuredClone(match);
  const { human, bot } = next.players;
  const botChoices = [...bot.hand].sort((left, right) => mulliganValue(bot, left) - mulliganValue(bot, right))
    .slice(0, mulliganLimit(next, 'bot')).map(({ id }) => id);
  const counts = {
    human: next.mulligan.used + swapCards(human, selectedIds, random, next.mulligan.excluded),
    bot: swapCards(bot, new Set(botChoices), random),
  };
  for (const side of SIDES) {
    next.players[side].extraSwaps = 0;
    next.log.push({ type: 'mulligan', side, count: counts[side], round: next.round });
  }
  beginRound(next);
  beginTurn(next, next.starter);
  progress(next, random);
  return next;
}

function drawForRound(match, side) {
  const player = match.players[side];
  const draw = Math.min(ROUND_DRAW, player.deck.length);
  const cards = takeCards(player, draw);
  player.extraSwaps = draw - cards.length;
  /** @type {RoundDrawEvent} */
  const event = {
    type: 'draw', side, count: cards.length, cards: structuredClone(cards), reason: 'round', extraSwaps: player.extraSwaps,
  };
  match.log.push(event);
}

function resolveRound(match) {
  const scores = {
    human: totalScore(match.players.human),
    bot: totalScore(match.players.bot),
  };
  const winner = scores.human === scores.bot ? null : (scores.human > scores.bot ? 'human' : 'bot');
  for (const side of SIDES) {
    const player = match.players[side];
    if (side !== winner) player.lives -= 1;
    for (const row of ROWS) {
      player.board[row] = player.board[row].filter((card) => {
        if (spendResilience(card)) return true;
        discardCard(match, side, card, Boolean(statusCount(card, 'doomed')));
        return false;
      });
    }
    player.rowEffects = {};
    player.passed = false;
  }
  match.log.push({ type: 'round-end', round: match.round, scores, winner });

  const { human, bot } = match.players;
  if (human.lives === 0 || bot.lives === 0) {
    match.phase = 'finished';
    match.turn = null;
    match.result = human.lives === bot.lives ? 'draw' : (human.lives > bot.lives ? 'win' : 'loss');
    return;
  }

  if (match.rules.nextStarter === 'alternate') {
    match.starter = opponent(match.starter);
  } else if (winner !== null) {
    match.starter = winner;
  }
  match.round += 1;
  for (const side of SIDES) {
    refreshSidePower(match, side);
    for (const row of ROWS) refreshRowPower(match, side, row);
    const coins = match.players[side].coins ?? 0;
    changeCoins(match, side, carriedCoins(match, coins) - coins);
    drawForRound(match, side);
  }
  match.phase = 'mulligan';
  match.mulligan = { used: 0, excluded: [] };
  match.turn = null;
}

/** @param {MatchState} match @param {Side} side */
function beginTurn(match, side) {
  /** @type {TurnStartEvent} */
  const event = { type: 'turn-start', side, empty: match.ending === 'empty-start' };
  match.log.push(event);
  match.startingTurn = true;
  enqueueStartTurn(match, side);
}

export function markPassed(match, side, reason) {
  match.players[side].passed = true;
  match.log.push({ type: 'pass', side, reason });
}

// A passed player cannot make decisions. Resolve any choices made by its automatic effects.
function resolvePassedChoice(match, random) {
  const { side, job, options, key, kind, selectionSide } = match.pending;
  const choice = options[Math.floor(random() * options.length)];
  job.refs[key] = kind === 'deck-placement'
    ? { row: choice, position: match.players[selectionSide ?? side].board[choice].length }
    : choice;
  match.effects.unshift(job);
  match.pending = null;
}

export function progress(match, random) {
  while (match.phase === 'playing') {
    if (match.pending) {
      if (!match.players[match.pending.side].passed) return;
      resolvePassedChoice(match, random);
      continue;
    }
    if (match.effects.length > 0) {
      const job = match.effects.shift();
      if (job.discard) discardCard(match, job.side, job.discard, Boolean(statusCount(job.discard, 'doomed')));
      else runEffect(match, job, random);
      continue;
    }

    const side = match.turn;
    const player = match.players[side];
    const otherSide = opponent(side);
    if (match.ending === 'effects' || match.ending === 'empty-start') {
      match.ending = 'advance';
      enqueueEndTurn(match, side);
      continue;
    }
    if (match.ending === 'advance') {
      if (!player.passed && (!match.playedCard || player.hand.length === 0)) markPassed(match, side, 'empty-hand');
      match.ending = null;
      match.playedCard = false;
      player.turns += 1;
      player.usedAbility = false;
      if (player.passed && match.players[otherSide].passed) resolveRound(match);
      else {
        match.turn = otherSide;
        if (match.players[otherSide].passed) match.ending = 'empty-start';
        beginTurn(match, otherSide);
      }
      continue;
    }

    const startingTurn = match.startingTurn;
    match.startingTurn = false;
    if (match.playedCard) {
      if (availableOrders(match, side).length || canUseLeader(match, side) || availableFees(match, side).length) return;
      match.ending = 'effects';
      continue;
    }
    if (playableCards(match, side).length || availableFees(match, side).length ||
        canUseLeader(match, side) || availableOrders(match, side).length) return;
    if (player.usedAbility || (!startingTurn && player.hand.length === 0)) return;
    if (player.hand.length) {
      markPassed(match, side, player.hand.every((card) => cardType(card) === 'effect') ? 'no-target' : 'full-row');
    }
    match.ending = 'effects';
  }
}
