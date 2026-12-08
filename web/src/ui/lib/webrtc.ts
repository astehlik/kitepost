import type { IceServer } from '../../dc/calls';

/** Negotiated data channel ids of deltachat/calls-webapp, which the Delta Chat apps copy. */
const DC_ICE_TRICKLING = 1;
const DC_MUTED_STATE = 3;
const DC_RENEGOTIATION = 5;

const RELAY_WAIT_MS = 10_000;
const SRFLX_WAIT_MS = 5000;
const SRFLX_BURST_MS = 150;
const HOST_WAIT_MS = 3000;
const DISCONNECT_GRACE_MS = 3000;
const ICE_RESTART_TIMEOUT_MS = 8000;
const MAX_ICE_RESTARTS = 3;

export type CallPhase = 'connecting' | 'connected' | 'reconnecting' | 'failed';

export interface CallHandlers {
  phase(phase: CallPhase): void;
  remoteTrack(stream: MediaStream): void;
  remoteMuted(audio: boolean, video: boolean): void;
}

type Renegotiation = { type: 'offer' | 'answer' | 'restart-request'; sdp?: string };

/**
 * A call's peer connection as Delta Chat's apps set it up (Android's WebRTCClient): the SDP is
 * sent once enough candidates are gathered, later candidates, the muted state and ICE restarts go
 * through data channels. Every call has an audio and a video line, so the camera can be switched
 * on later without renegotiation.
 */
export class CallSession {
  readonly remote = new MediaStream();
  private pc: RTCPeerConnection;
  private iceChannel: RTCDataChannel;
  private mutedChannel: RTCDataChannel;
  private renegotiationChannel: RTCDataChannel;
  private trickle = false;
  private unsent: RTCIceCandidateInit[] = [];
  private found = { relay: false, srflx: false, host: false, complete: false };
  private waiters = new Set<() => void>();
  private connectedOnce = false;
  private reconnecting = false;
  private restarts = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private closed = false;
  private readonly online = () => {
    if (!this.connectedOnce || this.closed) return;
    this.restarts = 0;
    void this.restartIce();
  };

  private constructor(
    private servers: IceServer[],
    private local: MediaStream,
    private caller: boolean,
    private on: CallHandlers,
  ) {
    this.pc = new RTCPeerConnection({
      iceServers: servers,
      iceTransportPolicy: 'all',
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require',
      iceCandidatePoolSize: 1,
    });
    this.pc.onicecandidate = ev => this.gathered(ev.candidate);
    this.pc.onicegatheringstatechange = () => {
      if (this.pc.iceGatheringState === 'complete') this.mark('complete');
    };
    this.pc.ontrack = ev => {
      this.remote.addTrack(ev.track);
      this.on.remoteTrack(this.remote);
    };
    this.pc.onconnectionstatechange = () => this.connectionChanged();
    this.pc.oniceconnectionstatechange = () => {
      const s = this.pc.iceConnectionState;
      if (this.reconnecting && (s === 'connected' || s === 'completed')) this.recovered();
    };
    this.iceChannel = this.channel('iceTrickling', DC_ICE_TRICKLING, data => {
      const c = JSON.parse(data) as RTCIceCandidateInit | null;
      if (c?.candidate) this.pc.addIceCandidate(c).catch(e => console.warn('ICE candidate', e));
    });
    this.iceChannel.onopen = () => {
      for (const c of this.unsent.splice(0)) this.iceChannel.send(JSON.stringify(c));
    };
    this.mutedChannel = this.channel('mutedState', DC_MUTED_STATE, data => {
      const m = JSON.parse(data) as { audioEnabled?: boolean; videoEnabled?: boolean };
      this.on.remoteMuted(m.audioEnabled !== false, m.videoEnabled === true);
    });
    this.mutedChannel.onopen = () => this.sendMuted();
    this.renegotiationChannel = this.channel('renegotiation', DC_RENEGOTIATION, data => {
      void this.renegotiate(JSON.parse(data) as Renegotiation);
    });
    window.addEventListener('online', this.online);
  }

