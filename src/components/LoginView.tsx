import React, { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { login, startDemo } from '../api/client';
import { Icons } from '../ui/icons';

interface LoginViewProps {
  /** Called with true when the visitor chose the demo. */
  onSignedIn: (inDemo: boolean) => void;
  /** Offer the demo (every install does, unless DEMO=false). */
  demoAvailable?: boolean;
}

const inputClass =
  'w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-4 text-white focus:outline-none focus:ring-2 focus:ring-pink-500 transition-all text-sm';

const LoginView: React.FC<LoginViewProps> = ({ onSignedIn, demoAvailable }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  const mutation = useMutation({
    mutationFn: () => login(username, password),
    onSuccess: () => onSignedIn(false),
  });
  const demo = useMutation({ mutationFn: startDemo, onSuccess: () => onSignedIn(true) });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    mutation.mutate();
  };

  return (
    <div className="min-h-screen bg-slate-900 flex items-center justify-center p-6">
      <div className="max-w-md w-full">
        <div className="text-center mb-10">
          <div className="inline-block bg-pink-600 p-4 rounded-3xl shadow-2xl shadow-pink-500/20 mb-6">
            <Icons.Zap className="w-10 h-10 text-white" />
          </div>
          <h1 className="text-4xl font-bold text-white mb-2">Sign in</h1>
          <p className="text-slate-400 text-lg">Octopus Insights</p>
        </div>

        <form onSubmit={handleSubmit} className="bg-slate-800 p-8 rounded-3xl border border-slate-700 shadow-2xl space-y-6">
          <div className="space-y-1">
            <label htmlFor="username" className="block text-sm font-semibold text-slate-300">
              Username
            </label>
            <input
              id="username"
              type="text"
              required
              autoFocus
              value={username}
              onChange={e => setUsername(e.target.value)}
              autoComplete="username"
              className={inputClass}
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="password" className="block text-sm font-semibold text-slate-300">
              Password
            </label>
            <input
              id="password"
              type="password"
              required
              value={password}
              onChange={e => setPassword(e.target.value)}
              autoComplete="current-password"
              className={inputClass}
            />
          </div>

          {mutation.isError && (
            <p role="alert" className="text-sm font-medium text-red-400">
              {mutation.error.message}
            </p>
          )}

          <button
            type="submit"
            disabled={mutation.isPending}
            className="w-full bg-pink-600 hover:bg-pink-500 text-white font-bold py-4 rounded-xl shadow-lg shadow-pink-600/20 transition-all active:scale-[0.98] flex items-center justify-center space-x-2 disabled:opacity-60"
          >
            <span>{mutation.isPending ? 'Signing in...' : 'Sign in'}</span>
            <Icons.Zap className="w-4 h-4" />
          </button>
        </form>

        {demoAvailable && (
          <div className="mt-6 bg-sky-950/60 border border-sky-800 rounded-3xl p-6 text-sm text-sky-100 space-y-4">
            <p>
              <span className="font-bold text-white">Just looking?</span> Try the demo: a made-up home with a year of
              electricity, gas and car charging. It shows none of this install's data.
            </p>
            <button
              type="button"
              onClick={() => demo.mutate()}
              disabled={demo.isPending}
              className="w-full bg-sky-500 hover:bg-sky-400 text-white font-bold py-3 rounded-xl transition-all active:scale-[0.98] disabled:opacity-60"
            >
              {demo.isPending ? 'Opening the demo...' : 'Try the demo'}
            </button>
            {demo.isError && (
              <p role="alert" className="font-medium text-red-400">
                {demo.error.message}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default LoginView;
