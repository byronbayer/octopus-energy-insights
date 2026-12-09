import { describe, expect, it } from 'vitest';
import { loadConfig } from './config';

describe('loadConfig', () => {
  it('offers the demo unless DEMO turns it off', () => {
    const config = (demo?: string) => loadConfig({ APP_PASSWORD: 'secret', ...(demo === undefined ? {} : { DEMO: demo }) }).demo;
    expect(config()).toBe(true);
    expect(config('true')).toBe(true);
    for (const off of ['false', 'FALSE', 'no', 'off', '0']) expect(config(off)).toBe(false);
  });
});
