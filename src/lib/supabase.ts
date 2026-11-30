import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { ApartmentUnit, PlanViewerType, ProjectPlan } from '@/types/project';

export const PROJECT_ASSETS_BUCKET = 'project-assets';

export interface ProjectRow {
  id: string;
  name: string;
  floor: string;
  description: string;
  thumbnail: string;
  viewer_type: PlanViewerType;
  obj_file: string | null;
  mtl_file: string | null;
  texture_files: Record<string, string> | null;
  html_file: string | null;
  apartments: ApartmentUnit[] | null;
  sort_order: number;
  visible: boolean;
  created_at: string;
  updated_at: string;
}

let cachedPublicClient: SupabaseClient | null | undefined;

function cleanEnvValue(raw?: string): string {
  return (raw ?? '')
    .trim()
    .replace(/^["']|["']$/g, '')
    .trim();
}

export function getSupabaseUrl(): string {
  return cleanEnvValue(process.env.NEXT_PUBLIC_SUPABASE_URL);
}

export function getSupabasePublishableKey(): string {
  return cleanEnvValue(
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );
}

export function isSupabasePublicConfigured(): boolean {
  return Boolean(getSupabaseUrl() && getSupabasePublishableKey());
}

export function getSupabasePublicClient(): SupabaseClient | null {
  if (!isSupabasePublicConfigured()) return null;
  if (cachedPublicClient) return cachedPublicClient;

  cachedPublicClient = createClient(getSupabaseUrl(), getSupabasePublishableKey(), {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

  return cachedPublicClient;
}

export function sanitizeStorageSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, '_');
}

export function buildStoragePublicUrl(objectPath: string): string | null {
  const client = getSupabasePublicClient();
  if (client) {
    const { data } = client.storage.from(PROJECT_ASSETS_BUCKET).getPublicUrl(objectPath);
    if (data?.publicUrl) return data.publicUrl;
  }

  const base = getSupabaseUrl().replace(/\/+$/, '');
  if (!base) return null;
  const cleanPath = objectPath.replace(/^\/+/, '');
  return `${base}/storage/v1/object/public/${PROJECT_ASSETS_BUCKET}/${cleanPath}`;
}

export function mapRowToProjectPlan(row: ProjectRow): ProjectPlan {
  return {
    id: row.id,
    name: row.name,
    floor: row.floor ?? '',
    description: row.description ?? '',
    thumbnail: row.thumbnail ?? '',
    viewerType: row.viewer_type === 'html' ? 'html' : 'obj',
    objFile: row.obj_file ?? undefined,
    mtlFile: row.mtl_file ?? undefined,
    textureFiles:
      row.texture_files && typeof row.texture_files === 'object'
        ? row.texture_files
        : undefined,
    htmlFile: row.html_file ?? undefined,
    apartments: Array.isArray(row.apartments) ? row.apartments : [],
    order: typeof row.sort_order === 'number' ? row.sort_order : 0,
    visible: row.visible !== false,
    createdAt: row.created_at ?? new Date().toISOString(),
    updatedAt: row.updated_at ?? new Date().toISOString(),
  };
}

export function mapProjectPlanToRow(project: ProjectPlan): Omit<ProjectRow, 'created_at' | 'updated_at'> & {
  created_at?: string;
  updated_at: string;
} {
  return {
    id: project.id,
    name: project.name,
    floor: project.floor ?? '',
    description: project.description ?? '',
    thumbnail: project.thumbnail ?? '',
    viewer_type: project.viewerType === 'html' ? 'html' : 'obj',
    obj_file: project.objFile ?? null,
    mtl_file: project.mtlFile ?? null,
    texture_files: project.textureFiles ?? {},
    html_file: project.htmlFile ?? null,
    apartments: Array.isArray(project.apartments) ? project.apartments : [],
    sort_order: typeof project.order === 'number' ? project.order : 0,
    visible: project.visible !== false,
    created_at: project.createdAt || undefined,
    updated_at: project.updatedAt || new Date().toISOString(),
  };
}
