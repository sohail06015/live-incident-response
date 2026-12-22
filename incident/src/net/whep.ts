import { FRESHNESS } from '@cockpit/protocol';
import { sessionHeader } from './room';

const RETRY_MS = 1500;

async function gathered(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === 'complete') return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 2000);
    pc.addEventListener('icegatheringstatechange', () => {
      if (pc.iceGatheringState === 'complete') {
        clearTimeout(timer);
        resolve();
      }
    });
  });
}

/**
 * Plays a drone's video through the incident's own gate. Reports the time of
 * every new picture, which is the only honest sign that a video is live, and
 * reconnects by itself when pictures stop.
 */
export function playDrone(droneId: string, video: HTMLVideoElement, on: { picture: () => void; stopped: () => void }): () => void {
  let pc: RTCPeerConnection | null = null;
  let over = false;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let lastFrames = -1;
  let lastPicture = Date.now();

  const again = () => {
    if (over || retry) return;
    on.stopped();
    pc?.close();
    pc = null;
    retry = setTimeout(() => {
      retry = null;
      void connect();
    }, RETRY_MS);
  };

  const connect = async () => {
    if (over) return;
    lastPicture = Date.now();
    const next = new RTCPeerConnection({ iceServers: [] });
    pc = next;
    next.addTransceiver('video', { direction: 'recvonly' });
    next.ontrack = (e) => {
      video.srcObject = e.streams[0] ?? new MediaStream([e.track]);
      void video.play().catch(() => undefined);
    };
    next.onconnectionstatechange = () => {
      if (pc === next && ['failed', 'closed'].includes(next.connectionState)) again();
    };
    try {
      await next.setLocalDescription(await next.createOffer());
      await gathered(next);
      const res = await fetch(`/api/incident/whep/${encodeURIComponent(droneId)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/sdp', ...sessionHeader() },
        body: next.localDescription?.sdp,
      });
      if (!res.ok) throw new Error(String(res.status));
      const sdp = await res.text();
      if (over || pc !== next) return next.close();
      await next.setRemoteDescription({ type: 'answer', sdp });
    } catch {
      if (pc === next) again();
    }
  };

  const watch = setInterval(() => {
    // Count pictures. The playback clock keeps running on a frozen WebRTC stream.
    const frames = video.getVideoPlaybackQuality().totalVideoFrames;
    const fresh = frames !== lastFrames && frames > 0;
    lastFrames = frames;
    // Closing a connection flushes one last old picture; that one does not count.
    if (fresh && pc?.connectionState === 'connected') {
      lastPicture = Date.now();
      on.picture();
    } else if (pc && Date.now() - lastPicture > FRESHNESS.delayedAfterMs + 1000) {
      again();
    }
  }, 300);

  void connect();
  return () => {
    over = true;
    clearInterval(watch);
    if (retry) clearTimeout(retry);
    pc?.close();
    video.srcObject = null;
  };
}
