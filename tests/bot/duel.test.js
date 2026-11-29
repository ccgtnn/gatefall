import assert from 'node:assert/strict';
import test from 'node:test';
import { chooseBotTurn, chooseEasyTurn, pickBotTarget } from '../../docs/game/bot/bot.js';
import { applyAction } from '../../docs/game/engine/match.js';
import { findCardDefinition } from '../../docs/game/cards/card-registry.js';
import { plain, position, standard } from '../helpers/bot-strategy.js';

const order = { type: 'order', cardId: 'titus' };
const decide = (match, level) => chooseBotTurn(match, level, { random: () => .99, rolloutSamples: 0 });

function duelPosition(enemies) {
  const match = position(3);
  match.playedCard = true;
  match.players.bot.board.surface = [standard('titus', findCardDefinition('titus-brand'))];
  match.players.human.board.surface = enemies;
  return match;
}

test('the bot simulates targets and chooses a kill that leaves Titus alive', () => {
  const shielded = plain('shielded', 4);
  shielded.statuses = { shield: 1 };
  const match = duelPosition([plain('losing', 9), shielded, plain('winning', 7)]);
  assert.deepEqual(chooseEasyTurn(match), order);
  const pending = applyAction(match, 'bot', order);
  const target = { type: 'target', cardId: 'winning' };
  assert.deepEqual(pickBotTarget(pending), target);
  for (const level of [1, 4, 7]) {
    assert.deepEqual(decide(match, level), order);
    assert.deepEqual(decide(pending, level), target);
  }
});

test('the bot keeps the Order when a losing duel gains no board points', () => {
  const match = duelPosition([plain('losing', 10)]);
  assert.notEqual(chooseEasyTurn(match).type, 'order');
  for (const level of [1, 4, 7]) assert.notEqual(decide(match, level).type, 'order');
});
