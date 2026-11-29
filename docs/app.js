import { createTestMatchReport } from './ui/test-match-report.js';
import { createTestMatchFeedback, downloadTestReport } from './ui/test-match-feedback.js';
import { emit } from './ui/app-events.js';
import { createAppHistory } from './ui/app-history.js';
import { createAppTimers } from './ui/app-timers.js';
import { keepCardVideos, resumeCardVideos } from './ui/card-art.js';
import { deckEditor, deckHomeScreen, deckListScreen, factionPicker } from './ui/deck-builder.js';
import { createDeckStorage, DECK_STORAGE_KEY, newDeckId, PRIMARY_DECK_KEY, RECENT_DECKS_KEY } from './ui/deck-storage.js';
import { QUICK_MATCH_KEY } from './ui/quick-match-panel.js';
import { bindCardPlacement } from './ui/card-placement.js';
import { placementSide } from './game/engine/board.js';
import { FACTIONS } from './game/cards/cards.js';
import { inspectDeck, STARTER_DECKS } from './game/cards/decks.js';
import { button, element, iconButton } from './ui/dom.js';
import { preview, showCard } from './ui/cards.js';
import { createBattlefield } from './ui/field.js';
import { mulliganScreen, updatePlacementSelection } from './ui/hand.js';
import { createMatchSession } from './ui/match-session.js';
import { createMatchTurn } from './ui/match-turn.js';
import { createMatchMenu } from './ui/menu.js';
import { finishedScreen, leaderScreen } from './ui/screens.js';
import { BOT_DIFFICULTY_KEY, createBotDifficulty } from './ui/bot-difficulty.js';
import { createSettings } from './ui/settings.js';
import { createAppCloud } from './ui/cloud/app-cloud.js';

import { createFactionStats, FACTION_STATS_KEY } from './ui/stats.js';
import { createRewardProgress, REWARD_STORAGE_KEY } from './game/meta/rewards.js';
import { createBoosterOpening, createBoosterShop, economyDialog } from './ui/booster-screens.js';
import { createResourceBar, prepareLazySection, sectionDialog, showEssenceGain } from './ui/resources.js';
import { bindTargeting, updatePendingAim } from './ui/targeting.js';
import { BATTLEFIELD_STORAGE_KEY, CARD_BACK_STORAGE_KEY, createBattlefieldPreferences, createCardBackPreferences, createFramePreferences, decorationsScreen, FRAME_STORAGE_KEY } from './ui/decorations.js';
import { useCardBacks } from './ui/card-back.js';
import { rankScreen } from './ui/rank-screen.js';
import { leagueScreen, LEAGUE_OVERVIEW_QUERY } from './ui/league-screen.js';
import { resetProgress } from './game/meta/reset-progress.js';
import { createRewardReveal, enqueueReward } from './ui/reward-reveal.js';

