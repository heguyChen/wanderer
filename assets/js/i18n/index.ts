import common from './zh-CN/common.json';
import pages from './zh-CN/pages.json';
import map from './zh-CN/map.json';
import extra from './zh-CN/extra.json';
import liveExtra from './zh-CN/live-extra.json';

type Locale = 'zh' | 'en';

const STORAGE_KEY = 'wanderer-locale';
const TRANSLATABLE_ATTRS = ['placeholder', 'title', 'aria-label', 'aria-placeholder', 'alt', 'data-tip'];
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'CODE', 'PRE', 'SVG', 'CANVAS', 'IFRAME']);
const SKIP_SELECTOR = '[data-no-i18n],[translate="no"],.notranslate,.ql-editor,.cm-editor,.cm-content';
const DICT: Record<string, string> = {
  ...(common as Record<string, string>),
  ...(pages as Record<string, string>),
  ...(map as Record<string, string>),
  ...(extra as Record<string, string>),
  ...(liveExtra as Record<string, string>),
};

interface PatternRule {
  re: RegExp;
  replace: (m: RegExpMatchArray) => string;
}

const PATTERNS: PatternRule[] = [
  {
    re: /^Successfully copied to clipboard - \[(\d+)\] systems and \[(\d+)\] connections$/,
    replace: m => `已成功复制到剪贴板 - [${m[1]}] 个星系和 [${m[2]}] 个连接`,
  },
  {
    re: /^Successfully copied (\d+) (signatures?)$/,
    replace: m => `已成功复制 ${m[1]} 个签名`,
  },
  {
    re: /^Saved (\d+) systems, (\d+) connections, (\d+) signatures\.$/,
    replace: m => `已保存 ${m[1]} 个星系、${m[2]} 个连接、${m[3]} 个签名。`,
  },
  {
    re: /^Added (\d+) systems, (\d+) connections, (\d+) signatures\.$/,
    replace: m => `已添加 ${m[1]} 个星系、${m[2]} 个连接、${m[3]} 个签名。`,
  },
  {
    re: /^(.+) was successfully deleted\.$/,
    replace: m => `${m[1]} 已成功删除。`,
  },
  {
    re: /^(\d+) Hours$/,
    replace: m => `${m[1]} 小时`,
  },
  {
    re: /^Failed to create map: (.+)$/,
    replace: m => `创建地图失败：${m[1]}`,
  },
];

interface TextRecord {
  source: string;
  applied: string | null;
}

interface AttrRecord {
  source: string;
  applied: string | null;
}

const textState = new WeakMap<Text, TextRecord>();
const attrState = new WeakMap<Element, Map<string, AttrRecord>>();

let currentLocale: Locale = detectLocale();
let started = false;

function detectLocale(): Locale {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'zh' || saved === 'en') return saved;
  } catch {
    // localStorage may be unavailable (private mode etc.)
  }

  const langs =
    navigator.languages && navigator.languages.length > 0 ? navigator.languages : [navigator.language];
  const first = langs.find(l => typeof l === 'string' && l.length > 0);
  if (first && first.toLowerCase().startsWith('zh')) return 'zh';
  return 'en';
}

