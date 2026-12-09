import React, { useState } from 'react';
import DatePicker from 'react-datepicker';
import { dayRange, monthBounds, shiftDayRange, shiftMonth } from '../domain/period';
import type { PeriodSpec, PresetTimeFrame } from '../domain/types';
import { Icons } from '../ui/icons';

interface PeriodSelectorProps {
  period: PeriodSpec;
  onChange: (period: PeriodSpec) => void;
  busy: boolean;
  /** Shown on the left of the header row. */
  heading: React.ReactNode;
  /** Shown before the timeframe tabs. */
  controls?: React.ReactNode;
  /** The tabs to offer, in this order. All of them unless given. */
  tabs?: Tab[];
}

export type Tab = PresetTimeFrame | 'month' | 'range';

const TABS: Tab[] = ['24h', '7d', '30d', '90d', '12m', 'month', 'range'];

const TAB_LABELS: Partial<Record<Tab, string>> = { month: 'Month', range: 'Range' };

const tabLabel = (tab: Tab): string => TAB_LABELS[tab] ?? tab.toUpperCase();

/** "24 hours", "7 days"… for the prev/next button titles. */
const PRESET_LENGTHS: Record<PresetTimeFrame, string> = {
  '24h': '24 hours',
  '7d': '7 days',
  '30d': '30 days',
  '90d': '90 days',
  '12m': '12 months',
};

const inputClass = (invalid: boolean) =>
  `block w-full bg-shade-50 border ${
    invalid ? 'border-red-300 dark:border-red-500/60 ring-1 ring-red-100 dark:ring-red-500/20' : 'border-shade-200'
  } rounded-xl pl-10 pr-4 py-2.5 text-shade-700 focus:ring-2 focus:ring-pink-500 focus:outline-none font-medium transition-all cursor-pointer`;

const DateField: React.FC<{ label: string; children: React.ReactNode; className?: string }> = ({ label, children, className }) => (
  <div className={`space-y-2 group flex-1 ${className ?? ''}`}>
    <label className="text-[10px] font-bold text-shade-400 uppercase tracking-widest ml-1">{label}</label>
    <div className="relative">
      <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none z-10">
        <Icons.Calendar className="w-4 h-4 text-shade-400 group-focus-within:text-pink-500 transition-colors" />
      </div>
      {children}
    </div>
  </div>
);

const NavButton: React.FC<{
  direction: 'prev' | 'next';
  title: string;
  disabled: boolean;
  onClick: () => void;
  /** Smaller, to sit beside the timeframe tabs. */
  compact?: boolean;
}> = ({ direction, title, disabled, onClick, compact }) => (
  <button
    onClick={onClick}
    disabled={disabled}
    title={title}
    aria-label={title}
    className={`bg-shade-100 text-shade-600 hover:bg-shade-200 disabled:opacity-50 flex items-center justify-center rounded-xl transition-all ${
      compact ? 'h-[42px] w-[42px] border border-shade-200' : 'h-[46px] w-[46px]'
    }`}
  >
    {direction === 'prev' ? <Icons.ChevronLeft className="w-5 h-5" /> : <Icons.ChevronRight className="w-5 h-5" />}
  </button>
);

