import React, { useMemo } from 'react';
import {
  Area,
  Bar,
  Brush,
  CartesianGrid,
  ComposedChart,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { Bucket, ChartData } from '../../domain/types';
import { COLORS } from '../../ui/icons';
import { CHART_NEUTRALS, useTheme } from '../../ui/theme';

type Variant = 'usage' | 'price';

const VARIANTS = {
  usage: { dataKey: 'consumption', color: COLORS.primary, unit: 'kWh' },
  price: { dataKey: 'unitRate', color: '#3b82f6', unit: 'p' },
} as const;

const BUCKET_TITLES: Record<Bucket, string> = {
  'half-hour': 'Half hour',
  hour: 'Hour',
  day: 'Day',
  week: 'Week',
  month: 'Month',
  reading: 'Between meter readings',
};

/**
 * Days, weeks and months are totals, so they read better as bars than as a line. So does the usage
 * between two meter readings: a bar for each gap, at the date the later reading was taken.
 */
const isBarBucket = (bucket: Bucket): boolean =>
  bucket === 'day' || bucket === 'week' || bucket === 'month' || bucket === 'reading';

const formatRate = (rate: number | null, digits: number) => (rate === null ? '—' : `${rate.toFixed(digits)}p`);

const CAR_COLOR = COLORS.accent;

/** Chart rows with the usage split into the car's charging and everything else, for stacking. */
type Row = ChartData & { homeKwh: number; carKwh: number };

const ChartTooltip: React.FC<{
  active?: boolean;
  payload?: Array<{ payload: ChartData }>;
  variant: Variant;
  bucket: Bucket;
}> = ({ active, payload, variant, bucket }) => {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  const v = VARIANTS[variant];
  const usageDigits = bucket === 'half-hour' || bucket === 'hour' ? 3 : 2;
  return (
    <div className="bg-shade-0 p-4 border border-shade-200 shadow-xl rounded-2xl min-w-[180px] z-50">
      <div className="border-b border-shade-100 pb-2 mb-3">
        <p className="text-[10px] font-bold text-shade-400 uppercase tracking-widest">{BUCKET_TITLES[bucket]}</p>
        <p className="text-xs font-bold text-shade-800">{d.tooltipLabel}</p>
      </div>
      {variant === 'usage' ? (
        <div className="space-y-3">
          <div>
            <p className="text-[10px] text-shade-500 uppercase font-bold tracking-tighter">Usage</p>
            <p className="text-lg font-bold leading-none" style={{ color: v.color }}>
              {d.consumption.toFixed(usageDigits)} kWh
            </p>
            {d.evKwh ? (
              <p className="text-xs font-semibold mt-1" style={{ color: CAR_COLOR }}>
                Car: {d.evKwh.toFixed(usageDigits)} kWh{d.includedKwh ? ' (Drive Pack)' : ''}
              </p>
            ) : null}
          </div>
          <div className="flex justify-between pt-2 border-t border-shade-100">
            <div>
              <p className="text-[10px] text-shade-500 uppercase font-bold tracking-tighter">Cost</p>
              <p className="font-bold text-shade-800">£{d.cost.toFixed(2)}</p>
              {d.standingCharge ? (
                <p className="text-[10px] text-shade-500 font-medium">incl. £{d.standingCharge.toFixed(2)} standing</p>
              ) : null}
            </div>
            <div className="text-right">
              <p className="text-[10px] text-shade-500 uppercase font-bold tracking-tighter">Rate</p>
              <p className="font-bold text-shade-400">{formatRate(d.unitRate, 1)}</p>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div>
            <p className="text-[10px] text-shade-500 uppercase font-bold tracking-tighter">
              {bucket === 'half-hour' ? 'Unit Rate' : 'Average Unit Rate'}
            </p>
            <p className="text-lg font-bold leading-none text-blue-600 dark:text-blue-400">
              {d.unitRate === null ? 'Unknown' : `${d.unitRate.toFixed(2)} p/kWh`}
            </p>
          </div>
          <div className="pt-2 border-t border-shade-100">
            <p className="text-[10px] text-shade-500 uppercase font-bold tracking-tighter">Consumption</p>
            <p className="font-bold text-shade-800">{d.consumption.toFixed(usageDigits)} kWh</p>
          </div>
        </div>
      )}
    </div>
  );
};

interface TimeSeriesChartProps {
  variant: Variant;
  data: ChartData[];
  bucket: Bucket;
  activeIndex: number | null;
  onPointSelect: (index: number) => void;
}

/** Past this many points the chart gets a brush for zooming. */
const BRUSH_THRESHOLD = 48;

const TimeSeriesChart: React.FC<TimeSeriesChartProps> = ({ variant, data, bucket, activeIndex, onPointSelect }) => {
  const v = VARIANTS[variant];
  const neutrals = CHART_NEUTRALS[useTheme().resolved];
  const gradientId = `gradient-${variant}`;
  const active = activeIndex !== null ? data[activeIndex] : undefined;
  const axisLabels = useMemo(() => new Map(data.map(d => [d.startAt, d.axisLabel])), [data]);
  const formatTick = (startAt: string) => axisLabels.get(startAt) ?? '';
  const strokeWidth = bucket === 'half-hour' ? 2 : 1.5;
  const asBars = variant === 'usage' && isBarBucket(bucket);
  const curve = variant === 'price' && (bucket === 'half-hour' || bucket === 'hour') ? 'stepAfter' : 'monotone';
  // With car charging, usage is drawn as two stacked series: the rest of the house, then the car.
  const showCar = variant === 'usage' && data.some(d => (d.evKwh ?? 0) > 0);
  const rows = useMemo(
    (): Row[] =>
      data.map(d => ({ ...d, carKwh: d.evKwh ?? 0, homeKwh: Math.max(0, d.consumption - (d.evKwh ?? 0)) })),
    [data],
  );
  const series: Array<{ key: string; color: string; name: string }> = showCar
    ? [
        { key: 'homeKwh', color: v.color, name: 'Home' },
        { key: 'carKwh', color: CAR_COLOR, name: 'Car' },
      ]
    : [{ key: v.dataKey, color: v.color, name: variant === 'usage' ? 'Usage' : 'Unit rate' }];

  return (
    <div className="w-full h-[360px] mt-4 cursor-crosshair">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart
          data={rows}
          syncId="energyData"
          margin={{ top: 10, right: 30, left: 0, bottom: 40 }}
          onClick={state => {
            if (state?.activeTooltipIndex !== undefined) onPointSelect(state.activeTooltipIndex);
          }}
        >
          <defs>
            {series.map(s => (
              <linearGradient key={s.key} id={`${gradientId}-${s.key}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor={s.color} stopOpacity={showCar ? 0.6 : 0.3} />
                <stop offset="95%" stopColor={s.color} stopOpacity={showCar ? 0.15 : 0} />
              </linearGradient>
            ))}
          </defs>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={neutrals.grid} />
          <XAxis
            dataKey="startAt"
            tickFormatter={formatTick}
            axisLine={false}
            tickLine={false}
            tick={{ fontSize: 10, fill: neutrals.tick }}
            minTickGap={24}
            interval="preserveStartEnd"
          />
          <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: neutrals.axis }} unit={v.unit} />
          <Tooltip
            content={<ChartTooltip variant={variant} bucket={bucket} />}
            cursor={{ stroke: v.color, strokeWidth: 1, strokeDasharray: '5 5' }}
          />

          {active && <ReferenceLine x={active.startAt} stroke={v.color} strokeWidth={2} />}

          {series.map((s, i) =>
            asBars ? (
              <Bar
                key={s.key}
                dataKey={s.key}
                name={s.name}
                stackId="usage"
                fill={s.color}
                // Only the top of the stack gets rounded corners.
                radius={i === series.length - 1 ? [4, 4, 0, 0] : 0}
                animationDuration={1500}
              />
            ) : (
              <Area
                key={s.key}
                type={curve}
                dataKey={s.key}
                name={s.name}
                stackId={showCar ? 'usage' : undefined}
                stroke={s.color}
                strokeWidth={strokeWidth}
                fillOpacity={1}
                fill={`url(#${gradientId}-${s.key})`}
                animationDuration={1500}
                activeDot={{ r: 6, strokeWidth: 0, fill: s.color }}
              />
            ),
          )}

          {showCar && <Legend verticalAlign="top" height={28} iconType="circle" wrapperStyle={{ fontSize: 12 }} />}

          {data.length > BRUSH_THRESHOLD && (
            <Brush
              dataKey="startAt"
              tickFormatter={formatTick}
              height={30}
              stroke={neutrals.brushStroke}
              fill={neutrals.brushFill}
              travellerWidth={10}
              gap={1}
            />
          )}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
};

export default TimeSeriesChart;
