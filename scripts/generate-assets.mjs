import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const MODELS_DIR = path.join(ROOT, 'public', 'models');
const THUMBS_DIR = path.join(ROOT, 'public', 'projects', 'thumbnails');
const HTML_DIR = path.join(ROOT, 'public', 'projects', 'html-plans');
const PROJECTS_JSON = path.join(ROOT, 'public', 'projects', 'projects.json');

fs.mkdirSync(MODELS_DIR, { recursive: true });
fs.mkdirSync(THUMBS_DIR, { recursive: true });
fs.mkdirSync(HTML_DIR, { recursive: true });

/**
 * Simple OBJ + MTL architectural geometry builder.
 * Generates clean solid boxes with normals, proper winding, materials, and named groups (`g <name>`).
 */
class ObjBuilder {
  constructor() {
    this.vertices = [];
    this.normals = [
      [0, 0, 1],   // 1: +Z front
      [0, 0, -1],  // 2: -Z back
      [1, 0, 0],   // 3: +X right
      [-1, 0, 0],  // 4: -X left
      [0, 1, 0],   // 5: +Y top
      [0, -1, 0],  // 6: -Y bottom
    ];
    this.lines = [];
  }

  setGroup(groupName) {
    this.lines.push(`g ${groupName}`);
    this.lines.push(`o ${groupName}`);
  }

  setMaterial(matName) {
    this.lines.push(`usemtl ${matName}`);
  }

  /**
   * Adds an axis-aligned box from (x1, y1, z1) to (x2, y2, z2).
   */
  addBox(x1, y1, z1, x2, y2, z2) {
    const minX = Math.min(x1, x2);
    const maxX = Math.max(x1, x2);
    const minY = Math.min(y1, y2);
    const maxY = Math.max(y1, y2);
    const minZ = Math.min(z1, z2);
    const maxZ = Math.max(z1, z2);

    const base = this.vertices.length + 1;
    const pts = [
      [minX, minY, maxZ], // 0: front-bottom-left
      [maxX, minY, maxZ], // 1: front-bottom-right
      [maxX, maxY, maxZ], // 2: front-top-right
      [minX, maxY, maxZ], // 3: front-top-left
      [minX, minY, minZ], // 4: back-bottom-left
      [maxX, minY, minZ], // 5: back-bottom-right
      [maxX, maxY, minZ], // 6: back-top-right
      [minX, maxY, minZ], // 7: back-top-left
    ];
    for (const p of pts) {
      this.vertices.push(p);
      this.lines.push(`v ${p[0].toFixed(3)} ${p[1].toFixed(3)} ${p[2].toFixed(3)}`);
    }

    const f = (a, b, c, d, n) => {
      this.lines.push(`f ${base + a}//${n} ${base + b}//${n} ${base + c}//${n}`);
      this.lines.push(`f ${base + a}//${n} ${base + c}//${n} ${base + d}//${n}`);
    };

    f(0, 1, 2, 3, 1); // +Z
    f(5, 4, 7, 6, 2); // -Z
    f(1, 5, 6, 2, 3); // +X
    f(4, 0, 3, 7, 4); // -X
    f(3, 2, 6, 7, 5); // +Y
    f(4, 5, 1, 0, 6); // -Y
  }

