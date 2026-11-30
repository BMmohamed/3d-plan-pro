import fs from 'fs';
import path from 'path';
import { NextResponse } from 'next/server';
import type { ProjectPlan, ProjectsManifest } from '@/types/project';
import {
  PROJECT_ASSETS_BUCKET,
  getSupabasePublicClient,
  mapProjectPlanToRow,
  mapRowToProjectPlan,
  sanitizeStorageSegment,
  type ProjectRow,
} from '@/lib/supabase';
import {
  checkSupabaseHealth,
  extractStorageObjectPath,
  getSupabaseAdminClient,
  verifyAdminRequest,
} from '@/lib/supabaseServer';

export const dynamic = 'force-dynamic';

const PROJECTS_DIR = path.join(process.cwd(), 'public', 'projects');
const MANIFEST_PATH = path.join(PROJECTS_DIR, 'projects.json');
const UPLOADS_DIR = path.join(PROJECTS_DIR, 'uploads');

function isLocalDiskWritable(): boolean {
  try {
    fs.mkdirSync(PROJECTS_DIR, { recursive: true });
    const probe = path.join(PROJECTS_DIR, `.probe_${Date.now()}`);
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

function sanitizeDiskSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, '_');
}

function readDiskManifest(): ProjectsManifest {
  try {
    if (!fs.existsSync(MANIFEST_PATH)) {
      return {
        version: 1,
        updatedAt: new Date().toISOString(),
        projects: [],
      };
    }
    const raw = fs.readFileSync(MANIFEST_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<ProjectsManifest>;
    const projects = Array.isArray(parsed?.projects)
      ? (parsed.projects as ProjectPlan[])
      : [];
    return {
      version: typeof parsed?.version === 'number' ? parsed.version : 1,
      updatedAt:
        typeof parsed?.updatedAt === 'string'
          ? parsed.updatedAt
          : new Date().toISOString(),
      projects,
    };
  } catch {
    return {
      version: 1,
      updatedAt: new Date().toISOString(),
      projects: [],
    };
  }
}

function writeDiskManifest(projects: ProjectPlan[]): void {
  fs.mkdirSync(PROJECTS_DIR, { recursive: true });
  const manifest: ProjectsManifest = {
    version: 1,
    updatedAt: new Date().toISOString(),
    projects: [...projects].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
  };
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2), 'utf8');
}

async function saveDiskFile(
  projectId: string,
  file: File,
  folder: string
): Promise<string> {
  const safeId = sanitizeDiskSegment(projectId) || 'project';
  const safeFolder = sanitizeDiskSegment(folder) || 'files';
  const baseName = (file.name ?? 'asset.bin').replace(/\\/g, '/').split('/').pop() ?? 'asset.bin';
  const safeName = sanitizeDiskSegment(baseName) || 'asset.bin';

  const destDir = path.join(UPLOADS_DIR, safeId, safeFolder);
  fs.mkdirSync(destDir, { recursive: true });
  const destPath = path.join(destDir, safeName);
  const buffer = Buffer.from(await file.arrayBuffer());
  fs.writeFileSync(destPath, buffer);
  return `/projects/uploads/${safeId}/${safeFolder}/${safeName}`;
}

async function listProjectBucketPaths(projectId: string): Promise<string[]> {
  const adminClient = getSupabaseAdminClient();
  if (!adminClient) return [];

  const safeId = sanitizeStorageSegment(projectId);
  if (!safeId) return [];

  const rootPrefix = `projects/${safeId}`;
  const folders = ['model', 'mtl', 'textures', 'html', 'thumbnail', ''];
  const foundPaths = new Set<string>();

  for (const sub of folders) {
    const prefix = sub ? `${rootPrefix}/${sub}` : rootPrefix;
    const { data } = await adminClient.storage
      .from(PROJECT_ASSETS_BUCKET)
      .list(prefix, { limit: 1000 });

    if (!data) continue;
    for (const entry of data) {
      // Storage directory entries usually lack id/metadata
      if (!entry.id) continue;
      foundPaths.add(`${prefix}/${entry.name}`);
    }
  }

  return Array.from(foundPaths);
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const isAdmin = url.searchParams.get('admin') === '1';

  if (isAdmin) {
    const authorized = await verifyAdminRequest(request);
    if (!authorized) {
      return NextResponse.json(
        { error: 'غير مصرح بالوصول إلى المخططات المخفية' },
        { status: 401 }
      );
    }
  }

  const adminClient = getSupabaseAdminClient();
  const publicClient = getSupabasePublicClient();
  const client = isAdmin ? adminClient : adminClient ?? publicClient;

  if (client) {
    try {
      let query = client
        .from('projects')
        .select('*')
        .order('sort_order', { ascending: true })
        .order('created_at', { ascending: true });

      if (!isAdmin) {
        query = query.eq('visible', true);
      }

      const { data, error } = await query;
      if (!error && Array.isArray(data)) {
        const projects = (data as ProjectRow[]).map(mapRowToProjectPlan);
        return NextResponse.json({
          projects,
          writable: true,
          source: 'supabase',
        });
      }
    } catch {
      // Fall through cleanly to local manifest if table isn't created yet
    }
  }

  const manifest = readDiskManifest();
  const filtered = isAdmin
    ? manifest.projects
    : manifest.projects.filter((p) => p.visible !== false);

  return NextResponse.json({
    projects: filtered.sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
    writable: isLocalDiskWritable(),
    source: 'disk',
  });
}