const app = document.querySelector('#app');
const screen = document.querySelector('#screen');
const leagueOverview = window.matchMedia(LEAGUE_OVERVIEW_QUERY);
leagueOverview.addEventListener('change', () => emit('league-layout-change'));
const phaseLabel = document.querySelector('#phase');
const turnNotice = document.querySelector('#match-notice');
const coinNotice = document.querySelector('#coin-notice');
const roundNotice = document.querySelector('#round-notice');
const noticeTimers = new Map();
const announcement = document.querySelector('#announcement');
let menuView = 'decks';
let selectedFaction;
let editedDeck;
const editNotices = new Map();
let screenEvents;
let renderFailed = false;
let selectedCardId;
let reloadOnMatchExit = false;
let turns;
const aim = bindTargeting(screen, () => turns?.cancelTargeting());
let localStorage;
try { localStorage = window.localStorage; } catch {}
const cloud = createAppCloud(localStorage, () => Boolean(turns?.match));
const { storage, backgroundStorage } = cloud;
const testReport = createTestMatchReport({ storage: localStorage, buildVersion: new URL(import.meta.url).searchParams.get('gf') });
const testFeedback = createTestMatchFeedback(testReport);
const deckStore = createDeckStorage(storage);
const framePreferences = createFramePreferences(storage, document.documentElement);
// Reward Book cosmetics ask for unlocks on every card-back render; reading progress parses the whole save,
// so keep the unlocked set cached and refresh it when progress changes (synced below once progress exists).
let bookUnlocked = new Set();
const rewardUnlocked = (nodeId) => bookUnlocked.has(nodeId);
const battlefieldPreferences = createBattlefieldPreferences(storage, document.documentElement, rewardUnlocked);
const stats = createFactionStats(Object.keys(FACTIONS), storage);
const botDifficulty = createBotDifficulty(storage);
const settings = createSettings(app, (surrender) => session.leave(surrender), async () => {
  const overwrite = Boolean(cloud.auth.session()) &&
    window.confirm('Перезаписать облачную копию после сброса прогресса?');
  await cloud.sync.reset(() => resetProgress(localStorage, navigator.locks), overwrite);
  window.location.reload();
}, botDifficulty, cloud, testFeedback);
turns = createMatchTurn({
  app, screen, settings, aim, notices: { turnNotice, coinNotice, roundNotice }, announcement,
  showNotice, hideNotice, render, testReport,
  difficulty: () => session.difficulty(),
  battlefieldStyle: battlefieldPreferences.current,
  onCancelTargeting: () => session.cancelDialogue(),
  recordJournal: (...args) => session.recordJournal(...args),
  onMatchChanged: (...args) => session.onMatchChanged(...args),
});
const progress = createRewardProgress(storage, navigator.locks, { enqueueReward });
const cardBackPreferences = createCardBackPreferences(storage, rewardUnlocked);
function syncBookUnlocks() {
  bookUnlocked = progress.get().unlocked;
  battlefieldPreferences.refresh();
  cardBackPreferences.refresh();
}
syncBookUnlocks();
progress.subscribe(syncBookUnlocks);
useCardBacks(cardBackPreferences.art);
const menu = createMatchMenu(() => turns.match, () => settings.showBotThoughts(), testFeedback);
const { drawer } = menu;
const session = createMatchSession({
  app, screen, turns, progress, stats, deckStore, settings, testReport, dialogs: [drawer, preview],
  waitForRewards: () => rewardReveal.whenIdle(),
  announcement, notices: { turnNotice, coinNotice, roundNotice }, showNotice, hideNotice, render,
  onStart() {
    selectedFaction = undefined;
    editedDeck = undefined;
    menuView = 'decks';
    navigation.navigate('match');
  },
  onLeave(view, historyEntry) {
    if (historyEntry) restoreMenuState(historyEntry);
    else {
      menuView = view;
      navigation.replace(view);
    }
    if (reloadOnMatchExit) window.location.reload();
    else void cloud.sync.run();
  },
});
const navigation = createAppHistory({
  window, document,
  inMatch: () => turns.match?.phase === 'playing' || turns.match?.phase === 'mulligan',
  confirmLeave: settings.confirmLeave,
  showMenu(entry) {
    if (entry.screen === 'match') return Boolean(turns.match);
    if (turns.match?.phase === 'finished') {
      const canLeave = session.canLeaveResult();
      void session.leave(false, entry);
      return canLeave;
    }
    restoreMenuState(entry);
    showMenuScreen(menuView);
  },
});
const rewardReveal = createRewardReveal({
  motion: settings.motion,
  canShow: session.canShowRewards,
  showEssence: showEssenceGain,
});
const base = sectionDialog('base-screen', 'База', 'base-screen');
const prepareBase = prepareLazySection(base.dialog, base.shell, async () => {
  const { mountBaseScreen } = await import('./ui/base-screen.js');
  return () => mountBaseScreen(progress, base);
});
function openBase() {
  if (base.dialog.open) return;
  base.dialog.showModal();
  prepareBase();
}