  /**
   * Builds an apartment shell with exterior/interior walls, floor slab, furniture blocks & balcony.
   */
  addApartmentUnit({
    groupName,
    floorMat,
    wallMat,
    accentMat,
    x,
    z,
    w,
    d,
    wallHeight = 2.8,
    wallThickness = 0.2,
    balconySide = 'north',
    isDuplex = false,
  }) {
    this.setGroup(groupName);

    // Floor slab
    this.setMaterial(floorMat);
    this.addBox(x, 0, z, x + w, 0.16, z + d);

    // Outer perimeter walls (with stylized window cutouts on outer facade)
    this.setMaterial(wallMat);
    const t = wallThickness;
    const h = wallHeight;

    // Left & Right walls
    this.addBox(x, 0.16, z, x + t, h, z + d);
    this.addBox(x + w - t, 0.16, z, x + w, h, z + d);

    // Back wall (with door opening near corridor)
    const doorW = Math.min(1.1, w * 0.22);
    const doorStart = x + w * 0.4;
    this.addBox(x, 0.16, z, doorStart, h, z + t);
    this.addBox(doorStart + doorW, 0.16, z, x + w, h, z + t);
    this.addBox(doorStart, h - 0.55, z, doorStart + doorW, h, z + t);

    // Front wall (window sill + piers)
    const winStart = x + w * 0.2;
    const winEnd = x + w * 0.8;
    this.addBox(x, 0.16, z + d - t, winStart, h, z + d);
    this.addBox(winEnd, 0.16, z + d - t, x + w, h, z + d);
    this.addBox(winStart, 0.16, z + d - t, winEnd, 0.9, z + d); // window sill
    this.addBox(winStart, h - 0.45, z + d - t, winEnd, h, z + d); // lintel

    // Interior partition walls (creating living room, 2 bedrooms, kitchen/bath)
    const midX = x + w * 0.52;
    const midZ = z + d * 0.48;
    // Longitudinal partition with gap
    this.addBox(midX, 0.16, z + t, midX + 0.14, h * 0.92, midZ - 0.9);
    this.addBox(midX, 0.16, midZ + 0.2, midX + 0.14, h * 0.92, z + d - t);
    // Cross partition on right wing
    this.addBox(midX + 0.14, 0.16, midZ, x + w - t, h * 0.92, midZ + 0.14);
    // Cross partition on left wing (kitchen/bath divider)
    this.addBox(x + t, 0.16, z + d * 0.38, midX - 1.0, h * 0.92, z + d * 0.38 + 0.14);

    // Architectural interior blocks (beds, sofa, dining table, kitchen counter)
    this.setMaterial(accentMat);
    // Sofa & coffee table in living zone
    this.addBox(x + 0.6, 0.16, z + d - 2.3, x + 2.7, 0.68, z + d - 1.4);
    this.addBox(x + 1.0, 0.16, z + d - 3.3, x + 2.3, 0.48, z + d - 2.6);
    // Kitchen counter
    this.addBox(x + 0.25, 0.16, z + 0.35, x + 2.2, 0.95, z + 0.95);
    // Bed 1
    this.addBox(midX + 0.5, 0.16, z + d - 2.5, midX + 2.3, 0.62, z + d - 0.5);
    // Bed 2
    this.addBox(midX + 0.5, 0.16, z + 0.45, midX + 2.0, 0.58, z + 2.15);

    // Balcony cantilever
    this.setMaterial(floorMat);
    const balD = 1.45;
    if (balconySide === 'south') {
      this.addBox(x + 0.4, 0.04, z + d, x + w - 0.4, 0.16, z + d + balD);
      this.setMaterial('glass_railing');
      this.addBox(x + 0.4, 0.16, z + d + balD - 0.08, x + w - 0.4, 1.05, z + d + balD);
      this.addBox(x + 0.4, 0.16, z + d, x + 0.48, 1.05, z + d + balD);
      this.addBox(x + w - 0.48, 0.16, z + d, x + w - 0.4, 1.05, z + d + balD);
    } else if (balconySide === 'north') {
      this.addBox(x + 0.4, 0.04, z - balD, x + w - 0.4, 0.16, z);
      this.setMaterial('glass_railing');
      this.addBox(x + 0.4, 0.16, z - balD, x + w - 0.4, 1.05, z - balD + 0.08);
    }

    // Duplex upper mezzanine & staircase block
    if (isDuplex) {
      this.setMaterial(floorMat);
      this.addBox(x, h, z, x + w * 0.62, h + 0.16, z + d * 0.72);
      this.setMaterial(wallMat);
      this.addBox(x, h + 0.16, z, x + t, h * 1.9, z + d * 0.72);
      this.addBox(x, h + 0.16, z, x + w * 0.62, h * 1.9, z + t);
      this.addBox(x + w * 0.62 - t, h + 0.16, z, x + w * 0.62, h * 1.9, z + d * 0.72);
      // Stairs steps
      this.setMaterial(accentMat);
      for (let s = 0; s < 6; s++) {
        this.addBox(
          x + w * 0.66,
          0.16 + s * 0.44,
          z + 0.6 + s * 0.45,
          x + w * 0.88,
          0.16 + (s + 1) * 0.44,
          z + 1.05 + s * 0.45
        );
      }
    }
  }

  build(mtlFilename) {
    const header = [
      '# Architectural 3D Floor Plan OBJ',
      `mtllib ${mtlFilename}`,
      ...this.normals.map((n) => `vn ${n[0]} ${n[1]} ${n[2]}`),
    ];
    return [...header, ...this.lines].join('\n');
  }
}