export async function POST(request: Request) {
  const authorized = await verifyAdminRequest(request);
  if (!authorized) {
    return NextResponse.json(
      { error: 'غير مصرح: كلمة مرور لوحة التحكم غير صحيحة' },
      { status: 401 }
    );
  }

  try {
    const contentType = request.headers.get('content-type') ?? '';
    let incomingProject: ProjectPlan;
    let objFileUpload: File | null = null;
    let mtlFileUpload: File | null = null;
    let htmlFileUpload: File | null = null;
    let thumbnailFileUpload: File | null = null;
    const textureUploads: File[] = [];

    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      const rawMeta = formData.get('metadata');
      if (typeof rawMeta !== 'string') {
        return NextResponse.json(
          { error: 'بيانات المخطط مفقودة' },
          { status: 400 }
        );
      }
      incomingProject = JSON.parse(rawMeta) as ProjectPlan;

      const objEntry = formData.get('objFile');
      const mtlEntry = formData.get('mtlFile');
      const htmlEntry = formData.get('htmlFile');
      const thumbEntry = formData.get('thumbnailFile');
      if (objEntry instanceof File && objEntry.size > 0) objFileUpload = objEntry;
      if (mtlEntry instanceof File && mtlEntry.size > 0) mtlFileUpload = mtlEntry;
      if (htmlEntry instanceof File && htmlEntry.size > 0) htmlFileUpload = htmlEntry;
      if (thumbEntry instanceof File && thumbEntry.size > 0) thumbnailFileUpload = thumbEntry;

      for (const entry of formData.getAll('textureFiles')) {
        if (entry instanceof File && entry.size > 0) {
          textureUploads.push(entry);
        }
      }
    } else {
      const body = (await request.json()) as { project?: ProjectPlan } | ProjectPlan;
      incomingProject =
        'project' in body && body.project
          ? body.project
          : (body as ProjectPlan);
    }

    if (!incomingProject || !incomingProject.id || !incomingProject.name) {
      return NextResponse.json(
        { error: 'معرف واسم المخطط مطلوبان للحفظ' },
        { status: 400 }
      );
    }

    const now = new Date().toISOString();
    const project: ProjectPlan = {
      ...incomingProject,
      floor: incomingProject.floor ?? '',
      description: incomingProject.description ?? '',
      thumbnail: incomingProject.thumbnail ?? '',
      viewerType: incomingProject.viewerType === 'html' ? 'html' : 'obj',
      apartments: Array.isArray(incomingProject.apartments)
        ? incomingProject.apartments
        : [],
      textureFiles: incomingProject.textureFiles
        ? { ...incomingProject.textureFiles }
        : undefined,
      order: typeof incomingProject.order === 'number' ? incomingProject.order : 0,
      visible: incomingProject.visible !== false,
      createdAt: incomingProject.createdAt || now,
      updatedAt: now,
    };

    const health = await checkSupabaseHealth();
    const adminClient = getSupabaseAdminClient();

    if (adminClient && health.configured && health.schemaReady && health.bucketReady) {
      const safeId = sanitizeStorageSegment(project.id);

      const uploadBufferToBucket = async (file: File, folder: string): Promise<string> => {
        const baseName =
          (file.name ?? 'asset.bin').replace(/\\/g, '/').split('/').pop() ?? 'asset.bin';
        const safeName = sanitizeStorageSegment(baseName) || 'asset.bin';
        const objectPath = `projects/${safeId}/${folder}/${safeName}`;
        const buffer = Buffer.from(await file.arrayBuffer());

        const { error: uploadErr } = await adminClient.storage
          .from(PROJECT_ASSETS_BUCKET)
          .upload(objectPath, buffer, {
            upsert: true,
            contentType: file.type || undefined,
          });

        if (uploadErr) {
          throw new Error(uploadErr.message);
        }

        const { data: pub } = adminClient.storage
          .from(PROJECT_ASSETS_BUCKET)
          .getPublicUrl(objectPath);
        return pub.publicUrl;
      };

      if (objFileUpload) {
        project.objFile = await uploadBufferToBucket(objFileUpload, 'model');
      }
      if (mtlFileUpload) {
        project.mtlFile = await uploadBufferToBucket(mtlFileUpload, 'mtl');
      }
      if (htmlFileUpload) {
        project.htmlFile = await uploadBufferToBucket(htmlFileUpload, 'html');
      }
      if (thumbnailFileUpload) {
        project.thumbnail = await uploadBufferToBucket(thumbnailFileUpload, 'thumbnail');
      }
      if (textureUploads.length > 0) {
        const texMap = { ...(project.textureFiles ?? {}) };
        for (const tex of textureUploads) {
          const texName = (tex.name ?? 'texture.jpg').replace(/\\/g, '/').split('/').pop() ?? tex.name;
          texMap[texName] = await uploadBufferToBucket(tex, 'textures');
        }
        project.textureFiles = texMap;
      }

      const rowPayload = mapProjectPlanToRow(project);
      const { data: savedRow, error: upsertErr } = await adminClient
        .from('projects')
        .upsert(rowPayload, { onConflict: 'id' })
        .select('*')
        .single();

      if (upsertErr || !savedRow) {
        return NextResponse.json(
          { error: upsertErr?.message ?? 'فشل حفظ المخطط في Supabase' },
          { status: 500 }
        );
      }

      return NextResponse.json({
        ok: true,
        persistedTo: 'supabase',
        project: mapRowToProjectPlan(savedRow as ProjectRow),
      });
    }

    if (isLocalDiskWritable()) {
      if (objFileUpload) {
        project.objFile = await saveDiskFile(project.id, objFileUpload, 'model');
      }
      if (mtlFileUpload) {
        project.mtlFile = await saveDiskFile(project.id, mtlFileUpload, 'mtl');
      }
      if (htmlFileUpload) {
        project.htmlFile = await saveDiskFile(project.id, htmlFileUpload, 'html');
      }
      if (thumbnailFileUpload) {
        project.thumbnail = await saveDiskFile(project.id, thumbnailFileUpload, 'thumbnail');
      }
      if (textureUploads.length > 0) {
        const texMap = { ...(project.textureFiles ?? {}) };
        for (const tex of textureUploads) {
          const texName = (tex.name ?? 'texture.jpg').replace(/\\/g, '/').split('/').pop() ?? tex.name;
          texMap[texName] = await saveDiskFile(project.id, tex, 'textures');
        }
        project.textureFiles = texMap;
      }

      const manifest = readDiskManifest();
      const idx = manifest.projects.findIndex((p) => p.id === project.id);
      if (idx >= 0) {
        manifest.projects[idx] = project;
      } else {
        manifest.projects.push(project);
      }
      writeDiskManifest(manifest.projects);

      return NextResponse.json({
        ok: true,
        persistedTo: 'disk',
        project,
      });
    }

    return NextResponse.json(
      {
        error: 'الخادم للقراءة فقط وقاعدة بيانات Supabase غير مكتملة التهيئة',
        code: 'READ_ONLY_STORAGE',
      },
      { status: 503 }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : 'حدث خطأ أثناء حفظ المخطط',
      },
      { status: 500 }
    );
  }
}

