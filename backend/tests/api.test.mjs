import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { createStore } from '../src/store.mjs';
import { createApiHandler } from '../src/router.mjs';

function makeHarness() {
  const store = createStore();
  const emitted = [];
  const notifier = {
    sendToUser(userId, event) {
      emitted.push({ userId, event });
    },
    pairRandomUsers() {
      // Same atomic pairing logic used by ws.mjs
      while (store.randomQueue.length >= 2) {
        const first = store.randomQueue.shift();
        const second = store.randomQueue.shift();
        const roomId = store.nextId('room-rnd');
        const startedAt = new Date().toISOString();
        store.activeRandomCalls.set(first.userId, {
          roomId,
          peerId: second.userId,
          peerName: second.displayName,
          callScope: 'random_friend',
          mediaMode: 'audio',
          canPublishVideo: false,
          startedAt,
        });
        store.activeRandomCalls.set(second.userId, {
          roomId,
          peerId: first.userId,
          peerName: first.displayName,
          callScope: 'random_friend',
          mediaMode: 'audio',
          canPublishVideo: false,
          startedAt,
        });
      }
    },
  };
  const handleApi = createApiHandler(store, notifier);

  async function api(path, { method = 'GET', token, body } = {}) {
    const raw = body ? Buffer.from(JSON.stringify(body), 'utf8') : Buffer.alloc(0);
    const req = Readable.from(raw.length ? [raw] : []);
    req.method = method;
    req.url = path;
    req.headers = { 'content-type': 'application/json' };
    if (token) req.headers.authorization = `Bearer ${token}`;

    let status = 200;
    let headers = {};
    const chunks = [];
    const res = {
      writeHead(s, h = {}) {
        status = s;
        headers = h;
      },
      end(chunk) {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      },
    };

    const handled = await handleApi(req, res);
    assert.equal(handled, true, `Expected route ${method} ${path} to be handled`);
    const text = Buffer.concat(chunks).toString('utf8');
    const data = text ? JSON.parse(text) : {};
    return { status, headers, data };
  }

  async function loginWithOtp(phone, role = 'normal', displayName = '') {
    const reqRes = await api('/api/auth/request-otp', {
      method: 'POST',
      body: { phone, role, displayName },
    });
    assert.equal(reqRes.status, 200);
    const verRes = await api('/api/auth/verify-otp', {
      method: 'POST',
      body: { phone, otp: reqRes.data.devOtp },
    });
    assert.equal(verRes.status, 200);
    return verRes.data;
  }

  return { store, emitted, api, loginWithOtp };
}

test('health endpoint exposes calling matrix rules', async () => {
  const { api } = makeHarness();
  const { status, data } = await api('/api/health');
  assert.equal(status, 200);
  assert.equal(data.callingMatrix.random_friend.video, false);
  assert.equal(data.callingMatrix.support.video, false);
  assert.equal(data.callingMatrix.celebrity.video, true);
});

test('random friend connect pairs two normal users as audio-only and blocks video', async () => {
  const { api, loginWithOtp } = makeHarness();
  const u1 = await loginWithOtp('+919876543210', 'normal');
  const u2 = await loginWithOtp('+919876543211', 'normal');

  // Video must be rejected for normal users
  const bad = await api('/api/random/join', {
    method: 'POST',
    token: u1.accessToken,
    body: { mediaMode: 'video' },
  });
  assert.equal(bad.status, 403);

  const first = await api('/api/random/join', {
    method: 'POST',
    token: u1.accessToken,
    body: { mediaMode: 'audio' },
  });
  assert.equal(first.status, 200);
  assert.equal(first.data.status, 'waiting');
  assert.equal(first.data.canPublishVideo, false);

  const second = await api('/api/random/join', {
    method: 'POST',
    token: u2.accessToken,
    body: { mediaMode: 'audio' },
  });
  assert.equal(second.status, 200);
  assert.equal(second.data.status, 'matched');
  assert.equal(second.data.callToken.permissions.canPublishAudio, true);
  assert.equal(second.data.callToken.permissions.canPublishVideo, false);

  await api('/api/random/end', { method: 'POST', token: u1.accessToken });
});

