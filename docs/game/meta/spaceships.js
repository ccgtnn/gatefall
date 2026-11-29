import { seeded } from '../shared/random.js';

// Черновой баланс пользователя: все цены, роли и вероятности космолётов здесь.
export const SPACESHIPS = {
  capacity: [0, 1, 3, 5, 7, 9],
  spaceportPrices: [
    { gold: 500, steel: 150, energyCells: 100 },
    { gold: 188, steel: 225, energyCells: 150 },
    { gold: 282, steel: 338, energyCells: 225 },
    { gold: 422, steel: 507, energyCells: 338, gateShards: 2 },
    { gold: 633, steel: 760, energyCells: 507, gateShards: 5 },
  ],
  saleRatio: .6, minimumDuration: 1,
  cargoPerStep: .2, rarePerStep: .04, armorPerStep: .04,
  upgradeCost: { gold: 60, steel: 30, energyCells: 20 }, upgradeGrowth: 1.5,
  loot: { gold: 100, steel: 40, energyCells: 25 },
  pirateLoss: { min: .25, max: .5 },
  rareRewards: [{ kind: 'keys', weight: 40, amount: 1 }, { kind: 'gateShards', weight: 40, amount: 1 }, { kind: 'card', weight: 20, amount: 1 }],
  branches: { engines: 'Двигатели', cargo: 'Трюм', scanners: 'Сканеры', armor: 'Броня' },
  types: {
    shuttle: { name: 'Челнок', role: 'Работяга', strength: 'Сбалансированный груз', upgrades: 3,
      price: { gold: 300, steel: 100, energyCells: 50 }, duration: 4,
      multipliers: { gold: 1, steel: 1, energyCells: 1 }, rare: .04, pirates: .18, intercept: 0, interceptGold: 0, upgradeScale: 1,
      caps: { engines: 1, cargo: 1, scanners: 1, armor: 0 } },
    raider: { name: 'Рейдер', role: 'Охотник', strength: 'Быстрый рейс · перехват золота', upgrades: 4,
      price: { gold: 550, steel: 160, energyCells: 100 }, duration: 3,
      multipliers: { gold: .9, steel: .8, energyCells: .8 }, rare: .06, pirates: .06, intercept: .25, interceptGold: 80, upgradeScale: 1.2,
      caps: { engines: 2, cargo: 1, scanners: 0, armor: 1 } },
    frigate: { name: 'Фрегат', role: 'Торговец', strength: 'Золото ×1.5', upgrades: 6,
      price: { gold: 900, steel: 300, energyCells: 180 }, duration: 5,
      multipliers: { gold: 1.5, steel: .65, energyCells: .65 }, rare: .08, pirates: .16, intercept: 0, interceptGold: 0, upgradeScale: 1.5,
      caps: { engines: 1, cargo: 3, scanners: 1, armor: 1 } },
    cruiser: { name: 'Крейсер', role: 'Тяжеловоз', strength: 'Сталь ×2.2 · энергоячейки ×2 · броня', upgrades: 8,
      price: { gold: 1500, steel: 550, energyCells: 350 }, duration: 7,
      multipliers: { gold: 1.1, steel: 2.2, energyCells: 2 }, rare: .08, pirates: .1, intercept: 0, interceptGold: 0, upgradeScale: 2,
      caps: { engines: 1, cargo: 3, scanners: 1, armor: 3 } },
    flagship: { name: 'Флагман', role: 'Исследователь', strength: 'Лучший шанс редкой добычи', upgrades: 10,
      price: { gold: 2400, steel: 800, energyCells: 600, gateShards: 8 }, duration: 6,
      multipliers: { gold: 1.2, steel: 1, energyCells: 1.2 }, rare: .22, pirates: .2, intercept: 0, interceptGold: 0, upgradeScale: 2.5,
      caps: { engines: 2, cargo: 2, scanners: 4, armor: 2 } },
  },
};

const count = (n) => Number.isSafeInteger(n) && n >= 0;
export const shipType = (id) => Object.hasOwn(SPACESHIPS.types, id) ? SPACESHIPS.types[id] : undefined;
export const shipCapacity = (level = 0) => SPACESHIPS.capacity[level] ?? 0;
export const shipSteps = (ship) => Object.values(ship.upgrades).reduce((a, b) => a + b, 0);

