import React, { useState, useEffect } from 'react';
import {
  TrendingUp,
  Calendar,
  Clock,
  Sparkles,
  Activity,
  Award,
  AlertTriangle,
  CheckCircle2
} from 'lucide-react';
import ChartCard from '../components/ChartCard';
import KPICard from '../components/KPICard';
import Badge from '../components/Badge';
import Loading from '../components/Loading';
import ErrorState from '../components/ErrorState';
import ForecastComparisonChart from '../charts/ForecastComparisonChart';
import mobilityApi from '../services/api';
import { useAnalytics } from '../context/AnalyticsContext';

const formatCount = (value) => {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) {
    return 'Not available';
  }
  return Number(value).toLocaleString('en-US');
};

const formatMetric = (value, suffix = '') => {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) {
    return 'N/A';
  }
  return `${Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 })}${suffix}`;
};

const HORIZON_OPTIONS = {
  daily: [
    { value: 7, label: '7 Days' },
    { value: 14, label: '14 Days' },
    { value: 30, label: '30 Days' },
  ],
  hourly: [
    { value: 24, label: '24 Hours' },
    { value: 48, label: '48 Hours' },
    { value: 72, label: '72 Hours' },
    { value: 168, label: '7 Days (168h)' },
  ],
};

export const DemandForecasting = () => {
  const { refreshKey } = useAnalytics();
  const [granularity, setGranularity] = useState('daily');
  const [horizon, setHorizon] = useState(14);
  const [forecastData, setForecastData] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);
  const [retryKey, setRetryKey] = useState(0);

  const handleGranularityChange = (nextGranularity) => {
    if (nextGranularity === granularity) return;
    setGranularity(nextGranularity);
    setHorizon(nextGranularity === 'daily' ? 14 : 48);
  };

  useEffect(() => {
    let isMounted = true;
    setIsLoading(true);
    setError(null);

    mobilityApi
      .getForecast({ granularity, horizon })
      .then((res) => {
        if (isMounted) {
          setForecastData(res);
          setIsLoading(false);
        }
      })
      .catch((err) => {
        if (isMounted) {
          setError(err?.message || 'Unable to load demand forecast.');
          setIsLoading(false);
        }
      });

    return () => {
      isMounted = false;
    };
  }, [granularity, horizon, refreshKey, retryKey]);

  if (isLoading && !forecastData) {
    return <Loading message="Computing dynamic demand forecast and evaluation metrics..." />;
  }

  if (error && !forecastData) {
    return <ErrorState message={error} onRetry={() => setRetryKey((k) => k + 1)} />;
  }

  const metadata = forecastData?.metadata || {};
  const evaluation = forecastData?.evaluation || {};
  const modelMetrics = evaluation?.model || {};
  const baselineMetrics = evaluation?.baseline || {};
  const inSampleFit = evaluation?.diurnal_profile_fit || null;
  const summary = forecastData?.summary || {};
  const combinedSeries = Array.isArray(forecastData?.combined_series)
    ? forecastData.combined_series
    : [];
  const predictions = Array.isArray(forecastData?.predictions)
    ? forecastData.predictions
    : [];
  const holdoutDetails = Array.isArray(evaluation?.holdout_details)
    ? evaluation.holdout_details
    : [];
  const limitations = Array.isArray(metadata?.limitations)
    ? metadata.limitations
    : [];

  const hasForecast = combinedSeries.length > 0 && predictions.length > 0;

  return (
    <div className="space-y-6">
      {/* Header & Horizon Controls */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 pb-3 border-b border-slate-800/80">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
              Demand Forecasting
            </h1>
            <Badge variant="primary" size="sm">
              Start: {metadata.forecast_start ? String(metadata.forecast_start).slice(0, 10) : 'Dynamic'}
            </Badge>
            <Badge variant="emerald" size="sm">
              Coverage: {metadata.historical_coverage_period || metadata.period || 'January-December 2025'}
            </Badge>
            {metadata.is_stale_baseline_data && (
              <Badge variant="amber" size="sm">
                Stale 2025 Baseline
              </Badge>
            )}
          </div>
          <p className="text-sm text-slate-400 mt-1">
            Historical coverage: <strong className="text-slate-200">{metadata.historical_coverage_period || metadata.period}</strong> ({formatCount(metadata.total_trips)} trips) &bull; Forecast generated: <strong className="text-slate-200 font-mono">{metadata.forecast_generated_date || 'Today'}</strong> &bull; Predicts strictly from <strong className="text-cyan-300 font-mono">{metadata.forecast_start}</strong> onward.
          </p>
        </div>

        {/* Granularity & Horizon Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg bg-slate-900 border border-slate-800 p-1 text-xs">
            <button
              onClick={() => handleGranularityChange('daily')}
              className={`px-3 py-1.5 rounded-md font-medium transition-all ${
                granularity === 'daily'
                  ? 'bg-cyan-500 text-slate-950 font-semibold shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Daily Forecast
            </button>
            <button
              onClick={() => handleGranularityChange('hourly')}
              className={`px-3 py-1.5 rounded-md font-medium transition-all ${
                granularity === 'hourly'
                  ? 'bg-cyan-500 text-slate-950 font-semibold shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Hourly Forecast
            </button>
          </div>

          <div className="flex rounded-lg bg-slate-900 border border-slate-800 p-1 text-xs">
            {HORIZON_OPTIONS[granularity].map((opt) => (
              <button
                key={opt.value}
                onClick={() => setHorizon(opt.value)}
                className={`px-2.5 py-1.5 rounded-md font-medium transition-all ${
                  horizon === opt.value
                    ? 'bg-indigo-500 text-white font-semibold shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Stale Baseline & Granularity Disclosure */}
      {metadata.is_stale_baseline_data && metadata.stale_data_disclosure && (
        <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-start gap-3 text-xs text-amber-100">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="font-semibold text-amber-300">
              Stale Baseline Disclosure ({metadata.stale_data_age_days} days since {metadata.last_observed})
            </div>
            <p className="leading-relaxed text-amber-100/90">
              {metadata.stale_data_disclosure} {metadata.gap_disclosure || ''}
            </p>
            {metadata.imputation_disclosure && (
              <p className="leading-relaxed text-amber-200/80">
                {metadata.imputation_disclosure}
              </p>
            )}
          </div>
        </div>
      )}

      {error && (
        <ErrorState message={error} onRetry={() => setRetryKey((k) => k + 1)} />
      )}

      {!hasForecast && !isLoading ? (
        <ErrorState
          title="No forecast data available"
          message="The forecasting endpoint returned an empty prediction series."
          onRetry={() => setRetryKey((k) => k + 1)}
        />
      ) : (
        <>
          {/* Forecast & Evaluation KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KPICard
              title={granularity === 'daily' ? 'Avg Projected Daily Trips' : 'Avg Projected Hourly Trips'}
              value={formatCount(summary.average_predicted_trips)}
              unit={summary.unit || ''}
              subtitle={`Horizon total: ${formatCount(summary.total_predicted_trips)}`}
              icon={TrendingUp}
              accentColor="cyan"
              tooltip={`Projected average across ${horizon} ${metadata.horizon_unit || ''} starting ${metadata.forecast_start}`}
            />
            <KPICard
              title="Peak Projected Window"
              value={summary.peak_period || 'Not available'}
              unit={summary.peak_predicted_trips ? `${formatCount(summary.peak_predicted_trips)}` : ''}
              subtitle={`Lowest: ${summary.lowest_period || 'N/A'} (${formatCount(summary.lowest_predicted_trips)})`}
              icon={granularity === 'daily' ? Calendar : Clock}
              accentColor="blue"
              tooltip="Highest projected demand window within the selected future horizon"
            />
            <KPICard
              title="Hourly-Profile Holdout RMSE"
              value={formatMetric(modelMetrics.rmse)}
              unit="trips/hr"
              trend={
                evaluation.rmse_improvement_pct !== null && evaluation.rmse_improvement_pct !== undefined
                  ? `${evaluation.rmse_improvement_pct > 0 ? '+' : ''}${evaluation.rmse_improvement_pct}% vs Naive`
                  : undefined
              }
              trendType={evaluation.rmse_improvement_pct > 0 ? 'up' : 'neutral'}
              subtitle={`Naive RMSE: ${formatMetric(baselineMetrics.rmse)} (16:00–23:00)`}
              icon={Award}
              accentColor="emerald"
              tooltip="Evaluated on the 8-hour diurnal holdout (16:00–23:00), NOT a multi-day chronological test"
            />
            <KPICard
              title="Hourly-Profile MAE / MAPE"
              value={formatMetric(modelMetrics.mae)}
              unit={modelMetrics.mape !== null && modelMetrics.mape !== undefined ? `${modelMetrics.mape}% MAPE` : ''}
              subtitle={`Naive MAE: ${formatMetric(baselineMetrics.mae)} (${formatMetric(baselineMetrics.mape, '%')})`}
              icon={Activity}
              accentColor="purple"
              tooltip="8-hour hourly-profile holdout error on 2025 diurnal averages"
            />
          </div>

          {/* Historical Profile vs Future Projection Chart */}
          <ChartCard
            title="2025 Aggregate Profile vs Future Demand Projection"
            subtitle={
              granularity === 'daily'
                ? `2025 calendar weekday averages (not a sequential daily series) vs ${horizon}-day projection starting ${metadata.forecast_start}`
                : `2025 daily-average 24-hour diurnal profile vs ${horizon}-hour projection starting ${metadata.forecast_start}`
            }
            icon={TrendingUp}
            isLoading={isLoading}
            badge={
              <Badge variant="primary" size="xs">
                {granularity === 'daily' ? `${horizon}d Horizon` : `${horizon}h Horizon`}
              </Badge>
            }
          >
            <ForecastComparisonChart data={combinedSeries} unit={summary.unit || 'trips'} />
          </ChartCard>

          {/* Model Evaluation & Holdout Comparison */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-6">
              <ChartCard
                title="Model Evaluation & Scope"
                subtitle={metadata.model_name || 'Time-series forecasting model'}
                icon={CheckCircle2}
                badge={
                  <Badge variant={evaluation.is_multi_day_chronological_evaluation ? 'emerald' : 'amber'} size="xs">
                    {evaluation.is_multi_day_chronological_evaluation ? 'Multi-Day Holdout' : '8-Hour Profile Holdout'}
                  </Badge>
                }
              >
                <div className="space-y-4 text-xs">
                  <div className="p-3 rounded-xl bg-slate-900/70 border border-slate-800 space-y-1">
                    <div className="text-slate-400 text-[11px] font-semibold uppercase tracking-wider">
                      Evaluation Scope Distinction
                    </div>
                    <p className="text-slate-200 leading-relaxed">
                      {evaluation.evaluation_scope_note}
                    </p>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-800 text-slate-400 uppercase text-[11px]">
                          <th className="py-2 px-2">Method / Scope</th>
                          <th className="py-2 px-2 text-right">MAE</th>
                          <th className="py-2 px-2 text-right">RMSE</th>
                          <th className="py-2 px-2 text-right">MAPE</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/60 font-mono">
                        <tr className="bg-cyan-500/5">
                          <td className="py-2.5 px-2 font-sans font-semibold text-cyan-300">
                            Damped Holt (8h Holdout: 16:00–23:00)
                          </td>
                          <td className="py-2.5 px-2 text-right text-slate-100 font-bold">
                            {formatMetric(modelMetrics.mae)}
                          </td>
                          <td className="py-2.5 px-2 text-right text-slate-100 font-bold">
                            {formatMetric(modelMetrics.rmse)}
                          </td>
                          <td className="py-2.5 px-2 text-right text-emerald-400 font-bold">
                            {formatMetric(modelMetrics.mape, '%')}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-2.5 px-2 font-sans text-slate-300">
                            Naive Lag-1 Baseline (8h Holdout)
                          </td>
                          <td className="py-2.5 px-2 text-right text-slate-300">
                            {formatMetric(baselineMetrics.mae)}
                          </td>
                          <td className="py-2.5 px-2 text-right text-slate-300">
                            {formatMetric(baselineMetrics.rmse)}
                          </td>
                          <td className="py-2.5 px-2 text-right text-slate-400">
                            {formatMetric(baselineMetrics.mape, '%')}
                          </td>
                        </tr>
                        {inSampleFit && (
                          <tr className="bg-amber-500/5">
                            <td className="py-2.5 px-2 font-sans text-amber-300">
                              Fourier-Ridge (In-Sample Fit Only)
                            </td>
                            <td className="py-2.5 px-2 text-right text-amber-200">
                              {formatMetric(inSampleFit.mae)}
                            </td>
                            <td className="py-2.5 px-2 text-right text-amber-200">
                              {formatMetric(inSampleFit.rmse)}
                            </td>
                            <td className="py-2.5 px-2 text-right text-amber-200">
                              {formatMetric(inSampleFit.mape, '%')}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>

                  {inSampleFit?.note && (
                    <p className="text-[11px] text-amber-300/90">
                      Note: {inSampleFit.note} It is not an independent out-of-sample test metric.
                    </p>
                  )}

                  {holdoutDetails.length > 0 && (
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
                        8-Hour Hourly-Profile Holdout Sample (16:00–23:00)
                      </div>
                      <div className="overflow-x-auto max-h-40 overflow-y-auto">
                        <table className="w-full text-left text-[11px] font-mono">
                          <thead className="sticky top-0 bg-[#111827] text-slate-400 border-b border-slate-800">
                            <tr>
                              <th className="py-1.5 px-2">Hour</th>
                              <th className="py-1.5 px-2 text-right">2025 Avg</th>
                              <th className="py-1.5 px-2 text-right">Damped Holt</th>
                              <th className="py-1.5 px-2 text-right">Naive Lag-1</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-800/50">
                            {holdoutDetails.map((row) => (
                              <tr key={row.label}>
                                <td className="py-1.5 px-2 text-slate-300">{row.label}</td>
                                <td className="py-1.5 px-2 text-right text-slate-100">
                                  {formatCount(row.actual)}
                                </td>
                                <td className="py-1.5 px-2 text-right text-cyan-300">
                                  {formatCount(row.predicted)}
                                </td>
                                <td className="py-1.5 px-2 text-right text-slate-400">
                                  {formatCount(row.baseline)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              </ChartCard>
            </div>

            {/* Future Predictions Table */}
            <div className="lg:col-span-6">
              <ChartCard
                title={`Future Projections (${predictions.length} ${metadata.horizon_unit || 'steps'})`}
                subtitle={`Strictly future timestamps starting ${metadata.forecast_start} (generated ${metadata.forecast_generated_date})`}
                icon={Calendar}
                badge={<Badge variant="amber" size="xs">Heuristic Band</Badge>}
              >
                <div className="overflow-x-auto max-h-[385px] overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-[#111827] z-10">
                      <tr className="border-b border-slate-800 text-slate-400 font-semibold uppercase text-[11px]">
                        <th className="py-2.5 px-2">Future Period</th>
                        <th className="py-2.5 px-2">Day</th>
                        <th className="py-2.5 px-2 text-right">Projected Trips</th>
                        <th className="py-2.5 px-2 text-right">Heuristic Band</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60 font-mono">
                      {predictions.map((item) => (
                        <tr key={item.timestamp} className="hover:bg-slate-800/40 transition-colors">
                          <td className="py-2 px-2 font-sans font-medium text-slate-200">
                            {item.label}
                          </td>
                          <td className="py-2 px-2 font-sans text-slate-400">
                            {item.day_name || '—'}
                          </td>
                          <td className="py-2 px-2 text-right text-cyan-300 font-bold">
                            {formatCount(item.predicted)}
                          </td>
                          <td className="py-2 px-2 text-right text-slate-400 text-[11px]">
                            {formatCount(item.lower_bound)} &ndash; {formatCount(item.upper_bound)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </ChartCard>
            </div>
          </div>

          {/* Forecast Interpretation & Data Limitations */}
          <div className="p-4 rounded-xl bg-cyan-500/5 border border-cyan-500/20 flex items-start gap-3 text-xs text-slate-300">
            <Sparkles className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
            <div className="space-y-1.5">
              <p className="font-semibold text-slate-100">
                Forecast Interpretation, Uncertainty Assumptions &amp; Limitations
              </p>
              <p className="leading-relaxed">
                Based on {metadata.historical_coverage_period} ({formatCount(metadata.total_trips)} trips), projected demand peaks on <strong className="text-white">{summary.peak_period}</strong> ({formatCount(summary.peak_predicted_trips)} {summary.unit}) and dips on <strong className="text-white">{summary.lowest_period}</strong> ({formatCount(summary.lowest_predicted_trips)} {summary.unit}).
              </p>
              {limitations.length > 0 && (
                <ul className="list-disc pl-4 space-y-1 text-slate-400 pt-1">
                  {limitations.map((note, idx) => (
                    <li key={idx}>{note}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export default DemandForecasting;
