import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';
import { TestNode } from '../helpers/test-node.js';

const voidTags = new Set(['img', 'input', 'link', 'meta']);

class SettingsNode extends TestNode {
  get ownerDocument() { return document; }
  get parentNode() { return this.parent; }

  append(...nodes) {
    super.append(...nodes.map((node) => {
      if (typeof node !== 'string') {
        node.remove();
        return node;
      }
      const text = new SettingsNode('#text');
      text.textContent = node;
      return text;
    }));
  }

  remove() {
    if (!this.parent) return;
    const siblings = this.parent.children;
    siblings.splice(siblings.indexOf(this), 1);
    this.parent = undefined;
  }

  after(node) {
    const { parent } = this;
    node.remove();
    node.parent = parent;
    parent.children.splice(parent.children.indexOf(this) + 1, 0, node);
  }

  close() {
    super.close();
    this.dispatchEvent(new Event('close'));
  }

  matches(selector) {
    const attribute = selector.match(/^\[([\w-]+)="([^"]*)"\]$/);
    if (attribute) return this.getAttribute(attribute[1]) === attribute[2];
    const open = selector.match(/^([\w-]+)\[open\]$/);
    if (open) return this.tagName === open[1].toUpperCase() && Boolean(this.open);
    return super.matches(selector);
  }

  // The page shell uses balanced tags, double-quoted attributes and void elements.
  set innerHTML(markup) {
    this.replaceChildren();
    const stack = [this];
    for (const [, closing, tag, attributes, content] of markup.matchAll(/<(\/)?([\w-]+)([^>]*)>|([^<]+)/g)) {
      if (!tag) {
        if (content.trim()) stack.at(-1).textContent = content.trim();
      } else if (closing) {
        assert.equal(stack.pop().tag, tag);
      } else {
        const node = new SettingsNode(tag);
        for (const [, key, value] of attributes.matchAll(/([\w-]+)(?:="([^"]*)")?/g)) {
          node.setAttribute(key, value ?? '');
          if (key === 'class') node.className = value;
          if (['id', 'value'].includes(key)) node[key] = value;
        }
        stack.at(-1).append(node);
        if (!voidTags.has(tag) && !attributes.endsWith('/')) stack.push(node);
      }
    }
    assert.equal(stack.length, 1);
  }
}

async function startup(t, name) {
  const markup = readFileSync(new URL('../../docs/index.html', import.meta.url), 'utf8');
  const body = new SettingsNode('body');
  body.innerHTML = markup.split('<body>')[1].split('</body>')[0];
  const document = Object.assign(new EventTarget(), {
    body, documentElement: new SettingsNode('html'),
    createElement: (tag) => new SettingsNode(tag),
    createElementNS: (_namespace, tag) => new SettingsNode(tag),
    querySelector: (selector) => body.querySelector(selector),
    querySelectorAll: (selector) => body.querySelectorAll(selector),
    getElementById: (id) => body.querySelector('#' + id),
  });
  const data = new Map();
  const localStorage = {
    get length() { return data.size; },
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value)),
  };
  const matchMedia = () => Object.assign(new EventTarget(), { matches: false });
  const window = Object.assign(new EventTarget(), {
    localStorage, matchMedia,
    location: new URL('https://example.test/gatefall/'),
    scrollTo() {},
    history: {
      replaceState(state) { this.state = state; },
      pushState(state) { this.state = state; },
    },
  });
  const globals = { document, window, localStorage, matchMedia };
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true });
  }
  t.after(() => {
    window.dispatchEvent(new Event('pagehide'));
    for (const key of Object.keys(globals)) delete globalThis[key];
  });
  await import('../../docs/app.js?settings-' + name);
  await setImmediate();
  return { document };
}

function click(node) {
  node.dispatchEvent(new Event('click'));
}

function key(node, value) {
  const event = new Event('keydown', { cancelable: true });
  event.key = value;
  node.dispatchEvent(event);
  return event;
}

function selectedTab(settings) {
  return settings.querySelectorAll('.settings-tab').find((tab) => tab.getAttribute('aria-selected') === 'true');
}

