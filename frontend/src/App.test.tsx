import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Link, MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppContent } from './App';

const authMocks = vi.hoisted(() => ({
  status: vi.fn(),
  register: vi.fn(),
  login: vi.fn(),
	logout: vi.fn(),
}));

vi.mock('./api/auth', () => ({ authApi: authMocks }));

const breedSessionMocks = vi.hoisted(() => ({ exchange: vi.fn(), me: vi.fn() }));
vi.mock('./api/breeding', () => ({ breedSessionApi: breedSessionMocks }));

vi.mock('./pages/BreedingLab', async () => {
  const { useQuery, useQueryClient } = await import('@tanstack/react-query');
  return {
    BreedingLab: ({ access = 'admin', quickQuery = '' }: { access?: string; quickQuery?: string }) => {
      const client = useQueryClient();
      const cache = useQuery<string>({ queryKey: ['lab-test'], queryFn: async () => 'empty', enabled: false });
      const restricted = access === 'session';
      return <>
        <h1>{restricted ? 'QQ lab' : 'Admin lab'}</h1>
        <p>{quickQuery}</p>
        <output aria-label="Lab cache">{cache.data ?? 'empty'}</output>
        <button type="button" onClick={() => client.setQueryData(['lab-test'], restricted ? 'private QQ data' : 'private admin data')}>Write lab cache</button>
      </>;
    },
  };
});

vi.mock('./pages/Settings', () => ({ Settings: () => <h1>设置路由内容</h1> }));
vi.mock('./pages/Dashboard', () => ({ Dashboard: () => <h1>总览路由内容</h1> }));

const RouteProbe = () => {
  const { pathname, search, hash } = useLocation();
  return <>
    <output aria-label="URL">{pathname}{search}{hash}</output>
    <Link to="/breeding">Open admin lab</Link>
    <Link to="/portal/breeding?ticket=other-ticket">Open QQ portal</Link>
    <Link to="/portal/breeding?ticket=one-time">Reopen first QQ ticket</Link>
    <Link to="/portal/breeding">Resume QQ portal</Link>
  </>;
};

const renderRoute = (path: string) => {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <RouteProbe />
      <AppContent />
    </MemoryRouter>,
  );
};

