import type { ProjectPlan, ProjectsManifest } from '@/types/project';
import {
  clearAllIdbAssets,
  deleteProjectIdbAssets,
  isIdbRef,
  makeIdbRef,
  saveIdbAsset,
} from '@/lib/indexedDbAssets';
import {
  PROJECT_ASSETS_BUCKET,
  getSupabasePublicClient,
  isSupabasePublicConfigured,
  mapRowToProjectPlan,
  type ProjectRow,
} from '@/lib/supabase';

const OVERRIDES_KEY = 'arch3d_projects_override_v1';
const ADMIN_PASSWORD_KEY = 'arch3d_admin_password_v1';
const ADMIN_SESSION_PASSWORD_KEY = 'arch3d_admin_session_pwd_v1';
export const DEFAULT_ADMIN_PASSWORD = '1234';

export type StoragePersistenceMode = 'supabase' | 'disk' | 'browser';

export interface SaveProjectInput {
  project: ProjectPlan;
  objFileBlob?: File;
  mtlFileBlob?: File;
  htmlFileBlob?: File;
  thumbnailFileBlob?: File;
  textureBlobs?: File[] | Record<string, File>;
  adminPassword?: string;
}

export interface LoadProjectsResult {
  projects: ProjectPlan[];
  hasBrowserOverrides: boolean;
  mode: StoragePersistenceMode;
}

export interface BackendStorageStatus {
  storageMode: StoragePersistenceMode;
  writable: boolean;
  diskWritable: boolean;
  supabasePublicConfigured: boolean;
  apiError?: string;
  supabase: {
    configured: boolean;
    urlConfigured?: boolean;
    publishableConfigured?: boolean;
    secretConfigured?: boolean;
    schemaReady: boolean;
    bucketReady: boolean;
    adminPrivilegeOk?: boolean;
    error?: string;
  };
  authorized?: boolean;
}

interface SignedUploadResult {
  key: string;
  path: string;
  token: string;
  signedUrl: string;
  publicUrl: string;
}

interface OverridesState {
  upserted: Record<string, ProjectPlan>;
  deleted: string[];
  order?: string[];
}

function readOverrides(): OverridesState {
  if (typeof window === 'undefined') {
    return { upserted: {}, deleted: [] };
  }
  try {
    const raw = window.localStorage.getItem(OVERRIDES_KEY);
    if (!raw) return { upserted: {}, deleted: [] };
    const parsed = JSON.parse(raw) as Partial<OverridesState>;
    return {
      upserted: parsed.upserted ?? {},
      deleted: Array.isArray(parsed.deleted) ? parsed.deleted : [],
      order: Array.isArray(parsed.order) ? parsed.order : undefined,
    };
  } catch {
    return { upserted: {}, deleted: [] };
  }
}

function writeOverrides(state: OverridesState): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(OVERRIDES_KEY, JSON.stringify(state));
}

function hasAnyOverrides(state: OverridesState): boolean {
  return (
    Object.keys(state.upserted).length > 0 ||
    state.deleted.length > 0 ||
    Boolean(state.order && state.order.length > 0)
  );
}

export function getAdminPassword(): string {
  if (typeof window === 'undefined') return DEFAULT_ADMIN_PASSWORD;
  const sessionPwd = window.sessionStorage.getItem(ADMIN_SESSION_PASSWORD_KEY);
  if (sessionPwd) return sessionPwd;
  return window.localStorage.getItem(ADMIN_PASSWORD_KEY) || DEFAULT_ADMIN_PASSWORD;
}

export function setAdminPassword(newPassword: string): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(ADMIN_PASSWORD_KEY, newPassword);
  if (newPassword) {
    window.sessionStorage.setItem(ADMIN_SESSION_PASSWORD_KEY, newPassword);
  }
}

export function setSessionAdminPassword(password: string): void {
  if (typeof window === 'undefined') return;
  if (password) {
    window.sessionStorage.setItem(ADMIN_SESSION_PASSWORD_KEY, password);
  } else {
    window.sessionStorage.removeItem(ADMIN_SESSION_PASSWORD_KEY);
  }
}

export function clearSessionAdminPassword(): void {
  if (typeof window === 'undefined') return;
  window.sessionStorage.removeItem(ADMIN_SESSION_PASSWORD_KEY);
}

