import { mountCloudSettings } from './cloud/settings-panel.js';
import { refreshPremiumArt, premiumArtEnabled, setPremiumArtEnabled } from './card-art.js';
import { button, element } from './dom.js';
import { dialogClose } from './resources.js';
import { bindRulesMenu } from './rules.js';
import { createSoundEffects, DEFAULT_VOLUME } from './sound.js';
import { motionDuration } from './turn-playback.js';

export function createSettings(app, onLeave, onReset, difficulty, cloud, testFeedback) {
  const settings = document.querySelector('#settings');
  const refreshCloud = mountCloudSettings(document.querySelector('#account-cloud'), cloud);
  const matchMenu = document.querySelector('#match-menu');
  const rulesButton = document.querySelector('#open-rules');
  const tabs = [...settings.querySelectorAll('.settings-tab')];
  let selectedTab = 'match';
  function activateTab(id, focus = false) {
    selectedTab = id;
    for (const tab of tabs) {
      const active = tab.id === 'settings-tab-' + id;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      document.getElementById(tab.getAttribute('aria-controls')).hidden = !active;
      if (active && focus) tab.focus();
    }
  }
  for (const [index, tab] of tabs.entries()) {
    const id = tab.id.replace('settings-tab-', '');
    tab.addEventListener('click', () => activateTab(id));
    tab.addEventListener('keydown', (event) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const step = event.key === 'ArrowLeft' ? -1 : 1;
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
        : (index + step + tabs.length) % tabs.length;
      activateTab(tabs[next].id.replace('settings-tab-', ''), true);
    });
  }
  const leaveDialog = document.querySelector('#leave-match');
  const resetDialog = document.querySelector('#reset-progress-dialog');
  for (const dialog of [settings, leaveDialog, resetDialog]) {
    dialog.querySelector('.drawer-header').append(dialogClose(dialog));
  }
  const resetStatus = resetDialog.querySelector('#reset-progress-status');
  const resetConfirm = resetDialog.querySelector('#reset-progress-confirm');
  document.querySelector('#reset-progress').addEventListener('click', () => {
    resetStatus.textContent = '';
    resetDialog.showModal();
  });
  const resetCancel = resetDialog.querySelector('#reset-progress-cancel');
  const resetClose = resetDialog.querySelector('.chrome-button');
  resetCancel.addEventListener('click', () => resetDialog.close('cancel'));
  resetDialog.addEventListener('cancel', (event) => {
    if (resetConfirm.disabled) event.preventDefault();
  });
  resetDialog.querySelector('form').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (resetConfirm.disabled) return;
    resetConfirm.disabled = resetCancel.disabled = resetClose.disabled = true;
    try {
      await onReset();
    } catch {
      resetConfirm.disabled = resetCancel.disabled = resetClose.disabled = false;
      resetStatus.textContent = 'Не удалось сбросить прогресс.';
    }
  });

  const fullscreenButton = document.querySelector('#fullscreen');
  const fullscreenStatus = document.querySelector('#fullscreen-status');
  const fullscreenMode = matchMedia('(display-mode: fullscreen)');
  difficulty.bind(document.querySelector('#bot-difficulty'));
  const thoughts = document.querySelector('#bot-thoughts');
  let readPosition;
  const copyStatus = element('p', 'muted');
  copyStatus.setAttribute('role', 'status');
  const copyPosition = button('Скопировать позицию', async () => {
    if (!thoughts.checked || matchMenu.hidden) return;
    try {
      const position = readPosition?.();
      if (!position) {
        copyStatus.textContent = 'Позиция пока недоступна.';
        return;
      }
      await navigator.clipboard.writeText(position);
      copyStatus.textContent = 'Позиция скопирована.';
    } catch {
      copyStatus.textContent = 'Не удалось скопировать позицию.';
    }
  }, 'button');
  copyPosition.hidden = copyStatus.hidden = true;
  const downloadReport = button('Скачать отчёт', () => testFeedback?.download());
  downloadReport.hidden = true;
  document.querySelector('#bot-position-actions').append(copyPosition, copyStatus, downloadReport);
  function syncPositionCopy() {
    copyPosition.hidden = copyStatus.hidden = !thoughts.checked || matchMenu.hidden;
    copyStatus.textContent = '';
  }
  const thoughtsKey = 'gatefall.bot-thoughts';
  try { thoughts.checked = localStorage.getItem(thoughtsKey) === 'on'; } catch {}
  thoughts.addEventListener('change', () => {
    syncPositionCopy();
    try { localStorage.setItem(thoughtsKey, thoughts.checked ? 'on' : 'off'); } catch {}
  });
  const premiumArt = document.querySelector('#premium-card-art');
  premiumArt.checked = premiumArtEnabled();
  premiumArt.addEventListener('change', () => setPremiumArtEnabled(premiumArt.checked));
  bindRulesMenu();
  const speedSetting = document.querySelector('#animation-speed');
  const systemSpeed = speedSetting.querySelector('[value="system"]');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const speedKey = 'gatefall.animation-speed';
  try {
    const saved = localStorage.getItem(speedKey);
    if (saved === 'normal' || saved === 'fast') speedSetting.value = saved;
  } catch {}
  function syncAnimationSpeed() {
    app.dataset.animationSpeed = speedSetting.value;
    const duration = motionDuration(speedSetting.value, reducedMotion.matches);
    app.dataset.reducedMotion = String(duration === 0);
    app.style.setProperty('--motion-base', duration + 'ms');
    systemSpeed.textContent = reducedMotion.matches ? 'По системе (выключены)' : 'По системе (обычная)';
  }

  syncAnimationSpeed();
  speedSetting.addEventListener('change', () => {
    syncAnimationSpeed();
    try { localStorage.setItem(speedKey, speedSetting.value); } catch {}
    refreshPremiumArt(document);
  });
  reducedMotion.addEventListener('change', () => {
    syncAnimationSpeed();
    refreshPremiumArt(document);
  });

  const soundSetting = document.querySelector('#sound-enabled');
  const volumeSetting = document.querySelector('#sound-volume');
  const volumeLabel = document.querySelector('#sound-level');
  const soundTest = document.querySelector('#sound-test');
  const soundKey = 'gatefall.sound-enabled';
  const volumeKey = 'gatefall.sound-volume';
  volumeSetting.value = DEFAULT_VOLUME * 100;
  try {
    soundSetting.checked = localStorage.getItem(soundKey) !== 'off';
    const saved = localStorage.getItem(volumeKey);
    if (saved !== null && Number.isFinite(Number(saved))) volumeSetting.value = saved;
  } catch {}

  const sounds = createSoundEffects(soundSetting.checked, undefined, Number(volumeSetting.value) / 100);
  function syncSoundControls() {
    volumeLabel.value = volumeSetting.value + '%';
    soundTest.disabled = !soundSetting.checked || Number(volumeSetting.value) === 0;
  }
  syncSoundControls();

  soundSetting.addEventListener('change', () => {
    sounds.setEnabled(soundSetting.checked);
    if (soundSetting.checked) sounds.unlock();
    syncSoundControls();
    try { localStorage.setItem(soundKey, soundSetting.checked ? 'on' : 'off'); } catch {}
  });
  volumeSetting.addEventListener('input', () => {
    sounds.setVolume(Number(volumeSetting.value) / 100);
    syncSoundControls();
    try { localStorage.setItem(volumeKey, volumeSetting.value); } catch {}
  });
  soundTest.addEventListener('click', sounds.testSound);
  for (const type of ['pointerdown', 'pointerup', 'keydown']) {
    document.addEventListener(type, sounds.unlock, { capture: true, passive: true });
  }

  function syncFullscreen() {
    const installedFullscreen = fullscreenMode.matches && !document.fullscreenElement;
    fullscreenButton.hidden = installedFullscreen;
    fullscreenButton.disabled = !document.fullscreenEnabled;
    fullscreenButton.textContent = document.fullscreenElement ? 'Выйти из полного экрана' : 'На весь экран';
  }

  function showSettings() {
    matchMenu.hidden = !app.classList.contains('in-match');
    downloadReport.hidden = matchMenu.hidden || !testFeedback?.enabled();
    syncPositionCopy();
    fullscreenStatus.textContent = document.fullscreenEnabled || fullscreenMode.matches
      ? '' : 'Браузер не поддерживает полноэкранный режим. Попробуй установить игру через меню браузера.';
    syncFullscreen();
    const partyEmpty = matchMenu.hidden && rulesButton.hidden && fullscreenButton.hidden;
    activateTab(partyEmpty && selectedTab === 'match' ? 'bot' : selectedTab);
    refreshCloud();
    settings.showModal();
  }

  fullscreenButton.addEventListener('click', async () => {
    fullscreenStatus.textContent = '';
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        settings.close();
        await document.documentElement.requestFullscreen();
        if (matchMedia('(pointer: coarse)').matches) {
          await window.screen.orientation?.lock?.('landscape').catch(() => {});
        }
      }
    } catch (error) {
      console.warn('Fullscreen request failed', error);
      fullscreenStatus.textContent = 'Не удалось переключить полноэкранный режим.';
      if (!settings.open) settings.showModal();
    }
  });
  document.addEventListener('fullscreenchange', syncFullscreen);
  fullscreenMode.addEventListener('change', syncFullscreen);
  document.querySelector('#start-settings').addEventListener('click', showSettings);
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.target?.isContentEditable ||
        event.target?.closest?.('input, textarea, select, [contenteditable]')) return;
    const nestedDialog = [...document.querySelectorAll('dialog[open]')].reverse()
      .find((dialog) => dialog !== settings);
    event.preventDefault();
    if (nestedDialog) {
      if (nestedDialog.dispatchEvent(new Event('cancel', { cancelable: true }))) nestedDialog.close('cancel');
    } else if (settings.open) {
      settings.close('cancel');
    } else {
      showSettings();
    }
  });

  function confirmLeave(surrender = false) {
    leaveDialog.querySelector('#leave-title').textContent = surrender ? 'Сдаться?' : 'Начать новую партию?';
    const confirm = leaveDialog.querySelector('#leave-confirm');
    confirm.textContent = surrender ? 'Сдаться' : 'Новая партия';
    confirm.value = surrender ? 'surrender' : 'leave';
    confirm.classList.toggle('destructive', surrender);
    leaveDialog.returnValue = '';
    leaveDialog.showModal();
  }

  document.getElementById('new-game').addEventListener('click', () => confirmLeave());
  document.getElementById('surrender').addEventListener('click', () => confirmLeave(true));
  leaveDialog.addEventListener('close', () => {
    if (leaveDialog.returnValue === 'leave' || leaveDialog.returnValue === 'surrender') {
      onLeave(leaveDialog.returnValue === 'surrender');
    }
  });

  return {
    showSettings, confirmLeave,
    close: () => settings.close(),
    motion: () => motionDuration(speedSetting.value, reducedMotion.matches),
    playSound: sounds.play,
    difficulty: difficulty.read,
    showBotThoughts: () => thoughts.checked,
    bindPositionCopy: (read) => { readPosition = read; },
  };
}
