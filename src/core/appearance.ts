import { localKey } from './session';
export const APPEARANCE_KEY = 'orbit-appearance-v1';
export const themes = {
  nexus: ['#0B0E12', '#101419', '#191F26', '#F4F7FA', '#99A4B1', '#262D36', '#76ECD4'],
  amoled: ['#000000', '#101010', '#242424', '#F5F5F5', '#A6A6A6', '#343434', '#B6E878'],
  light: ['#EEF1F3', '#FFFFFF', '#E4E9E8', '#192126', '#52616A', '#C6D0D3', '#096B5F'],
  holo: ['#04110C', '#10271E', '#173B2B', '#EAFFEF', '#A0C4B0', '#294D3C', '#28D994'],
  carbon: ['#17191D', '#22252A', '#2C3138', '#F1F4F6', '#A2AAB6', '#393E44', '#D4D7DF'],
} as const;
export type Theme = keyof typeof themes;
export type Profile = 'static' | 'performance' | 'balanced' | 'premium' | 'immersive';
export interface Appearance {
  theme: Theme;
  accent: string;
  profile: Profile;
  boot: 'full' | 'quick' | 'instant';
  glow: number;
  glass: number;
  radius: number;
  font: number;
  lineHeight: number;
  density: 'compact' | 'normal' | 'spacious';
  speed: number;
  particles: boolean;
  grid: boolean;
  rain: boolean;
  scene: boolean;
  homeScene: boolean;
  sceneStyle: 'quantum' | 'holographic';
  nodes: number;
  fps: number;
  resolution: number;
  autoQuality: boolean;
  sidebar: boolean;
  panel: boolean;
  sideWidth: number;
  panelWidth: number;
  chatWidth: number;
  customBg: string;
  customPanel: string;
  customText: string;
  customColors: boolean;
  name: string;
}
export const defaultAppearance = (light = false): Appearance => ({
  theme: light ? 'light' : 'nexus',
  accent: themes[light ? 'light' : 'nexus'][6],
  profile: 'balanced',
  boot: 'instant',
  glow: 65,
  glass: 25,
  radius: 12,
  font: 16,
  lineHeight: 1.75,
  density: 'normal',
  speed: 1,
  particles: true,
  grid: true,
  rain: true,
  scene: true,
  homeScene: false,
  sceneStyle: 'quantum',
  nodes: 12,
  fps: 60,
  resolution: 1.5,
  autoQuality: true,
  sidebar: true,
  panel: false,
  sideWidth: 268,
  panelWidth: 280,
  chatWidth: 820,
  customBg: '#080A0C',
  customPanel: '#111619',
  customText: '#F1F4F6',
  customColors: false,
  name: '',
});
const hex = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const clamp = (v: unknown, d: number, min: number, max: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : d;
const pick = <T extends string>(v: unknown, options: readonly T[], d: T): T =>
  options.includes(v as T) ? (v as T) : d;
export function parseAppearance(raw: unknown, light = false): Appearance {
  const d = defaultAppearance(light);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return d;
  const r = raw as Record<string, unknown>;
  const theme = pick(r.theme, Object.keys(themes) as Theme[], d.theme);
  return {
    ...d,
    theme,
    accent: hex(r.accent) ? r.accent : themes[theme][6],
    profile: pick(r.profile, ['static', 'performance', 'balanced', 'premium', 'immersive'], d.profile),
    boot: pick(r.boot, ['full', 'quick', 'instant'], d.boot),
    density: pick(r.density, ['compact', 'normal', 'spacious'], d.density),
    sceneStyle: pick(r.sceneStyle, ['quantum', 'holographic'], d.sceneStyle),
    glow: clamp(r.glow, d.glow, 0, 100),
    glass: clamp(r.glass, d.glass, 0, 70),
    radius: clamp(r.radius, d.radius, 0, 24),
    font: clamp(r.font, d.font, 12, 22),
    lineHeight: clamp(r.lineHeight, d.lineHeight, 1.4, 2.2),
    speed: clamp(r.speed, d.speed, 0.25, 2),
    nodes: Math.round(clamp(r.nodes, d.nodes, 4, 24)),
    fps: Math.round(clamp(r.fps, d.fps, 20, 144)),
    resolution: clamp(r.resolution, d.resolution, 0.5, 2),
    sideWidth: clamp(r.sideWidth, d.sideWidth, 200, 360),
    panelWidth: clamp(r.panelWidth, d.panelWidth, 230, 400),
    chatWidth: clamp(r.chatWidth, d.chatWidth, 560, 1200),
    ...Object.fromEntries(
      (
        [
          'particles',
          'grid',
          'rain',
          'scene',
          'homeScene',
          'autoQuality',
          'sidebar',
          'panel',
          'customColors',
        ] as const
      ).map((k) => [k, typeof r[k] === 'boolean' ? r[k] : d[k]]),
    ),
    customBg: hex(r.customBg) ? r.customBg : d.customBg,
    customPanel: hex(r.customPanel) ? r.customPanel : d.customPanel,
    customText: hex(r.customText) ? r.customText : d.customText,
    name: typeof r.name === 'string' ? r.name.slice(0, 48) : '',
  };
}
export function readAppearance(light = false) {
  try {
    return parseAppearance(JSON.parse(localStorage.getItem(localKey(APPEARANCE_KEY)) || 'null'), light);
  } catch {
    return defaultAppearance(light);
  }
}
export function writeAppearance(a: Appearance) {
  localStorage.setItem(localKey(APPEARANCE_KEY), JSON.stringify(parseAppearance(a)));
}
export function luminance(hex: string) {
  const c = hex
    .slice(1)
    .match(/../g)!
    .map((x) => parseInt(x, 16) / 255)
    .map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
export function contrast(a: string, b: string) {
  const x = luminance(a),
    y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
export function applyAppearance(a: Appearance) {
  const root = document.documentElement,
    t = themes[a.theme],
    bg = a.customColors ? a.customBg : t[0],
    panel = a.customColors ? a.customPanel : t[1],
    fg = a.customColors ? a.customText : t[3];
  root.dataset.appearance = a.theme;
  root.dataset.profile = a.profile;
  root.dataset.density = a.density;
  root.dataset.grid = String(a.grid);
  root.dataset.particles = String(a.particles);
  const vars: Record<string, string> = {
    '--bg': bg,
    '--side': panel,
    '--surface': a.customColors ? panel : t[2],
    '--hover': `color-mix(in srgb, ${fg} 8%, ${panel})`,
    '--text': fg,
    '--muted': a.customColors ? fg : t[4],
    '--line': t[5],
    '--accent': a.accent,
    '--accent-text':
      contrast(a.accent, '#080A0C') >= contrast(a.accent, '#FFFFFF') ? '#080A0C' : '#FFFFFF',
    '--glow': String(a.glow / 100),
    '--glass': String(a.glass / 100),
    '--radius': a.radius + 'px',
    '--chat-font': a.font + 'px',
    '--chat-line': String(a.lineHeight),
    '--motion-speed': String(1 / a.speed),
    '--side-width': a.sideWidth + 'px',
    '--panel-width': a.panelWidth + 'px',
    '--chat-width': a.chatWidth + 'px',
  };
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  root.style.colorScheme = a.theme === 'light' ? 'light' : 'dark';
}