export async function verifyAdminLogin(password: string): Promise<{
  ok: boolean;
  error?: string;
  source?: string;
}> {
  try {
    const res = await fetch('/api/admin/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      error?: string;
      source?: string;
    };
    if (res.ok && data.ok) {
      setSessionAdminPassword(password);
      return { ok: true, source: data.source };
    }
    if (res.status === 401) {
      return { ok: false, error: data.error || 'كلمة المرور غير صحيحة' };
    }
  } catch {
    // Fallback offline check
  }

  const localExpected = getAdminPassword();
  if (password === localExpected) {
    setSessionAdminPassword(password);
    return { ok: true, source: 'browser' };
  }

  return { ok: false, error: 'كلمة المرور غير صحيحة. يرجى المحاولة مجدداً.' };
}

export async function changeAdminPassword(
  currentPassword: string,
  newPassword: string
): Promise<{
  ok: boolean;
  mode?: 'supabase' | 'browser';
  error?: string;
}> {
  if (!newPassword || newPassword.trim().length < 4) {
    return {
      ok: false,
      error: 'يرجى إدخال كلمة مرور جديدة من 4 أحرف أو أرقام على الأقل.',
    };
  }

  try {
    const res = await fetch('/api/admin/auth', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      mode?: 'supabase';
      error?: string;
    };

    if (res.ok && data.ok) {
      setSessionAdminPassword(newPassword);
      return { ok: true, mode: 'supabase' };
    }

    if (res.status === 401) {
      return {
        ok: false,
        error: data.error || 'كلمة المرور الحالية غير صحيحة.',
      };
    }

    if (res.status === 503) {
      setAdminPassword(newPassword);
      return { ok: true, mode: 'browser' };
    }

    return { ok: false, error: data.error || 'تعذر تحديث كلمة المرور.' };
  } catch {
    if (currentPassword === getAdminPassword()) {
      setAdminPassword(newPassword);
      return { ok: true, mode: 'browser' };
    }
    return { ok: false, error: 'تعذر الاتصال بالخادم لتحديث كلمة المرور.' };
  }
}

export async function checkBackendStorageStatus(
  adminPassword?: string
): Promise<BackendStorageStatus> {
  const pwd = adminPassword ?? getAdminPassword();
  let apiError: string | undefined;
  try {
    const res = await fetch('/api/admin/auth', {
      method: 'GET',
      cache: 'no-store',
      headers: pwd ? { 'x-admin-password': pwd } : undefined,
    });
    if (res.ok) {
      return (await res.json()) as BackendStorageStatus;
    }
    apiError = `HTTP ${res.status}`;
  } catch (err) {
    apiError = err instanceof Error ? err.message : 'تعذر الوصول إلى الخادم';
  }

  return {
    storageMode: 'browser',
    writable: false,
    diskWritable: false,
    supabasePublicConfigured: isSupabasePublicConfigured(),
    apiError,
    supabase: {
      configured: false,
      schemaReady: false,
      bucketReady: false,
    },
  };
}

export async function checkDiskWritable(): Promise<boolean> {
  const status = await checkBackendStorageStatus();
  return status.writable;
}

function mergeManifestWithOverrides(baseProjects: ProjectPlan[]): {
  projects: ProjectPlan[];
  hasBrowserOverrides: boolean;
} {
  const overrides = readOverrides();
  const deletedSet = new Set(overrides.deleted);
  const byId = new Map<string, ProjectPlan>();

  for (const p of baseProjects) {
    if (!deletedSet.has(p.id)) {
      byId.set(p.id, p);
    }
  }
  for (const [id, p] of Object.entries(overrides.upserted)) {
    if (!deletedSet.has(id)) {
      byId.set(id, p);
    }
  }

  const list = Array.from(byId.values());
  if (overrides.order && overrides.order.length > 0) {
    const rank = new Map(overrides.order.map((id, i) => [id, i]));
    list.sort((a, b) => {
      const ra = rank.has(a.id) ? rank.get(a.id)! : 9999 + (a.order ?? 0);
      const rb = rank.has(b.id) ? rank.get(b.id)! : 9999 + (b.order ?? 0);
      return ra - rb;
    });
  } else {
    list.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  }

  return {
    projects: list,
    hasBrowserOverrides: hasAnyOverrides(overrides),
  };
}

