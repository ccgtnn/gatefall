import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('desktop field themes load after decorations and define defaults for the themed rails', () => {
  const html = readFileSync(new URL('../../docs/index.html', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../../docs/field-themes.css', import.meta.url), 'utf8');

  assert.match(html, /<link rel="stylesheet" media="print" href="\.\/decorations\.css">\s*<link rel="stylesheet" media="print" href="\.\/field-themes\.css">/);
  assert.match(css, /^@media \(min-width: 64rem\) and \(hover: hover\) and \(pointer: fine\) \{/);

  const defaults = css.match(/:where\(\[data-battlefield-choice\]:not\(\[data-battlefield-choice="standard"\]\)\)[^{]+\{([^}]+)\}/)?.[1];
  const stars = css.match(/\/\* К звёздам! \*\/\s*\[data-battlefield-choice="to-the-stars"\][^{]+\{([^}]+)\}/)?.[1];
  assert.ok(defaults);
  assert.ok(stars);

  const themeVariables = new Set(css.match(/--theme-[a-z-]+/g));
  for (const name of [
    '--theme-panel-bg', '--theme-panel-inset', '--theme-panel-radius', '--theme-left-panel',
    '--theme-left-panel-gap-end', '--theme-hand-pad',
    '--theme-portrait-size', '--theme-menu-size', '--theme-menu-bg',
  ]) {
    assert.match(stars, new RegExp(`${name}:\\s*[^;\\s][^;]*;`));
  }
  for (const name of themeVariables) {
    assert.match(defaults, new RegExp(`${name}:\\s*[^;\\s][^;]*;`));
  }
});
