import { useEffect, useMemo, useState } from "react";
import { MapContainer, TileLayer, CircleMarker, Polyline, Popup, Tooltip, useMap, useMapEvents } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import { rupees } from "../api";
import { fetchRoadPath } from "../roadRoutes";
import { COLORS, LEGEND, buildMapModel, directionsUrl } from "./mapShared";
import "./MapView.css";

// Free map (OpenStreetMap), used when no Google Maps key is configured.
// Routes follow real roads (OSRM). If a route can't be loaded, no line is drawn.
function ClickToSet({ onPick }) {
  useMapEvents({ click: (e) => onPick(e.latlng.lat, e.latlng.lng) });
  return null;
}

function FitBounds({ bounds }) {
  const map = useMap();
  useEffect(() => {
    if (bounds) map.fitBounds(bounds, { padding: [40, 40] });
  }, [bounds, map]);
  return null;
}

export default function MapView({ mandis, form, result, resultOrigin, onPick }) {
  const { summary, category, bestMandi } = buildMapModel(mandis, result);
  const farm = [form.lat || 0, form.lon || 0];
  const inSync = Boolean(resultOrigin) && resultOrigin.lat === form.lat && resultOrigin.lon === form.lon;

  const [paths, setPaths] = useState({});
  const [failed, setFailed] = useState(0);

  // Fetch the real road route from the farm to every scored market.
  useEffect(() => {
    setPaths({});
    setFailed(0);
    if (!result || !inSync) return undefined;

    const controller = new AbortController();
    const scored = new Set(result.mandi_summary.map((m) => m.id));
    mandis
      .filter((m) => scored.has(m.id))
      .forEach(async (m) => {
        try {
          const path = await fetchRoadPath(resultOrigin, { lat: m.lat, lon: m.lon }, controller.signal);
          setPaths((prev) => ({ ...prev, [m.id]: path }));
        } catch (err) {
          if (err.name !== "AbortError") setFailed((n) => n + 1);
        }
      });
    return () => controller.abort();
  }, [result, resultOrigin, inSync, mandis]);

  // Zoom to the routes once every request has finished.
  const total = result ? result.mandi_summary.length : 0;
  const settled = total > 0 && Object.keys(paths).length + failed === total;
  const bounds = useMemo(() => {
    const points = Object.values(paths).flat();
    if (!settled || !points.length) return null;
    const lats = points.map((p) => p[0]);
    const lngs = points.map((p) => p[1]);
    return [[Math.min(...lats), Math.min(...lngs)], [Math.max(...lats), Math.max(...lngs)]];
  }, [settled, paths]);

  // Draw the best market last so its route sits on top of the others.
  const ordered = [...mandis].sort((a, b) => (category(a) === "best") - (category(b) === "best"));
  const from = inSync ? resultOrigin : { lat: form.lat, lon: form.lon };

  return (
    <div className="card map-card">
      <div className="card-head">
        <h2>Markets and routes</h2>
        <ul className="map-legend" aria-label="Map legend">
          {LEGEND.map(([key, label]) => (
            <li key={key}><span className="map-dot" style={{ background: COLORS[key] }} />{label}</li>
          ))}
        </ul>
      </div>

      <MapContainer center={[18.9, 74.4]} zoom={7} className="map" scrollWheelZoom>
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <ClickToSet onPick={onPick} />
        <FitBounds bounds={bounds} />

        {ordered
          .filter((m) => paths[m.id])
          .map((m) => {
            const cat = category(m);
            return (
              <Polyline
                key={`route-${m.id}`}
                positions={paths[m.id]}
                pathOptions={{
                  color: COLORS[cat],
                  weight: cat === "best" ? 6 : 3,
                  opacity: cat === "best" ? 0.95 : 0.65,
                }}
              />
            );
          })}

        {ordered.map((m) => {
          const s = summary.get(m.id);
          const cat = category(m);
          return (
            <CircleMarker
              key={m.id}
              center={[m.lat, m.lon]}
              radius={cat === "best" ? 13 : 9}
              pathOptions={{ color: "#ffffff", weight: 2, fillColor: COLORS[cat], fillOpacity: 0.95 }}
            >
              {s && (
                <Tooltip permanent direction="right" offset={[12, 0]} className="dist-tip">
                  {s.road_km} km
                </Tooltip>
              )}
              <Popup>
                <strong>{m.name}</strong>
                {s ? (
                  <>
                    <br />Best net: {rupees(s.best_net)} (day {s.best_day})
                    <br />{s.road_km} km · {s.transit_hours} h
                    <br />Data age: {s.stale_days} day(s) · confidence {Math.round(s.confidence * 100)}%
                  </>
                ) : (
                  <><br />Run an optimization to score this market.</>
                )}
              </Popup>
            </CircleMarker>
          );
        })}

        <CircleMarker
          center={farm}
          radius={10}
          pathOptions={{ color: "#ffffff", weight: 3, fillColor: COLORS.farmer, fillOpacity: 1 }}
        >
          <Tooltip permanent direction="top" offset={[0, -10]} className="dist-tip farm-tip">Your farm</Tooltip>
        </CircleMarker>
      </MapContainer>

      {failed > 0 && (
        <p className="hint">{failed} route(s) could not be loaded, so no line is drawn for them.</p>
      )}
      <p className="hint">
        Routes follow real roads (OpenStreetMap data). Set VITE_GOOGLE_MAPS_API_KEY to use Google Maps instead.
      </p>
      {bestMandi && (
        <a className="map-link" href={directionsUrl(from, bestMandi)} target="_blank" rel="noreferrer">
          Open route to {bestMandi.name} in Google Maps ↗
        </a>
      )}
    </div>
  );
}
