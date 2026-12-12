
import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  MapContainer,
  TileLayer,
  CircleMarker,
  Polygon,
  Popup,
  Tooltip,
  useMap
} from 'react-leaflet';
import L from 'leaflet';
import { Layers } from 'lucide-react';
import { TAXI_ZONES, NYC_CENTER, DEFAULT_MAP_ZOOM } from '../data/nycGeoData';
import {
  buildHexDensityGrid,
  getDemandIntensityTier,
  getHexStyle
} from '../utils/geoHelpers';

const formatCount = (value) => Number(value || 0).toLocaleString('en-US');

/**
 * Smoothly flies map bounds to the highlighted borough's verified centroids.
 */
const BoroughViewportSync = ({ selectedBorough, zones }) => {
  const map = useMap();

  useEffect(() => {
    if (!selectedBorough || selectedBorough === 'all') {
      map.flyTo(NYC_CENTER, DEFAULT_MAP_ZOOM, { duration: 0.55 });
      return;
    }

    const boroughZones = zones.filter(
      (z) =>
        (z.borough || '').toLowerCase() === selectedBorough.toLowerCase() &&
        Number.isFinite(z.lat) &&
        Number.isFinite(z.lng)
    );

    if (boroughZones.length === 1) {
      map.flyTo([boroughZones[0].lat, boroughZones[0].lng], 13, { duration: 0.55 });
    } else if (boroughZones.length > 1) {
      const bounds = L.latLngBounds(boroughZones.map((z) => [z.lat, z.lng]));
      map.flyToBounds(bounds, { padding: [48, 48], maxZoom: 13, duration: 0.55 });
    }
  }, [selectedBorough, zones, map]);

  return null;
};

/**
 * Lightweight Canvas radial-gradient heatmap synced to Leaflet viewport.
 */
const HeatmapCanvasOverlay = ({ visible, zones, selectedBorough, timeScale = 1 }) => {
  const map = useMap();
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const draw = () => {
      const size = map.getSize();
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, size.x * dpr);
      canvas.height = Math.max(1, size.y * dpr);
      canvas.style.width = `${size.x}px`;
      canvas.style.height = `${size.y}px`;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size.x, size.y);

      if (!visible) return;

      const activeZones = zones.filter((z) => Number.isFinite(z.displayPickups) && z.displayPickups > 0);
      const maxPickups = activeZones.reduce(
        (max, z) => (z.displayPickups > max ? z.displayPickups : max),
        0
      );
      if (maxPickups <= 0) return;

      const zoom = map.getZoom();
      const baseRadius = Math.min(115, Math.max(30, 46 * Math.pow(1.32, zoom - 11)));

      ctx.globalCompositeOperation = 'screen';

      activeZones.forEach((zone) => {
        const pt = map.latLngToContainerPoint([zone.lat, zone.lng]);
        const isDimmed =
          selectedBorough &&
          selectedBorough !== 'all' &&
          zone.borough.toLowerCase() !== selectedBorough.toLowerCase();

        const ratio = Math.min(1, (zone.displayPickups / maxPickups) * Math.min(1.25, Math.max(0.35, timeScale)));
        const radius = baseRadius * (0.75 + ratio * 0.65);
        const alpha = (isDimmed ? 0.16 : 0.55) * (0.45 + ratio * 0.55);

        const grad = ctx.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, radius);
        if (ratio >= 0.75) {
          grad.addColorStop(0, `rgba(244, 63, 94, ${alpha})`);
          grad.addColorStop(0.4, `rgba(245, 158, 11, ${alpha * 0.7})`);
          grad.addColorStop(0.75, `rgba(6, 182, 212, ${alpha * 0.3})`);
          grad.addColorStop(1, 'rgba(6, 182, 212, 0)');
        } else if (ratio >= 0.45) {
          grad.addColorStop(0, `rgba(245, 158, 11, ${alpha})`);
          grad.addColorStop(0.45, `rgba(16, 185, 129, ${alpha * 0.65})`);
          grad.addColorStop(0.8, `rgba(14, 165, 233, ${alpha * 0.25})`);
          grad.addColorStop(1, 'rgba(14, 165, 233, 0)');
        } else {
          grad.addColorStop(0, `rgba(6, 182, 212, ${alpha})`);
          grad.addColorStop(0.55, `rgba(59, 130, 246, ${alpha * 0.5})`);
          grad.addColorStop(1, 'rgba(59, 130, 246, 0)');
        }

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
        ctx.fill();
      });
    };

    draw();
    map.on('move zoom moveend zoomend viewreset resize', draw);
    return () => {
      map.off('move zoom moveend zoomend viewreset resize', draw);
    };
  }, [map, visible, zones, selectedBorough, timeScale]);

  return (
    <canvas
      ref={canvasRef}
      className="absolute inset-0 z-[410] pointer-events-none"
    />
  );
};

