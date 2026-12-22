/** Where the product and the world it runs in are. Nothing here says anything about bugs. */
const env = process.env;
export const APP = env.APP_URL ?? 'http://localhost:4020';
/** The simulator's control desk: the tester's source of truth about the world, and its way to break it. */
export const WORLD = env.WORLD_URL ?? 'http://localhost:4000';
/** The video server's own player, to compare the product's picture with. */
export const VIDEO = env.VIDEO_URL ?? 'http://localhost:8889';
export const VIDEO_PREFIX = env.VIDEO_PATH_PREFIX ?? '';
export const OPERATOR_KEY = env.OPERATOR_KEY ?? 'cockpit-demo';

export interface Pt {
  lat: number;
  lng: number;
}
const R = 6371000;
const rad = (d: number) => (d * Math.PI) / 180;
export const metres = (a: Pt, b: Pt): number => Math.hypot(rad(b.lat - a.lat), rad(b.lng - a.lng) * Math.cos(rad(a.lat))) * R;
/** `east` and `north` in metres. */
export const shift = (p: Pt, east: number, north: number): Pt => ({
  lat: p.lat + (north / R) * (180 / Math.PI),
  lng: p.lng + (east / (R * Math.cos(rad(p.lat)))) * (180 / Math.PI),
});
export const bearing = (a: Pt, b: Pt): number => ((Math.atan2(rad(b.lng - a.lng) * Math.cos(rad(a.lat)), rad(b.lat - a.lat)) * 180) / Math.PI + 360) % 360;
export const turn = (a: number, b: number): number => Math.abs(((a - b + 540) % 360) - 180);
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
