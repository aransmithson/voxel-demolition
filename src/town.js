import { SX, SY, SZ, MAT, hash3 } from './world.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FACADES = [
  { wall: MAT.BRICK,    trim: MAT.CONCRETE, roof: MAT.SLATE,  shop: MAT.WOOD,     awning: MAT.RED },
  { wall: MAT.PLASTER,  trim: MAT.STONE,    roof: MAT.BRICK,  shop: MAT.BLUE,     awning: MAT.BLUE },
  { wall: MAT.STONE,    trim: MAT.CONCRETE, roof: MAT.SLATE,  shop: MAT.GREEN,    awning: MAT.GREEN },
  { wall: MAT.BRICK,    trim: MAT.PLASTER,  roof: MAT.SLATE,  shop: MAT.RED,      awning: MAT.GOLD },
  { wall: MAT.CONCRETE, trim: MAT.STEEL,    roof: MAT.STEEL,  shop: MAT.STEEL,    awning: MAT.BLUE },
  { wall: MAT.PLASTER,  trim: MAT.WOOD,     roof: MAT.BRICK,  shop: MAT.WOOD,     awning: MAT.RED },
  { wall: MAT.BLUE,     trim: MAT.PLASTER,  roof: MAT.SLATE,  shop: MAT.PLASTER,  awning: MAT.GOLD },
];

const CAR_COLORS = [MAT.RED, MAT.BLUE, MAT.GREEN, MAT.GOLD, MAT.PLASTER, MAT.STEEL];

// Procedurally generate a full High Street with destructible buildings, glass shopfronts,
// upper-story windows, interiors, roofs, street lamps, trees, benches, and parked cars.
export function buildHighStreet(world, seed = (Math.random() * 1e9) | 0) {
  const rng = mulberry32(seed);
  const rint = (a, b) => a + Math.floor(rng() * (b - a + 1));
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];

  const midX = SX >> 1; // 56
  const roadHalf = 10;  // road: 46..65 (10m wide)
  const walkW = 6;      // sidewalks: 40..45 and 66..71
  const leftFront = midX - roadHalf - walkW - 1;  // 39
  const rightFront = midX + roadHalf + walkW;     // 72
  const zMin = 6, zMax = SZ - 6;

  // 1. Road + Sidewalks (y = 0)
  for (let z = zMin; z <= zMax; z++) {
    for (let x = midX - roadHalf; x < midX + roadHalf; x++) {
      const centerLine = (x === midX - 1 || x === midX) && (z % 10 < 5);
      const crosswalk = ((z >= 14 && z <= 18) || (z >= SZ - 20 && z <= SZ - 16) || (z >= (SZ >> 1) - 2 && z <= (SZ >> 1) + 2)) && ((x & 1) === 0);
      const mat = (centerLine || crosswalk) ? MAT.PLASTER : MAT.ASPHALT;
      const sh = mat === MAT.PLASTER ? 96 : 86 + hash3(x, 0, z) * 14;
      world.set(x, 0, z, mat, sh, false);
    }
    // Left & right sidewalks
    for (let dx = 0; dx < walkW; dx++) {
      const lx = midX - roadHalf - 1 - dx;
      const rx = midX + roadHalf + dx;
      const curb = dx === 0;
      const tileL = ((lx >> 1) + (z >> 1)) & 1;
      const tileR = ((rx >> 1) + (z >> 1)) & 1;
      world.set(lx, 0, z, curb ? MAT.STONE : MAT.CONCRETE, curb ? 84 : (tileL ? 94 : 88), false);
      world.set(rx, 0, z, curb ? MAT.STONE : MAT.CONCRETE, curb ? 84 : (tileR ? 94 : 88), false);
    }
  }

  // 2. Buildings on both sides of the High Street
  let clockBuilt = false;
  for (const side of [-1, 1]) {
    let z = zMin + 2;
    while (z < zMax - 14) {
      const width = Math.min(rint(13, 21), zMax - z - 2);
      const depth = rint(16, 24);
      const isClock = !clockBuilt && side === 1 && z > (SZ >> 1) - 18 && width >= 14;
      const stories = isClock ? 3 : rint(2, 3);
      const storyH = rint(7, 8);
      const palette = pick(FACADES);

      const xFront = side < 0 ? leftFront : rightFront;
      buildShopBuilding(world, {
        xFront, dir: side, z0: z, width, depth, stories, storyH, palette, isClock, rng, rint,
      });
      if (isClock) clockBuilt = true;

      // Occasionally leave a narrow alleyway between buildings
      z += width + (rng() < 0.28 ? rint(3, 5) : 1);
    }
  }

  // 3. Street lamps along both curbs
  for (let z = zMin + 8; z < zMax - 6; z += 18) {
    placeLamp(world, midX - roadHalf - 2, z, 1);
    placeLamp(world, midX + roadHalf + 1, z + 9 < zMax - 4 ? z + 9 : z, -1);
  }

  // 4. Sidewalk benches, bollards, and small trees
  for (let z = zMin + 14; z < zMax - 10; z += 24) {
    if (rng() < 0.75) placeTree(world, midX - roadHalf - 3, z);
    if (rng() < 0.75) placeTree(world, midX + roadHalf + 2, z + 10);
    if (rng() < 0.65) placeBench(world, midX - roadHalf - 2, z + 6, 1);
    if (rng() < 0.65) placeBench(world, midX + roadHalf + 1, z - 4, -1);
  }

  // 5. Parked cars / vans along the street
  for (let z = zMin + 16; z < zMax - 18; z += rint(22, 30)) {
    if (rng() < 0.7) placeCar(world, midX - roadHalf + 1, z, pick(CAR_COLORS), rng() < 0.35);
    if (rng() < 0.7) placeCar(world, midX + roadHalf - 6, z + 10, pick(CAR_COLORS), rng() < 0.35);
  }

  return seed;
}

