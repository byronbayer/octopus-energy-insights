import React, { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { clearOctopusSession } from './api/octopus';
import DashboardPage from './components/DashboardPage';
import SetupView from './components/SetupView';
import type { OctopusCredentials } from './domain/types';
import { useStoredState } from './hooks/useStoredState';

const CREDENTIALS_KEY = 'octopus_insights_creds';

const App: React.FC = () => {
  const queryClient = useQueryClient();
  const [credentials, setCredentials] = useStoredState<OctopusCredentials | null>(CREDENTIALS_KEY, null);

  const signOut = useCallback(() => {
    clearOctopusSession();
    queryClient.clear();
    setCredentials(null);
  }, [queryClient, setCredentials]);

  if (!credentials) return <SetupView onComplete={setCredentials} />;

  // Keyed on the API key so nothing from a previous session's component state survives a new sign-in.
  return <DashboardPage key={credentials.apiKey} credentials={credentials} onSignOut={signOut} />;
};

export default App;