const rewardBook = sectionDialog('reward-book', 'Книга наград');
const prepareRewardBook = prepareLazySection(rewardBook.dialog, rewardBook.shell, async () => {
  const { mountRewardBook } = await import('./ui/reward-book.js');
  return () => mountRewardBook(progress, rewardBook);
});

const catalog = economyDialog('card-collection', 'Все карты');
const catalogHeader = element('div', 'faction-section-header');
catalogHeader.append(catalog.dialog.querySelector('.section-back'));
catalog.body.prepend(catalogHeader);
catalog.dialog.addEventListener('toggle', () => {
  app.classList.toggle('is-catalog', catalog.dialog.open);
  if (catalog.dialog.open) resumeCardVideos(catalog.body);
});
const prepareCatalog = prepareLazySection(catalog.dialog, catalog.body, async () => {
  const { catalogScreen } = await import('./ui/catalog-screen.js');
  return () => {
    const { panel, refresh } = catalogScreen(progress, () => catalog.dialog.open, catalogHeader);
    catalog.body.append(panel);
    return refresh;
  };
});
const { show: openResources, setHome: setResourceHome } = createResourceBar(app.querySelector('.masthead'), document.querySelector('#start-settings'), progress, {
  keys: { ...rewardBook, prepare: prepareRewardBook },
  gold: createBoosterShop(progress, () => openResources('packCount')),
  essence: { ...catalog, header: catalogHeader, prepare: prepareCatalog },
  packCount: createBoosterOpening(progress, () => openResources('gold')),
});
progress.subscribe(() => emit('collection-change'));
const reloadKeys = new Set([REWARD_STORAGE_KEY, DECK_STORAGE_KEY, RECENT_DECKS_KEY, FACTION_STATS_KEY]);
window.addEventListener('storage', (event) => {
  if (event.storageArea !== localStorage) return;
  if (event.key === BOT_DIFFICULTY_KEY) botDifficulty.refresh();
  const decorationKeys = [FRAME_STORAGE_KEY, BATTLEFIELD_STORAGE_KEY, CARD_BACK_STORAGE_KEY];
  if (decorationKeys.includes(event.key) || event.key === null) {
    if (event.key === CARD_BACK_STORAGE_KEY || event.key === null) cardBackPreferences.refresh();
    if (event.key !== BATTLEFIELD_STORAGE_KEY) framePreferences.refresh();
    if (event.key !== FRAME_STORAGE_KEY) battlefieldPreferences.refresh();
    emit('decorations-change');
  }
  if (decorationKeys.includes(event.key)) return;
  if (event.key === null || (reloadKeys.has(event.key) && event.newValue === null)) {
    if (turns.match) reloadOnMatchExit = true;
    else window.location.reload();
  } else if (event.key === REWARD_STORAGE_KEY) {
    progress.refresh();
  } else if (event.key === DECK_STORAGE_KEY) {
    deckStore.refresh();
    if (!turns.match && menuView === 'all-decks') render();
    else emit('collection-change');
  } else if (event.key === PRIMARY_DECK_KEY) {
    if (!turns.match && ['all-decks', 'league'].includes(menuView)) render();
    else emit('collection-change');
  }
});
const checkpointProgress = createRewardProgress(backgroundStorage, navigator.locks, { enqueueReward });
checkpointProgress.subscribe(progress.refresh);
const timers = createAppTimers(progress, () => emit('league-tick'), checkpointProgress);
let pageActive = true;
window.addEventListener('pagehide', () => {
  pageActive = false;
  timers.stop();
});
window.addEventListener('pageshow', (event) => {
  if (!event.persisted) return;
  pageActive = true;
  updateCheckpoints();
});

