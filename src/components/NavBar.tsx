import React from 'react';
import type { SyncStatus } from '../api/client';
import { Icons } from '../ui/icons';
import ThemeToggle from './ThemeToggle';

interface NavBarProps {
  accountNumber?: string | null;
  sync: SyncStatus;
  onSync: () => void;
  onSettings: () => void;
  onSignOut: () => void;
}

const formatTime = (iso: string): string =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const syncLabel = (sync: SyncStatus): string => {
  if (sync.running) return 'Syncing...';
  const last = sync.lastRun;
  if (!last?.finishedAt) return 'Not synced yet';
  return last.ok ? `Last synced ${formatTime(last.finishedAt)}` : `Last sync failed ${formatTime(last.finishedAt)}`;
};

const NavBar: React.FC<NavBarProps> = ({ accountNumber, sync, onSync, onSettings, onSignOut }) => (
  <nav className="sticky top-0 z-50 bg-shade-0/80 backdrop-blur-md border-b border-shade-100 px-6 py-4 mb-8">
    <div className="max-w-7xl mx-auto flex justify-between items-center">
      <div className="flex items-center space-x-2">
        <div className="bg-pink-600 p-2 rounded-lg">
          <Icons.Zap className="text-white w-5 h-5" />
        </div>
        <h1 className="text-xl font-bold text-shade-900">Octopus Insights</h1>
      </div>

      <div className="flex items-center space-x-6 text-sm font-medium text-shade-500">
        <span className="hidden lg:inline text-shade-400">{syncLabel(sync)}</span>
        <button onClick={onSync} disabled={sync.running} className="hover:text-pink-600 dark:hover:text-pink-400 transition-colors disabled:opacity-50">
          Sync now
        </button>
        <button onClick={onSettings} className="hover:text-pink-600 dark:hover:text-pink-400 transition-colors">
          Settings
        </button>
        <button onClick={onSignOut} className="hover:text-red-600 dark:hover:text-red-400 transition-colors">
          Sign Out
        </button>
        <ThemeToggle />
        <div className="hidden md:block h-4 w-px bg-shade-200"></div>
        <div className="hidden md:flex items-center text-shade-900 bg-shade-100 px-3 py-1.5 rounded-full">
          <div className="w-2 h-2 bg-green-500 rounded-full mr-2 animate-pulse"></div>
          <span>Account: {accountNumber ?? 'Connecting...'}</span>
        </div>
      </div>
    </div>
  </nav>
);

export default NavBar;