  /** Starts an outgoing call; resolves with the offer to send once enough candidates are known. */
  static async offer(servers: IceServer[], local: MediaStream, on: CallHandlers) {
    const s = new CallSession(servers, local, true, on);
    on.phase('connecting');
    const [audio] = local.getAudioTracks();
    const [video] = local.getVideoTracks();
    if (audio) s.pc.addTrack(audio, local);
    s.pc.addTransceiver(video ?? 'video', { direction: 'sendrecv', streams: [local] });
    await s.pc.setLocalDescription(await s.pc.createOffer());
    return { session: s, sdp: await s.finalSdp() };
  }

  /** Accepts an incoming call; resolves with the answer to send. */
  static async answer(servers: IceServer[], local: MediaStream, offer: string, on: CallHandlers) {
    const s = new CallSession(servers, local, false, on);
    on.phase('connecting');
    await s.pc.setRemoteDescription({ type: 'offer', sdp: offer });
    for (const track of local.getTracks()) {
      const tx = s.pc.getTransceivers().find(t => t.receiver.track.kind === track.kind && !t.sender.track);
      if (!tx) continue;
      tx.direction = 'sendrecv';
      await tx.sender.replaceTrack(track);
    }
    // Without a camera yet, the video line still sends, so that the camera can be switched on later.
    const video = s.videoTransceiver();
    if (video) video.direction = 'sendrecv';
    await s.pc.setLocalDescription(await s.pc.createAnswer());
    return { session: s, sdp: await s.finalSdp() };
  }

  async setAnswer(sdp: string) {
    await this.pc.setRemoteDescription({ type: 'answer', sdp });
  }

  setMicrophone(on: boolean) {
    for (const t of this.local.getAudioTracks()) t.enabled = on;
    this.sendMuted();
  }

