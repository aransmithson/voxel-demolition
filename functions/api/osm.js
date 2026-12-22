// Cloudflare Pages Function: /api/osm
// Merges:
//   1. Overture Maps global buildings PMTiles (2.5B+ Microsoft + Google + OSM + Esri footprints —
//      covers rural villages, suburbs & towns worldwide!)
//   2. OpenStreetMap cgimap API (/api/0.6/map.json) for real roads, sidewalks, parks, water & trees.
import { PMTiles } from 'pmtiles';
import { VectorTile } from '@mapbox/vector-tile';
import * as pbfMod from 'pbf';
const Pbf = pbfMod.default || pbfMod.Pbf || pbfMod;

const UA = 'VoxelDemolitionSandbox/1.0 (+https://voxel-demolition.pages.dev)';
const OVERTURE_PMTILES_URL = 'https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles/2026-12-16.0/buildings.pmtiles';
const pmArchive = new PMTiles(OVERTURE_PMTILES_URL);

function lonLatToTile(lon, lat, z) {
  const n = 1 << z;
  const tx = Math.floor(((lon + 180) / 360) * n);
  const rad = (lat * Math.PI) / 180;
  const ty = Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n);
  return [tx, ty];
}

function tilePixelToLonLat(px, py, extent, tx, ty, z) {
  const n = 1 << z;
  const lon = ((tx + px / extent) / n) * 360 - 180;
  const latRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * (ty + py / extent)) / n)));
  const lat = (latRad * 180) / Math.PI;
  return [lon, lat];
}

async function gunzipIfNeeded(arrBuf) {
  const u8 = new Uint8Array(arrBuf);
  if (u8.length >= 2 && u8[0] === 0x1f && u8[1] === 0x8b) {
    const ds = new DecompressionStream('gzip');
    const writer = ds.writable.getWriter();
    writer.write(u8);
    writer.close();
    const out = await new Response(ds.readable).arrayBuffer();
    return new Uint8Array(out);
  }
  return u8;
}

