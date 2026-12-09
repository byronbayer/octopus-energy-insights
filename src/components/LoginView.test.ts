import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import LoginView from './LoginView';

const render = (demoAvailable: boolean) =>
  renderToString(
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(LoginView, { onSignedIn: () => {}, demoAvailable }),
    ),
  );

describe('LoginView', () => {
  it('offers the demo when the install does', () => {
    expect(render(true)).toContain('Try the demo');
    expect(render(true)).toContain("It shows none of this install&#x27;s data.");
    expect(render(false)).not.toContain('Try the demo');
  });
});
