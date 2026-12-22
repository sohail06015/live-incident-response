import type { Browser, BrowserContext, Locator, Page, WebSocketRoute } from 'playwright-core';
import { APP, OPERATOR_KEY, sleep } from './env.js';
import type { Pt } from './env.js';
import { MapLens } from './lenses.js';

export type Device = 'desktop' | 'tablet' | 'phone' | 'small phone';
const VIEW: Record<Device, { width: number; height: number }> = {
  desktop: { width: 1440, height: 900 },
  tablet: { width: 820, height: 1100 },
  phone: { width: 390, height: 844 },
  'small phone': { width: 320, height: 568 },
};
export const WORDS = /\b(Live|Delayed|Stale|Disconnected|Unavailable)\b/;

export interface Did {
  at: number;
  who: string;
  what: string;
}
type Link = 'good' | 'cut' | 'cannot hear';

const rx = (s: string) => new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');

/**
 * Somebody using the product on their own device. Methods are what a person
 * intends ("tell everyone", "see who is here"); how that maps to buttons is found
 * through visible names and roles, never through the product's code.
 */
export class Person {
  readonly map: MapLens;
  readonly problems: string[] = [];
  /** Everything the server sent to this device, seen from outside the page. */
  readonly heard: Array<{ at: number; text: string }> = [];
  readonly said: string[] = [];
  readonly requests: Array<{ url: string; method: string; headers: Record<string, string>; body: string | null }> = [];
  socketUrl = '';
  private link: Link = 'good';
  private wire: WebSocketRoute | null = null;
  private holes = new Set<WebSocketRoute>();

  private constructor(
    readonly name: string,
    readonly device: Device,
    readonly ctx: BrowserContext,
    readonly page: Page,
    private log: Did[],
  ) {
    this.map = new MapLens(page);
  }