export async function loadAllProjects(options?: {
  includeHidden?: boolean;
  adminPassword?: string;
}): Promise<LoadProjectsResult> {
  const includeHidden = Boolean(options?.includeHidden);
  const adminPassword = options?.adminPassword;

  if (includeHidden) {
    const pwd = adminPassword ?? getAdminPassword();
    try {
      const res = await fetch('/api/projects?admin=1', {
        method: 'GET',
        cache: 'no-store',
        headers: { 'x-admin-password': pwd },
      });
      if (res.ok) {
        const data = (await res.json()) as {
          projects?: ProjectPlan[];
          source?: 'supabase' | 'disk';
        };
        const base = Array.isArray(data?.projects) ? data.projects : [];
        if (data?.source === 'supabase') {
          return {
            projects: [...base].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
            hasBrowserOverrides: false,
            mode: 'supabase',
          };
        }
        const merged = mergeManifestWithOverrides(base);
        return {
          projects: merged.projects,
          hasBrowserOverrides: merged.hasBrowserOverrides,
          mode: 'disk',
        };
      }
    } catch {
      // Fallback below
    }
  }

  if (!includeHidden && isSupabasePublicConfigured()) {
    const publicClient = getSupabasePublicClient();
    if (publicClient) {
      try {
        const { data, error } = await publicClient
          .from('projects')
          .select('*')
          .eq('visible', true)
          .order('sort_order', { ascending: true })
          .order('created_at', { ascending: true });

        if (!error && Array.isArray(data)) {
          return {
            projects: (data as ProjectRow[]).map(mapRowToProjectPlan),
            hasBrowserOverrides: false,
            mode: 'supabase',
          };
        }
      } catch {
        // Fallback below when migration isn't applied yet
      }
    }
  }

  try {
    const res = await fetch('/api/projects', { method: 'GET', cache: 'no-store' });
    if (res.ok) {
      const data = (await res.json()) as {
        projects?: ProjectPlan[];
        source?: 'supabase' | 'disk';
      };
      const base = Array.isArray(data?.projects) ? data.projects : [];
      if (data?.source === 'supabase') {
        const filtered = includeHidden
          ? base
          : base.filter((p) => p.visible !== false);
        return {
          projects: filtered.sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
          hasBrowserOverrides: false,
          mode: 'supabase',
        };
      }
      const merged = mergeManifestWithOverrides(base);
      return {
        projects: includeHidden
          ? merged.projects
          : merged.projects.filter((p) => p.visible !== false),
        hasBrowserOverrides: merged.hasBrowserOverrides,
        mode: merged.hasBrowserOverrides ? 'browser' : 'disk',
      };
    }
  } catch {
    // Fallback to static manifest
  }

  try {
    const staticRes = await fetch('/projects/projects.json', { cache: 'no-store' });
    if (staticRes.ok) {
      const manifest = (await staticRes.json()) as Partial<ProjectsManifest>;
      const base = Array.isArray(manifest.projects) ? manifest.projects : [];
      const merged = mergeManifestWithOverrides(base);
      return {
        projects: includeHidden
          ? merged.projects
          : merged.projects.filter((p) => p.visible !== false),
        hasBrowserOverrides: merged.hasBrowserOverrides,
        mode: 'browser',
      };
    }
  } catch {
    // Ignore
  }

  const fallback = mergeManifestWithOverrides([]);
  return {
    projects: includeHidden
      ? fallback.projects
      : fallback.projects.filter((p) => p.visible !== false),
    hasBrowserOverrides: fallback.hasBrowserOverrides,
    mode: 'browser',
  };
}

export async function loadProjectById(id: string): Promise<ProjectPlan | null> {
  if (!id) return null;

  if (isSupabasePublicConfigured()) {
    const publicClient = getSupabasePublicClient();
    if (publicClient) {
      try {
        const { data, error } = await publicClient
          .from('projects')
          .select('*')
          .eq('id', id)
          .maybeSingle();

        if (!error && data) {
          return mapRowToProjectPlan(data as ProjectRow);
        }
      } catch {
        // Fallback below
      }
    }
  }

  const all = await loadAllProjects({ includeHidden: false });
  return all.projects.find((p) => p.id === id) ?? null;
}

