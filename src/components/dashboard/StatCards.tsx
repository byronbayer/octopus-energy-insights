import React from 'react';
import { totalSpend } from '../../domain/slots';
import { MIN_COMPARISON_COVERAGE, type EnergyData, type EnergySummary, type EnergyType } from '../../domain/types';
import { describeChange, describeRateChange, formatGbp, shortRange, type Change } from '../../ui/format';
import { Icons } from '../../ui/icons';

export type CompareTo = 'previous' | 'lastYear';

const COMPARE_OPTIONS: Array<{ value: CompareTo; label: string }> = [
  { value: 'previous', label: 'Previous period' },
  { value: 'lastYear', label: 'Same period last year' },
];

// Lower is better for every figure shown, so down is good news.
const DELTA_COLORS: Record<Change['direction'], string> = {
  down: 'text-green-600 dark:text-green-400',
  up: 'text-red-600 dark:text-red-400',
  same: 'text-shade-400',
};

const HALF_HOURS_PER_DAY = 48;

export const StatCard: React.FC<{
  icon: React.ReactNode;
  iconClass: string;
  label: string;
  value: string;
  change?: Change | null;
  /** Short lines of extra detail under the value. Empty ones are left out. */
  notes?: Array<string | null>;
}> = ({ icon, iconClass, label, value, change, notes = [] }) => (
  <div className="bg-shade-0 p-6 rounded-2xl shadow-sm border border-shade-100 flex items-center space-x-4 transition-transform hover:scale-[1.02]">
    <div className={`p-3 rounded-xl ${iconClass}`}>{icon}</div>
    <div>
      <p className="text-[10px] font-bold text-shade-400 uppercase tracking-wider">{label}</p>
      <h3 className="text-2xl font-bold text-shade-800">{value}</h3>
      {change && <p className={`text-xs font-bold mt-0.5 ${DELTA_COLORS[change.direction]}`}>{change.text}</p>}
      {notes.filter(Boolean).map(note => (
        <p key={note} className="text-xs font-medium text-shade-500 mt-0.5">
          {note}
        </p>
      ))}
    </div>
  </div>
);

const kwhText = (kwh: number): string => `${kwh.toLocaleString('en-GB', { maximumFractionDigits: 1 })} kWh`;

const houseKwh = (s: EnergySummary): number => s.totalKwh - (s.evKwh ?? 0);
const days = (s: EnergySummary): number => s.halfHours / HALF_HOURS_PER_DAY;
const perDay = (s: EnergySummary, value: number): number => (s.halfHours > 0 ? value / days(s) : 0);
const baseloadPerDay = (s: EnergySummary): number => s.baseloadKwh * HALF_HOURS_PER_DAY;

interface StatCardsProps {
  summary: EnergySummary;
  comparisons: EnergyData['comparisons'];
  compareTo: CompareTo;
  onCompareToChange: (compareTo: CompareTo) => void;
  energyType?: EnergyType;
  /**
   * The usage was shared evenly between meter readings weeks apart, so there is no real busiest half
   * hour to show.
   */
  fromMeterReads?: boolean;
}