const SHARED_MTL = `# Architectural Materials Library
newmtl wall_cream
Kd 0.93 0.92 0.89
Ka 0.25 0.25 0.25
Ks 0.15 0.15 0.15
Ns 32
d 1.0

newmtl wall_slate
Kd 0.82 0.85 0.89
Ka 0.22 0.24 0.26
Ks 0.20 0.20 0.20
Ns 40
d 1.0

newmtl floor_apt1
Kd 0.76 0.86 0.92
Ka 0.20 0.25 0.28
Ks 0.25 0.25 0.25
Ns 48
d 1.0

newmtl floor_apt1d
Kd 0.71 0.88 0.82
Ka 0.18 0.25 0.22
Ks 0.25 0.25 0.25
Ns 48
d 1.0

newmtl floor_apt2
Kd 0.93 0.84 0.74
Ka 0.25 0.22 0.18
Ks 0.22 0.22 0.22
Ns 40
d 1.0

newmtl floor_apt2d
Kd 0.86 0.80 0.94
Ka 0.22 0.20 0.26
Ks 0.25 0.25 0.25
Ns 44
d 1.0

newmtl floor_apt3
Kd 0.80 0.90 0.78
Ka 0.20 0.25 0.20
Ks 0.22 0.22 0.22
Ns 40
d 1.0

newmtl floor_apt4
Kd 0.94 0.82 0.80
Ka 0.25 0.20 0.20
Ks 0.22 0.22 0.22
Ns 40
d 1.0

newmtl furniture_oak
Kd 0.62 0.47 0.34
Ka 0.20 0.15 0.10
Ks 0.20 0.18 0.15
Ns 24
d 1.0

newmtl furniture_teal
Kd 0.18 0.52 0.56
Ka 0.10 0.20 0.22
Ks 0.30 0.35 0.35
Ns 55
d 1.0

newmtl core_concrete
Kd 0.62 0.66 0.71
Ka 0.22 0.24 0.26
Ks 0.12 0.12 0.12
Ns 20
d 1.0

newmtl glass_railing
Kd 0.48 0.78 0.92
Ka 0.15 0.30 0.38
Ks 0.85 0.90 0.95
Ns 120
d 0.48

newmtl pool_water
Kd 0.14 0.68 0.86
Ka 0.08 0.32 0.42
Ks 0.90 0.95 1.00
Ns 140
d 0.78
`;

function generatePalmTower() {
  const b = new ObjBuilder();
  // Common elevator / corridor spine
  b.setGroup('common_core');
  b.setMaterial('core_concrete');
  b.addBox(-11.5, -0.05, -1.6, 11.5, 0.14, 1.6); // Main corridor slab
  b.addBox(-2.2, 0.14, -2.0, 2.2, 3.3, 2.0); // Central lift core

  // South wing: apt1, apt1d, apt3
  b.addApartmentUnit({
    groupName: 'apt1',
    floorMat: 'floor_apt1',
    wallMat: 'wall_cream',
    accentMat: 'furniture_oak',
    x: -11.5,
    z: 1.7,
    w: 7.2,
    d: 6.4,
    balconySide: 'south',
  });
  b.addApartmentUnit({
    groupName: 'apt1d',
    floorMat: 'floor_apt1d',
    wallMat: 'wall_cream',
    accentMat: 'furniture_teal',
    x: -3.6,
    z: 1.7,
    w: 7.4,
    d: 6.8,
    balconySide: 'south',
    isDuplex: true,
  });
  b.addApartmentUnit({
    groupName: 'apt3',
    floorMat: 'floor_apt3',
    wallMat: 'wall_cream',
    accentMat: 'furniture_oak',
    x: 4.5,
    z: 1.7,
    w: 7.0,
    d: 6.2,
    balconySide: 'south',
  });

  // North wing: apt2, apt2d, apt4
  b.addApartmentUnit({
    groupName: 'apt2',
    floorMat: 'floor_apt2',
    wallMat: 'wall_slate',
    accentMat: 'furniture_oak',
    x: -11.5,
    z: -8.1,
    w: 7.2,
    d: 6.4,
    balconySide: 'north',
  });
  b.addApartmentUnit({
    groupName: 'apt2d',
    floorMat: 'floor_apt2d',
    wallMat: 'wall_slate',
    accentMat: 'furniture_teal',
    x: -3.6,
    z: -8.5,
    w: 7.4,
    d: 6.8,
    balconySide: 'north',
    isDuplex: true,
  });
  b.addApartmentUnit({
    groupName: 'apt4',
    floorMat: 'floor_apt4',
    wallMat: 'wall_slate',
    accentMat: 'furniture_oak',
    x: 4.5,
    z: -7.9,
    w: 7.0,
    d: 6.2,
    balconySide: 'north',
  });

  fs.writeFileSync(path.join(MODELS_DIR, 'palm-tower-a.mtl'), SHARED_MTL, 'utf8');
  fs.writeFileSync(path.join(MODELS_DIR, 'palm-tower-a.obj'), b.build('palm-tower-a.mtl'), 'utf8');
}

