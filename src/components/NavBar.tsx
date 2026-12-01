import React from 'react';
import { Icons } from '../ui/icons';

interface NavBarProps {
  accountNumber?: string;
  refreshing: boolean;
  onRefresh: () => void;
  onSignOut: () => void;
}

const NavBar: React.FC<NavBarProps> = ({ accountNumber, refreshing, onRefresh, onSignOut }) => (
  <nav className="sticky top-0 z-50 bg-white/80 backdrop-blur-md border-b border-slate-100 px-6 py-4 mb-8">
    <div className="max-w-7xl mx-auto flex justify-between items-center">
      <div className="flex items-center space-x-2">
        <div className="bg-pink-600 p-2 rounded-lg">
          <Icons.Zap className="text-white w-5 h-5" />
        </div>
        <h1 className="text-xl font-bold text-slate-900">Octopus Insights</h1>
      </div>

      <div className="hidden md:flex items-center space-x-6 text-sm font-medium text-slate-500">
        <button onClick={onRefresh} disabled={refreshing} className="hover:text-pink-600 transition-colors disabled:opacity-50">
          Refresh
        </button>
        <button onClick={onSignOut} className="hover:text-red-600 transition-colors">
          Sign Out
        </button>
        <div className="h-4 w-px bg-slate-200"></div>
        <div className="flex items-center text-slate-900 bg-slate-100 px-3 py-1.5 rounded-full">
          <div className="w-2 h-2 bg-green-500 rounded-full mr-2 animate-pulse"></div>
          <span>Account: {accountNumber ?? 'Connecting...'}</span>
        </div>
      </div>
    </div>
  </nav>
);

export default NavBar;
