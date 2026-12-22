// Cloudflare Pages Function: /api/osm
// Fetches large (~250m x 250m) real-world neighborhoods globally from Overture Maps PMTiles:
//   1. buildings.pmtiles (2.5B+ Microsoft + Google + OSM + Esri footprints + heights)
//   2. transportation.pmtiles (global road network — no OSM bbox size limit!)
import { PMTiles } from 'pmtiles';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';

const UA = 'VoxelDemolitionSandbox/1.0 (+https://voxel-demolition.pages.dev)';
const OVERTURE_BUILDINGS_URL = 'https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles/2026-12-16.0/buildings.pmtiles';
const OVERTURE_ROADS_URL = 'https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles/2026-12-16.0/transportation.pmtiles';

const pmBuildings = new PMTiles(OVERTURE_BUILDINGS_URL);
const pmRoads = new PMTiles(OVERTURE_ROADS_URL);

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
    const res = await pmBuildings.getZxy(z, tx, ty);
    if (!res || !res.data) return;
    const raw = await gunzipIfNeeded(res.data);
    const vt = new VectorTile(new PbfReader(raw));
    const layer = vt.layers.building || vt.layers.buildings || Object.values(vt.layers)[0];
    if (!layer) return;

    for (let i = 0; i < layer.length; i++) {
      const feat = layer.feature(i);
      if (feat.type !== 3) continue;
      const rings = feat.loadGeometry();
      if (!rings || !rings.length) continue;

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

      const key = `${((minLat + maxLat) * 5e4) | 0}_${((minLon + maxLon) * 5e4) | 0}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);

      const props = feat.properties || {};
      const tags = { building: props.class || props.subtype || 'yes' };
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

async function fetchOvertureRoads(s, w, n, e) {
  const z = 14;
  const [tx0, ty0] = lonLatToTile(w, n, z);
  const [tx1, ty1] = lonLatToTile(e, s, z);

  const elements = [];
  let nextNodeId = -5000000;
  let nextWayId = -6000000;
  let roadCount = 0;

  const tileCoords = [];
  for (let ty = Math.min(ty0, ty1); ty <= Math.max(ty0, ty1); ty++) {
    for (let tx = Math.min(tx0, tx1); tx <= Math.max(tx0, tx1); tx++) {
      tileCoords.push([tx, ty]);
    }
  }

  await Promise.all(tileCoords.map(async ([tx, ty]) => {
    const res = await pmRoads.getZxy(z, tx, ty);
    if (!res || !res.data) return;
    const raw = await gunzipIfNeeded(res.data);
    const vt = new VectorTile(new PbfReader(raw));
    const layer = vt.layers.segment || vt.layers.transportation || Object.values(vt.layers)[0];
    if (!layer) return;

    for (let i = 0; i < layer.length; i++) {
      const feat = layer.feature(i);
      if (feat.type !== 2) continue; // LineStrings only
      const props = feat.properties || {};
      if (props.subtype && props.subtype !== 'road') continue;
      const cls = String(props.class || 'residential');

      const lines = feat.loadGeometry();
      for (const line of lines) {
        if (line.length < 2) continue;
        let minLon = 999, maxLon = -999, minLat = 999, maxLat = -999;
        const coords = [];
        for (const pt of line) {
          const [lon, lat] = tilePixelToLonLat(pt.x, pt.y, feat.extent, tx, ty, z);
          if (lon < minLon) minLon = lon; if (lon > maxLon) maxLon = lon;
          if (lat < minLat) minLat = lat; if (lat > maxLat) maxLat = lat;
          coords.push([lat, lon]);
        }
        if (maxLon < w || minLon > e || maxLat < s || minLat > n) continue;

        const nodeIds = [];
        for (const [lat, lon] of coords) {
          const nid = nextNodeId--;
          elements.push({ type: 'node', id: nid, lat, lon });
          nodeIds.push(nid);
        }
        elements.push({ type: 'way', id: nextWayId--, nodes: nodeIds, tags: { highway: cls } });
        roadCount++;
      }
    }
  }));

  return { elements, roadCount };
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

  // Huge ~250m x 250m real-world neighborhood box!
  const dLat = 0.00112;
  const dLon = 0.00112 / Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  const s = lat - dLat, n = lat + dLat, w = lon - dLon, e = lon + dLon;

  const [bRes, rRes] = await Promise.all([
    fetchOvertureBuildings(s, w, n, e).catch(() => ({ elements: [], buildingCount: 0 })),
    fetchOvertureRoads(s, w, n, e).catch(() => ({ elements: [], roadCount: 0 })),
  ]);

  const combined = [...rRes.elements, ...bRes.elements];
  if (combined.length === 0) {
    return Response.json({ error: 'No map geometry found at this location' }, { status: 404 });
  }

  return new Response(JSON.stringify({ elements: combined }), {
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': bRes.buildingCount > 0 ? 'public, max-age=86400' : 'no-store',
      'X-Building-Source': `overture-2026-12-16.0 (b:${bRes.buildingCount}, r:${rRes.roadCount})`,
    },
  });
}
