import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { readFileSync } from 'node:fs';
import { TestNode } from '../helpers/test-node.js';
import { createBaseShips } from '../../docs/ui/base-ships.js';
import { createRewardProgress, REWARD_STORAGE_KEY } from '../../docs/game/meta/rewards.js';
import { SPACESHIPS, shipSale } from '../../docs/game/meta/spaceships.js';

class Node extends TestNode {
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((entry) => entry !== this); this.parent = undefined; }
}
globalThis.document = { body: new Node('body'), createElement: (tag) => new Node(tag), createElementNS: (_, tag) => new Node(tag) };

function fixture(level = 2, gold = 100000, seed = .1) {
  let saved = JSON.stringify({ fullCollection: true, startingGold: gold, base: {
    materials: { steel: 100000, energyCells: 100000, gateShards: 100 },
    buildings: level ? { spaceport: { kind: 'spaceport', level } } : {},
  } });
  const storage = { getItem: () => saved, setItem: (_key, value) => { saved = value; } };
  const progress = createRewardProgress(storage, undefined, { random: () => seed });
  const shell = new Node('div');
  const base = new Node('dialog');
  base.open = true;
  const ui = createBaseShips(shell, progress, base);
  ui.update();
  return { progress, storage, shell, base, ...ui };
}
const named = (root, label) => root.querySelectorAll('button').find(({ textContent }) => textContent === label);
const click = async (node) => { assert.ok(node); assert.equal(Boolean(node.disabled), false); node.dispatchEvent(new Event('click')); await setImmediate(); };
async function purchase(f, type = 'shuttle') {
  await click(named(f.section, 'Купить корабль'));
  const offer = f.dialog.querySelectorAll('.ship-offer').find(({ dataset }) => dataset.shipType === type);
  await click(named(offer, 'Выбрать'));
  await click(named(f.dialog, 'Подтвердить покупку'));
}
async function detail(f, index = 0) { await click(f.section.querySelectorAll('.ship-tile')[index]); }

test('purchase requires a port and capacity, and shop explains resource shortages with all five types', async () => {
  const noPort = fixture(0);
  assert.equal(named(noPort.section, 'Купить корабль').disabled, true);
  assert.match(noPort.section.querySelector('.ship-availability').textContent, /построй Космопорт/);
  const poor = fixture(2, 0);
  await click(named(poor.section, 'Купить корабль'));
  const offers = poor.dialog.querySelectorAll('.ship-offer');
  assert.equal(offers.length, 5);
  for (const offer of offers) {
    assert.ok(offer.classList.contains('is-unaffordable'));
    assert.match(offer.querySelector('.base-shortage').textContent, /Золото/);
    assert.equal(named(offer, 'Выбрать').disabled, true);
    assert.ok(offer.querySelector('img').src.includes('ship-'));
  }
  const one = fixture(1);
  await purchase(one);
  assert.equal(named(one.section, 'Купить корабль').disabled, true);
  assert.match(named(one.section, 'Купить корабль').title, /заняты/);
  assert.equal(one.section.querySelector('.ships-count').textContent, 'Корабли 1/1');
});

test('buying is confirmed separately, repeated types remain independent and upgrades update their stats', async () => {
  const f = fixture();
  await click(named(f.section, 'Купить корабль'));
  const before = f.progress.inventory().gold;
  await click(named(f.dialog.querySelectorAll('.ship-offer')[0], 'Выбрать'));
  assert.equal(f.progress.fleet().ships.length, 0);
  assert.equal(f.progress.inventory().gold, before);
  await click(named(f.dialog, 'Подтвердить покупку'));
  await purchase(f);
  assert.equal(f.section.querySelectorAll('.ship-tile').length, 2);
  await detail(f);
  await click(named(f.dialog, 'Улучшить: Двигатели'));
  assert.equal(f.progress.fleet().ships[0].upgrades.engines, 1);
  assert.equal(f.progress.fleet().ships[1].upgrades.engines, 0);
  assert.equal(f.dialog.querySelectorAll('.ship-upgrade').length, 4);
  assert.match(f.dialog.querySelector('.ship-stats').querySelector('p').textContent, /Длительность: 3/);
});

