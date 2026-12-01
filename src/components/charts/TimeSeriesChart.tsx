import React from 'react';
import { Area, AreaChart, Brush, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { ChartData, TimeFrame } from '../../domain/types';
import { COLORS } from '../../ui/icons';

type Variant = 'usage' | 'price';

const VARIANTS = {
  usage: { dataKey: 'consumption', color: COLORS.primary, unit: 'kWh', curve: 'monotone', title: 'Reading Period' },
  price: { dataKey: 'unitRate', color: '#3b82f6', unit: 'p', curve: 'stepAfter', title: 'Rate Window' },
} as const;

const formatRate = (rate: number | null, digits: number) => (rate === null ? '—' : `${rate.toFixed(digits)}p`);

const ChartTooltip: React.FC<{ active?: boolean; payload?: Array<{ payload: ChartData }>; variant: Variant }> = ({
  active,
  payload,
  variant,
}) => {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  const v = VARIANTS[variant];
  return (
    <div className="bg-white p-4 border border-slate-200 shadow-xl rounded-2xl min-w-[180px] z-50">
      <div className="border-b border-slate-100 pb-2 mb-3">
        <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">{v.title}</p>
        <p className="text-xs font-bold text-slate-800">
          {d.fullDate} @ {d.time}
        </p>
      </div>
      {variant === 'usage' ? (
        <div className="space-y-3">
          <div>
            <p className="text-[10px] text-slate-500 uppercase font-bold tracking-tighter">Usage</p>
            <p className="text-lg font-bold leading-none" style={{ color: v.color }}>
              {d.consumption.toFixed(3)} kWh
            </p>
          </div>
          <div className="flex justify-between pt-2 border-t border-slate-100">
            <div>
              <p className="text-[10px] text-slate-500 uppercase font-bold tracking-tighter">Cost</p>
              <p className="font-bold text-slate-800">£{d.cost.toFixed(2)}</p>
            </div>
            <div className="text-right">
              <p className="text-[10px] text-slate-500 uppercase font-bold tracking-tighter">Rate</p>
              <p className="font-bold text-slate-400">{formatRate(d.unitRate, 1)}</p>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div>
            <p className="text-[10px] text-slate-500 uppercase font-bold tracking-tighter">Unit Rate</p>
            <p className="text-lg font-bold leading-none text-blue-600">
              {d.unitRate === null ? 'Unknown' : `${d.unitRate.toFixed(2)} p/kWh`}
            </p>
          </div>
          <div className="pt-2 border-t border-slate-100">
            <p className="text-[10px] text-slate-500 uppercase font-bold tracking-tighter">Consumption</p>
            <p className="font-bold text-slate-800">{d.consumption.toFixed(2)} kWh</p>
          </div>
        </div>
      )}
    </div>
  );
};

interface TimeSeriesChartProps {
  variant: Variant;
  data: ChartData[];
  timeframe: TimeFrame;
  activeIndex: number | null;
  onPointSelect: (index: number) => void;
}

const TimeSeriesChart: React.FC<TimeSeriesChartProps> = ({ variant, data, timeframe, activeIndex, onPointSelect }) => {
  const v = VARIANTS[variant];
  const gradientId = `gradient-${variant}`;
  const xKey = timeframe === '24h' ? 'time' : 'fullDate';
  // Thin out x-axis ticks for longer periods.
  const interval = timeframe === '24h' ? 3 : timeframe === '7d' ? 47 : 95;
  const active = activeIndex !== null ? data[activeIndex] : undefined;

  return (
    <div className="w-full h-[360px] mt-4 cursor-crosshair">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart
          data={data}
          syncId="energyData"
          margin={{ top: 10, right: 30, left: 0, bottom: 40 }}
          onClick={state => {
            if (state?.activeTooltipIndex !== undefined) onPointSelect(state.activeTooltipIndex);
          }}
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor={v.color} stopOpacity={0.3} />
              <stop offset="95%" stopColor={v.color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
          <XAxis dataKey={xKey} axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#94a3b8' }} interval={interval} />
          <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#64748b' }} unit={v.unit} />
          <Tooltip
            content={<ChartTooltip variant={variant} />}
            cursor={{ stroke: v.color, strokeWidth: 1, strokeDasharray: '5 5' }}
          />

          {active && <ReferenceLine x={active[xKey]} stroke={v.color} strokeWidth={2} />}

          <Area
            type={v.curve}
            dataKey={v.dataKey}
            stroke={v.color}
            strokeWidth={timeframe === '24h' ? 3 : 1.5}
            fillOpacity={1}
            fill={`url(#${gradientId})`}
            animationDuration={1500}
            activeDot={{ r: 6, strokeWidth: 0, fill: v.color }}
          />

          <Brush dataKey={xKey} height={30} stroke="#e2e8f0" fill="#f8fafc" travellerWidth={10} gap={1} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
};

export default TimeSeriesChart;
