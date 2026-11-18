import type { Selectors } from '@bugprint/core';

const INTERACTIVE = 'button, a[href], input, select, textarea, summary, [role], [data-testid], [onclick]';
const MAX_NAME = 60;

/** Walks up from the event target to the nearest interactive element. */
export function interactiveAncestor(target: EventTarget | null): Element | null {
  if (!(target instanceof Element)) return null;
  return target.closest(INTERACTIVE) ?? target;
}

function implicitRole(el: Element): string | undefined {
  const explicit = el.getAttribute('role');
  if (explicit) return explicit;
  const tag = el.tagName.toLowerCase();
  if (tag === 'button') return 'button';
  if (tag === 'a' && el.hasAttribute('href')) return 'link';
  if (tag === 'select') return 'combobox';
  if (tag === 'textarea') return 'textbox';
  if (tag === 'input') {
    const type = (el as HTMLInputElement).type;
    if (type === 'checkbox') return 'checkbox';
    if (type === 'radio') return 'radio';
    if (type === 'submit' || type === 'button') return 'button';
    return 'textbox';
  }
  return undefined;
}

/**
 * Accessible name of a control. Only control labels, never input values or surrounding page text:
 * aria-label, then an associated <label>, then the control's own text for buttons and links.
 */
function accessibleName(el: Element): string | undefined {
  const aria = el.getAttribute('aria-label');
  if (aria) return aria.trim().slice(0, MAX_NAME);
  const tag = el.tagName.toLowerCase();
  if (tag === 'input' || tag === 'select' || tag === 'textarea') {
    const id = el.getAttribute('id');
    const label = id ? el.ownerDocument.querySelector(`label[for="${CSS.escape(id)}"]`) : el.closest('label');
    return label?.textContent?.trim().replace(/\s+/g, ' ').slice(0, MAX_NAME) || undefined;
  }
  if (tag === 'button' || tag === 'a' || el.getAttribute('role') === 'button') {
    return el.textContent?.trim().replace(/\s+/g, ' ').slice(0, MAX_NAME) || undefined;
  }
  return undefined;
}

function cssPath(el: Element): string {
  const parts: string[] = [];
  let cur: Element | null = el;
  while (cur && cur.nodeType === 1 && parts.length < 4) {
    const tag = cur.tagName.toLowerCase();
    if (tag === 'html' || tag === 'body') break;
    if (cur.id && !/\d{3,}/.test(cur.id)) {
      parts.unshift(`#${CSS.escape(cur.id)}`);
      break;
    }
    const parent: Element | null = cur.parentElement;
    const same = parent ? Array.from(parent.children).filter((c) => c.tagName === cur!.tagName) : [];
    parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(cur) + 1})` : tag);
    cur = parent;
  }
  return parts.join(' > ');
}

export function selectorsFor(el: Element): Selectors {
  const testid = el.getAttribute('data-testid') ?? undefined;
  return { testid, role: implicitRole(el), name: accessibleName(el), css: cssPath(el) };
}
