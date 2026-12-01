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
  title: 'شركة PRO للاستثمار والتطوير العقاري | المخططات المعمارية ثلاثية الأبعاد',
  description:
    'شركة PRO للاستثمار والتطوير العقاري — استعرض المخططات المعمارية التفاعلية ثلاثية الأبعاد وجولات 360° للوحدات السكنية.',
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
