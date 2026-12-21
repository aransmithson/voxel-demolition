# Voxel Vegas Strip Demolition

A browser-based micro-voxel demolition sandbox built with Three.js featuring a procedurally generated **Downtown Vegas Strip** (~334,000 micro-voxels at `0.09 m`), glass curtain-wall skyscrapers, a mini Eiffel Tower, rooftop water tower, Luxor-style pyramid casino, 8 unique 3D weapons, fixed artillery emplacement with manual elevation & ballistic arc, laser-guided missiles, and a picture-in-picture projectile chase & impact orbit mini-cam.

## Controls
- `W` `A` `S` `D` · `Shift` · `Space` — Walk, sprint, and jump on the ground
- `Right-Drag` (or `L` for FPS lock) — Manual look & aim
- `Left-Click` — Fire selected weapon
- `1`–`8` — Switch weapons (Bazooka, Shotgun, Artillery, Guided Missile, Cluster Missile, Bunker Buster, Sticky C4, Heavy Siege)
- `Scroll` or `[` / `]` — Adjust artillery charge speed
- `V` — Toggle between the Vegas Strip and the Fixed Artillery Emplacement
- `F` — Detonate all planted C4
- `H` — Generate a new procedural Vegas Strip seed
- `R` — Reset current scene · `M` — Mute audio

## Local Development
```bash
npm install
npm run dev
```
Open `http://localhost:5173/micro_voxel_demolition_sandbox.html` (or open `pages/index.html`).