const { humanCanAct, playHuman, updateMatch } = turns;
const hand = {
  getMatch: () => turns.match,
  setMatch: turns.setMatch,
  updateMatch, setMulliganField: session.setMulliganField, settingsButton, motion: () => settings.motion(),
  mulliganDeal: session.mulliganDeal, testFeedback,
};
const battlefield = createBattlefield({
  getMatch: () => turns.match,
  getLeagueOpponent: () => session.leagueOpponent,
  getLeagueSpeech: () => session.leagueSpeech,
  isReplaying: () => turns.replaying,
  getSelectedCardId: () => selectedCardId,
  isMulliganFieldVisible: () => session.mulliganFieldVisible,
  setMulliganField: session.setMulliganField, playHuman, humanCanAct, placeSelected, settingsButton,
  canCancel: turns.canCancelTargeting,
  cancelTargeting: turns.cancelTargeting,
  getTargetAction: () => turns.targetAction,
  choiceLocked: () => turns.confirmingTarget,
  showDrawer: menu.showDrawer, testFeedback,
  selectCard: (id) => {
    selectedCardId = selectedCardId === id ? undefined : id;
    updatePlacementSelection(screen, turns.match, selectedCardId);
  },
  mulliganScreen: () => mulliganScreen(hand),
});

for (const surface of [screen, drawer, preview]) {
  surface.addEventListener('contextmenu', (event) => {
    if (surface !== screen || app.classList.contains('in-match')) event.preventDefault();
  });
}

const cancelPlacement = bindCardPlacement(screen, (cardId, row, position) => {
  playHuman({ type: 'play', cardId, row, position });
}, (node) => {
  const card = turns.match?.players.human.hand.find(({ id }) => id === node.dataset.cardId);
  if (card && !turns.replaying) showCard(card);
});

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !selectedCardId || !humanCanAct() || document.querySelector('dialog[open]')) return;
  event.preventDefault();
  selectedCardId = undefined;
  updatePlacementSelection(screen, turns.match);
}, true);

function settingsButton() {
  return iconButton('⚙', 'Настройки', settings.showSettings, 'field-settings');
}

function hideNotice(notice) {
  clearTimeout(noticeTimers.get(notice));
  noticeTimers.delete(notice);
  notice.hidden = true;
  notice.textContent = '';
}

function showNotice(notice, text, duration) {
  hideNotice(notice);
  notice.hidden = false;
  notice.textContent = text;
  if (duration !== undefined) noticeTimers.set(notice, setTimeout(() => hideNotice(notice), duration));
}

function goTo(view) {
  const data = view === 'leader' ? { faction: selectedFaction }
    : view === 'edit' ? { deckId: editedDeck.id } : undefined;
  navigation.navigate(view, data);
  showMenuScreen(view);
}

function showMenuScreen(view) {
  menuView = view;
  render();
  window.scrollTo(0, 0);
  screen.querySelector('.section-back, h2')?.focus({ preventScroll: true });
}

function restoreMenuState({ screen: view, data }) {
  screenEvents?.abort();
  selectedFaction = data?.faction;
  editedDeck = view === 'edit' ? deckStore.get(data?.deckId) : undefined;
  menuView = view === 'edit' && !editedDeck ? 'all-decks' : view;
  if (menuView !== view) navigation.replace(menuView);
}

function editDeck(deck, notice = '') {
  deckStore.stageDraft(deck);
  editedDeck = deckStore.get(deck.id);
  editNotices.set(deck.id, notice);
  goTo('edit');
}

function makeDeck(factionId, leaderId, source) {
  const id = newDeckId();
  const { owned } = progress.inventory();
  const cardIds = [];
  for (const cardId of source?.cardIds ?? []) {
    if (!owned[cardId]) continue;
    owned[cardId] -= 1;
    cardIds.push(cardId);
  }
  const skipped = source ? source.cardIds.length - cardIds.length : 0;
  editDeck({
    id, name: source ? source.name + ' (копия)' : FACTIONS[factionId].name,
    factionId, leaderId, cardIds,
  }, skipped ? `В копию вошли доступные карты. Пропущено копий · ${skipped}.` : '');
}