/**
 * Curved animated SVG O-D routes synced to Leaflet map projection.
 * Route appearance and endpoint pins updated; existing interactions preserved.
 */
const CurvedRoutesOverlay = ({
  visible,
  routes,
  selectedBorough,
  selectedRouteKey,
  onSelectRoute
}) => {
  const map = useMap();
  const [size, setSize] = useState(() => map.getSize());
  const [projectedRoutes, setProjectedRoutes] = useState([]);
  const [hoveredRoute, setHoveredRoute] = useState(null);

  useEffect(() => {
    const project = () => {
      const currentSize = map.getSize();
      setSize(currentSize);

      if (!visible || !Array.isArray(routes) || routes.length === 0) {
        setProjectedRoutes([]);
        return;
      }

      const maxTrips = routes.reduce(
        (max, r) => (Number(r.total_trips || 0) > max ? Number(r.total_trips || 0) : max),
        0
      );
      const zoom = map.getZoom();
      const zoomScale = Math.max(0.85, Math.min(1.3, 1 + (zoom - 11) * 0.1));

      const next = routes.map((route, idx) => {
        const p1 = map.latLngToContainerPoint([route.origin.lat, route.origin.lng]);
        const p2 = map.latLngToContainerPoint([route.destination.lat, route.destination.lng]);
        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        const dist = Math.hypot(dx, dy) || 1;

        // Curve perpendicular to chord; slight sign alternation separates reverse corridors
        const curveSign = route.origin.id < route.destination.id ? 1 : -1;
        const offset = Math.min(76, Math.max(20, dist * 0.22)) * curveSign;
        const nx = -dy / dist;
        const ny = dx / dist;
        const cx = (p1.x + p2.x) / 2 + nx * offset;
        const cy = (p1.y + p2.y) / 2 + ny * offset;

        // Midpoint on quadratic Bezier (t=0.5) for tooltip anchor
        const mx = 0.25 * p1.x + 0.5 * cx + 0.25 * p2.x;
        const my = 0.25 * p1.y + 0.5 * cy + 0.25 * p2.y;

        const ratio = maxTrips > 0 ? Number(route.total_trips || 0) / maxTrips : 0.4;
        const strokeWidth = (1.8 + ratio * 1.8) * zoomScale;

        const matchesBorough =
          !selectedBorough ||
          selectedBorough === 'all' ||
          route.pickup_borough.toLowerCase() === selectedBorough.toLowerCase() ||
          route.dropoff_borough.toLowerCase() === selectedBorough.toLowerCase();

        return {
          ...route,
          idx,
          originX: p1.x,
          originY: p1.y,
          destinationX: p2.x,
          destinationY: p2.y,
          d: `M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`,
          midX: mx,
          midY: my,
          strokeWidth,
          ratio,
          matchesBorough,
        };
      });

      setProjectedRoutes(next);
    };

    project();
    map.on('move zoom moveend zoomend viewreset resize', project);
    return () => {
      map.off('move zoom moveend zoomend viewreset resize', project);
    };
  }, [map, visible, routes, selectedBorough]);

  if (!visible || projectedRoutes.length === 0) return null;

  const hasActiveRoute = Boolean(selectedRouteKey || hoveredRoute);

  // One pin per unique route endpoint.
  const locationPins = [
    ...new Map(
      projectedRoutes.flatMap((route) => [
        [
          `${route.originX.toFixed(1)}-${route.originY.toFixed(1)}`,
          { x: route.originX, y: route.originY }
        ],
        [
          `${route.destinationX.toFixed(1)}-${route.destinationY.toFixed(1)}`,
          { x: route.destinationX, y: route.destinationY }
        ]
      ])
    ).values()
  ];

  return (
    <>
      <svg
        width={size.x}
        height={size.y}
        className="absolute inset-0 z-[430] pointer-events-none overflow-visible"
      >
        <defs>
          <filter
            id="umi-cyan-route-glow"
            x="-50%"
            y="-50%"
            width="200%"
            height="200%"
          >
            <feGaussianBlur stdDeviation="3" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>

          <filter
            id="umi-red-pin-glow"
            x="-100%"
            y="-100%"
            width="300%"
            height="300%"
          >
            <feGaussianBlur stdDeviation="3" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>

          <marker
            id="umi-route-arrow"
            viewBox="0 0 8 8"
            refX="7"
            refY="4"
            markerWidth="4"
            markerHeight="4"
            markerUnits="userSpaceOnUse"
            orient="auto"
          >
            <path
              d="M 0 0 L 8 4 L 0 8 z"
              fill="#25E6D0"
              stroke="#073B3A"
              strokeWidth="0.5"
              strokeLinejoin="round"
            />
          </marker>

          <marker
            id="umi-route-arrow-active"
            viewBox="0 0 8 8"
            refX="7"
            refY="4"
            markerWidth="5"
            markerHeight="5"
            markerUnits="userSpaceOnUse"
            orient="auto"
          >
            <path
              d="M 0 0 L 8 4 L 0 8 z"
              fill="#B8FFF5"
              stroke="#073B3A"
              strokeWidth="0.5"
              strokeLinejoin="round"
            />
          </marker>
        </defs>

        {projectedRoutes.map((route) => {
          const isSelected = selectedRouteKey === route.key;
          const isHovered = hoveredRoute?.key === route.key;
          const isEmphasized = isSelected || isHovered;
          const opacity = !route.matchesBorough
            ? 0.15
            : isEmphasized
              ? 1
              : hasActiveRoute
                ? 0.35
                : 0.88;

          const coreColor = isEmphasized ? '#B8FFF5' : '#25E6D0';
          const activeWidth = route.strokeWidth + (isEmphasized ? 0.8 : 0);

          return (
            <g
              key={route.key}
              style={{ opacity, transition: 'opacity 180ms ease' }}
            >
              {/* Subtle cyan outer glow */}
              <path
                d={route.d}
                fill="none"
                stroke="#25E6D0"
                strokeWidth={activeWidth + 4}
                strokeOpacity={isEmphasized ? 0.32 : 0.16}
                strokeLinecap="round"
                filter="url(#umi-cyan-route-glow)"
              />

              {/* Dark contrasting outline */}
              <path
                d={route.d}
                fill="none"
                stroke="#073B3A"
                strokeWidth={activeWidth + 2}
                strokeOpacity={0.8}
                strokeLinecap="round"
              />

              {/* Neon cyan route core */}
              <path
                d={route.d}
                fill="none"
                stroke={coreColor}
                strokeWidth={activeWidth}
                strokeOpacity={0.98}
                strokeLinecap="round"
                strokeLinejoin="round"
                markerEnd={isEmphasized ? 'url(#umi-route-arrow-active)' : 'url(#umi-route-arrow)'}
              />

              {/* Subtle animated directional flow */}
              <path
                d={route.d}
                fill="none"
                stroke="#D5FFF8"
                strokeWidth={Math.max(0.7, activeWidth * 0.25)}
                strokeOpacity={isEmphasized ? 0.9 : 0.55}
                strokeLinecap="round"
                className="route-flow-animated"
              />

              {/* Generous hit target for hover and click */}
              <path
                d={route.d}
                fill="none"
                stroke="transparent"
                strokeWidth={Math.max(16, activeWidth + 10)}
                style={{ pointerEvents: 'stroke', cursor: 'pointer' }}
                onMouseEnter={() => setHoveredRoute(route)}
                onMouseLeave={() => setHoveredRoute(null)}
                onClick={() => onSelectRoute && onSelectRoute(route)}
              />
            </g>
          );
        })}

        {/* Glowing red pins at unique route endpoints */}
        {locationPins.map((pin, index) => (
          <g
            key={`route-pin-${index}`}
            transform={`translate(${pin.x}, ${pin.y})`}
            filter="url(#umi-red-pin-glow)"
            pointerEvents="none"
          >
            <circle
              r="9"
              fill="#FF334F"
              opacity="0.15"
            />
            <path
              d="M 0 -9 C -5 -9 -7 -5 -7 -1 C -7 4 0 11 0 11 C 0 11 7 4 7 -1 C 7 -5 5 -9 0 -9 Z"
              fill="#FF334F"
              stroke="#FF9AA8"
              strokeWidth="1"
            />
            <circle
              cx="0"
              cy="-2"
              r="2.4"
              fill="#FFF1F2"
            />
          </g>
        ))}
      </svg>

      {hoveredRoute && (
        <div
          className="absolute z-[950] pointer-events-none -translate-x-1/2 -translate-y-full px-3 py-2 rounded-lg bg-[#0d1322]/95 border border-[#25E6D0]/60 shadow-2xl text-xs whitespace-nowrap"
          style={{ left: hoveredRoute.midX, top: Math.max(40, hoveredRoute.midY - 8) }}
        >
          <div className="font-semibold text-white">
            {hoveredRoute.pickup_zone} &rarr; {hoveredRoute.dropoff_zone}
          </div>
          <div className="text-[11px] text-slate-400">
            {hoveredRoute.pickup_borough} &rarr; {hoveredRoute.dropoff_borough}
          </div>
          <div className="text-[11px] font-mono text-[#25E6D0] font-bold mt-0.5">
            {formatCount(hoveredRoute.total_trips)} trips
          </div>
        </div>
      )}
    </>
  );
};

