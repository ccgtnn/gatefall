import assert from 'node:assert/strict';
import test from 'node:test';
import { factionFilters } from '../../docs/ui/faction-filters.js';
import { TestNode } from '../helpers/test-node.js';

globalThis.document = {
  createElement: (tag) => new TestNode(tag),
  createElementNS: (_namespace, tag) => new TestNode(tag),
};

test('faction filters expose accessible names and keep exactly one option pressed', () => {
  const choices = [['', 'Все фракции'], ['neutral', 'Нейтральные'], ['protectorate', 'Протекторат']];
  const group = factionFilters(choices, () => {});
  const buttons = group.querySelectorAll('button');

  assert.equal(buttons.length, choices.length);
  for (const [index, [, label]] of choices.entries()) {
    assert.equal(buttons[index].getAttribute('aria-label'), label);
    assert.equal(buttons[index].title, label);
    assert.equal(buttons[index].classList.contains('faction-filter'), true);
    assert.equal(buttons[index].classList.contains('button'), false);
  }
  assert.equal(buttons.filter((button) => button.getAttribute('aria-pressed') === 'true').length, 1);
  assert.equal(buttons[0].getAttribute('aria-pressed'), 'true');

  buttons[2].dispatchEvent(new Event('click'));
  assert.equal(buttons.filter((button) => button.getAttribute('aria-pressed') === 'true').length, 1);
  assert.equal(buttons[2].getAttribute('aria-pressed'), 'true');
});
