import type { Metadata } from 'next';
import { Inter, Press_Start_2P } from 'next/font/google';
import { Snowfall } from '@/components/Snowfall';
import './globals.css';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter' });
const pressStart = Press_Start_2P({ subsets: ['latin'], weight: '400', variable: '--font-press-start' });

export const metadata: Metadata = {
  title: 'The Night Workshop',
  description: 'Elves build it, Krampus tries to break it, only what survives ships.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${pressStart.variable}`}>
      <body className="min-h-screen font-sans antialiased">
        <Snowfall />
        <div className="relative z-10">{children}</div>
      </body>
    </html>
  );
}
