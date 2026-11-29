import assert from 'node:assert/strict';
import test from 'node:test';
import { createRewardProgress, REWARD_STORAGE_KEY } from '../../docs/game/meta/rewards.js';
import { buildingPrice, buildingEffect } from '../../docs/game/meta/base.js';
import { SPACESHIPS, shipCapacity, shipStats, shipSale, shipUpgradePrice, rollShipLoot, readFleet } from '../../docs/game/meta/spaceships.js';
import { seeded } from '../../docs/game/shared/random.js';
import { CARD_DEFINITIONS } from '../../docs/game/cards/card-registry.js';
import { readSnapshot, replaceSnapshot } from '../../docs/ui/cloud/snapshot.js';

function fixture(level = 5, seed = 42) {
  const map = new Map([[REWARD_STORAGE_KEY, JSON.stringify({ fullCollection: true, startingGold: 1000000,
    base: { materials: { steel: 1000000, energyCells: 1000000, gateShards: 1000 },
      buildings: level ? { spaceport: { kind: 'spaceport', level } } : {} } })]]);
  const storage = { getItem: (key) => map.get(key) ?? null, setItem: (key, value) => map.set(key, value),
    removeItem: (key) => map.delete(key), get length() { return map.size; }, key: (i) => [...map.keys()][i] };
  let queue = Promise.resolve();
  const locks = { request: (_key, action) => (queue = queue.then(action)) };
  const rewards = [];
  const reopen = () => createRewardProgress(storage, locks, { random: seeded(seed), now: () => 1800000000000, enqueueReward: (reward) => rewards.push(reward) });
  return { wallet: reopen(), storage, reopen, rewards };
}
const first = (wallet) => wallet.fleet().ships[0];
const finish = async (wallet, n, prefix = 'match') => {
  for (let i = 0; i < n; i++) assert.equal(await wallet.rewardMatch(prefix + i, ['win', 'loss', 'draw'][i % 3], 'growth'), 'done');
};

test('spaceport levels have configured prices and capacities, including no port and concurrent purchases', async () => {
  assert.deepEqual(SPACESHIPS.capacity, [0, 1, 3, 5, 7, 9]);
  assert.equal(await fixture(0).wallet.buyShip('shuttle'), 'locked');
  for (let level = 1; level <= 5; level++) {
    const { wallet, reopen } = fixture(level);
    assert.deepEqual(buildingPrice('spaceport', level), SPACESHIPS.spaceportPrices[level - 1]);
    assert.match(buildingEffect('spaceport', level), new RegExp(String(shipCapacity(level))));
    for (let i = 0; i < shipCapacity(level) - 1; i++) assert.equal(await wallet.buyShip('shuttle'), 'done');
    const results = await Promise.all([wallet.buyShip('raider'), reopen().buyShip('raider')]);
    assert.deepEqual(results, ['done', 'occupied']);
    assert.equal(wallet.fleet().ships.length, shipCapacity(level));
  }
  const f = fixture(0);
  assert.equal(await f.wallet.build('spaceport', 'spaceport'), 'done');
  assert.equal(await f.wallet.upgrade('spaceport', 1), 'done');
  assert.equal(f.reopen().base().buildings.spaceport.level, 2);
});

test('instances of one type have independent upgrades and investment, and stale upgrades cannot spend twice', async () => {
  const { wallet } = fixture();
  await wallet.buyShip('frigate');
  await wallet.buyShip('frigate');
  const [a, b] = wallet.fleet().ships;
  assert.notEqual(a.id, b.id);
  const cost = shipUpgradePrice(a, 'cargo');
  const gold = wallet.inventory().gold;
  assert.equal(await wallet.upgradeShip(a.id, 'cargo', 0), 'done');
  assert.equal(await wallet.upgradeShip(a.id, 'cargo', 0), 'stale');
  assert.equal(wallet.inventory().gold, gold - cost.gold);
  const [afterA, afterB] = wallet.fleet().ships;
  assert.equal(afterA.upgrades.cargo, 1);
  assert.equal(afterB.upgrades.cargo, 0);
  assert.deepEqual(afterB.invested, b.invested);
  assert.ok(shipUpgradePrice(afterA, 'cargo').gold > cost.gold);
});

