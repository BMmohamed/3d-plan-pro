'use client';

import React, { useEffect, useState } from 'react';
import { ArrowRight, Maximize2, Minimize2, FileCode2 } from 'lucide-react';
import type { ProjectPlan } from '@/types/project';
import { resolveAssetUrl } from '@/lib/indexedDbAssets';

interface HtmlViewerProps {
  project: ProjectPlan;
  onBack?: () => void;
}

export function HtmlViewer({ project, onBack }: HtmlViewerProps) {
  const [iframeSrc, setIframeSrc] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    let active = true;
    let blobUrlToRevoke: string | null = null;

    async function load() {
      setLoading(true);
      setErrorMsg(null);
      if (!project.htmlFile) {
        setErrorMsg('لم يتم ربط ملف HTML مستقل لهذا المخطط.');
        setLoading(false);
        return;
      }
      const res = await resolveAssetUrl(project.htmlFile);
      if (!active) {
        if (res.isBlob && res.url) URL.revokeObjectURL(res.url);
        return;
      }
      if (!res.url) {
        setErrorMsg('تعذر العثور على ملف HTML الخاص بالمخطط.');
        setLoading(false);
        return;
      }
      if (res.isBlob) blobUrlToRevoke = res.url;

      // Remote storage buckets (e.g. Supabase Storage) may serve HTML with a sandbox/text-plain header.
      // Fetch and wrap in a local text/html Blob so interactive JS viewers render properly.
      if (!res.isBlob && /^https?:\/\//i.test(res.url)) {
        try {
          const resp = await fetch(res.url);
          if (resp.ok) {
            const htmlText = await resp.text();
            if (!active) return;
            const htmlBlob = new Blob([htmlText], { type: 'text/html;charset=utf-8' });
            const objUrl = URL.createObjectURL(htmlBlob);
            blobUrlToRevoke = objUrl;
            setIframeSrc(objUrl);
            setLoading(false);
            return;
          }
        } catch {
          // Fallback to direct URL if fetch fails
        }
      }

      setIframeSrc(res.url);
      setLoading(false);
    }

    load();
    return () => {
      active = false;
      if (blobUrlToRevoke) URL.revokeObjectURL(blobUrlToRevoke);
    };
  }, [project.htmlFile]);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
        setIsFullscreen(true);
      } else {
        await document.exitFullscreen();
        setIsFullscreen(false);
      }
    } catch {
      // Ignore
    }
  };

  return (
    <div className="relative h-screen w-full overflow-hidden bg-[#1d1030]">
      {/* Floating Top Bar */}
      <div className="pointer-events-none fixed inset-x-0 top-0 z-30 flex items-center justify-between gap-3 p-4 sm:p-6">
        <div className="pointer-events-auto flex items-center gap-3">
          {onBack && (
            <button
              onClick={onBack}
              className="group flex items-center gap-2.5 rounded-2xl border border-[#c8a45e]/45 bg-[#1d1030]/85 px-4 py-2.5 text-sm font-bold text-[#f3eee6] shadow-xl backdrop-blur-xl transition-all hover:scale-[1.02] hover:bg-[#2a1945]"
            >
              <ArrowRight className="h-4 w-4 text-[#c8a45e] transition-transform group-hover:translate-x-0.5" />
              <span>العودة إلى الرئيسية</span>
            </button>
          )}

          <div className="hidden sm:flex items-center gap-2.5 rounded-2xl border border-[#c8a45e]/30 bg-[#1d1030]/80 px-4 py-2 text-[#f3eee6] shadow-lg backdrop-blur-xl">
            <FileCode2 className="h-4 w-4 text-[#c8a45e]" />
            <div>
              <h1 className="text-sm font-bold leading-tight">{project.name}</h1>
              <p className="text-[11px] text-[#c3b9d3]">{project.floor}</p>
            </div>
          </div>
        </div>

        <button
          onClick={toggleFullscreen}
          title="ملء الشاشة"
          className="pointer-events-auto flex h-10 w-10 items-center justify-center rounded-xl border border-[#c8a45e]/35 bg-[#1d1030]/85 text-[#e6c684] shadow-lg backdrop-blur-xl transition hover:bg-[#2a1945]"
        >
          {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
        </button>
      </div>

      {loading && (
        <div className="flex h-full items-center justify-center text-[#f3eee6]">
          <div className="h-10 w-10 animate-spin rounded-full border-4 border-[#c8a45e]/25 border-t-[#c8a45e]" />
        </div>
      )}

      {errorMsg && (
        <div className="flex h-full items-center justify-center p-6">
          <div className="max-w-md rounded-3xl border border-rose-500/30 bg-[#1d1030]/95 p-6 text-center text-[#f3eee6] backdrop-blur-xl">
            <h3 className="text-lg font-bold text-rose-400">تعذر عرض المخطط</h3>
            <p className="mt-2 text-sm text-[#c3b9d3]">{errorMsg}</p>
            {onBack && (
              <button
                onClick={onBack}
                className="mt-4 rounded-xl bg-gradient-to-l from-[#c8a45e] to-[#b08a42] px-5 py-2.5 text-sm font-extrabold text-[#1d1030] hover:brightness-105"
              >
                العودة إلى الرئيسية
              </button>
            )}
          </div>
        </div>
      )}

      {iframeSrc && !errorMsg && (
        <iframe
          src={iframeSrc}
          title={project.name}
          className="h-full w-full border-0"
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
        />
      )}
    </div>
  );
}
