import { NextResponse } from 'next/server';
import {
  PROJECT_ASSETS_BUCKET,
  sanitizeStorageSegment,
} from '@/lib/supabase';
import {
  getSupabaseAdminClient,
  verifyAdminRequest,
} from '@/lib/supabaseServer';

export const dynamic = 'force-dynamic';

interface UploadFileDescriptor {
  key: string;
  folder: 'model' | 'mtl' | 'textures' | 'html' | 'thumbnail';
  filename: string;
  contentType?: string;
}

export async function POST(request: Request) {
  const authorized = await verifyAdminRequest(request);
  if (!authorized) {
    return NextResponse.json(
      { error: 'غير مصرح: كلمة مرور لوحة التحكم مطلوبة' },
      { status: 401 }
    );
  }

  const adminClient = getSupabaseAdminClient();
  if (!adminClient) {
    return NextResponse.json(
      {
        error: 'Supabase غير مهيأ على الخادم (مفتاح SUPABASE_SECRET_KEY غير مضبوط)',
        code: 'SUPABASE_NOT_CONFIGURED',
      },
      { status: 503 }
    );
  }

  try {
    const body = (await request.json()) as {
      projectId?: string;
      files?: UploadFileDescriptor[];
    };

    const rawProjectId =
      typeof body?.projectId === 'string' ? body.projectId.trim() : '';
    const safeProjectId = sanitizeStorageSegment(rawProjectId);

    if (!safeProjectId) {
      return NextResponse.json(
        { error: 'معرف المشروع مطلوب لإنشاء روابط الرفع' },
        { status: 400 }
      );
    }

    const files = Array.isArray(body?.files) ? body.files : [];
    if (files.length === 0) {
      return NextResponse.json({ uploads: [] });
    }

    const allowedFolders = new Set([
      'model',
      'mtl',
      'textures',
      'html',
      'thumbnail',
    ]);

    const uploads = await Promise.all(
      files.map(async (item) => {
        const folder = allowedFolders.has(item.folder) ? item.folder : 'model';
        const safeFilename =
          sanitizeStorageSegment(pathBaseName(item.filename)) || 'asset.bin';
        const objectPath = `projects/${safeProjectId}/${folder}/${safeFilename}`;

        const { data, error } = await adminClient.storage
          .from(PROJECT_ASSETS_BUCKET)
          .createSignedUploadUrl(objectPath, { upsert: true });

        if (error || !data) {
          throw new Error(
            error?.message ?? `تعذر إنشاء رابط رفع للملف ${item.filename}`
          );
        }

        const { data: pub } = adminClient.storage
          .from(PROJECT_ASSETS_BUCKET)
          .getPublicUrl(objectPath);

        return {
          key: item.key,
          path: data.path,
          token: data.token,
          signedUrl: data.signedUrl,
          publicUrl: pub.publicUrl,
        };
      })
    );

    return NextResponse.json({ uploads });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : 'فشل إنشاء روابط الرفع السحابية',
      },
      { status: 500 }
    );
  }
}

function pathBaseName(filename: string): string {
  const normalized = (filename ?? '').replace(/\\/g, '/');
  return normalized.split('/').pop() ?? '';
}