test('all upgrade budgets and role biases are data-driven, including engines minimum and scanner/armor effects', () => {
  const drafts = Object.fromEntries(Object.entries(SPACESHIPS.types).map(([type, definition]) => {
    assert.equal(Object.values(definition.caps).reduce((sum, n) => sum + n, 0), definition.upgrades);
    return [type, { type, upgrades: { engines: 0, cargo: 0, scanners: 0, armor: 0 } }];
  }));
  const stats = Object.fromEntries(Object.entries(drafts).map(([key, ship]) => [key, shipStats(ship)]));
  assert.ok(stats.frigate.loot.gold > stats.shuttle.loot.gold);
  assert.ok(stats.frigate.loot.steel < stats.shuttle.loot.steel);
  assert.ok(stats.cruiser.loot.steel > stats.frigate.loot.steel);
  assert.ok(stats.cruiser.loot.energyCells > stats.shuttle.loot.energyCells);
  assert.ok(stats.flagship.rare > Math.max(...Object.entries(stats).filter(([id]) => id !== 'flagship').map(([, s]) => s.rare)));
  assert.ok(stats.raider.duration < stats.shuttle.duration);
  assert.ok(stats.raider.pirates < stats.shuttle.pirates);
  const upgraded = { ...drafts.raider, upgrades: { engines: 2, cargo: 1, scanners: 0, armor: 1 } };
  assert.equal(shipStats(upgraded).duration, 1);
  assert.ok(shipStats(upgraded).pirates < stats.raider.pirates);
  assert.ok(shipStats(upgraded).loot.gold > stats.raider.loot.gold);
});

test('selling every fully upgraded type refunds floor(60%) of each actually invested resource, with no earning loop', async () => {
  for (const type of Object.keys(SPACESHIPS.types)) {
    const { wallet } = fixture();
    const start = { ...wallet.base().materials, gold: wallet.inventory().gold };
    await wallet.buyShip(type);
    const id = first(wallet).id;
    for (const [branch, cap] of Object.entries(SPACESHIPS.types[type].caps)) {
      for (let i = 0; i < cap; i++) assert.equal(await wallet.upgradeShip(id, branch, i), 'done');
      assert.equal(await wallet.upgradeShip(id, branch), 'max-level');
    }
    const ship = first(wallet);
    const refund = shipSale(ship);
    for (const [key, amount] of Object.entries(ship.invested)) {
      assert.equal(refund[key], Math.floor(amount * .6));
      assert.ok(refund[key] < amount);
    }
    assert.equal(await wallet.sellShip(id), 'done');
    assert.equal(await wallet.sellShip(id), 'unknown');
    const end = { ...wallet.base().materials, gold: wallet.inventory().gold };
    for (const key of Object.keys(ship.invested)) assert.equal(end[key], start[key] - ship.invested[key] + refund[key]);
    assert.equal(wallet.fleet().ships.length, 0);
  }
});

test('parallel expeditions advance on every outcome once, survive reload and only claim once', async () => {
  const { wallet, reopen } = fixture();
  await wallet.buyShip('raider');
  await wallet.buyShip('cruiser');
  const [a, b] = wallet.fleet().ships;
  await wallet.upgradeShip(a.id, 'engines', 0);
  await wallet.upgradeShip(a.id, 'engines', 1);
  await wallet.sendShip(a.id);
  await wallet.sendShip(b.id);
  assert.equal(await wallet.sendShip(a.id), 'pending');
  assert.equal(await wallet.sellShip(b.id), 'pending');
  assert.equal(await wallet.upgradeShip(b.id, 'armor'), 'pending');
  assert.equal(await wallet.claimShip(b.id), 'cooldown');
  assert.equal(await wallet.rewardMatch('a-loss', 'loss'), 'done');
  assert.equal(await wallet.rewardMatch('a-loss', 'loss'), 'claimed');
  assert.equal(first(reopen()).flight.remaining, 0);
  assert.equal(reopen().fleet().ships[1].flight.remaining, shipStats(b).duration - 1);
  await finish(reopen(), shipStats(b).duration - 1);
  assert.ok(reopen().fleet().ships.every((ship) => ship.flight.remaining === 0));
  assert.equal(await wallet.claimShip(a.id), 'done');
  assert.equal(await wallet.claimShip(a.id), 'empty');
  assert.equal(first(reopen()).flight, null);
  assert.equal(await wallet.sendShip(a.id), 'done');
});

