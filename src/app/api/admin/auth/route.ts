import fs from 'fs';
import path from 'path';
import { NextResponse } from 'next/server';
import { isSupabasePublicConfigured } from '@/lib/supabase';
import {
  checkSupabaseHealth,
  updateAdminPasswordInSupabase,
  verifyAdminPassword,
  verifyAdminRequest,
} from '@/lib/supabaseServer';

export const dynamic = 'force-dynamic';

function checkLocalDiskWritable(): boolean {
  try {
    const dir = path.join(process.cwd(), 'public', 'projects');
    fs.mkdirSync(dir, { recursive: true });
    const testFile = path.join(dir, `.write_probe_${Date.now()}`);
    fs.writeFileSync(testFile, 'ok');
    fs.unlinkSync(testFile);
    return true;
  } catch {
    return false;
  }
}

export async function GET(request: Request) {
  const [supabaseHealth, authorized] = await Promise.all([
    checkSupabaseHealth(),
    request.headers.get('x-admin-password')
      ? verifyAdminRequest(request)
      : Promise.resolve(false),
  ]);

  const diskWritable = checkLocalDiskWritable();
  const supabaseReady =
    supabaseHealth.configured &&
    supabaseHealth.schemaReady &&
    supabaseHealth.bucketReady;

  const storageMode: 'supabase' | 'disk' | 'browser' = supabaseReady
    ? 'supabase'
    : diskWritable
      ? 'disk'
      : 'browser';

  return NextResponse.json({
    storageMode,
    writable: supabaseReady || diskWritable,
    diskWritable,
    supabasePublicConfigured: isSupabasePublicConfigured(),
    supabase: supabaseHealth,
    authorized,
  });
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { password?: string };
    const password = typeof body?.password === 'string' ? body.password : '';
    const result = await verifyAdminPassword(password);

    if (!result.ok) {
      return NextResponse.json(
        { ok: false, error: 'كلمة المرور غير صحيحة' },
        { status: 401 }
      );
    }

    return NextResponse.json({
      ok: true,
      source: result.source,
    });
  } catch {
    return NextResponse.json(
      { ok: false, error: 'طلب غير صالح' },
      { status: 400 }
    );
  }
}

export async function PUT(request: Request) {
  try {
    const body = (await request.json()) as {
      currentPassword?: string;
      newPassword?: string;
    };

    const currentPassword =
      typeof body?.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword =
      typeof body?.newPassword === 'string' ? body.newPassword : '';

    const verified = await verifyAdminPassword(currentPassword);
    if (!verified.ok) {
      return NextResponse.json(
        { ok: false, error: 'كلمة المرور الحالية غير صحيحة' },
        { status: 401 }
      );
    }

    const updated = await updateAdminPasswordInSupabase(newPassword);
    if (!updated.ok) {
      return NextResponse.json(
        { ok: false, error: updated.error ?? 'تعذر تحديث كلمة المرور' },
        { status: 503 }
      );
    }

    return NextResponse.json({ ok: true, mode: 'supabase' });
  } catch {
    return NextResponse.json(
      { ok: false, error: 'تعذر معالجة طلب تغيير كلمة المرور' },
      { status: 400 }
    );
  }
}
