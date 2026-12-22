/**
 * Bugs we inject into our own product on purpose, each switchable at runtime
 * with `npm run bug on <id>`. The testing system never reads this file or the
 * switch: `qa/src/prove.ts` flips one, then runs the tester blind.
 */
export const BUGS = {
  'join-twice': { level: 1, area: 'Functional UI', what: 'Join stays enabled while joining and each tap is a new join' },
  'confirm-below-fold': { level: 1, area: 'Responsive UI', what: 'On a phone, the Got it button of an urgent order falls below the screen' },
  'sent-while-offline': { level: 1, area: 'Functional UI', what: 'A message typed without signal shows as sent, and is lost' },
  'request-without-place': { level: 1, area: 'End-to-end workflow', what: 'A drone request reaches the pilot without the place it is about' },
  'rounded-positions': { level: 2, area: 'Map and geospatial', what: 'People are drawn at coordinates rounded to 3 decimals, up to 75 m off' },
  'camera-direction-mirrored': { level: 2, area: 'Map and geospatial', what: 'The drone view cone treats compass heading as a maths angle' },
  'video-label-only': { level: 2, area: 'Video and media', what: 'Switching drones changes the title but keeps the previous video' },
  'frozen-video-live': { level: 2, area: 'Video and media', what: 'A frozen picture keeps its Live label' },
  'telemetry-crossed': { level: 2, area: 'Telemetry', what: 'After switching drones, battery still comes from the first drone opened' },
  'old-telemetry-live': { level: 2, area: 'Telemetry', what: 'Age is measured from when the screen refreshed, so silent drones look live' },
  'late-packets-win': { level: 2, area: 'Telemetry', what: 'Packets that arrive out of order overwrite newer ones; drones jump back' },
  'known-fields-only': { level: 2, area: 'API and data', what: 'Telemetry fields the product has not seen before are silently dropped' },
  'retry-duplicates': { level: 3, area: 'Network and recovery', what: 'A message retried after a lost reply is recorded twice' },
  'reconnect-gap': { level: 3, area: 'Network and recovery', what: 'What happened while a person was offline never reaches them' },
  'private-to-all': { level: 3, area: 'Security and permissions', what: 'Private messages are sent to every device and only hidden on screen' },
  'live-after-end': { level: 3, area: 'Security and permissions', what: 'People already inside keep live access after the incident ends' },
  'old-boundary-stays': { level: 3, area: 'Real-time and multi-user', what: 'When a no-go area changes, others keep seeing the old one as well' },
  'slow-fanout': { level: 3, area: 'Real-time and multi-user', what: 'Updates to other people are batched every 8 seconds' },
  'left-looks-present': { level: 3, area: 'Real-time and multi-user', what: 'Someone who left is still listed as present' },
  'record-wrong-author': { level: 3, area: 'Audit and history', what: 'The closed record credits confirmations to the message sender' },
  'state-by-colour-only': { level: 3, area: 'Accessibility', what: 'Freshness is shown by a coloured dot with no words' },
} as const satisfies Record<string, { level: 1 | 2 | 3; area: string; what: string }>;

export type BugId = keyof typeof BUGS;
