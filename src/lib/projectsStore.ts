'use client';

import type { ProjectPlan, ProjectsManifest } from '@/types/project';
import {
  clearAllIdbAssets,
  deleteProjectIdbAssets,
  makeIdbRef,
  saveIdbAsset,
} from '@/lib/indexedDbAssets';

const OVERRIDES_KEY = 'arch3d_projects_override_v1';
const ADMIN_PASSWORD_KEY = 'arch3d_admin_password_v1';
export const DEFAULT_ADMIN_PASSWORD = '1234';

export interface LocalOverrides {
  upserts: Record<string, ProjectPlan>;
  deletedIds: string[];
  orderIds?: string[];
}

export type PersistenceMode = 'disk' | 'browser';

export interface SaveProjectPayload {
  project: ProjectPlan;
  objFileBlob?: File;
  mtlFileBlob?: File;
  htmlFileBlob?: File;
  thumbnailFileBlob?: File;
  textureBlobs?: File[];
}

function getLocalOverrides(): LocalOverrides {
  if (typeof window === 'undefined') {
    return { upserts: {}, deletedIds: [] };
  }
  try {
    const raw = window.localStorage.getItem(OVERRIDES_KEY);
    if (!raw) return { upserts: {}, deletedIds: [] };
    const parsed = JSON.parse(raw) as LocalOverrides;
    return {
      upserts: parsed.upserts ?? {},
      deletedIds: Array.isArray(parsed.deletedIds) ? parsed.deletedIds : [],
      orderIds: Array.isArray(parsed.orderIds) ? parsed.orderIds : undefined,
    };
  } catch {
    return { upserts: {}, deletedIds: [] };
  }
}

function setLocalOverrides(overrides: LocalOverrides): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(OVERRIDES_KEY, JSON.stringify(overrides));
}

export function getAdminPassword(): string {
  if (typeof window === 'undefined') return DEFAULT_ADMIN_PASSWORD;
  return window.localStorage.getItem(ADMIN_PASSWORD_KEY) || DEFAULT_ADMIN_PASSWORD;
}

export function setAdminPassword(newPassword: string): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(ADMIN_PASSWORD_KEY, newPassword.trim() || DEFAULT_ADMIN_PASSWORD);
}

export function mergeProjects(
  staticProjects: ProjectPlan[],
  overrides: LocalOverrides
): ProjectPlan[] {
  const deletedSet = new Set(overrides.deletedIds);
  const byId = new Map<string, ProjectPlan>();

  for (const p of staticProjects) {
    if (!deletedSet.has(p.id)) {
      byId.set(p.id, p);
    }
  }

  for (const [id, proj] of Object.entries(overrides.upserts)) {
    if (!deletedSet.has(id)) {
      byId.set(id, proj);
    }
  }

  const list = Array.from(byId.values());

  if (overrides.orderIds && overrides.orderIds.length > 0) {
    const rank = new Map(overrides.orderIds.map((id, i) => [id, i]));
    list.sort((a, b) => {
      const ra = rank.has(a.id) ? rank.get(a.id)! : 9999 + a.order;
      const rb = rank.has(b.id) ? rank.get(b.id)! : 9999 + b.order;
      return ra - rb;
    });
  } else {
    list.sort((a, b) => a.order - b.order);
  }

  return list.map((item, idx) => ({ ...item, order: idx }));
}

export async function fetchStaticManifest(): Promise<ProjectsManifest> {
  try {
    const res = await fetch(`/projects/projects.json?v=${Date.now()}`, {
      cache: 'no-store',
    });
    if (!res.ok) throw new Error('Failed to load projects.json');
    const data = (await res.json()) as ProjectsManifest;
    return data;
  } catch {
    return {
      version: 1,
      updatedAt: new Date().toISOString(),
      projects: [],
    };
  }
}

export async function loadAllProjects(): Promise<{
  projects: ProjectPlan[];
  hasBrowserOverrides: boolean;
}> {
  const manifest = await fetchStaticManifest();
  const overrides = getLocalOverrides();
  const merged = mergeProjects(manifest.projects ?? [], overrides);
  const hasBrowserOverrides =
    Object.keys(overrides.upserts).length > 0 ||
    overrides.deletedIds.length > 0 ||
    Boolean(overrides.orderIds && overrides.orderIds.length > 0);
  return { projects: merged, hasBrowserOverrides };
}

export async function loadProjectById(id: string): Promise<ProjectPlan | null> {
  const { projects } = await loadAllProjects();
  return projects.find((p) => p.id === id) ?? null;
}

export async function checkDiskWritable(): Promise<boolean> {
  try {
    const res = await fetch('/api/projects', { method: 'GET', cache: 'no-store' });
    if (!res.ok) return false;
    const data = (await res.json()) as { writable?: boolean };
    return Boolean(data.writable);
  } catch {
    return false;
  }
}

