import { NextRequest, NextResponse } from 'next/server';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ProjectPlan, ProjectsManifest } from '@/types/project';

const PROJECTS_JSON_PATH = path.join(process.cwd(), 'public', 'projects', 'projects.json');
const UPLOADS_ROOT = path.join(process.cwd(), 'public', 'projects', 'uploads');

function isReadOnlyDeployment(): boolean {
  return Boolean(process.env.VERCEL || process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME);
}

async function readManifest(): Promise<ProjectsManifest> {
  try {
    const raw = await fs.readFile(PROJECTS_JSON_PATH, 'utf8');
    return JSON.parse(raw) as ProjectsManifest;
  } catch {
    return {
      version: 1,
      updatedAt: new Date().toISOString(),
      projects: [],
    };
  }
}

async function writeManifest(manifest: ProjectsManifest): Promise<void> {
  await fs.mkdir(path.dirname(PROJECTS_JSON_PATH), { recursive: true });
  await fs.writeFile(PROJECTS_JSON_PATH, JSON.stringify(manifest, null, 2), 'utf8');
}

function sanitizeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_');
}

async function saveUploadedFile(projectDir: string, publicBase: string, file: File): Promise<string> {
  await fs.mkdir(projectDir, { recursive: true });
  const safeName = sanitizeFilename(file.name);
  const dest = path.join(projectDir, safeName);
  const buffer = Buffer.from(await file.arrayBuffer());
  await fs.writeFile(dest, buffer);
  return `${publicBase}/${safeName}`;
}

export async function GET() {
  const manifest = await readManifest();
  let writable = !isReadOnlyDeployment();

  if (writable) {
    try {
      await fs.access(path.dirname(PROJECTS_JSON_PATH), fs.constants.W_OK);
    } catch {
      writable = false;
    }
  }

  return NextResponse.json({
    writable,
    projects: manifest.projects,
    updatedAt: manifest.updatedAt,
  });
}

export async function POST(req: NextRequest) {
  if (isReadOnlyDeployment()) {
    return NextResponse.json({ persistedToDisk: false, readOnly: true });
  }

  try {
    const formData = await req.formData();
    const projectRaw = formData.get('project');
    if (typeof projectRaw !== 'string') {
      return NextResponse.json({ error: 'Invalid project payload' }, { status: 400 });
    }

    const project = JSON.parse(projectRaw) as ProjectPlan;
    const safeId = sanitizeFilename(project.id);
    const projectDir = path.join(UPLOADS_ROOT, safeId);
    const publicBase = `/projects/uploads/${safeId}`;

    const objFile = formData.get('objFile');
    if (objFile instanceof File) {
      project.objFile = await saveUploadedFile(projectDir, publicBase, objFile);
    }

    const mtlFile = formData.get('mtlFile');
    if (mtlFile instanceof File) {
      project.mtlFile = await saveUploadedFile(projectDir, publicBase, mtlFile);
    }

    const htmlFile = formData.get('htmlFile');
    if (htmlFile instanceof File) {
      project.htmlFile = await saveUploadedFile(projectDir, publicBase, htmlFile);
    }

    const thumbnailFile = formData.get('thumbnailFile');
    if (thumbnailFile instanceof File) {
      project.thumbnail = await saveUploadedFile(projectDir, publicBase, thumbnailFile);
    }

    const textureEntries = formData.getAll('textures');
    if (textureEntries.length > 0) {
      const texMap: Record<string, string> = { ...(project.textureFiles ?? {}) };
      for (const entry of textureEntries) {
        if (entry instanceof File) {
          const publicUrl = await saveUploadedFile(projectDir, publicBase, entry);
          texMap[entry.name] = publicUrl;
        }
      }
      project.textureFiles = texMap;
    }

    const now = new Date().toISOString();
    project.updatedAt = now;
    if (!project.createdAt) project.createdAt = now;

    const manifest = await readManifest();
    const idx = manifest.projects.findIndex((p) => p.id === project.id);
    if (idx >= 0) {
      manifest.projects[idx] = project;
    } else {
      project.order = manifest.projects.length;
      manifest.projects.push(project);
    }
    manifest.projects.sort((a, b) => a.order - b.order);
    manifest.projects = manifest.projects.map((p, i) => ({ ...p, order: i }));
    manifest.updatedAt = now;

    await writeManifest(manifest);

    return NextResponse.json({
      persistedToDisk: true,
      project,
      projects: manifest.projects,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Write failed';
    return NextResponse.json({ persistedToDisk: false, readOnly: true, message });
  }
}

export async function PUT(req: NextRequest) {
  if (isReadOnlyDeployment()) {
    return NextResponse.json({ persistedToDisk: false, readOnly: true });
  }

  try {
    const body = (await req.json()) as { orderIds?: string[] };
    if (!Array.isArray(body.orderIds)) {
      return NextResponse.json({ error: 'Missing orderIds' }, { status: 400 });
    }

    const manifest = await readManifest();
    const rank = new Map(body.orderIds.map((id, i) => [id, i]));
    manifest.projects.sort((a, b) => {
      const ra = rank.has(a.id) ? rank.get(a.id)! : 9999 + a.order;
      const rb = rank.has(b.id) ? rank.get(b.id)! : 9999 + b.order;
      return ra - rb;
    });
    manifest.projects = manifest.projects.map((p, i) => ({ ...p, order: i }));
    manifest.updatedAt = new Date().toISOString();

    await writeManifest(manifest);

    return NextResponse.json({ persistedToDisk: true, projects: manifest.projects });
  } catch {
    return NextResponse.json({ persistedToDisk: false, readOnly: true });
  }
}

export async function DELETE(req: NextRequest) {
  if (isReadOnlyDeployment()) {
    return NextResponse.json({ persistedToDisk: false, readOnly: true });
  }

  try {
    const id = req.nextUrl.searchParams.get('id');
    if (!id) {
      return NextResponse.json({ error: 'Missing project id' }, { status: 400 });
    }

    const manifest = await readManifest();
    manifest.projects = manifest.projects
      .filter((p) => p.id !== id)
      .map((p, i) => ({ ...p, order: i }));
    manifest.updatedAt = new Date().toISOString();

    await writeManifest(manifest);

    const projectDir = path.join(UPLOADS_ROOT, sanitizeFilename(id));
    await fs.rm(projectDir, { recursive: true, force: true }).catch(() => {});

    return NextResponse.json({ persistedToDisk: true, projects: manifest.projects });
  } catch {
    return NextResponse.json({ persistedToDisk: false, readOnly: true });
  }
}