const StatCards: React.FC<StatCardsProps> = ({
  summary,
  comparisons,
  compareTo,
  onCompareToChange,
  energyType = 'electricity',
  fromMeterReads = false,
}) => {
  const comparison = comparisons[compareTo];
  const complete = comparison !== null && comparison.coverage >= MIN_COMPARISON_COVERAGE;
  const before = complete ? comparison.summary : undefined;

  let caption = 'No data for that period to compare with.';
  if (comparison && complete) caption = `Compared with ${shortRange(comparison.range)}`;
  else if (comparison) {
    caption = `Only ${Math.floor(comparison.coverage * 100)}% of ${shortRange(comparison.range)} has readings, so it isn't compared.`;
  }

  const hasCar = Boolean(summary.evKwh);
  // A year of always-on use at the period's average rate.
  const baseloadYearCost = baseloadPerDay(summary) * 365 * summary.averageRate;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="bg-shade-200/50 p-1 rounded-xl flex items-center space-x-1 border border-shade-200">
          {COMPARE_OPTIONS.map(option => (
            <button
              key={option.value}
              onClick={() => onCompareToChange(option.value)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                compareTo === option.value ? 'bg-shade-0 text-shade-900 shadow-sm' : 'text-shade-500 hover:text-shade-800'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
        <p className="text-xs font-medium text-shade-500">{caption}</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
        <StatCard
          icon={<Icons.Zap className="w-6 h-6" />}
          iconClass="bg-pink-100 dark:bg-pink-500/15 text-pink-600 dark:text-pink-400"
          label="Total Usage"
          value={`${summary.totalKwh.toFixed(2)} kWh`}
          change={before && describeChange(summary.totalKwh, before.totalKwh)}
          notes={[summary.evKwh ? `Car charging: ${kwhText(summary.evKwh)}` : null]}
        />
        <StatCard
          icon={<span className="font-bold text-xl leading-6 w-6 inline-block text-center">£</span>}
          iconClass="bg-green-100 dark:bg-green-500/15 text-green-600 dark:text-green-400"
          label="Period Spend"
          value={formatGbp(totalSpend(summary))}
          change={before && describeChange(totalSpend(summary), totalSpend(before))}
          notes={[
            summary.standingCharge ? `Includes ${formatGbp(summary.standingCharge)} of standing charges` : null,
            summary.includedKwh ? `Excludes ${kwhText(summary.includedKwh)} covered by Drive Pack` : null,
          ]}
        />
        {!fromMeterReads && (
          <StatCard
            icon={<Icons.TrendingUp className="w-6 h-6" />}
            iconClass="bg-blue-100 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400"
            label="Peak Half Hour"
            value={`${summary.peakKwh.toFixed(2)} kWh`}
            change={before && describeChange(summary.peakKwh, before.peakKwh)}
          />
        )}
        <StatCard
          icon={<span className="font-bold text-[10px] uppercase leading-none block w-6 text-center">p/kWh</span>}
          iconClass="bg-shade-100 text-shade-600"
          label="Avg. Unit Rate"
          value={`${summary.averageRate.toFixed(2)}p`}
          change={before && describeRateChange(summary.averageRate, before.averageRate)}
        />

        {hasCar && (
          <StatCard
            icon={<Icons.Home className="w-6 h-6" />}
            iconClass="bg-violet-100 dark:bg-violet-500/15 text-violet-600 dark:text-violet-400"
            label="House Usage (excl. car)"
            value={kwhText(houseKwh(summary))}
            change={before && describeChange(houseKwh(summary), houseKwh(before))}
            notes={["Total usage less the car's charging"]}
          />
        )}
        {hasCar && (
          <StatCard
            icon={<Icons.Car className="w-6 h-6" />}
            iconClass="bg-amber-100 dark:bg-amber-500/15 text-amber-600 dark:text-amber-400"
            label="Car Charging Value"
            value={summary.evValue === undefined ? '—' : formatGbp(summary.evValue)}
            notes={[
              summary.includedKwh
                ? `${kwhText(summary.evKwh ?? 0)} at the unit rate, covered by Drive Pack (before its fee)`
                : `${kwhText(summary.evKwh ?? 0)} at the unit rate, included in the spend`,
            ]}
          />
        )}
        {summary.halfHours > 0 && (
          <StatCard
            icon={<Icons.Calendar className="w-6 h-6" />}
            iconClass="bg-sky-100 dark:bg-sky-500/15 text-sky-600 dark:text-sky-400"
            label="Daily Average"
            value={`${perDay(summary, summary.totalKwh).toFixed(1)} kWh`}
            change={before && before.halfHours > 0 ? describeChange(perDay(summary, summary.totalKwh), perDay(before, before.totalKwh)) : null}
            notes={[`${formatGbp(perDay(summary, totalSpend(summary)))} a day over ${days(summary).toLocaleString('en-GB', { maximumFractionDigits: 1 })} days`]}
          />
        )}
        {energyType === 'electricity' && summary.halfHours > 0 && (
          <StatCard
            icon={<Icons.Plug className="w-6 h-6" />}
            iconClass="bg-orange-100 dark:bg-orange-500/15 text-orange-600 dark:text-orange-400"
            label="Always-on"
            value={`${baseloadPerDay(summary).toFixed(1)} kWh/day`}
            change={before && before.halfHours > 0 ? describeChange(baseloadPerDay(summary), baseloadPerDay(before)) : null}
            notes={[`${(summary.baseloadKwh * 2 * 1000).toFixed(0)} W all the time, about ${formatGbp(baseloadYearCost)} a year`]}
          />
        )}
      </div>
    </div>
  );
};

export default StatCards;
