'use client';

import React, { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { ArrowRight, Box } from 'lucide-react';
import type { ProjectPlan } from '@/types/project';
import { loadProjectById } from '@/lib/projectsStore';
import { ThreeViewer } from '@/components/ThreeViewer';
import { HtmlViewer } from '@/components/HtmlViewer';

export default function ViewerPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [project, setProject] = useState<ProjectPlan | null>(null);
  const [loading, setLoading] = useState(true);

  const projectId = params?.id ? decodeURIComponent(params.id) : '';

  useEffect(() => {
    let active = true;
    if (!projectId) {
      setLoading(false);
      return;
    }
    loadProjectById(projectId)
      .then((found) => {
        if (!active) return;
        setProject(found);
        setLoading(false);
      })
      .catch(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [projectId]);

  const handleBack = () => {
    router.push('/');
  };

  if (loading) {
    return (
      <div className="flex h-screen w-full flex-col items-center justify-center bg-slate-100 dark:bg-[#070d19]">
        <div className="h-12 w-12 animate-spin rounded-full border-4 border-sky-500/20 border-t-sky-600" />
        <p className="mt-4 text-sm font-bold text-slate-600 dark:text-slate-300">
          جاري تحميل عارض المخطط...
        </p>
      </div>
    );
  }

  if (!project) {
    return (
      <div className="flex h-screen w-full items-center justify-center bg-slate-100 p-6 dark:bg-[#070d19]">
        <div className="glass-panel max-w-md rounded-3xl p-8 text-center shadow-2xl">
          <Box className="mx-auto h-12 w-12 text-slate-400" />
          <h1 className="mt-4 text-xl font-extrabold text-slate-900 dark:text-white">
            المخطط غير موجود
          </h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
            ربما تم حذف هذا المخطط أو تعديل رابطه من لوحة الإدارة.
          </p>
          <button
            onClick={handleBack}
            className="mt-6 inline-flex items-center gap-2 rounded-2xl bg-sky-600 px-5 py-3 text-sm font-bold text-white transition hover:bg-sky-700"
          >
            <ArrowRight className="h-4 w-4" />
            <span>العودة إلى الرئيسية</span>
          </button>
        </div>
      </div>
    );
  }

  if (project.viewerType === 'html') {
    return <HtmlViewer project={project} onBack={handleBack} />;
  }

  return <ThreeViewer project={project} onBack={handleBack} />;
}
