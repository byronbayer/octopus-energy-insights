
import React, { useState } from 'react';
import { Icons } from '../ui/icons';
import type { OctopusCredentials } from '../domain/types';

interface SetupViewProps {
  onComplete: (creds: OctopusCredentials) => void;
}

const SetupView: React.FC<SetupViewProps> = ({ onComplete }) => {
  const [apiKey, setApiKey] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    
    // Clean inputs: Remove all whitespace from API key
    const cleanApiKey = apiKey.trim();

    if (cleanApiKey) {
      onComplete({ apiKey: cleanApiKey });
    }
  };

  return (
    <div className="min-h-screen bg-slate-900 flex items-center justify-center p-6">
      <div className="max-w-md w-full">
        <div className="text-center mb-10">
          <div className="inline-block bg-pink-600 p-4 rounded-3xl shadow-2xl shadow-pink-500/20 mb-6">
            <Icons.Zap className="w-10 h-10 text-white" />
          </div>
          <h1 className="text-4xl font-bold text-white mb-2">Connect Octopus</h1>
          <p className="text-slate-400 text-lg">Smart Energy Dashboard</p>
        </div>

        <form onSubmit={handleSubmit} className="bg-slate-800 p-8 rounded-3xl border border-slate-700 shadow-2xl space-y-6">
          <div className="space-y-1">
            <label className="block text-sm font-semibold text-slate-300">API Key</label>
            <p className="text-xs text-slate-500 mb-2">Found in your <a href="https://octopus.energy/dashboard/developer/" target="_blank" rel="noreferrer" className="text-pink-500 hover:text-pink-400 underline decoration-pink-500/30">Developer Dashboard</a></p>
            <input
              type="password"
              required
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="sk_live_..."
              autoComplete="off"
              className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-4 text-white focus:outline-none focus:ring-2 focus:ring-pink-500 transition-all font-mono text-sm"
            />
          </div>

          <div className="bg-slate-900/50 p-4 rounded-xl border border-slate-700/50">
            <p className="text-xs text-slate-400 leading-relaxed">
              <Icons.Zap className="w-3 h-3 inline mr-1 text-pink-500" />
              We'll automatically discover your account number once you connect. Credentials stay safe in your local storage.
            </p>
          </div>

          <button
            type="submit"
            className="w-full bg-pink-600 hover:bg-pink-500 text-white font-bold py-4 rounded-xl shadow-lg shadow-pink-600/20 transition-all active:scale-[0.98] flex items-center justify-center space-x-2"
          >
            <span>Authenticate & Discover Account</span>
            <Icons.Zap className="w-4 h-4" />
          </button>
        </form>

        <p className="mt-8 text-center text-slate-500 text-xs">
          Secure GraphQL Integration v1
        </p>
      </div>
    </div>
  );
};

export default SetupView;
