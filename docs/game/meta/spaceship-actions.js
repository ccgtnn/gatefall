import { constructionShortages, creditMaterials } from './base.js';
import { SPACESHIPS, shipCapacity, shipType, shipStats, shipUpgradePrice, shipSale, rollShipLoot } from './spaceships.js';
import { CARD_DEFINITIONS } from '../cards/card-registry.js';
import { copyLimit } from '../cards/decks.js';
import { dismantleValue } from './collection-economy.js';

export function createSpaceshipActions({ transact, balances, random }) {
  function pay(state, cost) {
    if (constructionShortages(cost, balances(state).gold, state.base.materials).length) return false;
    state.goldSpent += cost.gold ?? 0;
    for (const [key, amount] of Object.entries(cost)) if (key !== 'gold') state.base.materials[key] -= amount;
    return true;
  }
  return {
    buyShip(typeId) {
      const type = shipType(typeId);
      if (!type) return Promise.resolve('unknown');
      return transact((state) => {
        const capacity = shipCapacity(state.base.buildings.spaceport?.level);
        if (!capacity) return 'locked';
        if (state.fleet.ships.length >= capacity) return 'occupied';
        if (!Number.isSafeInteger(state.fleet.nextId + 1)) return 'unavailable';
        if (!pay(state, type.price)) return 'unaffordable';
        state.fleet.ships.push({ id: 'ship-' + state.fleet.nextId++, type: typeId,
          upgrades: Object.fromEntries(Object.keys(SPACESHIPS.branches).map((key) => [key, 0])),
          invested: { ...type.price }, flight: null });
        return 'done';
      });
    },
    upgradeShip(id, branch, previousStep) {
      return transact((state) => {
        const ship = state.fleet.ships.find((entry) => entry.id === id);
        if (!ship) return 'unknown';
        if (ship.flight) return 'pending';
        if (previousStep !== undefined && ship.upgrades[branch] !== previousStep) return 'stale';
        const cost = shipUpgradePrice(ship, branch);
        if (!cost) return 'max-level';
        if (!pay(state, cost)) return 'unaffordable';
        ship.upgrades[branch] += 1;
        for (const [key, amount] of Object.entries(cost)) ship.invested[key] = (ship.invested[key] ?? 0) + amount;
        return 'done';
      });
    },
    sendShip(id) {
      return transact((state) => {
        const ship = state.fleet.ships.find((entry) => entry.id === id);
        if (!ship) return 'unknown';
        if (ship.flight) return 'pending';
        ship.flight = { remaining: shipStats(ship).duration, seed: Math.floor(random() * 2 ** 32) >>> 0 };
        return 'done';
      });
    },
    claimShip(id) {
      return transact((state, _previousAt, _time, enqueueReward) => {
        const ship = state.fleet.ships.find((entry) => entry.id === id);
        if (!ship) return 'unknown';
        if (!ship.flight) return 'empty';
        if (ship.flight.remaining) return 'cooldown';
        const loot = rollShipLoot(ship, CARD_DEFINITIONS);
        const { gold = 0, keys = 0, ...materials } = loot.reward;
        if (!Number.isSafeInteger(state.rewardGold + gold) || !Number.isSafeInteger(state.producedKeys + keys) ||
          (Object.keys(materials).length && !creditMaterials(state.base.materials, materials))) return 'unavailable';
        state.rewardGold += gold;
        state.producedKeys += keys;
        const reward = { ...loot.reward };
        if (loot.card) {
          const card = loot.card;
          if (balances(state).owned[card.id] < copyLimit(card)) {
            state.earnedCards[card.id] += 1;
            reward.cards = 1;
          } else {
            reward.essence = dismantleValue(card);
            state.dismantlingEssence += reward.essence;
          }
        }
        const message = loot.pirated ? `Пираты отняли ${Math.round(loot.loss * 100)}% обычного груза.` : 'Груз доставлен без потерь.';
        const name = shipType(ship.type).name;
        state.fleet.lastClaim = { shipId: id, name, reward, message, intercepted: loot.intercepted,
          card: loot.card ? { id: loot.card.id, name: loot.card.name } : null };
        ship.flight = null;
        enqueueReward({ title: message, source: 'Экспедиция · ' + name + ' · ' + id, reward });
        return 'done';
      });
    },
    sellShip(id) {
      return transact((state, _previousAt, _time, enqueueReward) => {
        const ship = state.fleet.ships.find((entry) => entry.id === id);
        if (!ship) return 'unknown';
        if (ship.flight?.remaining > 0) return 'pending';
        const reward = shipSale(ship);
        const { gold = 0, ...materials } = reward;
        if (!Number.isSafeInteger(state.rewardGold + gold) || !creditMaterials(state.base.materials, materials)) return 'unavailable';
        state.rewardGold += gold;
        state.fleet.ships = state.fleet.ships.filter((entry) => entry.id !== id);
        enqueueReward({ title: 'Корабль продан', source: 'Космопорт', reward });
        return 'done';
      });
    },
  };
}
