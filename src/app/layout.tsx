import type { Metadata } from 'next';
import { Cairo } from 'next/font/google';
import './globals.css';
import { ThemeProvider } from '@/components/ThemeProvider';

const cairo = Cairo({
  subsets: ['arabic', 'latin'],
  weight: ['300', '400', '500', '600', '700', '800'],
  variable: '--font-cairo',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'سيتي سويد | مشروع مؤسسة السويد التجارية — المخططات ثلاثية الأبعاد',
  description:
    'عمارة أنيقة وحياة تختار تفاصيلها — استعرض المخططات المعمارية التفاعلية ثلاثية الأبعاد لمشروع سيتي سويد في مدينة الباب، تسويق شركة PRO العقارية.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ar" dir="rtl" suppressHydrationWarning className={`${cairo.variable} dark`}>
      <body className="min-h-screen bg-[#1E1530] text-[#FFFFFF] antialiased">
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