function buildShopBuilding(world, cfg) {
  const { xFront, dir, z0, width, depth, stories, storyH, palette, isClock, rng, rint } = cfg;
  const xStart = dir > 0 ? xFront : xFront - depth + 1;
  const xEnd = dir > 0 ? xFront + depth - 1 : xFront;
  const zEnd = z0 + width - 1;
  const totalH = stories * storyH + 1;
  const glassTint = 94 + Math.floor(rng() * 14);
  const doorZ = z0 + rint(2, Math.max(2, width - 5));
  const roofType = isClock ? 2 : rint(0, 2); // 0=gabled, 1=parapet, 2=flat+cornice

  const setT = (x, y, z, mat, sh = 100) => world.set(x, y, z, mat, sh, true);

  // Foundation floor (y = 0)
  for (let x = xStart; x <= xEnd; x++) {
    for (let z = z0; z <= zEnd; z++) {
      setT(x, 0, z, MAT.CONCRETE, 86 + hash3(x, 0, z) * 10);
    }
  }

  // Stories
  for (let s = 0; s < stories; s++) {
    const yBase = 1 + s * storyH;
    const yTop = yBase + storyH - 1;

    // Exterior walls
    for (let y = yBase; y <= yTop; y++) {
      const ly = y - yBase;
      const isLintel = ly === storyH - 1;

      for (let z = z0; z <= zEnd; z++) {
        const lz = z - z0;
        const corner = lz === 0 || lz === width - 1;

        // Street-facing facade (x = xFront)
        if (s === 0) {
          // Ground floor shopfront
          const inDoor = z >= doorZ && z <= doorZ + 2 && ly < 5;
          const inShopWindow = !corner && !inDoor && ly >= 1 && ly <= storyH - 3 && lz > 0 && lz < width - 1;
          const mullion = inShopWindow && (lz % 4 === 0);
          if (inDoor) {
            // Glass shop door (top 3 voxels glass, bottom wood/steel frame)
            if (ly >= 1 && ly <= 4 && z === doorZ + 1) setT(xFront, y, z, MAT.GLASS, glassTint);
            else if (ly === 0 || z === doorZ || z === doorZ + 2) {
              // open doorway frame: leave middle open for walking inside!
              if (ly === 4) setT(xFront, y, z, palette.shop, 92);
            }
          } else if (inShopWindow && !mullion) {
            setT(xFront, y, z, MAT.GLASS, glassTint);
          } else if (ly === storyH - 2) {
            // Shop fascia / sign band
            setT(xFront, y, z, palette.shop, 98 + hash3(xFront, y, z) * 8);
          } else if (isLintel) {
            setT(xFront, y, z, palette.trim, 92 + hash3(xFront, y, z) * 10);
          } else {
            setT(xFront, y, z, corner ? palette.trim : palette.shop, 88 + hash3(xFront, y, z) * 14);
          }
        } else {
          // Upper stories: grid of framed glass windows
          const winCol = (lz >= 2 && lz <= width - 3) && ((lz - 2) % 4 < 2);
          const winRow = ly >= 2 && ly <= storyH - 3;
          if (winCol && winRow) {
            setT(xFront, y, z, MAT.GLASS, glassTint);
          } else if (winCol && ly === 1) {
            setT(xFront, y, z, palette.trim, 98); // window sill
          } else if (isLintel) {
            setT(xFront, y, z, palette.trim, 90 + hash3(xFront, y, z) * 10);
          } else {
            const brickBand = palette.wall === MAT.BRICK && ((y & 1) === 1);
            setT(xFront, y, z, palette.wall, (brickBand ? 86 : 96) + hash3(xFront, y, z) * 14);
          }
        }

        // Back wall (x = xBack) with occasional rear windows
        const xBack = dir > 0 ? xEnd : xStart;
        const backWin = !corner && ly >= 2 && ly <= storyH - 3 && ((lz - 2) % 5 < 2) && lz >= 2 && lz <= width - 3;
        if (backWin) setT(xBack, y, z, MAT.GLASS, glassTint);
        else setT(xBack, y, z, palette.wall, 88 + hash3(xBack, y, z) * 14);
      }

      // Side walls (z = z0 and z = zEnd)
      for (let x = xStart + 1; x <= xEnd - 1; x++) {
        const lx = Math.abs(x - xFront);
        const sideWin = s > 0 && ly >= 2 && ly <= storyH - 3 && (lx >= 4 && lx <= depth - 5) && (lx % 6 < 2);
        for (const sz of [z0, zEnd]) {
          if (sideWin) setT(x, y, sz, MAT.GLASS, glassTint);
          else setT(x, y, sz, palette.wall, 88 + hash3(x, y, sz) * 14);
        }
      }
    }

    // Floor slab for next story (or ceiling)
    const yFloor = yTop + 1;
    for (let x = xStart; x <= xEnd; x++) {
      for (let z = z0; z <= zEnd; z++) {
        const isEdge = x === xStart || x === xEnd || z === z0 || z === zEnd;
        setT(x, yFloor, z, isEdge ? palette.trim : MAT.WOOD, isEdge ? 92 : (90 + hash3(x, yFloor, z) * 12));
      }
    }

    // Interior details (counters, shelves, partition walls, pillars) so blown-open rooms look real
    const xIn1 = dir > 0 ? xFront + 4 : xFront - 4;
    const xIn2 = dir > 0 ? xFront + (depth >> 1) : xFront - (depth >> 1);
    if (s === 0) {
      // Shop counter
      for (let z = z0 + 2; z <= zEnd - 2; z++) {
        if (Math.abs(z - (doorZ + 1)) <= 2) continue;
        setT(xIn1, yBase, z, MAT.WOOD, 85);
        setT(xIn1, yBase + 1, z, MAT.PLASTER, 98);
      }
      // Interior support pillars
      for (let y = yBase; y <= yTop; y++) {
        setT(xIn2, y, z0 + 3, MAT.CONCRETE, 92);
        setT(xIn2, y, zEnd - 3, MAT.CONCRETE, 92);
      }
    } else {
      // Upper floor room divider with a doorway gap
      const midZ = z0 + (width >> 1);
      for (let x = xStart + 2; x <= xEnd - 2; x++) {
        const doorGap = Math.abs(x - xIn2) <= 1;
        for (let y = yBase; y <= yTop; y++) {
          if (doorGap && y < yBase + 4) continue;
          setT(x, y, midZ, MAT.PLASTER, 94 + hash3(x, y, midZ) * 8);
        }
      }
    }
  }

  // Shopfront awning overhanging the sidewalk
  const awningY = storyH - 1;
  for (let z = z0 + 1; z <= zEnd - 1; z++) {
    const stripe = (z & 1) === 0 ? palette.awning : MAT.PLASTER;
    setT(xFront - dir, awningY, z, stripe, 98);
    setT(xFront - dir * 2, awningY - 1, z, stripe, 92);
  }

  // Roofs
  const yRoof = totalH + 1;
  if (roofType === 0) {
    // Gabled roof along Z
    const halfD = Math.min(8, depth >> 1);
    for (let h = 0; h < halfD && yRoof + h < SY - 2; h++) {
      for (let z = z0; z <= zEnd; z++) {
        const xl = xStart + h, xr = xEnd - h;
        if (xl > xr) break;
        setT(xl, yRoof + h, z, palette.roof, 88 + hash3(xl, yRoof + h, z) * 16);
        setT(xr, yRoof + h, z, palette.roof, 88 + hash3(xr, yRoof + h, z) * 16);
        // Gable ends
        if (z === z0 || z === zEnd) {
          for (let x = xl + 1; x < xr; x++) setT(x, yRoof + h, z, palette.wall, 90);
        }
      }
    }
  } else if (roofType === 1) {
    // Stepped parapet + skylight
    for (let x = xStart; x <= xEnd; x++) {
      for (let z = z0; z <= zEnd; z++) {
        const edge = x === xStart || x === xEnd || z === z0 || z === zEnd;
        if (edge) {
          setT(x, yRoof, z, palette.trim, 94);
          if (x === xFront && ((z - z0) % 3 !== 1)) setT(x, yRoof + 1, z, palette.trim, 98);
        }
      }
    }
    // Glass skylight in roof slab
    const cx = (xStart + xEnd) >> 1, cz = (z0 + zEnd) >> 1;
    for (let x = cx - 2; x <= cx + 2; x++) for (let z = cz - 2; z <= cz + 2; z++) {
      setT(x, yRoof - 1, z, MAT.GLASS, glassTint);
    }
  } else {
    // Flat roof with cornice + rooftop AC unit
    for (let x = xStart; x <= xEnd; x++) for (let z = z0; z <= zEnd; z++) {
      if (x === xStart || x === xEnd || z === z0 || z === zEnd) setT(x, yRoof, z, palette.trim, 95);
    }
    const ax = (xStart + xEnd) >> 1, az = (z0 + zEnd) >> 1;
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) for (let dy = 0; dy < 2; dy++) {
      setT(ax + dx, yRoof + dy, az + dz, MAT.STEEL, 90 + dy * 8);
    }
  }

  // Optional Clock Tower landmark on top!
  if (isClock) {
    const tSize = 8;
    const tx0 = dir > 0 ? xFront + 1 : xFront - tSize;
    const tz0 = z0 + ((width - tSize) >> 1);
    const ty0 = yRoof;
    const th = Math.min(14, SY - ty0 - 4);
    for (let y = 0; y < th; y++) {
      for (let x = 0; x < tSize; x++) for (let z = 0; z < tSize; z++) {
        const edge = x === 0 || x === tSize - 1 || z === 0 || z === tSize - 1;
        if (!edge) continue;
        const isClockFace = y >= 5 && y <= 8 && ((x >= 2 && x <= 5) || (z >= 2 && z <= 5));
        if (isClockFace) {
          const isHand = (y === 7 && (x === 3 || x === 4 || z === 3 || z === 4)) || (y === 6 && (x === 4 || z === 4));
          setT(tx0 + x, ty0 + y, tz0 + z, isHand ? MAT.STEEL : MAT.GOLD, isHand ? 70 : 108);
        } else {
          setT(tx0 + x, ty0 + y, tz0 + z, (y === 0 || y === th - 1) ? MAT.CONCRETE : MAT.STONE, 90 + hash3(x, y, z) * 16);
        }
      }
    }
    // Pyramid spire
    for (let h = 0; h < 4 && ty0 + th + h < SY - 1; h++) {
      for (let x = h; x < tSize - h; x++) for (let z = h; z < tSize - h; z++) {
        setT(tx0 + x, ty0 + th + h, tz0 + z, MAT.SLATE, 85 + h * 5);
      }
    }
  }
}

