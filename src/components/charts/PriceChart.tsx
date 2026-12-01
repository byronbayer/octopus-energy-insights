
import React from 'react';
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Brush, ReferenceLine } from 'recharts';
import { ChartData, TimeFrame } from '../../types';
import { COLORS } from '../../ui/icons';

interface PriceChartProps {
  data: ChartData[];
  timeframe: TimeFrame;
  activeIndex: number | null;
  onPointSelect: (index: number) => void;
}

const CustomTooltip = ({ active, payload }: any) => {
  if (active && payload && payload.length) {
    const data = payload[0].payload as ChartData;
    return (
      <div className="bg-white p-4 border border-slate-200 shadow-xl rounded-2xl min-w-[180px] z-50">
        <div className="border-b border-slate-100 pb-2 mb-3">
          <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Rate Window</p>
          <p className="text-xs font-bold text-slate-800">{data.fullDate} @ {data.time}</p>
        </div>
        <div className="space-y-3">
          <div>
            <p className="text-[10px] text-slate-500 uppercase font-bold tracking-tighter">Unit Rate</p>
            <p className="text-lg font-bold leading-none text-blue-600">
              {data.unitRate.toFixed(2)} p/kWh
            </p>
          </div>
          <div className="flex justify-between pt-2 border-t border-slate-100">
            <div>
              <p className="text-[10px] text-slate-500 uppercase font-bold tracking-tighter">Consumption</p>
              <p className="font-bold text-slate-800">{data.consumption.toFixed(2)} kWh</p>
            </div>
          </div>
        </div>
      </div>
    );
  }
  return null;
};

const PriceChart: React.FC<PriceChartProps> = ({ data, timeframe, activeIndex, onPointSelect }) => {
  // Thin out X-axis ticks for longer periods
  const interval = timeframe === '24h' ? 3 : timeframe === '7d' ? 47 : 95;

  const handleClick = (state: any) => {
    if (state && state.activeTooltipIndex !== undefined) {
      onPointSelect(state.activeTooltipIndex);
    }
  };

  return (
    <div className="w-full h-[360px] mt-4 cursor-crosshair">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart
          data={data}
          syncId="energyData"
          margin={{ top: 10, right: 30, left: 0, bottom: 40 }}
          onClick={handleClick}
        >
          <defs>
            <linearGradient id="colorPrice" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.3}/>
              <stop offset="95%" stopColor="#3b82f6" stopOpacity={0}/>
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
          <XAxis 
            dataKey={timeframe === '24h' ? 'time' : 'fullDate'} 
            axisLine={false} 
            tickLine={false} 
            tick={{ fontSize: 10, fill: '#94a3b8' }}
            interval={interval}
          />
          <YAxis 
            axisLine={false} 
            tickLine={false} 
            tick={{ fontSize: 12, fill: '#64748b' }}
            unit="p"
          />
          <Tooltip 
            content={<CustomTooltip />} 
            cursor={{ stroke: '#3b82f6', strokeWidth: 1, strokeDasharray: '5 5' }} 
          />

          {activeIndex !== null && (
            <ReferenceLine 
              x={timeframe === '24h' ? data[activeIndex].time : data[activeIndex].fullDate} 
              stroke="#3b82f6" 
              strokeWidth={2}
            />
          )}

          <Area 
            type="stepAfter" 
            dataKey="unitRate" 
            stroke="#3b82f6" 
            strokeWidth={timeframe === '24h' ? 3 : 1.5}
            fillOpacity={1} 
            fill="url(#colorPrice)" 
            animationDuration={1500}
            activeDot={{ r: 6, strokeWidth: 0, fill: '#3b82f6' }}
          />

          {/* Navigation and Zoom Slider */}
          <Brush 
            dataKey={timeframe === '24h' ? 'time' : 'fullDate'} 
            height={30} 
            stroke="#e2e8f0" 
            fill="#f8fafc"
            travellerWidth={10}
            gap={1}
            startIndex={0}
            endIndex={data.length - 1}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
};

export default PriceChart;