function openDeckEditor(deck) {
  if (deck.id.startsWith('preset-')) makeDeck(deck.factionId, deck.leaderId, deck);
  else editDeck(deck);
}

function setPrimaryDeck(deck) {
  if (!deckStore.setPrimary(deck.id, progress.inventory().owned)) return;
  try {
    const selected = JSON.parse(storage?.getItem(QUICK_MATCH_KEY)) ?? {};
    storage?.setItem(QUICK_MATCH_KEY, JSON.stringify({ ...selected, player: deck.id }));
  } catch {
    try { storage?.setItem(QUICK_MATCH_KEY, JSON.stringify({ player: deck.id })); } catch {}
  }
  render({ deckListNotice: `Основная колода: ${deck.name}.` });
}

function deleteDeck(deck) {
  return deckStore.remove(deck.id);
}

function placeSelected(row, side) {
  if (!selectedCardId || !humanCanAct()) return;
  const { match } = turns;
  const card = match.players.human.hand.find(({ id }) => id === selectedCardId);
  if (!card || placementSide('human', card) !== side) return;
  playHuman({ type: 'play', cardId: selectedCardId, row, position: match.players[side].board[row].length });
}

function render(options) {
  if (renderFailed) return;
  try {
    renderScreen(options);
    return;
  } catch (error) {
    console.error('Render failed', error);
  }
  try {
    renderScreen(options);
  } catch (error) {
    console.error('Render retry failed', error);
    renderFailed = true;
    screenEvents?.abort();
    const panel = element('section', 'panel');
    const heading = element('h2', null, 'Что-то пошло не так');
    heading.setAttribute('role', 'alert');
    panel.append(heading, button('В меню', () => {
      navigation.replace('decks');
      window.location.reload();
    }));
    screen.replaceChildren(panel);
    setResourceHome();
  }
}

