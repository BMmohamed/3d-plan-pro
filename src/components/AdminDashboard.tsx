'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowDown,
  ArrowUp,
  Box,
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileCode2,
  FolderUp,
  HardDrive,
  KeyRound,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { ApartmentStatus, ApartmentUnit, PlanViewerType, ProjectPlan } from '@/types/project';
import {
  changeAdminPassword,
  checkBackendStorageStatus,
  clearSessionAdminPassword,
  deleteProject,
  downloadProjectsJson,
  loadAllProjects,
  reorderProjects,
  resetBrowserOverrides,
  saveProject,
  verifyAdminLogin,
  type BackendStorageStatus,
} from '@/lib/projectsStore';
import {
  extractFilesFromDataTransfer,
  extractMtlTextures,
  extractObjGroups,
  formatApartmentArabicLabel,
  parseApartmentsInput,
  parseFolderOrFiles,
} from '@/lib/fileParser';
import { ResolvedImage } from '@/components/ResolvedImage';
import { useTheme } from '@/components/ThemeProvider';

const PRESET_THUMBNAILS = [
  { label: 'تصميم 1 (أزرق/أخضر)', value: '/projects/thumbnails/palm-tower-a.svg' },
  { label: 'تصميم 2 (حدائق)', value: '/projects/thumbnails/yasmin-garden.svg' },
  { label: 'تصميم 3 (بنتهاوس)', value: '/projects/thumbnails/oasis-penthouse.svg' },
  { label: 'تصميم 4 (فيلا تفاعلية)', value: '/projects/thumbnails/horizon-villa.svg' },
];

const SESSION_AUTH_KEY = 'arch3d_admin_session_authed_v1';

interface FormState {
  id: string;
  name: string;
  floor: string;
  description: string;
  thumbnail: string;
  viewerType: PlanViewerType;
  objFile: string;
  mtlFile: string;
  htmlFile: string;
  visible: boolean;
  apartments: ApartmentUnit[];
}

function createEmptyForm(): FormState {
  return {
    id: '',
    name: '',
    floor: 'الدور الأول المتكرر',
    description: '',
    thumbnail: '/projects/thumbnails/palm-tower-a.svg',
    viewerType: 'obj',
    objFile: '',
    mtlFile: '',
    htmlFile: '',
    visible: true,
    apartments: [
      { id: 'apt1', label: 'شقة 1', netArea: '', areaWithWajiba: '', area: '', rooms: '', status: 'available', floorPrices: [] },
      { id: 'apt1d', label: 'شقة 1 - دوبلكس', netArea: '', areaWithWajiba: '', area: '', rooms: '', status: 'available', floorPrices: [] },
      { id: 'apt2', label: 'شقة 2', netArea: '', areaWithWajiba: '', area: '', rooms: '', status: 'available', floorPrices: [] },
      { id: 'apt2d', label: 'شقة 2 - دوبلكس', netArea: '', areaWithWajiba: '', area: '', rooms: '', status: 'available', floorPrices: [] },
      { id: 'apt3', label: 'شقة 3', netArea: '', areaWithWajiba: '', area: '', rooms: '', status: 'available', floorPrices: [] },
      { id: 'apt4', label: 'شقة 4', netArea: '', areaWithWajiba: '', area: '', rooms: '', status: 'available', floorPrices: [] },
    ],
  };
}

function slugifyId(name: string): string {
  const ascii = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (ascii.length >= 3) return `${ascii}-${Date.now().toString(36).slice(-4)}`;
  return `plan-${Date.now().toString(36)}`;
}