export async function saveProject(
  payload: SaveProjectPayload
): Promise<{ mode: PersistenceMode; projects: ProjectPlan[] }> {
  const { project, objFileBlob, mtlFileBlob, htmlFileBlob, thumbnailFileBlob, textureBlobs } =
    payload;

  // Attempt disk persistence via /api/projects (succeeds locally in dev)
  try {
    const form = new FormData();
    form.append('project', JSON.stringify(project));
    if (objFileBlob) form.append('objFile', objFileBlob);
    if (mtlFileBlob) form.append('mtlFile', mtlFileBlob);
    if (htmlFileBlob) form.append('htmlFile', htmlFileBlob);
    if (thumbnailFileBlob) form.append('thumbnailFile', thumbnailFileBlob);
    if (textureBlobs && textureBlobs.length > 0) {
      for (const tex of textureBlobs) {
        form.append('textures', tex);
      }
    }

    const res = await fetch('/api/projects', {
      method: 'POST',
      body: form,
    });

    if (res.ok) {
      const data = (await res.json()) as {
        persistedToDisk?: boolean;
        projects?: ProjectPlan[];
      };
      if (data.persistedToDisk) {
        // Clean up any stale browser override for this project ID
        const overrides = getLocalOverrides();
        delete overrides.upserts[project.id];
        overrides.deletedIds = overrides.deletedIds.filter((id) => id !== project.id);
        setLocalOverrides(overrides);
        await deleteProjectIdbAssets(project.id);
        const { projects } = await loadAllProjects();
        return { mode: 'disk', projects };
      }
    }
  } catch {
    // Fall through to browser persistence (Vercel/Netlify read-only or offline)
  }

  // Fallback: Browser IndexedDB + LocalStorage persistence
  const savedProject: ProjectPlan = { ...project, updatedAt: new Date().toISOString() };

  if (objFileBlob) {
    const ref = makeIdbRef(project.id, objFileBlob.name);
    await saveIdbAsset(ref, objFileBlob);
    savedProject.objFile = ref;
  }
  if (mtlFileBlob) {
    const ref = makeIdbRef(project.id, mtlFileBlob.name);
    await saveIdbAsset(ref, mtlFileBlob);
    savedProject.mtlFile = ref;
  }
  if (htmlFileBlob) {
    const ref = makeIdbRef(project.id, htmlFileBlob.name);
    await saveIdbAsset(ref, htmlFileBlob);
    savedProject.htmlFile = ref;
  }
  if (thumbnailFileBlob) {
    const ref = makeIdbRef(project.id, `thumb_${thumbnailFileBlob.name}`);
    await saveIdbAsset(ref, thumbnailFileBlob);
    savedProject.thumbnail = ref;
  }
  if (textureBlobs && textureBlobs.length > 0) {
    const texMap: Record<string, string> = { ...(savedProject.textureFiles ?? {}) };
    for (const tex of textureBlobs) {
      const ref = makeIdbRef(project.id, `tex_${tex.name}`);
      await saveIdbAsset(ref, tex);
      texMap[tex.name] = ref;
    }
    savedProject.textureFiles = texMap;
  }

  const overrides = getLocalOverrides();
  overrides.upserts[project.id] = savedProject;
  overrides.deletedIds = overrides.deletedIds.filter((id) => id !== project.id);
  if (overrides.orderIds && !overrides.orderIds.includes(project.id)) {
    overrides.orderIds.push(project.id);
  }
  setLocalOverrides(overrides);

  const { projects } = await loadAllProjects();
  return { mode: 'browser', projects };
}

export async function deleteProject(
  projectId: string
): Promise<{ mode: PersistenceMode; projects: ProjectPlan[] }> {
  try {
    const res = await fetch(`/api/projects?id=${encodeURIComponent(projectId)}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      const data = (await res.json()) as { persistedToDisk?: boolean };
      if (data.persistedToDisk) {
        const overrides = getLocalOverrides();
        delete overrides.upserts[projectId];
        overrides.deletedIds = overrides.deletedIds.filter((id) => id !== projectId);
        if (overrides.orderIds) {
          overrides.orderIds = overrides.orderIds.filter((id) => id !== projectId);
        }
        setLocalOverrides(overrides);
        await deleteProjectIdbAssets(projectId);
        const { projects } = await loadAllProjects();
        return { mode: 'disk', projects };
      }
    }
  } catch {
    // Fallback to browser override
  }

  await deleteProjectIdbAssets(projectId);
  const overrides = getLocalOverrides();
  delete overrides.upserts[projectId];
  if (!overrides.deletedIds.includes(projectId)) {
    overrides.deletedIds.push(projectId);
  }
  if (overrides.orderIds) {
    overrides.orderIds = overrides.orderIds.filter((id) => id !== projectId);
  }
  setLocalOverrides(overrides);

  const { projects } = await loadAllProjects();
  return { mode: 'browser', projects };
}

export async function reorderProjects(
  orderedIds: string[]
): Promise<{ mode: PersistenceMode; projects: ProjectPlan[] }> {
  try {
    const res = await fetch('/api/projects', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderIds: orderedIds }),
    });
    if (res.ok) {
      const data = (await res.json()) as { persistedToDisk?: boolean };
      if (data.persistedToDisk) {
        const overrides = getLocalOverrides();
        delete overrides.orderIds;
        setLocalOverrides(overrides);
        const { projects } = await loadAllProjects();
        return { mode: 'disk', projects };
      }
    }
  } catch {
    // Fallback to browser override
  }

  const overrides = getLocalOverrides();
  overrides.orderIds = orderedIds;
  // Also update order field inside any local upserts
  orderedIds.forEach((id, idx) => {
    if (overrides.upserts[id]) {
      overrides.upserts[id] = { ...overrides.upserts[id], order: idx };
    }
  });
  setLocalOverrides(overrides);

  const { projects } = await loadAllProjects();
  return { mode: 'browser', projects };
}

export async function resetBrowserOverrides(): Promise<ProjectPlan[]> {
  if (typeof window !== 'undefined') {
    window.localStorage.removeItem(OVERRIDES_KEY);
  }
  await clearAllIdbAssets();
  const { projects } = await loadAllProjects();
  return projects;
}

export function downloadProjectsJson(projects: ProjectPlan[]): void {
  const manifest: ProjectsManifest = {
    version: 1,
    updatedAt: new Date().toISOString(),
    projects,
  };
  const blob = new Blob([JSON.stringify(manifest, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'projects.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
