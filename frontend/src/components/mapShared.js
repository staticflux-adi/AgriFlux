// Pieces shared by the Google map and the free fallback map.
export const COLORS = { farmer: "#2563eb", best: "#16a34a", alt: "#eab308", worst: "#dc2626", idle: "#6b7280" };

export const LEGEND = [
  ["farmer", "Farmer"],
  ["best", "Best market"],
  ["alt", "Alternative"],
  ["worst", "Worst"],
];

// Classifies each market: best = recommended, worst = lowest profit, alt = the rest.
export function buildMapModel(mandis, result) {
  const summary = new Map((result?.mandi_summary ?? []).map((m) => [m.id, m]));
  const ranked = [...summary.values()].sort((a, b) => b.best_net - a.best_net);
  const worstId = ranked.length > 2 ? ranked[ranked.length - 1].id : null;
  const bestName = result?.best.mandi;

  const category = (m) => {
    if (!result || !summary.has(m.id)) return "idle";
    if (m.name === bestName) return "best";
    return m.id === worstId ? "worst" : "alt";
  };
  const bestMandi = mandis.find((m) => m.name === bestName) ?? null;
  return { summary, category, bestMandi };
}

// Official Google Maps URL: opens real turn-by-turn driving directions. Needs no API key.
export function directionsUrl(from, to) {
  return (
    "https://www.google.com/maps/dir/?api=1" +
    `&origin=${from.lat},${from.lon}&destination=${to.lat},${to.lon}&travelmode=driving`
  );
}
