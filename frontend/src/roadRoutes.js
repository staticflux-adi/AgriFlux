// Real road geometry from the public OSRM routing service (OpenStreetMap data, no API key).
// Used by the free map; the Google map gets its road routes from Google instead.
const OSRM = "https://router.project-osrm.org/route/v1/driving";
const cache = new Map();

// Returns an array of [lat, lng] points that follow the actual roads.
// Throws when no road route exists, so callers can skip the line rather than fake one.
export async function fetchRoadPath(origin, destination, signal) {
  const key = `${origin.lat},${origin.lon}>${destination.lat},${destination.lon}`;
  if (cache.has(key)) return cache.get(key);

  const url =
    `${OSRM}/${origin.lon},${origin.lat};${destination.lon},${destination.lat}` +
    "?overview=full&geometries=geojson";
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Routing service returned ${res.status}`);

  const data = await res.json();
  const coordinates = data.routes?.[0]?.geometry?.coordinates;
  if (!coordinates?.length) throw new Error("No road route found");

  const path = coordinates.map(([lng, lat]) => [lat, lng]);
  cache.set(key, path);
  return path;
}
