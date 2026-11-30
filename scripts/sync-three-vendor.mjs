import fs from 'node:fs';
import path from 'node:path';

const outDir = path.join(process.cwd(), 'public', 'vendor', 'three');
fs.mkdirSync(outDir, { recursive: true });

fs.copyFileSync(
  path.join(process.cwd(), 'node_modules/three/build/three.module.min.js'),
  path.join(outDir, 'three.module.min.js')
);
fs.copyFileSync(
  path.join(process.cwd(), 'node_modules/three/build/three.core.min.js'),
  path.join(outDir, 'three.core.min.js')
);

const addons = [
  ['node_modules/three/examples/jsm/controls/OrbitControls.js', 'OrbitControls.js'],
  ['node_modules/three/examples/jsm/loaders/OBJLoader.js', 'OBJLoader.js'],
  ['node_modules/three/examples/jsm/loaders/MTLLoader.js', 'MTLLoader.js'],
];

for (const [src, name] of addons) {
  let code = fs.readFileSync(path.join(process.cwd(), src), 'utf8');
  code = code.replace(/from\s+['"]three['"]\s*;/g, "from './three.module.min.js';");
  fs.writeFileSync(path.join(outDir, name), code, 'utf8');
}

console.log('Synced Three.js vendor files to public/vendor/three/');