async function uploadFilesDirectToSupabase(
  projectId: string,
  input: SaveProjectInput,
  adminPassword: string
): Promise<{
  objUrl?: string;
  mtlUrl?: string;
  htmlUrl?: string;
  thumbnailUrl?: string;
  textureUrls: Record<string, string>;
}> {
  const publicClient = getSupabasePublicClient();
  if (!publicClient) {
    throw new Error('عميل Supabase العام غير مهيأ (NEXT_PUBLIC_SUPABASE_URL)');
  }

  interface QueuedFile {
    key: string;
    folder: 'model' | 'mtl' | 'textures' | 'html' | 'thumbnail';
    filename: string;
    file: File;
    texOriginalKey?: string;
  }

  const queued: QueuedFile[] = [];
  if (input.objFileBlob) {
    queued.push({
      key: 'objFile',
      folder: 'model',
      filename: input.objFileBlob.name,
      file: input.objFileBlob,
    });
  }
  if (input.mtlFileBlob) {
    queued.push({
      key: 'mtlFile',
      folder: 'mtl',
      filename: input.mtlFileBlob.name,
      file: input.mtlFileBlob,
    });
  }
  if (input.htmlFileBlob) {
    queued.push({
      key: 'htmlFile',
      folder: 'html',
      filename: input.htmlFileBlob.name,
      file: input.htmlFileBlob,
    });
  }
  if (input.thumbnailFileBlob) {
    queued.push({
      key: 'thumbnailFile',
      folder: 'thumbnail',
      filename: input.thumbnailFileBlob.name,
      file: input.thumbnailFileBlob,
    });
  }
  if (input.textureBlobs) {
    const entries: Array<[string, File]> = Array.isArray(input.textureBlobs)
      ? input.textureBlobs.map((f) => [f.name, f])
      : Object.entries(input.textureBlobs);
    entries.forEach(([keyName, texFile], idx) => {
      const baseName =
        (keyName || texFile.name || `texture_${idx}.jpg`)
          .replace(/\\/g, '/')
          .split('/')
          .pop() ?? texFile.name;
      queued.push({
        key: `tex_${idx}`,
        folder: 'textures',
        filename: baseName,
        file: texFile,
        texOriginalKey: keyName || baseName,
      });
    });
  }

  const out: {
    objUrl?: string;
    mtlUrl?: string;
    htmlUrl?: string;
    thumbnailUrl?: string;
    textureUrls: Record<string, string>;
  } = { textureUrls: {} };

  if (queued.length === 0) return out;

  const urlRes = await fetch('/api/projects/upload-url', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-admin-password': adminPassword,
    },
    body: JSON.stringify({
      projectId,
      files: queued.map((q) => ({
        key: q.key,
        folder: q.folder,
        filename: q.filename,
        contentType: q.file.type || undefined,
      })),
    }),
  });

  if (!urlRes.ok) {
    const errBody = (await urlRes.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || 'فشل إنشاء روابط الرفع إلى Supabase Storage');
  }

  const { uploads } = (await urlRes.json()) as {
    uploads: SignedUploadResult[];
  };

  const uploadMap = new Map(uploads.map((u) => [u.key, u]));

  const BATCH_SIZE = 4;
  for (let i = 0; i < queued.length; i += BATCH_SIZE) {
    const batch = queued.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map(async (item) => {
        const signed = uploadMap.get(item.key);
        if (!signed) {
          throw new Error(`تعذر العثور على رابط الرفع للملف ${item.filename}`);
        }

        const { error: storageErr } = await publicClient.storage
          .from(PROJECT_ASSETS_BUCKET)
          .uploadToSignedUrl(signed.path, signed.token, item.file, {
            contentType: item.file.type || undefined,
          });

        if (storageErr) {
          throw new Error(`فشل رفع الملف ${item.filename}: ${storageErr.message}`);
        }

        if (item.key === 'objFile') out.objUrl = signed.publicUrl;
        else if (item.key === 'mtlFile') out.mtlUrl = signed.publicUrl;
        else if (item.key === 'htmlFile') out.htmlUrl = signed.publicUrl;
        else if (item.key === 'thumbnailFile') out.thumbnailUrl = signed.publicUrl;
        else if (item.texOriginalKey) {
          out.textureUrls[item.texOriginalKey] = signed.publicUrl;
        }
      })
    );
  }

  return out;
}