test('deterministic loot includes pirate losses of 25–50%, intercepts, and each rare reward kind', () => {
  const found = new Set();
  for (let seed = 0; seed < 5000 && found.size < 5; seed++) {
    const ship = { type: seed % 2 ? 'raider' : 'flagship', upgrades: { engines: 0, cargo: 0, scanners: 4, armor: 0 }, flight: { seed, remaining: 0 } };
    const a = rollShipLoot(ship, CARD_DEFINITIONS);
    assert.deepEqual(a, rollShipLoot(structuredClone(ship), CARD_DEFINITIONS));
    if (a.pirated) {
      found.add('pirates');
      assert.ok(a.loss >= .25 && a.loss <= .5);
      assert.ok(a.reward.steel < shipStats(ship).loot.steel);
    }
    if (a.intercepted) found.add('intercept');
    if (a.reward.keys) found.add('key');
    if (a.reward.gateShards) found.add('shard');
    if (a.card) found.add('card');
  }
  assert.equal(found.size, 5);
});

test('failed claims retain the seed and cargo; saved claims cannot grant loot twice', async () => {
  const f = fixture();
  await f.wallet.buyShip('flagship');
  const id = first(f.wallet).id;
  await f.wallet.sendShip(id);
  await finish(f.wallet, first(f.wallet).flight.remaining);
  const before = f.storage.getItem(REWARD_STORAGE_KEY);
  const setter = f.storage.setItem;
  f.storage.setItem = () => { throw Error('quota'); };
  assert.equal(await f.wallet.claimShip(id), 'unavailable');
  assert.equal(f.storage.getItem(REWARD_STORAGE_KEY), before);
  assert.equal(f.rewards.filter(({ source }) => source.startsWith('Экспедиция')).length, 0);
  f.storage.setItem = setter;
  assert.equal(await f.reopen().claimShip(id), 'done');
  const claim = f.wallet.fleet().lastClaim;
  assert.equal(await f.reopen().claimShip(id), 'empty');
  assert.deepEqual(f.wallet.fleet().lastClaim, claim);
});

test('old saves migrate to an empty fleet; cloud snapshot restores instances, upgrades, seed and countdown', async () => {
  const f = fixture();
  assert.deepEqual(f.wallet.fleet(), { ships: [], nextId: 1, lastClaim: null });
  await f.wallet.buyShip('raider');
  await f.wallet.upgradeShip(first(f.wallet).id, 'engines');
  await f.wallet.sendShip(first(f.wallet).id);
  const before = f.wallet.fleet();
  const cloud = readSnapshot(f.storage);
  f.storage.removeItem(REWARD_STORAGE_KEY);
  replaceSnapshot(f.storage, cloud);
  assert.deepEqual(f.reopen().fleet(), before);
  assert.deepEqual(readFleet({ ships: [null, { type: '__proto__' }, ...before.ships, ...before.ships] }).ships, before.ships);
});

