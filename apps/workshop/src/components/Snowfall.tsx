'use client';

import { useEffect, useRef } from 'react';

interface Flake {
  x: number;
  y: number;
  r: number;
  v: number;
  drift: number;
}

/** A light snowfall behind the layout. Off under prefers-reduced-motion. */
export function Snowfall() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    let raf = 0;
    let flakes: Flake[] = [];

    const resize = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
      const count = Math.round((canvas.width * canvas.height) / 22_000);
      flakes = Array.from({ length: count }, () => ({
        x: Math.random() * canvas.width,
        y: Math.random() * canvas.height,
        r: 0.6 + Math.random() * 1.8,
        v: 0.2 + Math.random() * 0.6,
        drift: Math.random() * Math.PI * 2,
      }));
    };

    const frame = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = 'rgba(242, 244, 255, 0.55)';
      for (const f of flakes) {
        f.y += f.v;
        f.drift += 0.01;
        f.x += Math.sin(f.drift) * 0.3;
        if (f.y > canvas.height + 4) {
          f.y = -4;
          f.x = Math.random() * canvas.width;
        }
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      }
      raf = requestAnimationFrame(frame);
    };

    const start = () => {
      cancelAnimationFrame(raf);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (media.matches) return;
      resize();
      raf = requestAnimationFrame(frame);
    };

    start();
    window.addEventListener('resize', start);
    media.addEventListener('change', start);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', start);
      media.removeEventListener('change', start);
    };
  }, []);

  return <canvas ref={ref} aria-hidden="true" className="pointer-events-none fixed inset-0 z-0" />;
}
