'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { BookOpen, Download, MapPin, Phone, Search, X } from 'lucide-react';
import type { ProjectPlan } from '@/types/project';
import { loadAllProjects } from '@/lib/projectsStore';
import { ResolvedImage } from '@/components/ResolvedImage';

const BROCHURE_SLIDES = [
  { page: 1, title: 'الغلاف — مشروع سيتي سويد', short: 'الغلاف', src: '/projects/brochures/city-sweed/page-01.png' },
  { page: 2, title: 'المشروع والموقع — مدينة الباب', short: 'الموقع', src: '/projects/brochures/city-sweed/page-02.png' },
  { page: 3, title: 'المواصفات المعتمدة والتشطيبات', short: 'المواصفات', src: '/projects/brochures/city-sweed/page-03.png' },
  { page: 4, title: 'مخطط الكتلة الأولى (A + B)', short: 'كتلة A+B', src: '/projects/brochures/city-sweed/page-04.png' },
  { page: 5, title: 'مخطط الكتلة الثانية (C + D)', short: 'كتلة C+D', src: '/projects/brochures/city-sweed/page-05.png' },
  { page: 6, title: 'قائمة الأسعار — الطابق الأول', short: 'الطابق 1', src: '/projects/brochures/city-sweed/page-06.png' },
  { page: 7, title: 'قائمة الأسعار — الطابق الثاني', short: 'الطابق 2', src: '/projects/brochures/city-sweed/page-07.png' },
  { page: 8, title: 'قائمة الأسعار — الطابق الثالث', short: 'الطابق 3', src: '/projects/brochures/city-sweed/page-08.png' },
  { page: 9, title: 'قائمة الأسعار — الطابق الرابع', short: 'الطابق 4', src: '/projects/brochures/city-sweed/page-09.png' },
  { page: 10, title: 'قائمة الأسعار — الطابق الخامس', short: 'الطابق 5', src: '/projects/brochures/city-sweed/page-10.png' },
  { page: 11, title: 'تسهيلات الدفع والتواصل — PRO عقارات', short: 'التواصل', src: '/projects/brochures/city-sweed/page-11.png' },
];

