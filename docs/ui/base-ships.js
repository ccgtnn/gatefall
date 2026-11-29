import { SPACESHIPS, shipCapacity, shipType, shipStats, shipSteps, shipUpgradePrice, shipSale } from '../game/meta/spaceships.js';
import { constructionShortages } from '../game/meta/base.js';
import { assetUrl } from './asset-url.js';
import { button, element, createBusyGuard } from './dom.js';
import { dialogClose, resourceGlyph, resourceLabel } from './resources.js';

const percent = (value) => Math.round(value * 100) + '%';
const errors = { unavailable: 'Не удалось сохранить изменения. Попробуй ещё раз.', unaffordable: 'Недостаточно ресурсов.',
  occupied: 'Все места Космопорта заняты.', locked: 'Сначала построй Космопорт.', pending: 'Корабль ещё в экспедиции.',
  cooldown: 'Корабль ещё не вернулся.', stale: 'Данные изменились. Проверь корабль.', unknown: 'Корабль больше недоступен.' };

function picture(type) {
  const frame = element('div', 'ship-picture');
  const fallback = element('span', 'ship-placeholder', '◈');
  fallback.setAttribute('aria-hidden', 'true');
  const image = element('img');
  image.src = assetUrl('./art/ship-' + type + '.webp');
  image.alt = '';
  image.loading = 'lazy';
  image.addEventListener('error', () => image.remove(), { once: true });
  frame.append(fallback, image);
  return frame;
}

function resourceList(cost) {
  const list = element('ul', 'base-card-price');
  for (const [key, amount] of Object.entries(cost)) {
    const item = element('li');
    const icon = resourceGlyph(key);
    if (icon) item.append(icon);
    item.append(element('span', null, `${resourceLabel(key)} ${amount}`));
    list.append(item);
  }
  return list;
}

