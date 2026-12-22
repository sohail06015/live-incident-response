import { ORG_ID } from '@cockpit/protocol';

const env = process.env;

export const config = {
  port: Number(env.PORT ?? 4000),
  simSharedSecret: env.SIM_SHARED_SECRET ?? 'sim-secret',
  simUrl: env.SIM_URL ?? 'http://localhost:4100',
  corsOrigin: (env.CORS_ORIGIN ?? '*').split(','),
  orgId: env.ORG_ID ?? ORG_ID,
  videoApiUrl: env.VIDEO_API_URL ?? 'http://localhost:9997',
  videoRtspInternal: env.VIDEO_RTSP_INTERNAL ?? 'rtsp://localhost:8554',
  videoWhepPublicUrl: env.VIDEO_WHEP_PUBLIC_URL ?? 'http://localhost:8889',
  videoSampleFiles: (env.VIDEO_SAMPLE_FILES ?? '/samples/sample-1.mp4,/samples/sample-2.mp4,/samples/sample-3.mp4,/samples/sample-4.mp4')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  videoWhepInternalUrl: env.VIDEO_WHEP_INTERNAL_URL ?? 'http://localhost:8889',
  videoPathPrefix: env.VIDEO_PATH_PREFIX ?? '',
  dataDir: env.DATA_DIR ?? './data',
  operatorKey: env.OPERATOR_KEY ?? '',
  /** A field participant who stays in one spot this long is flagged. */
  stillAfterMs: Number(env.STILL_AFTER_MINUTES ?? 10) * 60_000,
  /** Hosts that pass only web traffic cannot carry the live video connection. There the sample clips are played as files. */
  videoClips: env.VIDEO_CLIPS === 'true',
  /** 0: never. On a public copy: an incident everybody has left ends by itself after this long. */
  closeEmptyAfterMs: Number(env.CLOSE_EMPTY_AFTER_HOURS ?? 0) * 3600_000,
  videoAutostart: (env.VIDEO_AUTOSTART ?? 'true') === 'true',
};
