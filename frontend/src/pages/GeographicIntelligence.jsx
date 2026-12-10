import React, { useState, useEffect, useMemo } from 'react';
import {
  MapPin,
  Navigation,
  Layers,
  Building,
  Flame,
  Info,
  BarChart3,
  Clock,
  Hexagon,
  Activity,
  Compass,
  Route as RouteIcon
} from 'lucide-react';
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
import NYCZoneMap from '../maps/NYCZoneMap';
import BoroughComparisonChart from '../charts/BoroughComparisonChart';
import ChartCard from '../components/ChartCard';
import KPICard from '../components/KPICard';
import Badge from '../components/Badge';
import Loading from '../components/Loading';
import ErrorState from '../components/ErrorState';
import mobilityApi from '../services/api';
import { useAnalytics } from '../context/AnalyticsContext';
import { TAXI_ZONES, NYC_BOROUGHS } from '../data/nycGeoData';
import { matchZoneToCentroid, normalizeZoneName } from '../utils/geoHelpers';

const formatCount = (value) => Number(value || 0).toLocaleString('en-US');

const TIME_PRESETS = [
  { id: 'all', label: 'All Day (24h)', hours: null },
  { id: 'morning', label: 'Morning (06–11)', hours: [6, 7, 8, 9, 10, 11] },
  { id: 'afternoon', label: 'Afternoon (12–16)', hours: [12, 13, 14, 15, 16] },
  { id: 'evening', label: 'Evening (17–21)', hours: [17, 18, 19, 20, 21] },
  { id: 'night', label: 'Night (22–05)', hours: [22, 23, 0, 1, 2, 3, 4, 5] },
];

