import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const economy = readFileSync(new URL('../../docs/economy.css', import.meta.url), 'utf8');
const decks = readFileSync(new URL('../../docs/deck-screens.css', import.meta.url), 'utf8');
const phoneQuery = '@media (orientation: landscape) and (pointer: coarse)';

function phoneStyles(css) {
  const start = css.indexOf(phoneQuery);
  assert.notEqual(start, -1);
  const open = css.indexOf('{', start);
  let depth = 1;
  let end = open + 1;
  for (; depth && end < css.length; end += 1) {
    if (css[end] === '{') depth += 1;
    else if (css[end] === '}') depth -= 1;
  }
  return css.slice(open + 1, end - 1);
}

function rule(css, selector) {
  css = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const matches = [...css.matchAll(new RegExp('(?:^|})\\s*' + escaped + '\\s*\\{([^}]+)\\}', 'g'))];
  assert.equal(matches.length, 1, `one rule for ${selector}`);
  return matches[0][1];
}

test('back buttons keep their size and border while using a translucent dark background on desktop and phone', () => {
  const global = economy.slice(0, economy.indexOf('@media'));
  const appearance = rule(global, '.section-back, .section-back:hover');
  assert.match(appearance, /background: linear-gradient\(160deg, rgb\(37 57 77 \/ 55%\), rgb\(17 30 43 \/ 55%\)\)/);
  assert.doesNotMatch(appearance, /(?:width|height|padding|border|opacity):/);
  assert.match(rule(global, '.section-back'), /backdrop-filter: blur\(4px\)/);
  assert.match(rule(global, '.chrome-button'), /width: var\(--resource-control-size\)/);
});

test('phone wallets use one shared compact size, independent of the current screen or faction header', () => {
  const phone = phoneStyles(economy);
  const wallet = rule(phone, '.resource-bar');
  assert.match(wallet, /--resource-control-size: 2\.25rem/);
  assert.match(wallet, /gap: min\(\.16rem, var\(--resource-compact-gap\)\)/);
  assert.doesNotMatch(wallet, /--header-gap/);
  const controls = rule(phone, '.resource-bar .resource-button,\n  .resource-bar #start-settings');
  assert.match(controls, /font-size: \.82rem/);
  assert.match(controls, /padding: \.22rem clamp\(\.12rem, var\(--resource-compact-gap\), \.38rem\)/);
  assert.match(rule(phone, '.resource-bar .resource-button > svg'), /width: 1\.1rem; height: 1\.1rem/);
  assert.equal((economy.match(/--resource-control-size: 2\.25rem/g) ?? []).length, 1);
  assert.doesNotMatch(phone, /\.faction-section-header (?:\.resource-button|#start-settings)/);
  assert.doesNotMatch(rule(phone, '.faction-section-header > .resource-bar'), /(?:font-size|padding|gap|--resource-control-size):/);
  // Desktop keeps the original control size; the phone override is scoped to the wallet.
  assert.match(economy, /:root\s*\{\s*--resource-control-size: max\(44px, 2\.75rem\)/);
});

test('phone collection headers leave 1.2rem between Back and the first faction without changing desktop', () => {
  const phone = phoneStyles(decks);
  assert.match(rule(phone, '.faction-section-header'), /gap: var\(--header-gap\)/);
  assert.match(rule(phone, '.faction-section-header > .faction-filters'), /margin-inline-start: calc\(1\.2rem - var\(--header-gap\)\)/);
  assert.doesNotMatch(decks.slice(0, decks.indexOf(phoneQuery)), /margin-inline-start: calc\(1\.2rem/);
});
