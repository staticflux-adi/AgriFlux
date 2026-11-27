import { useEffect, useRef, useState } from "react";
import { rupees } from "../api";
import { loadGoogleMaps, subscribeAuthFailure } from "../googleMaps";
import { COLORS, LEGEND, buildMapModel, directionsUrl } from "./mapShared";
import "./MapView.css";

const DEFAULT_CENTER = { lat: 18.9, lng: 74.4 };
const KEY_ERROR = "Google Maps rejected the API key. Check the key, billing, and allowed referrers.";
const FIT_PADDING = 48;
const pathCache = new Map(); // "origin>mandiId" -> road path, so toggling scenarios doesn't re-bill routes
const isNum = (v) => v !== "" && Number.isFinite(Number(v));

function popupNode(title, lines) {
  const root = document.createElement("div");
  root.className = "gm-popup";
  const heading = document.createElement("strong");
  heading.textContent = title;
  root.appendChild(heading);
  lines.forEach((line) => {
    const row = document.createElement("div");
    row.textContent = line;
    root.appendChild(row);
  });
  return root;
}

// A pin with an optional distance chip above it. The pin tip sits on the coordinate.
function makeMarker({ AdvancedMarkerElement, PinElement }, map, { position, color, label, scale, title, zIndex }) {
  const pin = new PinElement({ background: color, borderColor: "#ffffff", glyphColor: "#ffffff", scale });
  const wrap = document.createElement("div");
  wrap.className = "gm-marker";
  if (label) {
    const chip = document.createElement("span");
    chip.className = "gm-chip";
    chip.textContent = label;
    wrap.appendChild(chip);
  }
  wrap.appendChild(pin instanceof Node ? pin : pin.element);
  return new AdvancedMarkerElement({ map, position, content: wrap, title, zIndex });
}