test('events are sorted by user location and support ticket booking', async () => {
  const { api, loginWithOtp } = makeHarness();
  const user = await loginWithOtp('+919876543210', 'normal');
  const res = await api('/api/events?lat=11.2588&lng=75.7804'); // Kozhikode
  assert.equal(res.status, 200);
  assert.equal(res.data.events[0].city, 'Kozhikode');

  const book = await api(`/api/events/${res.data.events[0].id}/book`, {
    method: 'POST',
    token: user.accessToken,
    body: { qty: 2 },
  });
  assert.equal(book.status, 201);
  assert.equal(book.data.booking.qty, 2);
  assert.ok(book.data.booking.qrCode.startsWith('FC-'));
});

test('celebrity calls require premium and allow both audio and video serials', async () => {
  const { api, loginWithOtp } = makeHarness();
  const freshUser = await loginWithOtp('+919111111111', 'normal', 'New Fan');

  const blocked = await api('/api/celebrities/celeb-1/serials', {
    method: 'POST',
    token: freshUser.accessToken,
    body: { callType: 'video' },
  });
  assert.equal(blocked.status, 402);

  const sub = await api('/api/premium/subscribe', {
    method: 'POST',
    token: freshUser.accessToken,
    body: { planCode: 'celebrity_monthly' },
  });
  assert.equal(sub.status, 201);
  assert.equal(sub.data.user.isPremium, true);

  const audio = await api('/api/celebrities/celeb-1/serials', {
    method: 'POST',
    token: freshUser.accessToken,
    body: { callType: 'audio' },
  });
  assert.equal(audio.status, 201);
  assert.equal(audio.data.callToken.permissions.canPublishVideo, false);

  const video = await api('/api/celebrities/celeb-1/serials', {
    method: 'POST',
    token: freshUser.accessToken,
    body: { callType: 'video' },
  });
  assert.equal(video.status, 201);
  assert.equal(video.data.callToken.permissions.canPublishVideo, true);
  assert.ok(video.data.serial.serialNumber > audio.data.serial.serialNumber);
});

test('customer support allows chat and audio for org/celebrity/user but blocks video', async () => {
  const { api, loginWithOtp } = makeHarness();
  const org = await loginWithOtp('+919800000001', 'organization');
  const celeb = await loginWithOtp('+919900000001', 'celebrity');

  const orgBad = await api('/api/support/tickets', {
    method: 'POST',
    token: org.accessToken,
    body: { subject: 'Help', channel: 'video' },
  });
  assert.equal(orgBad.status, 403);

  const celebTicket = await api('/api/support/tickets', {
    method: 'POST',
    token: celeb.accessToken,
    body: { subject: 'Payout question', channel: 'chat', message: 'When are payouts processed?' },
  });
  assert.equal(celebTicket.status, 201);

  const callOk = await api(`/api/support/tickets/${celebTicket.data.ticket.id}/call`, {
    method: 'POST',
    token: celeb.accessToken,
    body: { mediaMode: 'audio' },
  });
  assert.equal(callOk.status, 200);
  assert.equal(callOk.data.callToken.permissions.canPublishVideo, false);

  const callBad = await api(`/api/support/tickets/${celebTicket.data.ticket.id}/call`, {
    method: 'POST',
    token: celeb.accessToken,
    body: { mediaMode: 'video' },
  });
  assert.equal(callBad.status, 403);
});

test('super admin can block a user and blocked user loses API access', async () => {
  const { api, loginWithOtp } = makeHarness();
  const admin = await loginWithOtp('+919600000001', 'super_admin');
  const badUser = await loginWithOtp('+919222222222', 'normal', 'Spammer');

  const block = await api(`/api/admin/users/${badUser.user.id}/status`, {
    method: 'PATCH',
    token: admin.accessToken,
    body: { status: 'blocked', reason: 'Repeated reports' },
  });
  assert.equal(block.status, 200);
  assert.equal(block.data.user.status, 'blocked');

  const denied = await api('/api/auth/me', { token: badUser.accessToken });
  assert.equal(denied.status, 403);
});
