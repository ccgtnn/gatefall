import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { TestNode } from '../helpers/test-node.js';
import { createMatch, confirmMulligan, applyAction } from '../../docs/game/engine/match.js';
import { cardBack, useCardBacks } from '../../docs/ui/card-back.js';
import { createHandEdges } from '../../docs/ui/field-hand-edges.js';

globalThis.document = { body: new TestNode('body'), createElement: (tag) => new TestNode(tag), createElementNS: (_, tag) => new TestNode(tag), querySelector: () => null, addEventListener() {} };
globalThis.window = new EventTarget();
const { createBattlefield } = await import('../../docs/ui/field.js');

function fixture() {
  let match = confirmMulligan(createMatch({ random: () => 0 }), [], { random: () => 0 });
  const battlefield = createBattlefield({
    getMatch: () => match, isReplaying: () => false, getSelectedCardId: () => undefined,
    humanCanAct: () => false, settingsButton: () => new TestNode('button'), getLeagueOpponent: () => undefined,
    isMulliganFieldVisible: () => false, mulliganScreen: () => new TestNode('div'),
  });
  return { battlefield, get match() { return match; }, set match(value) { match = value; } };
}

function checkCounts(f) {
  const game = f.battlefield();
  const layer = game.querySelector('.field-hand-edges');
  assert.equal(layer.getAttribute('aria-hidden'), 'true');
  assert.equal(layer.style.pointerEvents, 'none');
  for (const side of ['bot', 'human']) {
    const fan = layer.querySelector(`[data-edge-hand="${side}"]`);
    const backs = fan.querySelectorAll('.edge-hand-back');
    assert.equal(backs.length, f.match.players[side].hand.length);
    for (const back of backs) assert.equal(back.src, cardBack(f.match.players[side].factionId).src);
  }
  return game;
}

test('edge hands use deck backs and follow draws, plays, mulligans and the next round', () => {
  useCardBacks((faction) => faction + '-chosen-back.webp');
  try {
    const f = fixture();
    checkCounts(f);
    // Engine play, rather than a UI-only count, updates the decoration.
    f.match.turn = 'human';
    const beforePlay = f.match.players.human.hand.length;
    f.match = applyAction(f.match, 'human', { type: 'play', cardId: f.match.players.human.hand[0].id, row: 'surface', position: 0 });
    assert.equal(f.match.players.human.hand.length, beforePlay - 1);
    checkCounts(f);
    f.match.players.human.hand.push(f.match.players.human.deck.pop());
    f.match.players.bot.hand.pop();
    checkCounts(f);
    f.match.players.bot.hand.push(f.match.players.bot.deck.pop());
    checkCounts(f);
    const round = fixture();
    round.match.players.human.hand.splice(0, 3);
    round.match.players.bot.hand.splice(0, 3);
    round.match.turn = 'human';
    checkCounts(round);
    round.match = applyAction(applyAction(round.match, 'human', { type: 'pass' }), 'bot', { type: 'pass' });
    assert.equal(round.match.round, 2);
    assert.equal(round.match.players.human.hand.length, 10);
    assert.equal(round.match.players.bot.hand.length, 10);
    checkCounts(round);
    f.match = round.match;
    checkCounts(f);
    f.match = confirmMulligan(f.match, [f.match.players.human.hand[0].id], { random: () => 0 });
    checkCounts(f);
    f.match.players.human.hand = [];
    f.match.players.bot.hand = [];
    checkCounts(f);
  } finally { useCardBacks(() => undefined); }
});

test('unchanged cards do not start entrance fades; only additions and removals fade', () => {
  const f = fixture();
  assert.equal(checkCounts(f).querySelectorAll('.edge-fade-in').length, 0);
  assert.equal(checkCounts(f).querySelectorAll('.edge-fade-in').length, 0);
  f.match.players.bot.hand.pop();
  let game = checkCounts(f);
  assert.equal(game.querySelectorAll('.edge-fade-out').length, 1);
  f.match.players.human.hand.pop();
  checkCounts(f);
  f.match.players.human.hand.push(f.match.players.human.deck.pop());
  game = checkCounts(f);
  assert.equal(game.querySelectorAll('.edge-fade-in').length, 1);
});

test('geometry follows center bounds and actual row slots, and disconnects the previous observer', () => {
  const observers = [];
  globalThis.ResizeObserver = class {
    constructor(callback) { this.callback = callback; observers.push(this); }
    observe() {}
    disconnect() { this.disconnected = true; }
  };
  try {
    const render = createHandEdges();
    const game = { isConnected: true, clientLeft: 1, getBoundingClientRect: () => ({ left: 10 }) };
    const center = new TestNode('div');
    center.getBoundingClientRect = () => ({ left: 120, width: 600 });
    for (const side of ['bot', 'human']) {
      const half = new TestNode('div');
      half.dataset.side = side;
      const slot = new TestNode('div');
      slot.className = 'slot';
      slot.getBoundingClientRect = () => ({ width: 60, height: 90 });
      half.append(slot);
      center.append(half);
    }
    const f = fixture();
    const layer = render(f.match, game, center);
    observers[0].callback();
    assert.equal(layer.style.left, '109px');
    assert.equal(layer.style.width, '600px');
    for (const fan of layer.children) {
      assert.equal(fan.style['--edge-card-width'], '60px');
      assert.equal(fan.style['--edge-card-height'], '90px');
    }
    render(f.match, game, center);
    assert.equal(observers[0].disconnected, true);
    game.isConnected = false;
    observers[1].callback();
    assert.equal(observers[1].disconnected, true);
  } finally { delete globalThis.ResizeObserver; }
});

test('CSS clips the edge strip, places it below controls and disables both fades for reduced motion', () => {
  const css = readFileSync(new URL('../../docs/field.css', import.meta.url), 'utf8');
  assert.match(css, /\.field-hand-edges\s*\{[^}]*overflow: hidden;[^}]*pointer-events: none;/);
  assert.match(css, /--edge-reveal: \.20/);
  assert.match(css, /@media \(orientation: landscape\) and \(pointer: coarse\)[\s\S]*--edge-reveal: \.14/);
  assert.match(css, /\[data-reduced-motion="true"\] \.edge-hand-fan > img \{ animation: none; \}/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.edge-hand-leaving \{ display: none; \}/);
  assert.match(css, /\.field-center \.board-row\s*\{[^}]*z-index: 2;/);
});
