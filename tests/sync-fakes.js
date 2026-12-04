'use strict';

class FakeServer {
  constructor(now = 1700000000000) {
    this.now = now;
    this.main = { rev: 0, updatedAt: 0, payload: null };
    this.tracking = { rev: 0, updatedAt: 0, payload: null };
    this.calls = [];
    this.busy = 0;
    this.retryAfterMs = 1500;
    this.hooks = {};
    this.maxBytes = 9500000;
    this.teamKey = '1'.repeat(64);
  }
  async request(body, signal) {
    this.calls.push(structuredClone(body));
    if (this.hooks[body.action]) await this.hooks[body.action](body, signal);
    if (signal && signal.aborted) throw new DOMException('Aborted', 'AbortError');
    const reply = value => ({ ...value, proto: 2, serverTime: this.now });
    if (this.busy > 0) {
      this.busy--;
      return reply({ ok: false, error: 'busy', retryAfterMs: this.retryAfterMs });
    }
    if (body.action === 'meta') return reply({ ok: true, rev: this.main.rev, updatedAt: this.main.updatedAt,
      trackingRev: this.tracking.rev, trackingUpdatedAt: this.tracking.updatedAt, teamKey: this.teamKey });
    const tracking = body.action === 'pullTracking' || body.action === 'pushTracking';
    const doc = tracking ? this.tracking : this.main;
    const rev = tracking ? 'trackingRev' : 'rev';
    if (body.action === 'pull' || body.action === 'pullTracking')
      return reply({ ok: true, [rev]: doc.rev, updatedAt: doc.updatedAt, payload: structuredClone(doc.payload), teamKey: this.teamKey });
    if (body.action === 'push' || body.action === 'pushTracking') {
      const base = tracking ? body.baseTrackingRev : body.baseRev;
      if (base !== doc.rev) return reply({ ok: false, error: 'conflict', conflict: true, [rev]: doc.rev, updatedAt: doc.updatedAt });
      if (!body.payload || body.payload.enc !== 'aes2' || !body.payload.salt || !body.payload.iv || !body.payload.data ||
          (body.payload.z !== undefined && body.payload.z !== 'gzip')) return reply({ ok: false, error: 'invalid_envelope' });
      if (JSON.stringify({ rev: doc.rev + 1, updatedAt: this.now, payload: body.payload }).length > this.maxBytes)
        return reply({ ok: false, error: 'payload_too_large' });
      doc.rev++;
      doc.updatedAt = this.now;
      doc.payload = structuredClone(body.payload);
      return reply({ ok: true, [rev]: doc.rev, updatedAt: doc.updatedAt });
    }
    return reply({ ok: false, error: 'unknown_action' });
  }
  hold(action) {
    let release, entered;
    const waiting = new Promise(resolve => { release = resolve; });
    const started = new Promise(resolve => { entered = resolve; });
    this.hooks[action] = async () => { delete this.hooks[action]; entered(); await waiting; };
    return { started, release };
  }
}
