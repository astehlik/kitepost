import type { CallInfo, Message } from './types';

/** How long a call rings, like core's RINGING_SECONDS. */
export const RINGING_MS = 120_000;

/** Like core's CallState. */
export type CallState = 'alerting' | 'active' | 'completed' | 'missed' | 'declined' | 'canceled';

export interface IceServer {
  urls: string[];
  username?: string;
  credential?: string;
}

/** Core's create_fallback_ice_servers(), run by the Delta Chat developers for relays without TURN. */
export const FALLBACK_ICE_SERVERS: IceServer[] = [
  { urls: ['turn:turn.delta.chat:3478'], username: 'public', credential: 'o4tR7yG4rG2slhXqRUf9zgmHz' },
];

export type CallMessage = Message & { call: CallInfo };

export function isCall(m: Message): m is CallMessage {
  return !!m.call;
}

export function isStale(m: CallMessage, now = Date.now()): boolean {
  return now - m.timestamp >= RINGING_MS;
}

/** Like core's CallInfo::call_state(). */
export function callState(m: CallMessage, now = Date.now()): CallState {
  const c = m.call;
  if (m.from !== 'self') {
    if (c.acceptedAt) return c.endedAt ? 'completed' : 'active';
    if (c.canceled) return 'missed';
    if (c.endedAt) return 'declined';
    return isStale(m, now) ? 'missed' : 'alerting';
  }
  if (c.acceptedAt) return c.endedAt ? 'completed' : 'active';
  if (c.canceled) return 'canceled';
  if (c.endedAt || isStale(m, now)) return 'declined';
  return 'alerting';
}

/** Like core's duration_seconds(): at least one second for a call that was accepted and ended. */
export function callSeconds(c: CallInfo): number {
  if (!c.acceptedAt || !c.endedAt) return 0;
  return Math.max(1, Math.round((c.endedAt - c.acceptedAt) / 1000));
}

/**
 * Parses `/shared/vendor/deltachat/turn` like core's create_ice_servers_from_metadata():
 * `host:port:expiry:password`, where the expiry is also the user name.
 */
export function iceServersFromMetadata(value: string): { expires: number; servers: IceServer[] } | undefined {
  const m = /^([^:]+):(\d+):(\d+):(.+)$/.exec(value.trim());
  if (!m) return undefined;
  const [, host, port, ts, password] = m;
  return {
    expires: Number(ts) * 1000,
    servers: [{ urls: [`turn:${host}:${port}`], username: ts, credential: password }],
  };
}

/** An RFC 2047 encoded word, like core's b_encode() for the Chat-Webrtc-* headers. */
export function bEncode(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return `=?utf-8?B?${btoa(s)}?=`;
}