test('sending, match countdown and claiming expose the correct buttons and highlight a returned ship', async () => {
  const f = fixture();
  await purchase(f, 'raider');
  await detail(f);
  await click(named(f.dialog, 'Отправить'));
  assert.equal(named(f.dialog, 'Отправить').disabled, true);
  assert.equal(named(f.dialog, 'Забрать').disabled, true);
  assert.equal(named(f.dialog, 'Продать').disabled, true);
  for (let i = 0; i < SPACESHIPS.types.raider.duration; i++) await f.progress.rewardMatch('flight-' + i, 'draw', 'growth');
  f.update();
  assert.ok(f.section.querySelector('.ship-tile').classList.contains('is-ready'));
  assert.equal(named(f.dialog, 'Забрать').disabled, false);
  await click(named(f.dialog, 'Забрать'));
  assert.match(f.dialog.querySelector('h2').textContent, /Добыча/);
  assert.match(f.dialog.querySelector('p').textContent, /груз|Груз|Пираты/);
  assert.equal(f.progress.fleet().ships[0].flight, null);
  assert.ok(f.dialog.querySelectorAll('li').length > 0);
  await click(named(f.dialog, 'Готово'));
  assert.equal(named(f.dialog, 'Отправить').disabled, false);
});

test('sale confirms the resource refund, cancellation keeps the ship, and missing art has a placeholder', async () => {
  const f = fixture();
  await purchase(f);
  await detail(f);
  const image = f.dialog.querySelector('img');
  image.dispatchEvent(new Event('error'));
  assert.equal(f.dialog.querySelector('img'), null);
  assert.ok(f.dialog.querySelector('.ship-placeholder'));
  const refund = shipSale(f.progress.fleet().ships[0]);
  await click(named(f.dialog, 'Продать'));
  assert.equal(f.progress.fleet().ships.length, 1);
  assert.match(f.dialog.querySelector('p').textContent, /60%/);
  assert.ok(f.dialog.querySelectorAll('li').some(({ children }) => children.some(({ textContent }) => textContent === 'Золото ' + refund.gold)));
  await click(named(f.dialog, 'Отмена'));
  assert.equal(f.progress.fleet().ships.length, 1);
  await click(named(f.dialog, 'Продать'));
  await click(named(f.dialog, 'Подтвердить продажу'));
  assert.equal(f.progress.fleet().ships.length, 0);
  assert.equal(f.dialog.open, false);
});

test('failed writes show feedback without purchasing, and closing the base closes its ship dialog', async () => {
  const f = fixture();
  await click(named(f.section, 'Купить корабль'));
  await click(named(f.dialog.querySelectorAll('.ship-offer')[0], 'Выбрать'));
  f.storage.setItem = () => { throw Error('quota'); };
  await click(named(f.dialog, 'Подтвердить покупку'));
  assert.equal(f.progress.fleet().ships.length, 0);
  assert.match(f.dialog.querySelectorAll('.ship-status').at(-1).textContent, /Не удалось сохранить/);
  f.base.open = false;
  f.base.dispatchEvent(new Event('close'));
  assert.equal(f.dialog.open, false);
});

test('base mounts ships before the building grid and spaceport artwork uses assetUrl with an error fallback', () => {
  const base = readFileSync(new URL('../../docs/ui/base-screen.js', import.meta.url), 'utf8');
  assert.ok(base.indexOf('const ships = createBaseShips') < base.indexOf('const grid = createBaseGrid'));
  const grid = readFileSync(new URL('../../docs/ui/base-grid.js', import.meta.url), 'utf8');
  assert.match(grid, /assetUrl\('\.\/art\/' \+ \(definition.artPath/);
  assert.match(grid, /art.addEventListener\('error', \(\) => art.remove\(\)/);
});
