'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js';
import {
  ArrowRight,
  Box,
  Compass,
  Eye,
  EyeOff,
  Grid3X3,
  Layers,
  Maximize2,
  Minimize2,
  Moon,
  RotateCcw,
  RotateCw,
  Sun,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { ApartmentUnit, ProjectPlan } from '@/types/project';
import { resolveAssetUrl } from '@/lib/indexedDbAssets';
import { useTheme } from '@/components/ThemeProvider';

interface ThreeViewerProps {
  project: ProjectPlan;
  onBack?: () => void;
  showBackButton?: boolean;
}

interface MaterialSnapshot {
  color: THREE.Color;
  emissive: THREE.Color;
  emissiveIntensity: number;
  opacity: number;
  transparent: boolean;
  depthWrite: boolean;
  wireframe: boolean;
}

interface CameraTween {
  startTime: number;
  duration: number;
  fromPos: THREE.Vector3;
  toPos: THREE.Vector3;
  fromTarget: THREE.Vector3;
  toTarget: THREE.Vector3;
}

type ViewPreset = 'iso' | 'top' | 'front' | 'side';

function getStatusBadge(status?: ApartmentUnit['status']) {
  switch (status) {
    case 'reserved':
      return { text: 'محجوزة', cls: 'bg-amber-500/20 text-amber-600 dark:text-amber-300 border-amber-500/30' };
    case 'sold':
      return { text: 'مباعة', cls: 'bg-rose-500/20 text-rose-600 dark:text-rose-300 border-rose-500/30' };
    default:
      return { text: 'متاحة', cls: 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-500/30' };
  }
}

/**
 * Matches a Three.js object's hierarchy names against configured apartment IDs.
 * Tests exact matches first, then longest-ID prefix/substring matches so `apt1d` won't collide with `apt1`.
 */
function findMatchingApartmentId(
  obj: THREE.Object3D,
  apartments: ApartmentUnit[]
): string | null {
  if (apartments.length === 0) return null;

  const sortedApts = [...apartments].sort((a, b) => b.id.length - a.id.length);
  const ancestorNames: string[] = [];
  let curr: THREE.Object3D | null = obj;
  while (curr) {
    if (curr.name) ancestorNames.push(curr.name.toLowerCase());
    curr = curr.parent;
  }

  for (const name of ancestorNames) {
    for (const apt of sortedApts) {
      const id = apt.id.toLowerCase();
      if (name === id) return apt.id;
    }
  }

  for (const name of ancestorNames) {
    for (const apt of sortedApts) {
      const id = apt.id.toLowerCase();
      if (
        name.startsWith(`${id}_`) ||
        name.startsWith(`${id}-`) ||
        name.startsWith(`${id}.`) ||
        name.startsWith(`${id} `) ||
        name.includes(`_${id}`) ||
        name.includes(`-${id}`)
      ) {
        return apt.id;
      }
    }
  }

  for (const name of ancestorNames) {
    for (const apt of sortedApts) {
      const id = apt.id.toLowerCase();
      if (name.includes(id)) return apt.id;
    }
  }

  return null;
}

export function ThreeViewer({
  project,
  onBack,
  showBackButton = true,
}: ThreeViewerProps) {
  const { theme, toggleTheme } = useTheme();
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [loading, setLoading] = useState(true);
  const [loadProgress, setLoadProgress] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [selectedAptId, setSelectedAptId] = useState<string | null>(null);
  const [isolateMode, setIsolateMode] = useState(false);
  const [autoRotate, setAutoRotate] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
  const [wireframeMode, setWireframeMode] = useState(false);
  const [hudHidden, setHudHidden] = useState(false);
  const [isBrowserFullscreen, setIsBrowserFullscreen] = useState(false);
  const [matchedGroupIds, setMatchedGroupIds] = useState<string[]>([]);

  // Three.js refs
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const modelRootRef = useRef<THREE.Group | null>(null);
  const gridRef = useRef<THREE.GridHelper | null>(null);
  const groundPlaneRef = useRef<THREE.Mesh | null>(null);
  const modelBoundsRef = useRef<{ center: THREE.Vector3; size: THREE.Vector3; radius: number } | null>(null);
  const tweenRef = useRef<CameraTween | null>(null);
  const materialSnapshotsRef = useRef<WeakMap<THREE.Material, MaterialSnapshot>>(new WeakMap());

  const selectedApt = useMemo(
    () => project.apartments.find((a) => a.id === selectedAptId) ?? null,
    [project.apartments, selectedAptId]
  );

  const startCameraTween = useCallback((toPos: THREE.Vector3, toTarget: THREE.Vector3, duration = 620) => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls) return;
    tweenRef.current = {
      startTime: performance.now(),
      duration,
      fromPos: camera.position.clone(),
      toPos: toPos.clone(),
      fromTarget: controls.target.clone(),
      toTarget: toTarget.clone(),
    };
  }, []);

  const setViewPreset = useCallback(
    (preset: ViewPreset, customBox?: THREE.Box3) => {
      const bounds = modelBoundsRef.current;
      if (!bounds && !customBox) return;

      let center = bounds ? bounds.center.clone() : new THREE.Vector3();
      let radius = bounds ? bounds.radius : 12;

      if (customBox && !customBox.isEmpty()) {
        center = customBox.getCenter(new THREE.Vector3());
        const sphere = customBox.getBoundingSphere(new THREE.Sphere());
        radius = Math.max(sphere.radius, 3);
      }

      const dist = Math.max(radius * 2.05, 5.5);
      let targetPos = new THREE.Vector3();

      switch (preset) {
        case 'top':
          targetPos = new THREE.Vector3(center.x, center.y + dist * 1.32, center.z + 0.01);
          break;
        case 'front':
          targetPos = new THREE.Vector3(center.x, center.y + dist * 0.25, center.z + dist * 1.15);
          break;
        case 'side':
          targetPos = new THREE.Vector3(center.x + dist * 1.15, center.y + dist * 0.25, center.z);
          break;
        case 'iso':
        default:
          targetPos = new THREE.Vector3(
            center.x + dist * 0.72,
            center.y + dist * 0.78,
            center.z + dist * 0.85
          );
          break;
      }

      startCameraTween(targetPos, center);
    },
    [startCameraTween]
  );

  const zoomBy = useCallback(
    (factor: number) => {
      const camera = cameraRef.current;
      const controls = controlsRef.current;
      if (!camera || !controls) return;
      const offset = camera.position.clone().sub(controls.target);
      const len = offset.length();
      const nextLen = THREE.MathUtils.clamp(len * factor, 2.5, 160);
      offset.setLength(nextLen);
      startCameraTween(controls.target.clone().add(offset), controls.target.clone(), 280);
    },
    [startCameraTween]
  );

  const toggleBrowserFullscreen = useCallback(async () => {
    if (typeof document === 'undefined') return;
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
        setIsBrowserFullscreen(true);
      } else {
        await document.exitFullscreen();
        setIsBrowserFullscreen(false);
      }
    } catch {
      // Ignore if fullscreen is blocked
    }
  }, []);

  useEffect(() => {
    const onFsChange = () => {
      setIsBrowserFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Sync theme colors dynamically without reloading the 3D model
  useEffect(() => {
    const scene = sceneRef.current;
    const grid = gridRef.current;
    const ground = groundPlaneRef.current;
    if (!scene) return;

    const isDark = theme === 'dark';
    const bgColor = new THREE.Color(isDark ? 0x070d19 : 0xf1f5f9);
    scene.background = bgColor;
    scene.fog = new THREE.FogExp2(bgColor.getHex(), isDark ? 0.0085 : 0.007);

    if (grid) {
      const mats = Array.isArray(grid.material) ? grid.material : [grid.material];
      mats.forEach((m, idx) => {
        if (m instanceof THREE.LineBasicMaterial) {
          m.color.setHex(idx === 0 ? (isDark ? 0x1e3a5f : 0x94a3b8) : (isDark ? 0x0f1f38 : 0xcbd5e1));
          m.opacity = isDark ? 0.48 : 0.55;
          m.transparent = true;
        }
      });
    }

    if (ground && ground.material instanceof THREE.ShadowMaterial) {
      ground.material.opacity = isDark ? 0.35 : 0.14;
    }
  }, [theme]);

  // Sync grid visibility
  useEffect(() => {
    if (gridRef.current) {
      gridRef.current.visible = showGrid;
    }
  }, [showGrid]);

  // Sync auto-rotate
  useEffect(() => {
    if (controlsRef.current) {
      controlsRef.current.autoRotate = autoRotate;
      controlsRef.current.autoRotateSpeed = 1.25;
    }
  }, [autoRotate]);

  // Apply apartment highlight / isolation + wireframe state
  useEffect(() => {
    const root = modelRootRef.current;
    if (!root) return;

    const snapshots = materialSnapshotsRef.current;
    const selectedBox = new THREE.Box3();
    let hasMatchedSelected = false;

    root.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const aptId = child.userData.apartmentId as string | null | undefined;
      const isMatch = Boolean(selectedAptId && aptId === selectedAptId);
      if (isMatch) {
        hasMatchedSelected = true;
        selectedBox.expandByObject(child);
      }
    });

    root.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const aptId = child.userData.apartmentId as string | null | undefined;
      const isSelected = Boolean(selectedAptId && aptId === selectedAptId);

      // Determine visibility
      if (selectedAptId && hasMatchedSelected && isolateMode) {
        child.visible = isSelected;
      } else {
        child.visible = true;
      }

      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const mat of mats) {
        if (!mat) continue;
        const snap = snapshots.get(mat);
        if (!snap) continue;

        if ('wireframe' in mat) {
          (mat as THREE.MeshStandardMaterial).wireframe = wireframeMode || snap.wireframe;
        }

        if (!selectedAptId || !hasMatchedSelected) {
          // Restore default
          mat.opacity = snap.opacity;
          mat.transparent = snap.transparent;
          mat.depthWrite = snap.depthWrite;
          if ('emissive' in mat && mat.emissive instanceof THREE.Color) {
            mat.emissive.copy(snap.emissive);
            (mat as THREE.MeshPhongMaterial).emissiveIntensity = snap.emissiveIntensity;
          }
        } else if (isSelected) {
          mat.opacity = Math.max(snap.opacity, 0.85);
          mat.transparent = snap.transparent;
          mat.depthWrite = true;
          if ('emissive' in mat && mat.emissive instanceof THREE.Color) {
            mat.emissive.setHex(0x0ea5e9);
            (mat as THREE.MeshPhongMaterial).emissiveIntensity = 0.22;
          }
        } else {
          // Dim non-selected units gently in Highlight mode
          mat.transparent = true;
          mat.opacity = Math.min(snap.opacity, 0.16);
          mat.depthWrite = false;
          if ('emissive' in mat && mat.emissive instanceof THREE.Color) {
            mat.emissive.copy(snap.emissive);
            (mat as THREE.MeshPhongMaterial).emissiveIntensity = snap.emissiveIntensity;
          }
        }

        mat.needsUpdate = true;
      }
    });

    if (selectedAptId && hasMatchedSelected && !selectedBox.isEmpty()) {
      setViewPreset('iso', selectedBox);
    }
  }, [selectedAptId, isolateMode, wireframeMode, setViewPreset]);

  // Main Three.js setup & OBJ/MTL loading effect
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let disposed = false;
    const blobUrlsToRevoke: string[] = [];
    let animId = 0;

    setLoading(true);
    setLoadProgress(10);
    setErrorMsg(null);
    setSelectedAptId(null);
    setMatchedGroupIds([]);

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    const scene = new THREE.Scene();
    const isDark = document.documentElement.classList.contains('dark');
    const bgHex = isDark ? 0x070d19 : 0xf1f5f9;
    scene.background = new THREE.Color(bgHex);
    scene.fog = new THREE.FogExp2(bgHex, isDark ? 0.0085 : 0.007);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 600);
    camera.position.set(18, 18, 22);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.minDistance = 2.5;
    controls.maxDistance = 160;
    controlsRef.current = controls;

    // Architectural studio lighting
    const hemiLight = new THREE.HemisphereLight(0xffffff, 0x64748b, 1.15);
    hemiLight.position.set(0, 40, 0);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(0xfffbeb, 1.65);
    sunLight.position.set(22, 34, 18);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.width = 2048;
    sunLight.shadow.mapSize.height = 2048;
    sunLight.shadow.camera.near = 1;
    sunLight.shadow.camera.far = 110;
    const d = 28;
    sunLight.shadow.camera.left = -d;
    sunLight.shadow.camera.right = d;
    sunLight.shadow.camera.top = d;
    sunLight.shadow.camera.bottom = -d;
    sunLight.shadow.bias = -0.0005;
    scene.add(sunLight);

    const fillLight = new THREE.DirectionalLight(0xe0f2fe, 0.65);
    fillLight.position.set(-20, 14, -18);
    scene.add(fillLight);

    // Architectural Ground & Grid
    const grid = new THREE.GridHelper(
      80,
      40,
      isDark ? 0x1e3a5f : 0x94a3b8,
      isDark ? 0x0f1f38 : 0xcbd5e1
    );
    grid.position.y = -0.02;
    const gridMats = Array.isArray(grid.material) ? grid.material : [grid.material];
    gridMats.forEach((m) => {
      m.transparent = true;
      m.opacity = isDark ? 0.48 : 0.55;
    });
    scene.add(grid);
    gridRef.current = grid;

    const groundGeo = new THREE.PlaneGeometry(140, 140);
    const groundMat = new THREE.ShadowMaterial({ opacity: isDark ? 0.35 : 0.14 });
    const groundMesh = new THREE.Mesh(groundGeo, groundMat);
    groundMesh.rotation.x = -Math.PI / 2;
    groundMesh.position.y = -0.03;
    groundMesh.receiveShadow = true;
    scene.add(groundMesh);
    groundPlaneRef.current = groundMesh;

    // Cancel camera tween if user grabs controls manually
    const onControlStart = () => {
      tweenRef.current = null;
    };
    controls.addEventListener('start', onControlStart);

    // Click-to-select apartment directly on 3D canvas
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downX = 0;
    let downY = 0;

    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };

    const onPointerUp = (e: PointerEvent) => {
      const moved = Math.hypot(e.clientX - downX, e.clientY - downY);
      if (moved > 6 || !modelRootRef.current) return;

      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(modelRootRef.current.children, true);
      const validHit = hits.find((h) => h.object.visible && h.object.userData.apartmentId);
      if (validHit) {
        const hitAptId = validHit.object.userData.apartmentId as string;
        setSelectedAptId((prev) => (prev === hitAptId ? null : hitAptId));
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    // Resize handling
    const handleResize = () => {
      if (!container || disposed) return;
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', handleResize);

    // Animation loop
    const animate = (now: number) => {
      if (disposed) return;
      animId = requestAnimationFrame(animate);

      const tween = tweenRef.current;
      if (tween) {
        const elapsed = now - tween.startTime;
        const t = Math.min(1, elapsed / tween.duration);
        const eased = 1 - Math.pow(1 - t, 3);
        camera.position.lerpVectors(tween.fromPos, tween.toPos, eased);
        controls.target.lerpVectors(tween.fromTarget, tween.toTarget, eased);
        if (t >= 1) tweenRef.current = null;
      }

      controls.update();
      renderer.render(scene, camera);
    };
    animId = requestAnimationFrame(animate);

    async function loadModel() {
      try {
        if (!project.objFile) {
          throw new Error('لم يتم تحديد ملف OBJ لهذا المخطط.');
        }

        const resolvedObj = await resolveAssetUrl(project.objFile);
        if (resolvedObj.isBlob && resolvedObj.url) blobUrlsToRevoke.push(resolvedObj.url);
        if (!resolvedObj.url) throw new Error('تعذر قراءة ملف النموذج ثلاثي الأبعاد (.obj).');

        const resolvedMtl = project.mtlFile
          ? await resolveAssetUrl(project.mtlFile)
          : { url: null, isBlob: false };
        if (resolvedMtl.isBlob && resolvedMtl.url) blobUrlsToRevoke.push(resolvedMtl.url);

        // Resolve texture files for LoadingManager URL interception
        const textureLookup = new Map<string, string>();
        if (project.textureFiles) {
          for (const [name, ref] of Object.entries(project.textureFiles)) {
            const res = await resolveAssetUrl(ref);
            if (res.isBlob && res.url) blobUrlsToRevoke.push(res.url);
            if (res.url) textureLookup.set(name.toLowerCase(), res.url);
          }
        }

        const manager = new THREE.LoadingManager();
        if (textureLookup.size > 0) {
          manager.setURLModifier((url) => {
            const clean = url.split('?')[0].split('#')[0];
            const base = clean.split('/').pop()?.split('\\').pop()?.toLowerCase() ?? '';
            return textureLookup.get(base) ?? url;
          });
        }

        setLoadProgress(30);

        const objLoader = new OBJLoader(manager);

        if (resolvedMtl.url) {
          try {
            const mtlLoader = new MTLLoader(manager);
            const mtlBase = resolvedMtl.url.startsWith('blob:')
              ? ''
              : resolvedMtl.url.slice(0, resolvedMtl.url.lastIndexOf('/') + 1);
            if (mtlBase) mtlLoader.setResourcePath(mtlBase);

            const materials = await mtlLoader.loadAsync(resolvedMtl.url);
            materials.preload();
            objLoader.setMaterials(materials);
          } catch {
            // Fall back cleanly to default architectural shader if MTL fails
          }
        }

        setLoadProgress(65);
        const loadedObj = await objLoader.loadAsync(resolvedObj.url);
        if (disposed) return;

        // Normalize position and center horizontally on ground plane y = 0
        const rawBox = new THREE.Box3().setFromObject(loadedObj);
        const rawSize = rawBox.getSize(new THREE.Vector3());
        const maxDim = Math.max(rawSize.x, rawSize.y, rawSize.z) || 1;
        // Scale massive millimeter/centimeter architectural exports cleanly into ~24-unit stage
        let normScale = 1;
        if (maxDim > 80) normScale = 24 / maxDim;
        else if (maxDim < 4) normScale = 14 / maxDim;
        loadedObj.scale.setScalar(normScale);

        loadedObj.updateMatrixWorld(true);
        const scaledBox = new THREE.Box3().setFromObject(loadedObj);
        const center = scaledBox.getCenter(new THREE.Vector3());
        loadedObj.position.set(-center.x, -scaledBox.min.y, -center.z);
        loadedObj.updateMatrixWorld(true);

        const finalBox = new THREE.Box3().setFromObject(loadedObj);
        const finalCenter = finalBox.getCenter(new THREE.Vector3());
        const finalSize = finalBox.getSize(new THREE.Vector3());
        const finalSphere = finalBox.getBoundingSphere(new THREE.Sphere());

        modelBoundsRef.current = {
          center: finalCenter,
          size: finalSize,
          radius: Math.max(finalSphere.radius, 4),
        };

        const foundIds = new Set<string>();
        const snapshots = new WeakMap<THREE.Material, MaterialSnapshot>();

        loadedObj.traverse((child) => {
          if (!(child instanceof THREE.Mesh)) return;
          child.castShadow = true;
          child.receiveShadow = true;

          const matchedApt = findMatchingApartmentId(child, project.apartments);
          child.userData.apartmentId = matchedApt;
          if (matchedApt) foundIds.add(matchedApt);

          // Clone material per mesh so highlighting one apartment never dims another
          const assignMaterialClone = (mat?: THREE.Material): THREE.Material => {
            if (!mat) {
              const fallback = new THREE.MeshStandardMaterial({
                color: 0xe2e8f0,
                roughness: 0.72,
                metalness: 0.08,
                side: THREE.DoubleSide,
              });
              snapshots.set(fallback, {
                color: fallback.color.clone(),
                emissive: fallback.emissive.clone(),
                emissiveIntensity: fallback.emissiveIntensity,
                opacity: 1,
                transparent: false,
                depthWrite: true,
                wireframe: false,
              });
              return fallback;
            }
            const cloned = mat.clone();
            if ('side' in cloned) cloned.side = THREE.DoubleSide;
            const std = cloned as THREE.MeshPhongMaterial;
            snapshots.set(cloned, {
              color: std.color ? std.color.clone() : new THREE.Color(0xffffff),
              emissive: std.emissive ? std.emissive.clone() : new THREE.Color(0x000000),
              emissiveIntensity: typeof std.emissiveIntensity === 'number' ? std.emissiveIntensity : 1,
              opacity: typeof cloned.opacity === 'number' ? cloned.opacity : 1,
              transparent: Boolean(cloned.transparent || (typeof cloned.opacity === 'number' && cloned.opacity < 0.99)),
              depthWrite: cloned.depthWrite ?? true,
              wireframe: Boolean(std.wireframe),
            });
            return cloned;
          };

          if (Array.isArray(child.material)) {
            child.material = child.material.map(assignMaterialClone);
          } else {
            child.material = assignMaterialClone(child.material);
          }
        });

        materialSnapshotsRef.current = snapshots;
        setMatchedGroupIds(Array.from(foundIds));

        const rootGroup = new THREE.Group();
        rootGroup.add(loadedObj);
        scene.add(rootGroup);
        modelRootRef.current = rootGroup;

        // Place camera at initial isometric angle immediately
        const dist = Math.max(modelBoundsRef.current.radius * 2.05, 8);
        camera.position.set(
          finalCenter.x + dist * 0.72,
          finalCenter.y + dist * 0.78,
          finalCenter.z + dist * 0.85
        );
        controls.target.copy(finalCenter);
        controls.update();

        setLoadProgress(100);
        setLoading(false);
      } catch (err) {
        if (disposed) return;
        const msg = err instanceof Error ? err.message : 'حدث خطأ أثناء تحميل المخطط ثلاثي الأبعاد.';
        setErrorMsg(msg);
        setLoading(false);
      }
    }

    loadModel();

    return () => {
      disposed = true;
      cancelAnimationFrame(animId);
      window.removeEventListener('resize', handleResize);
      controls.removeEventListener('start', onControlStart);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      controls.dispose();
      renderer.dispose();
      if (modelRootRef.current) {
        modelRootRef.current.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.geometry?.dispose();
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            mats.forEach((m) => m?.dispose());
          }
        });
      }
      blobUrlsToRevoke.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [project]);

  const handleResetView = () => {
    setSelectedAptId(null);
    setIsolateMode(false);
    setViewPreset('iso');
  };

  return (
    <div className="relative w-full h-screen overflow-hidden select-none bg-slate-100 dark:bg-[#070d19]">
      {/* 3D WebGL Canvas Mount */}
      <div ref={containerRef} className="w-full h-full cursor-grab active:cursor-grabbing" />

      {/* Top Floating Bar */}
      <div className="pointer-events-none fixed inset-x-0 top-0 z-30 flex items-start justify-between gap-3 p-4 sm:p-6">
        {/* Floating Return Button + Project Title */}
        <div className="pointer-events-auto flex flex-wrap items-center gap-3">
          {showBackButton && onBack && (
            <button
              onClick={onBack}
              className="group flex items-center gap-2.5 rounded-2xl border border-white/60 bg-white/75 px-4 py-2.5 text-sm font-bold text-slate-800 shadow-lg shadow-slate-900/10 backdrop-blur-xl transition-all hover:scale-[1.02] hover:bg-white dark:border-white/15 dark:bg-slate-900/75 dark:text-slate-100 dark:shadow-black/40 dark:hover:bg-slate-900"
            >
              <ArrowRight className="h-4 w-4 text-sky-600 transition-transform group-hover:translate-x-0.5 dark:text-sky-400" />
              <span>العودة إلى الرئيسية</span>
            </button>
          )}

          {!hudHidden && (
            <div className="hidden sm:flex items-center gap-3 rounded-2xl border border-white/60 bg-white/70 px-4 py-2 shadow-lg shadow-slate-900/5 backdrop-blur-xl dark:border-white/10 dark:bg-slate-900/70">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500/15 text-sky-600 dark:text-sky-400">
                <Box className="h-5 w-5" />
              </div>
              <div>
                <h1 className="text-sm font-bold text-slate-900 dark:text-white leading-tight">
                  {project.name}
                </h1>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {project.floor} • {project.apartments.length} شقق
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Top-Left Utility Controls */}
        <div className="pointer-events-auto flex items-center gap-2">
          <button
            onClick={toggleTheme}
            title={theme === 'dark' ? 'التبديل للوضع الفاتح' : 'التبديل للوضع الداكن'}
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/60 bg-white/75 text-slate-700 shadow-lg backdrop-blur-xl transition hover:bg-white dark:border-white/15 dark:bg-slate-900/75 dark:text-slate-200 dark:hover:bg-slate-900"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4" />}
          </button>

          <button
            onClick={toggleBrowserFullscreen}
            title="ملء الشاشة"
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/60 bg-white/75 text-slate-700 shadow-lg backdrop-blur-xl transition hover:bg-white dark:border-white/15 dark:bg-slate-900/75 dark:text-slate-200 dark:hover:bg-slate-900"
          >
            {isBrowserFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>

          <button
            onClick={() => setHudHidden((prev) => !prev)}
            title={hudHidden ? 'إظهار أدوات التحكم' : 'إخفاء أدوات التحكم'}
            className="flex h-10 items-center gap-1.5 rounded-xl border border-white/60 bg-white/75 px-3 text-xs font-semibold text-slate-700 shadow-lg backdrop-blur-xl transition hover:bg-white dark:border-white/15 dark:bg-slate-900/75 dark:text-slate-200 dark:hover:bg-slate-900"
          >
            {hudHidden ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
            <span className="hidden md:inline">{hudHidden ? 'إظهار الأدوات' : 'عرض صافي'}</span>
          </button>
        </div>
      </div>

      {/* Selected Apartment Info Card (Floating on Right/Start side) */}
      {!hudHidden && selectedApt && !loading && !errorMsg && (
        <div className="pointer-events-auto fixed right-4 top-20 sm:right-6 sm:top-24 z-20 w-72 max-w-[calc(100vw-2rem)] rounded-2xl border border-white/60 bg-white/80 p-4 shadow-xl backdrop-blur-xl dark:border-white/15 dark:bg-slate-900/80">
          <div className="flex items-start justify-between gap-2">
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-sky-600 dark:text-sky-400">
                {selectedApt.id}
              </span>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                {selectedApt.label}
              </h2>
            </div>
            <span
              className={`rounded-lg border px-2 py-0.5 text-[11px] font-bold ${
                getStatusBadge(selectedApt.status).cls
              }`}
            >
              {getStatusBadge(selectedApt.status).text}
            </span>
          </div>

          {(selectedApt.area || selectedApt.rooms) && (
            <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
              {selectedApt.area && (
                <div className="rounded-xl bg-slate-900/5 px-2.5 py-2 dark:bg-white/5">
                  <div className="text-slate-500 dark:text-slate-400">المساحة</div>
                  <div className="font-bold text-slate-800 dark:text-slate-100">{selectedApt.area}</div>
                </div>
              )}
              {selectedApt.rooms && (
                <div className="rounded-xl bg-slate-900/5 px-2.5 py-2 dark:bg-white/5">
                  <div className="text-slate-500 dark:text-slate-400">التفاصيل</div>
                  <div className="font-bold text-slate-800 dark:text-slate-100">{selectedApt.rooms}</div>
                </div>
              )}
            </div>
          )}

          {matchedGroupIds.includes(selectedApt.id) && (
            <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-200/70 pt-3 dark:border-white/10">
              <span className="text-xs text-slate-600 dark:text-slate-300">نمط التركيز:</span>
              <div className="flex rounded-xl bg-slate-900/5 p-0.5 dark:bg-white/5">
                <button
                  onClick={() => setIsolateMode(false)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                    !isolateMode
                      ? 'bg-sky-600 text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  تظليل
                </button>
                <button
                  onClick={() => setIsolateMode(true)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                    isolateMode
                      ? 'bg-sky-600 text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  عزل كامل
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Bottom Floating Dock: Apartments + Camera Controls */}
      {!hudHidden && !loading && !errorMsg && (
        <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex flex-col items-center gap-2.5 p-4 sm:p-6">
          {/* Apartments Strip */}
          {project.apartments.length > 0 && (
            <div className="pointer-events-auto flex max-w-full items-center gap-1.5 overflow-x-auto rounded-2xl border border-white/60 bg-white/75 p-1.5 shadow-xl shadow-slate-900/10 backdrop-blur-xl dark:border-white/15 dark:bg-slate-900/75 dark:shadow-black/50">
              <button
                onClick={handleResetView}
                className={`shrink-0 rounded-xl px-3.5 py-2 text-xs font-bold transition-all ${
                  selectedAptId === null
                    ? 'bg-sky-600 text-white shadow-md shadow-sky-600/25'
                    : 'text-slate-700 hover:bg-slate-900/5 dark:text-slate-200 dark:hover:bg-white/10'
                }`}
              >
                كامل المخطط
              </button>

              {project.apartments.map((apt) => {
                const isActive = selectedAptId === apt.id;
                return (
                  <button
                    key={apt.id}
                    onClick={() => setSelectedAptId(isActive ? null : apt.id)}
                    className={`shrink-0 flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition-all ${
                      isActive
                        ? 'bg-sky-600 text-white shadow-md shadow-sky-600/25'
                        : 'text-slate-700 hover:bg-slate-900/5 dark:text-slate-200 dark:hover:bg-white/10'
                    }`}
                  >
                    <span>{apt.label}</span>
                    <span
                      className={`rounded-md px-1.5 py-0.5 text-[10px] font-mono ${
                        isActive
                          ? 'bg-white/20 text-white'
                          : 'bg-slate-900/5 text-slate-500 dark:bg-white/10 dark:text-slate-400'
                      }`}
                    >
                      {apt.id}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Camera & View Tools Bar */}
          <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-1.5 rounded-2xl border border-white/60 bg-white/75 p-1.5 shadow-xl shadow-slate-900/10 backdrop-blur-xl dark:border-white/15 dark:bg-slate-900/75 dark:shadow-black/50">
            <button
              onClick={() => setViewPreset('iso')}
              className="flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-900/5 dark:text-slate-200 dark:hover:bg-white/10"
              title="منظور ثلاثي الأبعاد"
            >
              <Compass className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
              <span>منظور 3D</span>
            </button>
            <button
              onClick={() => setViewPreset('top')}
              className="flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-900/5 dark:text-slate-200 dark:hover:bg-white/10"
              title="مسقط علوي 2D"
            >
              <Layers className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>مسقط علوي</span>
            </button>
            <button
              onClick={() => setViewPreset('front')}
              className="hidden sm:flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-900/5 dark:text-slate-200 dark:hover:bg-white/10"
            >
              <span>واجهة أمامية</span>
            </button>
            <button
              onClick={() => setViewPreset('side')}
              className="hidden sm:flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-900/5 dark:text-slate-200 dark:hover:bg-white/10"
            >
              <span>واجهة جانبية</span>
            </button>

            <div className="mx-1 h-5 w-px bg-slate-300/60 dark:bg-white/15" />

            <button
              onClick={() => zoomBy(0.78)}
              title="تكبير"
              className="rounded-xl p-2 text-slate-700 transition hover:bg-slate-900/5 dark:text-slate-200 dark:hover:bg-white/10"
            >
              <ZoomIn className="h-4 w-4" />
            </button>
            <button
              onClick={() => zoomBy(1.25)}
              title="تصغير"
              className="rounded-xl p-2 text-slate-700 transition hover:bg-slate-900/5 dark:text-slate-200 dark:hover:bg-white/10"
            >
              <ZoomOut className="h-4 w-4" />
            </button>
            <button
              onClick={() => setAutoRotate((v) => !v)}
              title="تدوير تلقائي"
              className={`rounded-xl p-2 transition ${
                autoRotate
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-700 hover:bg-slate-900/5 dark:text-slate-200 dark:hover:bg-white/10'
              }`}
            >
              <RotateCw className="h-4 w-4" />
            </button>
            <button
              onClick={() => setShowGrid((v) => !v)}
              title="الشبكة الأرضية"
              className={`rounded-xl p-2 transition ${
                showGrid
                  ? 'bg-slate-900/10 text-sky-600 dark:bg-white/15 dark:text-sky-400'
                  : 'text-slate-700 hover:bg-slate-900/5 dark:text-slate-200 dark:hover:bg-white/10'
              }`}
            >
              <Grid3X3 className="h-4 w-4" />
            </button>
            <button
              onClick={() => setWireframeMode((v) => !v)}
              title="عرض الخطوط الهيكلية"
              className={`rounded-xl px-2.5 py-1.5 text-xs font-semibold transition ${
                wireframeMode
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-700 hover:bg-slate-900/5 dark:text-slate-200 dark:hover:bg-white/10'
              }`}
            >
              هيكلي
            </button>
            <button
              onClick={handleResetView}
              title="إعادة ضبط الكاميرا"
              className="flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-900/5 dark:text-slate-200 dark:hover:bg-white/10"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span className="hidden md:inline">إعادة ضبط</span>
            </button>
          </div>
        </div>
      )}

      {/* Loading Overlay */}
      {loading && (
        <div className="fixed inset-0 z-40 flex flex-col items-center justify-center bg-slate-100/80 backdrop-blur-md dark:bg-slate-950/80">
          <div className="w-72 rounded-3xl border border-white/60 bg-white/80 p-6 text-center shadow-2xl backdrop-blur-xl dark:border-white/15 dark:bg-slate-900/85">
            <div className="mx-auto mb-4 h-12 w-12 animate-spin rounded-full border-4 border-sky-500/20 border-t-sky-600 dark:border-t-sky-400" />
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              جاري تجهيز المخطط ثلاثي الأبعاد
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{project.name}</p>
            <div className="mt-4 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
              <div
                className="h-full rounded-full bg-sky-600 transition-all duration-300"
                style={{ width: `${loadProgress}%` }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Error State */}
      {errorMsg && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-100/90 p-6 backdrop-blur-md dark:bg-slate-950/90">
          <div className="max-w-md rounded-3xl border border-rose-500/30 bg-white/90 p-6 text-center shadow-2xl backdrop-blur-xl dark:bg-slate-900/90">
            <h3 className="text-lg font-bold text-rose-600 dark:text-rose-400">
              تعذر فتح المخطط ثلاثي الأبعاد
            </h3>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{errorMsg}</p>
            {onBack && (
              <button
                onClick={onBack}
                className="mt-5 rounded-xl bg-sky-600 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-sky-700"
              >
                العودة إلى الرئيسية
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
