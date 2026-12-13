import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from './App';

describe('App (demo)', () => {
  beforeEach(() => { sessionStorage.clear(); window.history.pushState({}, '', '/'); });

  it('sends an anonymous visitor to the login page', async () => {
    render(<App />);
    expect(await screen.findByRole('button', { name: /sign in as ta/i })).toBeInTheDocument();
    expect(window.location.pathname).toBe('/login');
  });
});
