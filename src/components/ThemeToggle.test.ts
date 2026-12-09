import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import ThemeToggle, { ThemeMenu } from './ThemeToggle';
import type { ThemeChoice } from '../ui/theme';

const menu = (choice: ThemeChoice) => renderToString(createElement(ThemeMenu, { choice, onChoose: () => {} }));

/** Each item's label and whether it is ticked, in order. */
const items = (html: string) =>
  [...html.matchAll(/role="menuitemradio" aria-checked="(true|false)".*?<span[^>]*>([^<]+)<\/span>/g)].map(([, checked, label]) => [label, checked]);

describe('ThemeToggle', () => {
  it('is a closed menu button named Theme', () => {
    const html = renderToString(createElement(ThemeToggle));
    expect(html).toContain('aria-label="Theme"');
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('role="menu"');
  });

  it('offers light, dark and matching the device, with the current choice ticked', () => {
    expect(items(menu('system'))).toEqual([
      ['Light', 'false'],
      ['Dark', 'false'],
      ['Match device', 'true'],
    ]);
    expect(items(menu('dark'))).toEqual([
      ['Light', 'false'],
      ['Dark', 'true'],
      ['Match device', 'false'],
    ]);
  });
});