export async function saveProject(input: SaveProjectInput): Promise<{
  projects: ProjectPlan[];
  mode: StoragePersistenceMode;
}> {
  const pwd = input.adminPassword ?? getAdminPassword();
  const status = await checkBackendStorageStatus(pwd);

  if (status.storageMode === 'supabase') {
    const nextProject: ProjectPlan = {
      ...input.project,
      textureFiles: input.project.textureFiles
        ? { ...input.project.textureFiles }
        : undefined,
      updatedAt: new Date().toISOString(),
    };

    const uploaded = await uploadFilesDirectToSupabase(
      nextProject.id,
      input,
      pwd
    );

    if (uploaded.objUrl) nextProject.objFile = uploaded.objUrl;
    if (uploaded.mtlUrl) nextProject.mtlFile = uploaded.mtlUrl;
    if (uploaded.htmlUrl) nextProject.htmlFile = uploaded.htmlUrl;
    if (uploaded.thumbnailUrl) nextProject.thumbnail = uploaded.thumbnailUrl;
    if (Object.keys(uploaded.textureUrls).length > 0) {
      nextProject.textureFiles = {
        ...(nextProject.textureFiles ?? {}),
        ...uploaded.textureUrls,
      };
    }

    const res = await fetch('/api/projects', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-password': pwd,
      },
      body: JSON.stringify({ project: nextProject }),
    });

    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
    };

    if (!res.ok) {
      throw new Error(data.error || 'فشل حفظ المخطط في قاعدة البيانات');
    }

    const loaded = await loadAllProjects({ includeHidden: true, adminPassword: pwd });
    return {
      projects: loaded.projects,
      mode: 'supabase',
    };
  }

  if (status.storageMode === 'disk') {
    const formData = new FormData();
    formData.append('metadata', JSON.stringify(input.project));
    if (input.objFileBlob) formData.append('objFile', input.objFileBlob);
    if (input.mtlFileBlob) formData.append('mtlFile', input.mtlFileBlob);
    if (input.htmlFileBlob) formData.append('htmlFile', input.htmlFileBlob);
    if (input.thumbnailFileBlob) {
      formData.append('thumbnailFile', input.thumbnailFileBlob);
    }
    if (input.textureBlobs) {
      for (const texFile of Object.values(input.textureBlobs)) {
        formData.append('textureFiles', texFile);
      }
    }

    const res = await fetch('/api/projects', {
      method: 'POST',
      headers: { 'x-admin-password': pwd },
      body: formData,
    });

    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
    };

    if (!res.ok) {
      throw new Error(data.error || 'فشل حفظ المخطط على الخادم المحلي');
    }

    const loaded = await loadAllProjects({ includeHidden: true, adminPassword: pwd });
    return {
      projects: loaded.projects,
      mode: 'disk',
    };
  }

  // Fallback: browser IndexedDB + localStorage
  const localProject: ProjectPlan = {
    ...input.project,
    textureFiles: input.project.textureFiles
      ? { ...input.project.textureFiles }
      : undefined,
    updatedAt: new Date().toISOString(),
  };

  if (input.objFileBlob) {
    const ref = makeIdbRef(localProject.id, input.objFileBlob.name);
    await saveIdbAsset(ref, input.objFileBlob);
    localProject.objFile = ref;
  }
  if (input.mtlFileBlob) {
    const ref = makeIdbRef(localProject.id, input.mtlFileBlob.name);
    await saveIdbAsset(ref, input.mtlFileBlob);
    localProject.mtlFile = ref;
  }
  if (input.htmlFileBlob) {
    const ref = makeIdbRef(localProject.id, input.htmlFileBlob.name);
    await saveIdbAsset(ref, input.htmlFileBlob);
    localProject.htmlFile = ref;
  }
  if (input.thumbnailFileBlob) {
    const ref = makeIdbRef(localProject.id, `thumb_${input.thumbnailFileBlob.name}`);
    await saveIdbAsset(ref, input.thumbnailFileBlob);
    localProject.thumbnail = ref;
  }
  if (input.textureBlobs) {
    const texMap = { ...(localProject.textureFiles ?? {}) };
    const entries: Array<[string, File]> = Array.isArray(input.textureBlobs)
      ? input.textureBlobs.map((f) => [f.name, f])
      : Object.entries(input.textureBlobs);
    for (const [keyName, texFile] of entries) {
      const cleanKey =
        (keyName || texFile.name).replace(/\\/g, '/').split('/').pop() ?? texFile.name;
      const ref = makeIdbRef(localProject.id, `tex_${cleanKey}`);
      await saveIdbAsset(ref, texFile);
      texMap[cleanKey] = ref;
    }
    localProject.textureFiles = texMap;
  }

  const overrides = readOverrides();
  overrides.deleted = overrides.deleted.filter((id) => id !== localProject.id);
  overrides.upserted[localProject.id] = localProject;
  writeOverrides(overrides);

  const loaded = await loadAllProjects({ includeHidden: true, adminPassword: pwd });
  return {
    projects: loaded.projects,
    mode: 'browser',
  };
}

