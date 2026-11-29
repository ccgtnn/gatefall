import { pendingEffectSource } from '../game/effects/effect-queries.js';
import { cardArt } from './card-art.js';
import { animate, floatingCard, visibleRect } from './card-motion-core.js';
import { MOTION } from './motion-tokens.js';

const TARGET = '[data-aim-target]';
const choiceKinds = new Set(['deck-card', 'deck-top', 'hand-bottom', 'hand-return', 'tribute']);
const COLORS = {
  damage: '#ff6649',
  boost: '#ffdc80',
  mark: '#ff9a43',
  infection: '#a7dc80',
  neutral: '#8edcff',
};

export function isChoicePending(pending) {
  return choiceKinds.has(pending?.kind);
}

export function aimTone(kind, side) {
  if (['target-mark', 'mark-row'].includes(kind)) return 'mark';
  if (['infection', 'infection-target', 'row-effect'].includes(kind)) return 'infection';
  if (['boost', 'armor', 'marshal', 'ready-order'].includes(kind)) return 'boost';
  if (side === 'bot' || ['damage', 'duel', 'friendly-damage', 'leader-offering', 'consume', 'emp', 'spend-armor'].includes(kind)) return 'damage';
  return 'neutral';
}

export function aimGeometry(start, end) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const bend = Math.min(64, Math.hypot(dx, dy) * .22);
  return {
    curve: `M${start.x} ${start.y} Q${start.x + dx * .42 + bend} ${start.y + dy * .42 - bend} ${end.x} ${end.y}`,
    length: Math.hypot(dx, dy),
  };
}

