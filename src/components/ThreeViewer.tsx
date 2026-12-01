'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BookOpen,
  Box,
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  EyeOff,
  Home,
  Layers,
  Map as MapIcon,
  MapPin,
  Maximize2,
  Minimize2,
  MousePointerClick,
  RotateCw,
  X,
} from 'lucide-react';
import type { ApartmentFloorPrice, ProjectPlan } from '@/types/project';
import { resolveAssetUrl } from '@/lib/indexedDbAssets';

function formatAreaDisplay(raw?: string): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';
  return /[a-zA-Z\u0600-\u06FF²]/.test(trimmed) ? trimmed : `${trimmed} م²`;
}

interface ThreeViewerProps {
  project: ProjectPlan;
  onBack?: () => void;
  showBackButton?: boolean;
}

type CamMode = 'perspective' | 'top90' | 'tour360';
type BrochureMode = 'closed' | 'compact' | 'expanded' | 'fullscreen';
type CameraLensKey = '0.4x' | '0.6x' | '0.8x';
const CAMERA_LENS_OPTIONS: readonly CameraLensKey[] = ['0.4x', '0.6x', '0.8x'];

function computeTargetFov(mode: CamMode, lens: CameraLensKey, aspect: number): number {
  if (mode === 'top90') return 44;
  // Boost vertical FOV on portrait phones so rooms preserve a spacious ultra-wide lens feel
  const portraitBoost = aspect > 0 && aspect < 0.9 ? (1 - Math.max(0.42, aspect)) * 22 : 0;
  if (mode === 'tour360') {
    const base = lens === '0.4x' ? 105 : lens === '0.6x' ? 92 : TOUR_FOV;
    return Math.min(120, Math.round(base + portraitBoost));
  }
  const base = lens === '0.4x' ? 76 : lens === '0.6x' ? 66 : 54;
  return Math.min(92, Math.round(base + portraitBoost * 0.55));
}

interface MaterialSnapshot {
  origColor: THREE.Color;
  origOpacity: number;
  origTransparent: boolean;
}

interface RoomFloorMeta {
  aptId: string;
  rawSuffix: string;
  arabicName: string;
}

interface RoomItem {
  mesh: THREE.Mesh;
  aptId: string;
  arabicName: string;
  lengthM: number;
  widthM: number;
  netArea: number;
  center: THREE.Vector3;
  safeEyePos: THREE.Vector3;
}

interface WallSegment2D {
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  mesh: THREE.Mesh;
}

interface CameraTween {
  startTime: number;
  duration: number;
  fromPos: THREE.Vector3;
  toPos: THREE.Vector3;
  fromTarget: THREE.Vector3;
  toTarget: THREE.Vector3;
  fromFov: number;
  toFov: number;
}

interface TourEntryTween {
  startTime: number;
  duration: number;
  fromPos: THREE.Vector3;
  toPos: THREE.Vector3;
  fromQuat: THREE.Quaternion;
  toQuat: THREE.Quaternion;
  fromFov: number;
  toFov: number;
  roofActivated: boolean;
}

const EYE_HEIGHT = 1.70;
const WALK_SPEED = 2.1;
const COLLISION_RADIUS = 0.40;
const PERSPECTIVE_FOV = 50;
const TOUR_FOV = 78;
const CONCRETE_GRAY_HEX = 0x9ca3af;

const APT_FLOOR_ZONE_COLORS: Record<string, string> = {
  apt1: '#93c5fd',
  apt1d: '#b4b8e8',
  apt2: '#f2be9b',
  apt2d: '#e7b4cc',
  apt3: '#9ed6bd',
  apt4: '#9cd5d1',
};
const FALLBACK_PASTEL_COLORS = ['#93c5fd', '#b4b8e8', '#f2be9b', '#e7b4cc', '#9ed6bd', '#9cd5d1'];

const UNIT_SHARED_RULES: Record<string, { exactOrPrefix: string[]; shared: string[] }> = {
  apt1: {
    exactOrPrefix: ['apt1', 'apt_bathroom', 'apt_kitchen'],
    shared: ['shared_apt1_apt2', 'shared_apt1_apt3', 'shared_apt1_core_c'],
  },
  apt1d: {
    exactOrPrefix: ['apt1d', 'group3'],
    shared: ['shared_apt2_apt1d', 'shared_apt1d_core_d', 'shared_apt1d_core_c', 'shared_apt4_apt1d'],
  },
  apt2: {
    exactOrPrefix: ['apt2'],
    shared: ['shared_apt1_apt2', 'shared_apt2_apt1d', 'shared_apt2_core_c'],
  },
  apt2d: {
    exactOrPrefix: ['apt2d'],
    shared: ['shared_apt2d_core_d', 'shared_apt2d_apt4'],
  },
  apt3: {
    exactOrPrefix: ['apt3'],
    shared: ['shared_apt1_apt3', 'shared_apt3_apt4', 'shared_apt3_core_c'],
  },
  apt4: {
    exactOrPrefix: ['apt4'],
    shared: ['shared_apt3_apt4', 'shared_apt4_apt1d', 'shared_apt2d_apt4', 'shared_apt4_core_d'],
  },
  core: {
    exactOrPrefix: ['core', 'common_core', 'core_c', 'core_d', 'stair_body', 'flight', 'landing', 'handrail'],
    shared: [
      'shared_apt1_core_c',
      'shared_apt2_core_c',
      'shared_apt3_core_c',
      'shared_apt1d_core_d',
      'shared_apt1d_core_c',
      'shared_apt2d_core_d',
      'shared_apt4_core_d',
    ],
  },
};

const BROCHURE_SLIDES = [
  { page: 1, title: 'الغلاف — مشروع سيتي سويد', short: 'الغلاف', src: '/projects/brochures/city-sweed/page-01.png' },
  { page: 2, title: 'المشروع والموقع — مدينة الباب', short: 'الموقع', src: '/projects/brochures/city-sweed/page-02.png' },
  { page: 3, title: 'المواصفات المعتمدة والتشطيبات', short: 'المواصفات', src: '/projects/brochures/city-sweed/page-03.png' },
  { page: 4, title: 'مخطط الكتلة الأولى (A + B)', short: 'كتلة A+B', src: '/projects/brochures/city-sweed/page-04.png' },
  { page: 5, title: 'مخطط الكتلة الثانية (C + D)', short: 'كتلة C+D', src: '/projects/brochures/city-sweed/page-05.png' },
  { page: 6, title: 'قائمة الأسعار — الطابق الأول', short: 'الطابق 1', src: '/projects/brochures/city-sweed/page-06.png' },
  { page: 7, title: 'قائمة الأسعار — الطابق الثاني', short: 'الطابق 2', src: '/projects/brochures/city-sweed/page-07.png' },
  { page: 8, title: 'قائمة الأسعار — الطابق الثالث', short: 'الطابق 3', src: '/projects/brochures/city-sweed/page-08.png' },
  { page: 9, title: 'قائمة الأسعار — الطابق الرابع', short: 'الطابق 4', src: '/projects/brochures/city-sweed/page-09.png' },
  { page: 10, title: 'قائمة الأسعار — الطابق الخامس', short: 'الطابق 5', src: '/projects/brochures/city-sweed/page-10.png' },
  { page: 11, title: 'تسهيلات الدفع والتواصل — PRO عقارات', short: 'التواصل', src: '/projects/brochures/city-sweed/page-11.png' },
];

const ROOM_PATTERN =
  /^([a-z0-9-]+?)_((?:room|kitchen|bath(?:room)?|wc|corridor|balcon(?:y|ies)?|balocn(?:y|ies)?|salon|living)\d*)$/i;

function translateRoomName(rawSuffix: string): string {
  const s = rawSuffix.toLowerCase();
  const numMatch = s.match(/(\d+)$/);
  const num = numMatch ? Number(numMatch[1]) : null;
  const idxText = num ? ` ${num + (s.startsWith('bal') ? 1 : 0)}` : s.startsWith('bal') ? ' 1' : '';

  if (s.startsWith('room')) return `غرفة ${num ?? 1}`;
  if (s.startsWith('kitchen')) return 'مطبخ';
  if (s.startsWith('bathroom') || s.startsWith('bath')) return 'حمام';
  if (s.startsWith('wc')) return 'دورة مياه';
  if (s.startsWith('corridor')) return 'صالة وممر';
  if (s.startsWith('balcon') || s.startsWith('balocn')) return `بلكون${idxText}`;
  if (s.startsWith('salon')) return 'صالون';
  if (s.startsWith('living')) return 'معيشة';
  return rawSuffix;
}

function detectRoomFloorInfo(
  meshName: string,
  validAptIds: Set<string>
): RoomFloorMeta | null {
  const tokens = (meshName || '').split(/\s+/).filter(Boolean);
  for (const tok of tokens) {
    const lower = tok.toLowerCase();
    if (lower === 'apt_bathroom') {
      return { aptId: 'apt1', rawSuffix: 'bathroom', arabicName: 'حمام' };
    }
    if (lower === 'apt_kitchen') {
      return { aptId: 'apt1', rawSuffix: 'kitchen', arabicName: 'مطبخ' };
    }
    const m = tok.match(ROOM_PATTERN);
    if (m) {
      const aptId = m[1].toLowerCase();
      const rawSuffix = m[2];
      if (validAptIds.has(aptId) || APT_FLOOR_ZONE_COLORS[aptId]) {
        return {
          aptId,
          rawSuffix,
          arabicName: translateRoomName(rawSuffix),
        };
      }
    }
  }
  return null;
}

function detectOwnerUnit(
  meshName: string,
  unitIdsDesc: string[]
): { ownerUnit: string | null; isShared: boolean } {
  const tokens = (meshName || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.some((t) => t.startsWith('shared_'))) {
    return { ownerUnit: null, isShared: true };
  }
  for (const key of unitIdsDesc) {
    if (
      tokens.some(
        (t) =>
          t === key ||
          t.startsWith(`${key}_`) ||
          t.startsWith(`${key}-`) ||
          t.startsWith(`${key}.`)
      )
    ) {
      return { ownerUnit: key, isShared: false };
    }
  }
  if (tokens.some((t) => t === 'apt_bathroom' || t === 'apt_kitchen')) {
    return { ownerUnit: 'apt1', isShared: false };
  }
  if (tokens.some((t) => t === 'group3')) {
    return { ownerUnit: 'apt1d', isShared: false };
  }
  if (tokens.some((t) => t.includes('core') || /^(stair_body|flight|landing|handrail)/.test(t))) {
    return { ownerUnit: 'core', isShared: false };
  }
  return { ownerUnit: null, isShared: false };
}

function doesMeshMatchFilter(meshName: string, filterKey: string): boolean {
  if (filterKey === 'all') return true;
  const key = filterKey.toLowerCase();
  const tokens = (meshName || '').toLowerCase().split(/\s+/).filter(Boolean);
  const preset = UNIT_SHARED_RULES[key];
  const exactOrPrefix = preset ? preset.exactOrPrefix : [key];
  const shared = preset ? preset.shared : [];

  return tokens.some((tok) => {
    for (const p of exactOrPrefix) {
      if (
        tok === p ||
        tok.startsWith(`${p}_`) ||
        tok.startsWith(`${p}-`) ||
        tok.startsWith(`${p}.`)
      ) {
        return true;
      }
    }
    for (const s of shared) {
      if (tok === s || (tok.startsWith(s) && /^\d*$/.test(tok.slice(s.length)))) {
        return true;
      }
    }
    // Generic shared_<u1>_<u2> matching by exact underscore token
    if (tok.startsWith('shared_')) {
      const parts = tok.split('_');
      if (parts.includes(key)) return true;
      if (key === 'core' && parts.some((pt) => pt === 'core' || pt.startsWith('core'))) return true;
    }
    return false;
  });
}

function findFloorInteriorAnchor(mesh: THREE.Mesh, boxCenter: THREE.Vector3): THREE.Vector3 {
  const downRay = new THREE.Raycaster(
    new THREE.Vector3(boxCenter.x, 2.0, boxCenter.z),
    new THREE.Vector3(0, -1, 0)
  );
  if (downRay.intersectObject(mesh, false).length > 0) {
    return new THREE.Vector3(boxCenter.x, 0.35, boxCenter.z);
  }
  const pos = mesh.geometry?.attributes?.position;
  if (!pos) return new THREE.Vector3(boxCenter.x, 0.35, boxCenter.z);
  mesh.updateMatrixWorld(true);
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const v3 = new THREE.Vector3();
  let bestArea = -1;
  const bestPt = new THREE.Vector3(boxCenter.x, 0.35, boxCenter.z);
  for (let i = 0; i + 2 < pos.count; i += 3) {
    v1.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
    v2.fromBufferAttribute(pos, i + 1).applyMatrix4(mesh.matrixWorld);
    v3.fromBufferAttribute(pos, i + 2).applyMatrix4(mesh.matrixWorld);
    const triArea = 0.5 * Math.abs((v2.x - v1.x) * (v3.z - v1.z) - (v3.x - v1.x) * (v2.z - v1.z));
    if (triArea > bestArea) {
      bestArea = triArea;
      bestPt.set((v1.x + v2.x + v3.x) / 3, 0.35, (v1.z + v2.z + v3.z) / 3);
    }
  }
  return bestPt;
}

function computeFloorSurfaceArea(mesh: THREE.Mesh): number {
  const pos = mesh.geometry?.attributes?.position;
  if (!pos) return 0;
  mesh.updateMatrixWorld(true);
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const v3 = new THREE.Vector3();
  let sum = 0;
  for (let i = 0; i + 2 < pos.count; i += 3) {
    v1.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
    v2.fromBufferAttribute(pos, i + 1).applyMatrix4(mesh.matrixWorld);
    v3.fromBufferAttribute(pos, i + 2).applyMatrix4(mesh.matrixWorld);
    sum += 0.5 * Math.abs((v2.x - v1.x) * (v3.z - v1.z) - (v3.x - v1.x) * (v2.z - v1.z));
  }
  return sum;
}

function getHierarchyName(obj: THREE.Object3D, stopAt: THREE.Object3D | null): string {
  const parts: string[] = [];
  let curr: THREE.Object3D | null = obj;
  while (curr && curr !== stopAt) {
    if (curr.name) parts.push(curr.name);
    curr = curr.parent;
  }
  return parts.join(' ');
}

function isRenderableObject(
  obj: THREE.Object3D
): obj is THREE.Mesh | THREE.Line | THREE.Points {
  return (
    obj instanceof THREE.Mesh ||
    obj instanceof THREE.Line ||
    obj instanceof THREE.Points
  );
}

async function urlExistsOk(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { method: 'HEAD' });
    return res.ok;
  } catch {
    return false;
  }
}