export async function PUT(request: Request) {
  const authorized = await verifyAdminRequest(request);
  if (!authorized) {
    return NextResponse.json(
      { error: 'غير مصرح بإعادة ترتيب المخططات' },
      { status: 401 }
    );
  }

  try {
    const body = (await request.json()) as {
      orderedIds?: string[];
      projects?: Array<{ id: string; order: number }>;
    };

    const orderEntries: Array<{ id: string; order: number }> = Array.isArray(
      body?.orderedIds
    )
      ? body.orderedIds.map((id, idx) => ({ id, order: idx }))
      : Array.isArray(body?.projects)
        ? body.projects
        : [];

    if (orderEntries.length === 0) {
      return NextResponse.json({ ok: true });
    }

    const health = await checkSupabaseHealth();
    const adminClient = getSupabaseAdminClient();

    if (adminClient && health.configured && health.schemaReady) {
      const now = new Date().toISOString();
      const results = await Promise.all(
        orderEntries.map((item) =>
          adminClient
            .from('projects')
            .update({ sort_order: item.order, updated_at: now })
            .eq('id', item.id)
        )
      );

      const failed = results.find((r) => r.error);
      if (failed?.error) {
        return NextResponse.json(
          { error: failed.error.message },
          { status: 500 }
        );
      }

      return NextResponse.json({ ok: true, persistedTo: 'supabase' });
    }

    if (isLocalDiskWritable()) {
      const orderMap = new Map(orderEntries.map((item) => [item.id, item.order]));
      const manifest = readDiskManifest();
      const updated = manifest.projects.map((p) =>
        orderMap.has(p.id)
          ? { ...p, order: orderMap.get(p.id)!, updatedAt: new Date().toISOString() }
          : p
      );
      writeDiskManifest(updated);
      return NextResponse.json({ ok: true, persistedTo: 'disk' });
    }

    return NextResponse.json(
      { error: 'الخادم للقراءة فقط', code: 'READ_ONLY_STORAGE' },
      { status: 503 }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : 'فشل تحديث ترتيب المخططات',
      },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  const authorized = await verifyAdminRequest(request);
  if (!authorized) {
    return NextResponse.json(
      { error: 'غير مصرح بحذف المخططات' },
      { status: 401 }
    );
  }

  try {
    const url = new URL(request.url);
    let projectId = url.searchParams.get('id')?.trim() ?? '';

    if (!projectId) {
      try {
        const body = (await request.json()) as { id?: string };
        projectId = typeof body?.id === 'string' ? body.id.trim() : '';
      } catch {
        // ignore missing body
      }
    }

    if (!projectId) {
      return NextResponse.json(
        { error: 'معرف المخطط مطلوب للحذف' },
        { status: 400 }
      );
    }

    const health = await checkSupabaseHealth();
    const adminClient = getSupabaseAdminClient();

    if (adminClient && health.configured && health.schemaReady) {
      const { data: existingRow } = await adminClient
        .from('projects')
        .select('*')
        .eq('id', projectId)
        .maybeSingle();

      const storagePaths = new Set<string>();
      if (existingRow) {
        const row = existingRow as ProjectRow;
        const candidates = [
          row.thumbnail,
          row.obj_file,
          row.mtl_file,
          row.html_file,
          ...Object.values(row.texture_files ?? {}),
        ];
        for (const item of candidates) {
          if (typeof item === 'string') {
            const p = extractStorageObjectPath(item);
            if (p) storagePaths.add(p);
          }
        }
      }

      if (health.bucketReady) {
        const listed = await listProjectBucketPaths(projectId);
        for (const p of listed) storagePaths.add(p);

        if (storagePaths.size > 0) {
          await adminClient.storage
            .from(PROJECT_ASSETS_BUCKET)
            .remove(Array.from(storagePaths));
        }
      }

      const { error: deleteErr } = await adminClient
        .from('projects')
        .delete()
        .eq('id', projectId);

      if (deleteErr) {
        return NextResponse.json(
          { error: deleteErr.message },
          { status: 500 }
        );
      }

      return NextResponse.json({ ok: true, persistedTo: 'supabase' });
    }

    if (isLocalDiskWritable()) {
      const manifest = readDiskManifest();
      const filtered = manifest.projects.filter((p) => p.id !== projectId);
      writeDiskManifest(filtered);

      const safeId = sanitizeDiskSegment(projectId);
      if (safeId) {
        const projectUploadDir = path.join(UPLOADS_DIR, safeId);
        if (fs.existsSync(projectUploadDir)) {
          fs.rmSync(projectUploadDir, { recursive: true, force: true });
        }
      }

      return NextResponse.json({ ok: true, persistedTo: 'disk' });
    }

    return NextResponse.json(
      { error: 'الخادم للقراءة فقط', code: 'READ_ONLY_STORAGE' },
      { status: 503 }
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : 'فشل حذف المخطط',
      },
      { status: 500 }
    );
  }
}