test('league settlements advance expeditions once through the existing settlement transaction', async () => {
  const { wallet, storage } = fixture();
  await wallet.buyShip('shuttle');
  await wallet.sendShip(first(wallet).id);
  await wallet.checkpointLeague();
  const saved = JSON.parse(storage.getItem(REWARD_STORAGE_KEY));
  saved.league.active = { id: 'league-flight', stake: 0 };
  storage.setItem(REWARD_STORAGE_KEY, JSON.stringify(saved));
  assert.equal(await wallet.settleLeagueMatch('league-flight', 'loss', -2), 'done');
  assert.equal(first(wallet).flight.remaining, SPACESHIPS.types.shuttle.duration - 1);
  assert.equal(await wallet.settleLeagueMatch('league-flight', 'loss', -2), 'stale');
  assert.equal(await wallet.rewardMatch('league-flight', 'loss', 'growth'), 'claimed');
});

test('claims credit each rare kind using existing key/material/card ledgers and convert excess cards to essence', async () => {
  const seeds = {};
  const draft = { type: 'flagship', upgrades: { engines: 0, cargo: 0, scanners: 0, armor: 0 }, flight: { seed: 0, remaining: 0 } };
  for (let seed = 0; seed < 100000 && Object.keys(seeds).length < 3; seed++) {
    draft.flight.seed = seed;
    const loot = rollShipLoot(draft, CARD_DEFINITIONS);
    if (loot.card && seeds.card === undefined) seeds.card = seed;
    if (loot.reward.keys && seeds.keys === undefined) seeds.keys = seed;
    if (loot.reward.gateShards && seeds.gateShards === undefined) seeds.gateShards = seed;
  }
  assert.equal(Object.keys(seeds).length, 3);
  for (const [kind, seed] of Object.entries(seeds)) {
    for (const excess of kind === 'card' ? [false, true] : [false]) {
      const f = fixture();
      await f.wallet.buyShip('flagship');
      const saved = JSON.parse(f.storage.getItem(REWARD_STORAGE_KEY));
      saved.fleet.ships[0].flight = { seed, remaining: 0 };
      const expected = rollShipLoot(saved.fleet.ships[0], CARD_DEFINITIONS);
      if (kind === 'card' && !excess) saved.dismantledCards[expected.card.id] = 1;
      f.storage.setItem(REWARD_STORAGE_KEY, JSON.stringify(saved));
      const before = { ...f.wallet.base().materials, ...f.wallet.inventory() };
      assert.equal(await f.wallet.claimShip(saved.fleet.ships[0].id), 'done');
      const after = { ...f.wallet.base().materials, ...f.wallet.inventory() };
      assert.equal(after.gold - before.gold, expected.reward.gold);
      assert.equal(after.steel - before.steel, expected.reward.steel);
      if (kind !== 'card') assert.equal(after[kind] - before[kind], 1);
      else if (excess) assert.ok(after.essence > before.essence);
      else assert.equal(after.owned[expected.card.id] - before.owned[expected.card.id], 1);
    }
  }
});

test('unaffordable purchases, unknown types and failed sends do not alter persisted economy', async () => {
  const f = fixture();
  const snapshot = JSON.parse(f.storage.getItem(REWARD_STORAGE_KEY));
  snapshot.startingGold = 0;
  f.storage.setItem(REWARD_STORAGE_KEY, JSON.stringify(snapshot));
  const before = f.storage.getItem(REWARD_STORAGE_KEY);
  assert.equal(await f.wallet.buyShip('flagship'), 'unaffordable');
  assert.equal(await f.wallet.buyShip('__proto__'), 'unknown');
  assert.equal(f.storage.getItem(REWARD_STORAGE_KEY), before);
  snapshot.startingGold = 10000;
  f.storage.setItem(REWARD_STORAGE_KEY, JSON.stringify(snapshot));
  await f.wallet.buyShip('shuttle');
  const purchased = f.storage.getItem(REWARD_STORAGE_KEY);
  f.storage.setItem = () => { throw Error('quota'); };
  assert.equal(await f.wallet.sendShip(first(f.wallet).id), 'unavailable');
  assert.equal(f.storage.getItem(REWARD_STORAGE_KEY), purchased);
  assert.equal(first(f.wallet).flight, null);
});