test('settings has four accessible tabs with the expected controls, arrow navigation and session memory', async (t) => {
  const { document } = await startup(t, 'tabs');
  const settings = document.querySelector('#settings');
  click(document.querySelector('#start-settings'));
  const tablist = settings.querySelector('.settings-tabs');
  assert.equal(tablist.getAttribute('role'), 'tablist');
  const tabs = settings.querySelectorAll('.settings-tab');
  assert.deepEqual(tabs.map((tab) => tab.textContent), ['Партия', 'Бот', 'Звук и вид', 'Аккаунт']);
  assert.ok(tabs.every((tab) => tab.getAttribute('role') === 'tab'));
  assert.equal(selectedTab(settings).textContent, 'Партия');

  const controls = {
    match: ['new-game', 'surrender', 'open-rules', 'fullscreen'],
    bot: ['bot-difficulty', 'bot-thoughts', 'bot-position-actions'],
    appearance: ['animation-speed', 'premium-card-art', 'sound-enabled', 'sound-volume', 'sound-test'],
    account: ['account-cloud', 'reset-progress'],
  };
  for (const [id, ids] of Object.entries(controls)) {
    const panel = settings.querySelector('#settings-panel-' + id);
    assert.equal(panel.getAttribute('role'), 'tabpanel');
    assert.equal(panel.getAttribute('aria-labelledby'), 'settings-tab-' + id);
    for (const controlId of ids) assert.ok(panel.querySelector('#' + controlId), id + ' contains ' + controlId);
  }
  const botButtons = settings.querySelector('#settings-panel-bot').querySelectorAll('button');
  assert.ok(botButtons.some((button) => button.textContent === 'Скопировать позицию'));
  const account = settings.querySelector('#settings-panel-account');
  assert.ok(account.querySelector('.cloud-settings'));
  const accountButtons = account.querySelectorAll('button').map((button) => button.textContent);
  assert.ok(accountButtons.includes('Синхронизировать сейчас'));
  assert.ok(accountButtons.includes('Выйти'));
  assert.ok(accountButtons.includes('Экспорт прогресса'));
  assert.ok(accountButtons.includes('Импорт прогресса'));
  assert.equal(account.children.at(-1).id, 'reset-progress');
  assert.ok(account.children.at(-2).classList.contains('settings-danger-divider'));

  click(tabs[1]);
  assert.equal(selectedTab(settings).textContent, 'Бот');
  assert.equal(settings.querySelector('#settings-panel-match').hidden, true);
  assert.equal(settings.querySelector('#settings-panel-bot').hidden, false);
  assert.equal(tabs[0].tabIndex, -1);
  assert.equal(tabs[1].tabIndex, 0);
  key(tabs[1], 'ArrowRight');
  assert.equal(selectedTab(settings).textContent, 'Звук и вид');
  key(tabs[2], 'ArrowLeft');
  assert.equal(selectedTab(settings).textContent, 'Бот');
  click(tabs[3]);
  settings.close();
  click(document.querySelector('#start-settings'));
  assert.equal(selectedTab(settings).textContent, 'Аккаунт');
});

test('Escape opens and closes settings', async (t) => {
  const { document } = await startup(t, 'escape-toggle');
  const settings = document.querySelector('#settings');
  assert.equal(Boolean(settings.open), false);
  assert.equal(key(document, 'Escape').defaultPrevented, true);
  assert.equal(settings.open, true);
  assert.equal(key(document, 'Escape').defaultPrevented, true);
  assert.equal(settings.open, false);
});

test('Escape closes only the dialog above settings first', async (t) => {
  const { document } = await startup(t, 'escape-nested-dialog');
  const settings = document.querySelector('#settings');
  const rules = document.querySelector('#rules-dialog');
  key(document, 'Escape');
  click(document.querySelector('#open-rules'));
  assert.equal(settings.open, true);
  assert.equal(rules.open, true);
  key(document, 'Escape');
  assert.equal(rules.open, false);
  assert.equal(settings.open, true);
  key(document, 'Escape');
  assert.equal(settings.open, false);
});