async function fetchOvertureBuildings(s, w, n, e) {
  const z = 14;
  const [tx0, ty0] = lonLatToTile(w, n, z);
  const [tx1, ty1] = lonLatToTile(e, s, z);

  const elements = [];
  let nextNodeId = -1000000;
  let nextWayId = -2000000;
  let buildingCount = 0;
  const seenKeys = new Set();

  const tileCoords = [];
  for (let ty = Math.min(ty0, ty1); ty <= Math.max(ty0, ty1); ty++) {
    for (let tx = Math.min(tx0, tx1); tx <= Math.max(tx0, tx1); tx++) {
      tileCoords.push([tx, ty]);
    }
  }

  await Promise.all(tileCoords.map(async ([tx, ty]) => {
    const res = await pmArchive.getZxy(z, tx, ty);
    if (!res || !res.data) return;
    const raw = await gunzipIfNeeded(res.data);
    const vt = new VectorTile(new Pbf(raw));
    const layer = vt.layers.building || vt.layers.buildings || Object.values(vt.layers)[0];
    if (!layer) return;

    for (let i = 0; i < layer.length; i++) {
      const feat = layer.feature(i);
      if (feat.type !== 3) continue; // Polygons only
      const rings = feat.loadGeometry();
      if (!rings || !rings.length) continue;

      // Convert outer ring to lon/lat and check bbox overlap
      const ring = rings[0];
      if (ring.length < 3) continue;
      let minLon = 999, maxLon = -999, minLat = 999, maxLat = -999;
      const coords = [];
      for (const pt of ring) {
        const [lon, lat] = tilePixelToLonLat(pt.x, pt.y, feat.extent, tx, ty, z);
        if (lon < minLon) minLon = lon; if (lon > maxLon) maxLon = lon;
        if (lat < minLat) minLat = lat; if (lat > maxLat) maxLat = lat;
        coords.push([lat, lon]);
      }
      if (maxLon < w || minLon > e || maxLat < s || minLat > n) continue;

      // Deduplicate buildings split across adjacent tiles by centroid
      const key = `${((minLat + maxLat) * 5e4) | 0}_${((minLon + maxLon) * 5e4) | 0}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);

      const props = feat.properties || {};
      const tags = {
        building: props.class || props.subtype || 'yes',
      };
      if (props.height) tags.height = String(props.height);
      if (props.num_floors) tags['building:levels'] = String(props.num_floors);
      if (props.facade_material) tags['building:material'] = String(props.facade_material);
      if (props.facade_color) tags['building:colour'] = String(props.facade_color);
      if (props.roof_shape) tags['roof:shape'] = String(props.roof_shape);

      const nodeIds = [];
      for (const [lat, lon] of coords) {
        const nid = nextNodeId--;
        elements.push({ type: 'node', id: nid, lat, lon });
        nodeIds.push(nid);
      }
      elements.push({ type: 'way', id: nextWayId--, nodes: nodeIds, tags });
      buildingCount++;
    }
  }));

  return { elements, buildingCount };
}

function filterOsmElements(elements, includeBuildings) {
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
      const isBld = Boolean(t.building);
      if (isBld && !includeBuildings) continue;
      const keep = isBld || t.highway || t.leisure === 'park' || t.leisure === 'garden' ||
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
  return [...keptNodes, ...keptWays];
}

async function fetchOsmRoadsAndExtras(s, w, n, e) {
  const mapUrl = `https://api.openstreetmap.org/api/0.6/map.json?bbox=${w.toFixed(6)},${s.toFixed(6)},${e.toFixed(6)},${n.toFixed(6)}`;
  const ql = `[out:json][timeout:12];(way["highway"](${s.toFixed(6)},${w.toFixed(6)},${n.toFixed(6)},${e.toFixed(6)});way["building"](${s.toFixed(6)},${w.toFixed(6)},${n.toFixed(6)},${e.toFixed(6)});node["natural"="tree"](${s.toFixed(6)},${w.toFixed(6)},${n.toFixed(6)},${e.toFixed(6)}););out body;>;out skel qt;`;
  const candidates = [
    mapUrl,
    `https://maps.mail.ru/osm/tools/overpass/api/interpreter?data=${encodeURIComponent(ql)}`,
  ];
  for (const u of candidates) {
    try {
      const res = await fetch(u, {
        headers: { 'User-Agent': UA, 'Accept': 'application/json' },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) continue;
      const raw = await res.json();
      if (raw && Array.isArray(raw.elements)) return raw.elements;
    } catch (_) {}
  }
  return [];
}

export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  const q = url.searchParams.get('q');

  if (q) {
    const geoRes = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q)}`,
      { headers: { 'User-Agent': UA, 'Accept': 'application/json' } }
    );
    if (!geoRes.ok) return Response.json({ error: `Geocoder HTTP ${geoRes.status}` }, { status: 502 });
    const geo = await geoRes.json();
    return new Response(JSON.stringify(geo), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=86400' },
    });
  }

  const lat = parseFloat(url.searchParams.get('lat'));
  const lon = parseFloat(url.searchParams.get('lon'));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return Response.json({ error: 'Missing lat/lon' }, { status: 400 });
  }

  const dLat = 0.00066;
  const dLon = 0.00058 / Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  const s = lat - dLat, n = lat + dLat, w = lon - dLon, e = lon + dLon;

  // Fetch Overture Maps 2.5B+ global buildings AND OSM roads/parks/trees in parallel!
  const [overtureRes, osmRaw] = await Promise.all([
    fetchOvertureBuildings(s, w, n, e).catch(() => ({ elements: [], buildingCount: 0 })),
    fetchOsmRoadsAndExtras(s, w, n, e).catch(() => []),
  ]);

  const useOverture = overtureRes.buildingCount > 0;
  const osmElements = filterOsmElements(osmRaw, !useOverture);
  const combined = useOverture ? [...osmElements, ...overtureRes.elements] : osmElements;

  if (combined.length === 0) {
    return Response.json({ error: 'No map geometry found at this location' }, { status: 404 });
  }

  return new Response(JSON.stringify({ elements: combined }), {
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'public, max-age=86400',
      'X-Building-Source': useOverture ? `overture-2026-12-16.0 (${overtureRes.buildingCount})` : 'osm-fallback',
    },
  });
}
