import { cardBack } from './card-back.js';
import { element } from './dom.js';

const FADE_MS = 150;

/** Decorative counts survive field rebuilds without restarting their fades. */
export function createHandEdges() {
  let previousRound;
  let previousLogLength;
  let snapshots = {};
  let observer;

  return function handEdges(match, game, center) {
    observer?.disconnect();
    const fresh = previousRound === undefined || match.round < previousRound || match.log.length < previousLogLength;
    const now = performance.now();
    const layer = element('div', 'field-hand-edges');
    layer.setAttribute('aria-hidden', 'true');
    // Inline as well as CSS: no part of this layer can intercept a field control.
    layer.style.pointerEvents = 'none';
    for (const side of ['bot', 'human']) {
      const player = match.players[side];
      const fan = element('div', 'edge-hand-fan');
      fan.dataset.edgeHand = side;
      fan.style.setProperty('--edge-count', String(player.hand.length));
      const old = fresh ? new Map() : snapshots[side] ?? new Map();
      const next = new Map();
      for (let index = 0; index < player.hand.length; index += 1) {
        const id = player.hand[index].id;
        const entry = old.get(id);
        next.set(id, { index, count: player.hand.length, entered: entry?.entered ?? (fresh ? -Infinity : now) });
      }
      for (const [id, entry] of old) {
        if (!next.has(id) && now - (entry.left ?? now) < FADE_MS) {
          next.set(id, { ...entry, left: entry.left ?? now });
        }
      }
      for (const entry of next.values()) {
        const leaving = entry.left !== undefined;
        const back = cardBack(player.factionId, leaving ? 'edge-hand-leaving' : 'edge-hand-back');
        const age = now - (leaving ? entry.left : entry.entered);
        const position = entry.index - (entry.count - 1) / 2;
        const spread = entry.count > 1 ? position * 2 / (entry.count - 1) : 0;
        back.style.setProperty('--edge-position', String(position));
        back.style.setProperty('--edge-angle', (spread * 8 * (side === 'bot' ? -1 : 1)) + 'deg');
        back.style.setProperty('--edge-arc', (spread * spread * 3) + '%');
        if (age < FADE_MS) {
          back.classList.add(leaving ? 'edge-fade-out' : 'edge-fade-in');
          back.style.animationDelay = -age + 'ms';
        }
        if (leaving) back.addEventListener('animationend', () => back.remove());
        fan.append(back);
      }
      snapshots[side] = next;
      layer.append(fan);
    }
    previousRound = match.round;
    previousLogLength = match.log.length;

    // Read actual slots, including invisible placeholders, so every field theme and
    // phone layout gets the same thumbnail size without copying its grid formulas.
    if (globalThis.ResizeObserver) {
      const layoutObserver = new ResizeObserver(() => {
        if (!game.isConnected) { layoutObserver.disconnect(); return; }
        const bounds = game.getBoundingClientRect();
        const lanes = center.getBoundingClientRect();
        layer.style.left = (lanes.left - bounds.left - game.clientLeft) + 'px';
        layer.style.width = lanes.width + 'px';
        for (const fan of layer.children) {
          const row = center.querySelector(`[data-side="${fan.dataset.edgeHand}"]`)?.querySelector('.slot');
          const size = row?.getBoundingClientRect();
          if (!size?.width || !size.height) continue;
          fan.style.setProperty('--edge-card-width', size.width + 'px');
          fan.style.setProperty('--edge-card-height', size.height + 'px');
        }
        layer.classList.add('is-measured');
      });
      observer = layoutObserver;
      observer.observe(center);
      for (const slot of center.querySelectorAll('.slot')) observer.observe(slot);
    }
    return layer;
  };
}
