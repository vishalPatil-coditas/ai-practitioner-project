import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { App } from './App';

function mockFetch(handler: (url: string, init?: RequestInit) => { status: number; body?: unknown }) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const r = handler(url, init);
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status, headers: { 'Content-Type': 'application/json' } });
  }));
}
const wrap = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><App /></QueryClientProvider>);

describe('App routing', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('shows the login form when there is no session', async () => {
    mockFetch(() => ({ status: 401, body: { error: { code: 'UNAUTHENTICATED', message: 'Authentication required', requestId: 'r1' } } }));
    window.history.pushState({}, '', '/dashboard');
    wrap();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument());
    expect(screen.getByLabelText('Username')).toBeInTheDocument();
  });
});
