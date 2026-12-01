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
      <div className="flex min-h-screen items-center justify-center bg-slate-100 dark:bg-[#060b16]">
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-sky-500/20 border-t-sky-600" />
      </div>
    );
  }

  if (!authed) {
    return (
      <div className="relative flex min-h-screen items-center justify-center overflow-hidden p-4 arch-grid-bg">
        <div className="pointer-events-none fixed inset-0 -z-10">
          <div className="absolute top-1/4 right-1/4 h-96 w-96 rounded-full bg-sky-500/20 blur-[120px]" />
          <div className="absolute bottom-1/4 left-1/4 h-96 w-96 rounded-full bg-teal-500/15 blur-[120px]" />
        </div>

        <div className="glass-panel w-full max-w-md rounded-[2rem] p-8 shadow-2xl">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-sky-600 to-teal-600 text-white shadow-lg shadow-sky-600/25">
            <Lock className="h-7 w-7" />
          </div>

          <h1 className="mt-5 text-center text-2xl font-extrabold text-slate-900 dark:text-white">
            لوحة تحكم المخططات
          </h1>
          <p className="mt-1.5 text-center text-sm text-slate-500 dark:text-slate-400">
            منطقة إدارية خاصة — أدخل كلمة المرور للمتابعة
          </p>

          <form onSubmit={handleLogin} className="mt-6 space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                كلمة المرور
              </label>
              <div className="relative">
                <input
                  type={showPass ? 'text' : 'password'}
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder="أدخل كلمة المرور..."
                  autoFocus
                  className="w-full rounded-2xl border border-slate-200 bg-white/85 px-4 py-3 pl-11 text-sm text-slate-900 outline-none transition focus:border-sky-500 focus:ring-4 focus:ring-sky-500/15 dark:border-white/15 dark:bg-slate-900/80 dark:text-white"
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {authError && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs font-bold text-rose-600 dark:text-rose-300">
                {authError}
              </div>
            )}

            <button
              type="submit"
              className="w-full rounded-2xl bg-gradient-to-l from-sky-600 to-teal-600 py-3.5 text-sm font-bold text-white shadow-lg shadow-sky-600/25 transition hover:from-sky-500 hover:to-teal-500"
            >
              دخول إلى لوحة الإدارة
            </button>
          </form>

          <div className="mt-6 text-center">
            <Link
              href="/"
              className="text-xs font-semibold text-slate-500 underline-offset-4 hover:text-sky-600 hover:underline dark:text-slate-400"
            >
              العودة إلى معرض المخططات الرئيسي
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen pb-16 arch-grid-bg">
      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-6 left-6 z-50 flex max-w-md items-center gap-2.5 rounded-2xl border border-white/40 bg-slate-900/90 px-4 py-3 text-xs font-bold text-white shadow-2xl backdrop-blur-xl dark:bg-white dark:text-slate-900">
          <CheckCircle2
            className={`h-4 w-4 shrink-0 ${
              toast.type === 'error'
                ? 'text-rose-400'
                : toast.type === 'info'
                ? 'text-sky-400'
                : 'text-emerald-400'
            }`}
          />
          <span>{toast.text}</span>
        </div>
      )}

      {/* Top Admin Header */}
      <header className="sticky top-0 z-30 border-b border-white/50 bg-white/75 backdrop-blur-2xl dark:border-white/10 dark:bg-slate-950/75">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-sky-600 to-teal-600 text-white shadow-md">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-extrabold text-slate-900 dark:text-white">
                إدارة المخططات ثلاثية الأبعاد
              </h1>
              <div className="flex items-center gap-2 text-xs">
                <span
                  className={`inline-flex items-center gap-1 font-semibold ${
                    backendStatus?.storageMode === 'supabase' || diskWritable
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  <HardDrive className="h-3.5 w-3.5" />
                  {backendStatus?.storageMode === 'supabase'
                    ? 'متصل بسحابة Supabase (تخزين دائم ومشترك لجميع المستخدمين)'
                    : diskWritable
                      ? 'حفظ مباشر في مجلد public/projects'
                      : backendStatus?.supabase.error
                        ? 'مشكلة في إعداد مفاتيح Supabase — راجع صندوق التشخيص أدناه'
                        : backendStatus?.supabase.configured &&
                            (!backendStatus.supabase.schemaReady ||
                              !backendStatus.supabase.bucketReady)
                          ? 'مربوط بـ Supabase — يلزم تنفيذ ملف SQL Migration لإنشاء الجدول والمخزن'
                          : backendStatus?.supabasePublicConfigured &&
                              !backendStatus?.supabase.configured
                            ? 'أضف مفتاح SUPABASE_SECRET_KEY في إعدادات الخادم لتفعيل التخزين السحابي'
                            : 'تخزين محلي في المتصفح (LocalStorage + IndexedDB)'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/"
              className="rounded-xl border border-slate-200/80 bg-white/80 px-3.5 py-2 text-xs font-bold text-slate-700 transition hover:bg-white dark:border-white/15 dark:bg-slate-900/80 dark:text-slate-200"
            >
              معاينة المعرض الرئيسي
            </Link>

            <button
              onClick={() => downloadProjectsJson(projects)}
              className="flex items-center gap-1.5 rounded-xl border border-sky-500/30 bg-sky-500/10 px-3.5 py-2 text-xs font-bold text-sky-700 transition hover:bg-sky-500/20 dark:text-sky-300"
              title="تنزيل ملف projects.json لوضعه في مجلد public/projects عند النشر"
            >
              <Download className="h-3.5 w-3.5" />
              <span>تصدير projects.json</span>
            </button>

            <button
              onClick={() => setShowPassSettings((v) => !v)}
              className="flex items-center gap-1.5 rounded-xl border border-slate-200/80 bg-white/80 px-3.5 py-2 text-xs font-bold text-slate-700 transition hover:bg-white dark:border-white/15 dark:bg-slate-900/80 dark:text-slate-200"
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span>تغيير كلمة المرور</span>
            </button>

            <button
              onClick={toggleTheme}
              className="rounded-xl border border-slate-200/80 bg-white/80 px-3 py-2 text-xs font-bold text-slate-700 dark:border-white/15 dark:bg-slate-900/80 dark:text-slate-200"
            >
              {theme === 'dark' ? 'فاتح' : 'داكن'}
            </button>

            <button
              onClick={handleLogout}
              className="flex items-center gap-1.5 rounded-xl bg-rose-500/10 px-3.5 py-2 text-xs font-bold text-rose-600 transition hover:bg-rose-500/20 dark:text-rose-300"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>خروج</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-8 px-4 pt-8 sm:px-6 lg:px-8">
        {/* Live Supabase Connection Diagnostics Banner (shown only until Supabase cloud mode is active) */}
        {backendStatus && backendStatus.storageMode !== 'supabase' && (
          <section className="rounded-3xl border border-amber-500/35 bg-amber-500/10 p-5 text-xs shadow-lg dark:border-amber-400/25 dark:bg-amber-950/30">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-extrabold text-amber-800 dark:text-amber-300">
                تشخيص ربط قاعدة بيانات Supabase (غير مكتمل بعد في هذه البيئة)
              </h2>
              <button
                type="button"
                onClick={refreshData}
                className="inline-flex items-center gap-1 rounded-xl border border-amber-500/35 bg-amber-500/15 px-3 py-1 text-[11px] font-bold text-amber-900 hover:bg-amber-500/25 dark:text-amber-200"
              >
                <RefreshCw className="h-3 w-3" />
                <span>إعادة الفحص الآن</span>
              </button>
            </div>

            {backendStatus.apiError ? (
              <p className="mt-2 font-bold text-rose-600 dark:text-rose-400">
                تعذر الوصول إلى واجهة الخادم (/api/admin/auth): {backendStatus.apiError} — تأكد من نشر التحديثات على Netlify أو استخدام خادم Next.js.
              </p>
            ) : (
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-xl border border-white/15 bg-white/60 px-3 py-2 dark:bg-slate-900/60">
                  <div className="font-mono text-[10px] text-slate-500">NEXT_PUBLIC_SUPABASE_URL</div>
                  <div
                    className={`mt-0.5 font-bold ${
                      (backendStatus.supabase.urlConfigured ?? backendStatus.supabasePublicConfigured)
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {(backendStatus.supabase.urlConfigured ?? backendStatus.supabasePublicConfigured)
                      ? '✓ مضبوط'
                      : '✗ مفقود'}
                  </div>
                </div>

                <div className="rounded-xl border border-white/15 bg-white/60 px-3 py-2 dark:bg-slate-900/60">
                  <div className="font-mono text-[10px] text-slate-500">NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</div>
                  <div
                    className={`mt-0.5 font-bold ${
                      (backendStatus.supabase.publishableConfigured ??
                        backendStatus.supabasePublicConfigured)
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {(backendStatus.supabase.publishableConfigured ??
                      backendStatus.supabasePublicConfigured)
                      ? '✓ مضبوط'
                      : '✗ مفقود'}
                  </div>
                </div>

                <div className="rounded-xl border border-white/15 bg-white/60 px-3 py-2 dark:bg-slate-900/60">
                  <div className="font-mono text-[10px] text-slate-500">SUPABASE_SECRET_KEY</div>
                  <div
                    className={`mt-0.5 font-bold ${
                      backendStatus.supabase.configured && backendStatus.supabase.adminPrivilegeOk !== false
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {backendStatus.supabase.configured && backendStatus.supabase.adminPrivilegeOk !== false
                      ? '✓ مضبوط وصالح'
                      : backendStatus.supabase.configured
                        ? '✗ مفتاح غير إداري (ليس Secret Key)'
                        : '✗ مفقود أو غير صالح'}
                  </div>
                </div>

                <div className="rounded-xl border border-white/15 bg-white/60 px-3 py-2 dark:bg-slate-900/60">
                  <div className="font-mono text-[10px] text-slate-500">الجداول + حاوية Storage</div>
                  <div
                    className={`mt-0.5 font-bold ${
                      backendStatus.supabase.schemaReady && backendStatus.supabase.bucketReady
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-amber-700 dark:text-amber-300'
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
              <p className="mt-2.5 rounded-xl bg-rose-500/10 px-3 py-2 font-bold text-rose-700 dark:text-rose-300">
                السبب المكتشف: {backendStatus.supabase.error}
              </p>
            )}

            {!backendStatus.supabasePublicConfigured && (
              <p className="mt-2 text-slate-700 dark:text-slate-300">
                ملاحظة: إذا كنت على Netlify وأضفت المتغيرات الآن، اضغط في Netlify على{' '}
                <strong dir="ltr">Deploys → Trigger deploy → Clear cache and deploy site</strong>{' '}
                لأن قيم <code dir="ltr">NEXT_PUBLIC_*</code> لا تُقرأ إلا أثناء عملية البناء.
              </p>
            )}
          </section>
        )}

        {/* Password Change Collapsible Panel */}
        {showPassSettings && (
          <section className="glass-panel rounded-3xl p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900 dark:text-white">
                <KeyRound className="h-5 w-5 text-sky-600" />
                <span>تعديل كلمة مرور لوحة التحكم</span>
              </h2>
              <button
                onClick={() => setShowPassSettings(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-900/5"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleChangePassword} className="grid grid-cols-1 gap-4 sm:grid-cols-4">
              <input
                type="password"
                value={currPassInput}
                onChange={(e) => setCurrPassInput(e.target.value)}
                placeholder="كلمة المرور الحالية"
                className="rounded-2xl border border-slate-200 bg-white/80 px-4 py-2.5 text-sm outline-none focus:border-sky-500 dark:border-white/15 dark:bg-slate-900/75 dark:text-white"
              />
              <input
                type="password"
                value={newPassInput}
                onChange={(e) => setNewPassInput(e.target.value)}
                placeholder="كلمة المرور الجديدة"
                className="rounded-2xl border border-slate-200 bg-white/80 px-4 py-2.5 text-sm outline-none focus:border-sky-500 dark:border-white/15 dark:bg-slate-900/75 dark:text-white"
              />
              <input
                type="password"
                value={confirmPassInput}
                onChange={(e) => setConfirmPassInput(e.target.value)}
                placeholder="تأكيد كلمة المرور"
                className="rounded-2xl border border-slate-200 bg-white/80 px-4 py-2.5 text-sm outline-none focus:border-sky-500 dark:border-white/15 dark:bg-slate-900/75 dark:text-white"
              />
              <button
                type="submit"
                className="rounded-2xl bg-sky-600 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-sky-700"
              >
                حفظ كلمة المرور
              </button>
            </form>
          </section>
        )}

        {/* Add / Edit Plan Form */}
        <section ref={formRef} className="glass-panel rounded-[2rem] p-6 sm:p-8 shadow-xl">
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-extrabold text-slate-900 dark:text-white">
                {editingId ? 'تعديل بيانات المخطط' : 'إضافة مخطط معماري جديد'}
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                ارفع مجلداً كاملاً أو اختر ملفات OBJ + MTL أو ملف HTML مستقل وحدد الشقق التابعة له.
              </p>
            </div>
            {editingId && (
              <button
                onClick={resetForm}
                className="flex items-center gap-1.5 rounded-xl border border-slate-300 px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-white/15 dark:text-slate-200 dark:hover:bg-white/10"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>إلغاء التعديل وإضافة جديد</span>
              </button>
            )}
          </div>

          <form onSubmit={handleSavePlan} className="space-y-6">
            {/* Folder / Drag-and-Drop Importer */}
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={async (e) => {
                e.preventDefault();
                const files = await extractFilesFromDataTransfer(e.dataTransfer);
                await handleFolderOrFilesPicked(files);
              }}
              className="rounded-3xl border-2 border-dashed border-sky-500/35 bg-sky-500/5 p-5 text-center transition hover:border-sky-500/60"
            >
              <FolderUp className="mx-auto h-9 w-9 text-sky-600 dark:text-sky-400" />
              <p className="mt-2 text-sm font-bold text-slate-800 dark:text-slate-100">
                اسحب ملفات المخطط أو المجلد هنا — أو اختر مجلداً كاملاً دفعة واحدة
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                يتعرف النظام تلقائياً على ملفات <code className="font-mono">.obj</code> و{' '}
                <code className="font-mono">.mtl</code> والخامات أو <code className="font-mono">.html</code> وصورة الغلاف ويستخرج أسماء الشقق.
              </p>

              <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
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
                  className="inline-flex items-center gap-2 rounded-xl bg-sky-600 px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-sky-700"
                >
                  <FolderUp className="h-4 w-4" />
                  <span>رفع مجلد مشروع كامل</span>
                </button>

                <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-300 bg-white/80 px-4 py-2 text-xs font-bold text-slate-700 transition hover:bg-white dark:border-white/15 dark:bg-slate-900/80 dark:text-slate-200">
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

            {/* Viewer Type Toggle + File Pickers */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <div className="space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                    نوع المخطط ثلاثي الأبعاد
                  </label>
                  <div className="grid grid-cols-2 gap-2 rounded-2xl bg-slate-900/5 p-1 dark:bg-white/5">
                    <button
                      type="button"
                      onClick={() => setForm((p) => ({ ...p, viewerType: 'obj' }))}
                      className={`flex items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-bold transition ${
                        form.viewerType === 'obj'
                          ? 'bg-sky-600 text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <Box className="h-4 w-4" />
                      <span>نموذج OBJ + MTL</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setForm((p) => ({ ...p, viewerType: 'html' }))}
                      className={`flex items-center justify-center gap-2 rounded-xl py-2.5 text-xs font-bold transition ${
                        form.viewerType === 'html'
                          ? 'bg-sky-600 text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <FileCode2 className="h-4 w-4" />
                      <span>ملف HTML مستقل</span>
                    </button>
                  </div>
                </div>

                {form.viewerType === 'obj' ? (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-bold text-slate-700 dark:text-slate-300">
                        ملف النموذج (.obj)
                      </label>
                      <input
                        type="text"
                        value={form.objFile}
                        onChange={(e) => setForm((p) => ({ ...p, objFile: e.target.value }))}
                        placeholder="/models/plan.obj"
                        className="mb-1.5 w-full rounded-xl border border-slate-200 bg-white/80 px-3 py-2 text-xs outline-none focus:border-sky-500 dark:border-white/15 dark:bg-slate-900/75 dark:text-white"
                      />
                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-bold text-sky-600 hover:underline dark:text-sky-400">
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
                      <label className="mb-1 block text-xs font-bold text-slate-700 dark:text-slate-300">
                        ملف الخامات (.mtl) اختياري
                      </label>
                      <input
                        type="text"
                        value={form.mtlFile}
                        onChange={(e) => setForm((p) => ({ ...p, mtlFile: e.target.value }))}
                        placeholder="/models/plan.mtl"
                        className="mb-1.5 w-full rounded-xl border border-slate-200 bg-white/80 px-3 py-2 text-xs outline-none focus:border-sky-500 dark:border-white/15 dark:bg-slate-900/75 dark:text-white"
                      />
                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-bold text-sky-600 hover:underline dark:text-sky-400">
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

                    <div className="sm:col-span-2 rounded-2xl border border-slate-200/80 bg-white/60 p-3 dark:border-white/10 dark:bg-slate-900/50">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-bold text-slate-700 dark:text-slate-200">
                            صور الخامات والمواد (Textures - PNG / JPG)
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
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
                        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-sky-600/15 px-3 py-1.5 text-[11px] font-bold text-sky-700 transition hover:bg-sky-600 hover:text-white dark:text-sky-300">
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
                        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span className="font-semibold text-slate-500 dark:text-slate-400">
                            خامات ملف MTL:
                          </span>
                          {expectedMtlTextures.map((texName) => {
                            const hasTex = textureBlobs.some(
                              (f) => f.name.toLowerCase() === texName.toLowerCase()
                            );
                            return (
                              <span
                                key={texName}
                                className={`rounded-lg px-2 py-0.5 font-mono text-[10px] font-bold ${
                                  hasTex
                                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                    : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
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
                    <label className="mb-1 block text-xs font-bold text-slate-700 dark:text-slate-300">
                      ملف HTML المستقل
                    </label>
                    <input
                      type="text"
                      value={form.htmlFile}
                      onChange={(e) => setForm((p) => ({ ...p, htmlFile: e.target.value }))}
                      placeholder="/projects/html-plans/plan.html"
                      className="mb-1.5 w-full rounded-xl border border-slate-200 bg-white/80 px-3 py-2 text-xs outline-none focus:border-sky-500 dark:border-white/15 dark:bg-slate-900/75 dark:text-white"
                    />
                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-bold text-sky-600 hover:underline dark:text-sky-400">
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
                  <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                        <Sparkles className="h-4 w-4" />
                        تم اكتشاف مجموعات داخل OBJ: {detectedObjGroups.join('، ')}
                      </span>
                      <button
                        type="button"
                        onClick={applyDetectedGroups}
                        className="rounded-lg bg-emerald-600 px-3 py-1 text-[11px] font-bold text-white hover:bg-emerald-700"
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
                    <label className="mb-1 block text-xs font-bold text-slate-700 dark:text-slate-300">
                      اسم المخطط / الكتلة *
                    </label>
                    <input
                      type="text"
                      value={form.name}
                      onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                      placeholder="مثال: برج النخيل - الكتلة أ"
                      required
                      className="w-full rounded-xl border border-slate-200 bg-white/80 px-3.5 py-2.5 text-sm outline-none focus:border-sky-500 dark:border-white/15 dark:bg-slate-900/75 dark:text-white"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-bold text-slate-700 dark:text-slate-300">
                      الطابق
                    </label>
                    <input
                      type="text"
                      value={form.floor}
                      onChange={(e) => setForm((p) => ({ ...p, floor: e.target.value }))}
                      placeholder="مثال: الدور الأول المتكرر"
                      className="w-full rounded-xl border border-slate-200 bg-white/80 px-3.5 py-2.5 text-sm outline-none focus:border-sky-500 dark:border-white/15 dark:bg-slate-900/75 dark:text-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-700 dark:text-slate-300">
                    وصف المخطط
                  </label>
                  <textarea
                    rows={2}
                    value={form.description}
                    onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
                    placeholder="وصف مختصر يظهر للعملاء في بطاقة المشروع..."
                    className="w-full rounded-xl border border-slate-200 bg-white/80 px-3.5 py-2 text-sm outline-none focus:border-sky-500 dark:border-white/15 dark:bg-slate-900/75 dark:text-white"
                  />
                </div>

                {/* Cover image selector */}
                <div className="flex flex-wrap items-center gap-4">
                  <div className="h-20 w-32 overflow-hidden rounded-2xl border border-slate-200 bg-slate-900 dark:border-white/15">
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
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                      صورة الغلاف
                    </label>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-slate-900/5 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-900/10 dark:bg-white/10 dark:text-slate-200">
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
                        className="rounded-xl border border-slate-200 bg-white/80 px-2.5 py-1.5 text-xs outline-none dark:border-white/15 dark:bg-slate-900/75 dark:text-white"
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

            {/* Apartments List Editor */}
            <div className="rounded-3xl border border-slate-200/70 bg-white/50 p-5 dark:border-white/10 dark:bg-white/5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                    قائمة الشقق الموجودة في المخطط ({form.apartments.length})
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    استخدم نفس أسماء المجموعات داخل ملف OBJ (مثل: apt1, apt1d, apt2, apt2d, apt3, apt4) لتفعيل التظليل والتركيز التلقائي.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleAddApartmentRow}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600/15 px-3 py-1.5 text-xs font-bold text-sky-700 hover:bg-sky-600/25 dark:text-sky-300"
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
                  className="flex-1 rounded-xl border border-slate-200 bg-white/85 px-3.5 py-2 font-mono text-xs outline-none focus:border-sky-500 dark:border-white/15 dark:bg-slate-900/75 dark:text-white"
                />
                <button
                  type="button"
                  onClick={handleApplyQuickApartments}
                  className="rounded-xl border border-sky-500/30 bg-sky-500/10 px-4 py-2 text-xs font-bold text-sky-700 hover:bg-sky-500/20 dark:text-sky-300"
                >
                  تحديث القائمة من الرموز
                </button>
              </div>

              {/* Editable Apartments Grid */}
              <div className="mt-4 space-y-3">
                {form.apartments.map((apt, idx) => (
                  <div
                    key={`${apt.id}-${idx}`}
                    className="space-y-3 rounded-2xl border border-slate-200/70 bg-white/75 p-3.5 dark:border-white/10 dark:bg-slate-900/65"
                  >
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-[10px] font-bold text-slate-500 dark:text-slate-400">
                          رمز المجموعة
                        </label>
                        <input
                          type="text"
                          dir="ltr"
                          value={apt.id}
                          onChange={(e) => updateApartmentRow(idx, { id: e.target.value })}
                          placeholder="apt1"
                          className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-white/10 dark:bg-slate-950 dark:text-white"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-[10px] font-bold text-slate-500 dark:text-slate-400">
                          اسم الشقة
                        </label>
                        <input
                          type="text"
                          value={apt.label}
                          onChange={(e) => updateApartmentRow(idx, { label: e.target.value })}
                          placeholder="شقة 1"
                          className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-white/10 dark:bg-slate-950 dark:text-white"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-[10px] font-bold text-emerald-700 dark:text-emerald-400">
                          مساحة الشقة (صافي)
                        </label>
                        <input
                          type="text"
                          value={apt.netArea ?? ''}
                          onChange={(e) => updateApartmentRow(idx, { netArea: e.target.value })}
                          placeholder="مثلاً: 100.9 م²"
                          className="w-full rounded-xl border border-emerald-500/30 bg-white px-2.5 py-1.5 text-xs focus:border-emerald-500 dark:border-emerald-500/30 dark:bg-slate-950 dark:text-white"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-[10px] font-bold text-sky-700 dark:text-sky-400">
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
                          className="w-full rounded-xl border border-sky-500/30 bg-white px-2.5 py-1.5 text-xs focus:border-sky-500 dark:border-sky-500/30 dark:bg-slate-950 dark:text-white"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-[10px] font-bold text-slate-500 dark:text-slate-400">
                          وصف إضافي / غرف
                        </label>
                        <input
                          type="text"
                          value={apt.rooms ?? ''}
                          onChange={(e) => updateApartmentRow(idx, { rooms: e.target.value })}
                          placeholder="3 غرف وصالة"
                          className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-white/10 dark:bg-slate-950 dark:text-white"
                        />
                      </div>

                      <div className="sm:col-span-2 flex items-end gap-1.5">
                        <div className="flex-1">
                          <label className="mb-1 block text-[10px] font-bold text-slate-500 dark:text-slate-400">
                            الحالة
                          </label>
                          <select
                            value={apt.status ?? 'available'}
                            onChange={(e) =>
                              updateApartmentRow(idx, { status: e.target.value as ApartmentStatus })
                            }
                            className="w-full rounded-xl border border-slate-200 bg-white px-2 py-1.5 text-xs dark:border-white/10 dark:bg-slate-950 dark:text-white"
                          >
                            <option value="available">متاحة</option>
                            <option value="reserved">محجوزة</option>
                            <option value="sold">مباعة</option>
                          </select>
                        </div>
                        <button
                          type="button"
                          onClick={() => removeApartmentRow(idx)}
                          className="flex h-[30px] w-8 shrink-0 items-center justify-center rounded-xl text-rose-500 hover:bg-rose-500/10"
                          title="حذف الشقة"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    {/* Per-Apartment Manual Floor Prices */}
                    <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-2.5 dark:border-amber-400/20 dark:bg-amber-400/5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-extrabold text-amber-800 dark:text-amber-300">
                          الأسعار حسب الطابق / الدور ({apt.floorPrices?.length ?? 0})
                        </span>
                        <button
                          type="button"
                          onClick={() => addFloorPriceRow(idx)}
                          className="inline-flex items-center gap-1 rounded-lg border border-amber-500/35 bg-amber-500/15 px-2.5 py-1 text-[11px] font-bold text-amber-800 transition hover:bg-amber-500/25 dark:text-amber-200"
                        >
                          <Plus className="h-3 w-3" />
                          <span>إضافة طابق وسعر</span>
                        </button>
                      </div>

                      {apt.floorPrices && apt.floorPrices.length > 0 && (
                        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {apt.floorPrices.map((fp, pIdx) => {
                            const rowStatus: ApartmentStatus = fp.status ?? 'available';
                            const isSold = rowStatus === 'sold';
                            return (
                              <div
                                key={pIdx}
                                className={`flex flex-wrap items-center gap-1.5 rounded-xl border p-1.5 ${
                                  isSold
                                    ? 'border-rose-500/35 bg-rose-500/10 dark:border-rose-500/30 dark:bg-rose-950/35'
                                    : rowStatus === 'reserved'
                                      ? 'border-orange-500/35 bg-orange-500/10 dark:border-orange-500/30 dark:bg-orange-950/25'
                                      : 'border-amber-500/20 bg-white/90 dark:border-white/10 dark:bg-slate-950/90'
                                }`}
                              >
                                <input
                                  type="text"
                                  value={fp.floor}
                                  onChange={(e) =>
                                    updateFloorPriceRow(idx, pIdx, { floor: e.target.value })
                                  }
                                  placeholder="الطابق (مثلاً: الأول)"
                                  className="min-w-[90px] flex-1 rounded-lg border border-slate-200 bg-white/75 px-2 py-1 text-xs outline-none focus:border-amber-500 dark:border-white/10 dark:bg-slate-900/70 dark:text-white"
                                />

                                <select
                                  value={rowStatus}
                                  onChange={(e) =>
                                    updateFloorPriceRow(idx, pIdx, {
                                      status: e.target.value as ApartmentStatus,
                                    })
                                  }
                                  className={`rounded-lg border px-1.5 py-1 text-[11px] font-bold outline-none ${
                                    isSold
                                      ? 'border-rose-500/40 bg-rose-600 text-white'
                                      : rowStatus === 'reserved'
                                        ? 'border-orange-500/40 bg-amber-600 text-white'
                                        : 'border-slate-200 bg-white text-slate-700 dark:border-white/10 dark:bg-slate-900 dark:text-slate-200'
                                  }`}
                                >
                                  <option value="available">متاح (بسعر)</option>
                                  <option value="sold">مباع</option>
                                  <option value="reserved">محجوز</option>
                                </select>

                                {isSold ? (
                                  <span className="flex h-[26px] w-24 items-center justify-center rounded-lg bg-rose-500/15 px-2 text-[11px] font-extrabold text-rose-700 dark:text-rose-300">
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
                                    className="min-w-0 w-24 rounded-lg border border-slate-200 bg-white/75 px-2 py-1 text-xs font-bold outline-none focus:border-amber-500 dark:border-white/10 dark:bg-slate-900/70 dark:text-amber-300"
                                  />
                                )}

                                <button
                                  type="button"
                                  onClick={() => removeFloorPriceRow(idx, pIdx)}
                                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-rose-500 hover:bg-rose-500/10"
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
            <div className="flex flex-wrap items-center justify-between gap-4">
              <label className="flex cursor-pointer items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={form.visible}
                  onChange={(e) => setForm((p) => ({ ...p, visible: e.target.checked }))}
                  className="h-4 w-4 rounded accent-sky-600"
                />
                <span>إظهار المخطط مباشرة في الصفحة الرئيسية</span>
              </label>

              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-2xl bg-gradient-to-l from-sky-600 to-teal-600 px-6 py-3 text-sm font-bold text-white shadow-lg shadow-sky-600/25 transition hover:from-sky-500 hover:to-teal-500 disabled:opacity-60"
              >
                {saving ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                <span>{editingId ? 'حفظ التعديلات' : 'إضافة وحفظ المخطط'}</span>
              </button>
            </div>
          </form>
        </section>

        {/* Existing Plans List (Manage & Reorder) */}
        <section className="glass-panel rounded-[2rem] p-6 sm:p-8 shadow-xl">
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-extrabold text-slate-900 dark:text-white">
                المخططات المعروضة ({projects.length})
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                يمكنك إعادة ترتيب ظهور المخططات في الصفحة الرئيسية أو تعديلها أو حذفها.
              </p>
            </div>

            {hasOverrides && (
              <button
                onClick={handleResetOverrides}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs font-bold text-amber-700 transition hover:bg-amber-500/20 dark:text-amber-300"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>إلغاء تعديلات المتصفح والعودة للأصل</span>
              </button>
            )}
          </div>

          {loading ? (
            <div className="py-12 text-center text-sm text-slate-500">جاري تحميل القائمة...</div>
          ) : projects.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500">
              لا توجد مخططات حالياً. أضف أول مخطط من النموذج أعلاه.
            </div>
          ) : (
            <div className="space-y-3">
              {projects.map((plan, idx) => (
                <div
                  key={plan.id}
                  className="flex flex-col justify-between gap-4 rounded-2xl border border-slate-200/70 bg-white/75 p-4 transition hover:border-sky-400/50 sm:flex-row sm:items-center dark:border-white/10 dark:bg-slate-900/65"
                >
                  <div className="flex items-center gap-4">
                    {/* Order Controls */}
                    <div className="flex flex-col gap-1">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => handleMove(idx, -1)}
                        title="تحريك لأعلى"
                        className="rounded-lg border border-slate-200 p-1 text-slate-600 transition hover:bg-sky-50 disabled:opacity-30 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/10"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === projects.length - 1}
                        onClick={() => handleMove(idx, 1)}
                        title="تحريك لأسفل"
                        className="rounded-lg border border-slate-200 p-1 text-slate-600 transition hover:bg-sky-50 disabled:opacity-30 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/10"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="h-16 w-24 shrink-0 overflow-hidden rounded-xl bg-slate-900">
                      <ResolvedImage
                        src={plan.thumbnail}
                        alt={plan.name}
                        className="h-full w-full object-cover"
                      />
                    </div>

                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                          {plan.name}
                        </h3>
                        <span className="rounded-lg bg-sky-500/10 px-2 py-0.5 text-[10px] font-bold text-sky-700 dark:text-sky-300">
                          {plan.viewerType === 'html' ? 'HTML' : 'OBJ + MTL'}
                        </span>
                        {!plan.visible && (
                          <span className="rounded-lg bg-slate-500/15 px-2 py-0.5 text-[10px] font-bold text-slate-600 dark:text-slate-300">
                            مخفي
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        {plan.floor} • {plan.apartments.length} شقق
                      </p>
                    </div>
                  </div>

                  {/* Action Buttons */}
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/viewer/${encodeURIComponent(plan.id)}`}
                      target="_blank"
                      className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-white/10 dark:text-slate-200 dark:hover:bg-white/10"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>معاينة</span>
                    </Link>

                    <button
                      type="button"
                      onClick={() => handleToggleVisibility(plan)}
                      className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-white/10 dark:text-slate-200 dark:hover:bg-white/10"
                    >
                      {plan.visible ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      <span>{plan.visible ? 'إخفاء' : 'إظهار'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleEditPlan(plan)}
                      className="inline-flex items-center gap-1 rounded-xl bg-sky-500/15 px-3 py-1.5 text-xs font-bold text-sky-700 hover:bg-sky-500/25 dark:text-sky-300"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      <span>تعديل</span>
                    </button>

                    {confirmDeleteId === plan.id ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleDeletePlan(plan.id)}
                          className="rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-700"
                        >
                          تأكيد الحذف
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="rounded-xl border border-slate-300 px-2.5 py-1.5 text-xs font-bold text-slate-600 dark:border-white/15 dark:text-slate-300"
                        >
                          إلغاء
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(plan.id)}
                        className="inline-flex items-center gap-1 rounded-xl bg-rose-500/10 px-3 py-1.5 text-xs font-bold text-rose-600 hover:bg-rose-500/20 dark:text-rose-300"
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
