import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Minus, Plus, Pause, Play, RotateCcw } from 'lucide-react';
import type { Appearance } from '../core/appearance';
export function useMedia(query: string) {
  const [matched, setMatched] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const media = matchMedia(query);
    const update = () => setMatched(media.matches);
    media.addEventListener('change', update);
    update();
    return () => media.removeEventListener('change', update);
  }, [query]);
  return matched;
}

export function NexusLogo({ busy = false, className = '' }: { busy?: boolean; className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={'nexus-logo ' + className + (busy ? ' active' : '')}
      viewBox="0 0 180 180"
      fill="none"
      stroke="currentColor"
    >
      <g className="nexus-ring">
        <circle cx="90" cy="90" r="50" strokeWidth="2.6" strokeDasharray="82 9 43 12 56 12 42 14" />
        <circle cx="90" cy="90" r="41" strokeOpacity=".4" strokeDasharray="2 5" />
        <path d="M90 30v-7 M90 150v7 M30 90h-7 M150 90h7" strokeOpacity=".7" />
      </g>
      <g className="nexus-orbits">
        <ellipse cx="90" cy="90" rx="75" ry="21" transform="rotate(-45 90 90)" strokeWidth="2" />
        <ellipse cx="90" cy="90" rx="75" ry="21" transform="rotate(45 90 90)" strokeWidth="2" />
        {[45, 135, 225, 315].map((a) => (
          <circle
            key={a}
            cx={90 + 75 * Math.cos((a * Math.PI) / 180)}
            cy={90 + 75 * Math.sin((a * Math.PI) / 180)}
            r="3.8"
            fill="currentColor"
          />
        ))}
      </g>
      <g className="nexus-heart">
        <path d="M90 71 L107 81 V99 L90 109 L73 99 V81 Z" fill="var(--bg)" strokeWidth="2" />
        <path d="M90 79 L100 90 L90 101 L80 90 Z" fill="currentColor" />
      </g>
    </svg>
  );
}
export function Boot({ a, close }: { a: Appearance; close: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const closeRef = useRef(close);
  closeRef.current = close;
  const reduced = useMedia('(prefers-reduced-motion: reduce)');
  const duration =
    a.boot === 'instant' || a.profile === 'static' || reduced ? 0 : a.boot === 'quick' ? 550 : 2200;
  useEffect(() => {
    const timer = window.setTimeout(() => closeRef.current(), duration);
    return () => clearTimeout(timer);
  }, [duration]);
  useEffect(() => {
    const el = canvas.current,
      ctx = el?.getContext('2d');
    if (!el || !ctx || !a.rain || !duration || a.profile === 'performance') return;
    let frame = 0,
      last = 0,
      columns: number[][] = [];
    let w = 0,
      h = 0;
    const draw = (now: number) => {
      if (now - last < 45) {
        frame = requestAnimationFrame(draw);
        return;
      }
      last = now;
      const width = el.clientWidth,
        height = el.clientHeight;
      if (w !== width || h !== height) {
        w = width;
        h = height;
        el.width = w;
        el.height = h;
        columns = Array.from({ length: Math.ceil(w / 19) }, (_, i) => [
          Math.random() * h,
          1 + (i % 5) * 0.75,
        ]);
      }
      ctx.fillStyle = 'rgba(8,10,12,.24)';
      ctx.fillRect(0, 0, w, h);
      ctx.font = '12px "JetBrains Mono",monospace';
      columns.forEach((c, i) => {
        for (let j = 0; j < 9; j++) {
          const alpha = (1 - j / 9) * (0.15 + (i % 4) * 0.05);
          ctx.globalAlpha = alpha;
          ctx.fillStyle = a.accent;
          ctx.fillText(Math.random() > 0.5 ? '1' : '0', i * 19, c[0] - j * 16);
        }
        c[0] += c[1] * 6 * a.speed;
        if (c[0] > h + 145) c[0] = -Math.random() * 160;
      });
      ctx.globalAlpha = 1;
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [a.rain, a.accent, a.speed, a.profile, duration]);
  if (!duration) return null;
  return (
    <div
      className={'quantum-boot ' + (a.boot === 'quick' ? 'quick' : '')}
      role="dialog"
      aria-modal="true"
      aria-label="Abertura do Orbit"
    >
      <canvas ref={canvas} aria-hidden="true" />
      <div className="boot-grid" />
      <div className="boot-top">
        <span>ORBIT / INICIALIZAÇÃO</span>
        <span>VERSÃO 2.0</span>
      </div>
      <div className="boot-center">
        <NexusLogo />
        <strong>ORBIT</strong>
        <span>VÁRIOS MODELOS EM UM SÓ LUGAR.</span>
        <div className="boot-track">
          <i style={{ animationDuration: duration + 'ms' }} />
        </div>
        <small>CARREGANDO INTERFACE</small>
      </div>
      <button autoFocus className="secondary boot-skip" onClick={close}>
        Pular abertura
      </button>
    </div>
  );
}
// World-space geometry, perspective projection, and depth-sorted rasterization.
export function NexusScene({
  a,
  busy = false,
  children,
  styleName = '',
}: {
  a: Appearance;
  busy?: boolean;
  children?: ReactNode;
  styleName?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const phase = useRef(0);
  const diagram = Boolean(children);
  const [unavailable, setUnavailable] = useState(false);
  const [paused, setPaused] = useState(false);
  const [rate, setRate] = useState(0);
  const [zoom, setZoom] = useState(1);
  const view = useRef({ x: 0.35, y: 0.25, drag: false, px: 0, py: 0 });
  const reduced = useMedia('(prefers-reduced-motion: reduce)');
  const simple = a.profile === 'static' || a.profile === 'performance' || reduced;
  useEffect(() => {
    if (simple || !a.scene) return;
    const el = ref.current,
      ctx = el?.getContext('2d');
    if (!el || !ctx) {
      setUnavailable(true);
      return;
    }
    let id = 0,
      last = 0,
      time = phase.current,
      frames = 0,
      measure = performance.now(),
      quality = Math.min(a.resolution, a.profile === 'balanced' ? 1 : a.profile === 'premium' ? 1.5 : 2),
      slow = 0;
    let visible = true;
    let dirty = true;
    let lastView = '';
    const observer =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver((entries) => {
            visible = entries[0]?.isIntersecting ?? true;
          })
        : null;
    observer?.observe(el);
    type P = [number, number, number];
    const rotate = (p: P, x: number, y: number, z: number): P => {
      let [u, v, w] = p;
      [v, w] = [v * Math.cos(x) - w * Math.sin(x), v * Math.sin(x) + w * Math.cos(x)];
      [u, w] = [u * Math.cos(y) + w * Math.sin(y), -u * Math.sin(y) + w * Math.cos(y)];
      return [u * Math.cos(z) - v * Math.sin(z), u * Math.sin(z) + v * Math.cos(z), w];
    };
    function draw(now: number) {
      id = requestAnimationFrame(draw);
      if (!visible || document.hidden) {
        last = now;
        measure = now;
        frames = 0;
        return;
      }
      const cap = Math.min(a.fps, a.profile === 'immersive' ? 60 : 30);
      if (now - last < 1000 / cap - 1) return;
      if (paused) {
        const key = [view.current.x, view.current.y, el!.clientWidth, el!.clientHeight].join(':');
        if (!dirty && key === lastView) return;
        lastView = key;
        dirty = false;
      }
      const dt = Math.min((now - last) / 1000, 0.07);
      last = now;
      if (!paused && !view.current.drag) time += dt * a.speed * (busy ? 2.5 : 1);
      phase.current = time;
      const w = el!.clientWidth,
        h = el!.clientHeight;
      if (!w || !h) return;
      const d = Math.min(devicePixelRatio || 1, quality);
      if (el!.width !== Math.round(w * d) || el!.height !== Math.round(h * d)) {
        el!.width = Math.round(w * d);
        el!.height = Math.round(h * d);
      }
      ctx!.setTransform(d, 0, 0, d, 0, 0);
      ctx!.clearRect(0, 0, w, h);
      const cx = w / 2,
        cy = h / 2,
        s = Math.min(w, h) * (diagram ? 0.185 : 0.29) * zoom;
      const project = (p: P) => {
        const v = rotate(p, view.current.x, view.current.y, 0),
          k = 4.8 / (4.8 - v[2]);
        return [cx + v[0] * s * k, cy + v[1] * s * k, v[2], k];
      };
      const items: { z: number; paint: () => void }[] = [];
      const accent = a.accent;
      const glow = a.glow / 100;
      const segment = (p: P, q: P, col: string, thickness = 1) => {
        const u = project(p),
          v = project(q);
        items.push({
          z: (u[2] + v[2]) / 2,
          paint() {
            ctx!.strokeStyle = col;
            ctx!.lineWidth = thickness;
            ctx!.beginPath();
            ctx!.moveTo(u[0], u[1]);
            ctx!.lineTo(v[0], v[1]);
            ctx!.stroke();
          },
        });
      };
      const dot = (p: P, r: number, col: string) => {
        const u = project(p);
        items.push({
          z: u[2],
          paint() {
            ctx!.fillStyle = col;
            ctx!.shadowColor = accent;
            ctx!.shadowBlur = a.profile === 'immersive' ? 5 * glow : 0;
            ctx!.beginPath();
            ctx!.arc(u[0], u[1], r * u[3], 0, Math.PI * 2);
            ctx!.fill();
            ctx!.shadowBlur = 0;
          },
        });
      };
      const ringCount = a.sceneStyle === 'holographic' ? 5 : 4;
      const steps = quality < 1 ? 24 : 48;
      for (let k = 0; k < ringCount; k++) {
        const radius = 1 + k * 0.095;
        const pt = (ang: number) =>
          rotate(
            [radius * Math.cos(ang), radius * Math.sin(ang), 0],
            k * 0.73 + 0.3 + time * 0.13,
            k * 0.6 + time * 0.1,
            k * 0.7 + time * (k % 2 ? -0.2 : 0.21),
          );
        for (let j = 0; j < steps; j++) {
          if (j % 24 > 20) continue;
          segment(
            pt((j * 2 * Math.PI) / steps),
            pt(((j + 1) * 2 * Math.PI) / steps),
            k % 2 ? '#28D99488' : accent + 'B0',
            k === 0 ? 2.6 : 1.3,
          );
        }
        for (let j = k; j < a.nodes; j += ringCount) dot(pt(time * 0.7 + j * 2.4), 2.9, accent);
      }
      const vertices: P[] = [
        [0.44, 0, 0],
        [-0.44, 0, 0],
        [0, 0.44, 0],
        [0, -0.44, 0],
        [0, 0, 0.44],
        [0, 0, -0.44],
      ];
      const verts = vertices.map((v) => rotate(v, time * 0.35, time * 0.6, time * 0.17));
      const faces = [
        [0, 2, 4],
        [0, 4, 3],
        [0, 3, 5],
        [0, 5, 2],
        [1, 4, 2],
        [1, 3, 4],
        [1, 5, 3],
        [1, 2, 5],
      ];
      faces.forEach((face, i) => {
        const p = face.map((j) => project(verts[j]));
        items.push({
          z: p.reduce((sum, v) => sum + v[2], 0) / 3,
          paint() {
            ctx!.fillStyle =
              a.sceneStyle === 'holographic' ? accent + '25' : i % 2 ? '#24392C' : '#45643E';
            ctx!.strokeStyle = accent;
            ctx!.lineWidth = 1;
            ctx!.beginPath();
            p.forEach((u, j) => (j ? ctx!.lineTo(u[0], u[1]) : ctx!.moveTo(u[0], u[1])));
            ctx!.closePath();
            ctx!.fill();
            ctx!.stroke();
          },
        });
      });
      if (a.particles && a.profile !== 'balanced') {
        for (let i = 0; i < 16; i++) {
          const angle = i * 2.39996 + time * 0.1,
            v = 1 - (2 * (i + 0.5)) / 16,
            r = Math.sqrt(1 - v * v) * 0.68;
          dot([r * Math.cos(angle), v * 0.68, r * Math.sin(angle)], 0.7, accent + '88');
        }
      }
      items.sort((x, y) => x.z - y.z).forEach((o) => o.paint());
      frames++;
      if (!paused && now - measure > 1800) {
        const fps = (frames * 1000) / (now - measure);
        setRate(Math.round(fps));
        if (a.autoQuality && fps < cap * 0.7) {
          slow++;
          if (slow >= 2) {
            quality = Math.max(0.5, quality - 0.25);
            slow = 0;
          }
        } else slow = 0;
        frames = 0;
        measure = now;
      }
    }
    id = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(id);
      observer?.disconnect();
    };
  }, [a, busy, paused, zoom, simple, diagram]);
  if (simple || !a.scene || unavailable)
    return diagram ? (
      <p>Visualização 3D indisponível. Consulte a lista.</p>
    ) : (
      <NexusLogo busy={busy} className="scene-fallback" />
    );
  return (
    <div className={'nexus-scene ' + styleName}>
      <div className={diagram ? 'diagram-stage' : undefined}>
        <canvas
          ref={ref}
          aria-label="Nexus 3D interativo. Use as setas para girar."
          tabIndex={0}
          onKeyDown={(e) => {
            const moves: Record<string, [number, number]> = {
              ArrowLeft: [0, -0.15],
              ArrowRight: [0, 0.15],
              ArrowUp: [-0.15, 0],
              ArrowDown: [0.15, 0],
            };
            const m = moves[e.key];
            if (m) {
              e.preventDefault();
              view.current.x += m[0];
              view.current.y += m[1];
            }
          }}
          onPointerDown={(e) => {
            view.current.drag = true;
            view.current.px = e.clientX;
            view.current.py = e.clientY;
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            const v = view.current;
            if (v.drag) {
              v.y += (e.clientX - v.px) * 0.009;
              v.x += (e.clientY - v.py) * 0.009;
              v.px = e.clientX;
              v.py = e.clientY;
            }
          }}
          onPointerUp={() => {
            view.current.drag = false;
          }}
          onPointerCancel={() => {
            view.current.drag = false;
          }}
          onLostPointerCapture={() => {
            view.current.drag = false;
          }}
        />
        {children}
      </div>
      <div className="scene-tools">
        <button
          aria-label="Afastar"
          title="Afastar"
          disabled={zoom <= 0.65}
          onClick={() => setZoom((z) => Math.max(0.65, z - 0.1))}
        >
          <Minus />
        </button>
        <button
          aria-label="Aproximar"
          title="Aproximar"
          disabled={zoom >= 1.5}
          onClick={() => setZoom((z) => Math.min(1.5, z + 0.1))}
        >
          <Plus />
        </button>
        <button onClick={() => setPaused((p) => !p)}>
          {paused ? <Play /> : <Pause />}
          {paused ? 'Retomar' : 'Pausar'}
        </button>
        <button
          aria-label="Restaurar vista"
          title="Restaurar vista"
          onClick={() => {
            view.current.x = 0.35;
            view.current.y = 0.25;
            setZoom(1);
          }}
        >
          <RotateCcw />
        </button>
        {rate > 0 && !paused && <span aria-hidden="true">{rate} FPS</span>}
      </div>
    </div>
  );
}
