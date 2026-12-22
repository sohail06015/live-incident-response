import { DEVICES_TOPIC, parseTopic } from '@cockpit/protocol';
import type { DeviceInfo, Sample } from '@cockpit/protocol';
import { bug } from './lab.js';

/**
 * Last value of every attribute of every device, with the time it was true and
 * the time it reached us. Knows no field names: whatever a drone reports is kept.
 */
export class TelemetryTap {
  readonly devices = new Map<string, DeviceInfo>();
  private readonly data = new Map<string, Map<string, Sample>>();
  simUp = false;
  onAlert?: (deviceId: string, payload: { level?: string; code?: string; message?: string }) => void;

  /** `seenAt`: when the backend first received it, before any simulated network delay. */
  ingest(topic: string, payload: unknown, seenAt: number): void {
    if (topic === DEVICES_TOPIC) {
      if (!Array.isArray(payload)) return;
      this.devices.clear();
      for (const d of payload as DeviceInfo[]) this.devices.set(d.id, d);
      return;
    }
    const t = parseTopic(topic);
    if (!t) return;
    if (t.attribute === 'alerts') {
      this.onAlert?.(t.deviceId, payload as { message?: string });
      return;
    }
    const own = (payload as { timestamp?: unknown } | null)?.timestamp;
    const at = typeof own === 'number' && own > 0 ? Math.min(own, seenAt) : seenAt;
    let attrs = this.data.get(t.deviceId);
    if (!attrs) this.data.set(t.deviceId, (attrs = new Map()));
    const current = attrs.get(t.attribute);
    if (current && at < current.at && !bug('late-packets-win')) {
      // Overtaken on the way: proves the link is alive, but must not move the drone back.
      attrs.set(t.attribute, { ...current, rx: Date.now() });
      return;
    }
    attrs.set(t.attribute, { v: payload, at, rx: Date.now() });
  }

  attrs(deviceId: string): Map<string, Sample> {
    return this.data.get(deviceId) ?? new Map();
  }

  get<T>(deviceId: string, attribute: string): Sample<T> | undefined {
    return this.data.get(deviceId)?.get(attribute) as Sample<T> | undefined;
  }

  exists(deviceId: string): boolean {
    return this.devices.has(deviceId);
  }
}
