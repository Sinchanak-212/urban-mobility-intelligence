import React from 'react';
import {
  PieChart,
  Pie,
  Cell,
  Tooltip,
  ResponsiveContainer
} from 'recharts';

export const BoroughComparisonChart = ({ data = [] }) => {
  const COLORS = ['#0ea5e9', '#06b6d4', '#3b82f6', '#6366f1', '#a855f7', '#64748b'];

  const chartData = (Array.isArray(data) ? data : [])
    .filter((item) => item && item.pickup_borough && item.total_trips !== undefined)
    .map((item, index) => ({
      ...item,
      pickup_borough: item.pickup_borough || 'Unknown',
      total_trips: Number(item.total_trips) || 0,
      percentage: Number(item.percentage ?? 0),
      color: item.color || COLORS[index % COLORS.length],
    }));

  const CustomTooltip = ({ active, payload }) => {
    if (active && payload && payload.length) {
      const item = payload[0].payload;
      return (
        <div className="rounded-xl bg-[#0d1322] border border-slate-700/80 p-3 shadow-2xl text-xs font-mono">
          <p className="font-bold text-slate-100 mb-1 flex items-center gap-1.5 font-sans">
            <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: item.color }}></span>
            {item.pickup_borough}
          </p>
          <div className="space-y-1 text-slate-300 text-[11px]">
            <div>
              Trips: <span className="font-semibold text-white">{item.total_trips.toLocaleString()}</span> ({item.percentage}%)
            </div>
            {item.avg_distance_miles !== undefined && (
              <div>
                Avg Distance: <span className="font-semibold text-cyan-300">{Number(item.avg_distance_miles).toFixed(2)} mi</span>
              </div>
            )}
            {item.avg_duration_minutes !== undefined && (
              <div>
                Avg Duration: <span className="font-semibold text-indigo-300">{Number(item.avg_duration_minutes).toFixed(2)} min</span>
              </div>
            )}
          </div>
        </div>
      );
    }
    return null;
  };

  if (chartData.length === 0) {
    return (
      <div className="h-64 flex items-center justify-center text-sm text-slate-400">
        Borough demand data is not available.
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
      <div className="md:col-span-5 h-64">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={chartData}
              cx="50%"
              cy="50%"
              innerRadius={55}
              outerRadius={85}
              paddingAngle={4}
              dataKey="total_trips"
              nameKey="pickup_borough"
            >
              {chartData.map((entry, index) => (
                <Cell
                  key={`cell-${entry.pickup_borough}-${index}`}
                  fill={entry.color}
                  stroke="#111827"
                  strokeWidth={2}
                />
              ))}
            </Pie>
            <Tooltip content={<CustomTooltip />} />
          </PieChart>
        </ResponsiveContainer>
      </div>

      <div className="md:col-span-7 space-y-2">
        {chartData.map((b) => (
          <div
            key={b.pickup_borough}
            className="flex items-center justify-between p-2.5 rounded-lg bg-slate-900/60 border border-slate-800/80 text-xs"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span
                className="w-3 h-3 rounded-md shrink-0"
                style={{ backgroundColor: b.color }}
              />
              <div className="min-w-0">
                <span className="font-semibold text-slate-200">{b.pickup_borough}</span>
                {b.avg_distance_miles !== undefined && b.avg_duration_minutes !== undefined && (
                  <span className="text-slate-500 text-[11px] ml-2">
                    {Number(b.avg_distance_miles).toFixed(2)} mi &bull; {Number(b.avg_duration_minutes).toFixed(2)} min
                  </span>
                )}
              </div>
            </div>
            <div className="text-right font-mono shrink-0">
              <span className="text-slate-100 font-bold">{b.percentage}%</span>
              <span className="text-slate-400 text-[11px] block">
                {b.total_trips.toLocaleString()} trips
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

export default BoroughComparisonChart;