export default function GoogleMapView({ apiKey, mandis, form, result, resultOrigin, onPick }) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const libsRef = useRef(null);
  const overlaysRef = useRef({ markers: [], lines: [], info: null });
  const runRef = useRef(0);
  const fittedRef = useRef(false);
  const onPickRef = useRef(onPick);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  const model = buildMapModel(mandis, result);
  // Route lines belong to the location the result was computed for; hide them if the farm moved.
  const inSync = Boolean(resultOrigin) && resultOrigin.lat === form.lat && resultOrigin.lon === form.lon;

  useEffect(() => { onPickRef.current = onPick; });

  // Load the API and create the map once.
  useEffect(() => {
    let cancelled = false;
    const unsubscribe = subscribeAuthFailure(() => setError(KEY_ERROR));

    loadGoogleMaps(apiKey)
      .then(async () => {
        const gm = window.google.maps;
        const [maps, marker, routes, core] = await Promise.all([
          gm.importLibrary("maps"),
          gm.importLibrary("marker"),
          gm.importLibrary("routes"),
          gm.importLibrary("core"),
        ]);
        if (cancelled || !containerRef.current) return;

        libsRef.current = {
          InfoWindow: maps.InfoWindow,
          Polyline: maps.Polyline,
          AdvancedMarkerElement: marker.AdvancedMarkerElement,
          PinElement: marker.PinElement,
          Route: routes.Route,
          LatLngBounds: core.LatLngBounds,
        };
        // DEMO_MAP_ID enables advanced markers; create your own Map ID in Google Cloud for production.
        mapRef.current = new maps.Map(containerRef.current, {
          center: DEFAULT_CENTER,
          zoom: 7,
          mapId: "DEMO_MAP_ID",
          mapTypeControl: false,
          streetViewControl: false,
        });
        mapRef.current.addListener("click", (e) => onPickRef.current(e.latLng.lat(), e.latLng.lng()));
        setReady(true);
      })
      .catch((err) => !cancelled && setError(err.message));

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [apiKey]);

  // Markers: farmer, best, alternatives, worst, with distance chips.
  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current;
    const libs = libsRef.current;
    const overlays = overlaysRef.current;

    overlays.markers.forEach((m) => { m.map = null; });
    overlays.markers = [];
    if (!overlays.info) overlays.info = new libs.InfoWindow();
    overlays.info.close();

    const bounds = new libs.LatLngBounds();
    const attachPopup = (marker, title, lines) =>
      marker.addListener("click", () => {
        overlays.info.setContent(popupNode(title, lines));
        overlays.info.open({ map, anchor: marker });
      });

    mandis.forEach((m) => {
      const s = model.summary.get(m.id);
      const cat = model.category(m);
      const marker = makeMarker(libs, map, {
        position: { lat: m.lat, lng: m.lon },
        color: COLORS[cat],
        label: s ? `${s.road_km} km` : "",
        scale: cat === "best" ? 1.4 : 1.1,
        title: m.name,
        zIndex: cat === "best" ? 3 : 2,
      });
      attachPopup(
        marker,
        m.name,
        s
          ? [
              `Best net: ${rupees(s.best_net)} (day ${s.best_day})`,
              `${s.road_km} km · ${s.transit_hours} h`,
              `Data age: ${s.stale_days} day(s) · confidence ${Math.round(s.confidence * 100)}%`,
            ]
          : ["Run an optimization to score this market."]
      );
      overlays.markers.push(marker);
      bounds.extend({ lat: m.lat, lng: m.lon });
    });

    if (isNum(form.lat) && isNum(form.lon)) {
      const farm = { lat: Number(form.lat), lng: Number(form.lon) };
      overlays.markers.push(
        makeMarker(libs, map, { position: farm, color: COLORS.farmer, label: "Your farm", scale: 1.3, title: "Your farm", zIndex: 4 })
      );
      bounds.extend(farm);
    }

    if (!fittedRef.current && mandis.length) {
      map.fitBounds(bounds, FIT_PADDING);
      fittedRef.current = true;
    }
  }, [ready, mandis, form.lat, form.lon, result]);

  // Real Google road routes from the farm to every scored market.
  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current;
    const { Route, Polyline, LatLngBounds } = libsRef.current;
    const overlays = overlaysRef.current;

    overlays.lines.forEach((line) => line.setMap(null));
    overlays.lines = [];
    setNote("");
    if (!result || !inSync) return;

    const runId = ++runRef.current;
    const origin = { lat: resultOrigin.lat, lng: resultOrigin.lon };
    const targets = mandis.filter((m) => model.summary.has(m.id));

    (async () => {
      let failed = 0;
      const bounds = new LatLngBounds(origin);

      await Promise.all(
        targets.map(async (m) => {
          const destination = { lat: m.lat, lng: m.lon };
          const key = `${origin.lat},${origin.lng}>${m.id}`;
          let path = pathCache.get(key);
          if (!path) {
            try {
              const { routes } = await Route.computeRoutes({
                origin,
                destination,
                travelMode: "DRIVING",
                fields: ["path"],
              });
              path = routes?.[0]?.path?.map((p) => ({ lat: p.lat, lng: p.lng }));
              if (path?.length) pathCache.set(key, path);
            } catch (err) {
              console.warn("Google routing failed for", m.name, err);
            }
          }
          if (runRef.current !== runId) return; // a newer result replaced this one
          if (!path?.length) {
            failed += 1; // never fake a route: no road path means no line
            return;
          }
          const cat = model.category(m);
          overlays.lines.push(
            new Polyline({
              map,
              path,
              strokeColor: COLORS[cat],
              strokeOpacity: cat === "best" ? 0.95 : 0.65,
              strokeWeight: cat === "best" ? 6 : 3,
              zIndex: cat === "best" ? 3 : 1,
            })
          );
          path.forEach((p) => bounds.extend(p));
        })
      );

      if (runRef.current !== runId) return;
      map.fitBounds(bounds, FIT_PADDING);
      if (failed) {
        setNote(`${failed} route(s) could not be loaded from Google, so no line is drawn for them. Check that the Routes API is enabled for your key.`);
      }
    })();
  }, [ready, result, resultOrigin, inSync]);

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

      {error && <div className="error" role="alert">{error}</div>}
      <div ref={containerRef} className="map gmap" />
      {note && <p className="hint">{note}</p>}

      <p className="hint">Routes follow real roads from Google Maps. Click the map to move your farm.</p>
      {model.bestMandi && isNum(from.lat) && isNum(from.lon) && (
        <a className="map-link" href={directionsUrl(from, model.bestMandi)} target="_blank" rel="noreferrer">
          Open route to {model.bestMandi.name} in Google Maps ↗
        </a>
      )}
    </div>
  );
}
