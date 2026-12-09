import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import type { DemoSignIn } from '../api/client';
import LoginView from './LoginView';

const render = (demo?: DemoSignIn) =>
  renderToString(
    createElement(QueryClientProvider, { client: new QueryClient() }, createElement(LoginView, { onSignedIn: () => {}, demo })),
  );

describe('LoginView', () => {
  it('offers a demo sign-in button, with the details, only when running as the demo', () => {
    const demo = render({ username: 'admin', password: 'demo' });
    expect(demo).toContain('Sign in to the demo');
    expect(demo).toContain('>admin<');
    expect(demo).toContain('>demo<');

    expect(render()).not.toContain('Sign in to the demo');
  });
});
