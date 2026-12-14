import axios from 'axios';
import { TAXI_ZONES } from '../data/nycGeoData';

const BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000';

export const apiClient = axios.create({
  baseURL: BASE_URL,
  timeout: 10000,
  headers: {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
  },
});

const extractErrorMessage = (err) => {
  const detail = err?.response?.data?.detail;
  if (detail) {
    return `${detail} (HTTP ${err.response.status})`;
  }
  if (err?.response?.status) {
    return `API request failed with status ${err.response.status}`;
  }
  return err?.message || 'Unable to connect to the FastAPI backend.';
};

const getJson = async (path, params = {}) => {
  try {
    const res = await apiClient.get(path, { params });
    return res.data;
  } catch (err) {
    throw new Error(extractErrorMessage(err));
  }
};

export const mobilityApi = {
  // Health check to detect if FastAPI is online
  async checkHealth() {
    try {
      const response = await apiClient.get('/api/health');
      return { online: true, data: response.data };
    } catch (err) {
      return {
        online: false,
        message: `FastAPI backend offline: ${extractErrorMessage(err)}`
      };
    }
  },

  // PAGE 1: Overview
  async getOverview(params = {}) {
    return getJson('/api/overview', params);
  },

  // PAGE 2: Demand - Hourly
  async getDemandHourly(params = {}) {
    return getJson('/api/demand/hourly', params);
  },

  // PAGE 2: Demand - Daily
  async getDemandDaily(params = {}) {
    return getJson('/api/demand/daily', params);
  },

  async getHistoricalDemand() {
    const [hourlyDemand, dailyDemand, boroughDemand] = await Promise.all([
      getJson('/api/demand/hourly'),
      getJson('/api/demand/daily'),
      getJson('/api/demand/boroughs'),
    ]);

    return {
      hourlyDemand,
      dailyDemand,
      boroughDemand,
    };
  },

  // PAGE 2: Demand - Zones & Boroughs
  async getDemandZones(params = {}) {
    const [topPickupZones, boroughDemand] = await Promise.all([
      getJson('/api/demand/top-zones', params),
      getJson('/api/demand/boroughs', params),
    ]);

    return {
      topPickupZones,
      boroughDemand,
      topDropoffZones: [],
    };
  },

  // PAGE 3: Mobility Routes
  async getMobilityRoutes(params = {}) {
    return getJson('/api/mobility/top-routes', params);
  },

  async getInterzoneRoutes(params = {}) {
    return getJson('/api/mobility/interzone-routes', params);
  },

  async getCrossBoroughDemand(params = {}) {
    return getJson('/api/demand/cross-borough', params);
  },

  // PAGE 3: Geo Centroid Reference (no backend geo endpoint)
  async getGeoHotspots(params = {}) {
    return TAXI_ZONES
      .filter((zone) =>
        (!params.borough || params.borough === 'all' ||
          zone.borough.toLowerCase() === params.borough.toLowerCase()) &&
        Number.isFinite(zone.lat) &&
        Number.isFinite(zone.lng) &&
        zone.lat >= -90 &&
        zone.lat <= 90 &&
        zone.lng >= -180 &&
        zone.lng <= 180
      )
      .map(({ id, name, borough, lat, lng, type }) => ({
        id,
        name,
        borough,
        lat,
        lng,
        type,
      }));
  },

  // PAGE 4: Travel Behaviour
  async getBehaviour(params = {}) {
    const data = await getJson('/api/behaviour/summary', params);
    return Array.isArray(data) ? data[0] ?? null : data;
  },

  async getBehaviourByBorough(params = {}) {
    return getJson('/api/behaviour/by-borough', params);
  },

  async getBehaviourByHour(params = {}) {
    return getJson('/api/behaviour/duration-by-hour', params);
  },

  async getWeekdayWeekend(params = {}) {
    return getJson('/api/demand/weekday-weekend', params);
  },

  // PAGE 5: Anomaly Detection
  async getAnomalies(params = {}) {
    return getJson('/api/anomalies/summary', params);
  },

  // PAGE 6: Demand Forecasting
  async getForecast({ granularity = 'daily', horizon } = {}) {
    const params = { granularity };
    if (horizon !== undefined && horizon !== null) {
      params.horizon = horizon;
    }
    return getJson('/api/forecast', params);
  },

  async getForecastMetrics() {
    return getJson('/api/forecast/metrics');
  },
};

export default mobilityApi;
