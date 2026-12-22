import type { Locator, Page } from 'playwright-core';
import { VIDEO, VIDEO_PREFIX, bearing, sleep } from './env.js';
import type { Pt } from './env.js';

/**
 * Map lens. Reads places off the screen the way a person does, by comparing them
 * with the satellite picture behind. The scale comes from the picture tiles
 * themselves (their address says which part of the Earth they show), so a mistake
 * in how the product positions things cannot hide in our own arithmetic.
 */
interface Scale {
  z: number;
  x0: number;
  y0: number;
  size: number;
}
export class MapLens {
  constructor(private page: Page) {}

  private read(): Promise<Scale | null> {
    return this.page.evaluate(() => {
      const best = { w: 0, s: null as Scale | null };
      for (const img of document.querySelectorAll<HTMLImageElement>('img[src*="/vt/"], img[src*="tile"]')) {
        // Either …&x=1&y=2&z=3 or …/3/1/2.png
        const alt = img.src.match(/\/(\d+)\/(\d+)\/(\d+)(?:\.\w+)?$/);
        const n = (k: string, i: number) => Number(img.src.match(new RegExp(`[?&/]${k}=(\\d+)`))?.[1] ?? alt?.[i]);
        const [z, x, y] = [n('z', 1), n('x', 2), n('y', 3)];
        const r = img.getBoundingClientRect();
        if (![z, x, y].every(Number.isFinite) || r.width < 2) continue;
        const layer = Number(getComputedStyle(img.parentElement?.parentElement ?? img).zIndex) || 0;
        const seen = r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight ? layer + 1 : 0;
        if (seen > best.w) {
          best.w = seen;
          best.s = { z, x0: r.left - x * r.width, y0: r.top - y * r.height, size: r.width };
        }
      }
      return best.s;
    });
  }
  /** Waits until the map stops moving. */
  async scale(): Promise<Scale> {
    let last = await this.read();
    for (let i = 0; i < 40; i++) {
      await sleep(120);
      const now = await this.read();
      if (now && last && now.z === last.z && Math.abs(now.x0 - last.x0) < 0.5 && Math.abs(now.size - last.size) < 0.01) return now;
      last = now;
    }
    throw new Error('the map never settled');
  }
  private toPt = (s: Scale, x: number, y: number): Pt => {
    const n = s.size * 2 ** s.z;
    return {
      lng: ((x - s.x0) / n) * 360 - 180,
      lat: (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y - s.y0)) / n))) * 180) / Math.PI,
    };
  };
  async pixel(p: Pt): Promise<{ x: number; y: number }> {
    const s = await this.scale();
    const n = s.size * 2 ** s.z;
    const φ = (p.lat * Math.PI) / 180;
    return { x: s.x0 + ((p.lng + 180) / 360) * n, y: s.y0 + ((1 - Math.asinh(Math.tan(φ)) / Math.PI) / 2) * n };
  }
  /** The place on Earth behind one pixel of the screen. */
  async point(x: number, y: number): Promise<Pt> {
    return this.toPt(await this.scale(), x, y);
  }
  /** Where the round symbol called `name` is. `tip`: the thing has a point at its lower end, like a pin. */
  async where(name: RegExp, tip = false): Promise<Pt | null> {
    const el = this.page.locator('.map').getByLabel(name).locator('b').first();
    if (!(await el.count())) return null;
    const s = await this.scale();
    const r = await el.boundingBox();
    return r && this.toPt(s, r.x + r.width / 2, tip ? r.y + r.height : r.y + r.height / 2);
  }
  /** What is written next to the symbol called `name`. */
  async label(name: RegExp): Promise<string> {
    const el = this.page.locator('.map').getByLabel(name).first();
    return (await el.count()) ? (await el.innerText()).replace(/\s+/g, ' ') : 'not on the map';
  }
  /** What the middle of the map shows. */
  async middle(): Promise<Pt> {
    const r = await this.page.getByRole('application', { name: /map/i }).boundingBox();
    if (!r) throw new Error('there is no map on the screen');
    return this.point(r.x + r.width / 2, r.y + r.height / 2);
  }
  /** Corners of every drawn shape with this name. */
  async shapes(name: RegExp): Promise<Pt[][]> {
    const s = await this.scale();
    const all = await this.page
      .locator('.map path')
      .and(this.page.getByLabel(name))
      .evaluateAll((els) =>
        els.map((el) => {
          const m = (el as SVGPathElement).getScreenCTM();
          const n = ((el.getAttribute('d') ?? '').match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
          const out: Array<[number, number]> = [];
          for (let i = 0; m && i + 1 < n.length; i += 2) {
            const p = new DOMPoint(n[i], n[i + 1]).matrixTransform(m);
            out.push([p.x, p.y]);
          }
          return out;
        }),
      );
    return all.map((pts) => pts.map(([x, y]) => this.toPt(s, x, y)));
  }
  /** Compass direction of a drawn view cone, from the corner nearest the drone to the far edge. */
  async coneBearing(name: RegExp, drone: Pt): Promise<number | null> {
    const [pts] = await this.shapes(name);
    if (!pts || pts.length < 3) return null;
    const d = (p: Pt) => Math.hypot(p.lat - drone.lat, p.lng - drone.lng);
    const apex = [...pts].sort((a, b) => d(a) - d(b))[0];
    const far = pts.filter((p) => p !== apex);
    const mid = { lat: far.reduce((a, p) => a + p.lat, 0) / far.length, lng: far.reduce((a, p) => a + p.lng, 0) / far.length };
    return bearing(apex, mid);
  }
}

