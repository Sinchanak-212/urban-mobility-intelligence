import React, { useState, useEffect, useMemo } from 'react';
import {
  Clock,
  Calendar,
  MapPin,
  Building,
  Zap,
  Users
} from 'lucide-react';
import ChartCard from '../components/ChartCard';
import KPICard from '../components/KPICard';
import Loading from '../components/Loading';
import ErrorState from '../components/ErrorState';
import Badge from '../components/Badge';
import HourlyDemandChart from '../charts/HourlyDemandChart';
import BoroughComparisonChart from '../charts/BoroughComparisonChart';
import mobilityApi from '../services/api';
import { useAnalytics } from '../context/AnalyticsContext';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Cell
} from 'recharts';

const formatHour = (hour) => `${String(hour).padStart(2, '0')}:00`;
const formatCount = (value) => Number(value || 0).toLocaleString('en-US');

export const DemandIntelligence = () => {
  const { dateRange, borough, provider, refreshKey } = useAnalytics();
  const [hourlyData, setHourlyData] = useState(null);
  const [dailyData, setDailyData] = useState(null);
  const [zonesData, setZonesData] = useState(null);
  const [weekdayWeekendData, setWeekdayWeekendData] = useState(null);
  const [boroughBehaviour, setBoroughBehaviour] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);
  const [retryKey, setRetryKey] = useState(0);
  const [zoneView, setZoneView] = useState('pickup'); // 'pickup' | 'dropoff'

  useEffect(() => {
    let isMounted = true;
    setIsLoading(true);
    setError(null);

    Promise.all([
      mobilityApi.getDemandHourly({ dateRange, borough, provider }),
      mobilityApi.getDemandDaily({ dateRange, borough, provider }),
      mobilityApi.getDemandZones({ dateRange, borough, provider }),
      mobilityApi.getWeekdayWeekend({ dateRange, borough, provider }),
      mobilityApi.getBehaviourByBorough({ dateRange, borough, provider }),
    ])
      .then(([hourly, daily, zones, weekdayWeekend, behaviourByBorough]) => {
        if (isMounted) {
          setHourlyData(Array.isArray(hourly) ? hourly : []);
          setDailyData(Array.isArray(daily) ? daily : []);
          setZonesData(zones || { topPickupZones: [], boroughDemand: [], topDropoffZones: [] });
          setWeekdayWeekendData(Array.isArray(weekdayWeekend) ? weekdayWeekend : []);
          setBoroughBehaviour(Array.isArray(behaviourByBorough) ? behaviourByBorough : []);
          setIsLoading(false);
        }
      })
      .catch((err) => {
        if (isMounted) {
          setError(err.message || 'Unable to load demand intelligence analytics.');
          setIsLoading(false);
        }
      });

    return () => {
      isMounted = false;
    };
  }, [dateRange, borough, provider, refreshKey, retryKey]);

  const enrichedBoroughDemand = useMemo(() => {
    const base = zonesData?.boroughDemand ?? [];
    const behaviourMap = new Map(
      boroughBehaviour.map((item) => [item.pickup_borough, item])
    );

    const merged = base.map((b) => {
      const extra = behaviourMap.get(b.pickup_borough);
      return extra
        ? {
            ...b,
            avg_distance_miles: extra.avg_distance_miles,
            avg_duration_minutes: extra.avg_duration_minutes,
          }
        : b;
    });

    if (borough && borough !== 'all') {
      return merged.filter(
        (b) => (b.pickup_borough || '').toLowerCase() === borough.toLowerCase()
      );
    }
    return merged;
  }, [zonesData, boroughBehaviour, borough]);

  if (isLoading && !hourlyData) {
    return <Loading message="Loading hourly, daily, and borough demand analytics..." />;
  }

  if (error && !hourlyData) {
    return <ErrorState message={error} onRetry={() => setRetryKey((k) => k + 1)} />;
  }

  const hourly = hourlyData ?? [];
  const daily = dailyData ?? [];
  const topPickupZones = zonesData?.topPickupZones ?? [];
  const filteredPickupZones =
    borough && borough !== 'all'
      ? topPickupZones.filter(
          (z) => (z.pickup_borough || '').toLowerCase() === borough.toLowerCase()
        )
      : topPickupZones;

  const morningHours = hourly.filter((h) => h.pickup_hour >= 5 && h.pickup_hour <= 11);
  const eveningHours = hourly.filter((h) => h.pickup_hour >= 16 && h.pickup_hour <= 22);
  const morningPeak = [...morningHours].sort((a, b) => b.total_trips - a.total_trips)[0];
  const eveningPeak = [...eveningHours].sort((a, b) => b.total_trips - a.total_trips)[0];
  const busiestDay = [...daily].sort((a, b) => b.total_trips - a.total_trips)[0];

  const totalAllTrips = (zonesData?.boroughDemand ?? []).reduce(
    (sum, item) => sum + Number(item.total_trips || 0),
    0
  );

  const weekdayEntry = (weekdayWeekendData ?? []).find((d) => d.day_type === 'Weekday');
  const weekendEntry = (weekdayWeekendData ?? []).find((d) => d.day_type === 'Weekend');
  const wwTotal =
    Number(weekdayEntry?.total_trips || 0) + Number(weekendEntry?.total_trips || 0);
  const weekdayShare = wwTotal
    ? ((Number(weekdayEntry?.total_trips || 0) * 100) / wwTotal).toFixed(1)
    : null;
  const weekendShare = wwTotal
    ? ((Number(weekendEntry?.total_trips || 0) * 100) / wwTotal).toFixed(1)
    : null;

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-800/80">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
              Demand Intelligence
            </h1>
            <Badge variant="blue" size="sm">
              Temporal & Spatial Analysis
            </Badge>
          </div>
          <p className="text-sm text-slate-400 mt-1">
            Granular analysis of travel demand across hourly cycles, days of the week, NYC boroughs, and top pickup zones.
          </p>
        </div>
      </div>

      {error && (
        <ErrorState message={error} onRetry={() => setRetryKey((k) => k + 1)} />
      )}

      {/* Peak Demand Highlights */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KPICard
          title="Morning Peak Hour"
          value={morningPeak ? formatHour(morningPeak.pickup_hour) : 'Not available'}
          unit={morningPeak ? `${formatCount(morningPeak.total_trips)} trips` : ''}
          subtitle="Highest volume (05:00 - 11:00)"
          icon={Zap}
          accentColor="cyan"
          tooltip="Peak morning pickup hour from /api/demand/hourly"
        />
        <KPICard
          title="Evening Peak Hour"
          value={eveningPeak ? formatHour(eveningPeak.pickup_hour) : 'Not available'}
          unit={eveningPeak ? `${formatCount(eveningPeak.total_trips)} trips` : ''}
          subtitle="Highest volume (16:00 - 22:00)"
          icon={Clock}
          accentColor="blue"
          tooltip="Peak evening pickup hour from /api/demand/hourly"
        />
        <KPICard
          title="Busiest Day of Week"
          value={busiestDay?.day_name || 'Not available'}
          unit={busiestDay ? `${formatCount(busiestDay.total_trips)} trips` : ''}
          subtitle="Grouped total across dataset"
          icon={Calendar}
          accentColor="purple"
          tooltip="Day of week with highest aggregate trip volume from /api/demand/daily"
        />
        <KPICard
          title="Weekday vs Weekend"
          value={weekdayShare && weekendShare ? `${weekdayShare}% / ${weekendShare}%` : 'Not available'}
          unit="Volume Share"
          subtitle={
            weekdayEntry && weekendEntry
              ? `Avg/day: ${formatCount(weekdayEntry.average_trips_per_day)} vs ${formatCount(weekendEntry.average_trips_per_day)}`
              : 'From /api/demand/weekday-weekend'
          }
          icon={Users}
          accentColor="emerald"
          tooltip="Share of total trips and average trips per calendar day between weekdays and weekends"
        />
      </div>

      {/* Hourly Demand Section */}
      <ChartCard
        title="Hourly Transportation Demand (24-Hour Cycle)"
        subtitle="Total pickup volume aggregated by hour of day from PySpark analytics"
        icon={Clock}
        badge={<Badge variant="primary" size="xs">00:00 - 23:00</Badge>}
        infoTooltip="PySpark GroupBy hour(pickup_datetime) aggregated across HVFHV trip logs"
      >
        <HourlyDemandChart data={hourly} />
      </ChartCard>

      {/* Day of the Week & Borough Comparison */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Day of the Week Pattern */}
        <div className="lg:col-span-5">
          <ChartCard
            title="Weekly Demand by Day"
            subtitle="Total trips grouped by day of the week"
            icon={Calendar}
            badge={<Badge variant="indigo" size="xs">Mon - Sun</Badge>}
          >
            <div className="w-full h-72">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={daily} margin={{ top: 10, right: 10, left: -10, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1f2d42" vertical={false} />
                  <XAxis dataKey="day_name" stroke="#64748b" tick={{ fill: '#94a3b8', fontSize: 11 }} />
                  <YAxis
                    stroke="#64748b"
                    tick={{ fill: '#94a3b8', fontSize: 11 }}
                    tickFormatter={(v) =>
                      v >= 1000000 ? `${(v / 1000000).toFixed(1)}M` : `${Math.round(v / 1000)}k`
                    }
                  />
                  <Tooltip
                    content={({ active, payload, label }) => {
                      if (active && payload && payload.length) {
                        const item = payload[0].payload;
                        return (
                          <div className="rounded-xl bg-[#0d1322] border border-slate-700 p-3 shadow-xl text-xs font-mono">
                            <p className="font-bold text-slate-100 font-sans mb-1">{label}</p>
                            <div className="text-cyan-400">
                              Trips: {(item.total_trips ?? 0).toLocaleString()}
                            </div>
                          </div>
                        );
                      }
                      return null;
                    }}
                  />
                  <Bar dataKey="total_trips" fill="#3b82f6" radius={[4, 4, 0, 0]}>
                    {daily.map((d, index) => (
                      <Cell
                        key={`cell-${d.day_number ?? index}`}
                        fill={
                          d.day_name === busiestDay?.day_name ||
                          d.day_name === 'Saturday' ||
                          d.day_name === 'Friday'
                            ? '#06b6d4'
                            : '#1e293b'
                        }
                        stroke={
                          d.day_name === busiestDay?.day_name ||
                          d.day_name === 'Saturday' ||
                          d.day_name === 'Friday'
                            ? '#38bdf8'
                            : '#334155'
                        }
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </ChartCard>
        </div>

        {/* Borough-Wise Demand Breakdown */}
        <div className="lg:col-span-7">
          <ChartCard
            title="Borough-Wise Transportation Demand"
            subtitle={
              borough === 'all'
                ? 'Distribution across pickup boroughs from Spark SQL analytics'
                : `Filtered by borough: ${borough}`
            }
            icon={Building}
            badge={<Badge variant="primary" size="xs">Borough Breakdown</Badge>}
          >
            <BoroughComparisonChart data={enrichedBoroughDemand} />
          </ChartCard>
        </div>
      </div>

      {/* Top Zones Table */}
      <ChartCard
        title={`Top ${zoneView === 'pickup' ? 'Pickup' : 'Drop-off'} Zones`}
        subtitle={
          zoneView === 'pickup'
            ? 'Ranked pickup zones from /api/demand/top-zones (top 15 exported)'
            : 'Drop-off zone rankings are not provided by the current backend API'
        }
        icon={MapPin}
        action={
          <div className="flex rounded-lg bg-slate-900 border border-slate-800 p-0.5 text-xs">
            <button
              onClick={() => setZoneView('pickup')}
              className={`px-3 py-1 rounded-md font-medium transition-all ${
                zoneView === 'pickup'
                  ? 'bg-cyan-500 text-slate-900 font-semibold shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Top Pickups
            </button>
            <button
              onClick={() => setZoneView('dropoff')}
              className={`px-3 py-1 rounded-md font-medium transition-all ${
                zoneView === 'dropoff'
                  ? 'bg-cyan-500 text-slate-900 font-semibold shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Top Drop-offs
            </button>
          </div>
        }
      >
        {zoneView === 'dropoff' ? (
          <div className="py-10 text-center text-sm text-slate-400">
            Top drop-off zone rankings are not exported by the backend analytics pipeline. Switch to Top Pickups to view verified zone demand.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400 font-semibold tracking-wider uppercase text-[11px]">
                  <th className="py-3 px-3">Rank</th>
                  <th className="py-3 px-3">Zone Name</th>
                  <th className="py-3 px-3">Borough</th>
                  <th className="py-3 px-3 text-right">Pickup Trips</th>
                  <th className="py-3 px-3 text-right">Dataset Share</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 font-mono">
                {filteredPickupZones.length === 0 ? (
                  <tr>
                    <td colSpan="5" className="py-6 px-3 text-center text-slate-400 font-sans">
                      No pickup zones match the current borough filter.
                    </td>
                  </tr>
                ) : (
                  filteredPickupZones.map((z, index) => {
                    const share =
                      totalAllTrips > 0
                        ? `${((Number(z.total_pickups || 0) * 100) / totalAllTrips).toFixed(2)}%`
                        : 'Not available';
                    return (
                      <tr
                        key={`${z.pickup_borough}-${z.pickup_zone}`}
                        className="hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-3 px-3">
                          <span className="w-5 h-5 rounded bg-slate-800 text-cyan-400 font-bold inline-flex items-center justify-center text-[10px]">
                            {index + 1}
                          </span>
                        </td>
                        <td className="py-3 px-3 font-sans font-bold text-slate-200">
                          {z.pickup_zone}
                        </td>
                        <td className="py-3 px-3">
                          <span className="px-2 py-0.5 rounded-full text-[10px] bg-slate-800 text-slate-300 font-sans">
                            {z.pickup_borough}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right text-slate-100 font-bold">
                          {formatCount(z.total_pickups)}
                        </td>
                        <td className="py-3 px-3 text-right text-cyan-400 font-medium">
                          {share}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </ChartCard>
    </div>
  );
};

export default DemandIntelligence;