function normalizeKey(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

function lookup(raw: string): string | null {
  if (!raw || !/[A-Za-z]/.test(raw)) return null;
  const key = normalizeKey(raw);
  const value = DICT[key];
  if (value && value !== key) return value;
  for (const rule of PATTERNS) {
    const match = key.match(rule.re);
    if (match) return rule.replace(match);
  }
  return null;
}

function isExcluded(node: Node): boolean {
  const el = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
  if (!el) return true;
  if (el.closest('.wanderer-lang-select')) return true;
  if (el.closest(SKIP_SELECTOR)) return true;
  let cur: Element | null = el;
  while (cur) {
    if (SKIP_TAGS.has(cur.tagName)) return true;
    cur = cur.parentElement;
  }
  return false;
}

function applyTranslationToText(node: Text, zh: string): void {
  const raw = node.nodeValue ?? '';
  const lead = raw.match(/^\s*/)?.[0] ?? '';
  const trail = raw.match(/\s*$/)?.[0] ?? '';
  const applied = lead + zh + trail;
  if (raw === applied) {
    textState.set(node, { source: raw, applied });
    return;
  }
  textState.set(node, { source: raw, applied });
  node.nodeValue = applied;
}

function processText(node: Text): void {
  if (isExcluded(node)) return;
  const raw = node.nodeValue;
  if (!raw) return;

  const known = textState.get(node);

  if (currentLocale === 'en') {
    if (known && known.applied !== null && raw === known.applied) {
      node.nodeValue = known.source;
      known.applied = null;
    }
    return;
  }

  if (!/[A-Za-z]/.test(raw)) return;

  // Already translated by us; nothing to do.
  if (known && known.applied !== null && raw === known.applied) return;

  const zh = lookup(raw);
  if (zh === null) {
    // Either untranslated text, or React/LiveView replaced the text with new English.
    if (known) {
      known.source = raw;
      known.applied = null;
    }
    return;
  }

  applyTranslationToText(node, zh);
}

function processAttrs(el: Element): void {
  if (isExcluded(el)) return;

  for (const attr of TRANSLATABLE_ATTRS) {
    if (!el.hasAttribute(attr)) continue;
    const raw = el.getAttribute(attr);
    if (!raw) continue;

    let records = attrState.get(el);
    if (!records) {
      records = new Map();
      attrState.set(el, records);
    }
    const known = records.get(attr);

    if (currentLocale === 'en') {
      if (known && known.applied !== null && raw === known.applied) {
        el.setAttribute(attr, known.source);
        known.applied = null;
      }
      continue;
    }

    if (!/[A-Za-z]/.test(raw)) continue;

    if (known && known.applied !== null && raw === known.applied) continue;

    const zh = lookup(raw);
    if (zh === null) {
      if (known) {
        known.source = raw;
        known.applied = null;
      }
      continue;
    }

    records.set(attr, { source: raw, applied: zh });
    el.setAttribute(attr, zh);
  }
}

function processSubtree(root: Node): void {
  if (root.nodeType === Node.TEXT_NODE) {
    processText(root as Text);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) {
    return;
  }
  if (root.nodeType === Node.ELEMENT_NODE) {
    const el = root as Element;
    if (el.classList.contains('wanderer-lang-select')) return;
    if (SKIP_TAGS.has(el.tagName)) return;
    if (el.matches && el.matches(SKIP_SELECTOR)) return;
    processAttrs(el);
  }

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node: Node): number {
      if (node.nodeType === Node.ELEMENT_NODE) {
        const el = node as Element;
        if (el.classList.contains('wanderer-lang-select')) return NodeFilter.FILTER_REJECT;
        if (SKIP_TAGS.has(el.tagName)) return NodeFilter.FILTER_REJECT;
        if (el.matches && el.matches(SKIP_SELECTOR)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  let node: Node | null;
  while ((node = walker.nextNode())) {
    if (node.nodeType === Node.TEXT_NODE) {
      processText(node as Text);
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      processAttrs(node as Element);
    }
  }
}

let titleState: { source: string; applied: string } | null = null;

function translateTitle(): void {
  const title = document.querySelector('title');
  if (!title) return;
  const raw = title.textContent ?? '';
  if (!raw) return;

  if (currentLocale === 'en') {
    if (titleState && raw === titleState.applied) {
      title.textContent = titleState.source;
      titleState = null;
    }
    return;
  }

  if (titleState && raw === titleState.applied) return;
  const parts = raw.split(' · ');
  const out = parts.map(part => lookup(part) ?? part).join(' · ');
  if (out !== raw) {
    titleState = { source: raw, applied: out };
    title.textContent = out;
  } else {
    titleState = null;
  }
}

function updateToggleButtons(): void {
  document.querySelectorAll<HTMLElement>('[data-wanderer-locale-label]').forEach(el => {
    el.textContent = currentLocale === 'zh' ? '中文' : 'EN';
  });
  document.querySelectorAll<HTMLElement>('[data-wanderer-locale]').forEach(el => {
    const active = el.getAttribute('data-wanderer-locale') === currentLocale;
    el.classList.toggle('is-active', active);
    if (active) {
      el.setAttribute('aria-current', 'true');
    } else {
      el.removeAttribute('aria-current');
    }
  });
}

function setLocale(locale: Locale): void {
  if (locale !== 'zh' && locale !== 'en') return;
  currentLocale = locale;
  try {
    window.localStorage.setItem(STORAGE_KEY, locale);
  } catch {
    // ignore
  }
  document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
  processSubtree(document.documentElement);
  translateTitle();
  updateToggleButtons();
}

function init(): void {
  if (started) return;
  started = true;

  const observer = new MutationObserver(mutations => {
    for (const mutation of mutations) {
      if (mutation.type === 'characterData') {
        if (mutation.target.nodeType === Node.TEXT_NODE) {
          processText(mutation.target as Text);
        }
        continue;
      }
      if (mutation.type === 'attributes') {
        if (mutation.target.nodeType === Node.ELEMENT_NODE) {
          processAttrs(mutation.target as Element);
        }
        continue;
      }
      if (mutation.type === 'childList') {
        if (mutation.target.nodeType === Node.TEXT_NODE) {
          processText(mutation.target as Text);
        }
        mutation.addedNodes.forEach(node => processSubtree(node));
      }
    }
    if (currentLocale === 'zh') translateTitle();
  });

  observer.observe(document.documentElement, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: TRANSLATABLE_ATTRS,
  });

  document.addEventListener('click', event => {
    const target = event.target as Element | null;
    const control = target?.closest?.('[data-wanderer-locale]');
    if (!control) return;
    event.preventDefault();
    const locale = control.getAttribute('data-wanderer-locale');
    if (locale === 'zh' || locale === 'en') setLocale(locale);
    const active = document.activeElement as HTMLElement | null;
    if (active && typeof active.blur === 'function') active.blur();
  });

  document.documentElement.lang = currentLocale === 'zh' ? 'zh-CN' : 'en';
  processSubtree(document.documentElement);
  translateTitle();
  updateToggleButtons();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
  init();
}

export {};