function generateYasminGarden() {
  const b = new ObjBuilder();
  b.setGroup('common_core');
  b.setMaterial('core_concrete');
  b.addBox(-10.5, -0.06, -1.8, 10.5, 0.14, 1.8);
  b.setMaterial('pool_water');
  b.addBox(-4.0, 0.02, -0.9, 4.0, 0.16, 0.9); // Courtyard reflection pool

  b.addApartmentUnit({
    groupName: 'apt1',
    floorMat: 'floor_apt1',
    wallMat: 'wall_cream',
    accentMat: 'furniture_oak',
    x: -10.5,
    z: 2.0,
    w: 9.6,
    d: 7.2,
    balconySide: 'south',
  });
  b.addApartmentUnit({
    groupName: 'apt2',
    floorMat: 'floor_apt2',
    wallMat: 'wall_cream',
    accentMat: 'furniture_teal',
    x: 0.8,
    z: 2.0,
    w: 9.6,
    d: 7.2,
    balconySide: 'south',
  });
  b.addApartmentUnit({
    groupName: 'apt3',
    floorMat: 'floor_apt3',
    wallMat: 'wall_slate',
    accentMat: 'furniture_oak',
    x: -10.5,
    z: -9.2,
    w: 9.6,
    d: 7.2,
    balconySide: 'north',
  });
  b.addApartmentUnit({
    groupName: 'apt4',
    floorMat: 'floor_apt4',
    wallMat: 'wall_slate',
    accentMat: 'furniture_teal',
    x: 0.8,
    z: -9.2,
    w: 9.6,
    d: 7.2,
    balconySide: 'north',
  });

  fs.writeFileSync(path.join(MODELS_DIR, 'yasmin-garden.mtl'), SHARED_MTL, 'utf8');
  fs.writeFileSync(path.join(MODELS_DIR, 'yasmin-garden.obj'), b.build('yasmin-garden.mtl'), 'utf8');
}

function generateOasisPenthouse() {
  const b = new ObjBuilder();
  b.setGroup('common_core');
  b.setMaterial('core_concrete');
  b.addBox(-3.0, -0.05, -2.5, 3.0, 3.8, 2.5);
  b.setMaterial('pool_water');
  b.addBox(-11.0, 0.05, 8.8, -4.0, 0.25, 11.4); // Sky pool on terrace

  b.addApartmentUnit({
    groupName: 'apt1',
    floorMat: 'floor_apt1d',
    wallMat: 'wall_cream',
    accentMat: 'furniture_teal',
    x: -12.0,
    z: 2.6,
    w: 11.2,
    d: 6.8,
    wallHeight: 3.3,
    balconySide: 'south',
    isDuplex: true,
  });
  b.addApartmentUnit({
    groupName: 'apt2',
    floorMat: 'floor_apt2d',
    wallMat: 'wall_slate',
    accentMat: 'furniture_oak',
    x: 0.8,
    z: 2.6,
    w: 11.2,
    d: 6.8,
    wallHeight: 3.3,
    balconySide: 'south',
    isDuplex: true,
  });
  b.addApartmentUnit({
    groupName: 'apt3',
    floorMat: 'floor_apt3',
    wallMat: 'wall_cream',
    accentMat: 'furniture_teal',
    x: -7.5,
    z: -9.4,
    w: 15.0,
    d: 6.6,
    wallHeight: 3.1,
    balconySide: 'north',
  });

  fs.writeFileSync(path.join(MODELS_DIR, 'oasis-penthouse.mtl'), SHARED_MTL, 'utf8');
  fs.writeFileSync(path.join(MODELS_DIR, 'oasis-penthouse.obj'), b.build('oasis-penthouse.mtl'), 'utf8');
}

