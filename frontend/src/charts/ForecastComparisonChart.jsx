import React from 'react';
import {
  AreaChart,
  Area,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ReferenceLine,
  ResponsiveContainer
} from 'recharts';

export const ForecastComparisonChart = ({ data = [], unit = 'trips' }) => {
  if (!Array.isArray(data) || data.length === 0) {
    return (
      <div className="w-full h-80 flex items-center justify-center text-sm text-slate-400">
        Forecast series is not available.
      </div>
    );
  }

  const firstFuturePoint = data.find((d) => d.isFuture);

  const formatYAxis = (val) => {
    if (val >= 1000000) return `${(val / 1000000).toFixed(1)}M`;
    if (val >= 1000) return `${(val / 1000).toFixed(0)}k`;
    return val;
  };

  const CustomTooltip = ({ active, payload, label }) => {
    if (active && payload && payload.length) {
      const point = payload[0]?.payload || {};
      const isFuture = Boolean(point.isFuture);

      return (
        <div className="rounded-xl bg-[#0d1322] border border-slate-700/80 p-3 shadow-2xl text-xs font-mono">
          <div className="flex items-center justify-between gap-3 mb-1.5 font-sans">
            <span className="font-bold text-slate-100">{label}</span>
            <span
              className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${
                isFuture
                  ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30'
                  : 'bg-blue-500/15 text-blue-300 border border-blue-500/30'
              }`}
            >
              {isFuture ? 'Future Projection' : '2025 Aggregate Profile'}
            </span>
          </div>
          {point.timestamp && (
            <div className="text-[10px] text-slate-400 mb-1.5">{point.timestamp}</div>
          )}
          <div className="space-y-1 text-[11px]">
            {point.actual !== null && point.actual !== undefined && (
              <div className="flex items-center justify-between gap-4">
                <span className="text-[#0ea5e9]">2025 Profile Avg:</span>
                <span className="font-bold text-slate-100">
                  {Number(point.actual).toLocaleString()} {unit}
                </span>
              </div>
            )}
            {point.predicted !== null && point.predicted !== undefined && (
              <div className="flex items-center justify-between gap-4">
                <span className="text-[#06b6d4]">
                  {isFuture ? 'Projected:' : 'In-Sample Fit:'}
                </span>
                <span className="font-bold text-slate-100">
                  {Number(point.predicted).toLocaleString()} {unit}
                </span>
              </div>
            )}
            {point.lowerBound !== null &&
              point.lowerBound !== undefined &&
              point.upperBound !== null &&
              point.upperBound !== undefined && (
                <div className="pt-1 mt-1 border-t border-slate-800 text-[10px] text-slate-400">
                  Heuristic Band (±1.96σ): [{Number(point.lowerBound).toLocaleString()} &ndash;{' '}
                  {Number(point.upperBound).toLocaleString()}]
                </div>
              )}
          </div>
        </div>
      );
    }
    return null;
  };

  return (
    <div className="w-full h-80">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 14, right: 14, left: -6, bottom: 0 }}>
          <defs>
            <linearGradient id="confidenceBand" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#06b6d4" stopOpacity={0.22} />
              <stop offset="95%" stopColor="#06b6d4" stopOpacity={0.03} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="#1f2d42" vertical={false} />
          <XAxis
            dataKey="time"
            stroke="#64748b"
            tick={{ fill: '#94a3b8', fontSize: 10 }}
            axisLine={{ stroke: '#1f2d42' }}
            interval="preserveStartEnd"
          />
          <YAxis
            stroke="#64748b"
            tick={{ fill: '#94a3b8', fontSize: 11 }}
            tickFormatter={formatYAxis}
            domain={['auto', 'auto']}
            axisLine={{ stroke: '#1f2d42' }}
          />
          <Tooltip content={<CustomTooltip />} />
          <Legend
            verticalAlign="top"
            align="right"
            wrapperStyle={{ paddingBottom: '12px', fontSize: '12px' }}
          />
          {firstFuturePoint && (
            <ReferenceLine
              x={firstFuturePoint.time}
              stroke="#f59e0b"
              strokeDasharray="4 4"
              label={{
                value: 'Forecast Start',
                position: 'insideTopLeft',
                fill: '#fbbf24',
                fontSize: 10,
              }}
            />
          )}
          <Area
            type="monotone"
            name="Heuristic Uncertainty Band"
            dataKey="upperBound"
            stroke="#06b6d4"
            strokeDasharray="3 3"
            strokeWidth={1}
            fillOpacity={1}
            fill="url(#confidenceBand)"
            connectNulls={false}
          />
          <Line
            type="monotone"
            name="2025 Aggregate Profile"
            dataKey="actual"
            stroke="#0ea5e9"
            strokeWidth={2.5}
            dot={{ r: 3, fill: '#0ea5e9' }}
            connectNulls={false}
          />
          <Line
            type="monotone"
            name="Model Fit / Future Projection"
            dataKey="predicted"
            stroke="#22d3ee"
            strokeWidth={2.5}
            strokeDasharray="5 4"
            dot={{ r: 3, fill: '#22d3ee' }}
            connectNulls={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
};

export default ForecastComparisonChart;
