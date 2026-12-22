// Cloudflare Pages Function: /api/osm
// Fetches real neighborhood geometry from OpenStreetMap's fast cgimap API (/api/0.6/map.json)
// with Overpass fallback, strips unneeded tags/nodes, and caches at the edge.
const UA = 'VoxelDemolitionSandbox/1.0 (+https://voxel-demolition.pages.dev)';

function filterOsmElements(elements) {
  const nodes = new Map();
  const keptWays = [];
  const keptNodes = [];
  const usedNodeIds = new Set();

  for (const el of elements || []) {
    if (el.type === 'node') {
      nodes.set(el.id, el);
      if (el.tags && el.tags.natural === 'tree') {
        keptNodes.push({ type: 'node', id: el.id, lat: el.lat, lon: el.lon, tags: { natural: 'tree' } });
      }
    } else if (el.type === 'way' && el.tags) {
      const t = el.tags;
      const keep = t.building || t.highway || t.leisure === 'park' || t.leisure === 'garden' ||
        t.landuse === 'grass' || t.landuse === 'recreation_ground' || t.natural === 'water' || t.waterway;
      if (keep && Array.isArray(el.nodes) && el.nodes.length >= 2) {
        const slimTags = {};
        for (const k of ['building', 'height', 'building:levels', 'building:material', 'building:colour', 'roof:shape', 'shop', 'highway', 'leisure', 'landuse', 'natural', 'waterway']) {
          if (t[k] !== undefined) slimTags[k] = t[k];
        }
        keptWays.push({ type: 'way', id: el.id, nodes: el.nodes, tags: slimTags });
        for (const nid of el.nodes) usedNodeIds.add(nid);
      }
    }
  }

  for (const nid of usedNodeIds) {
    const nd = nodes.get(nid);
    if (nd) keptNodes.push({ type: 'node', id: nd.id, lat: nd.lat, lon: nd.lon });
  }
  return { elements: [...keptNodes, ...keptWays] };
}

export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  const q = url.searchParams.get('q');

  // Optional geocoding mode: /api/osm?q=Oxford+Circus,+London
  if (q) {
    const geoRes = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q)}`,
      { headers: { 'User-Agent': UA, 'Accept': 'application/json' } }
    );
    if (!geoRes.ok) {
      return Response.json({ error: `Geocoder HTTP ${geoRes.status}` }, { status: 502 });
    }
    const geo = await geoRes.json();
    return new Response(JSON.stringify(geo), {
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'public, max-age=86400',
      },
    });
  }

  const lat = parseFloat(url.searchParams.get('lat'));
  const lon = parseFloat(url.searchParams.get('lon'));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return Response.json({ error: 'Missing lat/lon' }, { status: 400 });
  }

  const dLat = 0.00066;
  const dLon = 0.00058 / Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  const s = (lat - dLat).toFixed(6), n = (lat + dLat).toFixed(6);
  const w = (lon - dLon).toFixed(6), e = (lon + dLon).toFixed(6);

  // 1. Primary: Official OpenStreetMap cgimap API (fast, high capacity, NOT Overpass!)
  const mapUrl = `https://api.openstreetmap.org/api/0.6/map.json?bbox=${w},${s},${e},${n}`;
  const ql = `[out:json][timeout:14];(way["building"](${s},${w},${n},${e});way["highway"](${s},${w},${n},${e});way["leisure"~"park|garden"](${s},${w},${n},${e});way["natural"="water"](${s},${w},${n},${e});node["natural"="tree"](${s},${w},${n},${e}););out body;>;out skel qt;`;

  const candidates = [
    { name: 'osm-cgimap', url: mapUrl },
    { name: 'overpass-mailru', url: `https://maps.mail.ru/osm/tools/overpass/api/interpreter?data=${encodeURIComponent(ql)}` },
    { name: 'overpass-de', url: `https://overpass-api.de/api/interpreter?data=${encodeURIComponent(ql)}` },
  ];

  let lastErr = 'All map backends failed';
  for (const c of candidates) {
    try {
      const res = await fetch(c.url, {
        headers: { 'User-Agent': UA, 'Accept': 'application/json' },
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) { lastErr = `${c.name} HTTP ${res.status}`; continue; }
      const raw = await res.json();
      if (!raw || !Array.isArray(raw.elements)) { lastErr = `${c.name} invalid JSON`; continue; }
      const filtered = filterOsmElements(raw.elements);
      return new Response(JSON.stringify(filtered), {
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=86400',
          'X-OSM-Source': c.name,
        },
      });
    } catch (err) {
      lastErr = `${c.name}: ${err.message}`;
    }
  }

  return Response.json({ error: lastErr }, { status: 503 });
}
