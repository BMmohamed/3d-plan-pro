import crypto from 'crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  PROJECT_ASSETS_BUCKET,
  getSupabaseUrl,
} from '@/lib/supabase';

const ADMIN_PASSWORD_SETTING_KEY = 'admin_password_hash';

let cachedAdminClient: SupabaseClient | null | undefined;

function cleanEnvValue(raw?: string): string {
  return (raw ?? '')
    .trim()
    .replace(/^["']|["']$/g, '')
    .trim();
}

export function getSupabaseSecretKey(): string {
  return cleanEnvValue(
    process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY
  );
}

export function isSupabaseAdminConfigured(): boolean {
  return Boolean(getSupabaseUrl() && getSupabaseSecretKey());
}

export function getSupabaseAdminClient(): SupabaseClient | null {
  if (typeof window !== 'undefined') return null;
  if (!isSupabaseAdminConfigured()) return null;
  if (cachedAdminClient) return cachedAdminClient;

  cachedAdminClient = createClient(getSupabaseUrl(), getSupabaseSecretKey(), {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

  return cachedAdminClient;
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPasswordValue(candidate: string, storedValue: string): boolean {
  if (storedValue.startsWith('scrypt$')) {
    const parts = storedValue.split('$');
    if (parts.length !== 3) return false;
    const [, salt, expectedHex] = parts;
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    const actualBuf = crypto.scryptSync(candidate, salt, 64);
    if (expectedBuf.length !== actualBuf.length) return false;
    return crypto.timingSafeEqual(expectedBuf, actualBuf);
  }

  const candidateBuf = Buffer.from(candidate, 'utf8');
  const storedBuf = Buffer.from(storedValue, 'utf8');
  if (candidateBuf.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(candidateBuf, storedBuf);
}

export async function verifyAdminPassword(candidate: string): Promise<{
  ok: boolean;
  source: 'supabase' | 'env' | 'default';
}> {
  const trimmedCandidate = candidate ?? '';
  if (!trimmedCandidate) {
    return { ok: false, source: 'default' };
  }

  const adminClient = getSupabaseAdminClient();
  if (adminClient) {
    try {
      const { data, error } = await adminClient
        .from('app_settings')
        .select('value')
        .eq('key', ADMIN_PASSWORD_SETTING_KEY)
        .maybeSingle();

      if (!error && data && typeof data.value === 'string' && data.value.length > 0) {
        return {
          ok: verifyPasswordValue(trimmedCandidate, data.value),
          source: 'supabase',
        };
      }
    } catch {
      // Fall back cleanly if app_settings table is not yet created
    }
  }

  const envPassword = (process.env.ADMIN_PASSWORD ?? '').trim();
  if (envPassword) {
    return {
      ok: verifyPasswordValue(trimmedCandidate, envPassword),
      source: 'env',
    };
  }

  return {
    ok: verifyPasswordValue(trimmedCandidate, '1234'),
    source: 'default',
  };
}

export async function verifyAdminRequest(request: Request): Promise<boolean> {
  const headerPassword = request.headers.get('x-admin-password') ?? '';
  const result = await verifyAdminPassword(headerPassword);
  return result.ok;
}

export async function updateAdminPasswordInSupabase(newPassword: string): Promise<{
  ok: boolean;
  error?: string;
}> {
  if (!newPassword || newPassword.trim().length < 4) {
    return { ok: false, error: 'كلمة المرور يجب أن تكون 4 أحرف على الأقل' };
  }

  const adminClient = getSupabaseAdminClient();
  if (!adminClient) {
    return {
      ok: false,
      error: 'مفتاح SUPABASE_SECRET_KEY غير مضبوط على الخادم لتحديث كلمة المرور سحابياً',
    };
  }

  try {
    const hashed = hashPassword(newPassword);
    const { error } = await adminClient.from('app_settings').upsert(
      {
        key: ADMIN_PASSWORD_SETTING_KEY,
        value: hashed,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'key' }
    );

    if (error) {
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'فشل تحديث كلمة المرور في قاعدة البيانات',
    };
  }
}

export interface SupabaseHealthStatus {
  configured: boolean;
  urlConfigured: boolean;
  publishableConfigured: boolean;
  secretConfigured: boolean;
  schemaReady: boolean;
  bucketReady: boolean;
  adminPrivilegeOk: boolean;
  error?: string;
}

export async function checkSupabaseHealth(): Promise<SupabaseHealthStatus> {
  const url = getSupabaseUrl();
  const secretKey = getSupabaseSecretKey();
  const publishableConfigured = Boolean(
    cleanEnvValue(
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    )
  );
  const urlConfigured = Boolean(url);
  const secretConfigured = Boolean(secretKey);

  if (secretKey.startsWith('sb_publishable_')) {
    return {
      configured: false,
      urlConfigured,
      publishableConfigured,
      secretConfigured: false,
      schemaReady: false,
      bucketReady: false,
      adminPrivilegeOk: false,
      error:
        'المفتاح الموضوع في SUPABASE_SECRET_KEY يبدأ بـ sb_publishable_ وهذا مفتاح عام! الصق Secret Key (يبدأ بـ sb_secret_ أو service_role).',
    };
  }

  const adminClient = getSupabaseAdminClient();
  if (!adminClient) {
    return {
      configured: false,
      urlConfigured,
      publishableConfigured,
      secretConfigured,
      schemaReady: false,
      bucketReady: false,
      adminPrivilegeOk: false,
    };
  }

  let schemaReady = false;
  let bucketReady = false;
  let adminPrivilegeOk = false;
  let errorMsg: string | undefined;

  try {
    const { error: tableErr } = await adminClient
      .from('projects')
      .select('id')
      .limit(1);

    if (!tableErr) {
      schemaReady = true;
    } else {
      errorMsg = tableErr.message;
    }

    const { error: privErr } = await adminClient
      .from('app_settings')
      .select('key')
      .limit(1);

    if (!privErr) {
      adminPrivilegeOk = true;
    } else if (!errorMsg) {
      errorMsg =
        'المفتاح الموضوع في SUPABASE_SECRET_KEY لا يملك صلاحية الإدارة (تأكد أنه Secret Key / service_role وليس anon key).';
    }

    const { data: bucketData, error: bucketErr } = await adminClient.storage.getBucket(
      PROJECT_ASSETS_BUCKET
    );

    if (!bucketErr && bucketData) {
      bucketReady = true;
    } else if (bucketErr && !errorMsg) {
      errorMsg = bucketErr.message;
    }
  } catch (err) {
    errorMsg = err instanceof Error ? err.message : 'تعذر الاتصال بـ Supabase';
  }

  return {
    configured: true,
    urlConfigured,
    publishableConfigured,
    secretConfigured,
    schemaReady: schemaReady && adminPrivilegeOk,
    bucketReady,
    adminPrivilegeOk,
    error: errorMsg,
  };
}

export function extractStorageObjectPath(publicUrl: string): string | null {
  if (!publicUrl || !/^https?:\/\//i.test(publicUrl)) return null;
  const marker = `/storage/v1/object/public/${PROJECT_ASSETS_BUCKET}/`;
  const idx = publicUrl.indexOf(marker);
  if (idx === -1) return null;
  const raw = publicUrl.slice(idx + marker.length).split('?')[0];
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}
