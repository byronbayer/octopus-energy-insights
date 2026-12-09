import React, { useCallback, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { logout, setSignedOutHandler, type Session } from './api/client';
import DashboardPage from './components/DashboardPage';
import LoginView from './components/LoginView';
import Notice from './components/Notice';
import SettingsView from './components/SettingsView';
import { SESSION_KEY, STATUS_KEY, useSession, useStatus } from './hooks/queries';

const FullPageSpinner: React.FC<{ label: string }> = ({ label }) => (
  <div className="min-h-screen bg-slate-50 flex items-center justify-center text-slate-500 font-medium">
    <div className="w-5 h-5 border-2 border-slate-200 border-t-pink-600 rounded-full animate-spin mr-3"></div>
    {label}
  </div>
);

const App: React.FC = () => {
  const queryClient = useQueryClient();
  const [showSettings, setShowSettings] = useState(false);
  const session = useSession();
  const authenticated = session.data?.authenticated === true;
  const status = useStatus(authenticated);

  /** Forgets everything fetched while signed in, then shows the login screen. */
  const showLogin = useCallback(() => {
    // Everything but the session itself. Clearing that too would leave the page watching a query
    // that is gone, so it would never see the change below and stay on the dashboard.
    queryClient.removeQueries({ predicate: query => query.queryKey[0] !== SESSION_KEY[0] });
    // Keep whether the demo is offered, so the login page still shows its button.
    queryClient.setQueryData<Session>(SESSION_KEY, old => ({ authenticated: false, ...(old?.demoAvailable ? { demoAvailable: true } : {}) }));
    setShowSettings(false);
  }, [queryClient]);

  // Any request the server answers with 401 (for example after the password changed) lands here.
  useEffect(() => {
    setSignedOutHandler(showLogin);
  }, [showLogin]);

  const signOut = useCallback(async () => {
    await logout().catch(() => undefined);
    showLogin();
  }, [showLogin]);

  if (session.isPending) return <FullPageSpinner label="Loading..." />;

  if (session.isError) {
    return (
      <div className="max-w-xl mx-auto pt-16 px-6">
        <Notice tone="error" title="Couldn't reach the server">
          <p>{session.error.message}</p>
        </Notice>
      </div>
    );
  }

  if (!authenticated) {
    return (
      <LoginView
        demoAvailable={session.data?.demoAvailable === true}
        onSignedIn={inDemo => {
          queryClient.setQueryData<Session>(SESSION_KEY, old => {
            const { inDemo: _was, ...rest } = old ?? { authenticated: false };
            return { ...rest, authenticated: true, ...(inDemo ? { inDemo: true as const } : {}) };
          });
          queryClient.invalidateQueries({ queryKey: STATUS_KEY });
        }}
      />
    );
  }

  if (status.isPending) return <FullPageSpinner label="Loading..." />;

  if (status.isError) {
    return (
      <div className="max-w-xl mx-auto pt-16 px-6">
        <Notice tone="error" title="Couldn't load the app's status">
          <p>{status.error.message}</p>
        </Notice>
      </div>
    );
  }

  if (!status.data.configured || showSettings) {
    return (
      <SettingsView
        status={status.data}
        onSaved={saved => {
          queryClient.setQueryData(STATUS_KEY, saved);
          setShowSettings(false);
        }}
        onCancel={status.data.configured ? () => setShowSettings(false) : undefined}
      />
    );
  }

  return (
    <DashboardPage
      status={status.data}
      inDemo={session.data?.inDemo === true}
      onOpenSettings={() => setShowSettings(true)}
      onSignOut={signOut}
    />
  );
};

export default App;