  static async create(browser: Browser, log: Did[], name: string, device: Device, at?: Pt): Promise<Person> {
    const mobile = device !== 'desktop';
    const ctx = await browser.newContext({
      viewport: VIEW[device],
      hasTouch: mobile,
      isMobile: mobile,
      deviceScaleFactor: 1,
      locale: 'en-GB',
      acceptDownloads: true,
      ...(at ? { geolocation: { latitude: at.lat, longitude: at.lng, accuracy: 5 }, permissions: ['geolocation'] } : {}),
    });
    // The TypeScript runner wraps functions in a helper that pages do not have.
    await ctx.addInitScript('globalThis.__name = (f) => f');
    // Desks in daylight, phones at night: as if this phone's owner had chosen the dark screen before.
    if (device === 'phone' || device === 'small phone') await ctx.addInitScript("try { localStorage['lir:theme'] ??= '\"dark\"' } catch {}");
    // The product reads orders out loud. Nine test phones doing that would be a nuisance.
    await ctx.addInitScript('if (globalThis.speechSynthesis) speechSynthesis.speak = () => undefined');
    ctx.setDefaultTimeout(10_000);
    const page = await ctx.newPage();
    const p = new Person(name, device, ctx, page, log);
    page.on('pageerror', (e) => p.problems.push(e.message));
    page.on('request', (r) => {
      if (/\/api\//.test(r.url())) p.requests.push({ url: r.url(), method: r.method(), headers: r.headers(), body: r.postData() });
    });
    await page.routeWebSocket(/socket\.io/, (ws) => p.carry(ws));
    return p;
  }

  did(what: string): void {
    this.log.push({ at: Date.now(), who: this.name, what });
  }

  // --- Their network ---------------------------------------------------------
  private carry(ws: WebSocketRoute): void {
    if (this.link === 'cut') {
      void ws.close({ code: 1001 }).catch(() => undefined);
      return;
    }
    this.socketUrl = ws.url();
    const server = ws.connectToServer();
    this.wire = server;
    this.holes.add(ws);
    ws.onMessage((m) => {
      if (this.link === 'cut') return;
      this.said.push(String(m));
      server.send(m);
    });
    server.onMessage((m) => {
      if (this.link !== 'good') return;
      this.heard.push({ at: Date.now(), text: String(m) });
      ws.send(m);
    });
  }
  /** Walks into a dead spot: nothing in, nothing out, and nobody tells the app. */
  async loseSignal(): Promise<void> {
    this.did('loses signal');
    this.link = 'cut';
    await this.ctx.setOffline(true);
  }
  /** What they send arrives, what comes back does not. */
  loseReplies(): void {
    this.did('has a one-way connection: replies do not reach them');
    this.link = 'cannot hear';
  }
  async regainSignal(): Promise<void> {
    this.did('has signal again');
    this.link = 'good';
    await this.ctx.setOffline(false);
    // The old connection died in the dead spot, as it would on a real network.
    for (const ws of this.holes) await ws.close({ code: 1001 }).catch(() => undefined);
    this.holes.clear();
  }
  /** Sends something over their own connection that the app would not, as a modified app could. */
  sendRaw(message: string): void {
    this.did('sends a request their app has no button for');
    this.wire?.send(message);
  }
  /** The phone closes the app, or its battery dies. */
  async closeApp(): Promise<void> {
    this.did('closes the app');
    this.lastUrl = this.page.url();
    await this.page.goto('about:blank');
  }
  async reopenApp(): Promise<void> {
    this.did('opens the app again');
    await this.page.goto(this.lastUrl);
    await this.inside();
  }
  /** Goes into a cellar: the phone still has signal but no longer knows where it is. */
  async losePosition(): Promise<void> {
    this.did('loses the position, not the signal');
    await this.ctx.setGeolocation(null);
  }
  private lastUrl = '';
  async walkTo(at: Pt): Promise<void> {
    this.did(`walks to ${at.lat.toFixed(5)}, ${at.lng.toFixed(5)}`);
    await this.ctx.setGeolocation({ latitude: at.lat, longitude: at.lng, accuracy: 5 });
  }

  // --- Getting in ------------------------------------------------------------
  /** Opens the front page. The first time it asks for a name, and for nothing else. */
  async frontPage(): Promise<void> {
    await this.page.goto(APP);
    const name = this.page.getByLabel(/your name/i);
    const key = this.page.getByLabel(/operator key/i);
    const start = this.page.getByRole('button', { name: /start an incident/i });
    await name.or(key).or(start).first().waitFor();
    if (await name.isVisible()) {
      await name.fill(this.name);
      await this.page.getByRole('button', { name: /show me what is happening/i }).click();
      await key.or(start).first().waitFor();
    }
    // Only a server that was locked on purpose.
    if (await key.isVisible()) {
      await key.fill(OPERATOR_KEY);
      await this.page.getByRole('button', { name: /continue/i }).click();
    }
    await start.waitFor();
  }
  async startForm(role = 'Drone team'): Promise<void> {
    await this.frontPage();
    await this.page.getByRole('combobox', { name: /here as/i }).selectOption(role);
    await this.page.getByRole('button', { name: /start an incident/i }).click();
    await this.page.getByRole('heading', { name: /start an incident/i }).waitFor();
  }
  /** Goes into a running incident from the front page, without a link. */
  async goIn(incident: string, role = 'Other'): Promise<void> {
    await this.frontPage();
    await this.page.getByRole('combobox', { name: /here as/i }).selectOption(role);
    const list = this.page.getByRole('list', { name: 'Happening now' });
    await list.getByRole('button').first().waitFor();
    const find = this.page.getByRole('textbox', { name: /find in happening/i });
    if (await find.count()) await find.fill(incident);
    this.did(`sees “${incident}” on the front page and goes in`);
    await list.getByRole('button', { name: rx(incident) }).click();
    await this.inside();
  }
  /** Starts an incident and returns the link to share. */
  async startIncident(name: string, center: Pt, drones: string[] = []): Promise<string> {
    await this.startForm();
    this.did(`starts the incident “${name}”`);
    const { page } = this;
    await page.getByLabel(/what is happening/i).fill(name);
    await page.getByLabel(/position/i).fill(`${center.lat}, ${center.lng}`);
    await page.getByRole('checkbox').first().waitFor();
    await page.getByRole('button', { name: /choose none/i }).click();
    for (const d of drones) await page.getByRole('checkbox', { name: d, exact: true }).check();
    await page.getByRole('button', { name: /start incident/i }).click();
    return this.inviteLink();
  }
  /** Finds a closed incident in the list, by typing its name when the list is long. */
  async openRecord(name: string): Promise<void> {
    this.did(`looks for the closed record “${name}”`);
    const link = this.page.getByRole('list', { name: 'Closed records' }).getByRole('link', { name: rx(name) });
    await this.page.getByRole('list', { name: 'Closed records' }).getByRole('link').first().waitFor();
    const find = this.page.getByRole('textbox', { name: /find in closed/i });
    if (await find.count()) await find.fill(name);
    await link.click();
  }
  async inviteLink(): Promise<string> {
    await this.page.getByRole('button', { name: /invite/i }).click();
    const link = await this.page.getByRole('textbox', { name: /invite link/i }).inputValue();
    await this.close();
    return link;
  }
  async close(): Promise<void> {
    await this.page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  }
  async fillIn(link: string, role = 'Fire'): Promise<Locator> {
    await this.page.goto(link);
    await this.page.getByLabel(/your name/i).fill(this.name);
    await this.page.getByRole('radio', { name: role, exact: true }).click();
    return this.page.getByRole('button', { name: /^join/i });
  }
  async join(link: string, role = 'Fire'): Promise<void> {
    const button = await this.fillIn(link, role);
    this.did(`opens the link and joins as ${role}`);
    await button.click();
    await this.inside();
  }
  async inside(): Promise<void> {
    await this.page.getByRole('application', { name: /map/i }).waitFor();
  }

  // --- Looking around --------------------------------------------------------
  async go(tab: 'Map' | 'Talk' | 'Drones' | 'People' | 'Brief'): Promise<void> {
    // Where there is room for it, the map or the list is simply there and has no tab.
    const t = this.page.getByRole('tab', { name: new RegExp(`^${tab}`) });
    if (this.device !== 'phone' && this.device !== 'small phone' && !(await t.count())) return;
    if ((await t.getAttribute('aria-selected')) !== 'true') await t.click();
  }
  async peopleHere(): Promise<string[]> {
    await this.go('People');
    return this.page.getByRole('list', { name: 'People here' }).getByRole('listitem').allInnerTexts();
  }
  async peopleWhoLeft(): Promise<string[]> {
    await this.go('People');
    return this.page.getByRole('list', { name: /people who left/i }).getByRole('listitem').allInnerTexts();
  }
  /** Messages, photos and requests as they read on screen, oldest first. */
  async feed(): Promise<string[]> {
    await this.go('Talk');
    return this.page.getByRole('list', { name: 'Conversation' }).locator('> li').allInnerTexts();
  }
  async about(text: string): Promise<string[]> {
    return (await this.feed()).filter((t) => t.includes(text));
  }
  async openDrone(name: string): Promise<void> {
    this.did(`opens ${name}`);
    await this.go('Drones');
    await this.page.getByRole('list', { name: 'Drones' }).getByRole('button', { name: rx(name) }).click();
    const all = this.drone(name).getByText('Everything this drone reports');
    await all.waitFor();
    if (!(await all.evaluate((e) => e.closest('details')?.open))) await all.click();
  }
  drone(name: string): Locator {
    return this.page.getByRole('region', { name: rx(`${name} details`) });
  }
  /** One block of a drone's details, e.g. Battery, as text. */
  async block(drone: string, title: string): Promise<string> {
    const b = this.drone(drone).getByRole('region', { name: title, exact: true });
    return (await b.count()) ? (await b.innerText()).replace(/\s+/g, ' ') : 'not on the screen';
  }
  async videoLabel(drone: string): Promise<string> {
    return (await this.drone(drone).getByRole('figure').innerText()).replace(/\s+/g, ' ');
  }
  video(drone: string): Locator {
    return this.drone(drone).locator('video');
  }
  ownLink(): Promise<string> {
    return this.page.getByRole('status', { name: /your connection/i }).innerText();
  }
  text(): Promise<string> {
    return this.page.locator('body').innerText();
  }

  // --- Doing things ----------------------------------------------------------
  async say(text: string, opts: { to?: string; mustConfirm?: boolean } = {}): Promise<void> {
    await this.go('Talk');
    this.did(`writes “${text}” to ${opts.to ?? 'everyone'}${opts.mustConfirm ? ', must confirm' : ''}`);
    const { page } = this;
    const to = page.getByRole('combobox', { name: /^to/i });
    const wanted = opts.to ? rx(opts.to) : /everyone/i;
    const label = (await to.locator('option').allTextContents()).find((o) => wanted.test(o));
    if (!label) throw new Error(`cannot address ${opts.to}: not in the list`);
    await to.selectOption({ label });
    if (opts.mustConfirm) await page.getByRole('checkbox', { name: /must confirm/i }).check();
    await page.getByRole('textbox', { name: 'Message' }).fill(text);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
  }
  order(): Locator {
    return this.page.getByRole('alertdialog');
  }
  async confirm(): Promise<void> {
    this.did('confirms the order');
    await this.order().getByRole('button').first().click();
  }
  async tapMap(p: Pt): Promise<void> {
    await this.go('Map');
    const { x, y } = await this.map.pixel(p);
    if (this.device === 'desktop') await this.page.mouse.click(x, y);
    else await this.page.touchscreen.tap(x, y);
    await sleep(60);
  }
  /** Draws a no-go area, a line or a place, and names it. */
  async mark(kind: 'Place' | 'Line' | 'Area', points: Pt[], label: string): Promise<void> {
    await this.go('Map');
    this.did(`marks a${kind === 'Area' ? ' no-go area' : ` ${kind.toLowerCase()}`} “${label}”`);
    await this.page.getByRole('group', { name: /point something out/i }).getByRole('button', { name: kind }).click();
    await this.draw(kind, points);
    await this.page.getByRole('dialog').getByRole('textbox').fill(label);
    await this.page.getByRole('dialog').getByRole('button', { name: /show to everyone/i }).click();
  }
  private async draw(kind: string, points: Pt[]): Promise<void> {
    for (const p of points) await this.tapMap(p);
    if (kind !== 'Place') await this.page.getByRole('button', { name: 'Done' }).click();
  }
  /** Redraws an area they marked before. `on` is a spot inside it to tap. */
  async redraw(label: string, on: Pt, points: Pt[]): Promise<void> {
    this.did(`moves the area “${label}”`);
    await this.tapMap(on);
    await this.page.getByRole('dialog', { name: rx(label) }).getByRole('button', { name: /redraw/i }).click();
    await this.draw('Area', points);
    await this.page.getByRole('button', { name: /replace the old/i }).click();
  }
  async askDrone(at: Pt, question: string): Promise<void> {
    await this.go('Map');
    this.did(`asks the drone team “${question}” about ${at.lat.toFixed(5)}, ${at.lng.toFixed(5)}`);
    await this.page.getByRole('button', { name: /ask drone/i }).click();
    await this.tapMap(at);
    await this.page.getByRole('dialog').getByRole('textbox').fill(question);
    await this.page.getByRole('button', { name: /send to the drone team/i }).click();
  }
  async sharePhoto(jpeg: Buffer, caption: string): Promise<void> {
    await this.go('Map');
    this.did(`shares a photo “${caption}”`);
    await this.page.getByRole('button', { name: 'Photo' }).click();
    const d = this.page.getByRole('dialog');
    await d.locator('input[type=file]').setInputFiles({ name: 'scene.jpg', mimeType: 'image/jpeg', buffer: jpeg });
    await d.getByRole('textbox').fill(caption);
    await d.getByRole('button', { name: /share with everyone/i }).click();
    await d.waitFor({ state: 'detached' });
  }
  private async menu(item: RegExp, sure?: RegExp): Promise<void> {
    await this.page.getByRole('button', { name: 'More' }).click();
    await this.page.getByRole('menuitem', { name: item }).click();
    if (sure) await this.page.getByRole('dialog').getByRole('button', { name: sure }).click();
  }
  async leave(): Promise<void> {
    this.did('leaves');
    await this.menu(/^leave/i, /^leave/i);
  }
  /** Ends an incident that is still running, if it is theirs to end. */
  async tidyUp(): Promise<void> {
    if (this.page.isClosed() || !(await this.page.getByRole('application', { name: /map/i }).count())) return;
    const d = this.page.getByRole('dialog');
    if (await d.count()) await this.page.keyboard.press('Escape');
    const quick = { timeout: 1500 };
    await this.page.getByRole('button', { name: 'More' }).click(quick);
    const end = this.page.getByRole('menuitem', { name: /end incident/i });
    if (!(await end.count())) return;
    await end.click(quick);
    await d.getByRole('button', { name: /end for everyone/i }).click(quick);
    await this.page.getByText(/has ended/i).first().waitFor(quick);
  }
  async endIncident(): Promise<void> {
    this.did('ends the incident');
    await this.menu(/end incident/i, /end for everyone/i);
  }
}
