// Loads the Google Maps JavaScript API once, using the current dynamic-import loader.
let loader = null;
const authListeners = new Set();

// Google calls this global when the key is invalid, restricted for this site, or billing is off.
window.gm_authFailure = () => authListeners.forEach((fn) => fn());

export function subscribeAuthFailure(fn) {
  authListeners.add(fn);
  return () => authListeners.delete(fn);
}

export function loadGoogleMaps(apiKey) {
  if (loader) return loader;
  loader = new Promise((resolve, reject) => {
    if (window.google?.maps?.importLibrary) {
      resolve(window.google.maps);
      return;
    }
    window.__agrifluxMapsReady = () => resolve(window.google.maps);
    const script = document.createElement("script");
    script.src =
      "https://maps.googleapis.com/maps/api/js" +
      `?key=${encodeURIComponent(apiKey)}&v=weekly&loading=async&callback=__agrifluxMapsReady`;
    script.async = true;
    script.onerror = () => reject(new Error("Could not load Google Maps. Check your connection."));
    document.head.appendChild(script);
  });
  loader.catch(() => { loader = null; }); // allow a retry after a failed load
  return loader;
}
