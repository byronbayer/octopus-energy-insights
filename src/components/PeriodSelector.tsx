import React, { useState } from 'react';
import DatePicker from 'react-datepicker';
import { dayRange, monthBounds, shiftDayRange, shiftMonth } from '../domain/period';
import type { PeriodSpec, TimeFrame } from '../domain/types';
import { Icons } from '../ui/icons';

interface PeriodSelectorProps {
  period: PeriodSpec;
  onChange: (period: PeriodSpec) => void;
  busy: boolean;
  /** Shown on the left of the header row. */
  heading: React.ReactNode;
  /** Shown before the timeframe tabs. */
  controls?: React.ReactNode;
}

const TABS: TimeFrame[] = ['24h', '7d', '30d', 'custom'];

const inputClass = (invalid: boolean) =>
  `block w-full bg-slate-50 border ${
    invalid ? 'border-red-300 ring-1 ring-red-100' : 'border-slate-200'
  } rounded-xl pl-10 pr-4 py-2.5 text-slate-700 focus:ring-2 focus:ring-pink-500 focus:outline-none font-medium transition-all cursor-pointer`;

const DateField: React.FC<{ label: string; children: React.ReactNode; className?: string }> = ({ label, children, className }) => (
  <div className={`space-y-2 group flex-1 ${className ?? ''}`}>
    <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest ml-1">{label}</label>
    <div className="relative">
      <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none z-10">
        <Icons.Calendar className="w-4 h-4 text-slate-400 group-focus-within:text-pink-500 transition-colors" />
      </div>
      {children}
    </div>
  </div>
);

const NavButton: React.FC<{ direction: 'prev' | 'next'; title: string; disabled: boolean; onClick: () => void }> = ({
  direction,
  title,
  disabled,
  onClick,
}) => (
  <button
    onClick={onClick}
    disabled={disabled}
    title={title}
    className="bg-slate-100 text-slate-600 hover:bg-slate-200 disabled:opacity-50 flex items-center justify-center rounded-xl transition-all h-[46px] w-[46px]"
  >
    {direction === 'prev' ? <Icons.ChevronLeft className="w-5 h-5" /> : <Icons.ChevronRight className="w-5 h-5" />}
  </button>
);

const PeriodSelector: React.FC<PeriodSelectorProps> = ({ period, onChange, busy, heading, controls }) => {
  const [customMode, setCustomMode] = useState<'month' | 'range'>('month');
  const [selectedMonth, setSelectedMonth] = useState<Date | null>(() => new Date());
  const [startDate, setStartDate] = useState<Date | null>(() => monthBounds(new Date()).start);
  const [endDate, setEndDate] = useState<Date | null>(() => monthBounds(new Date()).end);

  const activeTab: TimeFrame = period.kind === 'latest' ? period.timeframe : 'custom';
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

  const handleTab = (tab: TimeFrame) => {
    if (tab !== 'custom') {
      onChange({ kind: 'latest', timeframe: tab });
    } else if (startDate && endDate && !isInvalidRange) {
      showRange(startDate, endDate);
    }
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
      className="bg-slate-900 text-white font-bold px-8 py-3 rounded-xl hover:bg-slate-800 transition-all active:scale-[0.98] disabled:opacity-50 flex items-center space-x-2 h-[46px]"
    >
      {busy && <div className="w-4 h-4 border-2 border-white/20 border-t-white rounded-full animate-spin"></div>}
      <span>{label}</span>
    </button>
  );

  return (
    <div className="flex flex-col gap-6 mb-8">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div>{heading}</div>
        <div className="flex flex-wrap items-center gap-3">
          {controls}
          <div className="bg-slate-200/50 p-1.5 rounded-2xl flex items-center space-x-1 border border-slate-200">
            {TABS.map(tab => (
              <button
                key={tab}
                onClick={() => handleTab(tab)}
                className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                  activeTab === tab ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {tab === 'custom' ? 'Custom' : tab.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
      </div>

      {activeTab === 'custom' && (
        <div className="bg-white p-6 rounded-3xl shadow-sm border border-slate-100">
          <div className="flex space-x-2 mb-4">
            {(['month', 'range'] as const).map(mode => (
              <button
                key={mode}
                onClick={() => setCustomMode(mode)}
                className={`text-xs px-4 py-2 rounded-full font-bold transition-colors ${
                  customMode === mode ? 'bg-pink-100 text-pink-600' : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                }`}
              >
                {mode === 'month' ? 'By Month' : 'Exact Range'}
              </button>
            ))}
          </div>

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
            <p className="mt-4 text-sm font-medium text-red-600">The start date must be on or before the end date.</p>
          )}
        </div>
      )}
    </div>
  );
};

export default PeriodSelector;