export const GeographicIntelligence = () => {
  const { borough, setBorough, searchQuery, refreshKey } = useAnalytics();

  const [layers, setLayers] = useState({
    bubbles: true,
    hexagons: false,
    heatmap: false,
    routes: true,
    boroughs: true,
  });

  const [timeSelection, setTimeSelection] = useState({
    mode: 'all', // 'all' | 'preset' | 'hour'
    presetId: 'all',
    hour: 18,
  });

  const [routeMode, setRouteMode] = useState('interzone'); // 'interzone' | 'top'
  const [selectedZone, setSelectedZone] = useState(null);
  const [selectedRoute, setSelectedRoute] = useState(null);

  const [overview, setOverview] = useState(null);
  const [referenceZones, setReferenceZones] = useState(TAXI_ZONES);
  const [topPickupZones, setTopPickupZones] = useState([]);
  const [boroughDemand, setBoroughDemand] = useState([]);
  const [boroughBehaviour, setBoroughBehaviour] = useState([]);
  const [hourlyDemand, setHourlyDemand] = useState([]);
  const [hourlyBehaviour, setHourlyBehaviour] = useState([]);
  const [topRoutes, setTopRoutes] = useState([]);
  const [interzoneRoutes, setInterzoneRoutes] = useState([]);
  const [crossBorough, setCrossBorough] = useState(null);

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);
  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    let isMounted = true;
    setIsLoading(true);
    setError(null);

    Promise.all([
      mobilityApi.getOverview(),
      mobilityApi.getDemandZones(),
      mobilityApi.getBehaviourByBorough(),
      mobilityApi.getDemandHourly(),
      mobilityApi.getBehaviourByHour(),
      mobilityApi.getGeoHotspots({ borough: 'all' }),
      mobilityApi.getMobilityRoutes(),
      mobilityApi.getInterzoneRoutes(),
      mobilityApi.getCrossBoroughDemand(),
    ])
      .then(([
        overviewRes,
        zonesDataRes,
        behaviourByBoroughRes,
        hourlyRes,
        hourlyBehaviourRes,
        refZonesRes,
        routesRes,
        interzoneRes,
        crossRes,
      ]) => {
        if (isMounted) {
          setOverview(overviewRes || null);
          setTopPickupZones(
            Array.isArray(zonesDataRes?.topPickupZones)
              ? zonesDataRes.topPickupZones
              : []
          );
          setBoroughDemand(
            Array.isArray(zonesDataRes?.boroughDemand)
              ? zonesDataRes.boroughDemand
              : []
          );
          setBoroughBehaviour(
            Array.isArray(behaviourByBoroughRes) ? behaviourByBoroughRes : []
          );
          setHourlyDemand(Array.isArray(hourlyRes) ? hourlyRes : []);
          setHourlyBehaviour(
            Array.isArray(hourlyBehaviourRes) ? hourlyBehaviourRes : []
          );
          setReferenceZones(Array.isArray(refZonesRes) ? refZonesRes : []);
          setTopRoutes(Array.isArray(routesRes) ? routesRes : []);
          setInterzoneRoutes(Array.isArray(interzoneRes) ? interzoneRes : []);
          setCrossBorough(crossRes || null);
          setIsLoading(false);
        }
      })
      .catch((err) => {
        if (isMounted) {
          setError(err.message || 'Unable to load geographic analytics.');
          setIsLoading(false);
        }
      });

    return () => {
      isMounted = false;
    };
  }, [refreshKey, retryKey]);

  const toggleLayer = (key) => {
    setLayers((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const totalDatasetTrips = useMemo(() => {
    if (Number.isFinite(Number(overview?.total_trips)) && Number(overview?.total_trips) > 0) {
      return Number(overview.total_trips);
    }
    return boroughDemand.reduce((sum, b) => sum + Number(b.total_trips || 0), 0);
  }, [overview, boroughDemand]);

  const timeMetrics = useMemo(() => {
    if (!hourlyDemand.length) {
      return {
        label: 'All Day (24h)',
        timeScale: 1,
        citywideTrips: totalDatasetTrips,
        avgDuration: null,
        avgDistance: null,
      };
    }

    const totalHourly = hourlyDemand.reduce((sum, h) => sum + Number(h.total_trips || 0), 0);
    const avgPerHour = totalHourly / hourlyDemand.length;

    let selectedHours = null;
    let label = 'All Day (24h)';
    if (timeSelection.mode === 'hour') {
      selectedHours = [timeSelection.hour];
      label = `${String(timeSelection.hour).padStart(2, '0')}:00`;
    } else if (timeSelection.mode === 'preset') {
      const preset = TIME_PRESETS.find((p) => p.id === timeSelection.presetId);
      if (preset && preset.hours) {
        selectedHours = preset.hours;
        label = preset.label;
      }
    }

    if (!selectedHours) {
      return {
        label,
        timeScale: 1,
        citywideTrips: totalHourly || totalDatasetTrips,
        avgDuration: null,
        avgDistance: null,
      };
    }

    const hourSet = new Set(selectedHours);
    const matchingHourly = hourlyDemand.filter((h) => hourSet.has(Number(h.pickup_hour)));
    const matchingBehaviour = hourlyBehaviour.filter((h) => hourSet.has(Number(h.pickup_hour)));

    const windowTrips = matchingHourly.reduce((sum, h) => sum + Number(h.total_trips || 0), 0);
    const windowAvgPerHour = matchingHourly.length > 0 ? windowTrips / matchingHourly.length : avgPerHour;
    const timeScale = avgPerHour > 0 ? windowAvgPerHour / avgPerHour : 1;

    const totalBehTrips = matchingBehaviour.reduce((sum, h) => sum + Number(h.total_trips || 0), 0);
    const avgDuration =
      totalBehTrips > 0
        ? matchingBehaviour.reduce(
            (sum, h) => sum + Number(h.avg_duration_minutes || 0) * Number(h.total_trips || 0),
            0
          ) / totalBehTrips
        : null;
    const avgDistance =
      totalBehTrips > 0
        ? matchingBehaviour.reduce(
            (sum, h) => sum + Number(h.avg_distance_miles || 0) * Number(h.total_trips || 0),
            0
          ) / totalBehTrips
        : null;

    return {
      label,
      timeScale,
      citywideTrips: windowTrips,
      avgDuration,
      avgDistance,
    };
  }, [hourlyDemand, hourlyBehaviour, timeSelection, totalDatasetTrips]);

  const enrichedBoroughDemand = useMemo(() => {
    const behaviourMap = new Map(
      boroughBehaviour.map((item) => [item.pickup_borough, item])
    );

    const merged = boroughDemand.map((b) => {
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
  }, [boroughDemand, boroughBehaviour, borough]);

  const allRoutesCombined = useMemo(() => {
    const merged = [...interzoneRoutes, ...topRoutes];
    const seen = new Set();
    return merged.filter((r) => {
      const key = `${r.pickup_borough}:${r.pickup_zone}->${r.dropoff_borough}:${r.dropoff_zone}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [interzoneRoutes, topRoutes]);

  const mapZones = useMemo(() => {
    const query = (searchQuery || '').trim().toLowerCase();
    return referenceZones
      .filter(
        (ref) =>
          !query ||
          (ref.name || '').toLowerCase().includes(query) ||
          (ref.borough || '').toLowerCase().includes(query)
      )
      .map((ref) => {
        const idx = topPickupZones.findIndex(
          (bz) =>
            matchZoneToCentroid(bz.pickup_zone, bz.pickup_borough, [ref]) !== null
        );
        const matched = idx >= 0 ? topPickupZones[idx] : null;
        const share =
          matched && totalDatasetTrips > 0
            ? `${((Number(matched.total_pickups || 0) * 100) / totalDatasetTrips).toFixed(2)}%`
            : null;

        const matchingRoutes = allRoutesCombined.filter(
          (r) =>
            matchZoneToCentroid(r.pickup_zone, r.pickup_borough, [ref]) !== null
        );
        const topDestination =
          [...matchingRoutes].sort(
            (a, b) => Number(b.total_trips || 0) - Number(a.total_trips || 0)
          )[0] || null;

        const backendPickups = matched ? Number(matched.total_pickups) : null;
        const displayPickups =
          backendPickups !== null
            ? Math.round(backendPickups * timeMetrics.timeScale)
            : null;

        return {
          ...ref,
          backendPickups,
          displayPickups,
          backendRank: matched ? idx + 1 : null,
          backendShare: share,
          backendMatchedName: matched ? matched.pickup_zone : null,
          topDestination,
          relatedRoutes: matchingRoutes,
        };
      });
  }, [referenceZones, topPickupZones, totalDatasetTrips, allRoutesCombined, searchQuery, timeMetrics.timeScale]);

  const activeRoutes = useMemo(() => {
    const source = routeMode === 'interzone' ? interzoneRoutes : topRoutes;
    const query = (searchQuery || '').trim().toLowerCase();

    return source.filter((r) => {
      const matchesBorough =
        !borough ||
        borough === 'all' ||
        (r.pickup_borough || '').toLowerCase() === borough.toLowerCase() ||
        (r.dropoff_borough || '').toLowerCase() === borough.toLowerCase();
      const matchesQuery =
        !query ||
        (r.pickup_zone || '').toLowerCase().includes(query) ||
        (r.dropoff_zone || '').toLowerCase().includes(query) ||
        (r.pickup_borough || '').toLowerCase().includes(query) ||
        (r.dropoff_borough || '').toLowerCase().includes(query);
      return matchesBorough && matchesQuery;
    });
  }, [routeMode, topRoutes, interzoneRoutes, borough, searchQuery]);

  const mappedRoutes = useMemo(() => {
    return interzoneRoutes
      .map((route) => {
        const origin = matchZoneToCentroid(
          route.pickup_zone,
          route.pickup_borough,
          referenceZones
        );
        const destination = matchZoneToCentroid(
          route.dropoff_zone,
          route.dropoff_borough,
          referenceZones
        );
        if (!origin || !destination || origin.id === destination.id) {
          return null;
        }
        return {
          ...route,
          key: `${origin.id}->${destination.id}:${normalizeZoneName(route.pickup_zone)}`,
          origin,
          destination,
        };
      })
      .filter(Boolean);
  }, [interzoneRoutes, referenceZones]);

  const rankedTopZones = useMemo(() => {
    const query = (searchQuery || '').trim().toLowerCase();
    return topPickupZones
      .slice(0, 15)
      .map((z, idx) => {
        const matchedRef =
          matchZoneToCentroid(z.pickup_zone, z.pickup_borough, referenceZones) || null;
        const share =
          totalDatasetTrips > 0
            ? `${((Number(z.total_pickups || 0) * 100) / totalDatasetTrips).toFixed(2)}%`
            : null;
        return {
          ...z,
          rank: idx + 1,
          share,
          matchedRef,
        };
      })
      .filter((z) => {
        const matchesBorough =
          !borough ||
          borough === 'all' ||
          (z.pickup_borough || '').toLowerCase() === borough.toLowerCase();
        const matchesSearch =
          !query ||
          (z.pickup_zone || '').toLowerCase().includes(query) ||
          (z.pickup_borough || '').toLowerCase().includes(query);
        return matchesBorough && matchesSearch;
      });
  }, [topPickupZones, referenceZones, totalDatasetTrips, borough, searchQuery]);

  if (isLoading && !overview && topRoutes.length === 0) {
    return <Loading message="Loading interactive geographic analytics..." />;
  }

  if (error && !overview && topRoutes.length === 0) {
    return <ErrorState message={error} onRetry={() => setRetryKey((k) => k + 1)} />;
  }

  const isPreviewData =
    Boolean(overview?.is_synthetic_preview) ||
    (overview?.period || '').toLowerCase().includes('preview') ||
    (overview?.dataset || '').toLowerCase().includes('preview');

  const sortedAllBoroughs = [...boroughDemand].sort(
    (a, b) => Number(b.total_trips || 0) - Number(a.total_trips || 0)
  );
  const selectedBoroughEntry =
    borough && borough !== 'all'
      ? enrichedBoroughDemand.find(
          (b) => (b.pickup_borough || '').toLowerCase() === borough.toLowerCase()
        )
      : null;

  const topBorough = sortedAllBoroughs[0];
  const topZone = rankedTopZones[0] || topPickupZones[0];
  const mappedHotspotsCount = mapZones.filter((z) => Number.isFinite(z.backendPickups)).length;
  const scopedTrips = selectedBoroughEntry
    ? Number(selectedBoroughEntry.total_trips || 0)
    : totalDatasetTrips;
  const crossBoroughFlows = Array.isArray(crossBorough?.flows) ? crossBorough.flows : [];

  const syncedSelectedZone =
    selectedZone ? mapZones.find((z) => z.id === selectedZone.id) || selectedZone : null;

  const selectedZoneRoutes = syncedSelectedZone
    ? allRoutesCombined.filter(
        (r) =>
          matchZoneToCentroid(r.pickup_zone, r.pickup_borough, [syncedSelectedZone]) !== null ||
          matchZoneToCentroid(r.dropoff_zone, r.dropoff_borough, [syncedSelectedZone]) !== null
      )
    : [];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-800/80">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
              Geographic Intelligence
            </h1>
            <Badge variant="emerald" size="sm">
              Interactive Spatial Map
            </Badge>
            {isPreviewData && (
              <Badge variant="amber" size="sm">
                SAMPLE DATA · Synthetic Preview
              </Badge>
            )}
          </div>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">
            Multi-layer NYC mobility explorer with proportional demand bubbles, hex density, heatmap, animated O-D corridors, and hourly demand context.
          </p>
        </div>

        {/* Borough Highlight Selector */}
        <div className="flex flex-wrap items-center gap-1.5">
          {NYC_BOROUGHS.map((b) => (
            <button
              key={b.id}
              onClick={() => setBorough(b.id)}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-all border ${
                borough === b.id
                  ? 'bg-cyan-500 text-slate-950 border-cyan-400 font-semibold shadow-sm'
                  : 'bg-slate-900/90 text-slate-300 border-slate-800 hover:border-slate-700 hover:text-white'
              }`}
            >
              {b.id === 'all' ? 'All Boroughs' : b.name}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <ErrorState message={error} onRetry={() => setRetryKey((k) => k + 1)} />
      )}

      {/* Compact KPI Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KPICard
          title={borough && borough !== 'all' ? `${borough} Trips` : 'Total Mapped Trips'}
          value={formatCount(scopedTrips)}
          unit="trips"
          subtitle={
            isPreviewData
              ? 'Synthetic sample dataset'
              : `${formatCount(crossBorough?.total_cross_borough_trips)} cross-borough`
          }
          icon={MapPin}
          accentColor="cyan"
          tooltip="Total trips from /api/overview (or selected borough from /api/demand/boroughs)"
        />
        <KPICard
          title="Highest-Demand Borough"
          value={topBorough?.pickup_borough || 'Not available'}
          unit={topBorough ? `${topBorough.percentage}%` : ''}
          subtitle={topBorough ? `${formatCount(topBorough.total_trips)} pickups` : 'From /api/demand/boroughs'}
          icon={Building}
          accentColor="blue"
          tooltip="Top borough by pickup count (/api/demand/boroughs)"
        />
        <KPICard
          title="Highest-Demand Zone"
          value={topZone?.pickup_zone || 'Not available'}
          unit={topZone ? `${formatCount(topZone.total_pickups)}` : ''}
          subtitle={topZone ? `${topZone.pickup_borough} · Rank #1` : 'From /api/demand/top-zones'}
          icon={Flame}
          accentColor="amber"
          tooltip="Highest pickup volume zone (/api/demand/top-zones)"
        />
        <KPICard
          title="Mapped Zones"
          value={`${mappedHotspotsCount} / ${mapZones.length}`}
          unit="zones"
          subtitle={`${mappedHotspotsCount} Top-15 matched · ${mappedRoutes.length} O-D flows`}
          icon={Compass}
          accentColor="emerald"
          tooltip="Top 15 backend pickup zones matched to the 35 NYC TLC reference centroids"
        />
      </div>

      {/* Layer Switcher & Time Explorer Control Bar */}
      <div className="rounded-xl bg-[#111827]/90 border border-slate-800/80 p-4 space-y-3">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          {/* Layer Toggles */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mr-1 flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-cyan-400" />
              Map Layers:
            </span>

            <button
              onClick={() => toggleLayer('bubbles')}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1.5 transition-all ${
                layers.bubbles
                  ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40'
                  : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200'
              }`}
            >
              <MapPin className="w-3.5 h-3.5" />
              Demand Bubbles
            </button>

            <button
              onClick={() => toggleLayer('hexagons')}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1.5 transition-all ${
                layers.hexagons
                  ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40'
                  : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200'
              }`}
            >
              <Hexagon className="w-3.5 h-3.5" />
              Hexagon Density
            </button>

            <button
              onClick={() => toggleLayer('heatmap')}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1.5 transition-all ${
                layers.heatmap
                  ? 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                  : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200'
              }`}
            >
              <Flame className="w-3.5 h-3.5" />
              Heatmap
            </button>

            <button
              onClick={() => toggleLayer('routes')}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1.5 transition-all ${
                layers.routes
                  ? 'bg-[#FF9F43]/15 text-[#FF9F43] border-[#FF9F43]/50'
                  : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200'
              }`}
            >
              <RouteIcon className="w-3.5 h-3.5" />
              O-D Routes ({mappedRoutes.length})
            </button>

            <button
              onClick={() => toggleLayer('boroughs')}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1.5 transition-all ${
                layers.boroughs
                  ? 'bg-indigo-500/15 text-indigo-300 border-indigo-500/40'
                  : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200'
              }`}
            >
              <Building className="w-3.5 h-3.5" />
              Borough Highlight
            </button>
          </div>

          {/* Time Exploration Presets */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mr-1 flex items-center gap-1">
              <Clock className="w-3.5 h-3.5 text-cyan-400" />
              Time Window:
            </span>
            {TIME_PRESETS.map((preset) => {
              const isActive =
                (preset.id === 'all' && timeSelection.mode === 'all') ||
                (timeSelection.mode === 'preset' && timeSelection.presetId === preset.id);
              return (
                <button
                  key={preset.id}
                  onClick={() =>
                    setTimeSelection({
                      mode: preset.id === 'all' ? 'all' : 'preset',
                      presetId: preset.id,
                      hour: timeSelection.hour,
                    })
                  }
                  className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-all ${
                    isActive
                      ? 'bg-cyan-500 text-slate-950 border-cyan-400 font-semibold'
                      : 'bg-slate-900 text-slate-300 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Hour Slider + Citywide Hourly Metric Readout */}
        <div className="pt-2.5 border-t border-slate-800/80 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-3 flex-1 min-w-[240px]">
            <label htmlFor="umi-hour-slider" className="text-xs text-slate-300 font-mono whitespace-nowrap">
              Hour Slider: <strong className="text-cyan-400">{timeSelection.mode === 'hour' ? `${String(timeSelection.hour).padStart(2, '0')}:00` : timeMetrics.label}</strong>
            </label>
            <input
              id="umi-hour-slider"
              type="range"
              min={0}
              max={23}
              step={1}
              value={timeSelection.hour}
              onChange={(e) =>
                setTimeSelection({
                  mode: 'hour',
                  presetId: 'all',
                  hour: Number(e.target.value),
                })
              }
              className="w-full max-w-xs accent-cyan-400 cursor-pointer"
            />
            {timeSelection.mode !== 'all' && (
              <button
                onClick={() =>
                  setTimeSelection({ mode: 'all', presetId: 'all', hour: 18 })
                }
                className="text-[11px] px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 whitespace-nowrap"
              >
                Reset 24h
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs font-mono text-slate-300">
            <span>
              Citywide Trips: <strong className="text-white">{formatCount(timeMetrics.citywideTrips)}</strong>
            </span>
            <span className="text-slate-600">|</span>
            <span>
              Hourly Ratio: <strong className="text-cyan-400">{timeMetrics.timeScale.toFixed(2)}&times;</strong> avg hour
            </span>
            {timeMetrics.avgDuration !== null && (
              <>
                <span className="text-slate-600">|</span>
                <span className="text-indigo-300">
                  Avg: {timeMetrics.avgDuration.toFixed(1)} min · {timeMetrics.avgDistance.toFixed(2)} mi
                </span>
              </>
            )}
          </div>
        </div>

        <p className="text-[11px] text-slate-400 flex items-start gap-1.5">
          <Info className="w-3.5 h-3.5 text-cyan-400 shrink-0 mt-0.5" />
          <span>
            <strong>Data scope note:</strong> Hourly demand (<code className="text-slate-300">/api/demand/hourly</code>) is citywide only—per-zone hourly data is not exported by the backend, so time selection scales map intensity uniformly using the citywide hourly ratio while zone tooltips keep exact 24h totals. Official NYC GeoJSON polygons are not bundled locally; coordinates reflect the {TAXI_ZONES.length} TLC reference centroids.
          </span>
        </p>
      </div>

      {/* Main Interactive Map + Inspector Side Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-8 rounded-xl overflow-hidden border border-slate-800 shadow-2xl">
          <div className="bg-[#0f172a] px-4 py-2.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-slate-300">
              <Activity className="w-4 h-4 text-cyan-400" />
              <span className="font-semibold text-slate-200">NYC Mobility Spatial Canvas</span>
              <span className="text-slate-500">|</span>
              <span className="text-slate-400">
                {borough === 'all' ? 'All 5 Boroughs' : borough} · {timeMetrics.label}
              </span>
            </div>
            <div className="text-[11px] font-mono text-cyan-400">
              Click any bubble, hex cell, or route
            </div>
          </div>

          <NYCZoneMap
            selectedBorough={borough}
            highlightZoneId={syncedSelectedZone?.id}
            selectedRouteKey={selectedRoute?.key}
            onSelectZone={(zone) => {
              setSelectedZone(zone);
              setSelectedRoute(null);
            }}
            onSelectRoute={(route) => {
              setSelectedRoute(route);
            }}
            zones={mapZones}
            mappedRoutes={mappedRoutes}
            layers={layers}
            timeScale={timeMetrics.timeScale}
            timeLabel={timeMetrics.label}
            boroughSummary={selectedBoroughEntry}
          />
        </div>

        {/* Interactive Zone / Route Details & Cross-Borough Flows */}
        <div className="lg:col-span-4 space-y-5">
          <ChartCard
            title={selectedRoute ? 'Selected Route Corridor' : 'Zone Information Panel'}
            subtitle={
              selectedRoute
                ? `${selectedRoute.pickup_borough} → ${selectedRoute.dropoff_borough}`
                : syncedSelectedZone
                ? `TLC Zone #${syncedSelectedZone.id}`
                : 'Select a demand bubble or route'
            }
            icon={selectedRoute ? RouteIcon : MapPin}
            badge={
              <Badge variant={selectedRoute ? 'amber' : 'indigo'} size="xs">
                {selectedRoute ? 'O-D Route' : 'Interactive'}
              </Badge>
            }
          >
            {selectedRoute ? (
              <div className="space-y-3">
                <div className="p-3.5 rounded-xl bg-slate-900/80 border border-slate-800 space-y-2">
                  <div className="text-sm font-bold text-white">
                    {selectedRoute.pickup_zone} &rarr; {selectedRoute.dropoff_zone}
                  </div>
                  <div className="text-xs text-slate-400">
                    {selectedRoute.pickup_borough} &rarr; {selectedRoute.dropoff_borough}
                  </div>
                  <div className="pt-2 border-t border-slate-800 flex justify-between text-xs font-mono">
                    <span className="text-slate-400">Route Volume:</span>
                    <span className="text-cyan-300 font-bold">
                      {formatCount(selectedRoute.total_trips)} trips
                    </span>
                  </div>
                </div>
                <button
                  onClick={() => setSelectedRoute(null)}
                  className="text-xs text-cyan-400 hover:text-cyan-300 underline"
                >
                  Back to zone inspector
                </button>
              </div>
            ) : syncedSelectedZone ? (
              <div className="space-y-3">
                <div className="p-3.5 rounded-xl bg-slate-900/80 border border-slate-800">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-mono text-cyan-400">
                      TLC Zone #{syncedSelectedZone.id}
                    </span>
                    <Badge variant="blue" size="xs">
                      {syncedSelectedZone.borough}
                    </Badge>
                  </div>
                  <h4 className="text-base font-bold text-white mt-1">
                    {syncedSelectedZone.name}
                  </h4>
                  <p className="text-xs text-slate-400 mt-0.5">{syncedSelectedZone.type}</p>

                  <div className="mt-3 pt-3 border-t border-slate-800 space-y-1.5 text-xs font-mono">
                    <div className="flex justify-between">
                      <span className="text-slate-400">Pickup Count:</span>
                      <span
                        className={
                          Number.isFinite(syncedSelectedZone.backendPickups)
                            ? 'text-cyan-300 font-bold'
                            : 'text-slate-400'
                        }
                      >
                        {Number.isFinite(syncedSelectedZone.backendPickups)
                          ? formatCount(syncedSelectedZone.backendPickups)
                          : 'Outside Top 15 export'}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">Demand Rank:</span>
                      <span className="text-slate-200">
                        {syncedSelectedZone.backendRank
                          ? `#${syncedSelectedZone.backendRank} (${syncedSelectedZone.backendShare})`
                          : 'Not ranked in Top 15'}
                      </span>
                    </div>
                    <div className="flex justify-between text-[11px] text-slate-500">
                      <span>Coordinates:</span>
                      <span>
                        {Number(syncedSelectedZone.lat).toFixed(4)},{' '}
                        {Number(syncedSelectedZone.lng).toFixed(4)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Connected Popular Routes
                  </div>
                  {selectedZoneRoutes.length === 0 ? (
                    <p className="text-xs text-slate-400 p-2.5 rounded-lg bg-slate-900/50 border border-slate-800">
                      No Top-15 routes recorded for this zone.
                    </p>
                  ) : (
                    selectedZoneRoutes.slice(0, 3).map((r, idx) => (
                      <div
                        key={`${r.pickup_zone}-${r.dropoff_zone}-${idx}`}
                        className="flex items-center justify-between p-2 rounded-lg bg-slate-900/60 border border-slate-800 text-xs"
                      >
                        <span className="text-slate-200 truncate pr-2">
                          {r.pickup_zone} &rarr; {r.dropoff_zone}
                        </span>
                        <span className="font-mono text-cyan-400 font-bold shrink-0">
                          {formatCount(r.total_trips)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            ) : (
              <div className="h-48 flex flex-col items-center justify-center text-center p-4 rounded-xl bg-slate-900/40 border border-dashed border-slate-800">
                <MapPin className="w-7 h-7 text-slate-600 mb-2" />
                <h4 className="text-xs font-semibold text-slate-300">No Zone or Route Selected</h4>
                <p className="text-[11px] text-slate-500 mt-1 max-w-xs">
                  Click a demand bubble, hex cell, curved route, or Top 15 table row to inspect its pickup count, rank, and connected destinations.
                </p>
              </div>
            )}
          </ChartCard>

          <ChartCard
            title="Cross-Borough Flows"
            subtitle="From /api/demand/cross-borough"
            icon={Navigation}
            badge={<Badge variant="primary" size="xs">{formatCount(crossBorough?.total_cross_borough_trips)}</Badge>}
          >
            <div className="space-y-2">
              {crossBoroughFlows.length === 0 ? (
                <p className="text-xs text-slate-400">Cross-borough flow data is not available.</p>
              ) : (
                crossBoroughFlows.slice(0, 5).map((flow) => (
                  <div
                    key={`${flow.pickup_borough}-${flow.dropoff_borough}`}
                    className="flex items-center justify-between p-2.5 rounded-lg bg-slate-900/60 border border-slate-800 text-xs"
                  >
                    <span className="text-slate-200 font-medium">
                      {flow.pickup_borough} &rarr; {flow.dropoff_borough}
                    </span>
                    <span className="font-mono text-cyan-400 font-bold">
                      {formatCount(flow.total_trips)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </ChartCard>
        </div>
      </div>

      {/* Borough-Wise Demand Comparison */}
      <ChartCard
        title="Borough-Wise Demand Comparison"
        subtitle={
          borough === 'all'
            ? 'Trip volume, percentage share, and average travel metrics across NYC boroughs'
            : `Filtered to ${borough}`
        }
        icon={Building}
        badge={<Badge variant="primary" size="xs">Backend JSON</Badge>}
      >
        <BoroughComparisonChart data={enrichedBoroughDemand} />
      </ChartCard>

      {/* Top 15 Pickup Zones: Chart + Ranked Table */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6">
          <ChartCard
            title="Top 15 Pickup Zones"
            subtitle="Ranked pickup volume from /api/demand/top-zones"
            icon={BarChart3}
            badge={<Badge variant="amber" size="xs">Top {rankedTopZones.length}</Badge>}
          >
            {rankedTopZones.length === 0 ? (
              <div className="h-96 flex items-center justify-center text-sm text-slate-400">
                No pickup zones match the current filter.
              </div>
            ) : (
              <div className="w-full h-[430px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    layout="vertical"
                    data={rankedTopZones}
                    margin={{ top: 5, right: 20, left: 10, bottom: 5 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#1f2d42" horizontal={false} />
                    <XAxis
                      type="number"
                      stroke="#64748b"
                      tick={{ fill: '#94a3b8', fontSize: 11 }}
                      tickFormatter={(v) => formatCount(v)}
                    />
                    <YAxis
                      type="category"
                      dataKey="pickup_zone"
                      stroke="#64748b"
                      tick={{ fill: '#cbd5e1', fontSize: 10 }}
                      width={150}
                    />
                    <Tooltip
                      content={({ active, payload }) => {
                        if (active && payload && payload.length) {
                          const item = payload[0].payload;
                          return (
                            <div className="rounded-xl bg-[#0d1322] border border-slate-700 p-3 shadow-xl text-xs font-mono">
                              <div className="font-bold text-white font-sans">
                                #{item.rank} · {item.pickup_zone}
                              </div>
                              <div className="text-slate-400 font-sans mb-1">{item.pickup_borough}</div>
                              <div className="text-cyan-400">
                                Pickups: {formatCount(item.total_pickups)}
                              </div>
                              {item.share && (
                                <div className="text-slate-300">Share: {item.share}</div>
                              )}
                            </div>
                          );
                        }
                        return null;
                      }}
                    />
                    <Bar dataKey="total_pickups" name="Total Pickups" radius={[0, 4, 4, 0]}>
                      {rankedTopZones.map((entry) => (
                        <Cell
                          key={`${entry.pickup_borough}-${entry.pickup_zone}`}
                          fill={entry.rank <= 3 ? '#f59e0b' : '#06b6d4'}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </ChartCard>
        </div>

        <div className="lg:col-span-6">
          <ChartCard
            title="Top 15 Pickup Zones (Ranked Table)"
            subtitle="Click a mapped zone row to focus it on the map"
            icon={Flame}
            badge={<Badge variant="primary" size="xs">Spark SQL Top 15</Badge>}
          >
            <div className="overflow-x-auto max-h-[430px] overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-[#111827] z-10">
                  <tr className="border-b border-slate-800 text-slate-400 font-semibold uppercase text-[11px]">
                    <th className="py-2.5 px-2">Rank</th>
                    <th className="py-2.5 px-2">Zone</th>
                    <th className="py-2.5 px-2">Borough</th>
                    <th className="py-2.5 px-2 text-right">Pickups</th>
                    <th className="py-2.5 px-2 text-right">Share</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-mono">
                  {rankedTopZones.length === 0 ? (
                    <tr>
                      <td colSpan="5" className="py-8 px-3 text-center text-slate-400 font-sans">
                        No pickup zones match the current filter.
                      </td>
                    </tr>
                  ) : (
                    rankedTopZones.map((z) => {
                      const isSelected = z.matchedRef && syncedSelectedZone?.id === z.matchedRef.id;
                      return (
                        <tr
                          key={`${z.pickup_borough}-${z.pickup_zone}`}
                          onClick={() => {
                            if (z.matchedRef) {
                              setSelectedZone(z.matchedRef);
                              setSelectedRoute(null);
                            }
                          }}
                          className={`transition-colors ${
                            z.matchedRef ? 'cursor-pointer hover:bg-slate-800/60' : 'hover:bg-slate-800/30'
                          } ${isSelected ? 'bg-cyan-500/10' : ''}`}
                        >
                          <td className="py-2.5 px-2">
                            <span className="w-5 h-5 rounded bg-slate-800 text-cyan-400 font-bold inline-flex items-center justify-center text-[10px]">
                              {z.rank}
                            </span>
                          </td>
                          <td className="py-2.5 px-2 font-sans font-semibold text-slate-200">
                            <div className="flex items-center gap-1.5">
                              <span>{z.pickup_zone}</span>
                              {z.matchedRef && (
                                <MapPin className="w-3 h-3 text-cyan-400 shrink-0" title="Mapped to reference centroid" />
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-2 font-sans text-slate-400">{z.pickup_borough}</td>
                          <td className="py-2.5 px-2 text-right text-slate-100 font-bold">
                            {formatCount(z.total_pickups)}
                          </td>
                          <td className="py-2.5 px-2 text-right text-cyan-400">
                            {z.share || '—'}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </ChartCard>
        </div>
      </div>

      {/* Top Inter-Zone & All Routes Table */}
      <ChartCard
        title={routeMode === 'interzone' ? 'Top Inter-Zone Routes' : 'Top Origin-Destination Routes'}
        subtitle="Ranked origin-destination pairs from /api/mobility/interzone-routes and /api/mobility/top-routes"
        icon={Navigation}
        action={
          <div className="flex rounded-lg bg-slate-900 border border-slate-800 p-0.5 text-xs">
            <button
              onClick={() => setRouteMode('interzone')}
              className={`px-3 py-1 rounded-md font-medium transition-all ${
                routeMode === 'interzone'
                  ? 'bg-cyan-500 text-slate-900 font-semibold shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Inter-Zone Routes
            </button>
            <button
              onClick={() => setRouteMode('top')}
              className={`px-3 py-1 rounded-md font-medium transition-all ${
                routeMode === 'top'
                  ? 'bg-cyan-500 text-slate-900 font-semibold shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              All Top Routes
            </button>
          </div>
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 font-semibold uppercase text-[11px]">
                <th className="py-3 px-3">Rank</th>
                <th className="py-3 px-3">Route Corridor</th>
                <th className="py-3 px-3">Borough Connection</th>
                <th className="py-3 px-3 text-center">Scope</th>
                <th className="py-3 px-3 text-right">Total Trips</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono">
              {activeRoutes.length === 0 ? (
                <tr>
                  <td colSpan="5" className="py-6 px-3 text-center text-slate-400 font-sans">
                    No route corridors match the selected filters.
                  </td>
                </tr>
              ) : (
                activeRoutes.map((r, index) => {
                  const isCrossBorough = r.pickup_borough !== r.dropoff_borough;
                  const mappedMatch = mappedRoutes.find(
                    (mr) =>
                      mr.pickup_zone === r.pickup_zone &&
                      mr.dropoff_zone === r.dropoff_zone
                  );
                  return (
                    <tr
                      key={`${r.pickup_zone}-${r.dropoff_zone}-${index}`}
                      onClick={() => {
                        if (mappedMatch) setSelectedRoute(mappedMatch);
                      }}
                      className={`transition-colors ${
                        mappedMatch ? 'cursor-pointer hover:bg-slate-800/60' : 'hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="py-3 px-3">
                        <span className="w-5 h-5 rounded bg-slate-800 text-cyan-400 font-bold inline-flex items-center justify-center text-[10px]">
                          {index + 1}
                        </span>
                      </td>
                      <td className="py-3 px-3 font-sans font-bold text-slate-200">
                        {r.pickup_zone} &rarr; {r.dropoff_zone}
                      </td>
                      <td className="py-3 px-3 font-sans text-slate-400">
                        {r.pickup_borough} &rarr; {r.dropoff_borough}
                      </td>
                      <td className="py-3 px-3 text-center font-sans">
                        <Badge variant={isCrossBorough ? 'primary' : 'indigo'} size="xs">
                          {isCrossBorough ? 'Cross-Borough' : 'Intra-Borough'}
                        </Badge>
                      </td>
                      <td className="py-3 px-3 text-right text-slate-100 font-bold">
                        {formatCount(r.total_trips)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </ChartCard>
    </div>
  );
};

export default GeographicIntelligence;