function center(node) {
  const rect = node.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

let nextAimMarker = 0;

function aimOverlay(screen) {
  const tip = 'aim-tip-' + nextAimMarker++;
  const svg = (screen.ownerDocument ?? document).createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.classList.add('aim-overlay');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = `<defs><marker id="${tip}" viewBox="0 0 12 12" refX="10" refY="6" markerWidth="14" markerHeight="14" markerUnits="userSpaceOnUse" orient="auto"><path d="M1 1L11 6 1 11 4 6Z" fill="var(--aim-color)"/></marker></defs><path class="aim-curve" fill="none" stroke-linecap="round" marker-end="url(#${tip})"/>`;
  screen.after(svg);
  return { svg, curve: svg.querySelector('.aim-curve') };
}

function drawAim(svg, curve, origin, point) {
  const { curve: path, length } = aimGeometry(origin, point);
  if (length <= 8) return false;
  curve.setAttribute('d', path);
  svg.classList.add('is-visible');
  return true;
}

export function bindTargeting(screen, cancel) {
  const { svg, curve } = aimOverlay(screen);
  let source;
  let pointer;
  let snapped;
  let tap;

  function clear() {
    snapped?.classList.remove('aim-snapped');
    snapped = undefined;
    svg.classList.remove('is-visible');
  }

  function draw(target, point) {
    clear();
    const origin = typeof source === 'function' ? source() : source;
    if (!origin || !point) return;
    drawAim(svg, curve, origin, point);
    snapped = target;
    snapped?.classList.add('aim-snapped');
  }

  function nearest(event, node) {
    const direct = node?.closest?.(TARGET);
    if (direct) return direct;
    if (!screen.contains(node) || node.closest?.('button, [data-board-card]')) return;
    let distance = 17;
    let closest;
    for (const target of screen.querySelectorAll(TARGET)) {
      const { left, top, right, bottom, width, height } = target.getBoundingClientRect();
      if (!width || !height) continue;
      const edge = Math.hypot(Math.max(left - event.clientX, event.clientX - right, 0),
        Math.max(top - event.clientY, event.clientY - bottom, 0));
      if (edge < distance) {
        closest = target;
        distance = edge;
      }
    }
    return closest;
  }

  function follow(event) {
    if (!source || tap || event?.pointerType !== 'mouse') return;
    const target = nearest(event, document.elementFromPoint(event.clientX, event.clientY));
    draw(target, target ? center(target) : { x: event.clientX, y: event.clientY });
  }

  screen.addEventListener('pointermove', (event) => {
    pointer = event;
    if (!tap) clear();
    follow(event);
  });
  screen.addEventListener('pointerleave', () => {
    pointer = undefined;
    if (!tap) clear();
  });
  screen.addEventListener('pointerdown', (event) => { pointer = event; });
  screen.addEventListener('click', (event) => {
    if (!source || !event.detail) return;
    if (pointer?.pointerType !== 'mouse') {
      tap = event.target.closest(TARGET);
      return;
    }
    const target = nearest(event, event.target);
    if (!target || target.contains(event.target)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    target.click();
  }, true);
  document.addEventListener('contextmenu', (event) => {
    if (!source || event.target?.closest?.('.choice-overlay') || event.pointerType === 'touch' || event.sourceCapabilities?.firesTouchEvents ||
        document.querySelector('dialog[open]') || !cancel()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !document.querySelector('dialog[open]') && cancel()) event.preventDefault();
  });
  window.addEventListener('resize', () => { if (!tap) clear(); });

  return {
    update(origin, tone) {
      source = origin;
      screen.classList.toggle('is-aiming', Boolean(source));
      tap = undefined;
      clear();
      if (source) {
        screen.style.setProperty('--aim-color', COLORS[tone]);
        svg.style.setProperty('--aim-color', COLORS[tone]);
        follow(pointer);
      }
    },
    showTap() {
      if (!source || !tap) return false;
      draw(tap, center(tap));
      return true;
    },
  };
}

export function aimAnchor(node) {
  return node && (() => center(node));
}

export function updatePendingAim(screen, aim, match, targetAction) {
  const pending = match?.pending?.side === 'human' && !isChoicePending(match.pending) ? match.pending : null;
  let source;
  if (pending) {
    const { sourceId, card } = pendingEffectSource(match, targetAction);
    source = pending.kind === 'deck-placement' && screen.querySelector('.target-prompt .aim-source-art');
    source ||= sourceId
      ? screen.querySelector(`[data-board-card="${CSS.escape(sourceId)}"] .unit-face`)
      : screen.querySelector('[data-aim-leader="human"]');
    if (!source) {
      const prompt = screen.querySelector('.target-prompt');
      if (card?.definition.art && prompt) {
        source = cardArt(card.definition, 'aim-source-art');
        prompt.prepend(source);
      }
    }
  }
  aim.update(pending ? aimAnchor(source) ?? targetAction?.origin : undefined, aimTone(pending?.kind, pending?.selectionSide));
}

export function botAimTime(pending, duration) {
  return pending?.side === 'bot' && !isChoicePending(pending) && pending.kind !== 'deck-placement'
    ? duration * MOTION.pace.botAim : 0;
}

export async function showBotAim(screen, match, action, duration) {
  const { pending } = match;
  if (!duration || action?.type !== 'target' || !botAimTime(pending, duration)) return;
  const targetId = CSS.escape(action.cardId);
  const target = screen.querySelector(`[data-board-card="${targetId}"] .unit-face`) ??
    screen.querySelector(`[data-side="${pending.selectionSide ?? 'bot'}"] [data-row="${targetId}"]`);
  if (!visibleRect(target)) return;

  const { sourceId, card } = pendingEffectSource(match);
  const field = screen.querySelector('.side[data-side="bot"]');
  const source = sourceId
    ? screen.querySelector(`[data-board-card="${CSS.escape(sourceId)}"] .unit-face`)
    : screen.querySelector('[data-aim-leader="bot"]');
  let origin = visibleRect(source) ? center(source) : null;
  let preview;
  if (!origin && sourceId && visibleRect(field)) {
    const played = match.log.findLast((event) => event.type === 'play' && event.cardId === sourceId);
    const definition = card?.definition ?? played?.card?.definition;
    if (definition) {
      const side = field.getBoundingClientRect();
      const spot = { x: side.right - 8, y: side.top + side.height / 2 };
      preview = floatingCard(screen, { card: { definition }, name: definition.name, side: 'bot' },
        'motion-opponent-reveal', spot, true);
      origin = center(preview);
    }
  }
  if (!origin) return;
  const { svg, curve } = aimOverlay(screen);
  svg.style.setProperty('--aim-color', COLORS[aimTone(pending.kind, 'bot')]);
  try {
    if (drawAim(svg, curve, origin, center(target))) {
      void animate(svg, [{ opacity: .3 }, { opacity: 1, offset: .32 }, { opacity: .84 }], duration);
      await new Promise((resolve) => setTimeout(resolve, duration));
    }
  } finally {
    preview?.remove();
    svg.remove();
  }
}
