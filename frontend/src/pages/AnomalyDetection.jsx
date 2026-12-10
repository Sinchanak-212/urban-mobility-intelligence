import React, { useState, useEffect, useMemo } from 'react';
import {
  AlertTriangle,
  ShieldAlert,
  Activity,
  Flame,
  CheckCircle2,
  Info
} from 'lucide-react';
import ChartCard from '../components/ChartCard';
import KPICard from '../components/KPICard';
import Badge from '../components/Badge';
import Loading from '../components/Loading';
import ErrorState from '../components/ErrorState';
import mobilityApi from '../services/api';
import { useAnalytics } from '../context/AnalyticsContext';
import {
  PieChart,
  Pie,
  Cell,
  Tooltip,
  ResponsiveContainer
} from 'recharts';

const RULE_COLORS = {
  'Invalid distance': '#f43f5e',
  'Invalid duration': '#f59e0b',
  'Negative fare': '#0ea5e9',
  'Request after pickup': '#a855f7',
  'Dropoff before pickup': '#10b981',
};

const FALLBACK_COLORS = ['#f43f5e', '#f59e0b', '#0ea5e9', '#a855f7', '#10b981'];
const formatCount = (value) => Number(value || 0).toLocaleString('en-US');

export const AnomalyDetection = () => {
  const { dateRange, borough, provider, refreshKey } = useAnalytics();
  const [data, setData] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);
  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    let isMounted = true;
    setIsLoading(true);
    setError(null);

    mobilityApi.getAnomalies({ dateRange, borough, provider })
      .then((res) => {
        if (isMounted) {
          setData(res);
          setIsLoading(false);
        }
      })
      .catch((err) => {
        if (isMounted) {
          setError(err.message || 'Unable to load anomaly summary.');
          setIsLoading(false);
        }
      });

    return () => {
      isMounted = false;
    };
  }, [dateRange, borough, provider, refreshKey, retryKey]);

  const reasonEntries = useMemo(() => {
    const counts = data?.reason_counts || {};
    const entries = Object.entries(counts).map(([name, count], index) => ({
      name,
      count: Number(count || 0),
      color: RULE_COLORS[name] || FALLBACK_COLORS[index % FALLBACK_COLORS.length],
    }));
    const totalTriggers = entries.reduce((sum, item) => sum + item.count, 0);
    return entries
      .map((item) => ({
        ...item,
        shareOfTriggers: totalTriggers > 0 ? Number(((item.count * 100) / totalTriggers).toFixed(1)) : 0,
      }))
      .sort((a, b) => b.count - a.count);
  }, [data]);

  if (isLoading && !data) {
    return <Loading message="Loading rule-based anomaly detection summary from FastAPI..." />;
  }

  if (error && !data) {
    return <ErrorState message={error} onRetry={() => setRetryKey((k) => k + 1)} />;
  }

  const totalTrips = Number(data?.total_trips || 0);
  const uniqueAnomalies = Number(data?.unique_anomaly_records || 0);
  const anomalyPercentage = Number(data?.anomaly_percentage ?? 0);
  const totalRuleTriggers = reasonEntries.reduce((sum, item) => sum + item.count, 0);
  const topRule = reasonEntries[0];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-800/80">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
              Anomaly Detection
            </h1>
            <Badge variant="rose" size="sm">
              PySpark Rule-Based Diagnostics
            </Badge>
          </div>
          <p className="text-sm text-slate-400 mt-1">
            Rule-based validation summary identifying invalid trip distance, duration, negative fares, and timestamp inconsistencies.
          </p>
        </div>

        <div className="px-3.5 py-1.5 rounded-xl bg-slate-900/90 border border-slate-800 text-xs font-mono text-slate-300">
          Detection Method: <span className="text-cyan-400">Spark Rule-Based Flags</span>
        </div>
      </div>

      {error && (
        <ErrorState message={error} onRetry={() => setRetryKey((k) => k + 1)} />
      )}

      {/* KPI Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KPICard
          title="Flagged Anomaly Records"
          value={formatCount(uniqueAnomalies)}
          unit="Unique Trips"
          trend={`${anomalyPercentage}%`}
          trendType="neutral"
          subtitle={`Out of ${formatCount(totalTrips)} total trips`}
          icon={AlertTriangle}
          accentColor="cyan"
          tooltip="Unique trip records matching one or more anomaly rules"
        />
        <KPICard
          title="Total Rule Triggers"
          value={formatCount(totalRuleTriggers)}
          unit="Flags"
          subtitle="A single trip may trigger multiple rules"
          icon={Activity}
          accentColor="amber"
          tooltip="Sum of individual rule counts across the 5 validation rules"
        />
        <KPICard
          title="Top Anomaly Rule"
          value={topRule ? topRule.name : 'Not available'}
          unit={topRule ? `${formatCount(topRule.count)}` : ''}
          subtitle={topRule ? `${topRule.shareOfTriggers}% of rule triggers` : 'No rule counts available'}
          icon={ShieldAlert}
          accentColor="emerald"
          tooltip="Most frequently triggered anomaly rule"
        />
        <KPICard
          title="Records Passing Rules"
          value={formatCount(Math.max(totalTrips - uniqueAnomalies, 0))}
          unit="Clean Trips"
          subtitle={`${(100 - anomalyPercentage).toFixed(2)}% clean rate`}
          icon={CheckCircle2}
          accentColor="purple"
          tooltip="Records with zero anomaly flags"
        />
      </div>

      {/* Anomaly Category Distribution & Unsupported Features Notice */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Category Breakdown */}
        <div className="lg:col-span-6">
          <ChartCard
            title="Rule-Based Anomaly Breakdown"
            subtitle="Counts per validation rule from /api/anomalies/summary"
            icon={ShieldAlert}
            badge={<Badge variant="primary" size="xs">{reasonEntries.length} Rules</Badge>}
          >
            {reasonEntries.length === 0 ? (
              <div className="h-64 flex items-center justify-center text-sm text-slate-400">
                Anomaly rule counts are not available.
              </div>
            ) : (
              <>
                <div className="h-52">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={reasonEntries}
                        cx="50%"
                        cy="50%"
                        innerRadius={45}
                        outerRadius={78}
                        paddingAngle={4}
                        dataKey="count"
                        nameKey="name"
                      >
                        {reasonEntries.map((entry, index) => (
                          <Cell
                            key={`cell-${entry.name}-${index}`}
                            fill={entry.color}
                            stroke="#111827"
                            strokeWidth={2}
                          />
                        ))}
                      </Pie>
                      <Tooltip
                        content={({ active, payload }) => {
                          if (active && payload && payload.length) {
                            const item = payload[0].payload;
                            return (
                              <div className="rounded-xl bg-[#0d1322] border border-slate-700 p-2.5 text-xs font-mono">
                                <div className="font-bold text-white">{item.name}</div>
                                <div className="text-cyan-400">
                                  Count: {formatCount(item.count)} ({item.shareOfTriggers}% of triggers)
                                </div>
                              </div>
                            );
                          }
                          return null;
                        }}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </div>

                <div className="space-y-1.5 mt-2">
                  {reasonEntries.map((cat) => (
                    <div
                      key={cat.name}
                      className="flex items-center justify-between p-2 rounded-lg bg-slate-900/60 border border-slate-800 text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: cat.color }} />
                        <span className="text-slate-300 font-medium">{cat.name}</span>
                      </div>
                      <div className="font-mono text-slate-100 font-bold">
                        {formatCount(cat.count)}{' '}
                        <span className="text-slate-500 font-normal">({cat.shareOfTriggers}%)</span>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </ChartCard>
        </div>

        {/* Unsupported Anomaly Details Notice */}
        <div className="lg:col-span-6 space-y-6">
          <ChartCard
            title="Localized Zone Demand Spikes"
            subtitle="Zone-level surge detection status"
            icon={Flame}
            badge={<Badge variant="amber" size="xs">Not Exported</Badge>}
          >
            <div className="py-12 px-4 text-center rounded-xl bg-slate-900/40 border border-dashed border-slate-800">
              <Info className="w-7 h-7 text-slate-500 mx-auto mb-2" />
              <p className="text-sm font-medium text-slate-300">
                Zone demand spike analytics are not available
              </p>
              <p className="text-xs text-slate-400 mt-1 max-w-md mx-auto">
                The backend anomaly detection pipeline exports aggregate rule-based summary counts only and does not compute localized zone demand spikes.
              </p>
            </div>
          </ChartCard>

          <ChartCard
            title="Individual Flagged Trip Audit Table"
            subtitle="Record-level anomaly inspection status"
            icon={AlertTriangle}
            badge={<Badge variant="amber" size="xs">Not Exported</Badge>}
          >
            <div className="py-12 px-4 text-center rounded-xl bg-slate-900/40 border border-dashed border-slate-800">
              <Info className="w-7 h-7 text-slate-500 mx-auto mb-2" />
              <p className="text-sm font-medium text-slate-300">
                Record-level anomaly logs are not served via the API
              </p>
              <p className="text-xs text-slate-400 mt-1 max-w-md mx-auto">
                To keep responses aggregated and lightweight, `/api/anomalies/summary` returns summary counts (`anomaly_summary.json`) rather than individual trip records.
              </p>
            </div>
          </ChartCard>
        </div>
      </div>
    </div>
  );
};

export default AnomalyDetection;