function createArchitecturalSvgThumbnail({ title, subtitle, accentA, accentB, unitsCount }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" width="800" height="500">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${accentA}" stop-opacity="0.16"/>
      <stop offset="100%" stop-color="${accentB}" stop-opacity="0.28"/>
    </linearGradient>
    <linearGradient id="slab" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.95"/>
      <stop offset="100%" stop-color="#e2e8f0" stop-opacity="0.92"/>
    </linearGradient>
    <pattern id="grid" width="32" height="32" patternUnits="userSpaceOnUse">
      <path d="M 32 0 L 0 0 0 32" fill="none" stroke="${accentA}" stroke-opacity="0.12" stroke-width="1"/>
    </pattern>
  </defs>
  <rect width="800" height="500" fill="#0f172a"/>
  <rect width="800" height="500" fill="url(#bg)"/>
  <rect width="800" height="500" fill="url(#grid)"/>

  <!-- Isometric architectural 3D floor plan -->
  <g transform="translate(400, 260)">
    <!-- Base Shadow -->
    <polygon points="0,-130 250,-10 0,115 -250,-10" fill="#020617" opacity="0.45" transform="translate(0, 28)"/>
    <!-- Base Slab -->
    <polygon points="0,-130 250,-10 0,115 -250,-10" fill="url(#slab)" stroke="${accentA}" stroke-width="2"/>
    <polygon points="-250,-10 0,115 0,132 -250,7" fill="#94a3b8"/>
    <polygon points="250,-10 0,115 0,132 250,7" fill="#64748b"/>

    <!-- Wing 1 Volume -->
    <polygon points="-185,-12 -45,-80 5,-56 -135,12" fill="${accentA}" opacity="0.28"/>
    <polygon points="-185,-12 -185,-62 -45,-130 -45,-80" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1.5"/>
    <polygon points="-45,-130 5,-106 5,-56 -45,-80" fill="#cbd5e1" stroke="#94a3b8" stroke-width="1.5"/>
    <polygon points="-185,-62 -45,-130 5,-106 -135,-38" fill="#ffffff" fill-opacity="0.72" stroke="${accentA}" stroke-width="2"/>

    <!-- Wing 2 Volume -->
    <polygon points="20,-55 170,18 95,55 -55,-18" fill="${accentB}" opacity="0.3"/>
    <polygon points="-55,-18 -55,-74 20,-110 20,-55" fill="#e2e8f0" stroke="#94a3b8" stroke-width="1.5"/>
    <polygon points="20,-110 170,-38 170,18 20,-55" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1.5"/>
    <polygon points="-55,-74 20,-110 170,-38 95,-2" fill="#ffffff" fill-opacity="0.78" stroke="${accentB}" stroke-width="2"/>

    <!-- Duplex Upper Accent Volume -->
    <polygon points="-70,22 20,-22 105,20 15,64" fill="${accentA}" opacity="0.35"/>
    <polygon points="-70,22 -70,-24 20,-68 20,-22" fill="#f1f5f9" stroke="#cbd5e1" stroke-width="1.5"/>
    <polygon points="20,-68 105,-26 105,20 20,-22" fill="${accentA}" fill-opacity="0.82"/>
    <polygon points="-70,-24 20,-68 105,-26 15,18" fill="#ffffff" fill-opacity="0.88" stroke="${accentA}" stroke-width="2"/>

    <!-- Glass Balcony Accent -->
    <polygon points="-150,24 -75,61 -75,38 -150,1" fill="#38bdf8" fill-opacity="0.45" stroke="#7dd3fc" stroke-width="1.5"/>
  </g>

  <!-- Corner architectural markers -->
  <g stroke="#e2e8f0" stroke-opacity="0.35" stroke-width="1.5" fill="none">
    <path d="M 28 52 L 28 28 L 52 28"/>
    <path d="M 748 28 L 772 28 L 772 52"/>
    <path d="M 28 448 L 28 472 L 52 472"/>
    <path d="M 748 472 L 772 472 L 772 448"/>
  </g>

  <!-- Minimal top-left 3D badge -->
  <rect x="34" y="34" width="96" height="32" rx="16" fill="#0f172a" fill-opacity="0.72" stroke="${accentA}" stroke-opacity="0.7"/>
  <text x="82" y="55" text-anchor="middle" fill="#f8fafc" font-family="sans-serif" font-size="14" font-weight="700">3D PLAN</text>

  <!-- Subtle bottom info pill -->
  <text x="760" y="456" text-anchor="end" fill="#e2e8f0" fill-opacity="0.7" font-family="sans-serif" font-size="15">${subtitle} • ${unitsCount} UNITS</text>
</svg>`;
}

function generateHtmlPlan() {
  const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>فيلا الأفق الذكية - مخطط HTML تفاعلي</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
      background: radial-gradient(circle at top right, #0f172a, #020617);
      color: #f8fafc;
      height: 100vh;
      overflow: hidden;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
    }
    .scene {
      perspective: 1200px;
      width: 100%;
      height: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .villa-stage {
      width: 580px;
      height: 420px;
      position: relative;
      transform-style: preserve-3d;
      transform: rotateX(55deg) rotateZ(-36deg);
      transition: transform 0.6s cubic-bezier(0.22, 1, 0.36, 1);
    }
    .base-plate {
      position: absolute;
      inset: 0;
      background: linear-gradient(135deg, rgba(30,41,59,0.95), rgba(15,23,42,0.98));
      border: 2px solid rgba(56,189,248,0.45);
      border-radius: 18px;
      box-shadow: 0 35px 80px rgba(0,0,0,0.65);
    }
    .zone {
      position: absolute;
      border-radius: 12px;
      border: 2px solid rgba(255,255,255,0.28);
      display: flex;
      align-items: center;
      justify-content: center;
      font-weight: 700;
      font-size: 14px;
      cursor: pointer;
      transform: translateZ(26px);
      transition: all 0.35s ease;
      box-shadow: 0 18px 30px rgba(2,6,23,0.45);
      text-align: center;
      padding: 8px;
    }
    .zone:hover, .zone.active {
      transform: translateZ(56px) scale(1.03);
      border-color: #38bdf8;
      box-shadow: 0 24px 45px rgba(14,165,233,0.45);
    }
    .z1 { top: 28px; right: 28px; width: 250px; height: 170px; background: rgba(14,165,233,0.28); }
    .z2 { top: 28px; left: 28px; width: 250px; height: 170px; background: rgba(16,185,129,0.28); }
    .z3 { bottom: 28px; right: 28px; width: 250px; height: 170px; background: rgba(139,92,246,0.28); }
    .z4 { bottom: 28px; left: 28px; width: 250px; height: 170px; background: rgba(6,182,212,0.34); }
    .hud {
      position: fixed;
      bottom: 24px;
      left: 50%;
      transform: translateX(-50%);
      display: flex;
      gap: 10px;
      flex-wrap: wrap;
      justify-content: center;
      background: rgba(15, 23, 42, 0.72);
      backdrop-filter: blur(16px);
      border: 1px solid rgba(255,255,255,0.14);
      padding: 10px 14px;
      border-radius: 18px;
      z-index: 20;
    }
    .hud button {
      background: rgba(255,255,255,0.08);
      color: #e2e8f0;
      border: 1px solid rgba(255,255,255,0.12);
      padding: 8px 14px;
      border-radius: 10px;
      cursor: pointer;
      font-weight: 600;
      font-size: 13px;
      transition: all 0.2s;
    }
    .hud button:hover, .hud button.active {
      background: #0ea5e9;
      color: #fff;
      border-color: #38bdf8;
    }
    .info-card {
      position: fixed;
      bottom: 92px;
      left: 50%;
      transform: translateX(-50%);
      background: rgba(15,23,42,0.8);
      backdrop-filter: blur(12px);
      border: 1px solid rgba(56,189,248,0.35);
      padding: 10px 20px;
      border-radius: 14px;
      font-size: 14px;
      color: #e0f2fe;
    }
  </style>
</head>
<body>
  <div class="scene">
    <div class="villa-stage" id="stage">
      <div class="base-plate"></div>
      <div class="zone z1" data-zone="apt1" onclick="selectZone('apt1', 'جناح الاستقبال والمجلس - 110 م²')">جناح الاستقبال<br/>(apt1)</div>
      <div class="zone z2" data-zone="apt2" onclick="selectZone('apt2', 'الجناح العائلي والمطبخ المفتوح - 95 م²')">الجناح العائلي<br/>(apt2)</div>
      <div class="zone z3" data-zone="apt3" onclick="selectZone('apt3', 'الجناح الرئيسي العلوي - 140 م²')">الجناح الرئيسي<br/>(apt3)</div>
      <div class="zone z4" data-zone="apt4" onclick="selectZone('apt4', 'الحديقة والمسبح الخارجي - 160 م²')">الحديقة والمسبح<br/>(apt4)</div>
    </div>
  </div>
  <div class="info-card" id="info">اسحب للتدوير أو اختر قسماً لاستعراض تفاصيله (ملف HTML تفاعلي مستقل)</div>
  <div class="hud">
    <button onclick="setView(55, -36)">منظور 3D</button>
    <button onclick="setView(0, 0)">مسقط علوي 2D</button>
    <button onclick="setView(70, 25)">زاوية جانبية</button>
    <button onclick="selectZone('apt1', 'جناح الاستقبال والمجلس - 110 م²')">apt1</button>
    <button onclick="selectZone('apt2', 'الجناح العائلي والمطبخ المفتوح - 95 م²')">apt2</button>
    <button onclick="selectZone('apt3', 'الجناح الرئيسي العلوي - 140 م²')">apt3</button>
    <button onclick="selectZone('apt4', 'الحديقة والمسبح الخارجي - 160 م²')">apt4</button>
  </div>
  <script>
    let rx = 55, rz = -36, dragging = false, lx = 0, ly = 0;
    const stage = document.getElementById('stage');
    const info = document.getElementById('info');
    function applyTransform() {
      stage.style.transform = \`rotateX(\${rx}deg) rotateZ(\${rz}deg)\`;
    }
    function setView(x, z) {
      rx = x; rz = z; applyTransform();
    }
    function selectZone(id, text) {
      document.querySelectorAll('.zone').forEach(el => {
        el.classList.toggle('active', el.dataset.zone === id);
      });
      info.textContent = text;
    }
    document.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.hud') || e.target.closest('.zone')) return;
      dragging = true; lx = e.clientX; ly = e.clientY;
    });
    document.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      rz += (e.clientX - lx) * 0.35;
      rx = Math.max(0, Math.min(80, rx - (e.clientY - ly) * 0.35));
      lx = e.clientX; ly = e.clientY;
      applyTransform();
    });
    document.addEventListener('pointerup', () => { dragging = false; });
  </script>
</body>
</html>`;
  fs.writeFileSync(path.join(HTML_DIR, 'horizon-villa.html'), html, 'utf8');
}

