// Deterministic geospatial helpers for NYC TLC zone matching, hex binning, and route geometry

export const normalizeZoneName = (value = '') =>
  String(value)
    .toLowerCase()
    .replace(/\((preview|sample)\)/g, '')
    .replace(/\btheatre\b/g, 'theater')
    .replace(/\bsaint\b/g, 'st')
    .replace(/[^a-z0-9/]+/g, ' ')
    .replace(/\s*\/\s*/g, '/')
    .trim();

export const matchZoneToCentroid = (zoneName, boroughName, referenceZones = []) => {
  if (!zoneName || !boroughName || !Array.isArray(referenceZones)) return null;

  const targetBorough = boroughName.toLowerCase();
  const targetNorm = normalizeZoneName(zoneName);
  if (!targetNorm) return null;
  const targetPrimary = targetNorm.split('/')[0].trim();

  // Exact normalized match within the same borough first
  const exact = referenceZones.find(
    (ref) =>
      (ref.borough || '').toLowerCase() === targetBorough &&
      normalizeZoneName(ref.name) === targetNorm
  );
  if (exact) return exact;

  // Primary segment match before '/' within the same borough
  return (
    referenceZones.find((ref) => {
      if ((ref.borough || '').toLowerCase() !== targetBorough) return false;
      const refPrimary = normalizeZoneName(ref.name).split('/')[0].trim();
      return refPrimary.length > 0 && refPrimary === targetPrimary;
    }) || null
  );
};

export const getDemandIntensityTier = (value, maxValue) => {
  if (!Number.isFinite(value) || value <= 0 || !Number.isFinite(maxValue) || maxValue <= 0) {
    return { color: '#38bdf8', stroke: '#0284c7', tier: 'Reference Only' };
  }

  const ratio = value / maxValue;
  if (ratio >= 0.78) {
    return { color: '#f43f5e', stroke: '#fda4af', tier: 'Very High' };
  }
  if (ratio >= 0.55) {
    return { color: '#f59e0b', stroke: '#fde68a', tier: 'High' };
  }
  if (ratio >= 0.32) {
    return { color: '#06b6d4', stroke: '#67e8f9', tier: 'Elevated' };
  }
  return { color: '#38bdf8', stroke: '#bae6fd', tier: 'Moderate' };
};

// Cosine adjustment at NYC latitude (~40.7128 N) so hexagons appear visually regular
const NYC_LAT_ORIGIN = 40.7128;
const NYC_LNG_ORIGIN = -74.006;
const LNG_SCALE = Math.cos((NYC_LAT_ORIGIN * Math.PI) / 180);

const axialRound = (q, r) => {
  const s = -q - r;
  let rq = Math.round(q);
  let rr = Math.round(r);
  const rs = Math.round(s);

  const qDiff = Math.abs(rq - q);
  const rDiff = Math.abs(rr - r);
  const sDiff = Math.abs(rs - s);

  if (qDiff > rDiff && qDiff > sDiff) {
    rq = -rr - rs;
  } else if (rDiff > sDiff) {
    rr = -rq - rs;
  }
  return [rq, rr];
};

/**
 * Deterministic pointy-top hexagonal aggregation over mapped zones that carry backend counts.
 * Never fabricates empty cells or synthetic coordinates.
 */
export const buildHexDensityGrid = (mappedZones = [], hexRadiusDeg = 0.0155) => {
  const active = mappedZones.filter(
    (z) =>
      Number.isFinite(z.lat) &&
      Number.isFinite(z.lng) &&
      Number.isFinite(z.displayPickups) &&
      z.displayPickups > 0
  );

  if (active.length === 0) return [];

  const buckets = new Map();
  const sqrt3 = Math.sqrt(3);

  active.forEach((zone) => {
    const x = (zone.lng - NYC_LNG_ORIGIN) * LNG_SCALE;
    const y = zone.lat - NYC_LAT_ORIGIN;

    const fq = ((sqrt3 / 3) * x - (1 / 3) * y) / hexRadiusDeg;
    const fr = ((2 / 3) * y) / hexRadiusDeg;
    const [q, r] = axialRound(fq, fr);
    const key = `${q}:${r}`;

    if (!buckets.has(key)) {
      buckets.set(key, {
        key,
        q,
        r,
        totalPickups: 0,
        zones: [],
        boroughs: new Set(),
      });
    }

    const bucket = buckets.get(key);
    bucket.totalPickups += zone.displayPickups;
    bucket.zones.push(zone);
    bucket.boroughs.add(zone.borough);
  });

  const cells = [];
  buckets.forEach((bucket) => {
    const cx = hexRadiusDeg * (sqrt3 * bucket.q + (sqrt3 / 2) * bucket.r);
    const cy = hexRadiusDeg * ((3 / 2) * bucket.r);

    const vertices = [];
    for (let i = 0; i < 6; i += 1) {
      const angle = ((60 * i - 30) * Math.PI) / 180;
      const vx = cx + hexRadiusDeg * Math.cos(angle);
      const vy = cy + hexRadiusDeg * Math.sin(angle);
      vertices.push([
        NYC_LAT_ORIGIN + vy,
        NYC_LNG_ORIGIN + vx / LNG_SCALE,
      ]);
    }

    cells.push({
      key: bucket.key,
      vertices,
      center: [NYC_LAT_ORIGIN + cy, NYC_LNG_ORIGIN + cx / LNG_SCALE],
      totalPickups: bucket.totalPickups,
      zones: bucket.zones,
      boroughList: Array.from(bucket.boroughs),
    });
  });

  return cells.sort((a, b) => a.totalPickups - b.totalPickups);
};

export const getHexStyle = (value, maxVal) => {
  if (!maxVal || maxVal <= 0) {
    return { fillColor: '#06b6d4', fillOpacity: 0.25, color: '#22d3ee' };
  }
  const ratio = value / maxVal;
  if (ratio >= 0.75) {
    return { fillColor: '#f43f5e', fillOpacity: 0.45, color: '#fda4af' };
  }
  if (ratio >= 0.45) {
    return { fillColor: '#f59e0b', fillOpacity: 0.4, color: '#fcd34d' };
  }
  if (ratio >= 0.22) {
    return { fillColor: '#06b6d4', fillOpacity: 0.34, color: '#67e8f9' };
  }
  return { fillColor: '#3b82f6', fillOpacity: 0.26, color: '#93c5fd' };
};