export function AdminDashboard() {
  const { theme, toggleTheme } = useTheme();

  // Auth gate state
  const [authed, setAuthed] = useState(false);
  const [authChecking, setAuthChecking] = useState(true);
  const [passwordInput, setPasswordInput] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [authError, setAuthError] = useState('');

  // Projects state
  const [projects, setProjects] = useState<ProjectPlan[]>([]);
  const [diskWritable, setDiskWritable] = useState(false);
  const [backendStatus, setBackendStatus] = useState<BackendStorageStatus | null>(null);
  const [hasOverrides, setHasOverrides] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'info' | 'error'; text: string } | null>(
    null
  );

  // Editor form state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(createEmptyForm);
  const [quickAptsText, setQuickAptsText] = useState('apt1, apt1d, apt2, apt2d, apt3, apt4');
  const [detectedObjGroups, setDetectedObjGroups] = useState<string[]>([]);
  const [expectedMtlTextures, setExpectedMtlTextures] = useState<string[]>([]);

  // Pending uploaded File blobs
  const [objFileBlob, setObjFileBlob] = useState<File | undefined>();
  const [mtlFileBlob, setMtlFileBlob] = useState<File | undefined>();
  const [htmlFileBlob, setHtmlFileBlob] = useState<File | undefined>();
  const [thumbnailFileBlob, setThumbnailFileBlob] = useState<File | undefined>();
  const [textureBlobs, setTextureBlobs] = useState<File[]>([]);
  const [thumbnailPreviewUrl, setThumbnailPreviewUrl] = useState<string | null>(null);

  // Password change modal/panel
  const [showPassSettings, setShowPassSettings] = useState(false);
  const [currPassInput, setCurrPassInput] = useState('');
  const [newPassInput, setNewPassInput] = useState('');
  const [confirmPassInput, setConfirmPassInput] = useState('');

  // Delete confirmation
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const formRef = useRef<HTMLDivElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const showToast = useCallback((type: 'success' | 'info' | 'error', text: string) => {
    setToast({ type, text });
    window.setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  }, []);

  const refreshData = useCallback(async () => {
    setLoading(true);
    const [loaded, status] = await Promise.all([
      loadAllProjects({ includeHidden: true }),
      checkBackendStorageStatus(),
    ]);
    if (status.supabase.configured && status.supabase.schemaReady && status.authorized === false) {
      clearSessionAdminPassword();
      try {
        window.sessionStorage.removeItem(SESSION_AUTH_KEY);
      } catch {
        // Ignore
      }
      setAuthed(false);
      setLoading(false);
      return;
    }
    setProjects(loaded.projects);
    setHasOverrides(loaded.hasBrowserOverrides);
    setBackendStatus(status);
    setDiskWritable(status.writable);
    setLoading(false);
  }, []);

  useEffect(() => {
    try {
      const ok = window.sessionStorage.getItem(SESSION_AUTH_KEY) === '1';
      setAuthed(ok);
    } catch {
      setAuthed(false);
    }
    setAuthChecking(false);
  }, []);

  useEffect(() => {
    if (authed) {
      refreshData();
    }
  }, [authed, refreshData]);

  useEffect(() => {
    if (!thumbnailFileBlob) {
      setThumbnailPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(thumbnailFileBlob);
    setThumbnailPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [thumbnailFileBlob]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    const result = await verifyAdminLogin(passwordInput);
    if (result.ok) {
      setAuthed(true);
      setAuthError('');
      setPasswordInput('');
      try {
        window.sessionStorage.setItem(SESSION_AUTH_KEY, '1');
      } catch {
        // Ignore
      }
    } else {
      setAuthError(result.error || 'كلمة المرور غير صحيحة. يرجى المحاولة مجدداً.');
    }
  };

  const handleLogout = () => {
    setAuthed(false);
    clearSessionAdminPassword();
    try {
      window.sessionStorage.removeItem(SESSION_AUTH_KEY);
    } catch {
      // Ignore
    }
  };

  const resetForm = () => {
    setEditingId(null);
    const empty = createEmptyForm();
    setForm(empty);
    setQuickAptsText(empty.apartments.map((a) => a.id).join(', '));
    setObjFileBlob(undefined);
    setMtlFileBlob(undefined);
    setHtmlFileBlob(undefined);
    setThumbnailFileBlob(undefined);
    setTextureBlobs([]);
    setDetectedObjGroups([]);
    setExpectedMtlTextures([]);
  };

  const handleFolderOrFilesPicked = async (files: FileList | File[] | null) => {
    if (!files || files.length === 0) return;
    const parsed = await parseFolderOrFiles(files);

    if (parsed.suggestedType) {
      setForm((prev) => ({
        ...prev,
        viewerType: parsed.suggestedType!,
        name: prev.name || parsed.suggestedName,
      }));
    }

    if (parsed.objFile) {
      setObjFileBlob(parsed.objFile);
      setForm((prev) => ({ ...prev, objFile: parsed.objFile!.name }));
    }
    if (parsed.mtlFile) {
      setMtlFileBlob(parsed.mtlFile);
      setForm((prev) => ({ ...prev, mtlFile: parsed.mtlFile!.name }));
    }
    if (parsed.htmlFile) {
      setHtmlFileBlob(parsed.htmlFile);
      setForm((prev) => ({ ...prev, htmlFile: parsed.htmlFile!.name }));
    }
    if (parsed.thumbnailFile) {
      setThumbnailFileBlob(parsed.thumbnailFile);
    }
    if (parsed.textureFiles.length > 0) {
      setTextureBlobs(parsed.textureFiles);
    }

    setDetectedObjGroups(parsed.detectedGroups);
    setExpectedMtlTextures(parsed.expectedTextures);

    const summary: string[] = [];
    if (parsed.objFile) summary.push(`OBJ (${parsed.objFile.name})`);
    if (parsed.mtlFile) summary.push(`MTL (${parsed.mtlFile.name})`);
    if (parsed.htmlFile) summary.push(`HTML (${parsed.htmlFile.name})`);
    if (parsed.thumbnailFile) summary.push(`صورة الغلاف`);
    if (parsed.textureFiles.length > 0) summary.push(`${parsed.textureFiles.length} خامات`);

    if (summary.length > 0) {
      showToast('info', `تم استيراد: ${summary.join(' • ')}`);
    } else {
      showToast('error', 'لم يتم العثور على ملفات OBJ/MTL أو HTML صالحة داخل التحديد.');
    }
  };

  const handleSingleObjPick = async (file?: File) => {
    if (!file) return;
    setObjFileBlob(file);
    setForm((prev) => ({ ...prev, viewerType: 'obj', objFile: file.name }));
    const groups = await extractObjGroups(file);
    setDetectedObjGroups(groups);
  };

  const handleSingleMtlPick = async (file?: File) => {
    if (!file) return;
    setMtlFileBlob(file);
    setForm((prev) => ({ ...prev, mtlFile: file.name }));
    const needed = await extractMtlTextures(file);
    setExpectedMtlTextures(needed);
  };

  const handleTexturesPicked = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const list = Array.from(files);
    setTextureBlobs((prev) => {
      const map = new Map(prev.map((f) => [f.name.toLowerCase(), f]));
      for (const f of list) map.set(f.name.toLowerCase(), f);
      return Array.from(map.values());
    });
    showToast('info', `تم إرفاق ${list.length} من ملفات الخامات بنجاح.`);
  };

  const applyDetectedGroups = () => {
    if (detectedObjGroups.length === 0) return;
    const joined = detectedObjGroups.join(', ');
    setQuickAptsText(joined);
    setForm((prev) => ({
      ...prev,
      apartments: parseApartmentsInput(joined, prev.apartments),
    }));
    showToast('success', `تم تطبيق ${detectedObjGroups.length} شقق مكتشفة من ملف OBJ.`);
  };

  const handleApplyQuickApartments = () => {
    const parsed = parseApartmentsInput(quickAptsText, form.apartments);
    setForm((prev) => ({ ...prev, apartments: parsed }));
  };

  const handleAddApartmentRow = () => {
    const nextNum = form.apartments.length + 1;
    const newUnit: ApartmentUnit = {
      id: `apt${nextNum}`,
      label: `شقة ${nextNum}`,
      netArea: '',
      areaWithWajiba: '',
      area: '',
      rooms: '',
      status: 'available',
      floorPrices: [],
    };
    const next = [...form.apartments, newUnit];
    setForm((prev) => ({ ...prev, apartments: next }));
    setQuickAptsText(next.map((a) => a.id).join(', '));
  };

  const updateApartmentRow = (idx: number, patch: Partial<ApartmentUnit>) => {
    setForm((prev) => {
      const next = prev.apartments.map((item, i) => (i === idx ? { ...item, ...patch } : item));
      return { ...prev, apartments: next };
    });
  };

  const addFloorPriceRow = (aptIdx: number) => {
    setForm((prev) => {
      const next = prev.apartments.map((item, i) => {
        if (i !== aptIdx) return item;
        const currentPrices = item.floorPrices ? [...item.floorPrices] : [];
        currentPrices.push({ floor: '', price: '', status: 'available' });
        return { ...item, floorPrices: currentPrices };
      });
      return { ...prev, apartments: next };
    });
  };

  const updateFloorPriceRow = (
    aptIdx: number,
    priceIdx: number,
    patch: { floor?: string; price?: string; status?: ApartmentStatus }
  ) => {
    setForm((prev) => {
      const next = prev.apartments.map((item, i) => {
        if (i !== aptIdx) return item;
        const updated = (item.floorPrices ?? []).map((fp, pi) =>
          pi === priceIdx ? { ...fp, ...patch } : fp
        );
        return { ...item, floorPrices: updated };
      });
      return { ...prev, apartments: next };
    });
  };

  const removeFloorPriceRow = (aptIdx: number, priceIdx: number) => {
    setForm((prev) => {
      const next = prev.apartments.map((item, i) => {
        if (i !== aptIdx) return item;
        const filtered = (item.floorPrices ?? []).filter((_, pi) => pi !== priceIdx);
        return { ...item, floorPrices: filtered };
      });
      return { ...prev, apartments: next };
    });
  };

  const removeApartmentRow = (idx: number) => {
    setForm((prev) => {
      const next = prev.apartments.filter((_, i) => i !== idx);
      setQuickAptsText(next.map((a) => a.id).join(', '));
      return { ...prev, apartments: next };
    });
  };

  const handleEditPlan = (plan: ProjectPlan) => {
    setEditingId(plan.id);
    setForm({
      id: plan.id,
      name: plan.name,
      floor: plan.floor,
      description: plan.description,
      thumbnail: plan.thumbnail,
      viewerType: plan.viewerType,
      objFile: plan.objFile ?? '',
      mtlFile: plan.mtlFile ?? '',
      htmlFile: plan.htmlFile ?? '',
      visible: plan.visible,
      apartments: plan.apartments.map((a) => ({
        ...a,
        netArea: a.netArea ?? '',
        areaWithWajiba: a.areaWithWajiba ?? a.area ?? '',
        floorPrices: a.floorPrices
          ? a.floorPrices.map((fp) => ({
              ...fp,
              status: fp.status ?? 'available',
            }))
          : [],
      })),
    });
    setQuickAptsText(plan.apartments.map((a) => a.id).join(', '));
    setObjFileBlob(undefined);
    setMtlFileBlob(undefined);
    setHtmlFileBlob(undefined);
    setThumbnailFileBlob(undefined);
    setTextureBlobs([]);
    setDetectedObjGroups([]);
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleSavePlan = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!form.name.trim()) {
      showToast('error', 'يرجى إدخال اسم المخطط أو المشروع.');
      return;
    }

    if (form.viewerType === 'obj' && !objFileBlob && !form.objFile.trim()) {
      showToast('error', 'يرجى رفع ملف .obj أو تحديد مساره داخل مجلد public/models.');
      return;
    }

    if (form.viewerType === 'html' && !htmlFileBlob && !form.htmlFile.trim()) {
      showToast('error', 'يرجى رفع ملف .html المستقل أو تحديد مساره.');
      return;
    }

    setSaving(true);
    try {
      const now = new Date().toISOString();
      const existing = editingId ? projects.find((p) => p.id === editingId) : undefined;
      const planId = editingId || slugifyId(form.name);

      const cleanedApartments = form.apartments
        .filter((a) => a.id.trim().length > 0)
        .map((a) => {
          const cleanNet = a.netArea?.trim() || '';
          const cleanWajiba = a.areaWithWajiba?.trim() || '';
          const cleanFloorPrices = (a.floorPrices ?? [])
            .map((fp) => ({
              floor: fp.floor.trim(),
              price: fp.price.trim(),
              status: (fp.status ?? 'available') as ApartmentStatus,
            }))
            .filter(
              (fp) =>
                fp.floor.length > 0 ||
                fp.price.length > 0 ||
                fp.status === 'sold' ||
                fp.status === 'reserved'
            );

          return {
            ...a,
            id: a.id.trim(),
            label: a.label.trim() || formatApartmentArabicLabel(a.id.trim()),
            netArea: cleanNet || undefined,
            areaWithWajiba: cleanWajiba || undefined,
            area: cleanWajiba || cleanNet || a.area?.trim() || undefined,
            rooms: a.rooms?.trim() || undefined,
            floorPrices: cleanFloorPrices.length > 0 ? cleanFloorPrices : undefined,
          };
        });

      const projectPayload: ProjectPlan = {
        id: planId,
        name: form.name.trim(),
        floor: form.floor.trim() || 'الدور الأول',
        description: form.description.trim() || 'مخطط معماري تفاعلي ثلاثي الأبعاد.',
        thumbnail: form.thumbnail || '/projects/thumbnails/palm-tower-a.svg',
        viewerType: form.viewerType,
        objFile: form.viewerType === 'obj' ? form.objFile.trim() || undefined : undefined,
        mtlFile: form.viewerType === 'obj' ? form.mtlFile.trim() || undefined : undefined,
        textureFiles: existing?.textureFiles,
        htmlFile: form.viewerType === 'html' ? form.htmlFile.trim() || undefined : undefined,
        apartments: cleanedApartments,
        order: existing ? existing.order : projects.length,
        visible: form.visible,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };

      const res = await saveProject({
        project: projectPayload,
        objFileBlob,
        mtlFileBlob,
        htmlFileBlob,
        thumbnailFileBlob,
        textureBlobs,
      });

      setProjects(res.projects);
      await refreshData();
      resetForm();

      showToast(
        'success',
        res.mode === 'supabase'
          ? 'تم حفظ المخطط وملفاته في قاعدة بيانات Supabase بنجاح!'
          : res.mode === 'disk'
            ? 'تم حفظ المخطط وملفاته في مجلد public/projects بنجاح!'
            : 'تم حفظ المخطط محلياً في المتصفح بنجاح!'
      );
    } catch (err) {
      showToast(
        'error',
        err instanceof Error ? err.message : 'حدث خطأ أثناء حفظ المخطط.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleMove = async (idx: number, direction: -1 | 1) => {
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= projects.length) return;
    const copy = [...projects];
    const [moved] = copy.splice(idx, 1);
    copy.splice(targetIdx, 0, moved);
    const orderedIds = copy.map((p) => p.id);
    setProjects(copy);
    const res = await reorderProjects(orderedIds);
    setProjects(res.projects);
    setHasOverrides(res.mode === 'browser');
    showToast('success', 'تم تحديث ترتيب المخططات في الصفحة الرئيسية.');
  };

  const handleToggleVisibility = async (plan: ProjectPlan) => {
    const updated: ProjectPlan = { ...plan, visible: !plan.visible };
    const res = await saveProject({ project: updated });
    setProjects(res.projects);
    showToast('info', updated.visible ? 'تم إظهار المخطط في المعرض.' : 'تم إخفاء المخطط مؤقتاً.');
  };

  const handleDeletePlan = async (id: string) => {
    const res = await deleteProject(id);
    setProjects(res.projects);
    setConfirmDeleteId(null);
    if (editingId === id) resetForm();
    showToast('success', 'تم حذف المخطط بنجاح.');
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassInput.trim().length < 4) {
      showToast('error', 'يرجى إدخال كلمة مرور جديدة من 4 أحرف أو أرقام على الأقل.');
      return;
    }
    if (newPassInput !== confirmPassInput) {
      showToast('error', 'كلمتا المرور الجديدتان غير متطابقتين.');
      return;
    }

    const res = await changeAdminPassword(currPassInput, newPassInput);
    if (!res.ok) {
      showToast('error', res.error || 'كلمة المرور الحالية غير صحيحة.');
      return;
    }

    setCurrPassInput('');
    setNewPassInput('');
    setConfirmPassInput('');
    setShowPassSettings(false);
    showToast(
      'success',
      res.mode === 'supabase'
        ? 'تم تحديث كلمة مرور لوحة التحكم في قاعدة بيانات Supabase بنجاح.'
        : 'تم تحديث كلمة مرور لوحة التحكم محلياً بنجاح.'
    );
  };

  const handleResetOverrides = async () => {
    const list = await resetBrowserOverrides();
    setProjects(list);
    setHasOverrides(false);
    showToast('info', 'تمت استعادة البيانات الافتراضية من مجلد public/projects.');
  };

  if (authChecking) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#1D1233]">
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-[#CBB07A]/25 border-t-[#DFC080]" />
      </div>
    );
  }

  if (!authed) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#1D1233] p-5 text-[#F7F2E8]">
        <div className="w-full max-w-md rounded-md border border-[#CBB07A]/35 bg-[#25183F] p-8 shadow-xl shadow-black/35">
          <div className="flex flex-col items-center text-center">
            <img
              src="/brand/pro-logo.png"
              alt="شعار PRO عقارات"
              className="h-16 w-16 object-contain"
            />
            <span className="mt-4 inline-flex items-center gap-1.5 text-xs font-bold tracking-wide text-[#DFC080]">
              <Lock className="h-3.5 w-3.5" />
              <span>شركة PRO للاستثمار والتطوير العقاري</span>
            </span>
            <h1 className="mt-1.5 text-2xl font-extrabold text-[#FFFFFF]">
              لوحة تحكم المخططات
            </h1>
            <p className="mt-1 text-xs text-[#A99EBE]">
              منطقة إدارية خاصة — أدخل كلمة المرور للمتابعة
            </p>
          </div>

          <form onSubmit={handleLogin} className="mt-7 space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-[#D7CFE4]">
                كلمة المرور
              </label>
              <div className="relative">
                <input
                  type={showPass ? 'text' : 'password'}
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder="أدخل كلمة المرور..."
                  autoFocus
                  className="w-full rounded-sm border border-[#CBB07A]/30 bg-[#130B22] px-4 py-3 pl-11 text-sm text-[#FFFFFF] placeholder-[#8E82A4] outline-none transition-colors focus:border-[#DFC080]"
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-[#A99EBE] hover:text-[#DFC080]"
                >
                  {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {authError && (
              <div className="rounded-sm border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs font-bold text-rose-300">
                {authError}
              </div>
            )}

            <button
              type="submit"
              className="w-full cursor-pointer rounded-sm bg-[#CBB07A] py-3 text-sm font-extrabold text-[#130B22] transition-colors hover:bg-[#DFC080]"
            >
              دخول إلى لوحة الإدارة
            </button>
          </form>

          <div className="mt-6 border-t border-[#CBB07A]/20 pt-5 text-center">
            <Link
              href="/"
              className="text-xs font-semibold text-[#A99EBE] transition-colors hover:text-[#DFC080]"
            >
              ← العودة إلى معرض المخططات الرئيسي
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#1D1233] pb-20 text-[#F7F2E8]">
      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-6 left-6 z-50 flex max-w-md items-center gap-2.5 rounded-sm border border-[#CBB07A]/50 bg-[#130B22] px-4 py-3 text-xs font-bold text-[#F7F2E8] shadow-2xl">
          <CheckCircle2
            className={`h-4 w-4 shrink-0 ${
              toast.type === 'error'
                ? 'text-rose-400'
                : toast.type === 'info'
                  ? 'text-[#DFC080]'
                  : 'text-[#6FC4A2]'
            }`}
          />
          <span>{toast.text}</span>
        </div>
      )}

      {/* Top Admin Header matching Homepage */}
      <header className="sticky top-0 z-30 w-full border-b border-[#CBB07A]/40 bg-[#130B22] shadow-md shadow-black/25">
        <div className="mx-auto flex max-w-[1380px] flex-wrap items-center justify-between gap-4 px-5 py-3.5 sm:px-8 lg:px-12">
          <div className="flex items-center gap-3.5">
            <img
              src="/brand/pro-logo.png"
              alt="شعار PRO عقارات"
              className="h-11 w-11 object-contain"
            />
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-extrabold tracking-tight text-[#DFC080] sm:text-xl">
                  إدارة المخططات ثلاثية الأبعاد
                </h1>
                <ShieldCheck className="hidden h-4 w-4 text-[#CBB07A] sm:inline" />
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 text-[11px]">
                <HardDrive
                  className={`h-3.5 w-3.5 ${
                    backendStatus?.storageMode === 'supabase' || diskWritable
                      ? 'text-[#6FC4A2]'
                      : 'text-[#DFC080]'
                  }`}
                />
                <span
                  className={`font-semibold ${
                    backendStatus?.storageMode === 'supabase' || diskWritable
                      ? 'text-[#6FC4A2]'
                      : 'text-[#DFC080]'
                  }`}
                >
                  {backendStatus?.storageMode === 'supabase'
                    ? 'متصل بسحابة Supabase (تخزين دائم ومشترك لجميع المستخدمين)'
                    : diskWritable
                      ? 'حفظ مباشر في مجلد public/projects'
                      : backendStatus?.supabase.error
                        ? 'مشكلة في إعداد مفاتيح Supabase — راجع التشخيص أدناه'
                        : backendStatus?.supabase.configured &&
                            (!backendStatus.supabase.schemaReady ||
                              !backendStatus.supabase.bucketReady)
                          ? 'مربوط بـ Supabase — يلزم تنفيذ ملف SQL Migration'
                          : backendStatus?.supabasePublicConfigured &&
                              !backendStatus?.supabase.configured
                            ? 'أضف مفتاح SUPABASE_SECRET_KEY في إعدادات الخادم'
                            : 'تخزين محلي في المتصفح (LocalStorage + IndexedDB)'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/"
              className="rounded-sm border border-[#CBB07A]/35 bg-[#25183F] px-3.5 py-2 text-xs font-bold text-[#F7F2E8] transition-colors hover:border-[#CBB07A] hover:text-[#DFC080]"
            >
              معاينة المعرض الرئيسي
            </Link>

            <button
              type="button"
              onClick={() => downloadProjectsJson(projects)}
              className="flex cursor-pointer items-center gap-1.5 rounded-sm border border-[#CBB07A]/35 bg-[#1D1233] px-3.5 py-2 text-xs font-bold text-[#DFC080] transition-colors hover:bg-[#25183F]"
              title="تنزيل ملف projects.json لوضعه في مجلد public/projects عند النشر"
            >
              <Download className="h-3.5 w-3.5" />
              <span>تصدير projects.json</span>
            </button>

            <button
              type="button"
              onClick={() => setShowPassSettings((v) => !v)}
              className="flex cursor-pointer items-center gap-1.5 rounded-sm border border-[#CBB07A]/35 bg-[#1D1233] px-3.5 py-2 text-xs font-bold text-[#D7CFE4] transition-colors hover:border-[#CBB07A] hover:text-[#DFC080]"
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span>تغيير كلمة المرور</span>
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              className="cursor-pointer rounded-sm border border-[#CBB07A]/25 bg-[#1D1233] px-3 py-2 text-xs font-bold text-[#A99EBE] transition-colors hover:text-[#F7F2E8]"
            >
              {theme === 'dark' ? 'فاتح' : 'داكن'}
            </button>

            <button
              type="button"
              onClick={handleLogout}
              className="flex cursor-pointer items-center gap-1.5 rounded-sm border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-xs font-bold text-rose-300 transition-colors hover:bg-rose-500/20"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>خروج</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1380px] space-y-10 px-5 pt-8 sm:px-8 lg:px-12">
        {/* Live Supabase Connection Diagnostics Banner (shown only until Supabase cloud mode is active) */}
        {backendStatus && backendStatus.storageMode !== 'supabase' && (
          <section className="rounded-md border border-[#CBB07A]/45 bg-[#25183F] p-5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-extrabold text-[#DFC080]">
                تشخيص ربط قاعدة بيانات Supabase (غير مكتمل بعد في هذه البيئة)
              </h2>
              <button
                type="button"
                onClick={refreshData}
                className="inline-flex cursor-pointer items-center gap-1 rounded-sm border border-[#CBB07A]/45 bg-[#130B22] px-3 py-1 text-[11px] font-bold text-[#DFC080] hover:bg-[#CBB07A] hover:text-[#130B22]"
              >
                <RefreshCw className="h-3 w-3" />
                <span>إعادة الفحص الآن</span>
              </button>
            </div>

            {backendStatus.apiError ? (
              <p className="mt-2 font-bold text-rose-400">
                تعذر الوصول إلى واجهة الخادم (/api/admin/auth): {backendStatus.apiError} — تأكد من نشر التحديثات على الاستضافة أو استخدام خادم Next.js.
              </p>
            ) : (
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-sm border border-[#CBB07A]/20 bg-[#130B22] px-3 py-2">
                  <div className="font-mono text-[10px] text-[#A99EBE]">NEXT_PUBLIC_SUPABASE_URL</div>
                  <div
                    className={`mt-0.5 font-bold ${
                      (backendStatus.supabase.urlConfigured ?? backendStatus.supabasePublicConfigured)
                        ? 'text-[#6FC4A2]'
                        : 'text-rose-400'
                    }`}
                  >
                    {(backendStatus.supabase.urlConfigured ?? backendStatus.supabasePublicConfigured)
                      ? '✓ مضبوط'
                      : '✗ مفقود'}
                  </div>
                </div>

                <div className="rounded-sm border border-[#CBB07A]/20 bg-[#130B22] px-3 py-2">
                  <div className="font-mono text-[10px] text-[#A99EBE]">NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</div>
                  <div
                    className={`mt-0.5 font-bold ${
                      (backendStatus.supabase.publishableConfigured ??
                        backendStatus.supabasePublicConfigured)
                        ? 'text-[#6FC4A2]'
                        : 'text-rose-400'
                    }`}
                  >
                    {(backendStatus.supabase.publishableConfigured ??
                      backendStatus.supabasePublicConfigured)
                      ? '✓ مضبوط'
                      : '✗ مفقود'}
                  </div>
                </div>

                <div className="rounded-sm border border-[#CBB07A]/20 bg-[#130B22] px-3 py-2">
                  <div className="font-mono text-[10px] text-[#A99EBE]">SUPABASE_SECRET_KEY</div>
                  <div
                    className={`mt-0.5 font-bold ${
                      backendStatus.supabase.configured && backendStatus.supabase.adminPrivilegeOk !== false
                        ? 'text-[#6FC4A2]'
                        : 'text-rose-400'
                    }`}
                  >
                    {backendStatus.supabase.configured && backendStatus.supabase.adminPrivilegeOk !== false
                      ? '✓ مضبوط وصالح'
                      : backendStatus.supabase.configured
                        ? '✗ مفتاح غير إداري (ليس Secret Key)'
                        : '✗ مفقود أو غير صالح'}
                  </div>
                </div>

                <div className="rounded-sm border border-[#CBB07A]/20 bg-[#130B22] px-3 py-2">
                  <div className="font-mono text-[10px] text-[#A99EBE]">الجداول + حاوية Storage</div>
                  <div
                    className={`mt-0.5 font-bold ${
                      backendStatus.supabase.schemaReady && backendStatus.supabase.bucketReady
                        ? 'text-[#6FC4A2]'
                        : 'text-[#DFC080]'
                    }`}
                  >
                    {backendStatus.supabase.schemaReady && backendStatus.supabase.bucketReady
                      ? '✓ جاهز'
                      : 'بانتظار إكمال المفتاح أو SQL'}
                  </div>
                </div>
              </div>
            )}

            {backendStatus.supabase.error && (
              <p className="mt-2.5 rounded-sm bg-rose-500/10 px-3 py-2 font-bold text-rose-300">
                السبب المكتشف: {backendStatus.supabase.error}
              </p>
            )}

            {!backendStatus.supabasePublicConfigured && (
              <p className="mt-2 text-[#D7CFE4]">
                ملاحظة: بعد إضافة المتغيرات في الاستضافة، أعد النشر ليقرأ البناء قيم{' '}
                <code dir="ltr">NEXT_PUBLIC_*</code>.
              </p>
            )}
          </section>
        )}

        {/* Password Change Collapsible Panel */}
        {showPassSettings && (
          <section className="rounded-md border border-[#CBB07A]/35 bg-[#25183F] p-5 sm:p-6">
            <div className="mb-4 flex items-center justify-between border-b border-[#CBB07A]/20 pb-3">
              <h2 className="flex items-center gap-2 text-base font-extrabold text-[#FFFFFF]">
                <KeyRound className="h-4 w-4 text-[#DFC080]" />
                <span>تعديل كلمة مرور لوحة التحكم</span>
              </h2>
              <button
                type="button"
                onClick={() => setShowPassSettings(false)}
                className="cursor-pointer rounded-sm p-1 text-[#A99EBE] hover:text-[#FFFFFF]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleChangePassword} className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <input
                type="password"
                value={currPassInput}
                onChange={(e) => setCurrPassInput(e.target.value)}
                placeholder="كلمة المرور الحالية"
                className="rounded-sm border border-[#CBB07A]/25 bg-[#130B22] px-3.5 py-2.5 text-sm text-[#FFFFFF] placeholder-[#8E82A4] outline-none focus:border-[#DFC080]"
              />
              <input
                type="password"
                value={newPassInput}
                onChange={(e) => setNewPassInput(e.target.value)}
                placeholder="كلمة المرور الجديدة"
                className="rounded-sm border border-[#CBB07A]/25 bg-[#130B22] px-3.5 py-2.5 text-sm text-[#FFFFFF] placeholder-[#8E82A4] outline-none focus:border-[#DFC080]"
              />
              <input
                type="password"
                value={confirmPassInput}
                onChange={(e) => setConfirmPassInput(e.target.value)}
                placeholder="تأكيد كلمة المرور"
                className="rounded-sm border border-[#CBB07A]/25 bg-[#130B22] px-3.5 py-2.5 text-sm text-[#FFFFFF] placeholder-[#8E82A4] outline-none focus:border-[#DFC080]"
              />
              <button
                type="submit"
                className="cursor-pointer rounded-sm bg-[#CBB07A] px-5 py-2.5 text-sm font-extrabold text-[#130B22] transition-colors hover:bg-[#DFC080]"
              >
                حفظ كلمة المرور
              </button>
            </form>
          </section>
        )}

        {/* Add / Edit Plan Form (flat editorial structure without nested card frames) */}
        <section ref={formRef}>
          <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-[#CBB07A]/25 pb-5">
            <div>
              <span className="text-xs font-bold tracking-wide text-[#CBB07A]">
                {editingId ? 'تحديث مخطط قائم' : 'إدارة المخططات والوحدات'}
              </span>
              <h2 className="mt-1 text-2xl font-extrabold text-[#FFFFFF]">
                {editingId ? 'تعديل بيانات المخطط' : 'إضافة مخطط معماري جديد'}
              </h2>
              <p className="mt-1 text-xs text-[#A99EBE]">
                ارفع مجلداً كاملاً أو اختر ملفات OBJ + MTL أو ملف HTML مستقل وحدد الشقق التابعة له.
              </p>
            </div>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="flex cursor-pointer items-center gap-1.5 rounded-sm border border-[#CBB07A]/45 bg-[#25183F] px-3.5 py-2 text-xs font-bold text-[#DFC080] transition-colors hover:bg-[#CBB07A] hover:text-[#130B22]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>إلغاء التعديل وإضافة جديد</span>
              </button>
            )}
          </div>

          <form onSubmit={handleSavePlan} className="space-y-8">
            {/* Folder / Drag-and-Drop Importer */}
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={async (e) => {
                e.preventDefault();
                const files = await extractFilesFromDataTransfer(e.dataTransfer);
                await handleFolderOrFilesPicked(files);
              }}
              className="rounded-md border border-dashed border-[#CBB07A]/45 bg-[#25183F] p-6 text-center transition-colors hover:border-[#DFC080]"
            >
              <FolderUp className="mx-auto h-9 w-9 text-[#DFC080]" />
              <p className="mt-2.5 text-sm font-bold text-[#FFFFFF]">
                اسحب ملفات المخطط أو المجلد هنا — أو اختر مجلداً كاملاً دفعة واحدة
              </p>
              <p className="mt-1 text-xs text-[#A99EBE]">
                يتعرف النظام تلقائياً على ملفات <code className="font-mono text-[#DFC080]">.obj</code> و{' '}
                <code className="font-mono text-[#DFC080]">.mtl</code> والخامات أو{' '}
                <code className="font-mono text-[#DFC080]">.html</code> وصورة الغلاف ويستخرج أسماء الشقق.
              </p>

              <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                <input
                  ref={folderInputRef}
                  type="file"
                  multiple
                  {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
                  onChange={(e) => handleFolderOrFilesPicked(e.target.files)}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => folderInputRef.current?.click()}
                  className="inline-flex cursor-pointer items-center gap-2 rounded-sm bg-[#CBB07A] px-5 py-2.5 text-xs font-extrabold text-[#130B22] transition-colors hover:bg-[#DFC080]"
                >
                  <FolderUp className="h-4 w-4" />
                  <span>رفع مجلد مشروع كامل</span>
                </button>

                <label className="inline-flex cursor-pointer items-center gap-2 rounded-sm border border-[#CBB07A]/45 bg-[#130B22] px-5 py-2.5 text-xs font-bold text-[#F7F2E8] transition-colors hover:border-[#CBB07A] hover:text-[#DFC080]">
                  <Upload className="h-4 w-4" />
                  <span>رفع ملفات متعددة</span>
                  <input
                    type="file"
                    multiple
                    accept=".obj,.mtl,.html,.htm,.png,.jpg,.jpeg,.webp,.svg"
                    onChange={(e) => handleFolderOrFilesPicked(e.target.files)}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            {/* Viewer Type Toggle + File Pickers & Metadata */}
            <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
              <div className="space-y-5">
                <div>
                  <label className="mb-2 block text-xs font-bold text-[#D7CFE4]">
                    نوع المخطط ثلاثي الأبعاد
                  </label>
                  <div className="grid grid-cols-2 gap-1.5 rounded-sm border border-[#CBB07A]/25 bg-[#130B22] p-1">
                    <button
                      type="button"
                      onClick={() => setForm((p) => ({ ...p, viewerType: 'obj' }))}
                      className={`flex cursor-pointer items-center justify-center gap-2 rounded-sm py-2.5 text-xs font-bold transition-colors ${
                        form.viewerType === 'obj'
                          ? 'bg-[#CBB07A] text-[#130B22]'
                          : 'text-[#A99EBE] hover:text-[#FFFFFF]'
                      }`}
                    >
                      <Box className="h-4 w-4" />
                      <span>نموذج OBJ + MTL</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setForm((p) => ({ ...p, viewerType: 'html' }))}
                      className={`flex cursor-pointer items-center justify-center gap-2 rounded-sm py-2.5 text-xs font-bold transition-colors ${
                        form.viewerType === 'html'
                          ? 'bg-[#CBB07A] text-[#130B22]'
                          : 'text-[#A99EBE] hover:text-[#FFFFFF]'
                      }`}
                    >
                      <FileCode2 className="h-4 w-4" />
                      <span>ملف HTML مستقل</span>
                    </button>
                  </div>
                </div>

                {form.viewerType === 'obj' ? (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-xs font-bold text-[#D7CFE4]">
                        ملف النموذج (.obj)
                      </label>
                      <input
                        type="text"
                        value={form.objFile}
                        onChange={(e) => setForm((p) => ({ ...p, objFile: e.target.value }))}
                        placeholder="/models/plan.obj"
                        className="mb-1.5 w-full rounded-sm border border-[#CBB07A]/25 bg-[#130B22] px-3 py-2 text-xs text-[#FFFFFF] placeholder-[#7B6E94] outline-none focus:border-[#DFC080]"
                      />
                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-bold text-[#DFC080] hover:underline">
                        <Upload className="h-3.5 w-3.5" />
                        <span>{objFileBlob ? objFileBlob.name : 'اختر ملف .obj من جهازك'}</span>
                        <input
                          type="file"
                          accept=".obj"
                          onChange={(e) => handleSingleObjPick(e.target.files?.[0])}
                          className="hidden"
                        />
                      </label>
                    </div>

                    <div>
                      <label className="mb-1.5 block text-xs font-bold text-[#D7CFE4]">
                        ملف الخامات (.mtl) اختياري
                      </label>
                      <input
                        type="text"
                        value={form.mtlFile}
                        onChange={(e) => setForm((p) => ({ ...p, mtlFile: e.target.value }))}
                        placeholder="/models/plan.mtl"
                        className="mb-1.5 w-full rounded-sm border border-[#CBB07A]/25 bg-[#130B22] px-3 py-2 text-xs text-[#FFFFFF] placeholder-[#7B6E94] outline-none focus:border-[#DFC080]"
                      />
                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-bold text-[#DFC080] hover:underline">
                        <Upload className="h-3.5 w-3.5" />
                        <span>{mtlFileBlob ? mtlFileBlob.name : 'اختر ملف .mtl من جهازك'}</span>
                        <input
                          type="file"
                          accept=".mtl"
                          onChange={(e) => handleSingleMtlPick(e.target.files?.[0])}
                          className="hidden"
                        />
                      </label>
                    </div>

                    <div className="sm:col-span-2 border-r-2 border-[#CBB07A] bg-[#25183F] p-3.5 pr-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-bold text-[#FFFFFF]">
                            صور الخامات والمواد (Textures - PNG / JPG)
                          </div>
                          <div className="mt-0.5 text-[11px] text-[#A99EBE]">
                            {textureBlobs.length > 0
                              ? `تم إرفاق ${textureBlobs.length} من صور الخامات (${textureBlobs.map((t) => t.name).join('، ')})`
                              : editingId &&
                                projects.find((p) => p.id === editingId)?.textureFiles &&
                                Object.keys(
                                  projects.find((p) => p.id === editingId)?.textureFiles ?? {}
                                ).length > 0
                              ? `محفوظ مسبقاً ${
                                  Object.keys(
                                    projects.find((p) => p.id === editingId)?.textureFiles ?? {}
                                  ).length
                                } خامات`
                              : 'مهمة لإظهار خامة الجدران والآجر بدلاً من اللون الداكن'}
                          </div>
                        </div>
                        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-sm border border-[#CBB07A]/50 bg-[#130B22] px-3 py-1.5 text-[11px] font-bold text-[#DFC080] transition-colors hover:bg-[#CBB07A] hover:text-[#130B22]">
                          <Upload className="h-3.5 w-3.5" />
                          <span>رفع صور الخامات</span>
                          <input
                            type="file"
                            multiple
                            accept=".png,.jpg,.jpeg,.webp,.bmp"
                            onChange={(e) => handleTexturesPicked(e.target.files)}
                            className="hidden"
                          />
                        </label>
                      </div>

                      {expectedMtlTextures.length > 0 && (
                        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span className="font-semibold text-[#A99EBE]">
                            خامات ملف MTL:
                          </span>
                          {expectedMtlTextures.map((texName) => {
                            const hasTex = textureBlobs.some(
                              (f) => f.name.toLowerCase() === texName.toLowerCase()
                            );
                            return (
                              <span
                                key={texName}
                                className={`rounded-sm px-2 py-0.5 font-mono text-[10px] font-bold ${
                                  hasTex
                                    ? 'bg-[#6FC4A2]/15 text-[#6FC4A2]'
                                    : 'bg-[#CBB07A]/15 text-[#DFC080]'
                                }`}
                              >
                                {texName} {hasTex ? '✓' : '— يُفضل إرفاقها'}
                              </span>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-[#D7CFE4]">
                      ملف HTML المستقل
                    </label>
                    <input
                      type="text"
                      value={form.htmlFile}
                      onChange={(e) => setForm((p) => ({ ...p, htmlFile: e.target.value }))}
                      placeholder="/projects/html-plans/plan.html"
                      className="mb-1.5 w-full rounded-sm border border-[#CBB07A]/25 bg-[#130B22] px-3 py-2 text-xs text-[#FFFFFF] placeholder-[#7B6E94] outline-none focus:border-[#DFC080]"
                    />
                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-bold text-[#DFC080] hover:underline">
                      <Upload className="h-3.5 w-3.5" />
                      <span>{htmlFileBlob ? htmlFileBlob.name : 'اختر ملف .html من جهازك'}</span>
                      <input
                        type="file"
                        accept=".html,.htm"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) {
                            setHtmlFileBlob(f);
                            setForm((p) => ({ ...p, htmlFile: f.name }));
                          }
                        }}
                        className="hidden"
                      />
                    </label>
                  </div>
                )}

                {detectedObjGroups.length > 0 && (
                  <div className="border-r-2 border-[#6FC4A2] bg-[#25183F] p-3 pr-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-xs font-bold text-[#6FC4A2]">
                        <Sparkles className="h-4 w-4" />
                        تم اكتشاف مجموعات داخل OBJ: {detectedObjGroups.join('، ')}
                      </span>
                      <button
                        type="button"
                        onClick={applyDetectedGroups}
                        className="cursor-pointer rounded-sm bg-[#6FC4A2] px-3 py-1 text-[11px] font-extrabold text-[#130B22] hover:opacity-90"
                      >
                        اعتمادها كشقق
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Project Name, Floor, Description, Cover */}
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-[#D7CFE4]">
                      اسم المخطط / الكتلة *
                    </label>
                    <input
                      type="text"
                      value={form.name}
                      onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                      placeholder="مثال: برج النخيل - الكتلة أ"
                      required
                      className="w-full rounded-sm border border-[#CBB07A]/25 bg-[#130B22] px-3.5 py-2.5 text-sm text-[#FFFFFF] placeholder-[#7B6E94] outline-none focus:border-[#DFC080]"
                    />
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-[#D7CFE4]">
                      الطابق
                    </label>
                    <input
                      type="text"
                      value={form.floor}
                      onChange={(e) => setForm((p) => ({ ...p, floor: e.target.value }))}
                      placeholder="مثال: الدور الأول المتكرر"
                      className="w-full rounded-sm border border-[#CBB07A]/25 bg-[#130B22] px-3.5 py-2.5 text-sm text-[#FFFFFF] placeholder-[#7B6E94] outline-none focus:border-[#DFC080]"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-bold text-[#D7CFE4]">
                    وصف المخطط
                  </label>
                  <textarea
                    rows={2}
                    value={form.description}
                    onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
                    placeholder="وصف مختصر يظهر للعملاء في بطاقة المشروع..."
                    className="w-full rounded-sm border border-[#CBB07A]/25 bg-[#130B22] px-3.5 py-2 text-sm text-[#FFFFFF] placeholder-[#7B6E94] outline-none focus:border-[#DFC080]"
                  />
                </div>

                {/* Cover image selector */}
                <div className="flex flex-wrap items-center gap-4 pt-1">
                  <div className="h-20 w-32 shrink-0 overflow-hidden rounded-sm border border-[#CBB07A]/35 bg-[#130B22]">
                    {thumbnailPreviewUrl ? (
                      <img
                        src={thumbnailPreviewUrl}
                        alt="معاينة الغلاف"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <ResolvedImage
                        src={form.thumbnail}
                        alt="معاينة الغلاف"
                        className="h-full w-full object-cover"
                      />
                    )}
                  </div>

                  <div className="flex-1 space-y-2">
                    <label className="block text-xs font-bold text-[#D7CFE4]">
                      صورة الغلاف
                    </label>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-sm border border-[#CBB07A]/40 bg-[#25183F] px-3 py-1.5 text-xs font-bold text-[#DFC080] hover:bg-[#CBB07A] hover:text-[#130B22]">
                        <Upload className="h-3.5 w-3.5" />
                        <span>رفع صورة غلاف</span>
                        <input
                          type="file"
                          accept="image/*"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) setThumbnailFileBlob(f);
                          }}
                          className="hidden"
                        />
                      </label>

                      <select
                        value={thumbnailFileBlob ? '' : form.thumbnail}
                        onChange={(e) => {
                          setThumbnailFileBlob(undefined);
                          setForm((p) => ({ ...p, thumbnail: e.target.value }));
                        }}
                        className="rounded-sm border border-[#CBB07A]/25 bg-[#130B22] px-2.5 py-1.5 text-xs text-[#FFFFFF] outline-none focus:border-[#DFC080]"
                      >
                        {PRESET_THUMBNAILS.map((t) => (
                          <option key={t.value} value={t.value}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Apartments List Editor (clean editorial rows with hairline gold dividers) */}
            <div className="border-t border-[#CBB07A]/25 pt-8">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-extrabold text-[#FFFFFF]">
                    قائمة الشقق الموجودة في المخطط ({form.apartments.length})
                  </h3>
                  <p className="mt-0.5 text-xs text-[#A99EBE]">
                    استخدم نفس أسماء المجموعات داخل ملف OBJ (مثل: apt1, apt1d, apt2, apt2d, apt3, apt4) لتفعيل التظليل والتركيز التلقائي.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleAddApartmentRow}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-sm border border-[#CBB07A]/50 bg-[#25183F] px-3.5 py-1.5 text-xs font-bold text-[#DFC080] transition-colors hover:bg-[#CBB07A] hover:text-[#130B22]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>إضافة شقة</span>
                </button>
              </div>

              {/* Quick comma-separated input */}
              <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  dir="ltr"
                  value={quickAptsText}
                  onChange={(e) => setQuickAptsText(e.target.value)}
                  placeholder="apt1, apt1d, apt2, apt2d, apt3, apt4"
                  className="flex-1 rounded-sm border border-[#CBB07A]/25 bg-[#130B22] px-3.5 py-2 font-mono text-xs text-[#FFFFFF] placeholder-[#7B6E94] outline-none focus:border-[#DFC080]"
                />
                <button
                  type="button"
                  onClick={handleApplyQuickApartments}
                  className="cursor-pointer rounded-sm border border-[#CBB07A]/40 bg-[#25183F] px-4 py-2 text-xs font-bold text-[#DFC080] transition-colors hover:bg-[#CBB07A] hover:text-[#130B22]"
                >
                  تحديث القائمة من الرموز
                </button>
              </div>

              {/* Clean Flat Apartment Rows */}
              <div className="mt-5 divide-y divide-[#CBB07A]/15 overflow-hidden rounded-md border border-[#CBB07A]/25 bg-[#25183F]/75">
                {form.apartments.map((apt, idx) => (
                  <div key={`${apt.id}-${idx}`} className="space-y-3 p-4">
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-[10px] font-bold text-[#A99EBE]">
                          رمز المجموعة
                        </label>
                        <input
                          type="text"
                          dir="ltr"
                          value={apt.id}
                          onChange={(e) => updateApartmentRow(idx, { id: e.target.value })}
                          placeholder="apt1"
                          className="w-full rounded-sm border border-[#CBB07A]/20 bg-[#130B22] px-2.5 py-1.5 font-mono text-xs text-[#FFFFFF] outline-none focus:border-[#DFC080]"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-[10px] font-bold text-[#A99EBE]">
                          اسم الشقة
                        </label>
                        <input
                          type="text"
                          value={apt.label}
                          onChange={(e) => updateApartmentRow(idx, { label: e.target.value })}
                          placeholder="شقة 1"
                          className="w-full rounded-sm border border-[#CBB07A]/20 bg-[#130B22] px-2.5 py-1.5 text-xs text-[#FFFFFF] outline-none focus:border-[#DFC080]"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-[10px] font-bold text-[#6FC4A2]">
                          مساحة الشقة (صافي)
                        </label>
                        <input
                          type="text"
                          value={apt.netArea ?? ''}
                          onChange={(e) => updateApartmentRow(idx, { netArea: e.target.value })}
                          placeholder="مثلاً: 100.9 م²"
                          className="w-full rounded-sm border border-[#6FC4A2]/35 bg-[#130B22] px-2.5 py-1.5 text-xs text-[#FFFFFF] placeholder-[#7B6E94] outline-none focus:border-[#6FC4A2]"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-[10px] font-bold text-[#DFC080]">
                          المساحة مع الوجيبة
                        </label>
                        <input
                          type="text"
                          value={apt.areaWithWajiba ?? ''}
                          onChange={(e) =>
                            updateApartmentRow(idx, {
                              areaWithWajiba: e.target.value,
                              area: e.target.value,
                            })
                          }
                          placeholder="مثلاً: 116 م²"
                          className="w-full rounded-sm border border-[#CBB07A]/35 bg-[#130B22] px-2.5 py-1.5 text-xs text-[#FFFFFF] placeholder-[#7B6E94] outline-none focus:border-[#DFC080]"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-[10px] font-bold text-[#A99EBE]">
                          وصف إضافي / غرف
                        </label>
                        <input
                          type="text"
                          value={apt.rooms ?? ''}
                          onChange={(e) => updateApartmentRow(idx, { rooms: e.target.value })}
                          placeholder="3 غرف وصالة"
                          className="w-full rounded-sm border border-[#CBB07A]/20 bg-[#130B22] px-2.5 py-1.5 text-xs text-[#FFFFFF] placeholder-[#7B6E94] outline-none focus:border-[#DFC080]"
                        />
                      </div>

                      <div className="flex items-end gap-1.5 sm:col-span-2">
                        <div className="flex-1">
                          <label className="mb-1 block text-[10px] font-bold text-[#A99EBE]">
                            الحالة
                          </label>
                          <select
                            value={apt.status ?? 'available'}
                            onChange={(e) =>
                              updateApartmentRow(idx, { status: e.target.value as ApartmentStatus })
                            }
                            className="w-full rounded-sm border border-[#CBB07A]/20 bg-[#130B22] px-2 py-1.5 text-xs text-[#FFFFFF] outline-none focus:border-[#DFC080]"
                          >
                            <option value="available">متاحة</option>
                            <option value="reserved">محجوزة</option>
                            <option value="sold">مباعة</option>
                          </select>
                        </div>
                        <button
                          type="button"
                          onClick={() => removeApartmentRow(idx)}
                          className="flex h-[30px] w-8 shrink-0 cursor-pointer items-center justify-center rounded-sm text-rose-400 transition-colors hover:bg-rose-500/15"
                          title="حذف الشقة"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    {/* Per-Apartment Manual Floor Prices (flat right-accented strip, no double borders) */}
                    <div className="border-r-2 border-[#CBB07A]/60 pr-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-[#DFC080]">
                          الأسعار حسب الطابق / الدور ({apt.floorPrices?.length ?? 0})
                        </span>
                        <button
                          type="button"
                          onClick={() => addFloorPriceRow(idx)}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-sm border border-[#CBB07A]/40 bg-[#130B22] px-2.5 py-1 text-[11px] font-bold text-[#DFC080] transition-colors hover:bg-[#CBB07A] hover:text-[#130B22]"
                        >
                          <Plus className="h-3 w-3" />
                          <span>إضافة طابق وسعر</span>
                        </button>
                      </div>

                      {apt.floorPrices && apt.floorPrices.length > 0 && (
                        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                          {apt.floorPrices.map((fp, pIdx) => {
                            const rowStatus: ApartmentStatus = fp.status ?? 'available';
                            const isSold = rowStatus === 'sold';
                            return (
                              <div
                                key={pIdx}
                                className={`flex flex-wrap items-center gap-1.5 rounded-sm px-2 py-1.5 ${
                                  isSold
                                    ? 'bg-rose-950/50'
                                    : rowStatus === 'reserved'
                                      ? 'bg-amber-950/35'
                                      : 'bg-[#130B22]/90'
                                }`}
                              >
                                <input
                                  type="text"
                                  value={fp.floor}
                                  onChange={(e) =>
                                    updateFloorPriceRow(idx, pIdx, { floor: e.target.value })
                                  }
                                  placeholder="الطابق (مثلاً: الأول)"
                                  className="min-w-[80px] flex-1 border-b border-[#CBB07A]/25 bg-transparent px-1.5 py-1 text-xs text-[#FFFFFF] placeholder-[#7B6E94] outline-none focus:border-[#DFC080]"
                                />

                                <select
                                  value={rowStatus}
                                  onChange={(e) =>
                                    updateFloorPriceRow(idx, pIdx, {
                                      status: e.target.value as ApartmentStatus,
                                    })
                                  }
                                  className={`rounded-sm px-1.5 py-1 text-[11px] font-bold outline-none ${
                                    isSold
                                      ? 'bg-rose-600 text-white'
                                      : rowStatus === 'reserved'
                                        ? 'bg-amber-600 text-white'
                                        : 'bg-[#25183F] text-[#DFC080]'
                                  }`}
                                >
                                  <option value="available">متاح (بسعر)</option>
                                  <option value="sold">مباع</option>
                                  <option value="reserved">محجوز</option>
                                </select>

                                {isSold ? (
                                  <span className="flex h-[24px] w-20 items-center justify-center rounded-sm bg-rose-500/20 px-2 text-[11px] font-extrabold text-rose-300">
                                    مباعة
                                  </span>
                                ) : (
                                  <input
                                    type="text"
                                    value={fp.price}
                                    onChange={(e) =>
                                      updateFloorPriceRow(idx, pIdx, { price: e.target.value })
                                    }
                                    placeholder="السعر (42,000$)"
                                    className="w-24 border-b border-[#CBB07A]/25 bg-transparent px-1.5 py-1 text-xs font-bold text-[#DFC080] placeholder-[#7B6E94] outline-none focus:border-[#DFC080]"
                                  />
                                )}

                                <button
                                  type="button"
                                  onClick={() => removeFloorPriceRow(idx, pIdx)}
                                  className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-sm text-rose-400 hover:bg-rose-500/15"
                                  title="حذف الطابق"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Form Submit Row */}
            <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[#CBB07A]/20 pt-5">
              <label className="flex cursor-pointer items-center gap-2 text-xs font-bold text-[#D7CFE4]">
                <input
                  type="checkbox"
                  checked={form.visible}
                  onChange={(e) => setForm((p) => ({ ...p, visible: e.target.checked }))}
                  className="h-4 w-4 accent-[#CBB07A]"
                />
                <span>إظهار المخطط مباشرة في الصفحة الرئيسية</span>
              </label>

              <button
                type="submit"
                disabled={saving}
                className="inline-flex cursor-pointer items-center gap-2 rounded-sm bg-[#CBB07A] px-7 py-3 text-sm font-extrabold text-[#130B22] transition-colors hover:bg-[#DFC080] disabled:opacity-60"
              >
                {saving ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                <span>{editingId ? 'حفظ التعديلات' : 'إضافة وحفظ المخطط'}</span>
              </button>
            </div>
          </form>
        </section>

        {/* Existing Plans List (Manage & Reorder) */}
        <section className="border-t border-[#CBB07A]/25 pt-10">
          <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
            <div>
              <span className="text-xs font-bold tracking-wide text-[#CBB07A]">
                قائمة المشاريع المرفوعة
              </span>
              <h2 className="mt-1 text-2xl font-extrabold text-[#FFFFFF]">
                المخططات المعروضة ({projects.length})
              </h2>
              <p className="mt-1 text-xs text-[#A99EBE]">
                يمكنك إعادة ترتيب ظهور المخططات في الصفحة الرئيسية أو تعديلها أو حذفها.
              </p>
            </div>

            {hasOverrides && (
              <button
                type="button"
                onClick={handleResetOverrides}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-sm border border-[#CBB07A]/45 bg-[#25183F] px-3.5 py-2 text-xs font-bold text-[#DFC080] hover:bg-[#CBB07A] hover:text-[#130B22]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>إلغاء تعديلات المتصفح والعودة للأصل</span>
              </button>
            )}
          </div>

          {loading ? (
            <div className="py-12 text-center text-sm text-[#A99EBE]">جاري تحميل القائمة...</div>
          ) : projects.length === 0 ? (
            <div className="rounded-md border border-[#CBB07A]/20 bg-[#25183F] py-12 text-center text-sm text-[#A99EBE]">
              لا توجد مخططات حالياً. أضف أول مخطط من النموذج أعلاه.
            </div>
          ) : (
            <div className="divide-y divide-[#CBB07A]/15 overflow-hidden rounded-md border border-[#CBB07A]/25 bg-[#25183F]/75">
              {projects.map((plan, idx) => (
                <div
                  key={plan.id}
                  className="flex flex-col justify-between gap-4 p-4 transition-colors hover:bg-[#25183F] sm:flex-row sm:items-center"
                >
                  <div className="flex items-center gap-4">
                    {/* Order Controls */}
                    <div className="flex flex-col gap-1">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => handleMove(idx, -1)}
                        title="تحريك لأعلى"
                        className="cursor-pointer rounded-sm border border-[#CBB07A]/25 bg-[#130B22] p-1 text-[#D7CFE4] transition-colors hover:border-[#CBB07A] hover:text-[#DFC080] disabled:opacity-30"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === projects.length - 1}
                        onClick={() => handleMove(idx, 1)}
                        title="تحريك لأسفل"
                        className="cursor-pointer rounded-sm border border-[#CBB07A]/25 bg-[#130B22] p-1 text-[#D7CFE4] transition-colors hover:border-[#CBB07A] hover:text-[#DFC080] disabled:opacity-30"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="h-16 w-24 shrink-0 overflow-hidden rounded-sm border border-[#CBB07A]/30 bg-[#130B22]">
                      <ResolvedImage
                        src={plan.thumbnail}
                        alt={plan.name}
                        className="h-full w-full object-cover"
                      />
                    </div>

                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-extrabold text-[#FFFFFF]">
                          {plan.name}
                        </h3>
                        <span className="rounded-sm border border-[#CBB07A]/30 bg-[#130B22] px-2 py-0.5 text-[10px] font-bold text-[#DFC080]">
                          {plan.viewerType === 'html' ? 'HTML' : 'OBJ + MTL'}
                        </span>
                        {!plan.visible && (
                          <span className="rounded-sm bg-white/10 px-2 py-0.5 text-[10px] font-bold text-[#A99EBE]">
                            مخفي
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-[#A99EBE]">
                        {plan.floor} · {plan.apartments.length} شقق
                      </p>
                    </div>
                  </div>

                  {/* Action Buttons */}
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/viewer/${encodeURIComponent(plan.id)}`}
                      target="_blank"
                      className="inline-flex items-center gap-1 rounded-sm border border-[#CBB07A]/30 bg-[#130B22] px-3 py-1.5 text-xs font-bold text-[#F7F2E8] transition-colors hover:border-[#CBB07A] hover:text-[#DFC080]"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>معاينة</span>
                    </Link>

                    <button
                      type="button"
                      onClick={() => handleToggleVisibility(plan)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-sm border border-[#CBB07A]/30 bg-[#130B22] px-3 py-1.5 text-xs font-bold text-[#D7CFE4] transition-colors hover:border-[#CBB07A] hover:text-[#DFC080]"
                    >
                      {plan.visible ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      <span>{plan.visible ? 'إخفاء' : 'إظهار'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleEditPlan(plan)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-sm bg-[#CBB07A] px-3 py-1.5 text-xs font-extrabold text-[#130B22] transition-colors hover:bg-[#DFC080]"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      <span>تعديل</span>
                    </button>

                    {confirmDeleteId === plan.id ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleDeletePlan(plan.id)}
                          className="cursor-pointer rounded-sm bg-rose-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-700"
                        >
                          تأكيد الحذف
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="cursor-pointer rounded-sm border border-[#CBB07A]/30 px-2.5 py-1.5 text-xs font-bold text-[#A99EBE]"
                        >
                          إلغاء
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(plan.id)}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-sm border border-rose-500/35 bg-rose-500/10 px-3 py-1.5 text-xs font-bold text-rose-300 transition-colors hover:bg-rose-500/20"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>حذف</span>
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