const PeriodSelector: React.FC<PeriodSelectorProps> = ({ period, onChange, busy, heading, controls, tabs = TABS }) => {
  const [customMode, setCustomMode] = useState<'month' | 'range'>('month');
  const [selectedMonth, setSelectedMonth] = useState<Date | null>(() => new Date());
  const [startDate, setStartDate] = useState<Date | null>(() => monthBounds(new Date()).start);
  const [endDate, setEndDate] = useState<Date | null>(() => monthBounds(new Date()).end);

  const activeTab: Tab = period.kind === 'latest' ? period.timeframe : customMode;
  const isInvalidRange = !!startDate && !!endDate && startDate > endDate;
  const rangeIncomplete = !startDate || !endDate || isInvalidRange;

  const showRange = (start: Date, end: Date) => onChange({ kind: 'range', ...dayRange(start, end) });

  const selectMonth = (month: Date) => {
    const { start, end } = monthBounds(month);
    setSelectedMonth(month);
    setStartDate(start);
    setEndDate(end);
    return { start, end };
  };

  const handleTab = (tab: Tab) => {
    if (tab === 'month') {
      setCustomMode('month');
      if (selectedMonth) {
        const { start, end } = selectMonth(selectedMonth);
        showRange(start, end);
      }
    } else if (tab === 'range') {
      setCustomMode('range');
      if (startDate && endDate && !isInvalidRange) showRange(startDate, endDate);
    } else {
      onChange({ kind: 'latest', timeframe: tab });
    }
  };

  const presetOffset = period.kind === 'latest' ? (period.offset ?? 0) : 0;

  const movePreset = (by: -1 | 1) => {
    if (period.kind !== 'latest') return;
    const offset = Math.max(0, presetOffset - by);
    onChange(offset > 0 ? { kind: 'latest', timeframe: period.timeframe, offset } : { kind: 'latest', timeframe: period.timeframe });
  };

  const moveMonth = (by: -1 | 1) => {
    if (!selectedMonth) return;
    const month = shiftMonth(selectedMonth, by);
    if (!month) return;
    const { start, end } = selectMonth(month);
    showRange(start, end);
  };

  const moveRange = (direction: -1 | 1) => {
    if (!startDate || !endDate) return;
    const shifted = shiftDayRange(startDate, endDate, direction);
    if (!shifted) return;
    setStartDate(shifted.start);
    setEndDate(shifted.end);
    showRange(shifted.start, shifted.end);
  };

  const applyButton = (label: string, disabled: boolean) => (
    <button
      onClick={() => startDate && endDate && showRange(startDate, endDate)}
      disabled={disabled}
      className="bg-shade-900 text-shade-0 font-bold px-8 py-3 rounded-xl hover:bg-shade-800 transition-all active:scale-[0.98] disabled:opacity-50 flex items-center space-x-2 h-[46px]"
    >
      {busy && <div className="w-4 h-4 border-2 border-shade-0/20 border-t-shade-0 rounded-full animate-spin"></div>}
      <span>{label}</span>
    </button>
  );

  return (
    <div className="flex flex-col gap-6 mb-8">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div>{heading}</div>
        {/* The period tabs always sit under the controls. Both rows line up on the right, the page edge they sit against, so the buttons and arrows stay put when the rows change width (Both has fewer tabs). */}
        <div className="flex flex-col items-start md:items-end gap-3">
          {controls}
          <div className="flex items-center gap-3">
            {period.kind === 'latest' && (
              <NavButton
                compact
                direction="prev"
                title={`Previous ${PRESET_LENGTHS[period.timeframe]}`}
                disabled={busy}
                onClick={() => movePreset(-1)}
              />
            )}
            <div className="bg-shade-200/50 p-1.5 rounded-2xl flex items-center space-x-1 border border-shade-200">
              {tabs.map(tab => (
                <button
                  key={tab}
                  onClick={() => handleTab(tab)}
                  className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                    activeTab === tab ? 'bg-shade-0 text-shade-900 shadow-sm' : 'text-shade-500 hover:text-shade-800'
                  }`}
                >
                  {tabLabel(tab)}
                </button>
              ))}
            </div>
            {period.kind === 'latest' && (
              <NavButton
                compact
                direction="next"
                title={presetOffset > 0 ? `Next ${PRESET_LENGTHS[period.timeframe]}` : 'Already showing the latest data'}
                disabled={busy || presetOffset === 0}
                onClick={() => movePreset(1)}
              />
            )}
          </div>
        </div>
      </div>

      {period.kind === 'range' && (
        <div className="bg-shade-0 p-6 rounded-3xl shadow-sm border border-shade-100">
          {customMode === 'month' ? (
            <div className="flex flex-wrap items-end gap-6">
              <DateField label="Select Month" className="max-w-[320px]">
                <DatePicker
                  selected={selectedMonth}
                  onChange={(date: Date | null) => (date ? selectMonth(date) : setSelectedMonth(null))}
                  dateFormat="MM/yyyy"
                  showMonthYearPicker
                  maxDate={new Date()}
                  className={inputClass(false)}
                  placeholderText="Pick a month"
                />
              </DateField>
              <div className="flex items-center gap-3">
                <NavButton direction="prev" title="Previous Month" disabled={busy} onClick={() => moveMonth(-1)} />
                {applyButton('View Month', busy || !selectedMonth)}
                <NavButton direction="next" title="Next Month" disabled={busy} onClick={() => moveMonth(1)} />
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-end gap-6">
              <DateField label="Start Date" className="min-w-[240px]">
                <DatePicker
                  selected={startDate}
                  onChange={(date: Date | null) => setStartDate(date)}
                  selectsStart
                  startDate={startDate ?? undefined}
                  endDate={endDate ?? undefined}
                  maxDate={new Date()}
                  showMonthDropdown
                  showYearDropdown
                  dropdownMode="select"
                  className={inputClass(isInvalidRange)}
                  placeholderText="Pick start date"
                  dateFormat="dd/MM/yyyy"
                />
              </DateField>
              <DateField label="End Date" className="min-w-[240px]">
                <DatePicker
                  selected={endDate}
                  onChange={(date: Date | null) => setEndDate(date)}
                  selectsEnd
                  startDate={startDate ?? undefined}
                  endDate={endDate ?? undefined}
                  minDate={startDate ?? undefined}
                  maxDate={new Date()}
                  showMonthDropdown
                  showYearDropdown
                  dropdownMode="select"
                  className={inputClass(isInvalidRange)}
                  placeholderText="Pick end date"
                  dateFormat="dd/MM/yyyy"
                />
              </DateField>
              <div className="flex items-center gap-3">
                <NavButton direction="prev" title="Previous Period" disabled={busy || rangeIncomplete} onClick={() => moveRange(-1)} />
                {applyButton('Apply Range', busy || rangeIncomplete)}
                <NavButton direction="next" title="Next Period" disabled={busy || rangeIncomplete} onClick={() => moveRange(1)} />
              </div>
            </div>
          )}

          {isInvalidRange && customMode === 'range' && (
            <p className="mt-4 text-sm font-medium text-red-600 dark:text-red-400">The start date must be on or before the end date.</p>
          )}
        </div>
      )}
    </div>
  );
};

export default PeriodSelector;