export function shipStats(ship) {
  const type = shipType(ship.type);
  const cargo = 1 + ship.upgrades.cargo * SPACESHIPS.cargoPerStep;
  return {
    duration: Math.max(SPACESHIPS.minimumDuration, type.duration - ship.upgrades.engines),
    loot: Object.fromEntries(Object.entries(SPACESHIPS.loot).map(([key, value]) => [key, Math.floor(value * type.multipliers[key] * cargo)])),
    rare: Math.min(1, type.rare + ship.upgrades.scanners * SPACESHIPS.rarePerStep),
    pirates: Math.max(0, type.pirates - ship.upgrades.armor * SPACESHIPS.armorPerStep),
    intercept: type.intercept,
  };
}

export function shipUpgradePrice(ship, branch) {
  const type = shipType(ship.type);
  if (!Object.hasOwn(type.caps, branch) || ship.upgrades[branch] >= type.caps[branch]) return;
  const multiplier = type.upgradeScale * SPACESHIPS.upgradeGrowth ** shipSteps(ship);
  return Object.fromEntries(Object.entries(SPACESHIPS.upgradeCost).map(([key, value]) => [key, Math.ceil(value * multiplier)]));
}
export function shipSale(ship) {
  return Object.fromEntries(Object.entries(ship.invested).map(([key, value]) => [key, Math.floor(value * SPACESHIPS.saleRatio)]));
}

export function readFleet(saved) {
  const seen = new Set();
  const ships = (Array.isArray(saved?.ships) ? saved.ships : []).flatMap((entry) => {
    const type = shipType(entry?.type);
    if (!type || typeof entry.id !== 'string' || !/^ship-[1-9]\d*$/.test(entry.id) || seen.has(entry.id)) return [];
    seen.add(entry.id);
    const upgrades = Object.fromEntries(Object.entries(type.caps).map(([key, max]) => [key, count(entry.upgrades?.[key]) ? Math.min(max, entry.upgrades[key]) : 0]));
    const invested = Object.fromEntries(Object.entries(entry.invested ?? type.price).filter(([key, value]) =>
      Object.hasOwn({ ...SPACESHIPS.upgradeCost, ...type.price }, key) && count(value)));
    const flight = entry.flight;
    return [{ id: entry.id, type: entry.type, upgrades, invested,
      flight: count(flight?.remaining) && count(flight?.seed) && flight.seed < 2 ** 32
        ? { remaining: flight.remaining, seed: flight.seed } : null }];
  }).slice(0, SPACESHIPS.capacity.at(-1));
  const maxId = Math.max(0, ...ships.map(({ id }) => Number(id.slice(5))));
  return { ships, lastClaim: saved?.lastClaim ?? null, nextId: count(saved?.nextId) && saved.nextId > maxId ? saved.nextId : maxId + 1 };
}

export function rollShipLoot(ship, cardPool) {
  const random = seeded(ship.flight.seed);
  const stats = shipStats(ship);
  const type = shipType(ship.type);
  const reward = { ...stats.loot };
  const intercepted = random() < stats.intercept;
  if (intercepted) reward.gold += type.interceptGold;
  const pirated = random() < stats.pirates;
  const loss = pirated ? SPACESHIPS.pirateLoss.min + random() * (SPACESHIPS.pirateLoss.max - SPACESHIPS.pirateLoss.min) : 0;
  for (const key of Object.keys(reward)) reward[key] = Math.floor(reward[key] * (1 - loss));
  let card;
  if (random() < stats.rare) {
    let roll = random() * SPACESHIPS.rareRewards.reduce((sum, { weight }) => sum + weight, 0);
    const rare = SPACESHIPS.rareRewards.find(({ weight }) => (roll -= weight) < 0) ?? SPACESHIPS.rareRewards[0];
    if (rare.kind === 'card') card = cardPool[Math.floor(random() * cardPool.length)];
    else reward[rare.kind] = rare.amount;
  }
  return { reward, card, pirated, loss, intercepted };
}

/** One committed match advances all flying ships; completed ships wait for a claim. */
export function advanceShips(fleet) {
  for (const ship of fleet.ships) if (ship.flight?.remaining > 0) ship.flight.remaining -= 1;
}
