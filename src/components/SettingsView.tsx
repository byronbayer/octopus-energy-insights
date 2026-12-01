import React, { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { saveSettings, type ServerStatus, type SettingsUpdate } from '../api/client';
import { Icons } from '../ui/icons';

interface SettingsViewProps {
  /** The server's current state, or undefined the first time, before anything is saved. */
  status?: ServerStatus;
  onSaved: (status: ServerStatus) => void;
  /** Shown only when there is a dashboard to go back to. */
  onCancel?: () => void;
}

const inputClass =
  'w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-4 text-white focus:outline-none focus:ring-2 focus:ring-pink-500 transition-all font-mono text-sm';

const SettingsView: React.FC<SettingsViewProps> = ({ status, onSaved, onCancel }) => {
  const configured = Boolean(status?.configured);
  const [apiKey, setApiKey] = useState('');
  const initialAccountNumber = status?.accountNumber ?? '';
  const [accountNumber, setAccountNumber] = useState(initialAccountNumber);
  const [geminiKey, setGeminiKey] = useState('');
  const [removeGemini, setRemoveGemini] = useState(false);

  const mutation = useMutation({
    mutationFn: (update: SettingsUpdate) => saveSettings(update),
    onSuccess: onSaved,
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const update: SettingsUpdate = {};
    if (apiKey.trim()) update.octopusApiKey = apiKey.trim();
    // Only sent when edited, so a number the server discovered isn't saved as if it had been typed in.
    if (accountNumber.trim() !== initialAccountNumber) update.accountNumber = accountNumber.trim() || null;
    if (removeGemini) update.geminiApiKey = null;
    else if (geminiKey.trim()) update.geminiApiKey = geminiKey.trim();
    mutation.mutate(update);
  };

  return (
    <div className="min-h-screen bg-slate-900 flex items-center justify-center p-6">
      <div className="max-w-md w-full">
        <div className="text-center mb-10">
          <div className="inline-block bg-pink-600 p-4 rounded-3xl shadow-2xl shadow-pink-500/20 mb-6">
            <Icons.Zap className="w-10 h-10 text-white" />
          </div>
          <h1 className="text-4xl font-bold text-white mb-2">{configured ? 'Settings' : 'Connect Octopus'}</h1>
          <p className="text-slate-400 text-lg">Smart Energy Dashboard</p>
        </div>

        <form onSubmit={handleSubmit} className="bg-slate-800 p-8 rounded-3xl border border-slate-700 shadow-2xl space-y-6">
          <div className="space-y-1">
            <label htmlFor="octopus-key" className="block text-sm font-semibold text-slate-300">
              Octopus API Key
            </label>
            <p className="text-xs text-slate-500 mb-2">
              Found in your{' '}
              <a
                href="https://octopus.energy/dashboard/developer/"
                target="_blank"
                rel="noreferrer"
                className="text-pink-500 hover:text-pink-400 underline decoration-pink-500/30"
              >
                Developer Dashboard
              </a>
              {configured && status?.apiKeyHint && (
                <>
                  . Saved key: <span className="font-mono text-slate-400">{status.apiKeyHint}</span>. Leave blank to keep it.
                </>
              )}
            </p>
            <input
              id="octopus-key"
              type="password"
              required={!configured}
              value={apiKey}
              onChange={e => setApiKey(e.target.value)}
              placeholder={configured ? 'Leave blank to keep the saved key' : 'sk_live_...'}
              autoComplete="off"
              className={inputClass}
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="account-number" className="block text-sm font-semibold text-slate-300">
              Account number <span className="font-normal text-slate-500">(optional)</span>
            </label>
            <p className="text-xs text-slate-500 mb-2">Leave blank to use the first account on your API key.</p>
            <input
              id="account-number"
              type="text"
              value={accountNumber}
              onChange={e => setAccountNumber(e.target.value)}
              placeholder="A-1234ABCD"
              autoComplete="off"
              className={inputClass}
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="gemini-key" className="block text-sm font-semibold text-slate-300">
              Gemini API Key <span className="font-normal text-slate-500">(optional)</span>
            </label>
            <p className="text-xs text-slate-500 mb-2">
              Turns on AI insights.{' '}
              {status?.geminiConfigured ? 'A key is saved. Enter a new one to replace it.' : 'No key is saved.'}
            </p>
            <input
              id="gemini-key"
              type="password"
              value={geminiKey}
              onChange={e => {
                setGeminiKey(e.target.value);
                setRemoveGemini(false);
              }}
              disabled={removeGemini}
              placeholder={status?.geminiConfigured ? 'Leave blank to keep the saved key' : 'Gemini API key'}
              autoComplete="off"
              className={`${inputClass} disabled:opacity-40`}
            />
            {status?.geminiConfigured && (
              <label className="flex items-center space-x-2 pt-2 text-xs text-slate-400">
                <input
                  type="checkbox"
                  checked={removeGemini}
                  onChange={e => {
                    setRemoveGemini(e.target.checked);
                    if (e.target.checked) setGeminiKey('');
                  }}
                />
                <span>Remove the saved Gemini key</span>
              </label>
            )}
          </div>

          <div className="bg-slate-900/50 p-4 rounded-xl border border-slate-700/50">
            <p className="text-xs text-slate-400 leading-relaxed">
              <Icons.Zap className="w-3 h-3 inline mr-1 text-pink-500" />
              Your keys are saved on the server and never sent back to the browser. The server downloads your history
              from Octopus in the background, so the first sync can take a few minutes.
            </p>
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
            <span>
              {mutation.isPending ? 'Checking with Octopus...' : configured ? 'Save settings' : 'Connect & start download'}
            </span>
            <Icons.Zap className="w-4 h-4" />
          </button>

          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="w-full text-slate-400 hover:text-white text-sm font-semibold py-2 transition-colors"
            >
              Back to dashboard
            </button>
          )}
        </form>
      </div>
    </div>
  );
};

export default SettingsView;
