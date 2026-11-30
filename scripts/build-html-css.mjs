import fs from 'node:fs';
import path from 'node:path';
import { compile, optimize } from '@tailwindcss/node';

const htmlPath = path.join(process.cwd(), 'public', 'projects', 'html-plans', 'first-project.html');
const html = fs.readFileSync(htmlPath, 'utf8');

const candidates = new Set();
for (const m of html.matchAll(/class="([^"]+)"/g)) {
  for (const cls of m[1].split(/\s+/)) {
    if (cls) candidates.add(cls);
  }
}

const dynamicClasses = [
  'opacity-0',
  'hidden',
  'flex',
  'block',
  'bg-sky-600',
  'text-white',
  'shadow-md',
  'shadow-sky-600/25',
  'text-slate-700',
  'cursor-grab',
  'cursor-move',
  'ml-12',
  'whitespace-nowrap',
  'leading-tight',
  'px-2.5',
  'py-1.5',
  'py-0.5',
  'px-1',
  'bg-emerald-500/15',
  'text-emerald-700',
  'text-[11px]',
  'text-[10px]',
  'text-slate-900',
  'text-slate-600',
  'shadow-lg',
  'shadow-sky-900/15',
  'hover:border-sky-500',
  'hover:bg-white',
  'rounded-xl',
  'bg-emerald-600',
  'hover:bg-emerald-700',
  'bg-amber-600',
  'hover:bg-amber-700',
  'w-64',
  'sm:w-72',
  'w-80',
  'sm:w-[440px]',
  'cursor-crosshair',
  'opacity-60',
  'opacity-100',
  'pointer-events-none',
  'pointer-events-auto',
  'bg-[#1d1030]',
  'bg-[#2a1945]',
  'bg-[#c8a45e]',
  'text-[#1d1030]',
  'text-[#e6c684]',
  'text-[#f3eee6]',
  'border-[#c8a45e]',
  'border-white/10',
  'ring-2',
  'ring-[#c8a45e]/60',
  'pt-14',
  'sm:pt-16',
  'bg-[#c8a45e]/20',
  'bg-[#1d1030]/75',
  'hover:border-[#c8a45e]/60',
  'bg-white/5',
  'h-11',
  'w-20',
];
for (const c of dynamicClasses) candidates.add(c);

const cssInput = '@import "tailwindcss";\n@custom-variant dark (&:where(.dark, .dark *));\n';
const compiled = await compile(cssInput, { base: process.cwd(), onDependency: () => {} });
const rawCss = compiled.build([...candidates]);
const minCss = optimize(rawCss, { minify: true }).code;

fs.mkdirSync(path.join(process.cwd(), 'public', 'vendor'), { recursive: true });
fs.writeFileSync(path.join(process.cwd(), 'public', 'vendor', 'first-project.css'), minCss, 'utf8');
console.log('Compiled public/vendor/first-project.css ->', minCss.length, 'bytes');