  /** Sends the camera's track, or nothing; the caller owns and stops the track. */
  async setCamera(track: MediaStreamTrack | undefined) {
    for (const t of this.local.getVideoTracks()) this.local.removeTrack(t);
    if (track) this.local.addTrack(track);
    await this.videoTransceiver()?.sender.replaceTrack(track ?? null);
    this.sendMuted();
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.timer);
    window.removeEventListener('online', this.online);
    for (const w of this.waiters) w();
    this.pc.close();
  }

  private videoTransceiver() {
    return this.pc.getTransceivers().find(t => t.receiver.track.kind === 'video');
  }

  private channel(label: string, id: number, receive: (data: string) => void) {
    const ch = this.pc.createDataChannel(label, { negotiated: true, id });
    ch.onmessage = ev => {
      try {
        receive(typeof ev.data === 'string' ? ev.data : new TextDecoder().decode(ev.data as ArrayBuffer));
      } catch (e) {
        console.warn(`call ${label}`, e);
      }
    };
    return ch;
  }

  private send(ch: RTCDataChannel, value: unknown) {
    if (ch.readyState === 'open') ch.send(JSON.stringify(value));
  }

  private sendMuted() {
    const on = (tracks: MediaStreamTrack[]) => tracks.some(t => t.enabled && t.readyState === 'live');
    this.send(this.mutedChannel, {
      audioEnabled: on(this.local.getAudioTracks()),
      videoEnabled: on(this.local.getVideoTracks()),
    });
  }

  private gathered(c: RTCIceCandidate | null) {
    if (!c?.candidate) return this.mark('complete');
    if (c.type === 'relay' || c.candidate.includes(' typ relay')) this.mark('relay');
    else if (c.type === 'srflx' || c.candidate.includes(' typ srflx')) this.mark('srflx');
    else this.mark('host');
    if (!this.trickle) return;
    if (this.iceChannel.readyState === 'open') this.iceChannel.send(JSON.stringify(c.toJSON()));
    else this.unsent.push(c.toJSON());
  }

  private mark(kind: keyof CallSession['found']) {
    this.found[kind] = true;
    for (const w of this.waiters) w();
  }

  private until(done: () => boolean, ms: number): Promise<boolean> {
    if (done()) return Promise.resolve(true);
    return new Promise(resolve => {
      const check = () => {
        if (!done() && !this.closed) return;
        this.waiters.delete(check);
        clearTimeout(timeout);
        resolve(done());
      };
      const timeout = setTimeout(() => {
        this.waiters.delete(check);
        resolve(done());
      }, ms);
      this.waiters.add(check);
    });
  }

  /** Like Android's waitForEnoughIce() / the calls-webapp's gatheredEnoughIce(). */
  private async finalSdp(): Promise<string> {
    const urls = this.servers.flatMap(s => s.urls);
    const complete = () => this.found.complete;
    let enough = false;
    if (urls.some(u => /^turns?:/.test(u))) {
      enough = await this.until(() => this.found.relay || complete(), RELAY_WAIT_MS);
    } else if (urls.some(u => u.startsWith('stun:'))) {
      enough = await this.until(() => this.found.srflx || complete(), SRFLX_WAIT_MS);
      if (enough) await new Promise(r => setTimeout(r, SRFLX_BURST_MS));
    } else {
      enough = await this.until(complete, HOST_WAIT_MS);
    }
    if (!enough) await this.until(complete, RELAY_WAIT_MS);
    if (this.closed) throw new Error('call ended');
    this.trickle = true;
    return this.pc.localDescription!.sdp;
  }

  private connectionChanged() {
    if (this.closed) return;
    switch (this.pc.connectionState) {
      case 'connected':
        this.connectedOnce = true;
        this.recovered();
        break;
      case 'disconnected':
        if (!this.connectedOnce) break;
        this.enterRecovery();
        clearTimeout(this.timer);
        this.timer = setTimeout(() => void this.restartIce(), DISCONNECT_GRACE_MS);
        break;
      case 'failed':
        if (!this.connectedOnce) return this.on.phase('failed');
        this.enterRecovery();
        void this.restartIce();
        break;
    }
  }

  private recovered() {
    clearTimeout(this.timer);
    this.restarts = 0;
    this.reconnecting = false;
    this.on.phase('connected');
  }

  private enterRecovery() {
    if (this.reconnecting) return;
    this.reconnecting = true;
    this.on.phase('reconnecting');
  }

  /** Like Android's triggerIceRestart(): the caller makes a new offer, the callee asks for one. */
  private async restartIce() {
    if (this.closed) return;
    if (this.pc.connectionState === 'connected') return this.recovered();
    if (this.restarts >= MAX_ICE_RESTARTS) {
      clearTimeout(this.timer);
      this.reconnecting = false;
      return this.on.phase('failed');
    }
    this.restarts++;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.restartIce(), ICE_RESTART_TIMEOUT_MS);
    if (!this.caller) return this.send(this.renegotiationChannel, { type: 'restart-request' });
    this.pc.restartIce();
    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    this.send(this.renegotiationChannel, { type: 'offer', sdp: offer.sdp });
  }

  private async renegotiate(m: Renegotiation) {
    if (this.closed) return;
    try {
      if (m.type === 'offer' && !this.caller && m.sdp) {
        this.enterRecovery();
        await this.pc.setRemoteDescription({ type: 'offer', sdp: m.sdp });
        const answer = await this.pc.createAnswer();
        await this.pc.setLocalDescription(answer);
        this.send(this.renegotiationChannel, { type: 'answer', sdp: answer.sdp });
      } else if (m.type === 'answer' && this.caller && m.sdp) {
        await this.pc.setRemoteDescription({ type: 'answer', sdp: m.sdp });
      } else if (m.type === 'restart-request' && this.caller) {
        await this.restartIce();
      }
    } catch (e) {
      console.warn('call renegotiation', e);
    }
  }
}