describe('app routing', () => {
  afterEach(() => {
    cleanup();
    sessionStorage.clear();
  });

  beforeEach(() => {
	vi.clearAllMocks();
	authMocks.status.mockResolvedValue({
	  initialized: true,
	  authenticated: true,
	  user: { name: 'admin', role: 'admin', permissions: ['read'] },
	});
	authMocks.logout.mockResolvedValue({ logged_out: true });
  });

  it('renders a configured route directly', async () => {
    renderRoute('/settings');
    expect(await screen.findByText('设置路由内容')).toBeInTheDocument();
  });

  it('redirects unknown routes to the dashboard', async () => {
    renderRoute('/does-not-exist');
    expect(await screen.findByText('总览路由内容')).toBeInTheDocument();
  });

  it('redirects a legacy ticket link, scrubs the ticket, and keeps the other URL parts', async () => {
    breedSessionMocks.exchange.mockResolvedValue({ subject: 'qq:1', qq_id: '1', player_uid: 'p1' });
    renderRoute('/breeding?ticket=one-time&quick=Fox#result');

    expect(await screen.findByRole('heading', { name: 'QQ lab' })).toBeInTheDocument();
    expect(breedSessionMocks.exchange).toHaveBeenCalledExactlyOnceWith('one-time');
    expect(authMocks.status).not.toHaveBeenCalled();
    expect(screen.getByText('Fox')).toBeInTheDocument();
    expect(screen.getByLabelText('URL')).toHaveTextContent('/portal/breeding?quick=Fox#result');
  });

  it('skips a superseded ticket that could overwrite the selected portal session', async () => {
    const first = { subject: 'qq:1', qq_id: '1', player_uid: 'p1' };
    let completeFirst!: (identity: typeof first) => void;
    breedSessionMocks.exchange.mockImplementation((ticket: string) => ticket === 'one-time'
      ? new Promise<typeof first>((resolve) => { completeFirst = resolve; })
      : Promise.resolve({ subject: 'qq:2', qq_id: '2', player_uid: 'p2' }));
    renderRoute('/portal/breeding?ticket=one-time');
    await waitFor(() => expect(breedSessionMocks.exchange).toHaveBeenCalledExactlyOnceWith('one-time'));

    fireEvent.click(screen.getByRole('link', { name: 'Open QQ portal' }));
    fireEvent.click(screen.getByRole('link', { name: 'Reopen first QQ ticket' }));
    await act(async () => { completeFirst(first); });

    expect(await screen.findByText('p1')).toBeInTheDocument();
    expect(breedSessionMocks.exchange).toHaveBeenCalledExactlyOnceWith('one-time');
  });

  it('does not show a previously validated identity while reopening its ticket', async () => {
    const second = { subject: 'qq:2', qq_id: '2', player_uid: 'p2' };
    let completeSecond!: (identity: typeof second) => void;
    breedSessionMocks.exchange
      .mockResolvedValueOnce({ subject: 'qq:1', qq_id: '1', player_uid: 'p1' })
      .mockImplementationOnce(() => new Promise<typeof second>((resolve) => { completeSecond = resolve; }))
      .mockRejectedValueOnce(new Error('Ticket already used'));
    renderRoute('/portal/breeding?ticket=one-time');
    expect(await screen.findByText('p1')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('link', { name: 'Open QQ portal' }));
    await waitFor(() => expect(breedSessionMocks.exchange).toHaveBeenLastCalledWith('other-ticket'));
    fireEvent.click(screen.getByRole('link', { name: 'Reopen first QQ ticket' }));
    const previousIdentity = screen.queryByText('p1');
    await act(async () => { completeSecond(second); });

    expect(await screen.findByText('Ticket already used')).toBeInTheDocument();
    expect(previousIdentity).toBeNull();
  });

  it('validates the portal cookie after an exchange from a departed route finishes', async () => {
    const prior = { subject: 'qq:1', qq_id: '1', player_uid: 'p1' };
    const next = { subject: 'qq:2', qq_id: '2', player_uid: 'p2' };
    sessionStorage.setItem('palpanel:portal:breeding:principal', JSON.stringify(prior));
    let finishExchange!: () => void;
    let cookie = prior;
    breedSessionMocks.me.mockImplementation(async () => cookie);
    breedSessionMocks.exchange.mockImplementation(() => new Promise<typeof next>((resolve) => {
      finishExchange = () => { cookie = next; resolve(next); };
    }));
    renderRoute('/portal/breeding?ticket=other-ticket');
    await waitFor(() => expect(breedSessionMocks.exchange).toHaveBeenCalledExactlyOnceWith('other-ticket'));

    fireEvent.click(screen.getByRole('link', { name: 'Open admin lab' }));
    expect(await screen.findByRole('heading', { name: 'Admin lab' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'Resume QQ portal' }));
    await act(async () => { finishExchange(); });

    expect(await screen.findByText('p2')).toBeInTheDocument();
    expect(breedSessionMocks.me).toHaveBeenCalledTimes(1);
  });

  it('isolates both lab caches when the panel account changes during a portal visit', async () => {
    breedSessionMocks.exchange.mockResolvedValue({ subject: 'qq:2', qq_id: '2', player_uid: 'p2' });
    renderRoute('/breeding');

    expect(await screen.findByRole('heading', { name: 'Admin lab' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Write lab cache' }));
    await waitFor(() => expect(screen.getByLabelText('Lab cache')).toHaveTextContent('private admin data'));

    fireEvent.click(screen.getByRole('link', { name: 'Open QQ portal' }));
    expect(await screen.findByRole('heading', { name: 'QQ lab' })).toBeInTheDocument();
    expect(screen.getByLabelText('Lab cache')).toHaveTextContent('empty');
    fireEvent.click(screen.getByRole('button', { name: 'Write lab cache' }));
    await waitFor(() => expect(screen.getByLabelText('Lab cache')).toHaveTextContent('private QQ data'));

    authMocks.status.mockResolvedValue({
      initialized: true, authenticated: true, user: { name: 'viewer', role: 'viewer', permissions: ['read'] },
    });
    fireEvent.click(screen.getByRole('link', { name: 'Open admin lab' }));
    expect(await screen.findByRole('heading', { name: 'Admin lab' })).toBeInTheDocument();
    expect(screen.getByLabelText('Lab cache')).toHaveTextContent('empty');
  });

  it('does not reopen a cached QQ session on the administrator route', async () => {
    authMocks.status.mockResolvedValue({ initialized: true, authenticated: false });
    sessionStorage.setItem('palpanel_breed_principal', JSON.stringify({ subject: 'qq:1', qq_id: '1', player_uid: 'p1' }));
    breedSessionMocks.me.mockResolvedValue({ subject: 'qq:1', qq_id: '1', player_uid: 'p1' });
    renderRoute('/breeding');

    expect(await screen.findByText('管理员登录')).toBeInTheDocument();
    expect(breedSessionMocks.me).not.toHaveBeenCalled();
  });

  it('revalidates a stored session without reusing a different account’s presentation data', async () => {
    sessionStorage.setItem('palpanel:portal:breeding:principal', JSON.stringify({
      subject: 'qq:1', qq_id: '1', player_uid: 'p1', nickname: 'Old owner', balance: 9999,
    }));
    breedSessionMocks.me.mockResolvedValue({ subject: 'qq:2', qq_id: '2', player_uid: 'p2' });
    renderRoute('/portal/breeding');

    expect(await screen.findByRole('heading', { name: 'QQ lab' })).toBeInTheDocument();
    expect(screen.getByText('p2')).toBeInTheDocument();
    expect(screen.queryByText('Old owner')).not.toBeInTheDocument();
    expect(screen.queryByText('9999 积分')).not.toBeInTheDocument();
  });

  it('registers the first administrator from the browser', async () => {
	authMocks.status.mockResolvedValue({ initialized: false, authenticated: false });
	authMocks.register.mockResolvedValue({ name: 'admin', role: 'admin', permissions: ['read'] });
    renderRoute('/dashboard');

	fireEvent.change(await screen.findByLabelText('用户名'), { target: { value: 'admin' } });
	fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'strong-password-123' } });
	fireEvent.change(screen.getByLabelText('确认密码'), { target: { value: 'strong-password-123' } });
	fireEvent.click(screen.getByRole('button', { name: '完成注册' }));

	await waitFor(() => expect(authMocks.register).toHaveBeenCalledWith('admin', 'strong-password-123'));
	expect(await screen.findByText('总览路由内容')).toBeInTheDocument();
  });

  it('logs in when authentication is already initialized', async () => {
	authMocks.status.mockResolvedValue({ initialized: true, authenticated: false });
	authMocks.login.mockResolvedValue({ name: 'admin', role: 'admin', permissions: ['read'] });
	renderRoute('/settings');

	fireEvent.change(await screen.findByLabelText('用户名'), { target: { value: 'admin' } });
	fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'strong-password-123' } });
	fireEvent.click(screen.getByRole('button', { name: '登录' }));

	await waitFor(() => expect(authMocks.login).toHaveBeenCalledWith('admin', 'strong-password-123'));
	expect(await screen.findByText('设置路由内容')).toBeInTheDocument();
  });

  it('retries authentication after the service becomes available', async () => {
	authMocks.status.mockRejectedValueOnce(new Error('offline'));
	authMocks.status.mockResolvedValueOnce({
	  initialized: true,
	  authenticated: true,
	  user: { name: 'admin', role: 'admin', permissions: ['read'] },
	});
	renderRoute('/dashboard');

	fireEvent.click(await screen.findByRole('button', { name: '重新连接' }));
	expect(await screen.findByText('总览路由内容')).toBeInTheDocument();
	expect(authMocks.status).toHaveBeenCalledTimes(2);
  });

  it('logs out and returns to the account gate', async () => {
	renderRoute('/dashboard');
	fireEvent.click((await screen.findAllByRole('button', { name: '退出登录' }))[0]);

	await waitFor(() => expect(authMocks.logout).toHaveBeenCalledTimes(1));
	expect(await screen.findByText('管理员登录')).toBeInTheDocument();
  });
});