/** A small grey thumbnail of what a video element shows right now. */
const look = (v: Locator): Promise<number[] | null> =>
  v.evaluate((el) => {
    const video = el as HTMLVideoElement;
    if (!video.videoWidth) return null;
    const c = document.createElement('canvas');
    c.width = 32;
    c.height = 18;
    const g = c.getContext('2d', { willReadFrequently: true });
    if (!g) return null;
    g.drawImage(video, 0, 0, 32, 18);
    const d = g.getImageData(0, 0, 32, 18).data;
    const out: number[] = [];
    for (let i = 0; i < d.length; i += 4) out.push((d[i] + d[i + 1] + d[i + 2]) / 3);
    return out;
  }, undefined, { timeout: 2000 });
const differ = (a: number[], b: number[]) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;

/**
 * Video lens. Watches the same drones through the video server's own player and
 * asks: whose picture is this really?
 */
export class VideoLens {
  private refs = new Map<string, Page>();
  constructor(private open: () => Promise<Page>) {}

  private async reference(id: string): Promise<number[]> {
    let p = this.refs.get(id);
    if (!p) {
      p = await this.open();
      await p.goto(`${VIDEO}/${VIDEO_PREFIX}${id}/?controls=false&muted=true&autoplay=true`);
      this.refs.set(id, p);
    }
    const until = Date.now() + 12_000;
    while (Date.now() < until) {
      const got = await look(p.locator('video')).catch(() => null);
      if (got && got.some((v) => v > 8)) return got;
      await sleep(250);
    }
    throw new Error(`the video server's own player shows nothing for ${id}`);
  }
  /** Best match among `ids`, or null while the picture fits none clearly. */
  async whose(shown: Locator, ids: string[]): Promise<{ id: string | null; note: string }> {
    const refs = await Promise.all(ids.map((id) => this.reference(id)));
    const mine = await look(shown);
    if (!mine || !mine.some((v) => v > 8)) return { id: null, note: 'no picture' };
    const scored = ids.map((id, i) => ({ id, d: differ(mine, refs[i]) })).sort((a, b) => a.d - b.d);
    const note = scored.map((s) => `${s.id}: ${s.d.toFixed(1)}`).join(', ');
    return { id: scored[1].d - scored[0].d > 6 ? scored[0].id : null, note };
  }
  /** Whether the picture changes over `ms`. */
  async moves(shown: Locator, ms = 1200): Promise<boolean> {
    const a = await look(shown);
    await sleep(ms);
    const b = await look(shown);
    return !!a && !!b && differ(a, b) > 0.4;
  }
}
