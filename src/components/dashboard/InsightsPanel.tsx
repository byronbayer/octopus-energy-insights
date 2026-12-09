import React from 'react';
import type { EnergyInsight } from '../../domain/types';
import { Icons } from '../../ui/icons';

export interface InsightsState {
  /** False when no Anthropic key is configured. */
  enabled: boolean;
  loading: boolean;
  data?: EnergyInsight;
  error?: string;
}

const SkeletonLines: React.FC = () => (
  <div className="space-y-4 animate-pulse">
    <div className="h-4 bg-slate-700 rounded w-3/4"></div>
    <div className="h-4 bg-slate-700 rounded w-full"></div>
    <div className="h-4 bg-slate-700 rounded w-1/2"></div>
  </div>
);

const trendClass = (trend: EnergyInsight['trend']) =>
  trend === 'down' ? 'bg-green-500/20 text-green-400' : trend === 'up' ? 'bg-red-500/20 text-red-400' : 'bg-blue-500/20 text-blue-400';

const AnalystCard: React.FC<{ state: InsightsState }> = ({ state }) => {
  let body: React.ReactNode;
  if (!state.enabled) {
    body = (
      <p className="text-slate-400">
        Add a Anthropic API key in Settings to get AI insights.
      </p>
    );
  } else if (state.loading) {
    body = <SkeletonLines />;
  } else if (state.error) {
    body = <p className="text-red-300">Couldn't get insights from Claude: {state.error}</p>;
  } else if (state.data) {
    body = (
      <div className="space-y-4">
        <p className="text-slate-300 leading-relaxed">{state.data.summary}</p>
        <div className="flex items-center space-x-4 bg-slate-800 p-4 rounded-2xl border border-slate-700">
          <div className={`p-2 rounded-lg ${trendClass(state.data.trend)}`}>
            <Icons.TrendingUp className="w-5 h-5" />
          </div>
          <div>
            <p className="text-xs text-slate-400 uppercase tracking-tighter font-semibold">Trend Analysis</p>
            <p className="font-bold capitalize">{state.data.trend}</p>
          </div>
          <div className="ml-auto text-right">
            <p className="text-xs text-slate-400 uppercase tracking-tighter font-semibold">Potential Savings</p>
            <p className="font-bold text-green-400">{state.data.estimatedSavings}/mo</p>
          </div>
        </div>
        {state.data.generatedAt && (
          <p className="text-xs text-slate-500">
            Written{' '}
            {new Date(state.data.generatedAt).toLocaleString('en-GB', {
              day: 'numeric',
              month: 'short',
              hour: '2-digit',
              minute: '2-digit',
            })}
            . Claude is only asked again when the readings change.
          </p>
        )}
      </div>
    );
  } else {
    body = <p className="text-slate-400">Analysis pending updated data points.</p>;
  }

  // This card is dark in both themes. On a dark page the ring keeps it from merging into the background.
  return (
    <div className="bg-slate-900 text-white p-8 rounded-3xl shadow-xl overflow-hidden relative dark:ring-1 dark:ring-slate-800">
      <div className="absolute top-0 right-0 -mt-4 -mr-4 w-32 h-32 bg-pink-500 opacity-20 blur-3xl rounded-full"></div>
      <div className="relative z-10">
        <div className="flex items-center space-x-2 mb-4">
          <span className="bg-gradient-to-r from-pink-500 to-violet-500 text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-widest">
            Claude AI Analyst
          </span>
          <h2 className="text-xl font-bold">Performance</h2>
        </div>
        {body}
      </div>
    </div>
  );
};

const ChecklistCard: React.FC<{ state: InsightsState }> = ({ state }) => (
  <div className="bg-shade-0 p-8 rounded-3xl shadow-sm border border-shade-100">
    <h2 className="text-xl font-bold text-shade-800 mb-6">Optimization Checklist</h2>
    {state.loading ? (
      <div className="space-y-4 animate-pulse">
        {[1, 2, 3].map(i => (
          <div key={i} className="flex space-x-4">
            <div className="w-10 h-10 bg-shade-100 rounded-full"></div>
            <div className="flex-1 space-y-2 py-1">
              <div className="h-4 bg-shade-100 rounded w-3/4"></div>
              <div className="h-3 bg-shade-50 rounded w-1/2"></div>
            </div>
          </div>
        ))}
      </div>
    ) : state.data?.recommendations.length ? (
      state.data.recommendations.map((tip, idx) => (
        <div key={idx} className="flex items-start space-x-4 mb-6 last:mb-0 group">
          <div className="flex-shrink-0 w-10 h-10 bg-pink-50 dark:bg-pink-500/15 rounded-full flex items-center justify-center text-pink-600 dark:text-pink-400 font-bold text-sm transition-colors group-hover:bg-pink-600 group-hover:text-white">
            {idx + 1}
          </div>
          <p className="text-shade-700 font-medium group-hover:text-pink-600 dark:group-hover:text-pink-400 transition-colors pt-2">{tip}</p>
        </div>
      ))
    ) : (
      <p className="text-shade-400 text-sm">Recommendations appear here once the analysis is ready.</p>
    )}
  </div>
);

const InsightsPanel: React.FC<{ state: InsightsState }> = ({ state }) => (
  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
    <AnalystCard state={state} />
    <ChecklistCard state={state} />
  </div>
);

export default InsightsPanel;