export async function deleteProject(
  projectId: string,
  adminPassword?: string
): Promise<{
  projects: ProjectPlan[];
  mode: StoragePersistenceMode;
}> {
  const pwd = adminPassword ?? getAdminPassword();
  const status = await checkBackendStorageStatus(pwd);

  if (status.storageMode === 'supabase' || status.storageMode === 'disk') {
    const res = await fetch(
      `/api/projects?id=${encodeURIComponent(projectId)}`,
      {
        method: 'DELETE',
        headers: { 'x-admin-password': pwd },
      }
    );
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      throw new Error(data.error || 'فشل حذف المخطط');
    }
    await deleteProjectIdbAssets(projectId).catch(() => undefined);
    const loaded = await loadAllProjects({ includeHidden: true, adminPassword: pwd });
    return {
      projects: loaded.projects,
      mode: status.storageMode,
    };
  }

  await deleteProjectIdbAssets(projectId).catch(() => undefined);
  const overrides = readOverrides();
  delete overrides.upserted[projectId];
  if (!overrides.deleted.includes(projectId)) {
    overrides.deleted.push(projectId);
  }
  if (overrides.order) {
    overrides.order = overrides.order.filter((id) => id !== projectId);
  }
  writeOverrides(overrides);

  const loaded = await loadAllProjects({ includeHidden: true, adminPassword: pwd });
  return {
    projects: loaded.projects,
    mode: 'browser',
  };
}

export async function reorderProjects(
  orderedIds: string[],
  adminPassword?: string
): Promise<{
  projects: ProjectPlan[];
  mode: StoragePersistenceMode;
}> {
  const pwd = adminPassword ?? getAdminPassword();
  const status = await checkBackendStorageStatus(pwd);

  if (status.storageMode === 'supabase' || status.storageMode === 'disk') {
    const res = await fetch('/api/projects', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-password': pwd,
      },
      body: JSON.stringify({ orderedIds }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      throw new Error(data.error || 'فشل تحديث ترتيب المخططات');
    }
    const loaded = await loadAllProjects({ includeHidden: true, adminPassword: pwd });
    return {
      projects: loaded.projects,
      mode: status.storageMode,
    };
  }

  const overrides = readOverrides();
  overrides.order = orderedIds;
  for (let i = 0; i < orderedIds.length; i += 1) {
    const id = orderedIds[i];
    if (overrides.upserted[id]) {
      overrides.upserted[id] = {
        ...overrides.upserted[id],
        order: i,
      };
    }
  }
  writeOverrides(overrides);

  const loaded = await loadAllProjects({ includeHidden: true, adminPassword: pwd });
  return {
    projects: loaded.projects,
    mode: 'browser',
  };
}

export async function resetBrowserOverrides(): Promise<ProjectPlan[]> {
  if (typeof window !== 'undefined') {
    window.localStorage.removeItem(OVERRIDES_KEY);
  }
  await clearAllIdbAssets().catch(() => undefined);
  const loaded = await loadAllProjects({ includeHidden: true });
  return loaded.projects;
}

export function downloadProjectsJson(projects: ProjectPlan[]): void {
  const cleanProjects = projects.map((p) => {
    const next = { ...p };
    if (isIdbRef(next.objFile)) next.objFile = undefined;
    if (isIdbRef(next.mtlFile)) next.mtlFile = undefined;
    if (isIdbRef(next.htmlFile)) next.htmlFile = undefined;
    if (isIdbRef(next.thumbnail)) next.thumbnail = '';
    if (next.textureFiles) {
      const filtered: Record<string, string> = {};
      for (const [k, v] of Object.entries(next.textureFiles)) {
        if (!isIdbRef(v)) filtered[k] = v;
      }
      next.textureFiles = filtered;
    }
    return next;
  });

  const manifest: ProjectsManifest = {
    version: 1,
    updatedAt: new Date().toISOString(),
    projects: cleanProjects,
  };

  const blob = new Blob([JSON.stringify(manifest, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'projects.json';
  a.click();
  URL.revokeObjectURL(url);
}
