import { findUnit, opponent } from '../engine/board.js';
import { applyAction, totalScore } from '../engine/match.js';

const SIMULATION = { random: () => .5 };

export function bestDuelTarget(match) {
  const { side, options, job } = match.pending;
  const rival = opponent(side);
  const lead = (state) => totalScore(state.players[side]) - totalScore(state.players[rival]);
  const before = lead(match);
  let best;
  for (const cardId of options) {
    const action = { type: /** @type {const} */ ('target'), cardId };
    const next = applyAction(match, side, action, SIMULATION);
    const swing = lead(next) - before;
    const win = !findUnit(next, cardId) && findUnit(next, job.sourceId)?.side === side;
    if (!best || Number(win) > Number(best.win) || (win === best.win && swing > best.swing)) {
      best = { action, swing, win };
    }
  }
  return best;
}

export function usefulDuelOrder(match, side, { card }) {
  if (!card.definition.order.steps.some(({ action }) => action === 'duel')) return true;
  const next = applyAction(match, side, { type: 'order', cardId: card.id }, SIMULATION);
  return next.pending?.kind === 'duel' && bestDuelTarget(next)?.swing > 0;
}