export function createBaseShips(shell, progress, baseDialog) {
  const section = element('section', 'base-ships');
  section.setAttribute('aria-label', 'Космолёты');
  const header = element('header', 'ships-header');
  const title = element('h2', null, 'Космолёты');
  const count = element('strong', 'ships-count');
  const buy = button('Купить корабль', () => open('shop'), 'button primary');
  buy.setAttribute('aria-haspopup', 'dialog');
  const availability = element('p', 'ship-availability');
  const strip = element('div', 'ships-strip');
  const status = element('p', 'ship-status');
  status.setAttribute('role', 'status');
  header.append(title, count, buy);
  section.append(header, availability, strip, status);
  shell.append(section);

  const dialog = element('dialog', 'panel base-details ship-dialog');
  const dialogHeader = element('header', 'drawer-header');
  const heading = element('h2');
  heading.id = 'ship-dialog-title';
  dialog.setAttribute('aria-labelledby', heading.id);
  dialogHeader.append(heading, dialogClose(dialog));
  const content = element('div', 'ship-dialog-content');
  const feedback = element('p', 'ship-status');
  feedback.setAttribute('role', 'status');
  dialog.append(dialogHeader, content, feedback);
  document.body.append(dialog);
  let mode;
  let selected;
  const busy = createBusyGuard();

  const missing = (cost) => constructionShortages(cost, progress.inventory().gold, progress.base().materials);
  const shortageText = (cost) => missing(cost).map(([key, value]) => `${resourceLabel(key)} ${value}`).join(', ');
  const stateLabel = (ship) => !ship.flight ? 'В ангаре' : ship.flight.remaining
    ? `В полёте · осталось ${ship.flight.remaining} матчей` : 'Вернулся · Забрать';
  const room = () => {
    const capacity = shipCapacity(progress.base().buildings.spaceport?.level);
    return !capacity ? 'Сначала построй Космопорт.' : progress.fleet().ships.length >= capacity ? 'Все места Космопорта заняты.' : '';
  };

  function open(nextMode, id) {
    mode = nextMode;
    selected = id;
    feedback.textContent = '';
    renderDialog();
    if (!dialog.open) dialog.showModal();
  }

  async function act(action, nextMode = mode) {
    if (busy.active) return;
    const result = await busy.run(async () => {
      update();
      return action();
    });
    if (result === 'done') {
      mode = nextMode;
      status.textContent = 'Изменения сохранены.';
      feedback.textContent = '';
    } else feedback.textContent = errors[result] ?? 'Действие уже выполнено или больше недоступно.';
    update();
    if (mode === 'closed' && result === 'done') dialog.close();
  }

  function statsView(ship) {
    const stats = shipStats(ship);
    const block = element('div', 'ship-stats');
    block.append(element('p', null, `Длительность: ${stats.duration} матчей · редкая добыча ${percent(stats.rare)} · риск пиратов ${percent(stats.pirates)}`),
      element('p', null, 'Обычный груз до пиратов и перехвата:'), resourceList(stats.loot));
    if (stats.intercept) block.append(element('p', null, `Перехват: ${percent(stats.intercept)} · +${shipType(ship.type).interceptGold} золота`));
    return block;
  }

  function renderShop() {
    heading.textContent = 'Купить корабль';
    const offers = element('div', 'ship-shop');
    for (const [id, type] of Object.entries(SPACESHIPS.types)) {
      const card = element('article', 'ship-offer');
      card.dataset.shipType = id;
      const shortage = shortageText(type.price);
      card.classList.toggle('is-unaffordable', Boolean(shortage));
      const draft = { type: id, upgrades: { engines: 0, cargo: 0, scanners: 0, armor: 0 } };
      const choose = button('Выбрать', () => open('purchase', id), 'button primary');
      choose.disabled = busy.active || Boolean(shortage || room());
      choose.title = shortage ? 'Не хватает: ' + shortage : room();
      card.append(picture(id), element('h3', null, type.name), element('p', null, type.role + ' · ' + type.strength),
        element('p', null, `Улучшений: ${type.upgrades}`), statsView(draft), resourceList(type.price));
      if (shortage) card.append(element('p', 'base-shortage', 'Не хватает: ' + shortage));
      card.append(choose);
      offers.append(card);
    }
    content.append(offers);
  }

  function renderDialog() {
    content.replaceChildren();
    if (mode === 'closed') return;
    if (mode === 'shop') return renderShop();
    if (mode === 'purchase') {
      const type = shipType(selected);
      heading.textContent = 'Купить: ' + type.name;
      const confirm = button('Подтвердить покупку', () => act(() => progress.buyShip(selected), 'shop'), 'button primary');
      const shortage = shortageText(type.price);
      confirm.disabled = busy.active || Boolean(shortage || room());
      content.append(picture(selected), element('p', null, type.role + ' · ' + type.strength), resourceList(type.price),
        element('p', 'base-shortage', shortage ? 'Не хватает: ' + shortage : room()), confirm,
        button('К выбору корабля', () => open('shop')));
      return;
    }
    if (mode === 'loot') {
      const loot = progress.fleet().lastClaim;
      heading.textContent = 'Добыча · ' + (loot?.name ?? 'Экспедиция');
      if (loot) {
        content.append(element('p', null, loot.message), resourceList(loot.reward));
        if (loot.intercepted) content.append(element('p', null, 'Успешный перехват: дополнительное золото включено в груз.'));
        if (loot.card) content.append(element('p', null, 'Найдена карта: ' + loot.card.name + (loot.reward.essence ? ' · лишняя копия превращена в эссенцию.' : ' · добавлена в коллекцию.')));
      }
      content.append(button('Готово', () => open('detail', selected)));
      return;
    }
    const ship = progress.fleet().ships.find(({ id }) => id === selected);
    if (!ship) { heading.textContent = 'Корабль недоступен'; return; }
    const type = shipType(ship.type);
    heading.textContent = type.name + ' · ' + ship.id;
    if (mode === 'sale') {
      content.append(element('p', null, `Продать корабль? Возврат ${percent(SPACESHIPS.saleRatio)} вложений:`), resourceList(shipSale(ship)));
      if (ship.flight) content.append(element('p', 'base-shortage', 'Незабранный груз будет утрачен.'));
      const confirm = button('Подтвердить продажу', () => act(() => progress.sellShip(selected), 'closed'), 'button');
      confirm.disabled = busy.active || ship.flight?.remaining > 0;
      content.append(confirm, button('Отмена', () => open('detail', selected)));
      return;
    }
    content.append(picture(ship.type), element('p', null, type.role + ' · ' + type.strength),
      element('strong', null, stateLabel(ship)), statsView(ship),
      element('p', null, `Улучшения: ${shipSteps(ship)}/${type.upgrades}. Двигатели: −1 матч (минимум ${SPACESHIPS.minimumDuration}); трюм: +${percent(SPACESHIPS.cargoPerStep)}; сканеры: +${percent(SPACESHIPS.rarePerStep)}; броня: −${percent(SPACESHIPS.armorPerStep)} риска за шаг.`));
    const upgrades = element('div', 'ship-upgrades');
    for (const [branch, label] of Object.entries(SPACESHIPS.branches)) {
      const block = element('div', 'ship-upgrade');
      const cost = shipUpgradePrice(ship, branch);
      block.append(element('strong', null, `${label} ${ship.upgrades[branch]}/${type.caps[branch]}`));
      if (cost) {
        const upgrade = button('Улучшить: ' + label, () => act(() => progress.upgradeShip(selected, branch, ship.upgrades[branch])));
        upgrade.disabled = busy.active || Boolean(ship.flight) || missing(cost).length > 0;
        const shortage = shortageText(cost);
        upgrade.title = ship.flight ? 'Улучшения доступны в ангаре.' : shortage ? 'Не хватает: ' + shortage : '';
        block.append(resourceList(cost), upgrade);
        if (shortage) block.append(element('p', 'base-shortage', 'Не хватает: ' + shortage));
      } else block.append(element('span', null, type.caps[branch] ? 'Максимум' : 'Нет улучшений у этого типа'));
      upgrades.append(block);
    }
    const actions = element('footer', 'base-card-actions');
    const send = button('Отправить', () => act(() => progress.sendShip(selected)), 'button primary');
    send.disabled = busy.active || Boolean(ship.flight);
    const claim = button('Забрать', () => act(() => progress.claimShip(selected), 'loot'), 'button primary');
    claim.disabled = busy.active || !ship.flight || ship.flight.remaining > 0;
    const sell = button('Продать', () => open('sale', selected));
    sell.disabled = busy.active || ship.flight?.remaining > 0;
    sell.title = ship.flight?.remaining > 0 ? 'Нельзя продать корабль в полёте.' : '';
    actions.append(send, claim, sell);
    content.append(upgrades, actions);
  }

  function update() {
    const fleet = progress.fleet();
    count.textContent = `Корабли ${fleet.ships.length}/${shipCapacity(progress.base().buildings.spaceport?.level)}`;
    const reason = room();
    buy.disabled = busy.active || Boolean(reason);
    buy.title = reason;
    availability.textContent = reason || 'Отправляй корабли в экспедиции. Каждый завершённый матч приближает возвращение.';
    strip.replaceChildren(...fleet.ships.map((ship) => {
      const tile = button(undefined, () => open('detail', ship.id), 'ship-tile');
      tile.dataset.shipId = ship.id;
      tile.classList.toggle('is-ready', ship.flight?.remaining === 0);
      tile.setAttribute('aria-label', `${shipType(ship.type).name} · ${ship.id} · ${stateLabel(ship)}`);
      tile.setAttribute('aria-haspopup', 'dialog');
      tile.append(picture(ship.type), element('strong', null, shipType(ship.type).name), element('span', null, ship.id), element('span', null, stateLabel(ship)));
      return tile;
    }));
    if (dialog.open) renderDialog();
  }
  baseDialog.addEventListener('close', () => { if (!baseDialog.open) dialog.close(); });
  return { update, section, dialog };
}