function run() {
  generatePalmTower();
  generateYasminGarden();
  generateOasisPenthouse();
  generateHtmlPlan();

  const thumbs = [
    {
      file: 'palm-tower-a.svg',
      title: 'برج النخيل',
      subtitle: 'BLOCK A',
      accentA: '#0ea5e9',
      accentB: '#10b981',
      unitsCount: 6,
    },
    {
      file: 'yasmin-garden.svg',
      title: 'مجمع الياسمين',
      subtitle: 'GROUND FLOOR',
      accentA: '#10b981',
      accentB: '#14b8a6',
      unitsCount: 4,
    },
    {
      file: 'oasis-penthouse.svg',
      title: 'أبراج الواحة',
      subtitle: 'PENTHOUSE',
      accentA: '#8b5cf6',
      accentB: '#0ea5e9',
      unitsCount: 3,
    },
    {
      file: 'horizon-villa.svg',
      title: 'فيلا الأفق',
      subtitle: 'HTML INTERACTIVE',
      accentA: '#06b6d4',
      accentB: '#3b82f6',
      unitsCount: 4,
    },
  ];

  for (const t of thumbs) {
    fs.writeFileSync(
      path.join(THUMBS_DIR, t.file),
      createArchitecturalSvgThumbnail(t),
      'utf8'
    );
  }

  const now = new Date().toISOString();
  const manifest = {
    version: 1,
    updatedAt: now,
    projects: [
      {
        id: 'palm-tower-a',
        name: 'برج النخيل السكني — الكتلة أ',
        floor: 'الدور الأول المتكرر',
        description:
          'مخطط معماري ثلاثي الأبعاد متكامل يضم 6 وحدات سكنية متنوعة بين الشقق القياسية ووحدات الدوبلكس ذات الشرفات الواسعة والبهو المركزي.',
        thumbnail: '/projects/thumbnails/palm-tower-a.svg',
        viewerType: 'obj',
        objFile: '/models/palm-tower-a.obj',
        mtlFile: '/models/palm-tower-a.mtl',
        apartments: [
          { id: 'apt1', label: 'شقة 1', area: '145 م²', rooms: '3 غرف + صالة', status: 'available' },
          { id: 'apt1d', label: 'شقة 1 - دوبلكس', area: '210 م²', rooms: '4 غرف + دورين', status: 'available' },
          { id: 'apt2', label: 'شقة 2', area: '138 م²', rooms: '3 غرف + مطبخ', status: 'reserved' },
          { id: 'apt2d', label: 'شقة 2 - دوبلكس', area: '205 م²', rooms: '4 غرف + تراس', status: 'available' },
          { id: 'apt3', label: 'شقة 3', area: '115 م²', rooms: 'غرفتان + مجلس', status: 'sold' },
          { id: 'apt4', label: 'شقة 4', area: '122 م²', rooms: 'غرفتان + صالة', status: 'available' },
        ],
        order: 0,
        visible: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'yasmin-garden',
        name: 'مجمع الياسمين — جناح الحدائق',
        floor: 'الدور الأرضي',
        description:
          'تصميم رحب للأدوار الأرضية يلتف حول فناء مائي مركزي مع حدائق خاصة ومداخل مستقلة لكل وحدة سكنية.',
        thumbnail: '/projects/thumbnails/yasmin-garden.svg',
        viewerType: 'obj',
        objFile: '/models/yasmin-garden.obj',
        mtlFile: '/models/yasmin-garden.mtl',
        apartments: [
          { id: 'apt1', label: 'شقة 1 - الحديقة الشرقية', area: '165 م²', rooms: '3 غرف + فناء', status: 'available' },
          { id: 'apt2', label: 'شقة 2 - الحديقة الغربية', area: '165 م²', rooms: '3 غرف + فناء', status: 'reserved' },
          { id: 'apt3', label: 'شقة 3 - ركنية', area: '180 م²', rooms: '4 غرف نوم', status: 'available' },
          { id: 'apt4', label: 'شقة 4 - عائلية', area: '155 م²', rooms: '3 غرف + خدمات', status: 'available' },
        ],
        order: 1,
        visible: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'oasis-penthouse',
        name: 'أبراج الواحة — طابق البنتهاوس',
        floor: 'الدور العشرون (البنتهاوس)',
        description:
          'وحدات بنتهاوس فاخرة بارتفاعات سقف مضاعفة وتراسات بانورامية مع حوض سباحة سماوي وإطلالات مفتوحة.',
        thumbnail: '/projects/thumbnails/oasis-penthouse.svg',
        viewerType: 'obj',
        objFile: '/models/oasis-penthouse.obj',
        mtlFile: '/models/oasis-penthouse.mtl',
        apartments: [
          { id: 'apt1', label: 'بنتهاوس 1 — بحري', area: '320 م²', rooms: '5 أجنحة + مسبح', status: 'available' },
          { id: 'apt2', label: 'بنتهاوس 2 — بانورامي', area: '295 م²', rooms: '4 أجنحة + تراس', status: 'reserved' },
          { id: 'apt3', label: 'جناح الروف التنفيذي', area: '190 م²', rooms: '3 غرف + استقبال', status: 'available' },
        ],
        order: 2,
        visible: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'horizon-villa-html',
        name: 'فيلا الأفق الذكية — مخطط تفاعلي',
        floor: 'فيلا مستقلة (HTML)',
        description:
          'نموذج عرض لمخطط HTML مستقل تفاعلي يوضح دعم المنصة الكامل لاستيراد وعرض ملفات المخططات التفاعلية المستقلة.',
        thumbnail: '/projects/thumbnails/horizon-villa.svg',
        viewerType: 'html',
        htmlFile: '/projects/html-plans/horizon-villa.html',
        apartments: [
          { id: 'apt1', label: 'جناح الاستقبال', area: '110 م²', rooms: 'مجلس + صالة', status: 'available' },
          { id: 'apt2', label: 'الجناح العائلي', area: '95 م²', rooms: 'معيشة + مطبخ', status: 'available' },
          { id: 'apt3', label: 'الجناح الرئيسي', area: '140 م²', rooms: '3 غرف نوم', status: 'available' },
          { id: 'apt4', label: 'الحديقة والمسبح', area: '160 م²', rooms: 'مسطح خارجي', status: 'available' },
        ],
        order: 3,
        visible: true,
        createdAt: now,
        updatedAt: now,
      },
    ],
  };

  fs.writeFileSync(PROJECTS_JSON, JSON.stringify(manifest, null, 2), 'utf8');
  console.log('Generated sample 3D OBJ/MTL models, HTML plan, SVG thumbnails, and projects.json!');
}

run();