function placeLamp(world, x, z, armDir) {
  for (let y = 1; y <= 9; y++) world.set(x, y, z, MAT.STEEL, 82, false);
  world.set(x + armDir, 9, z, MAT.STEEL, 86, false);
  world.set(x + armDir * 2, 9, z, MAT.STEEL, 86, false);
  world.set(x + armDir * 2, 8, z, MAT.GOLD, 120, false);
  world.set(x + armDir * 2, 7, z, MAT.GLASS, 110, false);
}

function placeBench(world, x, z, faceDir) {
  for (let dz = 0; dz < 4; dz++) {
    world.set(x, 1, z + dz, (dz === 0 || dz === 3) ? MAT.STEEL : MAT.WOOD, 92, false);
    world.set(x - faceDir, 2, z + dz, MAT.WOOD, 98, false);
  }
}

function placeTree(world, x, z) {
  // Small planter + trunk + leafy canopy
  for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
    world.set(x + dx, 1, z + dz, MAT.BRICK, 86, false);
  }
  for (let y = 2; y <= 6; y++) world.set(x, y, z, MAT.WOOD, 82, false);
  for (let dy = 0; dy <= 3; dy++) {
    const r = dy === 3 ? 1 : 2;
    for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
      if (Math.abs(dx) === r && Math.abs(dz) === r && dy !== 1) continue;
      world.set(x + dx, 6 + dy, z + dz, MAT.GREEN, 85 + hash3(x + dx, 6 + dy, z + dz) * 24, false);
    }
  }
}