export const NYCZoneMap = ({
  selectedBorough = 'all',
  highlightZoneId = null,
  selectedRouteKey = null,
  onSelectZone = null,
  onSelectRoute = null,
  zones = TAXI_ZONES,
  mappedRoutes = [],
  layers = {
    bubbles: true,
    hexagons: false,
    heatmap: false,
    routes: true,
    boroughs: true,
  },
  timeScale = 1,
  timeLabel = 'All Day (24h)',
  boroughSummary = null,
}) => {
  const [tilesUnavailable, setTilesUnavailable] = useState(false);

  const validZones = useMemo(
    () =>
      (Array.isArray(zones) ? zones : []).filter(
        (zone) =>
          Number.isFinite(zone.lat) &&
          Number.isFinite(zone.lng) &&
          zone.lat >= -90 &&
          zone.lat <= 90 &&
          zone.lng >= -180 &&
          zone.lng <= 180 &&
          zone.name &&
          zone.borough
      ),
    [zones]
  );

  const maxPickups = useMemo(
    () =>
      validZones.reduce(
        (max, z) =>
          Number.isFinite(z.displayPickups) && z.displayPickups > max
            ? z.displayPickups
            : max,
        0
      ),
    [validZones]
  );

  const hexCells = useMemo(() => {
    if (!layers.hexagons) return [];
    const boroughFiltered =
      selectedBorough && selectedBorough !== 'all'
        ? validZones.filter(
          (z) => z.borough.toLowerCase() === selectedBorough.toLowerCase()
        )
        : validZones;
    return buildHexDensityGrid(boroughFiltered);
  }, [layers.hexagons, validZones, selectedBorough]);

  const maxHexPickups = useMemo(
    () =>
      hexCells.reduce(
        (max, c) => (c.totalPickups > max ? c.totalPickups : max),
        0
      ),
    [hexCells]
  );

  const getBubbleRadius = (zone, isHighlight) => {
    const hasPickups = Number.isFinite(zone.displayPickups) && zone.displayPickups > 0;
    if (!hasPickups || maxPickups <= 0) {
      return isHighlight ? 7 : 4.5;
    }
    const ratio = Math.sqrt(zone.displayPickups / maxPickups);
    const scaleBoost = 0.85 + Math.min(0.3, Math.max(-0.15, (timeScale - 1) * 0.25));
    const base = (10 + ratio * 15) * scaleBoost;
    return Math.round(isHighlight ? base + 3 : base);
  };

  return (
    <div className="relative w-full h-[560px] rounded-xl overflow-hidden border border-slate-800 bg-[#0a0e17]">
      <MapContainer
        center={NYC_CENTER}
        zoom={DEFAULT_MAP_ZOOM}
        scrollWheelZoom={true}
        className="w-full h-full"
      >
        <BoroughViewportSync selectedBorough={selectedBorough} zones={validZones} />

        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          maxZoom={19}
          eventHandlers={{
            tileerror: () => setTilesUnavailable(true),
            tileload: () => setTilesUnavailable(false),
          }}
        />

        {/* B. Hexagon Density Layer */}
        {layers.hexagons &&
          hexCells.map((cell) => {
            const style = getHexStyle(cell.totalPickups, maxHexPickups);
            return (
              <Polygon
                key={cell.key}
                positions={cell.vertices}
                pathOptions={{
                  color: style.color,
                  weight: 1.5,
                  fillColor: style.fillColor,
                  fillOpacity: style.fillOpacity,
                }}
                eventHandlers={{
                  click: () => {
                    if (onSelectZone && cell.zones[0]) {
                      onSelectZone(cell.zones[0]);
                    }
                  },
                }}
              >
                <Tooltip sticky opacity={0.96}>
                  <div className="text-xs space-y-1">
                    <div className="font-bold text-cyan-300">
                      Hex Density Cell · {cell.boroughList.join(', ')}
                    </div>
                    <div className="font-mono text-slate-100">
                      Aggregated Pickups: {formatCount(cell.totalPickups)}
                    </div>
                    <div className="text-[11px] text-slate-300">
                      Zones ({cell.zones.length}): {cell.zones.map((z) => z.name).join(', ')}
                    </div>
                  </div>
                </Tooltip>
              </Polygon>
            );
          })}

        {/* D. Geographic Heatmap Layer */}
        <HeatmapCanvasOverlay
          visible={layers.heatmap}
          zones={validZones}
          selectedBorough={selectedBorough}
          timeScale={timeScale}
        />

        {/* C. Animated Curved O-D Routes */}
        <CurvedRoutesOverlay
          visible={layers.routes}
          routes={mappedRoutes}
          selectedBorough={selectedBorough}
          selectedRouteKey={selectedRouteKey}
          onSelectRoute={onSelectRoute}
        />

        {/* A. Proportional Demand Bubbles */}
        {layers.bubbles &&
          validZones.map((zone) => {
            const isHighlight = highlightZoneId === zone.id;
            const hasPickups = Number.isFinite(zone.backendPickups);
            const inSelectedBorough =
              !selectedBorough ||
              selectedBorough === 'all' ||
              zone.borough.toLowerCase() === selectedBorough.toLowerCase();

            const dimmedByBorough = layers.boroughs && !inSelectedBorough;
            const tier = getDemandIntensityTier(zone.displayPickups, maxPickups);
            const radius = getBubbleRadius(zone, isHighlight);

            return (
              <React.Fragment key={zone.id}>
                {/* Subtle demand glow halo for Top-15 hotspots */}
                {hasPickups && !dimmedByBorough && (
                  <CircleMarker
                    center={[zone.lat, zone.lng]}
                    radius={radius + 6}
                    interactive={false}
                    pathOptions={{
                      color: 'transparent',
                      fillColor: tier.color,
                      fillOpacity: isHighlight ? 0.28 : 0.14,
                    }}
                  />
                )}

                <CircleMarker
                  center={[zone.lat, zone.lng]}
                  radius={radius}
                  className="demand-bubble-glow"
                  pathOptions={{
                    color: isHighlight
                      ? '#ffffff'
                      : layers.boroughs && selectedBorough !== 'all' && inSelectedBorough
                        ? '#e2e8f0'
                        : tier.stroke,
                    weight: isHighlight ? 2.5 : hasPickups ? 1.75 : 1,
                    fillColor: hasPickups ? tier.color : '#38bdf8',
                    fillOpacity: dimmedByBorough
                      ? 0.16
                      : hasPickups
                        ? isHighlight
                          ? 0.95
                          : 0.78
                        : 0.35,
                  }}
                  eventHandlers={{
                    click: () => {
                      if (onSelectZone) onSelectZone(zone);
                    },
                  }}
                >
                  <Popup>
                    <div className="text-xs space-y-2 p-1 min-w-[240px]">
                      <div className="flex items-center justify-between border-b border-slate-800 pb-1.5">
                        <span className="font-mono text-[10px] text-cyan-400 font-bold">
                          TLC ZONE #{zone.id}
                        </span>
                        {hasPickups && (
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                            Rank #{zone.backendRank} · {tier.tier}
                          </span>
                        )}
                      </div>
                      <div>
                        <h4 className="font-bold text-sm text-slate-100">{zone.name}</h4>
                        <p className="text-[11px] text-slate-400">
                          {zone.borough} {zone.type ? `· ${zone.type}` : ''}
                        </p>
                      </div>
                      <div className="pt-1.5 border-t border-slate-800 space-y-1 font-mono text-[11px]">
                        <div className="flex justify-between gap-3">
                          <span className="text-slate-400">Total Pickups:</span>
                          <span className={hasPickups ? 'text-cyan-300 font-bold' : 'text-slate-400'}>
                            {hasPickups ? formatCount(zone.backendPickups) : 'Outside Top 15 export'}
                          </span>
                        </div>
                        {zone.backendShare && (
                          <div className="flex justify-between gap-3">
                            <span className="text-slate-400">Dataset Share:</span>
                            <span className="text-slate-200">{zone.backendShare}</span>
                          </div>
                        )}
                        {zone.topDestination && (
                          <div className="flex justify-between gap-3 font-sans">
                            <span className="text-slate-400">Top Route:</span>
                            <span className="text-amber-300 text-right">
                              &rarr; {zone.topDestination.dropoff_zone} ({formatCount(zone.topDestination.total_trips)})
                            </span>
                          </div>
                        )}
                        <div className="flex justify-between gap-3 text-[10px] text-slate-500 pt-1">
                          <span>Centroid:</span>
                          <span>{Number(zone.lat).toFixed(4)}, {Number(zone.lng).toFixed(4)}</span>
                        </div>
                      </div>
                    </div>
                  </Popup>

                  <Tooltip direction="top" offset={[0, -8]} opacity={0.96}>
                    <div className="text-xs font-sans space-y-0.5">
                      <div className="font-bold text-cyan-300">{zone.name}</div>
                      <div className="text-[11px] text-slate-300">
                        {zone.borough} · Zone #{zone.id}
                      </div>
                      <div className="text-[11px] font-mono text-slate-100">
                        {hasPickups
                          ? `Pickups: ${formatCount(zone.backendPickups)} (Rank #${zone.backendRank})`
                          : 'Outside Top 15 export'}
                      </div>
                    </div>
                  </Tooltip>
                </CircleMarker>
              </React.Fragment>
            );
          })}
      </MapContainer>

      {tilesUnavailable && (
        <div className="absolute top-4 left-1/2 -translate-x-1/2 z-[1000] px-3 py-2 rounded-lg bg-slate-900/95 border border-amber-500/30 text-xs text-amber-200 shadow-xl">
          Basemap unavailable. Zone layers remain visible.
        </div>
      )}

      {/* Selected Borough Highlight Summary Pill (when Borough Boundaries layer is active) */}
      {layers.boroughs && selectedBorough !== 'all' && (
        <div className="absolute top-4 right-4 z-[950] px-3.5 py-2.5 rounded-xl bg-slate-900/90 backdrop-blur-md border border-cyan-500/30 text-xs shadow-xl max-w-xs">
          <div className="flex items-center justify-between gap-3">
            <span className="font-bold text-cyan-300">{selectedBorough} Highlight</span>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
              Centroids Focused
            </span>
          </div>
          {boroughSummary ? (
            <div className="text-[11px] font-mono text-slate-300 mt-1 space-y-0.5">
              <div>
                Trips: <span className="text-white font-bold">{formatCount(boroughSummary.total_trips)}</span> ({boroughSummary.percentage}%)
              </div>
              {boroughSummary.avg_distance_miles !== undefined && (
                <div className="text-slate-400">
                  Avg: {Number(boroughSummary.avg_distance_miles).toFixed(2)} mi &bull; {Number(boroughSummary.avg_duration_minutes).toFixed(1)} min
                </div>
              )}
            </div>
          ) : (
            <div className="text-[11px] text-slate-400 mt-1">
              Official borough GeoJSON boundaries unavailable; highlighting mapped zones.
            </div>
          )}
        </div>
      )}

      {/* Compact Legend */}
      <div className="absolute bottom-4 left-4 z-[950] p-3 rounded-xl bg-slate-900/90 backdrop-blur-md border border-slate-800 text-xs text-slate-300 shadow-xl max-w-xs pointer-events-auto">
        <div className="font-semibold text-slate-200 flex items-center justify-between gap-3 mb-2">
          <span className="flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-cyan-400" />
            <span>Map Legend</span>
          </span>
          <span className="text-[10px] font-mono text-cyan-400">{timeLabel}</span>
        </div>

        <div className="space-y-1.5 text-[11px]">
          {layers.bubbles && (
            <div className="space-y-1">
              <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                Demand Bubbles (Size &amp; Intensity)
              </div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <span className="inline-flex items-center gap-1">
                  <span className="w-3 h-3 rounded-full bg-[#f43f5e] inline-block" /> Very High
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#f59e0b] inline-block" /> High
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-[#06b6d4] inline-block" /> Elevated
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-[#38bdf8]/40 border border-[#0284c7] inline-block" /> Ref only
                </span>
              </div>
            </div>
          )}

          {layers.routes && (
            <div className="space-y-1 pt-1 border-t border-slate-800/80">
              <div className="flex items-center gap-2">
                <span className="w-5 h-1 rounded-full bg-[#25E6D0] inline-block shrink-0" />
                <span>O-D Route (width = trip volume)</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-5 h-1 rounded-full bg-[#B8FFF5] inline-block shrink-0" />
                <span>Selected / Hovered Route &rarr;</span>
              </div>
            </div>
          )}

          {layers.hexagons && (
            <div className="flex items-center gap-2 pt-1 border-t border-slate-800/80">
              <span className="w-3 h-3 bg-cyan-500/40 border border-cyan-300 inline-block rotate-12" />
              <span>Hex Grid (aggregated zone pickups)</span>
            </div>
          )}

          {layers.heatmap && (
            <div className="pt-1 border-t border-slate-800/80">
              <div className="flex items-center justify-between text-[10px] text-slate-400 mb-1">
                <span>Heat Intensity: Low</span>
                <span>High</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-gradient-to-r from-blue-500 via-cyan-400 via-amber-400 to-rose-500" />
            </div>
          )}

          {layers.boroughs && (
            <div className="text-[10px] text-slate-400 pt-1 border-t border-slate-800/80">
              Borough Polygons: GeoJSON not bundled (centroid focus active)
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default NYCZoneMap;