function renderScreen({ deckListNotice } = {}) {
  screenEvents?.abort();
  screenEvents = new AbortController();
  const { signal } = screenEvents;
  const { match, replaying, targetAction } = turns;
  const leagueMatch = session.leagueOpponent;
  cancelPlacement();
  screen.classList.toggle('is-replaying', replaying);
  selectedCardId = undefined;
  app.classList.toggle('in-match', match?.phase === 'mulligan' || match?.phase === 'playing');
  app.classList.toggle('in-league-match', Boolean(leagueMatch));
  document.querySelector('#bot-difficulty').disabled = Boolean(leagueMatch);
  document.querySelector('#leave-description').textContent = leagueMatch
    ? 'Матч закончится поражением. Ты вернёшься к таблице лиги.'
    : 'Текущий матч закончится. Ты вернёшься к выбору колоды.';
  let content;
  if (match?.phase === 'mulligan' || match?.phase === 'playing') content = battlefield();
  else if (match?.phase === 'finished') {
    const settlement = session.describeResult(match);
    content = finishedScreen(match, phaseLabel, session.replay, session.leave,
      settings.showBotThoughts(), session.canReplay, Boolean(leagueMatch), settlement, signal, testFeedback);
  } else {
    const back = () => navigation.backTo('all-decks');
    switch (menuView) {
      case 'faction': content = factionPicker(phaseLabel, (id) => {
        selectedFaction = id;
        goTo('leader');
      }, back); break;
      case 'leader': content = leaderScreen(phaseLabel, selectedFaction, makeDeck, () => navigation.backTo('faction')); break;
      case 'edit': {
        const notice = editNotices.get(editedDeck.id);
        editNotices.delete(editedDeck.id);
        content = deckEditor(phaseLabel, editedDeck, {
          back, notice, signal, inventory: progress.inventory, save: deckStore.save, play: session.start,
        });
        break;
      }
      case 'all-decks': content = deckListScreen(phaseLabel, deckStore.list(), stats, {
        back: () => navigation.backTo('decks'), create: () => goTo('faction'), edit: openDeckEditor,
        copy: (deck) => makeDeck(deck.factionId, deck.leaderId, deck),
        primary: deckStore.primary,
        setPrimary: setPrimaryDeck,
        refresh: render,
        remove: (deck) => {
          if (deleteDeck(deck)) render({ deckListNotice: `Колода «${deck.name}» удалена.` });
        },
        importJson: deckStore.importJson,
        notice: deckListNotice,
        onImported({ deck, decks, missing, saved }) {
          if (decks) {
            const incomplete = decks.filter((entry) => entry.missing.length > 0).length;
            const notice = `Импортировано колод: ${decks.length}.` +
              (incomplete ? ` Не хватает карт в колодах: ${incomplete}.` : '') +
              (saved ? '' : ' Браузер не сохранил данные после закрытия страницы.');
            render({ deckListNotice: notice });
            return;
          }
          const status = saved ? 'Колода импортирована.' : 'Колода импортирована до закрытия страницы. Браузер не сохранил данные.';
          const details = missing.map(({ name, count }) => name + ' ×' + count);
          editDeck(deck, details.length ? status + ' Не хватает карт: ' + details.join(', ') + '.' : status);
        },
      }, progress.inventory, signal); break;
      case 'decorations': content = decorationsScreen(phaseLabel, framePreferences, battlefieldPreferences, () => navigation.backTo('decks'), signal, { cardBacks: cardBackPreferences }); break;
      case 'ranks': content = rankScreen(phaseLabel, progress, () => navigation.backTo('decks'), signal); break;
      case 'league': content = leagueScreen(phaseLabel, {
        back: () => navigation.backTo('decks'),
        overview: () => leagueOverview.matches,
        read: progress.league,
        checkpoint: progress.checkpointLeague,
        decks: () => {
          const { owned } = progress.inventory();
          const decks = [...STARTER_DECKS, ...deckStore.list()].filter((deck) => inspectDeck(deck, owned).valid);
          const primary = deckStore.primary(owned);
          return primary
            ? [primary, ...decks.filter(({ id }) => id !== primary.id)]
            : decks;
        },
        gold: () => progress.inventory().gold,
        play: session.startLeague,
        concede: (id) => progress.settleLeagueMatch(id, 'loss', -2),
      }, signal); break;
      default: content = deckHomeScreen(phaseLabel, {
        base: openBase, league: () => goTo('league'), ranks: () => goTo('ranks'),
        catalog: () => openResources('essence'), decorations: () => goTo('decorations'), all: () => goTo('all-decks'),
      }, progress, { deckStore, inventory: progress.inventory, storage, difficulty: botDifficulty, play: session.startQuick, testReport, downloadReport: downloadTestReport }, signal);
    }
  }
  app.classList.toggle('is-deck-home', content.classList.contains('deck-home'));
  app.classList.toggle('is-catalog', catalog.dialog.open || content.classList.contains('card-catalog'));
  app.classList.toggle('is-all-decks', content.classList.contains('all-decks'));
  if (app.classList.contains('in-match')) keepCardVideos(screen, content);
  screen.replaceChildren(content);
  setResourceHome(content.querySelector('.faction-section-header') ?? undefined);
  if (app.classList.contains('in-match')) resumeCardVideos(content);
  rewardReveal.refresh();
  menu.refresh(match, replaying);
  updatePendingAim(screen, aim, replaying ? null : match, targetAction);
}

render();
window.gatefallBootReady?.();

function updateCheckpoints() {
  if (pageActive && cloud.sync.ready()) timers.start();
  else timers.stop();
}

cloud.sync.subscribe(updateCheckpoints);
void cloud.start().then(updateCheckpoints);