function placeCar(world, x0, z0, bodyMat, isVan) {
  // 5 wide (x) x 9 long (z) voxel car/van with glass windshield & side windows
  const W = 5, L = isVan ? 10 : 8;
  for (let z = 0; z < L; z++) for (let x = 0; x < W; x++) {
    const wheel = (x === 0 || x === W - 1) && (z === 1 || z === L - 2);
    if (wheel) world.set(x0 + x, 1, z0 + z, MAT.ASPHALT, 55, true);
    // Lower chassis
    world.set(x0 + x, 2, z0 + z, bodyMat, 96 + hash3(x, 2, z) * 10, true);
    // Headlights / taillights
    if (z === 0 && (x === 0 || x === W - 1)) world.set(x0 + x, 2, z0 + z, MAT.GOLD, 118, true);
    if (z === L - 1 && (x === 0 || x === W - 1)) world.set(x0 + x, 2, z0 + z, MAT.RED, 115, true);

    // Cabin (glass windows + roof)
    const cabStart = 2, cabEnd = isVan ? L - 1 : L - 2;
    if (z >= cabStart && z <= cabEnd) {
      const edge = x === 0 || x === W - 1 || z === cabStart || z === cabEnd;
      if (edge) {
        const pillar = (x === 0 || x === W - 1) && (z === cabStart || z === cabEnd);
        world.set(x0 + x, 3, z0 + z, pillar ? bodyMat : MAT.GLASS, pillar ? 92 : 104, true);
      }
      world.set(x0 + x, 4, z0 + z, bodyMat, 102, true);
    }
  }
}