export function PlanGallery() {
  const [projects, setProjects] = useState<ProjectPlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedFloor, setSelectedFloor] = useState<string>('الكل');
  const [brochureOpen, setBrochureOpen] = useState(false);
  const [brochureSlideIdx, setBrochureSlideIdx] = useState(0);

  useEffect(() => {
    let active = true;
    loadAllProjects()
      .then(({ projects: list }) => {
        if (!active) return;
        setProjects(list.filter((p) => p.visible !== false));
        setLoading(false);
      })
      .catch(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!brochureOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setBrochureOpen(false);
      if (e.key === 'ArrowLeft') {
        setBrochureSlideIdx((i) => Math.min(BROCHURE_SLIDES.length - 1, i + 1));
      }
      if (e.key === 'ArrowRight') {
        setBrochureSlideIdx((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [brochureOpen]);

  const floors = useMemo(() => {
    const unique = Array.from(new Set(projects.map((p) => p.floor).filter(Boolean)));
    return ['الكل', ...unique];
  }, [projects]);

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return projects.filter((p) => {
      const matchesFloor = selectedFloor === 'الكل' || p.floor === selectedFloor;
      const matchesQuery =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.floor.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.apartments.some(
          (a) => a.id.toLowerCase().includes(q) || a.label.toLowerCase().includes(q)
        );
      return matchesFloor && matchesQuery;
    });
  }, [projects, selectedFloor, searchQuery]);

  const activeSlide = BROCHURE_SLIDES[brochureSlideIdx] ?? BROCHURE_SLIDES[0];

  return (
    <div className="min-h-screen bg-[#1D1233] text-[#F7F2E8]">
      {/* 1. Header بلون داكن مميز عن الخلفية وحد ذهبي علوي */}
      <header className="sticky top-0 z-30 w-full border-b border-[#CBB07A]/40 bg-[#130B22] shadow-md shadow-black/25">
        <div className="mx-auto flex max-w-[1380px] items-center justify-between gap-4 px-5 py-4 sm:px-8 lg:px-12">
          <div className="flex items-center gap-3.5">
            <img
              src="/brand/pro-logo.png"
              alt="شعار PRO عقارات"
              className="h-11 w-11 object-contain sm:h-12 sm:w-12"
            />
            <div>
              <span className="block text-xl font-extrabold tracking-tight text-[#DFC080] sm:text-2xl">
                سيتي سويد
              </span>
              <span className="hidden text-xs text-[#A99EBE] sm:block">
                مشروع مؤسسة السويد التجارية · تسويق PRO عقارات
              </span>
            </div>
          </div>

          <div className="flex items-center gap-5">
            <a
              href="#plans-section"
              className="hidden text-sm font-semibold text-[#D0C6DF] transition-colors hover:text-[#DFC080] sm:inline"
            >
              المخططات 3D
            </a>
            <button
              type="button"
              onClick={() => {
                setBrochureSlideIdx(0);
                setBrochureOpen(true);
              }}
              className="inline-flex cursor-pointer items-center gap-2 rounded-sm border border-[#CBB07A]/60 bg-[#25183F] px-4 py-2 text-xs font-bold text-[#DFC080] transition-colors hover:bg-[#CBB07A] hover:text-[#130B22] sm:text-sm"
            >
              <BookOpen className="h-4 w-4" />
              <span>تصفح البروشور</span>
            </button>
          </div>
        </div>
      </header>

      <main>
        {/* 2. القسم الترحيبي المتوازن */}
        <section className="w-full bg-[#1D1233]">
          <div className="mx-auto grid max-w-[1380px] grid-cols-1 items-center gap-8 px-5 py-10 sm:px-8 sm:py-14 lg:grid-cols-12 lg:gap-12 lg:px-12">
            {/* عمود النصوص (جهة اليمين - 45%) */}
            <div className="flex flex-col justify-between lg:col-span-5">
              <div>
                <p className="border-r-2 border-[#CBB07A] pr-3 text-xs font-bold tracking-wide text-[#DFC080] sm:text-sm">
                  مشروع مؤسسة السويد التجارية
                </p>

                <h1 className="mt-4 text-3xl font-extrabold leading-[1.35] text-[#FFFFFF] sm:text-4xl lg:text-[2.6rem]">
                  عمارة أنيقة ..
                  <span className="mt-1 block text-[#DFC080]">وحياة تختار تفاصيلها</span>
                </h1>

                <p className="mt-4 max-w-lg text-sm leading-relaxed text-[#BEB4D0] sm:text-base">
                  استعرض مخططات الشقق السكنية ثلاثية الأبعاد مع جولة داخلية 360° ومعاينة دقيقة لتوزيع الغرف والمساحات.
                </p>

                <div className="mt-7 flex flex-wrap items-center gap-3.5">
                  <a
                    href="#plans-section"
                    className="inline-flex items-center gap-2 rounded-sm bg-[#CBB07A] px-5 py-2.5 text-sm font-extrabold text-[#130B22] transition-colors hover:bg-[#DFC080]"
                  >
                    <span>استعراض المخططات</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      setBrochureSlideIdx(4);
                      setBrochureOpen(true);
                    }}
                    className="cursor-pointer rounded-sm border border-[#CBB07A]/45 bg-[#261A3E] px-5 py-2.5 text-sm font-bold text-[#F7F2E8] transition-colors hover:border-[#CBB07A] hover:text-[#DFC080]"
                  >
                    مخططات البروشور
                  </button>
                </div>
              </div>

              {/* الموقع والتسويق */}
              <div className="mt-10 border-t border-[#CBB07A]/25 pt-5">
                <div className="flex items-center gap-2 text-sm font-bold text-[#FFFFFF]">
                  <MapPin className="h-4 w-4 text-[#CBB07A]" />
                  <span>مدينة الباب، بجانب كريم مول</span>
                </div>
                <p className="mt-1.5 text-xs text-[#A99EBE]">
                  التسويق: شركة PRO للاستثمار والتطوير العقاري
                </p>
              </div>
            </div>

            {/* عمود الصورة المعمارية (جهة اليسار - 55% بدون شارات فوق الصورة) */}
            <div className="lg:col-span-7">
              <div className="overflow-hidden rounded-md border border-[#CBB07A]/30 bg-[#130B22] shadow-lg shadow-black/35">
                <img
                  src="/brand/city-sweed-hero.jpg"
                  alt="المنظور الخارجي لمشروع سيتي سويد"
                  className="aspect-[16/10] w-full object-cover"
                />
              </div>
            </div>
          </div>
        </section>

        {/* 3. شريط أرقام المشروع بخلفية بنفسجية دافئة متباينة */}
        <section className="w-full border-y border-[#CBB07A]/25 bg-[#25183F]">
          <div className="mx-auto grid max-w-[1380px] grid-cols-2 sm:grid-cols-4">
            <div className="border-b border-l border-[#CBB07A]/20 px-5 py-5 text-center sm:border-b-0 sm:py-6">
              <span className="block text-2xl font-extrabold text-[#DFC080]">68</span>
              <span className="mt-1 block text-xs font-medium text-[#D7CFE4] sm:text-sm">
                شقة سكنية
              </span>
            </div>
            <div className="border-b border-[#CBB07A]/20 px-5 py-5 text-center sm:border-b-0 sm:border-l sm:py-6">
              <span className="block text-2xl font-extrabold text-[#FFFFFF]">6</span>
              <span className="mt-1 block text-xs font-medium text-[#D7CFE4] sm:text-sm">
                طوابق سكنية
              </span>
            </div>
            <div className="border-l border-[#CBB07A]/20 px-5 py-5 text-center sm:py-6">
              <span className="block text-2xl font-extrabold text-[#FFFFFF]">4</span>
              <span className="mt-1 block text-xs font-medium text-[#D7CFE4] sm:text-sm">
                مداخل بمصاعد
              </span>
            </div>
            <div className="px-5 py-5 text-center sm:py-6">
              <span dir="ltr" className="block text-2xl font-extrabold text-[#6FC4A2]">
                35,000$
              </span>
              <span className="mt-1 block text-xs font-medium text-[#D7CFE4] sm:text-sm">
                تبدأ الأسعار من
              </span>
            </div>
          </div>
        </section>

        {/* 4. قسم المخططات التفاعلية */}
        <section
          id="plans-section"
          className="mx-auto max-w-[1380px] px-5 py-12 sm:px-8 sm:py-16 lg:px-12"
        >
          {/* عنوان القسم وحقل البحث */}
          <div className="flex flex-col justify-between gap-5 border-b border-[#CBB07A]/20 pb-6 md:flex-row md:items-end">
            <div>
              <span className="text-xs font-bold tracking-wide text-[#CBB07A]">
                استكشاف الكتل والوحدات
              </span>
              <h2 className="mt-1 text-2xl font-extrabold text-[#FFFFFF] sm:text-3xl">
                المخططات المعمارية ثلاثية الأبعاد
              </h2>
            </div>

            <div className="relative w-full md:w-80">
              <Search className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#A99EBE]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ابحث باسم المشروع أو الطابق..."
                aria-label="بحث في المخططات"
                className="w-full rounded-sm border border-[#CBB07A]/30 bg-[#25183F] py-2.5 pr-10 pl-4 text-sm text-[#FFFFFF] placeholder-[#9D92B2] outline-none transition-colors focus:border-[#CBB07A]"
              />
            </div>
          </div>

          {/* تبويبات التصفية حسب الطابق */}
          {floors.length > 1 && (
            <div className="mt-6 flex flex-wrap items-center gap-6 border-b border-[#CBB07A]/15">
              {floors.map((floor) => {
                const active = selectedFloor === floor;
                return (
                  <button
                    key={floor}
                    type="button"
                    onClick={() => setSelectedFloor(floor)}
                    className={`-mb-px cursor-pointer pb-3 text-sm font-bold transition-colors ${
                      active
                        ? 'border-b-2 border-[#DFC080] text-[#DFC080]'
                        : 'border-b-2 border-transparent text-[#A99EBE] hover:text-[#FFFFFF]'
                    }`}
                  >
                    {floor}
                  </button>
                );
              })}
            </div>
          )}

          {/* حالة التحميل */}
          {loading && (
            <div className="mt-8 grid grid-cols-1 gap-7 md:grid-cols-2 lg:grid-cols-3">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="overflow-hidden rounded-md border border-[#CBB07A]/20 bg-[#25183F]"
                >
                  <div className="aspect-[16/10] w-full animate-pulse bg-[#2F204D]" />
                  <div className="p-5">
                    <div className="h-5 w-2/3 animate-pulse bg-[#2F204D]" />
                    <div className="mt-3 h-4 w-full animate-pulse bg-[#2F204D]" />
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* حالة عدم وجود نتائج */}
          {!loading && filteredProjects.length === 0 && (
            <div className="mt-8 rounded-md border border-[#CBB07A]/25 bg-[#25183F] px-6 py-14 text-center">
              <h3 className="text-lg font-bold text-[#FFFFFF]">
                لا توجد مخططات مطابقة لبحثك
              </h3>
              <p className="mt-1.5 text-sm text-[#A99EBE]">
                جرّب مسح كلمات البحث أو اختيار عرض جميع الطوابق.
              </p>
              {(searchQuery || selectedFloor !== 'الكل') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSelectedFloor('الكل');
                  }}
                  className="mt-5 cursor-pointer rounded-sm bg-[#CBB07A] px-5 py-2.5 text-sm font-bold text-[#130B22] transition-colors hover:bg-[#DFC080]"
                >
                  عرض جميع المخططات
                </button>
              )}
            </div>
          )}

          {/* شبكة المخططات (بطاقة واحدة نظيفة بسطح مميز بدون صناديق متداخلة أو شارات فوق الصورة) */}
          {!loading && filteredProjects.length > 0 && (
            <div className="mt-8 grid grid-cols-1 gap-7 md:grid-cols-2 lg:grid-cols-3">
              {filteredProjects.map((project) => (
                <Link
                  key={project.id}
                  href={`/viewer/${encodeURIComponent(project.id)}`}
                  className="group flex flex-col overflow-hidden rounded-md border border-[#CBB07A]/25 bg-[#25183F] transition-all duration-300 hover:-translate-y-1 hover:border-[#CBB07A]/70 hover:bg-[#2B1D48]"
                >
                  <div className="aspect-[16/10] w-full overflow-hidden bg-[#130B22]">
                    <ResolvedImage
                      src={project.thumbnail}
                      alt={project.name}
                      className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                    />
                  </div>

                  <div className="flex flex-1 flex-col justify-between p-5">
                    <div>
                      <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                        <span className="text-[#CBB07A]">{project.floor}</span>
                        <span className="text-[#6FC4A2]">{project.apartments.length} شقق</span>
                      </div>

                      <h3 className="mt-2 text-lg font-extrabold text-[#FFFFFF] transition-colors group-hover:text-[#DFC080]">
                        {project.name}
                      </h3>

                      <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-[#B8AEC8] sm:text-sm">
                        {project.description}
                      </p>
                    </div>

                    <div className="mt-5 flex items-center justify-between border-t border-[#CBB07A]/20 pt-4">
                      <span className="text-xs text-[#A99EBE]">عرض تفاعلي 3D</span>
                      <span className="rounded-sm bg-[#CBB07A]/15 px-3.5 py-1.5 text-xs font-bold text-[#DFC080] transition-colors group-hover:bg-[#CBB07A] group-hover:text-[#130B22]">
                        استعراض المخطط 3D ←
                      </span>
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </section>
      </main>

      {/* عارض البروشور التفاعلي */}
      {brochureOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0D0718]/90 p-3 sm:p-6"
          onClick={() => setBrochureOpen(false)}
        >
          <div
            className="flex h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-md border border-[#CBB07A]/40 bg-[#1D1233] text-[#FFFFFF] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#CBB07A]/25 bg-[#130B22] px-5 py-3.5">
              <div>
                <h3 className="text-sm font-bold text-[#FFFFFF] sm:text-base">
                  {activeSlide.title}
                </h3>
                <p className="mt-0.5 text-xs text-[#A99EBE]">
                  صفحة {brochureSlideIdx + 1} من {BROCHURE_SLIDES.length}
                </p>
              </div>

              <div className="flex items-center gap-3">
                <a
                  href="/projects/brochures/city-sweed.pdf"
                  download="سيتي-سويد-البروشور.pdf"
                  className="inline-flex items-center gap-1.5 rounded-sm border border-[#CBB07A]/50 bg-[#25183F] px-3 py-1.5 text-xs font-bold text-[#DFC080] transition-colors hover:bg-[#CBB07A] hover:text-[#130B22]"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>تحميل PDF</span>
                </a>
                <button
                  type="button"
                  onClick={() => setBrochureOpen(false)}
                  aria-label="إغلاق البروشور"
                  className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-sm border border-white/15 bg-[#25183F] text-[#F7F2E8] transition-colors hover:border-rose-400/50 hover:text-rose-200"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Slide Viewport */}
            <div className="relative flex min-h-0 flex-1 items-center justify-center bg-[#150D26] p-4 sm:p-6">
              <img
                src={activeSlide.src}
                alt={activeSlide.title}
                className="max-h-full max-w-full rounded-sm object-contain shadow-xl"
              />

              <button
                type="button"
                disabled={brochureSlideIdx === 0}
                onClick={() => setBrochureSlideIdx((i) => Math.max(0, i - 1))}
                aria-label="الصفحة السابقة"
                className="absolute right-4 top-1/2 flex h-10 w-10 -translate-y-1/2 cursor-pointer items-center justify-center rounded-sm border border-[#CBB07A]/40 bg-[#130B22]/90 text-lg text-[#DFC080] transition-colors hover:bg-[#CBB07A] hover:text-[#130B22] disabled:opacity-25"
              >
                ›
              </button>

              <button
                type="button"
                disabled={brochureSlideIdx === BROCHURE_SLIDES.length - 1}
                onClick={() =>
                  setBrochureSlideIdx((i) => Math.min(BROCHURE_SLIDES.length - 1, i + 1))
                }
                aria-label="الصفحة التالية"
                className="absolute left-4 top-1/2 flex h-10 w-10 -translate-y-1/2 cursor-pointer items-center justify-center rounded-sm border border-[#CBB07A]/40 bg-[#130B22]/90 text-lg text-[#DFC080] transition-colors hover:bg-[#CBB07A] hover:text-[#130B22] disabled:opacity-25"
              >
                ‹
              </button>
            </div>

            {/* Page Selector Tabs */}
            <div className="flex items-center gap-4 overflow-x-auto border-t border-[#CBB07A]/25 bg-[#130B22] px-5 py-3">
              {BROCHURE_SLIDES.map((slide, idx) => {
                const selected = idx === brochureSlideIdx;
                return (
                  <button
                    key={slide.page}
                    type="button"
                    onClick={() => setBrochureSlideIdx(idx)}
                    className={`shrink-0 cursor-pointer pb-1 text-xs font-semibold transition-colors ${
                      selected
                        ? 'border-b-2 border-[#DFC080] text-[#DFC080]'
                        : 'border-b-2 border-transparent text-[#A99EBE] hover:text-[#FFFFFF]'
                    }`}
                  >
                    {slide.page}. {slide.short}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Footer مطابق للهيدر بلون داكن مميز (بدون رابط إدارة) */}
      <footer className="border-t border-[#CBB07A]/30 bg-[#130B22]">
        <div className="mx-auto flex max-w-[1380px] flex-col items-center justify-between gap-4 px-5 py-6 text-center sm:flex-row sm:px-8 sm:text-right lg:px-12">
          <div className="flex items-center gap-3">
            <img
              src="/brand/pro-logo.png"
              alt="PRO عقارات"
              className="h-9 w-9 object-contain"
            />
            <div>
              <div className="text-sm font-bold text-[#F7F2E8]">
                سيتي سويد — مشروع مؤسسة السويد التجارية
              </div>
              <div className="text-xs text-[#A99EBE]">
                تسويق شركة PRO للاستثمار والتطوير العقاري · مدينة الباب، بجانب كريم مول
              </div>
            </div>
          </div>

          <div
            dir="ltr"
            className="flex flex-wrap items-center justify-center gap-4 text-xs font-bold text-[#DFC080]"
          >
            <span className="inline-flex items-center gap-1.5">
              <Phone className="h-3.5 w-3.5" />
              +963 968 626 234
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Phone className="h-3.5 w-3.5" />
              +963 938 888 117
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}
