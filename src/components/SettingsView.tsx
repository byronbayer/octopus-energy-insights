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
  const [anthropicKey, setAnthropicKey] = useState('');
  const [removeAnthropic, setRemoveAnthropic] = useState(false);
  const initialMyEnergiSerial = status?.myenergi?.serial ?? '';
  const initialZappiSerial = status?.myenergi?.zappiSerial ?? '';
  const [myenergiSerial, setMyEnergiSerial] = useState(initialMyEnergiSerial);
  const [myenergiKey, setMyEnergiKey] = useState('');
  const [zappiSerial, setZappiSerial] = useState(initialZappiSerial);
  const [removeMyEnergi, setRemoveMyEnergi] = useState(false);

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
    if (removeAnthropic) update.anthropicApiKey = null;
    else if (anthropicKey.trim()) update.anthropicApiKey = anthropicKey.trim();
    if (removeMyEnergi) {
      update.myenergiSerial = null;
    } else {
      if (myenergiSerial.trim() !== initialMyEnergiSerial) update.myenergiSerial = myenergiSerial.trim();
      if (myenergiKey.trim()) update.myenergiApiKey = myenergiKey.trim();
      if (zappiSerial.trim() !== initialZappiSerial) update.myenergiZappiSerial = zappiSerial.trim() || null;
    }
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
            <label htmlFor="anthropic-key" className="block text-sm font-semibold text-slate-300">
              Anthropic API Key <span className="font-normal text-slate-500">(optional)</span>
            </label>
            <p className="text-xs text-slate-500 mb-2">
              Turns on AI insights.{' '}
              {status?.claudeConfigured ? 'A key is saved. Enter a new one to replace it.' : 'No key is saved.'}
            </p>
            <input
              id="anthropic-key"
              type="password"
              value={anthropicKey}
              onChange={e => {
                setAnthropicKey(e.target.value);
                setRemoveAnthropic(false);
              }}
              disabled={removeAnthropic}
              placeholder={status?.claudeConfigured ? 'Leave blank to keep the saved key' : 'Anthropic API key'}
              autoComplete="off"
              className={`${inputClass} disabled:opacity-40`}
            />
            {status?.claudeConfigured && (
              <label className="flex items-center space-x-2 pt-2 text-xs text-slate-400">
                <input
                  type="checkbox"
                  checked={removeAnthropic}
                  onChange={e => {
                    setRemoveAnthropic(e.target.checked);
                    if (e.target.checked) setAnthropicKey('');
                  }}
                />
                <span>Remove the saved Anthropic key</span>
              </label>
            )}
          </div>

          <fieldset className="space-y-3 border-t border-slate-700 pt-6">
            <legend className="text-sm font-semibold text-slate-300">
              Car charging: myenergi zappi <span className="font-normal text-slate-500">(optional)</span>
            </legend>
            <p className="text-xs text-slate-500">
              Shows when the car charged. On Intelligent Drive Pack, that charging is left out of the cost. Use the hub's
              serial number, or the zappi's own if it connects by Wi-Fi without a hub, and an API key from myenergi My
              Account.
              {status?.myenergi ? ' A key is saved. Leave it blank to keep it.' : ''}
            </p>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="myenergi-serial" className="block text-xs font-semibold text-slate-400">
                  Hub serial number
                </label>
                <input
                  id="myenergi-serial"
                  type="text"
                  inputMode="numeric"
                  value={myenergiSerial}
                  onChange={e => setMyEnergiSerial(e.target.value)}
                  disabled={removeMyEnergi}
                  placeholder="12345678"
                  autoComplete="off"
                  className={`${inputClass} disabled:opacity-40`}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="zappi-serial" className="block text-xs font-semibold text-slate-400">
                  zappi serial <span className="font-normal text-slate-500">(if more than one)</span>
                </label>
                <input
                  id="zappi-serial"
                  type="text"
                  inputMode="numeric"
                  value={zappiSerial}
                  onChange={e => setZappiSerial(e.target.value)}
                  disabled={removeMyEnergi}
                  placeholder="First zappi"
                  autoComplete="off"
                  className={`${inputClass} disabled:opacity-40`}
                />
              </div>
            </div>
            <div className="space-y-1">
              <label htmlFor="myenergi-key" className="block text-xs font-semibold text-slate-400">
                myenergi API key
              </label>
              <input
                id="myenergi-key"
                type="password"
                value={myenergiKey}
                onChange={e => setMyEnergiKey(e.target.value)}
                disabled={removeMyEnergi}
                placeholder={status?.myenergi ? 'Leave blank to keep the saved key' : 'myenergi API key'}
                autoComplete="off"
                className={`${inputClass} disabled:opacity-40`}
              />
            </div>
            {status?.myenergi && (
              <label className="flex items-center space-x-2 text-xs text-slate-400">
                <input type="checkbox" checked={removeMyEnergi} onChange={e => setRemoveMyEnergi(e.target.checked)} />
                <span>Stop downloading car charging (keeps what is already downloaded)</span>
              </label>
            )}
          </fieldset>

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
              {mutation.isPending ? 'Checking your details...' : configured ? 'Save settings' : 'Connect & start download'}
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