export function ThreeViewer({
  project,
  onBack,
  showBackButton = true,
}: ThreeViewerProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const roomLabelsRef = useRef<HTMLDivElement | null>(null);
  const minimapCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [loading, setLoading] = useState(true);
  const [loadStatus, setLoadStatus] = useState('تهيئة الإضاءة النهارية وتحميل الخامات...');
  const [loadProgress, setLoadProgress] = useState(12);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [activeApt, setActiveApt] = useState<string>('all');
  const [isolateHideOthers, setIsolateHideOthers] = useState(false);
  const [camMode, setCamMode] = useState<CamMode>('perspective');
  const [awaitingTourPlacement, setAwaitingTourPlacement] = useState(false);
  const [autoRotateEnabled, setAutoRotateEnabled] = useState(false);
  const [clickSelectEnabled, setClickSelectEnabled] = useState(true);
  const [showRoofIn3D, setShowRoofIn3D] = useState(false);
  const [showRoomLabels, setShowRoomLabels] = useState(true);
  const [wallCollisionEnabled, setWallCollisionEnabled] = useState(true);
  const [tourFreeLook, setTourFreeLook] = useState(false);
  const [isPointerLocked, setIsPointerLocked] = useState(false);
  const [sunAngle, setSunAngle] = useState(60);
  const [tourCurrentUnit, setTourCurrentUnit] = useState('جاري التحديد...');
  const [tourDetectedApt, setTourDetectedApt] = useState('');
  const [hasCoreMeshes, setHasCoreMeshes] = useState(false);

  const [minimapForced, setMinimapForced] = useState<boolean | null>(null);
  const [minimapExpanded, setMinimapExpanded] = useState(false);
  const [minimapAutoZoom, setMinimapAutoZoom] = useState(true);
  const [minimapBodyCollapsed, setMinimapBodyCollapsed] = useState(false);
  const [summaryCollapsed, setSummaryCollapsed] = useState(false);
  const [tourPanelCollapsed, setTourPanelCollapsed] = useState(false);
  const [bottomDockCollapsed, setBottomDockCollapsed] = useState(false);
  const [mobileDpadVisible, setMobileDpadVisible] = useState(true);
  const [cameraLens, setCameraLens] = useState<CameraLensKey>('0.6x');
  const [isBrowserFullscreen, setIsBrowserFullscreen] = useState(false);

  const [brochureMode, setBrochureMode] = useState<BrochureMode>('closed');
  const [brochureIndex, setBrochureIndex] = useState(0);

  const [selectedSummary, setSelectedSummary] = useState<{
    code: string;
    name: string;
    subtitle: string;
    roomsCount: number;
    netAreaText: string;
    wajibaAreaText: string;
    floorPrices: ApartmentFloorPrice[];
  } | null>(null);

  // Imperative 3D engine state refs for zero-lag 60fps animation
  const engineRef = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    renderer: THREE.WebGLRenderer;
    controls: OrbitControls;
    sunLight: THREE.DirectionalLight;
    placementRing: THREE.Mesh;
    skyDome: THREE.Mesh;
    groundFloor: THREE.Mesh;
    grid: THREE.GridHelper;
    allMeshes: THREE.Mesh[];
    allRenderables: (THREE.Mesh | THREE.Line | THREE.Points)[];
    colliderMeshes: THREE.Mesh[];
    roomFloorMeshes: THREE.Mesh[];
    roomsByApt: Record<string, RoomItem[]>;
    globalBounds: THREE.Box3;
    minimapView: { minX: number; maxX: number; minZ: number; maxZ: number };
    tourDetectedApt: string;
    wallSegments: WallSegment2D[];
    materialSnapshots: WeakMap<THREE.Material, MaterialSnapshot>;
    offscreenMapCanvas: HTMLCanvasElement;
    minimapSnapshotImg: HTMLCanvasElement | null;
    activeRoomPins: { el: HTMLButtonElement; worldPos: THREE.Vector3 }[];
    cameraTween: CameraTween | null;
    tourEntryTween: TourEntryTween | null;
    tourYaw: number;
    tourPitch: number;
    targetYaw: number;
    targetPitch: number;
    keysDown: Set<string>;
    activePadDir: string | null;
    lastLocX: number;
    lastLocZ: number;
    applyIsolation: (aptKey: string, hideOthersOverride?: boolean) => void;
    rebuildRooms: (aptKey: string, labelsOn: boolean) => void;
    setMode: (mode: CamMode) => void;
    setFreeLook: (next?: boolean) => void;
    enterTourAtPoint: (pt: THREE.Vector3, lookTarget?: THREE.Vector3 | null) => void;
    syncRoof: (
      nextShowRoof?: boolean,
      nextCamMode?: CamMode,
      nextPicking?: boolean,
      hideOthersOverride?: boolean
    ) => void;
    drawMinimapBase: (focusAptOverride?: string, autoZoomOverride?: boolean) => void;
    framePerspective: (aptKey: string) => void;
    frameTop90: (aptKey: string) => void;
  } | null>(null);

  // Keep live mirror refs for event closures inside animation loop
  const stateRef = useRef({
    activeApt: 'all',
    isolateHideOthers: false,
    camMode: 'perspective' as CamMode,
    awaitingTourPlacement: false,
    autoRotateEnabled: false,
    clickSelectEnabled: true,
    showRoofIn3D: false,
    showRoomLabels: true,
    wallCollisionEnabled: true,
    tourFreeLook: false,
    tourDetectedApt: '',
    minimapVisible: false,
    minimapAutoZoom: true,
    cameraLens: '0.6x' as CameraLensKey,
    brochureMode: 'closed' as BrochureMode,
  });

  const minimapVisible = useMemo(() => {
    if (brochureMode === 'compact' || brochureMode === 'expanded') return false;
    return minimapForced !== null
      ? minimapForced
      : camMode === 'tour360' || awaitingTourPlacement;
  }, [minimapForced, camMode, awaitingTourPlacement, brochureMode]);

  useEffect(() => {
    stateRef.current = {
      activeApt,
      isolateHideOthers,
      camMode,
      awaitingTourPlacement,
      autoRotateEnabled,
      clickSelectEnabled,
      showRoofIn3D,
      showRoomLabels,
      wallCollisionEnabled,
      tourFreeLook,
      tourDetectedApt,
      minimapVisible,
      minimapAutoZoom,
      cameraLens,
      brochureMode,
    };
  }, [
    activeApt,
    isolateHideOthers,
    camMode,
    awaitingTourPlacement,
    autoRotateEnabled,
    clickSelectEnabled,
    showRoofIn3D,
    showRoomLabels,
    wallCollisionEnabled,
    tourFreeLook,
    tourDetectedApt,
    minimapVisible,
    minimapAutoZoom,
    cameraLens,
    brochureMode,
  ]);

  const unitMetaMap = useMemo(() => {
    const map: Record<
      string,
      {
        label: string;
        netArea?: string;
        areaWithWajiba?: string;
        grossArea?: string;
        description: string;
        floorPrices: ApartmentFloorPrice[];
      }
    > = {};
    for (const apt of project.apartments) {
      map[apt.id.toLowerCase()] = {
        label: apt.label || apt.id,
        netArea: apt.netArea,
        areaWithWajiba: apt.areaWithWajiba,
        grossArea: apt.area,
        description: apt.rooms || '',
        floorPrices: Array.isArray(apt.floorPrices)
          ? apt.floorPrices.filter(
              (fp) =>
                fp.floor?.trim() ||
                fp.price?.trim() ||
                fp.status === 'sold' ||
                fp.status === 'reserved'
            )
          : [],
      };
    }
    if (!map.core) {
      map.core = {
        label: 'النواة والدرج',
        description: 'الدرج والمصاعد والمدخل المشترك',
        floorPrices: [],
      };
    }
    return map;
  }, [project.apartments]);

  const unitMetaRef = useRef(unitMetaMap);
  useEffect(() => {
    unitMetaRef.current = unitMetaMap;
  }, [unitMetaMap]);

  const apartmentButtons = useMemo(() => {
    const list = project.apartments.map((a) => ({
      id: a.id,
      label: a.label || a.id,
    }));
    const hasCoreListed = list.some((u) => u.id.toLowerCase() === 'core');
    if (hasCoreMeshes && !hasCoreListed) {
      list.push({ id: 'core', label: 'النواة والدرج' });
    }
    return list;
  }, [project.apartments, hasCoreMeshes]);

  // Sun angle light updater
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;
    const clamped = Math.max(15, Math.min(165, sunAngle));
    const rad = THREE.MathUtils.degToRad(clamped);
    const radius = 64;
    eng.sunLight.position.set(Math.cos(rad) * radius, Math.max(10, Math.sin(rad) * radius), 24);
    const noonFactor = Math.sin(rad);
    eng.sunLight.color.setRGB(1, 0.96 + 0.04 * noonFactor, 0.9 + 0.1 * noonFactor);
    eng.sunLight.intensity = 1.35 + 0.45 * noonFactor;
  }, [sunAngle]);

  // Roof sync whenever toggle or camera mode changes
  useEffect(() => {
    engineRef.current?.syncRoof(showRoofIn3D, camMode, awaitingTourPlacement, isolateHideOthers);
  }, [showRoofIn3D, camMode, awaitingTourPlacement, isolateHideOthers]);

  // Room labels toggle
  useEffect(() => {
    engineRef.current?.rebuildRooms(activeApt, showRoomLabels);
  }, [activeApt, showRoomLabels]);

  // Re-apply isolation / 20% opacity / full hide whenever toggle changes
  useEffect(() => {
    engineRef.current?.applyIsolation(activeApt, isolateHideOthers);
  }, [activeApt, isolateHideOthers]);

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
      // Ignore if blocked
    }
  }, []);

  useEffect(() => {
    const onFsChange = () => setIsBrowserFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Main Three.js setup & model load
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let disposed = false;
    const blobUrlsToRevoke: string[] = [];
    let animId = 0;

    setLoading(true);
    setLoadStatus('تهيئة الإضاءة النهارية وتحميل الخامات...');
    setLoadProgress(15);
    setErrorMsg(null);
    setActiveApt('all');
    setCamMode('perspective');
    setAwaitingTourPlacement(false);
    setShowRoofIn3D(false);

    const width = host.clientWidth || window.innerWidth;
    const height = host.clientHeight || window.innerHeight;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xeaf5ff);
    scene.fog = new THREE.FogExp2(0xeaf5ff, 0.0022);

    // Daylight sky dome
    const skyGeo = new THREE.SphereGeometry(260, 32, 24);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        topColor: { value: new THREE.Color(0x60a5fa) },
        midColor: { value: new THREE.Color(0xbae6fd) },
        bottomColor: { value: new THREE.Color(0xffffff) },
      },
      vertexShader: `
        varying vec3 vWorldPosition;
        void main() {
          vec4 worldPosition = modelMatrix * vec4(position, 1.0);
          vWorldPosition = worldPosition.xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 midColor;
        uniform vec3 bottomColor;
        varying vec3 vWorldPosition;
        void main() {
          float h = clamp(normalize(vWorldPosition).y, 0.0, 1.0);
          vec3 col = mix(bottomColor, midColor, smoothstep(0.0, 0.28, h));
          col = mix(col, topColor, smoothstep(0.28, 0.9, h));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const skyDome = new THREE.Mesh(skyGeo, skyMat);
    scene.add(skyDome);

    const camera = new THREE.PerspectiveCamera(PERSPECTIVE_FOV, width / height, 0.05, 600);
    camera.position.set(28, 28, 32);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    host.innerHTML = '';
    host.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.rotateSpeed = 0.52;
    controls.zoomSpeed = 0.65;
    controls.panSpeed = 0.65;
    controls.autoRotate = false;
    controls.autoRotateSpeed = 0.7;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.minDistance = 2;
    controls.maxDistance = 150;

    const hemiLight = new THREE.HemisphereLight(0xf0f9ff, 0xe2e8f0, 1.45);
    hemiLight.position.set(0, 60, 0);
    scene.add(hemiLight);

    const interiorBounceLight = new THREE.AmbientLight(0xffffff, 0.25);
    scene.add(interiorBounceLight);

    const sunLight = new THREE.DirectionalLight(0xffffff, 1.75);
    sunLight.position.set(32, 55, 24);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.width = 2048;
    sunLight.shadow.mapSize.height = 2048;
    sunLight.shadow.camera.near = 2;
    sunLight.shadow.camera.far = 180;
    const sc = 36;
    sunLight.shadow.camera.left = -sc;
    sunLight.shadow.camera.right = sc;
    sunLight.shadow.camera.top = sc;
    sunLight.shadow.camera.bottom = -sc;
    sunLight.shadow.bias = -0.0005;
    sunLight.shadow.normalBias = 0.02;
    scene.add(sunLight);

    const fillLight = new THREE.DirectionalLight(0xe0f2fe, 0.55);
    fillLight.position.set(-22, 18, -24);
    scene.add(fillLight);

    const groundFloorGeo = new THREE.PlaneGeometry(340, 340);
    const groundFloorMat = new THREE.MeshStandardMaterial({
      color: 0xf1f5f9,
      roughness: 0.94,
      metalness: 0.0,
    });
    const groundFloor = new THREE.Mesh(groundFloorGeo, groundFloorMat);
    groundFloor.rotation.x = -Math.PI / 2;
    groundFloor.position.y = -0.025;
    groundFloor.receiveShadow = true;
    scene.add(groundFloor);

    const grid = new THREE.GridHelper(110, 55, 0xcbd5e1, 0xe2e8f0);
    grid.position.y = -0.012;
    const gridMats = Array.isArray(grid.material) ? grid.material : [grid.material];
    gridMats.forEach((m) => {
      m.transparent = true;
      m.opacity = 0.65;
    });
    scene.add(grid);

    const placementRingGeo = new THREE.RingGeometry(0.32, 0.48, 32);
    placementRingGeo.rotateX(-Math.PI / 2);
    const placementRingMat = new THREE.MeshBasicMaterial({
      color: 0x0284c7,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
    });
    const placementRing = new THREE.Mesh(placementRingGeo, placementRingMat);
    placementRing.visible = false;
    scene.add(placementRing);

    const offscreenMapCanvas = document.createElement('canvas');
    offscreenMapCanvas.width = 280;
    offscreenMapCanvas.height = 240;

    const eng = {
      scene,
      camera,
      renderer,
      controls,
      sunLight,
      placementRing,
      skyDome,
      groundFloor,
      grid,
      allMeshes: [] as THREE.Mesh[],
      allRenderables: [] as (THREE.Mesh | THREE.Line | THREE.Points)[],
      colliderMeshes: [] as THREE.Mesh[],
      roomFloorMeshes: [] as THREE.Mesh[],
      roomsByApt: {} as Record<string, RoomItem[]>,
      globalBounds: new THREE.Box3(),
      minimapView: { minX: 0, maxX: 1, minZ: 0, maxZ: 1 },
      tourDetectedApt: '',
      wallSegments: [] as WallSegment2D[],
      materialSnapshots: new WeakMap<THREE.Material, MaterialSnapshot>(),
      offscreenMapCanvas,
      minimapSnapshotImg: null as HTMLCanvasElement | null,
      activeRoomPins: [] as { el: HTMLButtonElement; worldPos: THREE.Vector3 }[],
      cameraTween: null as CameraTween | null,
      tourEntryTween: null as TourEntryTween | null,
      tourYaw: 0,
      tourPitch: 0,
      targetYaw: 0,
      targetPitch: 0,
      keysDown: new Set<string>(),
      activePadDir: null as string | null,
      lastLocX: Infinity,
      lastLocZ: Infinity,
      applyIsolation: (() => {}) as (aptKey: string, hideOthersOverride?: boolean) => void,
      rebuildRooms: (() => {}) as (aptKey: string, labelsOn: boolean) => void,
      setMode: (() => {}) as (mode: CamMode) => void,
      setFreeLook: (() => {}) as (next?: boolean) => void,
      enterTourAtPoint: (() => {}) as (pt: THREE.Vector3, lookTarget?: THREE.Vector3 | null) => void,
      syncRoof: (() => {}) as (
        nextShowRoof?: boolean,
        nextCamMode?: CamMode,
        nextPicking?: boolean,
        hideOthersOverride?: boolean
      ) => void,
      drawMinimapBase: (() => {}) as (focusAptOverride?: string, autoZoomOverride?: boolean) => void,
      framePerspective: (() => {}) as (aptKey: string) => void,
      frameTop90: (() => {}) as (aptKey: string) => void,
    };
    engineRef.current = eng;

    const locationRaycaster = new THREE.Raycaster();
    const pickRaycaster = new THREE.Raycaster();
    const collisionRaycaster = new THREE.Raycaster();
    const pickNdc = new THREE.Vector2();
    const groundPlaneMath = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

    function getSelectionBounds(filterKey: string): THREE.Box3 {
      const box = new THREE.Box3();
      for (const m of eng.allMeshes) {
        if (m.userData.isRoof && !m.visible) continue;
        if (filterKey === 'all' || m.userData.isSelectedInFilter) {
          box.expandByObject(m);
        }
      }
      return box.isEmpty() ? eng.globalBounds.clone() : box;
    }

    function tweenCameraTo(
      toPos: THREE.Vector3,
      toTarget: THREE.Vector3,
      toFov = computeTargetFov('perspective', stateRef.current.cameraLens, camera.aspect),
      duration = 620
    ) {
      eng.cameraTween = {
        startTime: performance.now(),
        duration,
        fromPos: camera.position.clone(),
        toPos: toPos.clone(),
        fromTarget: controls.target.clone(),
        toTarget: toTarget.clone(),
        fromFov: camera.fov,
        toFov,
      };
    }

    eng.framePerspective = (aptKey: string) => {
      const box = getSelectionBounds(aptKey);
      const center = box.getCenter(new THREE.Vector3());
      const sphere = box.getBoundingSphere(new THREE.Sphere());
      const dist = Math.max(sphere.radius * 1.72, 6.5);
      const targetPos = new THREE.Vector3(
        center.x + dist * 0.62,
        center.y + dist * 0.66,
        center.z + dist * 0.78
      );
      controls.enabled = true;
      controls.maxPolarAngle = Math.PI * 0.49;
      tweenCameraTo(
        targetPos,
        center,
        computeTargetFov('perspective', stateRef.current.cameraLens, camera.aspect)
      );
    };

    eng.frameTop90 = (aptKey: string) => {
      const box = getSelectionBounds(aptKey);
      const center = box.getCenter(new THREE.Vector3());
      const size = box.getSize(new THREE.Vector3());
      const maxSpan = Math.max(size.x, size.z, 8);
      const height = maxSpan * 1.32;
      const targetPos = new THREE.Vector3(center.x, center.y + height, center.z + 0.01);
      controls.enabled = true;
      controls.maxPolarAngle = Math.PI * 0.49;
      tweenCameraTo(targetPos, center, 44);
    };

    function applyTourRotation() {
      const euler = new THREE.Euler(eng.tourPitch, eng.tourYaw, 0, 'YXZ');
      camera.quaternion.setFromEuler(euler);
    }

    function updateCurrentTourUnit(force = false) {
      if (stateRef.current.camMode !== 'tour360') return;
      if (!force && Math.hypot(camera.position.x - eng.lastLocX, camera.position.z - eng.lastLocZ) < 0.08) {
        return;
      }
      eng.lastLocX = camera.position.x;
      eng.lastLocZ = camera.position.z;

      locationRaycaster.set(
        new THREE.Vector3(camera.position.x, 1.4, camera.position.z),
        new THREE.Vector3(0, -1, 0)
      );
      const setDetectedUnitApt = (nextAptId: string) => {
        if (eng.tourDetectedApt !== nextAptId) {
          eng.tourDetectedApt = nextAptId;
          stateRef.current.tourDetectedApt = nextAptId;
          setTourDetectedApt(nextAptId);
          if (stateRef.current.activeApt === 'all') {
            eng.drawMinimapBase(nextAptId || 'all');
          }
        }
      };

      const hits = locationRaycaster.intersectObjects(eng.roomFloorMeshes, false);
      if (hits.length > 0 && hits[0].object.userData.roomInfo) {
        const { aptId, arabicName } = hits[0].object.userData.roomInfo as {
          aptId: string;
          arabicName: string;
        };
        const aptName = unitMetaRef.current[aptId]?.label || aptId;
        setTourCurrentUnit(`${aptName} • ${arabicName}`);
        setDetectedUnitApt(aptId);
        return;
      }

      const coreHits = locationRaycaster.intersectObjects(
        eng.allMeshes.filter((m) => /core|stair|landing|flight/i.test(m.name || '')),
        false
      );
      if (coreHits.length > 0) {
        setTourCurrentUnit('النواة والدرج');
        setDetectedUnitApt('');
        return;
      }
      const curApt = stateRef.current.activeApt;
      setTourCurrentUnit(
        curApt !== 'all' && unitMetaRef.current[curApt.toLowerCase()]
          ? unitMetaRef.current[curApt.toLowerCase()].label
          : 'الممر الرئيسي / خارج الوحدات'
      );
      setDetectedUnitApt('');
    }

    eng.syncRoof = (
      nextShowRoof = stateRef.current.showRoofIn3D,
      nextCamMode = stateRef.current.camMode,
      nextPicking = stateRef.current.awaitingTourPlacement,
      hideOthersOverride = stateRef.current.isolateHideOthers
    ) => {
      const descendingAboveCeiling = Boolean(eng.tourEntryTween && camera.position.y > 2.95);
      const roofVisible =
        nextCamMode === 'tour360' && !nextPicking && !descendingAboveCeiling
          ? true
          : nextShowRoof;
      const isAll = stateRef.current.activeApt === 'all';
      const hideOthers = !isAll && hideOthersOverride;
      const list = eng.allRenderables.length > 0 ? eng.allRenderables : eng.allMeshes;
      for (const m of list) {
        if (m.userData.isRoof) {
          m.visible = hideOthers && !m.userData.isSelectedInFilter ? false : roofVisible;
        }
      }
    };

    eng.enterTourAtPoint = (point: THREE.Vector3, lookTarget: THREE.Vector3 | null = null) => {
      eng.placementRing.visible = false;
      setAwaitingTourPlacement(false);
      setCamMode('tour360');
      stateRef.current.camMode = 'tour360';
      stateRef.current.awaitingTourPlacement = false;
      if (typeof window !== 'undefined' && window.innerWidth < 640) {
        setSummaryCollapsed(true);
        setTourPanelCollapsed(true);
      }

      eng.cameraTween = null;
      controls.enabled = false;
      controls.autoRotate = false;

      if (lookTarget) {
        eng.tourYaw = Math.atan2(point.x - lookTarget.x, point.z - lookTarget.z);
      } else {
        eng.tourYaw = Math.atan2(point.x, point.z);
      }
      eng.tourPitch = 0;
      eng.targetYaw = eng.tourYaw;
      eng.targetPitch = 0;

      const targetPos = new THREE.Vector3(point.x, EYE_HEIGHT, point.z);
      const targetQuat = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(eng.tourPitch, eng.tourYaw, 0, 'YXZ')
      );

      eng.tourEntryTween = {
        startTime: performance.now(),
        duration: 950,
        fromPos: camera.position.clone(),
        toPos: targetPos,
        fromQuat: camera.quaternion.clone(),
        toQuat: targetQuat,
        fromFov: camera.fov,
        toFov: computeTargetFov('tour360', stateRef.current.cameraLens, camera.aspect),
        roofActivated: false,
      };

      updateCurrentTourUnit(true);
    };

    eng.setMode = (mode: CamMode) => {
      if (mode === 'tour360') {
        eng.setFreeLook(false);
        setAwaitingTourPlacement(true);
        if (stateRef.current.camMode === 'tour360') {
          setCamMode('perspective');
          eng.framePerspective(stateRef.current.activeApt);
        }
        return;
      }

      eng.setFreeLook(false);
      eng.tourDetectedApt = '';
      stateRef.current.tourDetectedApt = '';
      setTourDetectedApt('');
      setAwaitingTourPlacement(false);
      eng.placementRing.visible = false;
      eng.tourEntryTween = null;
      setCamMode(mode);
      stateRef.current.camMode = mode;
      stateRef.current.awaitingTourPlacement = false;
      eng.syncRoof(stateRef.current.showRoofIn3D, mode, false);
      eng.drawMinimapBase();

      if (mode === 'perspective') {
        eng.framePerspective(stateRef.current.activeApt);
      } else if (mode === 'top90') {
        eng.frameTop90(stateRef.current.activeApt);
      }
    };

    // Dual floor tinting & isolation focus mode (20% opacity OR completely hide others)
    eng.applyIsolation = (aptKey: string, hideOthersOverride?: boolean) => {
      const isAll = aptKey === 'all';
      const hideOthers =
        !isAll &&
        (typeof hideOthersOverride === 'boolean'
          ? hideOthersOverride
          : stateRef.current.isolateHideOthers);
      const descendingAboveCeiling = Boolean(
        eng.tourEntryTween && camera.position.y > 2.95
      );
      const roofShouldShow =
        stateRef.current.camMode === 'tour360' &&
        !stateRef.current.awaitingTourPlacement &&
        !descendingAboveCeiling
          ? true
          : stateRef.current.showRoofIn3D;

      const customColorLookup: Record<string, string> = {};
      project.apartments.forEach((a, idx) => {
        const lower = a.id.toLowerCase();
        customColorLookup[lower] =
          APT_FLOOR_ZONE_COLORS[lower] ||
          FALLBACK_PASTEL_COLORS[idx % FALLBACK_PASTEL_COLORS.length];
      });

      const list = eng.allRenderables.length > 0 ? eng.allRenderables : eng.allMeshes;
      for (const obj of list) {
        const filterName = (obj.userData.filterName as string | undefined) || obj.name || '';
        const matched = doesMeshMatchFilter(filterName, aptKey);
        const keepFull = isAll || matched;
        obj.userData.isSelectedInFilter = keepFull;

        if (hideOthers && !keepFull) {
          obj.visible = false;
        } else {
          obj.visible = obj.userData.isRoof ? roofShouldShow : true;
        }

        const isRoomFloor = Boolean(obj.userData.isRoomFloor);
        const floorApt = (obj.userData.floorApt as string | undefined)?.toLowerCase();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];

        for (const mat of mats) {
          if (!mat) continue;
          const snap = eng.materialSnapshots.get(mat);
          if (!snap) continue;

          if ('color' in mat && mat.color instanceof THREE.Color) {
            if (isAll && isRoomFloor && floorApt) {
              const zoneHex = customColorLookup[floorApt] || APT_FLOOR_ZONE_COLORS[floorApt];
              if (zoneHex) mat.color.set(zoneHex);
              else mat.color.copy(snap.origColor);
            } else {
              mat.color.copy(snap.origColor);
            }
          }

          if (keepFull) {
            mat.opacity = snap.origOpacity;
            mat.transparent = snap.origTransparent;
            mat.depthWrite = true;
          } else {
            mat.opacity = 0.2;
            mat.transparent = true;
            mat.depthWrite = false;
          }
          mat.needsUpdate = true;
        }
      }

      eng.colliderMeshes = eng.allMeshes.filter(
        (m) => m.userData.isCollider && (isAll || m.userData.isSelectedInFilter)
      );
      eng.drawMinimapBase();
    };

    // Room card pin generator
    eng.rebuildRooms = (aptKey: string, labelsOn: boolean) => {
      const layer = roomLabelsRef.current;
      if (layer) layer.innerHTML = '';
      eng.activeRoomPins.length = 0;

      const key = aptKey.toLowerCase();
      const rooms = eng.roomsByApt[key];
      const info = unitMetaRef.current[key];

      if (!info || aptKey === 'all' || key === 'core') {
        setSelectedSummary(null);
        return;
      }

      const safeRooms = rooms || [];
      const totalNet = safeRooms.reduce((sum, r) => sum + r.netArea, 0);
      const manualNet = formatAreaDisplay(info.netArea);
      const manualWajiba = formatAreaDisplay(info.areaWithWajiba || info.grossArea);

      setSelectedSummary({
        code: aptKey,
        name: info.label,
        subtitle: info.description || '',
        roomsCount: safeRooms.length,
        netAreaText: manualNet || (totalNet > 0 ? `${totalNet.toFixed(1)} م²` : '—'),
        wajibaAreaText: manualWajiba || '—',
        floorPrices: info.floorPrices,
      });

      if (!labelsOn || !layer) return;

      for (const room of safeRooms) {
        const card = document.createElement('button');
        card.type = 'button';
        card.className =
          'absolute -translate-x-1/2 -translate-y-full pointer-events-auto rounded-xl border border-white/90 bg-white/88 px-2.5 py-1.5 text-center shadow-lg shadow-sky-900/15 backdrop-blur-md transition hover:scale-105 hover:border-sky-500 hover:bg-white cursor-pointer';
        card.title = `انقر للدخول بجولة 360° داخل ${room.arabicName}`;
        card.innerHTML = `
          <div class="text-[11px] font-extrabold text-slate-900 leading-tight whitespace-nowrap">${room.arabicName}</div>
          <div class="mt-0.5 flex items-center justify-center gap-1.5 text-[10px] font-semibold text-slate-600 whitespace-nowrap" dir="ltr">
            <span>${room.lengthM.toFixed(1)}×${room.widthM.toFixed(1)}m</span>
            <span class="rounded bg-emerald-500/15 px-1 py-0.5 font-bold text-emerald-700">${room.netArea.toFixed(1)} m²</span>
          </div>
        `;
        card.addEventListener('click', (e) => {
          e.stopPropagation();
          eng.enterTourAtPoint(room.safeEyePos, new THREE.Vector3(0, EYE_HEIGHT, 0));
        });

        layer.appendChild(card);
        eng.activeRoomPins.push({
          el: card,
          worldPos: new THREE.Vector3(room.center.x, 0.35, room.center.z),
        });
      }
    };

    function worldToMinimap(x: number, z: number) {
      const c = eng.offscreenMapCanvas;
      if (eng.globalBounds.isEmpty()) return { px: c.width / 2, py: c.height / 2 };
      const mv = eng.minimapView;
      const sizeX = mv.maxX - mv.minX || 1;
      const sizeZ = mv.maxZ - mv.minZ || 1;
      const u = 0.04 + ((x - mv.minX) / sizeX) * 0.92;
      const v = 0.04 + ((z - mv.minZ) / sizeZ) * 0.92;
      return { px: u * c.width, py: v * c.height };
    }

    function getApartmentBoxById(aptId: string): THREE.Box3 {
      const box = new THREE.Box3();
      const target = aptId.toLowerCase();
      for (const m of eng.allMeshes) {
        if (m.userData.isRoof) continue;
        const owner = ((m.userData.ownerUnit as string | undefined) ?? '').toLowerCase();
        if (owner === target) {
          box.expandByObject(m);
        }
      }
      if (box.isEmpty() && eng.roomsByApt[target]) {
        for (const r of eng.roomsByApt[target]) {
          box.expandByPoint(
            new THREE.Vector3(r.center.x - r.widthM / 2, 0, r.center.z - r.lengthM / 2)
          );
          box.expandByPoint(
            new THREE.Vector3(r.center.x + r.widthM / 2, 2.5, r.center.z + r.lengthM / 2)
          );
        }
      }
      return box;
    }

    eng.drawMinimapBase = (focusAptOverride?: string, autoZoomOverride?: boolean) => {
      if (eng.globalBounds.isEmpty()) return;
      const c = eng.offscreenMapCanvas;
      const ctx = c.getContext('2d');
      if (!ctx) return;

      const globalSizeX = eng.globalBounds.max.x - eng.globalBounds.min.x || 1;
      const globalSizeZ = eng.globalBounds.max.z - eng.globalBounds.min.z || 1;

      const candidateApt = (
        focusAptOverride ??
        (stateRef.current.activeApt !== 'all'
          ? stateRef.current.activeApt
          : stateRef.current.camMode === 'tour360'
            ? eng.tourDetectedApt || stateRef.current.tourDetectedApt
            : '')
      ).toLowerCase();

      const hasFocusUnit = Boolean(
        candidateApt && candidateApt !== 'all' && candidateApt !== 'core'
      );
      const shouldZoom =
        (typeof autoZoomOverride === 'boolean'
          ? autoZoomOverride
          : stateRef.current.minimapAutoZoom) && hasFocusUnit;

      let viewMinX = eng.globalBounds.min.x;
      let viewMaxX = eng.globalBounds.max.x;
      let viewMinZ = eng.globalBounds.min.z;
      let viewMaxZ = eng.globalBounds.max.z;

      if (shouldZoom) {
        const aptBox = getApartmentBoxById(candidateApt);
        if (!aptBox.isEmpty()) {
          const pad = 1.65;
          const aptSpanX = aptBox.max.x - aptBox.min.x + pad * 2;
          const aptSpanZ = aptBox.max.z - aptBox.min.z + pad * 2;
          const scale = Math.min(
            1,
            Math.max(0.28, aptSpanX / globalSizeX, aptSpanZ / globalSizeZ)
          );
          const viewSizeX = globalSizeX * scale;
          const viewSizeZ = globalSizeZ * scale;
          const aptCenter = aptBox.getCenter(new THREE.Vector3());
          const halfVX = viewSizeX / 2;
          const halfVZ = viewSizeZ / 2;
          const cx = THREE.MathUtils.clamp(
            aptCenter.x,
            eng.globalBounds.min.x + halfVX,
            eng.globalBounds.max.x - halfVX
          );
          const cz = THREE.MathUtils.clamp(
            aptCenter.z,
            eng.globalBounds.min.z + halfVZ,
            eng.globalBounds.max.z - halfVZ
          );
          viewMinX = cx - halfVX;
          viewMaxX = cx + halfVX;
          viewMinZ = cz - halfVZ;
          viewMaxZ = cz + halfVZ;
        }
      }

      eng.minimapView = { minX: viewMinX, maxX: viewMaxX, minZ: viewMinZ, maxZ: viewMaxZ };

      ctx.clearRect(0, 0, c.width, c.height);
      if (eng.minimapSnapshotImg) {
        const snap = eng.minimapSnapshotImg;
        const snapMinX = eng.globalBounds.min.x - (0.04 / 0.92) * globalSizeX;
        const snapSpanX = globalSizeX / 0.92;
        const snapMinZ = eng.globalBounds.min.z - (0.04 / 0.92) * globalSizeZ;
        const snapSpanZ = globalSizeZ / 0.92;

        const viewSizeX = viewMaxX - viewMinX || 1;
        const viewSizeZ = viewMaxZ - viewMinZ || 1;
        const viewFullMinX = viewMinX - (0.04 / 0.92) * viewSizeX;
        const viewFullSpanX = viewSizeX / 0.92;
        const viewFullMinZ = viewMinZ - (0.04 / 0.92) * viewSizeZ;
        const viewFullSpanZ = viewSizeZ / 0.92;

        const sx = ((viewFullMinX - snapMinX) / snapSpanX) * snap.width;
        const sy = ((viewFullMinZ - snapMinZ) / snapSpanZ) * snap.height;
        const sw = (viewFullSpanX / snapSpanX) * snap.width;
        const sh = (viewFullSpanZ / snapSpanZ) * snap.height;

        ctx.drawImage(snap, sx, sy, sw, sh, 0, 0, c.width, c.height);
      } else {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, c.width, c.height);
      }

      if (hasFocusUnit) {
        // Gently dim neighboring apartments while keeping the full layout visible as context
        ctx.fillStyle = 'rgba(255, 255, 255, 0.56)';
        ctx.fillRect(0, 0, c.width, c.height);

        // Soft tint over focused unit rooms
        const rooms = eng.roomsByApt[candidateApt] ?? [];
        ctx.fillStyle = 'rgba(14, 165, 233, 0.14)';
        for (const r of rooms) {
          const tl = worldToMinimap(r.center.x - r.widthM / 2, r.center.z - r.lengthM / 2);
          const br = worldToMinimap(r.center.x + r.widthM / 2, r.center.z + r.lengthM / 2);
          ctx.fillRect(tl.px, tl.py, br.px - tl.px, br.py - tl.py);
        }

        // Crisp walls for focused unit
        ctx.lineWidth = shouldZoom ? 2.1 : 1.7;
        ctx.strokeStyle = 'rgba(2, 132, 199, 0.92)';
        ctx.beginPath();
        for (const s of eng.wallSegments) {
          const owner = ((s.mesh.userData.ownerUnit as string | undefined) ?? '').toLowerCase();
          if (owner !== candidateApt) continue;
          const p1 = worldToMinimap(s.x1, s.z1);
          const p2 = worldToMinimap(s.x2, s.z2);
          ctx.moveTo(p1.px, p1.py);
          ctx.lineTo(p2.px, p2.py);
        }
        ctx.stroke();

        // Compact room titles when zoomed in so navigation is effortless
        if (shouldZoom && rooms.length > 0) {
          ctx.font = 'bold 9px system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          for (const r of rooms) {
            const centerPt = worldToMinimap(r.center.x, r.center.z);
            if (
              centerPt.px < 12 ||
              centerPt.px > c.width - 12 ||
              centerPt.py < 10 ||
              centerPt.py > c.height - 10
            ) {
              continue;
            }
            ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
            ctx.fillText(r.arabicName, centerPt.px, centerPt.py);
          }
        }
      } else if (stateRef.current.activeApt !== 'all') {
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = 'rgba(2, 132, 199, 0.85)';
        ctx.beginPath();
        for (const s of eng.wallSegments) {
          if (!s.mesh.userData.isSelectedInFilter) continue;
          const p1 = worldToMinimap(s.x1, s.z1);
          const p2 = worldToMinimap(s.x2, s.z2);
          ctx.moveTo(p1.px, p1.py);
          ctx.lineTo(p2.px, p2.py);
        }
        ctx.stroke();
      } else if (!eng.minimapSnapshotImg) {
        ctx.lineWidth = 1.1;
        ctx.strokeStyle = '#64748b';
        ctx.beginPath();
        for (const s of eng.wallSegments) {
          const p1 = worldToMinimap(s.x1, s.z1);
          const p2 = worldToMinimap(s.x2, s.z2);
          ctx.moveTo(p1.px, p1.py);
          ctx.lineTo(p2.px, p2.py);
        }
        ctx.stroke();
      }
    };

    function renderMinimapFrame() {
      const mCanvas = minimapCanvasRef.current;
      if (!mCanvas || !stateRef.current.minimapVisible || eng.globalBounds.isEmpty()) return;
      const ctx = mCanvas.getContext('2d');
      if (!ctx) return;

      ctx.clearRect(0, 0, mCanvas.width, mCanvas.height);
      ctx.drawImage(eng.offscreenMapCanvas, 0, 0, mCanvas.width, mCanvas.height);

      const pos = worldToMinimap(camera.position.x, camera.position.z);
      const forward = new THREE.Vector3();
      camera.getWorldDirection(forward);
      const angle = Math.atan2(forward.z, forward.x);

      ctx.save();
      ctx.translate(pos.px, pos.py);
      ctx.rotate(angle);
      const grad = ctx.createRadialGradient(0, 0, 2, 0, 0, 28);
      grad.addColorStop(0, 'rgba(14, 165, 233, 0.55)');
      grad.addColorStop(1, 'rgba(14, 165, 233, 0.0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, 28, -0.52, 0.52);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      ctx.beginPath();
      ctx.arc(pos.px, pos.py, 5, 0, Math.PI * 2);
      ctx.fillStyle = '#0284c7';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
    }

    function captureTopDownMinimapSnapshot() {
      if (eng.globalBounds.isEmpty()) return;
      const sizeX = eng.globalBounds.max.x - eng.globalBounds.min.x || 1;
      const sizeZ = eng.globalBounds.max.z - eng.globalBounds.min.z || 1;
      const center = eng.globalBounds.getCenter(new THREE.Vector3());

      // Capture high-resolution 840x720 snapshot so zoomed apartment minimaps stay sharp
      const SNAP_W = 840;
      const SNAP_H = 720;

      // Match 0.92 inner framing around exact globalBounds
      const halfW = sizeX / 2 / 0.92;
      const halfH = sizeZ / 2 / 0.92;
      const orthoCam = new THREE.OrthographicCamera(-halfW, halfW, halfH, -halfH, 0.1, 100);
      orthoCam.position.set(center.x, 30, center.z);
      orthoCam.up.set(0, 0, -1);
      orthoCam.lookAt(center.x, 0, center.z);
      orthoCam.updateProjectionMatrix();

      const prevBg = scene.background;
      const prevFog = scene.fog;
      const prevSky = skyDome.visible;
      const prevGrid = grid.visible;
      const prevGround = groundFloor.visible;
      const prevWidth = host!.clientWidth || window.innerWidth;
      const prevHeight = host!.clientHeight || window.innerHeight;

      scene.background = new THREE.Color(0xffffff);
      scene.fog = null;
      skyDome.visible = false;
      grid.visible = false;
      groundFloor.visible = false;

      renderer.setSize(SNAP_W, SNAP_H, false);
      renderer.render(scene, orthoCam);

      const snap = document.createElement('canvas');
      snap.width = SNAP_W;
      snap.height = SNAP_H;
      const sctx = snap.getContext('2d');
      if (sctx) {
        sctx.drawImage(renderer.domElement, 0, 0, SNAP_W, SNAP_H);
        eng.minimapSnapshotImg = snap;
      }

      scene.background = prevBg;
      scene.fog = prevFog;
      skyDome.visible = prevSky;
      grid.visible = prevGrid;
      groundFloor.visible = prevGround;
      renderer.setSize(prevWidth, prevHeight);
    }

    function buildWallSegments() {
      eng.wallSegments = [];
      const v1 = new THREE.Vector3();
      const v2 = new THREE.Vector3();
      const v3 = new THREE.Vector3();

      for (const mesh of eng.allMeshes) {
        mesh.updateMatrixWorld(true);
        const pos = mesh.geometry?.attributes?.position;
        if (!pos) continue;

        const matWorld = mesh.matrixWorld;
        const count = pos.count;
        for (let i = 0; i + 2 < count; i += 3) {
          v1.fromBufferAttribute(pos, i).applyMatrix4(matWorld);
          v2.fromBufferAttribute(pos, i + 1).applyMatrix4(matWorld);
          v3.fromBufferAttribute(pos, i + 2).applyMatrix4(matWorld);

          const maxY = Math.max(v1.y, v2.y, v3.y);
          const minY = Math.min(v1.y, v2.y, v3.y);
          if (maxY < 0.25 || minY > 2.8) continue;

          const edges: [number, number, number, number][] = [
            [v1.x, v1.z, v2.x, v2.z],
            [v2.x, v2.z, v3.x, v3.z],
            [v3.x, v3.z, v1.x, v1.z],
          ];
          for (const [x1, z1, x2, z2] of edges) {
            const lenSq = (x2 - x1) * (x2 - x1) + (z2 - z1) * (z2 - z1);
            if (lenSq > 0.04) {
              eng.wallSegments.push({ x1, z1, x2, z2, mesh });
            }
          }
        }
      }
      eng.drawMinimapBase();
    }

    function isAxisBlocked(
      originX: number,
      originZ: number,
      dirX: number,
      dirZ: number,
      stepLen: number
    ): boolean {
      if (!stateRef.current.wallCollisionEnabled || eng.colliderMeshes.length === 0) return false;
      const checkHeights = [0.95, 1.48];
      const baseLen = Math.hypot(dirX, dirZ) || 1;
      const nx = dirX / baseLen;
      const nz = dirZ / baseLen;
      const angles = [0, 0.36, -0.36];
      const maxCheckDist = stepLen + COLLISION_RADIUS;
      collisionRaycaster.far = maxCheckDist;

      for (const h of checkHeights) {
        const origin = new THREE.Vector3(originX, h, originZ);
        for (const a of angles) {
          const cosA = Math.cos(a);
          const sinA = Math.sin(a);
          const rx = nx * cosA - nz * sinA;
          const rz = nx * sinA + nz * cosA;
          collisionRaycaster.set(origin, new THREE.Vector3(rx, 0, rz));
          const hits = collisionRaycaster.intersectObjects(eng.colliderMeshes, false);
          if (hits.length > 0 && hits[0].distance < maxCheckDist && hits[0].distance > 0.02) {
            return true;
          }
        }
      }
      return false;
    }

    function stepTourMovement(dt: number) {
      if (stateRef.current.camMode !== 'tour360') return;
      const speed = WALK_SPEED * dt;
      const forward = new THREE.Vector3(0, 0, -1).applyAxisAngle(
        new THREE.Vector3(0, 1, 0),
        eng.tourYaw
      );
      const right = new THREE.Vector3(1, 0, 0).applyAxisAngle(
        new THREE.Vector3(0, 1, 0),
        eng.tourYaw
      );

      let moveX = 0;
      let moveZ = 0;
      const kd = eng.keysDown;
      const pad = eng.activePadDir;

      if (kd.has('KeyW') || kd.has('ArrowUp') || pad === 'forward') {
        moveX += forward.x * speed;
        moveZ += forward.z * speed;
      }
      if (kd.has('KeyS') || kd.has('ArrowDown') || pad === 'backward') {
        moveX -= forward.x * speed;
        moveZ -= forward.z * speed;
      }
      if (kd.has('KeyD') || kd.has('ArrowRight') || pad === 'right') {
        moveX += right.x * speed;
        moveZ += right.z * speed;
      }
      if (kd.has('KeyA') || kd.has('ArrowLeft') || pad === 'left') {
        moveX -= right.x * speed;
        moveZ -= right.z * speed;
      }

      if (Math.abs(moveX) > 1e-5) {
        if (!isAxisBlocked(camera.position.x, camera.position.z, Math.sign(moveX), 0, Math.abs(moveX))) {
          camera.position.x += moveX;
        }
      }
      if (Math.abs(moveZ) > 1e-5) {
        if (!isAxisBlocked(camera.position.x, camera.position.z, 0, Math.sign(moveZ), Math.abs(moveZ))) {
          camera.position.z += moveZ;
        }
      }
      camera.position.y = EYE_HEIGHT;
      updateCurrentTourUnit(false);
    }

    const _projVec = new THREE.Vector3();
    function updateProjectedRoomCards() {
      if (eng.activeRoomPins.length === 0 || !stateRef.current.showRoomLabels) return;
      const w = host!.clientWidth || window.innerWidth;
      const h = host!.clientHeight || window.innerHeight;

      for (const pin of eng.activeRoomPins) {
        _projVec.copy(pin.worldPos).project(camera);
        if (_projVec.z > 1 || _projVec.z < -1) {
          pin.el.style.display = 'none';
          continue;
        }
        const sx = (_projVec.x * 0.5 + 0.5) * w;
        const sy = (-_projVec.y * 0.5 + 0.5) * h;

        if (sx < -80 || sx > w + 80 || sy < -60 || sy > h + 60) {
          pin.el.style.display = 'none';
          continue;
        }

        pin.el.style.display = 'block';
        pin.el.style.left = `${sx.toFixed(1)}px`;
        pin.el.style.top = `${sy.toFixed(1)}px`;
        const depthOrder = Math.max(1, Math.round((1 - _projVec.z) * 50));
        pin.el.style.zIndex = String(depthOrder);
      }
    }

    function pickFloorPointFromPointer(clientX: number, clientY: number): THREE.Vector3 | null {
      const rect = renderer.domElement.getBoundingClientRect();
      pickNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pickNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      pickRaycaster.setFromCamera(pickNdc, camera);

      const floorHits = pickRaycaster.intersectObjects(eng.roomFloorMeshes, false);
      if (floorHits.length > 0) return floorHits[0].point.clone();

      const planePt = new THREE.Vector3();
      if (pickRaycaster.ray.intersectPlane(groundPlaneMath, planePt)) return planePt;
      return null;
    }

    let tourDragging = false;
    let lastPointerX = 0;
    let lastPointerY = 0;
    let lastFreeX: number | null = null;
    let lastFreeY: number | null = null;
    let wasPointerLocked = false;
    let orbitDownX = 0;
    let orbitDownY = 0;

    const requestCanvasPointerLock = () => {
      try {
        const req = renderer.domElement.requestPointerLock?.() as unknown;
        if (req && typeof (req as Promise<void>).catch === 'function') {
          (req as Promise<void>).catch(() => {
            // Hover fallback inside canvas handles look rotation if pointer lock isn't granted
          });
        }
      } catch {
        // Fallback smoothly
      }
    };

    eng.setFreeLook = (next?: boolean) => {
      const canEnable =
        stateRef.current.camMode === 'tour360' &&
        !stateRef.current.awaitingTourPlacement;
      const target =
        typeof next === 'boolean' ? next && canEnable : !stateRef.current.tourFreeLook && canEnable;

      stateRef.current.tourFreeLook = target;
      setTourFreeLook(target);
      tourDragging = false;
      lastFreeX = null;
      lastFreeY = null;

      if (target) {
        requestCanvasPointerLock();
      } else {
        wasPointerLocked = false;
        if (document.pointerLockElement === renderer.domElement) {
          try {
            document.exitPointerLock?.();
          } catch {
            // Ignore
          }
        }
      }
    };

    const onPointerLockChange = () => {
      const locked = document.pointerLockElement === renderer.domElement;
      setIsPointerLocked(locked);
      if (locked) {
        wasPointerLocked = true;
        lastFreeX = null;
        lastFreeY = null;
      } else if (wasPointerLocked) {
        wasPointerLocked = false;
        stateRef.current.tourFreeLook = false;
        setTourFreeLook(false);
        lastFreeX = null;
        lastFreeY = null;
      }
    };

    const onDomPointerDown = (e: PointerEvent) => {
      orbitDownX = e.clientX;
      orbitDownY = e.clientY;
      if (stateRef.current.camMode !== 'tour360') {
        eng.cameraTween = null;
        return;
      }
      if (stateRef.current.tourFreeLook) {
        if (document.pointerLockElement !== renderer.domElement) {
          requestCanvasPointerLock();
        }
        return;
      }
      tourDragging = true;
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;
    };

    const onWindowPointerMove = (e: PointerEvent) => {
      if (stateRef.current.awaitingTourPlacement && e.target === renderer.domElement) {
        const pt = pickFloorPointFromPointer(e.clientX, e.clientY);
        if (pt) {
          eng.placementRing.position.set(pt.x, 0.05, pt.z);
          eng.placementRing.visible = true;
        }
      } else if (
        stateRef.current.clickSelectEnabled &&
        stateRef.current.camMode !== 'tour360' &&
        e.target === renderer.domElement
      ) {
        const rect = renderer.domElement.getBoundingClientRect();
        pickNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pickNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        pickRaycaster.setFromCamera(pickNdc, camera);
        const hits = pickRaycaster.intersectObjects(eng.allMeshes, false);
        const match = hits.find(
          (h) => h.object.visible && h.object.userData.ownerUnit && !h.object.userData.isShared
        );
        renderer.domElement.style.cursor = match ? 'pointer' : '';
      }

      if (stateRef.current.camMode !== 'tour360') return;

      if (stateRef.current.tourFreeLook) {
        if (document.pointerLockElement === renderer.domElement) {
          const dx = e.movementX || 0;
          const dy = e.movementY || 0;
          if (Math.abs(dx) < 300 && Math.abs(dy) < 300) {
            eng.targetYaw -= dx * 0.0022;
            eng.targetPitch = THREE.MathUtils.clamp(eng.targetPitch - dy * 0.0018, -1.25, 1.25);
          }
          return;
        }

        if (e.target === renderer.domElement) {
          if (lastFreeX !== null && lastFreeY !== null) {
            const dx = e.clientX - lastFreeX;
            const dy = e.clientY - lastFreeY;
            if (Math.abs(dx) < 160 && Math.abs(dy) < 160) {
              eng.targetYaw -= dx * 0.0026;
              eng.targetPitch = THREE.MathUtils.clamp(eng.targetPitch - dy * 0.002, -1.25, 1.25);
            }
          }
          lastFreeX = e.clientX;
          lastFreeY = e.clientY;
        } else {
          lastFreeX = null;
          lastFreeY = null;
        }
        return;
      }

      if (!tourDragging) return;
      const dx = e.clientX - lastPointerX;
      const dy = e.clientY - lastPointerY;
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;
      eng.targetYaw += dx * 0.0016;
      eng.targetPitch = THREE.MathUtils.clamp(eng.targetPitch + dy * 0.0014, -1.25, 1.25);
    };

    const onWindowPointerUp = (e: PointerEvent) => {
      const moved = Math.hypot(e.clientX - orbitDownX, e.clientY - orbitDownY);
      if (e.target === renderer.domElement && moved < 6) {
        if (stateRef.current.awaitingTourPlacement) {
          const pt = pickFloorPointFromPointer(e.clientX, e.clientY);
          if (pt) eng.enterTourAtPoint(new THREE.Vector3(pt.x, EYE_HEIGHT, pt.z));
        } else if (stateRef.current.clickSelectEnabled && stateRef.current.camMode !== 'tour360') {
          const rect = renderer.domElement.getBoundingClientRect();
          pickNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
          pickNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
          pickRaycaster.setFromCamera(pickNdc, camera);
          const hits = pickRaycaster.intersectObjects(eng.allMeshes, false);
          const match = hits.find(
            (h) => h.object.visible && h.object.userData.ownerUnit && !h.object.userData.isShared
          );
          if (match) {
            const owner = match.object.userData.ownerUnit as string;
            setActiveApt(owner);
            stateRef.current.activeApt = owner;
            if (typeof window !== 'undefined' && window.innerWidth < 640) {
              setSummaryCollapsed(false);
              setMinimapBodyCollapsed(true);
            }
            eng.applyIsolation(owner, stateRef.current.isolateHideOthers);
            eng.rebuildRooms(owner, stateRef.current.showRoomLabels);
            eng.framePerspective(owner);
            eng.drawMinimapBase(owner);
          }
        }
      }
      tourDragging = false;
      eng.activePadDir = null;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (stateRef.current.brochureMode !== 'closed') {
        if (e.key === 'Escape') {
          setBrochureMode((m) =>
            m === 'fullscreen' ? 'expanded' : m === 'expanded' ? 'compact' : 'closed'
          );
          return;
        }
        if (e.key === 'ArrowLeft') {
          setBrochureIndex((i) => Math.min(BROCHURE_SLIDES.length - 1, i + 1));
          return;
        }
        if (e.key === 'ArrowRight') {
          setBrochureIndex((i) => Math.max(0, i - 1));
          return;
        }
      }
      if (stateRef.current.camMode === 'tour360') {
        const targetTag = (e.target as HTMLElement | null)?.tagName;
        const isTyping =
          targetTag === 'INPUT' || targetTag === 'TEXTAREA' || targetTag === 'SELECT';

        if (!isTyping && !e.repeat && e.code === 'Space') {
          if (!stateRef.current.awaitingTourPlacement) {
            e.preventDefault();
            if (document.activeElement instanceof HTMLElement && document.activeElement.tagName === 'BUTTON') {
              document.activeElement.blur();
            }
            eng.setFreeLook(!stateRef.current.tourFreeLook);
            return;
          }
        }

        if (e.key === 'Escape' && stateRef.current.tourFreeLook) {
          eng.setFreeLook(false);
          return;
        }

        eng.keysDown.add(e.code);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      eng.keysDown.delete(e.code);
    };

    const handleResize = () => {
      if (!host || disposed) return;
      const w = host.clientWidth || window.innerWidth;
      const h = host.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };

    renderer.domElement.addEventListener('pointerdown', onDomPointerDown);
    window.addEventListener('pointermove', onWindowPointerMove);
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('resize', handleResize);
    document.addEventListener('pointerlockchange', onPointerLockChange);

    let prevTime = performance.now();
    const animate = (now: number) => {
      if (disposed) return;
      animId = requestAnimationFrame(animate);
      const dt = Math.min(0.05, (now - prevTime) / 1000);
      prevTime = now;

      if (eng.cameraTween) {
        const tw = eng.cameraTween;
        const t = Math.min(1, (now - tw.startTime) / tw.duration);
        const ease = 1 - Math.pow(1 - t, 3);
        camera.position.lerpVectors(tw.fromPos, tw.toPos, ease);
        controls.target.lerpVectors(tw.fromTarget, tw.toTarget, ease);
        if (Math.abs(camera.fov - tw.toFov) > 0.05) {
          camera.fov = THREE.MathUtils.lerp(tw.fromFov, tw.toFov, ease);
          camera.updateProjectionMatrix();
        }
        if (t >= 1) eng.cameraTween = null;
      }

      if (eng.tourEntryTween) {
        const te = eng.tourEntryTween;
        const t = Math.min(1, (now - te.startTime) / te.duration);
        const ease = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
        camera.position.lerpVectors(te.fromPos, te.toPos, ease);
        camera.quaternion.slerpQuaternions(te.fromQuat, te.toQuat, ease);
        if (Math.abs(camera.fov - te.toFov) > 0.05) {
          camera.fov = THREE.MathUtils.lerp(te.fromFov, te.toFov, ease);
          camera.updateProjectionMatrix();
        }
        if (!te.roofActivated && camera.position.y < 2.95) {
          te.roofActivated = true;
          eng.syncRoof(stateRef.current.showRoofIn3D, 'tour360', false);
        }
        if (t >= 1) {
          eng.tourEntryTween = null;
          applyTourRotation();
          eng.syncRoof(stateRef.current.showRoofIn3D, 'tour360', false);
          updateCurrentTourUnit(true);
        }
      } else if (stateRef.current.camMode === 'tour360') {
        const rotSmooth = 1 - Math.exp(-(stateRef.current.tourFreeLook ? 26 : 12) * dt);
        eng.tourYaw += (eng.targetYaw - eng.tourYaw) * rotSmooth;
        eng.tourPitch += (eng.targetPitch - eng.tourPitch) * rotSmooth;
        applyTourRotation();
        stepTourMovement(dt);
      } else {
        controls.autoRotate =
          stateRef.current.autoRotateEnabled &&
          !stateRef.current.awaitingTourPlacement &&
          !eng.cameraTween;
        controls.update();
      }

      if (!eng.cameraTween && !eng.tourEntryTween) {
        const targetFov = computeTargetFov(
          stateRef.current.camMode,
          stateRef.current.cameraLens,
          camera.aspect
        );
        if (Math.abs(camera.fov - targetFov) > 0.08) {
          camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, 1 - Math.exp(-10 * dt));
          camera.updateProjectionMatrix();
        }
      }

      renderer.render(scene, camera);
      renderMinimapFrame();
      updateProjectedRoomCards();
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

        // Build multi-key normalized texture lookup map from uploaded/saved project textures
        const textureLookup = new Map<string, string>();
        const registerTexKey = (key: string, url: string) => {
          const clean = key.replace(/\\/g, '/').trim().toLowerCase();
          if (!clean) return;
          textureLookup.set(clean, url);
          const base = clean.split('/').pop() ?? clean;
          textureLookup.set(base, url);
          const sanitized = base.replace(/[^a-z0-9._-]/g, '_');
          textureLookup.set(sanitized, url);
          try {
            textureLookup.set(decodeURIComponent(base), url);
          } catch {
            // Ignore malformed URI sequence
          }
        };

        if (project.textureFiles) {
          for (const [name, ref] of Object.entries(project.textureFiles)) {
            const res = await resolveAssetUrl(ref);
            if (res.isBlob && res.url) blobUrlsToRevoke.push(res.url);
            if (res.url) registerTexKey(name, res.url);
          }
        }
        // Also check thumbnail if user dropped only texture image(s) without cover
        if (project.thumbnail && !project.thumbnail.endsWith('.svg')) {
          const thumbRes = await resolveAssetUrl(project.thumbnail);
          if (thumbRes.isBlob && thumbRes.url) blobUrlsToRevoke.push(thumbRes.url);
        }

        setLoadStatus('جاري معالجة الخامات والصور (.mtl)...');
        setLoadProgress(32);

        const manager = new THREE.LoadingManager();
        const resolvedTexOverride = new Map<string, string>();
        manager.setURLModifier((url) => {
          if (resolvedTexOverride.has(url)) return resolvedTexOverride.get(url)!;
          const clean = url.split('?')[0].split('#')[0].replace(/\\/g, '/').toLowerCase();
          const base = clean.split('/').pop() ?? '';
          if (textureLookup.has(base)) return textureLookup.get(base)!;
          return url;
        });

        const objLoader = new OBJLoader(manager);

        if (resolvedMtl.url) {
          try {
            const rawMtlText = await (await fetch(resolvedMtl.url)).text();
            const mtlBase = resolvedMtl.url.startsWith('blob:')
              ? ''
              : resolvedMtl.url.slice(0, resolvedMtl.url.lastIndexOf('/') + 1);

            const mtlLines = rawMtlText.split(/\r?\n/);
            const patchedLines: string[] = [];

            for (const line of mtlLines) {
              const trimmed = line.trim();
              const match = trimmed.match(
                /^(map_kd|map_ka|map_ks|map_ke|map_d|map_bump|bump|disp|decal)\s+(.+)$/i
              );
              if (!match) {
                patchedLines.push(line);
                continue;
              }

              const directive = match[1];
              let argStr = match[2].trim();
              let optPrefix = '';
              if (argStr.startsWith('-')) {
                const toks = argStr.split(/\s+/);
                const lastTok = toks.pop() ?? '';
                optPrefix = toks.length > 0 ? `${toks.join(' ')} ` : '';
                argStr = lastTok;
              }
              const rawPath = argStr.replace(/\\/g, '/').replace(/^["']|["']$/g, '');
              const baseName = rawPath.split('/').pop() ?? rawPath;
              const baseLower = baseName.toLowerCase();
              const sanitizedBase = baseLower.replace(/[^a-z0-9._-]/g, '_');

              let finalTexUrl: string | null =
                textureLookup.get(rawPath.toLowerCase()) ??
                textureLookup.get(baseLower) ??
                textureLookup.get(sanitizedBase) ??
                null;

              if (!finalTexUrl) {
                const candidates: string[] = [];
                if (mtlBase) {
                  candidates.push(`${mtlBase}${rawPath}`);
                  candidates.push(`${mtlBase}${baseName}`);
                }
                candidates.push(`/projects/models/first_project/${baseName}`);
                candidates.push(`/projects/models/${rawPath}`);
                candidates.push(`/projects/models/${baseName}`);

                for (const cand of candidates) {
                  if (await urlExistsOk(cand)) {
                    finalTexUrl = cand;
                    break;
                  }
                }
              }

              if (finalTexUrl) {
                const token = `__tex_${resolvedTexOverride.size}_${sanitizedBase}`;
                resolvedTexOverride.set(token, finalTexUrl);
                patchedLines.push(`${directive} ${optPrefix}${token}`);
              }
            }

            // Preload resolved textures so Image cache + Three.js render have decoded textures ready immediately
            if (resolvedTexOverride.size > 0) {
              await Promise.race([
                Promise.allSettled(
                  Array.from(resolvedTexOverride.values()).map(
                    (texUrl) =>
                      new Promise<void>((resolve) => {
                        const img = new Image();
                        if (/^https?:\/\//i.test(texUrl)) {
                          img.crossOrigin = 'anonymous';
                        }
                        img.onload = () => resolve();
                        img.onerror = () => resolve();
                        img.src = texUrl;
                      })
                  )
                ),
                new Promise<void>((resolve) => setTimeout(resolve, 2500)),
              ]);
            }

            const mtlLoader = new MTLLoader(manager);
            mtlLoader.setMaterialOptions({ side: THREE.DoubleSide });
            const materials = mtlLoader.parse(patchedLines.join('\n'), '');
            materials.preload();

            for (const [matName, mat] of Object.entries(materials.materials)) {
              const m = mat as THREE.MeshPhongMaterial;
              m.side = THREE.DoubleSide;
              if (m.map) {
                m.map.wrapS = THREE.RepeatWrapping;
                m.map.wrapT = THREE.RepeatWrapping;
                m.map.colorSpace = THREE.SRGBColorSpace;
                m.map.needsUpdate = true;
              }
              if (/concrete/i.test(matName) && m.color) {
                m.color.setHex(CONCRETE_GRAY_HEX);
              }
            }
            objLoader.setMaterials(materials);
          } catch {
            // Continue with default architectural shading if MTL fails
          }
        }

        if (disposed) return;
        setLoadStatus('جاري بناء المجسم والغرف والواجهات 3D...');
        setLoadProgress(65);

        const loadedObj = await objLoader.loadAsync(resolvedObj.url);
        if (disposed) return;

        // Preserve architectural meter scale when already in realistic range (~4-120m)
        const rawBox = new THREE.Box3().setFromObject(loadedObj);
        if (rawBox.isEmpty()) {
          throw new Error('ملف المجسم فارغ ولا يحتوي على عناصر هندسية صالحة.');
        }
        const rawSize = rawBox.getSize(new THREE.Vector3());
        const maxDim = Math.max(rawSize.x, rawSize.y, rawSize.z) || 1;
        let normScale = 1;
        if (maxDim > 800) normScale = 0.001; // mm -> m
        else if (maxDim > 150) normScale = 0.01; // cm -> m
        else if (maxDim < 3) normScale = 15 / maxDim;
        if (normScale !== 1) {
          loadedObj.scale.setScalar(normScale);
          loadedObj.updateMatrixWorld(true);
        }

        const scaledBox = new THREE.Box3().setFromObject(loadedObj);
        const rawCenter = scaledBox.getCenter(new THREE.Vector3());
        loadedObj.position.set(-rawCenter.x, -scaledBox.min.y, -rawCenter.z);
        loadedObj.updateMatrixWorld(true);

        eng.globalBounds = new THREE.Box3().setFromObject(loadedObj);
        eng.allMeshes = [];
        eng.allRenderables = [];
        eng.roomFloorMeshes = [];
        eng.roomsByApt = {};

        const validAptIds = new Set(project.apartments.map((a) => a.id.toLowerCase()));
        const unitIdsDesc = [
          ...project.apartments.map((a) => a.id.toLowerCase()),
          'apt1d',
          'apt2d',
          'apt1',
          'apt2',
          'apt3',
          'apt4',
        ]
          .filter((v, i, arr) => arr.indexOf(v) === i)
          .sort((a, b) => b.length - a.length);

        let detectedCore = false;

        loadedObj.traverse((child) => {
          if (!isRenderableObject(child)) return;

          const fullName = getHierarchyName(child, loadedObj);
          const lowerName = fullName.toLowerCase();
          const isColumnOrConcrete =
            /_s_column|\bcolumn\b|flight|landing|_s_roof/i.test(lowerName);
          const isRoof = /(_s_roof|roof|ceiling|سقف)\b/i.test(lowerName);
          const isBaseSlab = /^mesh\d+\s+model$/i.test(lowerName);

          child.userData.filterName = fullName;
          if (isRoof) {
            child.userData.isRoof = true;
            child.visible = false;
          }

          let roomFloor: RoomFloorMeta | null = null;
          if (child instanceof THREE.Mesh) {
            child.castShadow = true;
            child.receiveShadow = true;
            roomFloor = detectRoomFloorInfo(fullName, validAptIds);
            const ownership = detectOwnerUnit(fullName, unitIdsDesc);

            if (ownership.ownerUnit === 'core' || /core|stair|flight|landing/i.test(lowerName)) {
              detectedCore = true;
            }

            child.userData.ownerUnit = ownership.ownerUnit;
            child.userData.isShared = ownership.isShared;
            child.userData.isCollider = !isRoof && !roomFloor && !isBaseSlab;

            if (roomFloor) {
              child.userData.isRoomFloor = true;
              child.userData.floorApt = roomFloor.aptId;
              child.userData.roomInfo = {
                aptId: roomFloor.aptId,
                arabicName: roomFloor.arabicName,
              };
              child.position.y += 0.008;
              eng.roomFloorMeshes.push(child);

              const rBox = new THREE.Box3().setFromObject(child);
              const rSize = rBox.getSize(new THREE.Vector3());
              const rCenter = rBox.getCenter(new THREE.Vector3());
              const anchorPt = findFloorInteriorAnchor(child, rCenter);
              const netArea = computeFloorSurfaceArea(child);

              if (!eng.roomsByApt[roomFloor.aptId]) eng.roomsByApt[roomFloor.aptId] = [];
              eng.roomsByApt[roomFloor.aptId].push({
                mesh: child,
                aptId: roomFloor.aptId,
                arabicName: roomFloor.arabicName,
                lengthM: Math.max(rSize.x, rSize.z),
                widthM: Math.min(rSize.x, rSize.z),
                netArea: netArea > 0.1 ? netArea : rSize.x * rSize.z,
                center: anchorPt,
                safeEyePos: new THREE.Vector3(anchorPt.x, EYE_HEIGHT, anchorPt.z),
              });
            }
          }

          const cloneMeshMaterial = (srcMat?: THREE.Material): THREE.Material => {
            const mat = srcMat
              ? srcMat.clone()
              : new THREE.MeshPhongMaterial({ color: 0xe2e8f0, side: THREE.DoubleSide });
            const std = mat as THREE.MeshPhongMaterial;

            if (child instanceof THREE.Mesh) {
              mat.side = THREE.DoubleSide;
              if (roomFloor && std.color) {
                mat.polygonOffset = true;
                mat.polygonOffsetFactor = -1;
                mat.polygonOffsetUnits = -1;
                const hsl = { h: 0, s: 0, l: 0 };
                std.color.getHSL(hsl);
                std.color.setHSL(
                  hsl.h,
                  hsl.s * 0.52,
                  Math.min(0.84, hsl.l + (1 - hsl.l) * 0.34)
                );
              }
              if ((isColumnOrConcrete || /concrete/i.test(mat.name || '')) && std.color) {
                std.color.setHex(CONCRETE_GRAY_HEX);
              }
            }

            eng.materialSnapshots.set(mat, {
              origColor: std.color ? std.color.clone() : new THREE.Color(0xe2e8f0),
              origOpacity: typeof mat.opacity === 'number' ? mat.opacity : 1,
              origTransparent: Boolean(mat.transparent),
            });
            return mat;
          };

          if (Array.isArray(child.material)) {
            child.material = child.material.map(cloneMeshMaterial);
          } else {
            child.material = cloneMeshMaterial(child.material);
          }

          eng.allRenderables.push(child);
          if (child instanceof THREE.Mesh) eng.allMeshes.push(child);
        });

        setHasCoreMeshes(detectedCore);
        scene.add(loadedObj);

        buildWallSegments();
        eng.applyIsolation('all', false);
        eng.rebuildRooms('all', true);
        eng.syncRoof(false, 'perspective', false, false);
        captureTopDownMinimapSnapshot();
        eng.drawMinimapBase();

        const center = eng.globalBounds.getCenter(new THREE.Vector3());
        const sphere = eng.globalBounds.getBoundingSphere(new THREE.Sphere());
        const dist = Math.max(sphere.radius * 1.72, 10);
        camera.position.set(center.x + dist * 0.62, center.y + dist * 0.66, center.z + dist * 0.78);
        controls.target.copy(center);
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
      renderer.domElement.removeEventListener('pointerdown', onDomPointerDown);
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('resize', handleResize);
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      if (document.pointerLockElement === renderer.domElement) {
        try {
          document.exitPointerLock?.();
        } catch {
          // Ignore
        }
      }
      controls.dispose();
      renderer.dispose();
      eng.allRenderables.forEach((obj) => {
        obj.geometry?.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m) => m?.dispose());
      });
      blobUrlsToRevoke.forEach((u) => URL.revokeObjectURL(u));
      engineRef.current = null;
    };
  }, [project]);

  const handleSelectApartment = (aptKey: string) => {
    setActiveApt(aptKey);
    const isPhone = typeof window !== 'undefined' && window.innerWidth < 640;
    if (isPhone && aptKey !== 'all' && camMode !== 'tour360') {
      setSummaryCollapsed(false);
      setMinimapBodyCollapsed(true);
    }
    const eng = engineRef.current;
    if (!eng) return;
    stateRef.current.activeApt = aptKey;
    eng.applyIsolation(aptKey, isolateHideOthers);
    eng.rebuildRooms(aptKey, showRoomLabels);
    if (camMode === 'perspective') {
      eng.framePerspective(aptKey);
    } else if (camMode === 'top90') {
      eng.frameTop90(aptKey);
    }
    eng.drawMinimapBase(aptKey);
  };

  const handleMinimapInteract = (clientX: number, clientY: number) => {
    const mCanvas = minimapCanvasRef.current;
    const eng = engineRef.current;
    if (!mCanvas || !eng || eng.globalBounds.isEmpty()) return;
    const rect = mCanvas.getBoundingClientRect();
    const px = ((clientX - rect.left) / rect.width) * mCanvas.width;
    const py = ((clientY - rect.top) / rect.height) * mCanvas.height;

    const mv = eng.minimapView;
    const sizeX = mv.maxX - mv.minX || 1;
    const sizeZ = mv.maxZ - mv.minZ || 1;
    const u = px / mCanvas.width;
    const v = py / mCanvas.height;
    const wx = mv.minX + ((u - 0.04) / 0.92) * sizeX;
    const wz = mv.minZ + ((v - 0.04) / 0.92) * sizeZ;

    if (awaitingTourPlacement) {
      eng.enterTourAtPoint(new THREE.Vector3(wx, EYE_HEIGHT, wz));
      return;
    }

    if (camMode === 'tour360') {
      eng.camera.position.set(wx, EYE_HEIGHT, wz);
    } else {
      const diff = eng.camera.position.clone().sub(eng.controls.target);
      eng.controls.target.set(wx, 1.2, wz);
      eng.camera.position.copy(eng.controls.target).add(diff);
    }
  };

  const activeSlide = BROCHURE_SLIDES[brochureIndex] ?? BROCHURE_SLIDES[0];
  const activeChapterSlide =
    brochureIndex === 0
      ? 0
      : brochureIndex === 1
      ? 1
      : brochureIndex <= 3
      ? 2
      : brochureIndex === 4
      ? 4
      : brochureIndex <= 9
      ? 5
      : 10;

  return (
    <div className="relative h-screen w-full overflow-hidden select-none bg-sky-50 text-slate-900">
      {/* 3D WebGL Viewport */}
      <div
        ref={hostRef}
        className={`fixed inset-0 h-full w-full ${
          awaitingTourPlacement || (camMode === 'tour360' && tourFreeLook)
            ? 'cursor-crosshair'
            : 'cursor-grab active:cursor-grabbing'
        }`}
      />

      {/* Projected 3D Room Cards Layer */}
      <div ref={roomLabelsRef} className="pointer-events-none fixed inset-0 z-10 overflow-hidden" />

      {/* Top Bar: Back Button + Project Title + Sun Slider + Browser Fullscreen */}
      <div className="pointer-events-none fixed inset-x-0 top-0 z-20 flex flex-wrap items-start justify-between gap-2 p-3 sm:gap-3 sm:p-5">
        <div className="pointer-events-auto flex flex-wrap items-center gap-2">
          {showBackButton && onBack && (
            <button
              type="button"
              onClick={onBack}
              className="group flex items-center gap-1.5 rounded-2xl border border-[#c8a45e]/45 bg-[#1d1030]/88 px-3 py-2 text-xs font-bold text-[#f3eee6] shadow-xl backdrop-blur-xl transition hover:bg-[#2a1945] sm:gap-2 sm:px-4 sm:py-2.5 sm:text-sm"
            >
              <ArrowRight className="h-4 w-4 text-[#c8a45e] transition-transform group-hover:translate-x-0.5" />
              <span>العودة إلى الرئيسية</span>
            </button>
          )}

          <div className="hidden sm:flex items-center gap-2.5 rounded-2xl border border-[#c8a45e]/35 bg-[#1d1030]/82 px-4 py-2 text-[#f3eee6] shadow-lg backdrop-blur-xl">
            <Box className="h-4 w-4 text-[#c8a45e]" />
            <div>
              <h1 className="text-sm font-extrabold leading-tight">{project.name}</h1>
              <p className="text-[11px] text-[#c3b9d3]">
                {project.floor} · سيتي سويد
              </p>
            </div>
          </div>
        </div>

        <div className="pointer-events-auto flex items-center gap-1.5 sm:gap-2">
          {/* Sun Angle Slider (15° - 165°) */}
          <div className="flex items-center gap-2 rounded-2xl border border-white/90 bg-white/85 px-2.5 py-1.5 shadow-lg shadow-sky-900/10 backdrop-blur-xl sm:gap-2.5 sm:px-3.5 sm:py-2">
            <span className="text-sm leading-none text-amber-500 sm:text-base" title="زاوية الشمس">
              ☀️
            </span>
            <div className="flex flex-col">
              <div className="flex items-center justify-between gap-2 text-[10px] font-bold text-slate-700 sm:gap-3 sm:text-[11px]">
                <span className="hidden sm:inline">زاوية الشمس</span>
                <span className="font-mono text-sky-700">{sunAngle}°</span>
              </div>
              <input
                type="range"
                min={15}
                max={165}
                step={1}
                value={sunAngle}
                onChange={(e) => setSunAngle(Number(e.target.value))}
                className="h-1.5 w-16 cursor-pointer rounded-lg accent-sky-600 sm:w-32"
              />
            </div>
          </div>

          <button
            type="button"
            onClick={toggleBrowserFullscreen}
            title="ملء الشاشة"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#c8a45e]/35 bg-[#1d1030]/85 text-[#e6c684] shadow-lg backdrop-blur-xl transition hover:bg-[#2a1945] sm:h-10 sm:w-10"
          >
            {isBrowserFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* Right Side Stack (Desktop) / Unified Top Drawer Stack (Mobile) */}
      {!loading && !errorMsg && (selectedSummary || camMode === 'tour360') && (
        <div className="pointer-events-none fixed inset-x-3 top-14 z-20 flex flex-col gap-2 sm:inset-x-auto sm:right-6 sm:top-24 sm:w-80 sm:gap-3">
          {selectedSummary && (
            summaryCollapsed ? (
              <button
                type="button"
                onClick={() => {
                  setSummaryCollapsed(false);
                  if (typeof window !== 'undefined' && window.innerWidth < 640) {
                    setMinimapBodyCollapsed(true);
                    setTourPanelCollapsed(true);
                  }
                }}
                className="pointer-events-auto flex w-full items-center justify-between gap-2 rounded-2xl border border-white/90 bg-white/88 px-3.5 py-2 text-xs font-bold text-slate-800 shadow-lg shadow-sky-900/10 backdrop-blur-xl transition hover:bg-white"
              >
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[10px] font-bold uppercase text-sky-600">
                    {selectedSummary.code}
                  </span>
                  <span className="font-extrabold text-slate-900">{selectedSummary.name}</span>
                  <span className="rounded-lg bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">
                    {selectedSummary.netAreaText}
                  </span>
                </div>
                <span className="inline-flex items-center gap-1 rounded-lg bg-sky-500/15 px-2 py-0.5 text-[10px] font-bold text-sky-700">
                  <span>عرض التفاصيل</span>
                  <ChevronDown className="h-3.5 w-3.5" />
                </span>
              </button>
            ) : (
              <div className="pointer-events-auto max-h-[50vh] overflow-y-auto rounded-2xl border border-white/90 bg-white/90 p-3.5 shadow-xl shadow-sky-900/10 backdrop-blur-xl sm:max-h-[75vh] sm:p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="font-mono text-[11px] font-bold uppercase text-sky-600">
                      {selectedSummary.code}
                    </span>
                    <h2 className="text-base font-extrabold text-slate-900">
                      {selectedSummary.name}
                    </h2>
                    {selectedSummary.subtitle && (
                      <p className="text-[11px] text-slate-500">{selectedSummary.subtitle}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="rounded-xl bg-sky-500/15 px-2 py-1 text-[10px] font-bold text-sky-700 sm:px-2.5 sm:text-[11px]">
                      {selectedSummary.roomsCount} فراغات
                    </span>
                    <button
                      type="button"
                      onClick={() => setSummaryCollapsed(true)}
                      title="تصغير / إخفاء بطاقة الشقة"
                      className="flex items-center gap-0.5 rounded-xl bg-slate-900/5 px-2 py-1 text-[10px] font-bold text-slate-600 hover:bg-slate-900/10 hover:text-slate-900"
                    >
                      <ChevronUp className="h-3.5 w-3.5" />
                      <span>إخفاء</span>
                    </button>
                  </div>
                </div>

              <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-3 py-2">
                  <div className="text-[10px] font-semibold text-slate-500">مساحة الشقة (صافي)</div>
                  <div className="mt-0.5 text-sm font-extrabold text-emerald-700">
                    {selectedSummary.netAreaText}
                  </div>
                </div>
                <div className="rounded-xl border border-sky-500/20 bg-sky-500/10 px-3 py-2">
                  <div className="text-[10px] font-semibold text-slate-500">المساحة مع الوجيبة</div>
                  <div className="mt-0.5 text-sm font-extrabold text-slate-900">
                    {selectedSummary.wajibaAreaText}
                  </div>
                </div>
              </div>

              {selectedSummary.floorPrices.length > 0 && (
                <div className="mt-2.5 border-t border-slate-200/80 pt-2.5">
                  <div className="mb-1.5 flex items-center justify-between text-[11px] font-bold text-slate-600">
                    <span>الأسعار حسب الطابق</span>
                    <span className="text-[10px] font-semibold text-amber-700">
                      {selectedSummary.floorPrices.length}{' '}
                      {selectedSummary.floorPrices.length === 1 ? 'طابق' : 'طوابق'}
                    </span>
                  </div>
                  <div className="max-h-40 space-y-1.5 overflow-y-auto pr-0.5">
                    {selectedSummary.floorPrices.map((fp, idx) => {
                      const cleanPrice = (fp.price ?? '').trim();
                      const isSold =
                        fp.status === 'sold' || /^(مباع|مباعة)$/i.test(cleanPrice);
                      const isReserved =
                        !isSold &&
                        (fp.status === 'reserved' || /^(محجوز|محجوزة)$/i.test(cleanPrice));

                      return (
                        <div
                          key={`${fp.floor}-${idx}`}
                          className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-xs ${
                            isSold
                              ? 'border-rose-500/25 bg-rose-500/10'
                              : isReserved
                                ? 'border-orange-500/25 bg-orange-500/10'
                                : 'border-amber-500/25 bg-amber-500/10'
                          }`}
                        >
                          <span className="font-bold text-slate-700">
                            {fp.floor || `طابق ${idx + 1}`}
                          </span>

                          {isSold ? (
                            <span className="rounded-lg bg-rose-600 px-2 py-0.5 text-[11px] font-extrabold text-white shadow-sm">
                              مباع
                            </span>
                          ) : isReserved ? (
                            <span className="flex items-center gap-1.5">
                              {cleanPrice && (
                                <span dir="auto" className="font-extrabold text-amber-800">
                                  {cleanPrice}
                                </span>
                              )}
                              <span className="rounded-lg bg-amber-600 px-2 py-0.5 text-[10px] font-extrabold text-white shadow-sm">
                                محجوز
                              </span>
                            </span>
                          ) : (
                            <span dir="auto" className="font-extrabold text-amber-800">
                              {cleanPrice || '—'}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-200/80 pt-2.5">
                <span className="text-[11px] font-bold text-slate-600">باقي الشقق:</span>
                <div className="flex rounded-xl bg-slate-900/5 p-0.5">
                  <button
                    type="button"
                    onClick={() => setIsolateHideOthers(false)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                      !isolateHideOthers
                        ? 'bg-sky-600 text-white shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    شفاف 20%
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsolateHideOthers(true)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                      isolateHideOthers
                        ? 'bg-sky-600 text-white shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    إخفاء البقية
                  </button>
                </div>
              </div>

              <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-slate-200/80 pt-2.5">
                <button
                  type="button"
                  onClick={() => setShowRoomLabels((v) => !v)}
                  className="flex-1 rounded-xl bg-slate-900/5 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 transition hover:bg-sky-600 hover:text-white"
                >
                  {showRoomLabels ? 'إخفاء بطاقات الغرف' : 'إظهار بطاقات الغرف'}
                </button>
                <button
                  type="button"
                  onClick={() => engineRef.current?.setMode('tour360')}
                  className="rounded-xl bg-sky-600 px-3 py-1.5 text-[11px] font-bold text-white shadow-sm transition hover:bg-sky-700"
                >
                  جولة 360°
                </button>
              </div>
              </div>
            )
          )}

          {camMode === 'tour360' && (
            tourPanelCollapsed ? (
              <button
                type="button"
                onClick={() => {
                  setTourPanelCollapsed(false);
                  if (typeof window !== 'undefined' && window.innerWidth < 640) {
                    setSummaryCollapsed(true);
                    setMinimapBodyCollapsed(true);
                  }
                }}
                className="pointer-events-auto flex w-full items-center justify-between gap-2 rounded-2xl border border-white/90 bg-white/88 px-3.5 py-2 text-xs font-bold text-slate-800 shadow-lg shadow-sky-900/10 backdrop-blur-xl transition hover:bg-white"
              >
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full bg-emerald-500" />
                  <span className="font-extrabold text-sky-800">جولة 360°</span>
                  <span className="max-w-[140px] truncate text-[11px] text-slate-600">
                    • {tourCurrentUnit}
                  </span>
                </div>
                <span className="inline-flex items-center gap-1 rounded-lg bg-sky-500/15 px-2 py-0.5 text-[10px] font-bold text-sky-700">
                  <span>إعدادات</span>
                  <ChevronDown className="h-3.5 w-3.5" />
                </span>
              </button>
            ) : (
              <div className="pointer-events-auto rounded-2xl border border-white/90 bg-white/90 p-3.5 shadow-xl shadow-sky-900/10 backdrop-blur-xl">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-sky-700">جولة داخلية 360°</span>
                  <div className="flex items-center gap-1.5">
                    <span className="rounded-lg bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                      1.70 م
                    </span>
                    <button
                      type="button"
                      onClick={() => setTourPanelCollapsed(true)}
                      title="تصغير لوحة الجولة"
                      className="flex items-center gap-0.5 rounded-lg bg-slate-900/5 px-2 py-0.5 text-[10px] font-bold text-slate-600 hover:bg-slate-900/10 hover:text-slate-900"
                    >
                      <ChevronUp className="h-3.5 w-3.5" />
                      <span>إخفاء</span>
                    </button>
                  </div>
                </div>

                <div className="mt-2 rounded-xl border border-sky-500/25 bg-sky-500/10 px-3 py-2">
                  <div className="text-[10px] font-semibold text-slate-500">موقعك الحالي</div>
                  <div className="text-xs font-extrabold text-sky-800">{tourCurrentUnit}</div>
                </div>

                <p className="mt-2 text-[11px] leading-relaxed text-slate-600">
                  اسحب للالتفاف 360°، أو اضغط{' '}
                  <kbd className="rounded border border-slate-300 bg-slate-100 px-1 py-0.5 font-mono text-[10px] font-bold text-slate-800">
                    Space
                  </kbd>{' '}
                  للالتفاف الحر بالماوس، واستخدم الأسهم أو WASD للتنقل.
                </p>

                {/* Wide-angle Camera Lens Selector */}
                <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl bg-slate-900/5 px-2.5 py-1.5">
                  <span className="text-[11px] font-bold text-slate-700">عدسة الكاميرا</span>
                  <div className="flex items-center gap-1" dir="ltr">
                    {CAMERA_LENS_OPTIONS.map((lens) => (
                      <button
                        key={lens}
                        type="button"
                        onClick={() => setCameraLens(lens)}
                        className={`rounded-lg px-2 py-0.5 font-mono text-[10px] font-bold transition ${
                          cameraLens === lens
                            ? 'bg-sky-600 text-white shadow-sm'
                            : 'bg-white/75 text-slate-700 hover:bg-sky-500/15'
                        }`}
                        title={
                          lens === '0.4x'
                            ? 'عدسة فائقة الاتساع لإظهار أقصى مساحة ممكنة'
                            : lens === '0.6x'
                              ? 'عدسة واسعة مريحة جداً'
                              : undefined
                        }
                      >
                        {lens}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="mt-1.5 hidden items-center justify-between gap-2 rounded-xl bg-slate-900/5 px-2.5 py-1.5 sm:flex">
                  <span className="text-[11px] font-bold text-slate-700">الالتفاف الحر (Space)</span>
                  <button
                    type="button"
                    onClick={() => engineRef.current?.setFreeLook(!tourFreeLook)}
                    className={`rounded-lg px-2.5 py-1 text-[10px] font-bold text-white transition ${
                      tourFreeLook
                        ? 'bg-sky-600 hover:bg-sky-700'
                        : 'bg-slate-600 hover:bg-slate-700'
                    }`}
                  >
                    {tourFreeLook ? 'مفعّل' : 'متوقف'}
                  </button>
                </div>

                <div className="mt-1.5 flex items-center justify-between gap-2 rounded-xl bg-slate-900/5 px-2.5 py-1.5">
                  <span className="text-[11px] font-bold text-slate-700">تصادم الجدران</span>
                  <button
                    type="button"
                    onClick={() => setWallCollisionEnabled((v) => !v)}
                    className={`rounded-lg px-2.5 py-1 text-[10px] font-bold text-white transition ${
                      wallCollisionEnabled
                        ? 'bg-emerald-600 hover:bg-emerald-700'
                        : 'bg-amber-600 hover:bg-amber-700'
                    }`}
                  >
                    {wallCollisionEnabled ? 'مفعّل' : 'متوقف'}
                  </button>
                </div>
              </div>
            )
          )}
        </div>
      )}

      {/* FPS / Shooter Look Mode Top Status Pill (no center overlay) */}
      {camMode === 'tour360' && tourFreeLook && !loading && !errorMsg && (
        <div className="pointer-events-none fixed inset-x-0 top-16 z-30 flex justify-center px-4 sm:top-20">
          <div className="pointer-events-auto flex items-center gap-2.5 rounded-2xl border border-[#c8a45e]/45 bg-[#1d1030]/90 px-4 py-2 text-xs font-bold text-white shadow-2xl backdrop-blur-xl">
            <span className="h-2 w-2 animate-pulse rounded-full bg-[#e6c684]" />
            <span>
              {isPointerLocked
                ? 'وضع الالتفاف الحر (Space) مفعّل — حرّك الماوس للنظر • اضغط Space أو Esc للرجوع'
                : 'وضع الالتفاف الحر (Space) مفعّل — حرّك الماوس أو انقر على الشاشة لقفل المؤشر • اضغط Space للإلغاء'}
            </span>
          </div>
        </div>
      )}

      {/* Click-to-place 360° Tour Guide Banner */}
      {awaitingTourPlacement && !loading && (
        <div className="pointer-events-none fixed inset-x-0 top-16 z-30 flex justify-center px-4 sm:top-20">
          <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-3 rounded-2xl border border-sky-400/60 bg-white/95 px-4 py-2.5 shadow-2xl shadow-sky-900/15 backdrop-blur-xl">
            <span className="flex h-2.5 w-2.5 animate-ping rounded-full bg-sky-500" />
            <span className="text-xs font-extrabold text-slate-900">
              انقر بالماوس على أي نقطة أو زاوية في المخطط (أو على الخريطة) لبدء جولة 360° من هناك
            </span>
            <button
              type="button"
              onClick={() => engineRef.current?.setMode('perspective')}
              className="rounded-xl bg-slate-900/10 px-3 py-1 text-[11px] font-bold text-slate-700 hover:bg-rose-500/15 hover:text-rose-700"
            >
              إلغاء
            </button>
          </div>
        </div>
      )}

      {/* 2D Minimap Card */}
      {minimapVisible && !loading && !errorMsg && (
        (() => {
          const effectiveFocus =
            activeApt !== 'all'
              ? activeApt
              : camMode === 'tour360' && tourDetectedApt
                ? tourDetectedApt
                : 'all';
          const hasUnitFocus =
            Boolean(effectiveFocus) &&
            effectiveFocus.toLowerCase() !== 'all' &&
            effectiveFocus.toLowerCase() !== 'core';
          const focusLabel =
            effectiveFocus === 'all'
              ? 'الكل'
              : unitMetaMap[effectiveFocus.toLowerCase()]?.label || effectiveFocus;

          // Position cleanly below any mobile top bar/pills so cards never overlap on phones
          const mobileTopClass =
            selectedSummary && camMode === 'tour360'
              ? 'top-[9.25rem]'
              : selectedSummary || camMode === 'tour360'
                ? 'top-[6.75rem]'
                : 'top-14';

          if (minimapBodyCollapsed) {
            return (
              <div
                className={`pointer-events-auto fixed left-3 right-3 z-20 flex items-center justify-between gap-2 rounded-2xl border border-white/90 bg-white/88 px-3 py-1.5 text-xs font-bold text-slate-800 shadow-lg shadow-sky-900/10 backdrop-blur-xl sm:right-auto sm:left-6 sm:top-24 sm:w-72 ${mobileTopClass}`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setMinimapBodyCollapsed(false);
                    if (typeof window !== 'undefined' && window.innerWidth < 640) {
                      setSummaryCollapsed(true);
                      setTourPanelCollapsed(true);
                    }
                  }}
                  className="flex flex-1 items-center justify-between gap-2 text-right"
                >
                  <span className="flex items-center gap-1.5 font-extrabold text-slate-800">
                    <span className="h-2 w-2 animate-pulse rounded-full bg-sky-500" />
                    <span>خريطة 2D</span>
                    <span className="rounded-md bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-700">
                      {focusLabel}
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-0.5 rounded-lg bg-sky-500/15 px-2 py-0.5 text-[10px] text-sky-700">
                    <span>عرض</span>
                    <ChevronDown className="h-3.5 w-3.5" />
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setMinimapForced(false)}
                  title="إغلاق الخريطة"
                  className="rounded-lg p-1 text-slate-500 hover:bg-rose-500/15 hover:text-rose-600"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          }

          return (
            <div
              className={`pointer-events-auto fixed left-3 right-3 z-20 rounded-2xl border border-white/90 bg-white/90 p-3 shadow-2xl shadow-sky-900/10 backdrop-blur-xl transition-all sm:right-auto sm:left-6 sm:top-24 ${mobileTopClass} ${
                minimapExpanded ? 'sm:w-[440px]' : 'sm:w-72'
              }`}
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-sky-500" />
                  <span className="text-xs font-extrabold text-slate-800">المخطط المصغر 2D</span>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  <span className="rounded-lg bg-sky-500/15 px-2 py-0.5 text-[10px] font-bold text-sky-700">
                    {focusLabel}
                  </span>
                  {hasUnitFocus && (
                    <button
                      type="button"
                      onClick={() => {
                        const next = !minimapAutoZoom;
                        setMinimapAutoZoom(next);
                        engineRef.current?.drawMinimapBase(effectiveFocus, next);
                      }}
                      className="rounded-lg bg-slate-900/5 px-2 py-0.5 text-[10px] font-bold text-slate-700 hover:bg-sky-600 hover:text-white"
                      title="التبديل بين تقريب الخريطة على الشقة الحالية أو عرض الطابق كاملاً"
                    >
                      {minimapAutoZoom ? 'كل المبنى' : 'زوم الشقة'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setMinimapExpanded((v) => !v)}
                    className="hidden rounded-lg bg-slate-900/5 px-2 py-0.5 text-[10px] font-bold text-slate-700 hover:bg-sky-600 hover:text-white sm:inline-block"
                  >
                    {minimapExpanded ? 'تصغير' : 'تكبير'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setMinimapBodyCollapsed(true)}
                    title="تصغير الخريطة"
                    className="flex items-center gap-0.5 rounded-lg bg-slate-900/5 px-2 py-0.5 text-[10px] font-bold text-slate-700 hover:bg-slate-900/10"
                  >
                    <ChevronUp className="h-3.5 w-3.5" />
                    <span>إخفاء</span>
                  </button>
                </div>
              </div>

              <div className="relative overflow-hidden rounded-xl border border-slate-300 bg-white">
                <canvas
                  ref={minimapCanvasRef}
                  width={280}
                  height={240}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    handleMinimapInteract(e.clientX, e.clientY);
                  }}
                  className="block h-auto max-h-[34vh] w-full cursor-crosshair sm:max-h-none"
                />
              </div>

              <p className="mt-2 text-center text-[10px] font-medium text-slate-600">
                اضغط على أي غرفة أو زاوية في المخطط للانتقال إليها فوراً
              </p>
            </div>
          );
        })()
      )}

      {/* Bottom Floating Customer Dock + Mobile Bottom-Center 360 D-Pad */}
      {!loading && !errorMsg && (
        <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex flex-col items-center gap-2 p-2.5 sm:gap-2.5 sm:p-5">
          {/* Mobile-only Bottom-Center Touch Arrows (hidden on Desktop sm:) */}
          {camMode === 'tour360' && (
            <div className="pointer-events-auto flex flex-col items-center gap-1.5 sm:hidden">
              {mobileDpadVisible ? (
                <div className="flex flex-col items-center gap-1.5 rounded-2xl border border-white/85 bg-white/85 p-2 shadow-xl shadow-sky-900/15 backdrop-blur-xl">
                  <div className="flex w-full items-center justify-between gap-2 px-1">
                    <span className="text-[10px] font-extrabold text-slate-600">أسهم الحركة</span>
                    <button
                      type="button"
                      onClick={() => setMobileDpadVisible(false)}
                      className="rounded-md bg-slate-900/5 px-1.5 py-0.5 text-[10px] font-bold text-slate-600"
                    >
                      إخفاء
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5" dir="ltr">
                    <div />
                    <button
                      type="button"
                      aria-label="تحرك للأمام"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        if (engineRef.current) engineRef.current.activePadDir = 'forward';
                      }}
                      onPointerUp={() => {
                        if (engineRef.current) engineRef.current.activePadDir = null;
                      }}
                      onPointerLeave={() => {
                        if (engineRef.current) engineRef.current.activePadDir = null;
                      }}
                      onPointerCancel={() => {
                        if (engineRef.current) engineRef.current.activePadDir = null;
                      }}
                      className="flex h-11 w-11 touch-none select-none items-center justify-center rounded-xl bg-[#1d1030]/90 text-[#e6c684] shadow active:scale-95 active:bg-sky-600 active:text-white"
                    >
                      <ArrowUp className="h-5 w-5" />
                    </button>
                    <div />
                    <button
                      type="button"
                      aria-label="تحرك لليسار"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        if (engineRef.current) engineRef.current.activePadDir = 'left';
                      }}
                      onPointerUp={() => {
                        if (engineRef.current) engineRef.current.activePadDir = null;
                      }}
                      onPointerLeave={() => {
                        if (engineRef.current) engineRef.current.activePadDir = null;
                      }}
                      onPointerCancel={() => {
                        if (engineRef.current) engineRef.current.activePadDir = null;
                      }}
                      className="flex h-11 w-11 touch-none select-none items-center justify-center rounded-xl bg-[#1d1030]/90 text-[#e6c684] shadow active:scale-95 active:bg-sky-600 active:text-white"
                    >
                      <ArrowLeft className="h-5 w-5" />
                    </button>
                    <button
                      type="button"
                      aria-label="تحرك للخلف"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        if (engineRef.current) engineRef.current.activePadDir = 'backward';
                      }}
                      onPointerUp={() => {
                        if (engineRef.current) engineRef.current.activePadDir = null;
                      }}
                      onPointerLeave={() => {
                        if (engineRef.current) engineRef.current.activePadDir = null;
                      }}
                      onPointerCancel={() => {
                        if (engineRef.current) engineRef.current.activePadDir = null;
                      }}
                      className="flex h-11 w-11 touch-none select-none items-center justify-center rounded-xl bg-[#1d1030]/90 text-[#e6c684] shadow active:scale-95 active:bg-sky-600 active:text-white"
                    >
                      <ArrowDown className="h-5 w-5" />
                    </button>
                    <button
                      type="button"
                      aria-label="تحرك لليمين"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        if (engineRef.current) engineRef.current.activePadDir = 'right';
                      }}
                      onPointerUp={() => {
                        if (engineRef.current) engineRef.current.activePadDir = null;
                      }}
                      onPointerLeave={() => {
                        if (engineRef.current) engineRef.current.activePadDir = null;
                      }}
                      onPointerCancel={() => {
                        if (engineRef.current) engineRef.current.activePadDir = null;
                      }}
                      className="flex h-11 w-11 touch-none select-none items-center justify-center rounded-xl bg-[#1d1030]/90 text-[#e6c684] shadow active:scale-95 active:bg-sky-600 active:text-white"
                    >
                      <ArrowRight className="h-5 w-5" />
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setMobileDpadVisible(true)}
                  className="rounded-xl border border-white/85 bg-white/88 px-3 py-1 text-[11px] font-bold text-slate-700 shadow backdrop-blur-xl"
                >
                  إظهار أسهم الحركة
                </button>
              )}
            </div>
          )}

          {bottomDockCollapsed ? (
            <div className="pointer-events-auto flex items-center gap-2 rounded-2xl border border-white/90 bg-white/90 px-3 py-1.5 shadow-2xl backdrop-blur-xl">
              <button
                type="button"
                onClick={() => setBottomDockCollapsed(false)}
                className="flex items-center gap-1.5 rounded-xl bg-sky-600 px-3 py-1.5 text-xs font-bold text-white shadow-sm"
              >
                <Eye className="h-3.5 w-3.5" />
                <span>إظهار القوائم</span>
              </button>
              <div className="flex items-center gap-1 rounded-xl bg-slate-900/5 p-0.5" dir="ltr">
                {CAMERA_LENS_OPTIONS.map((lens) => (
                  <button
                    key={lens}
                    type="button"
                    onClick={() => setCameraLens(lens)}
                    className={`rounded-lg px-2 py-1 font-mono text-[11px] font-bold transition ${
                      cameraLens === lens
                        ? 'bg-[#1d1030] text-[#e6c684] shadow-sm'
                        : 'text-slate-700 hover:bg-sky-500/15'
                    }`}
                  >
                    {lens}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              {/* Collapse Bottom Bar Pill */}
              <div className="pointer-events-auto flex w-full max-w-full justify-center">
                <button
                  type="button"
                  onClick={() => setBottomDockCollapsed(true)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/85 bg-white/85 px-3 py-1 text-[11px] font-bold text-slate-700 shadow-md backdrop-blur-xl transition hover:bg-white"
                  title="إخفاء القوائم السفلية لتوسيع مجال الرؤية"
                >
                  <EyeOff className="h-3 w-3 text-slate-500" />
                  <span>إخفاء القوائم السفلية</span>
                </button>
              </div>

              {/* Apartment Isolation Buttons */}
              {apartmentButtons.length > 0 && (
                <div className="pointer-events-auto flex max-w-full items-center gap-1.5 overflow-x-auto rounded-2xl border border-white/90 bg-white/85 p-1.5 shadow-2xl shadow-sky-900/15 backdrop-blur-xl">
                  <button
                    type="button"
                    onClick={() => handleSelectApartment('all')}
                    className={`shrink-0 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                      activeApt === 'all'
                        ? 'bg-sky-600 text-white shadow-md shadow-sky-600/25'
                        : 'text-slate-700 hover:bg-sky-500/10'
                    }`}
                  >
                    الكل
                  </button>
                  {apartmentButtons.map((apt) => {
                    const isAct = activeApt.toLowerCase() === apt.id.toLowerCase();
                    return (
                      <button
                        key={apt.id}
                        type="button"
                        onClick={() => handleSelectApartment(apt.id)}
                        className={`shrink-0 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                          isAct
                            ? 'bg-sky-600 text-white shadow-md shadow-sky-600/25'
                            : 'text-slate-700 hover:bg-sky-500/10'
                        }`}
                      >
                        {apt.label}{' '}
                        <span className="mr-1 font-mono text-[10px] opacity-75">{apt.id}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Camera & Tools Control Bar */}
              <div className="pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-1.5 rounded-2xl border border-white/90 bg-white/85 p-1.5 shadow-2xl shadow-sky-900/15 backdrop-blur-xl">
                <button
                  type="button"
                  onClick={() => engineRef.current?.setMode('perspective')}
                  className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition sm:px-3.5 sm:py-2 ${
                    camMode === 'perspective' && !awaitingTourPlacement
                      ? 'bg-sky-600 text-white shadow-md shadow-sky-600/25'
                      : 'text-slate-700 hover:bg-sky-500/10'
                  }`}
                >
                  <Box className="h-4 w-4" />
                  <span>منظور 3D</span>
                </button>

                <button
                  type="button"
                  onClick={() => engineRef.current?.setMode('top90')}
                  className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition sm:px-3.5 sm:py-2 ${
                    camMode === 'top90'
                      ? 'bg-sky-600 text-white shadow-md shadow-sky-600/25'
                      : 'text-slate-700 hover:bg-sky-500/10'
                  }`}
                >
                  <Layers className="h-4 w-4" />
                  <span>علوي 90°</span>
                </button>

                <button
                  type="button"
                  onClick={() => engineRef.current?.setMode('tour360')}
                  className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition sm:px-3.5 sm:py-2 ${
                    camMode === 'tour360' || awaitingTourPlacement
                      ? 'bg-sky-600 text-white shadow-md shadow-sky-600/25'
                      : 'text-slate-700 hover:bg-sky-500/10'
                  }`}
                >
                  <MapPin className="h-4 w-4" />
                  <span>جولة 360°</span>
                </button>

                <div className="mx-0.5 hidden h-5 w-px bg-slate-300/80 sm:block" />

                {/* Camera Lens Preset Switcher (0.4x Ultra-Wide / 0.6x / 0.8x) */}
                <div
                  className="flex items-center gap-1 rounded-xl bg-slate-900/5 px-1.5 py-1"
                  title="فتحة عدسة الكاميرا — اختر 0.4x أو 0.6x لإظهار المكان بأكبر اتساع"
                >
                  <span className="px-1 text-[10px] font-extrabold text-slate-600">العدسة</span>
                  <div className="flex items-center gap-0.5" dir="ltr">
                    {CAMERA_LENS_OPTIONS.map((lens) => (
                      <button
                        key={lens}
                        type="button"
                        onClick={() => setCameraLens(lens)}
                        className={`rounded-lg px-2 py-1 font-mono text-[11px] font-bold transition ${
                          cameraLens === lens
                            ? 'bg-[#1d1030] text-[#e6c684] shadow-sm'
                            : 'text-slate-700 hover:bg-sky-500/15'
                        }`}
                      >
                        {lens}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="mx-0.5 hidden h-5 w-px bg-slate-300/80 sm:block" />

                <button
                  type="button"
                  onClick={() => {
                    if (camMode === 'tour360') {
                      setAutoRotateEnabled(true);
                      engineRef.current?.setMode('perspective');
                    } else {
                      setAutoRotateEnabled((v) => !v);
                    }
                  }}
                  className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition sm:py-2 ${
                    autoRotateEnabled
                      ? 'bg-sky-600 text-white shadow-md shadow-sky-600/25'
                      : 'text-slate-700 hover:bg-sky-500/10'
                  }`}
                >
                  <RotateCw className="h-4 w-4" />
                  <span>دوران تلقائي</span>
                </button>

                <button
                  type="button"
                  onClick={() => setClickSelectEnabled((v) => !v)}
                  className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition sm:py-2 ${
                    clickSelectEnabled
                      ? 'bg-sky-600 text-white shadow-md shadow-sky-600/25'
                      : 'text-slate-700 hover:bg-sky-500/10'
                  }`}
                >
                  <MousePointerClick className="h-4 w-4" />
                  <span>تحديد بالنقر</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (camMode === 'tour360') {
                      engineRef.current?.setMode('perspective');
                      setShowRoofIn3D(true);
                    } else {
                      setShowRoofIn3D((v) => !v);
                    }
                  }}
                  className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition sm:py-2 ${
                    showRoofIn3D && camMode !== 'tour360'
                      ? 'bg-sky-600 text-white shadow-md shadow-sky-600/25'
                      : 'text-slate-700 hover:bg-sky-500/10'
                  }`}
                >
                  <Home className="h-4 w-4" />
                  <span>{showRoofIn3D ? 'إخفاء الأسقف' : 'إظهار الأسقف'}</span>
                </button>

                {activeApt !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setIsolateHideOthers((v) => !v)}
                    title="تبديل بين إظهار باقي الشقق بشفافية 20% أو إخفائها تماماً"
                    className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition sm:py-2 ${
                      isolateHideOthers
                        ? 'bg-sky-600 text-white shadow-md shadow-sky-600/25'
                        : 'text-slate-700 hover:bg-sky-500/10'
                    }`}
                  >
                    <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M3.98 8.223A10.477 10.477 0 001.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.45 10.45 0 0112 4.5c4.756 0 8.773 3.162 10.065 7.498a10.523 10.523 0 01-4.293 5.774M6.228 6.228L3 3m3.228 3.228l3.65 3.65m7.894 7.894L21 21m-3.228-3.228l-3.65-3.65m0 0a3 3 0 10-4.243-4.243m4.242 4.242L9.88 9.88"
                      />
                    </svg>
                    <span>{isolateHideOthers ? 'شفاف 20%' : 'إخفاء باقي الشقق'}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    const nextVisible = !minimapVisible;
                    setMinimapForced(nextVisible);
                    if (nextVisible) {
                      setMinimapBodyCollapsed(false);
                      if (typeof window !== 'undefined' && window.innerWidth < 640) {
                        setSummaryCollapsed(true);
                        setTourPanelCollapsed(true);
                      }
                    }
                  }}
                  className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition sm:py-2 ${
                    minimapVisible
                      ? 'bg-sky-600 text-white shadow-md shadow-sky-600/25'
                      : 'text-slate-700 hover:bg-sky-500/10'
                  }`}
                >
                  <MapIcon className="h-4 w-4" />
                  <span className="hidden sm:inline">خريطة 2D</span>
                </button>

                <div className="mx-0.5 hidden h-5 w-px bg-slate-300/80 sm:block" />

                <button
                  type="button"
                  onClick={() => setBrochureMode((m) => (m === 'closed' ? 'compact' : 'closed'))}
                  className={`flex items-center gap-1.5 rounded-xl border border-[#c8a45e]/45 px-3 py-1.5 text-xs font-bold text-[#f3eee6] shadow-md transition sm:py-2 ${
                    brochureMode !== 'closed'
                      ? 'bg-[#2a1945] ring-2 ring-[#c8a45e]/60'
                      : 'bg-[#1d1030] hover:bg-[#2a1945]'
                  }`}
                >
                  <BookOpen className="h-4 w-4 text-[#c8a45e]" />
                  <span>البروشور</span>
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Interactive Project Brochure Drawer (Compact / Left Split Expanded / Fullscreen) */}
      {brochureMode !== 'closed' && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          onWheel={(e) => e.stopPropagation()}
          className={`flex flex-col overflow-hidden border-[#c8a45e]/45 bg-[#1d1030]/96 text-[#f3eee6] shadow-2xl backdrop-blur-xl ${
            brochureMode === 'compact'
              ? 'fixed left-4 top-20 z-30 max-h-[calc(100vh-13.5rem)] w-[min(400px,calc(100vw-2rem))] rounded-3xl border sm:left-6 sm:top-24'
              : brochureMode === 'expanded'
              ? 'fixed inset-y-0 left-0 z-40 h-screen w-[min(560px,92vw)] border-r shadow-[18px_0_60px_rgba(8,2,18,0.55)] lg:w-[min(580px,35vw)]'
              : 'fixed inset-0 z-50 h-screen w-screen bg-[#120920]/98'
          }`}
        >
          {/* Brochure Header */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#c8a45e]/25 bg-[#1d1030]/90 px-4 py-2.5 sm:px-5">
            <div className="flex min-w-0 items-center gap-2.5">
              <img
                src="/brand/pro-logo.png"
                alt="PRO"
                className="h-8 w-8 shrink-0 rounded-xl border border-[#c8a45e]/45 bg-[#1d1030] object-contain p-0.5"
              />
              <div className="min-w-0">
                <h3 className="truncate text-xs font-extrabold sm:text-sm">{activeSlide.title}</h3>
                <p className="text-[10px] text-[#c3b9d3]">
                  صفحة {brochureIndex + 1} من {BROCHURE_SLIDES.length} · بروشور سيتي سويد
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  setBrochureMode((m) => (m === 'expanded' ? 'compact' : 'expanded'))
                }
                className="rounded-xl border border-[#c8a45e]/35 bg-white/5 px-2.5 py-1.5 text-[11px] font-bold text-[#e6c684] transition hover:bg-[#c8a45e] hover:text-[#1d1030]"
              >
                {brochureMode === 'expanded' ? 'مصغّر' : brochureMode === 'fullscreen' ? 'جانبي' : 'توسيع'}
              </button>
              <button
                type="button"
                onClick={() =>
                  setBrochureMode((m) => (m === 'fullscreen' ? 'expanded' : 'fullscreen'))
                }
                className="rounded-xl border border-[#c8a45e]/35 bg-white/5 px-2.5 py-1.5 text-[11px] font-bold text-[#e6c684] transition hover:bg-[#c8a45e] hover:text-[#1d1030]"
              >
                {brochureMode === 'fullscreen' ? 'تصغير' : 'ملء الشاشة'}
              </button>
              <a
                href="/projects/brochures/city-sweed.pdf"
                download="سيتي-سويد-البروشور.pdf"
                className="hidden sm:inline-flex items-center gap-1 rounded-xl border border-[#c8a45e]/35 bg-[#c8a45e]/15 px-2.5 py-1.5 text-[11px] font-bold text-[#e6c684] transition hover:bg-[#c8a45e] hover:text-[#1d1030]"
              >
                <Download className="h-3.5 w-3.5" />
                <span>PDF</span>
              </a>
              <button
                type="button"
                onClick={() => setBrochureMode('closed')}
                aria-label="إغلاق البروشور"
                className="flex h-7 w-7 items-center justify-center rounded-xl border border-white/15 bg-white/5 text-[#f3eee6] hover:bg-rose-500/25"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Section Jump Pills */}
          <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-[#c8a45e]/20 bg-[#25153c]/85 px-3.5 py-2">
            {[
              { idx: 0, label: 'الغلاف' },
              { idx: 1, label: 'الموقع' },
              { idx: 2, label: 'المواصفات' },
              { idx: 4, label: 'مخطط C+D' },
              { idx: 5, label: 'الأسعار' },
              { idx: 10, label: 'التواصل' },
            ].map((ch) => {
              const active = activeChapterSlide === ch.idx;
              return (
                <button
                  key={ch.idx}
                  type="button"
                  onClick={() => setBrochureIndex(ch.idx)}
                  className={`shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                    active ? 'bg-[#c8a45e] text-[#1d1030]' : 'bg-white/5 text-[#e6c684]'
                  }`}
                >
                  {ch.label}
                </button>
              );
            })}
          </div>

          {/* Slide Viewport */}
          <div
            className={`relative flex items-center justify-center bg-[#130a22] p-3 sm:p-4 ${
              brochureMode === 'expanded' ? 'h-[38vh] min-h-[220px] shrink-0' : 'min-h-0 flex-1'
            }`}
          >
            <img
              src={activeSlide.src}
              alt={activeSlide.title}
              onClick={() => {
                if (brochureMode === 'compact') setBrochureMode('expanded');
                else if (brochureMode === 'expanded') setBrochureMode('fullscreen');
              }}
              className="max-h-full max-w-full cursor-pointer rounded-xl border border-[#c8a45e]/25 object-contain shadow-2xl"
            />

            <button
              type="button"
              disabled={brochureIndex === 0}
              onClick={() => setBrochureIndex((i) => Math.max(0, i - 1))}
              className="absolute right-3 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-xl border border-[#c8a45e]/45 bg-[#1d1030]/85 text-sm font-bold text-[#e6c684] hover:bg-[#c8a45e] hover:text-[#1d1030] disabled:opacity-30"
            >
              ›
            </button>
            <button
              type="button"
              disabled={brochureIndex === BROCHURE_SLIDES.length - 1}
              onClick={() =>
                setBrochureIndex((i) => Math.min(BROCHURE_SLIDES.length - 1, i + 1))
              }
              className="absolute left-3 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-xl border border-[#c8a45e]/45 bg-[#1d1030]/85 text-sm font-bold text-[#e6c684] hover:bg-[#c8a45e] hover:text-[#1d1030] disabled:opacity-30"
            >
              ‹
            </button>
          </div>

          {/* Compact Nav Bar */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[#c8a45e]/20 bg-[#1d1030]/90 px-4 py-2 text-[11px]">
            <span className="text-[#c3b9d3]">
              {brochureMode === 'compact'
                ? 'اضغط على الصورة للتوسيع'
                : 'استخدم الأسهم أو المصغرات للتنقل'}
            </span>
            <div className="flex items-center gap-2 font-bold">
              <button
                type="button"
                disabled={brochureIndex === 0}
                onClick={() => setBrochureIndex((i) => Math.max(0, i - 1))}
                className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[#f3eee6] disabled:opacity-30"
              >
                السابق
              </button>
              <span className="font-mono text-[#e6c684]">
                {brochureIndex + 1} / {BROCHURE_SLIDES.length}
              </span>
              <button
                type="button"
                disabled={brochureIndex === BROCHURE_SLIDES.length - 1}
                onClick={() =>
                  setBrochureIndex((i) => Math.min(BROCHURE_SLIDES.length - 1, i + 1))
                }
                className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[#f3eee6] disabled:opacity-30"
              >
                التالي
              </button>
            </div>
          </div>

          {/* Thumbnails Grid in Left Expanded Panel OR Horizontal Strip in Fullscreen */}
          {brochureMode === 'expanded' && (
            <div className="grid flex-1 grid-cols-2 content-start gap-2.5 overflow-y-auto border-t border-[#c8a45e]/25 bg-[#25153c] p-3.5">
              {BROCHURE_SLIDES.map((s, idx) => (
                <button
                  key={s.page}
                  type="button"
                  onClick={() => setBrochureIndex(idx)}
                  className={`flex flex-col items-center gap-1 rounded-xl border p-1.5 text-center transition ${
                    idx === brochureIndex
                      ? 'border-[#c8a45e] bg-[#c8a45e]/20'
                      : 'border-white/10 bg-[#1d1030]/75 hover:border-[#c8a45e]/60'
                  }`}
                >
                  <img
                    src={s.src}
                    alt={s.short}
                    className="pointer-events-none aspect-video w-full rounded-lg object-cover"
                  />
                  <span className="text-[11px] font-bold text-[#f3eee6]">
                    {s.page}. {s.short}
                  </span>
                </button>
              ))}
            </div>
          )}

          {brochureMode === 'fullscreen' && (
            <div className="flex shrink-0 items-center gap-2 overflow-x-auto border-t border-[#c8a45e]/25 bg-[#25153c] px-4 py-2.5">
              {BROCHURE_SLIDES.map((s, idx) => (
                <button
                  key={s.page}
                  type="button"
                  onClick={() => setBrochureIndex(idx)}
                  className={`flex shrink-0 flex-col items-center gap-1 rounded-xl border p-1 transition ${
                    idx === brochureIndex
                      ? 'border-[#c8a45e] bg-[#c8a45e]/20'
                      : 'border-white/10 bg-[#1d1030]/75 hover:border-[#c8a45e]/60'
                  }`}
                >
                  <img
                    src={s.src}
                    alt={s.short}
                    className="pointer-events-none h-11 w-20 rounded-lg object-cover"
                  />
                  <span className="text-[10px] font-bold text-[#f3eee6]">
                    {s.page}. {s.short}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Loading Overlay */}
      {loading && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-sky-50/90 backdrop-blur-md">
          <div className="w-80 rounded-3xl border border-white/90 bg-white/88 p-6 text-center shadow-2xl">
            <div className="mx-auto mb-4 h-12 w-12 animate-spin rounded-full border-4 border-sky-500/20 border-t-sky-600" />
            <h2 className="text-base font-extrabold text-slate-900">
              جاري تحميل المجسم المعماري 3D
            </h2>
            <p className="mt-1 text-xs text-slate-500">{loadStatus}</p>
            <div className="mt-4 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
              <div
                className="h-full rounded-full bg-sky-600 transition-all duration-300"
                style={{ width: `${loadProgress}%` }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Error Overlay */}
      {errorMsg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/75 p-6 backdrop-blur-md">
          <div className="max-w-md rounded-3xl border border-white/90 bg-white/92 p-6 text-center shadow-2xl">
            <h2 className="text-lg font-extrabold text-rose-600">
              تعذر تحميل النموذج ثلاثي الأبعاد
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-slate-600">{errorMsg}</p>
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="mt-5 rounded-xl bg-sky-600 px-5 py-2.5 text-xs font-bold text-white shadow hover:bg-sky-700"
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