// Classic presets kept available
export function buildWall(world, w = 48, h = 20, d = 4, cx = SX >> 1, z0 = (SZ >> 1) - 18) {
  const xs = cx - (w >> 1);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let z = 0; z < d; z++) {
    const row = y >> 1, off = (row & 1) ? 3 : 0;
    const bx = (x + off) % 6, bi = Math.floor((x + off) / 6);
    const isMortar = bx === 5 || (y & 1) === 1;
    if (isMortar) world.set(xs + x, y, z0 + z, MAT.CONCRETE, 92 + hash3(x, y, z) * 10, true);
    else world.set(xs + x, y, z0 + z, MAT.BRICK, 86 + hash3(bi, row, z >> 1) * 26, true);
  }
}

export function buildTower(world, cx = (SX >> 1) + 22, cz = (SZ >> 1) - 10, size = 12, h = 34) {
  const x0 = cx - (size >> 1), z0 = cz - (size >> 1);
  for (let y = 0; y < h; y++) for (let x = 0; x < size; x++) for (let z = 0; z < size; z++) {
    const edge = x < 2 || z < 2 || x >= size - 2 || z >= size - 2;
    const floor = y % 12 === 11;
    if (!edge && !floor) continue;
    const win = edge && y % 12 >= 4 && y % 12 <= 8 && ((x === 5 || x === 6) || (z === 5 || z === 6)) && !(x < 2 && z < 2);
    if (win && y < h - 2) {
      world.set(x0 + x, y, z0 + z, MAT.GLASS, 100, true);
      continue;
    }
    const band = y % 12 === 0;
    world.set(x0 + x, y, z0 + z, band ? MAT.CONCRETE : MAT.STONE, 88 + hash3(x, y, z) * 20, true);
  }
  for (let x = 0; x < size; x++) for (let z = 0; z < size; z++) {
    const edge = x < 2 || z < 2 || x >= size - 2 || z >= size - 2;
    if (edge && ((x + z) % 4 < 2)) world.set(x0 + x, h, z0 + z, MAT.STONE, 90 + hash3(x, h, z) * 20, true);
  }
}
