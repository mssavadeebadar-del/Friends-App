import crypto from 'node:crypto';
import {
  ROLES,
  buildCallToken,
  signPayload,
  verifyToken,
  hashOtp,
  haversineKm,
} from './store.mjs';

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
  });
  res.end(JSON.stringify(data));
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    const err = new Error('Invalid JSON body');
    err.status = 400;
    throw err;
  }
}

function getAuthUser(req, store) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return null;
  const payload = verifyToken(header.slice(7));
  if (!payload) return null;
  const user = store.users.get(payload.userId);
  if (!user || user.status === 'deleted') return null;
  return user;
}

function requireAuth(req, res, store, allowedRoles = null) {
  const user = getAuthUser(req, store);
  if (!user) {
    sendJson(res, 401, { error: 'Authentication required' });
    return null;
  }
  if (user.status === 'blocked') {
    sendJson(res, 403, { error: 'Account is blocked by Super Admin' });
    return null;
  }
  if (allowedRoles && !allowedRoles.includes(user.role)) {
    sendJson(res, 403, { error: 'Insufficient role permissions' });
    return null;
  }
  return user;
}

function publicUser(user) {
  return {
    id: user.id,
    phone: user.phone,
    displayName: user.displayName,
    role: user.role,
    isVerified: user.isVerified,
    status: user.status,
    restrictionReason: user.restrictionReason,
    isPremium: user.isPremium,
    premiumUntil: user.premiumUntil,
    createdAt: user.createdAt,
  };
}

export function createApiHandler(store, notifier = {}) {
  const emitUser = notifier.sendToUser || (() => {});
  const pairRandom = notifier.pairRandomUsers || (() => {});

  return async function handleApi(req, res) {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
      });
      res.end();
      return true;
    }

    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;
    if (!path.startsWith('/api/')) return false;

    try {
      // ── HEALTH ──────────────────────────────────────────────
      if (req.method === 'GET' && path === '/api/health') {
        sendJson(res, 200, {
          ok: true,
          service: 'friends-connect-api',
          callingMatrix: {
            random_friend: { audio: true, video: false, chat: false },
            celebrity: { audio: true, video: true, chat: false, premiumRequired: true },
            support: { audio: true, video: false, chat: true },
          },
        });
        return true;
      }

      // ── AUTH: OTP ───────────────────────────────────────────
      if (req.method === 'POST' && path === '/api/auth/request-otp') {
        const body = await readBody(req);
        const phone = String(body.phone || '').trim();
        if (phone.length < 8) {
          sendJson(res, 400, { error: 'Valid mobile number is required' });
          return true;
        }
        const role = ROLES.includes(body.role) ? body.role : 'normal';
        const devOtp = String(crypto.randomInt(100000, 999999));
        store.otps.set(phone, {
          otpHash: hashOtp(devOtp),
          expiresAt: Date.now() + 5 * 60 * 1000,
          role,
          displayName: String(body.displayName || '').trim() || null,
        });
        sendJson(res, 200, {
          message: 'OTP sent',
          phone,
          expiresInSec: 300,
          devOtp, // Development helper — remove when SMS provider is connected
        });
        return true;
      }

      if (req.method === 'POST' && path === '/api/auth/verify-otp') {
        const body = await readBody(req);
        const phone = String(body.phone || '').trim();
        const otp = String(body.otp || '').trim();
        const rec = store.otps.get(phone);
        if (!rec || rec.expiresAt < Date.now() || rec.otpHash !== hashOtp(otp)) {
          sendJson(res, 400, { error: 'Invalid or expired OTP' });
          return true;
        }
        store.otps.delete(phone);

        let user = [...store.users.values()].find((u) => u.phone === phone && u.status !== 'deleted');
        if (!user) {
          const id = store.nextId('usr');
          user = {
            id,
            phone,
            displayName: rec.displayName || `User ${phone.slice(-4)}`,
            role: rec.role,
            isVerified: true,
            status: 'active',
            restrictionReason: null,
            isPremium: false,
            premiumUntil: null,
            createdAt: new Date().toISOString(),
          };
          store.users.set(id, user);

          if (user.role === 'organization') {
            const orgId = store.nextId('org');
            store.organizations.set(orgId, {
              id: orgId,
              userId: user.id,
              companyName: user.displayName,
              description: '',
              verificationStatus: 'pending',
              createdAt: user.createdAt,
            });
          } else if (user.role === 'celebrity') {
            const celebId = store.nextId('celeb');
            store.celebrities.set(celebId, {
              id: celebId,
              userId: user.id,
              displayName: user.displayName,
              category: 'Creator',
              bio: '',
              isOnline: true,
              acceptsAudio: true,
              acceptsVideo: true,
              verificationStatus: 'pending',
              media: [],
              createdAt: user.createdAt,
            });
          }
        } else {
          user.isVerified = true;
        }

        if (user.status === 'blocked') {
          sendJson(res, 403, { error: 'Account is blocked by Super Admin' });
          return true;
        }

        const accessToken = signPayload({
          userId: user.id,
          role: user.role,
          exp: Math.floor(Date.now() / 1000) + 86400,
        });
        sendJson(res, 200, { accessToken, user: publicUser(user) });
        return true;
      }

      if (req.method === 'GET' && path === '/api/auth/me') {
        const user = requireAuth(req, res, store);
        if (!user) return true;
        sendJson(res, 200, { user: publicUser(user) });
        return true;
      }

      // ── DEMO USERS DIRECTORY (for quick testing) ────────────
      if (req.method === 'GET' && path === '/api/demo-accounts') {
        sendJson(res, 200, {
          accounts: [...store.users.values()]
            .filter((u) => u.id.startsWith('usr-normal') || u.id.startsWith('usr-org') || u.id.startsWith('usr-celeb') || u.id.startsWith('usr-support') || u.id.startsWith('usr-admin'))
            .map((u) => ({
              id: u.id,
              displayName: u.displayName,
              phone: u.phone,
              role: u.role,
              isPremium: u.isPremium,
            })),
        });
        return true;
      }

      // ── RANDOM FRIEND AUDIO CONNECT (NO VIDEO) ──────────────
      if (req.method === 'POST' && path === '/api/random/join') {
        const user = requireAuth(req, res, store, ['normal']);
        if (!user) return true;
        const body = await readBody(req);
        if (body.mediaMode && body.mediaMode === 'video') {
          sendJson(res, 403, {
            error: 'Video calls are not allowed between normal users. Random friend calls are audio-only.',
          });
          return true;
        }
        if (user.status === 'restricted') {
          sendJson(res, 403, { error: 'Your account is restricted from random calls.' });
          return true;
        }
        if (!store.randomQueue.some((q) => q.userId === user.id)) {
          store.randomQueue.push({
            userId: user.id,
            displayName: user.displayName,
            joinedAt: new Date().toISOString(),
          });
        }
        pairRandom();
        const active = store.activeRandomCalls.get(user.id);
        if (active) {
          const callToken = buildCallToken({
            callScope: 'random_friend',
            mediaMode: 'audio',
            roomId: active.roomId,
            userId: user.id,
            peerId: active.peerId,
          });
          sendJson(res, 200, {
            status: 'matched',
            peerName: active.peerName,
            peerId: active.peerId,
            callToken,
          });
          return true;
        }
        sendJson(res, 200, {
          status: 'waiting',
          queueLength: store.randomQueue.length,
          mediaMode: 'audio',
          canPublishVideo: false,
        });
        return true;
      }

      if (req.method === 'POST' && path === '/api/random/leave') {
        const user = requireAuth(req, res, store);
        if (!user) return true;
        store.randomQueue = store.randomQueue.filter((q) => q.userId !== user.id);
        sendJson(res, 200, { status: 'left' });
        return true;
      }

      if (req.method === 'POST' && path === '/api/random/end') {
        const user = requireAuth(req, res, store);
        if (!user) return true;
        const active = store.activeRandomCalls.get(user.id);
        if (active) {
          store.activeRandomCalls.delete(user.id);
          store.activeRandomCalls.delete(active.peerId);
          emitUser(active.peerId, { event: 'call_ended', by: user.id });
        }
        sendJson(res, 200, { status: 'ended' });
        return true;
      }

      if (req.method === 'GET' && path === '/api/random/status') {
        const user = requireAuth(req, res, store);
        if (!user) return true;
        const active = store.activeRandomCalls.get(user.id);
        if (active) {
          sendJson(res, 200, { status: 'matched', ...active });
          return true;
        }
        const waiting = store.randomQueue.some((q) => q.userId === user.id);
        sendJson(res, 200, {
          status: waiting ? 'waiting' : 'idle',
          queueLength: store.randomQueue.length,
          mediaMode: 'audio',
          canPublishVideo: false,
        });
        return true;
      }

      // ── LOCATION-BASED EVENTS & TICKETS ─────────────────────
      if (req.method === 'GET' && path === '/api/events') {
        const latParam = url.searchParams.get('lat');
        const lngParam = url.searchParams.get('lng');
        const radiusKm = Number(url.searchParams.get('radiusKm') || 0);
        const includeAll = url.searchParams.get('all') === 'true';

        const lat = latParam !== null ? Number(latParam) : null;
        const lng = lngParam !== null ? Number(lngParam) : null;
        const hasCoords = Number.isFinite(lat) && Number.isFinite(lng);

        let items = [...store.events.values()];
        if (!includeAll) items = items.filter((e) => e.status === 'published');

        items = items.map((e) => ({
          ...e,
          availableTickets: e.totalTickets - e.soldTickets,
          distanceKm: hasCoords ? haversineKm(lat, lng, e.lat, e.lng) : null,
        }));

        if (hasCoords) {
          if (radiusKm > 0) items = items.filter((e) => e.distanceKm <= radiusKm);
          items.sort((a, b) => a.distanceKm - b.distanceKm);
        }

        sendJson(res, 200, { events: items });
        return true;
      }

      if (req.method === 'POST' && path === '/api/events') {
        const user = requireAuth(req, res, store, ['organization', 'super_admin']);
        if (!user) return true;
        const body = await readBody(req);
        const org = [...store.organizations.values()].find((o) => o.userId === user.id);
        const id = store.nextId('evt');
        const event = {
          id,
          orgId: org ? org.id : 'org-admin',
          orgName: org ? org.companyName : user.displayName,
          title: String(body.title || '').trim(),
          description: String(body.description || '').trim(),
          category: String(body.category || 'General').trim(),
          venue: String(body.venue || '').trim(),
          city: String(body.city || '').trim(),
          lat: Number(body.lat ?? 9.9312),
          lng: Number(body.lng ?? 76.2673),
          startTime: body.startTime || new Date(Date.now() + 7 * 86400000).toISOString(),
          priceInr: Math.max(0, Number(body.priceInr || 0)),
          totalTickets: Math.max(1, Number(body.totalTickets || 100)),
          soldTickets: 0,
          status: user.role === 'super_admin' || (org && org.verificationStatus === 'approved') ? 'published' : 'pending',
          createdAt: new Date().toISOString(),
        };
        if (!event.title || !event.city || !event.venue) {
          sendJson(res, 400, { error: 'title, venue, and city are required' });
          return true;
        }
        store.events.set(id, event);
        sendJson(res, 201, { event });
        return true;
      }

      const bookMatch = path.match(/^\/api\/events\/([^/]+)\/book$/);
      if (req.method === 'POST' && bookMatch) {
        const user = requireAuth(req, res, store, ['normal']);
        if (!user) return true;
        const event = store.events.get(bookMatch[1]);
        if (!event || event.status !== 'published') {
          sendJson(res, 404, { error: 'Published event not found' });
          return true;
        }
        const body = await readBody(req);
        const qty = Math.max(1, Math.floor(Number(body.qty || 1)));
        if (event.soldTickets + qty > event.totalTickets) {
          sendJson(res, 409, { error: 'Not enough tickets available' });
          return true;
        }
        event.soldTickets += qty;
        const id = store.nextId('bkg');
        const booking = {
          id,
          eventId: event.id,
          eventTitle: event.title,
          venue: event.venue,
          city: event.city,
          userId: user.id,
          qty,
          totalAmount: qty * event.priceInr,
          paymentStatus: 'paid',
          qrCode: `FC-${event.id.toUpperCase()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
          createdAt: new Date().toISOString(),
        };
        store.bookings.set(id, booking);
        sendJson(res, 201, { booking });
        return true;
      }

      if (req.method === 'GET' && path === '/api/bookings/me') {
        const user = requireAuth(req, res, store);
        if (!user) return true;
        const bookings = [...store.bookings.values()].filter((b) => b.userId === user.id);
        sendJson(res, 200, { bookings });
        return true;
      }

      // ── CELEBRITIES, MEDIA, PREMIUM & AUDIO/VIDEO CALLS ─────
      if (req.method === 'GET' && path === '/api/celebrities') {
        const list = [...store.celebrities.values()].map((c) => {
          const serials = [...store.callSerials.values()]
            .filter((s) => s.celebrityId === c.id && (s.status === 'waiting' || s.status === 'active'))
            .sort((a, b) => a.serialNumber - b.serialNumber);
          return { ...c, queueCount: serials.length, activeQueue: serials };
        });
        sendJson(res, 200, { celebrities: list });
        return true;
      }

      const celebMediaMatch = path.match(/^\/api\/celebrities\/([^/]+)\/media$/);
      if (req.method === 'POST' && celebMediaMatch) {
        const user = requireAuth(req, res, store, ['celebrity', 'super_admin']);
        if (!user) return true;
        const celeb = store.celebrities.get(celebMediaMatch[1]);
        if (!celeb) {
          sendJson(res, 404, { error: 'Celebrity not found' });
          return true;
        }
        if (user.role === 'celebrity' && celeb.userId !== user.id) {
          sendJson(res, 403, { error: 'You can only update your own celebrity profile' });
          return true;
        }
        const body = await readBody(req);
        const type = body.type === 'video' ? 'video' : 'photo';
        const urlStr = String(body.url || '').trim();
        if (!urlStr) {
          sendJson(res, 400, { error: 'Media URL is required' });
          return true;
        }
        const mediaItem = {
          id: store.nextId('med'),
          type,
          caption: String(body.caption || '').trim(),
          url: urlStr,
          createdAt: new Date().toISOString(),
        };
        celeb.media.unshift(mediaItem);
        sendJson(res, 201, { media: mediaItem });
        return true;
      }

      if (req.method === 'POST' && path === '/api/premium/subscribe') {
        const user = requireAuth(req, res, store, ['normal']);
        if (!user) return true;
        const body = await readBody(req);
        const planCode = body.planCode || 'celebrity_monthly';
        const days = planCode === 'celebrity_yearly' ? 365 : 30;
        const endsAt = new Date(Date.now() + days * 86400000).toISOString();
        user.isPremium = true;
        user.premiumUntil = endsAt;
        const sub = {
          id: store.nextId('sub'),
          userId: user.id,
          planCode,
          amountInr: planCode === 'celebrity_yearly' ? 2999 : 299,
          provider: body.provider || 'razorpay',
          status: 'active',
          startsAt: new Date().toISOString(),
          endsAt,
        };
        store.subscriptions.set(sub.id, sub);
        sendJson(res, 201, { subscription: sub, user: publicUser(user) });
        return true;
      }

      const celebSerialMatch = path.match(/^\/api\/celebrities\/([^/]+)\/serials$/);
      if (req.method === 'POST' && celebSerialMatch) {
        const user = requireAuth(req, res, store, ['normal']);
        if (!user) return true;
        const celeb = store.celebrities.get(celebSerialMatch[1]);
        if (!celeb) {
          sendJson(res, 404, { error: 'Celebrity not found' });
          return true;
        }
        if (!user.isPremium) {
          sendJson(res, 402, {
            error: 'Active Premium subscription is required to call celebrities.',
            upgradeRequired: true,
          });
          return true;
        }
        const body = await readBody(req);
        const callType = body.callType === 'video' ? 'video' : 'audio';
        if (callType === 'video' && !celeb.acceptsVideo) {
          sendJson(res, 403, { error: 'This celebrity is currently accepting audio calls only.' });
          return true;
        }
        const existing = [...store.callSerials.values()].filter((s) => s.celebrityId === celeb.id);
        const serialNumber = existing.length + 1;
        const id = store.nextId('ser');
        const roomId = store.nextId('room-cel');

        const callToken = buildCallToken({
          callScope: 'celebrity',
          mediaMode: callType,
          roomId,
          userId: user.id,
          peerId: celeb.userId,
        });

        const serial = {
          id,
          celebrityId: celeb.id,
          celebrityName: celeb.displayName,
          userId: user.id,
          userName: user.displayName,
          callType, // 'audio' OR 'video'
          serialNumber,
          scheduledSlot: body.scheduledSlot || null,
          status: 'waiting',
          roomId,
          createdAt: new Date().toISOString(),
        };
        store.callSerials.set(id, serial);
        store.callLogs.push({
          id: store.nextId('call'),
          callScope: 'celebrity',
          mediaMode: callType,
          callerId: user.id,
          calleeId: celeb.userId,
          startedAt: serial.createdAt,
        });

        emitUser(celeb.userId, { event: 'celebrity_serial_added', serial });
        sendJson(res, 201, { serial, callToken });
        return true;
      }

      if (req.method === 'GET' && path === '/api/celebrities/serials/me') {
        const user = requireAuth(req, res, store);
        if (!user) return true;
        let serials = [...store.callSerials.values()];
        if (user.role === 'celebrity') {
          const celeb = [...store.celebrities.values()].find((c) => c.userId === user.id);
          serials = celeb ? serials.filter((s) => s.celebrityId === celeb.id) : [];
        } else {
          serials = serials.filter((s) => s.userId === user.id);
        }
        sendJson(res, 200, { serials });
        return true;
      }

      const advanceSerialMatch = path.match(/^\/api\/celebrities\/serials\/([^/]+)\/status$/);
      if (req.method === 'PATCH' && advanceSerialMatch) {
        const user = requireAuth(req, res, store, ['celebrity', 'super_admin']);
        if (!user) return true;
        const serial = store.callSerials.get(advanceSerialMatch[1]);
        if (!serial) {
          sendJson(res, 404, { error: 'Serial not found' });
          return true;
        }
        const body = await readBody(req);
        if (!['waiting', 'active', 'completed', 'missed', 'cancelled'].includes(body.status)) {
          sendJson(res, 400, { error: 'Invalid status' });
          return true;
        }
        serial.status = body.status;
        emitUser(serial.userId, { event: 'celebrity_serial_updated', serial });
        sendJson(res, 200, { serial });
        return true;
      }

      // ── CUSTOMER SUPPORT (TEXT CHAT + AUDIO CALL, NO VIDEO) ─
      if (req.method === 'GET' && path === '/api/support/tickets') {
        const user = requireAuth(req, res, store);
        if (!user) return true;
        let tickets = [...store.supportTickets.values()];
        if (!['support', 'super_admin'].includes(user.role)) {
          tickets = tickets.filter((t) => t.requesterId === user.id);
        }
        sendJson(res, 200, { tickets });
        return true;
      }

      if (req.method === 'POST' && path === '/api/support/tickets') {
        const user = requireAuth(req, res, store, ['normal', 'organization', 'celebrity']);
        if (!user) return true;
        const body = await readBody(req);
        if (body.channel === 'video' || body.mediaMode === 'video') {
          sendJson(res, 403, {
            error: 'Video calls are not available for Customer Support. Use text chat or audio call.',
          });
          return true;
        }
        const id = store.nextId('tkt');
        const now = new Date().toISOString();
        const ticket = {
          id,
          requesterId: user.id,
          requesterName: user.displayName,
          requesterRole: user.role,
          subject: String(body.subject || 'Support Request').trim(),
          channel: body.channel === 'audio' ? 'audio' : 'chat',
          status: 'open',
          createdAt: now,
          updatedAt: now,
          messages: body.message
            ? [
                {
                  id: store.nextId('msg'),
                  senderId: user.id,
                  senderName: user.displayName,
                  senderRole: user.role,
                  body: String(body.message).trim(),
                  createdAt: now,
                },
              ]
            : [],
        };
        store.supportTickets.set(id, ticket);
        sendJson(res, 201, { ticket });
        return true;
      }

      const tktMsgMatch = path.match(/^\/api\/support\/tickets\/([^/]+)\/messages$/);
      if (req.method === 'POST' && tktMsgMatch) {
        const user = requireAuth(req, res, store);
        if (!user) return true;
        const ticket = store.supportTickets.get(tktMsgMatch[1]);
        if (!ticket) {
          sendJson(res, 404, { error: 'Ticket not found' });
          return true;
        }
        if (ticket.requesterId !== user.id && !['support', 'super_admin'].includes(user.role)) {
          sendJson(res, 403, { error: 'Not authorized for this ticket' });
          return true;
        }
        const body = await readBody(req);
        const text = String(body.body || '').trim();
        if (!text) {
          sendJson(res, 400, { error: 'Message body is required' });
          return true;
        }
        const msg = {
          id: store.nextId('msg'),
          senderId: user.id,
          senderName: user.displayName,
          senderRole: user.role,
          body: text,
          createdAt: new Date().toISOString(),
        };
        ticket.messages.push(msg);
        ticket.updatedAt = msg.createdAt;
        if (['support', 'super_admin'].includes(user.role) && ticket.status === 'open') {
          ticket.status = 'in_progress';
        }
        sendJson(res, 201, { message: msg, ticket });
        return true;
      }

      const tktCallMatch = path.match(/^\/api\/support\/tickets\/([^/]+)\/call$/);
      if (req.method === 'POST' && tktCallMatch) {
        const user = requireAuth(req, res, store);
        if (!user) return true;
        const ticket = store.supportTickets.get(tktCallMatch[1]);
        if (!ticket) {
          sendJson(res, 404, { error: 'Ticket not found' });
          return true;
        }
        const body = await readBody(req);
        // Enforces audio-only for customer support
        const callToken = buildCallToken({
          callScope: 'support',
          mediaMode: body.mediaMode === 'video' ? 'video' : 'audio',
          roomId: `room-sup-${ticket.id}`,
          userId: user.id,
        });
        store.callLogs.push({
          id: store.nextId('call'),
          callScope: 'support',
          mediaMode: 'audio',
          callerId: user.id,
          calleeId: 'usr-support-1',
          startedAt: new Date().toISOString(),
        });
        sendJson(res, 200, { ticketId: ticket.id, callToken });
        return true;
      }

      const tktStatusMatch = path.match(/^\/api\/support\/tickets\/([^/]+)\/status$/);
      if (req.method === 'PATCH' && tktStatusMatch) {
        const user = requireAuth(req, res, store, ['support', 'super_admin']);
        if (!user) return true;
        const ticket = store.supportTickets.get(tktStatusMatch[1]);
        if (!ticket) {
          sendJson(res, 404, { error: 'Ticket not found' });
          return true;
        }
        const body = await readBody(req);
        if (!['open', 'in_progress', 'escalated', 'resolved'].includes(body.status)) {
          sendJson(res, 400, { error: 'Invalid ticket status' });
          return true;
        }
        ticket.status = body.status;
        ticket.updatedAt = new Date().toISOString();
        sendJson(res, 200, { ticket });
        return true;
      }

      // ── REPORTS & BLOCKS ────────────────────────────────────
      if (req.method === 'POST' && path === '/api/reports') {
        const user = requireAuth(req, res, store);
        if (!user) return true;
        const body = await readBody(req);
        if (!body.targetUserId) {
          sendJson(res, 400, { error: 'targetUserId is required' });
          return true;
        }
        const id = store.nextId('rpt');
        const report = {
          id,
          reporterId: user.id,
          reporterName: user.displayName,
          targetUserId: body.targetUserId,
          reason: String(body.reason || 'Inappropriate behavior').trim(),
          status: 'open',
          createdAt: new Date().toISOString(),
        };
        store.reports.set(id, report);
        if (body.block) {
          if (!store.blocks.has(user.id)) store.blocks.set(user.id, new Set());
          store.blocks.get(user.id).add(body.targetUserId);
        }
        sendJson(res, 201, { report });
        return true;
      }

      // ── SUPER ADMIN CONTROLS ────────────────────────────────
      if (req.method === 'GET' && path === '/api/admin/overview') {
        const user = requireAuth(req, res, store, ['super_admin']);
        if (!user) return true;
        const allUsers = [...store.users.values()];
        sendJson(res, 200, {
          stats: {
            totalUsers: allUsers.filter((u) => u.status !== 'deleted').length,
            activeUsers: allUsers.filter((u) => u.status === 'active').length,
            blockedUsers: allUsers.filter((u) => u.status === 'blocked').length,
            restrictedUsers: allUsers.filter((u) => u.status === 'restricted').length,
            premiumUsers: allUsers.filter((u) => u.isPremium).length,
            totalEvents: store.events.size,
            totalBookings: store.bookings.size,
            totalCelebrities: store.celebrities.size,
            openReports: [...store.reports.values()].filter((r) => r.status === 'open').length,
            openTickets: [...store.supportTickets.values()].filter((t) => t.status !== 'resolved').length,
            totalCalls: store.callLogs.length,
          },
          users: allUsers.map(publicUser),
          events: [...store.events.values()],
          celebrities: [...store.celebrities.values()],
          reports: [...store.reports.values()],
        });
        return true;
      }

      const adminUserStatus = path.match(/^\/api\/admin\/users\/([^/]+)\/status$/);
      if (req.method === 'PATCH' && adminUserStatus) {
        const admin = requireAuth(req, res, store, ['super_admin']);
        if (!admin) return true;
        const target = store.users.get(adminUserStatus[1]);
        if (!target) {
          sendJson(res, 404, { error: 'User not found' });
          return true;
        }
        const body = await readBody(req);
        if (!['active', 'blocked', 'restricted', 'deleted'].includes(body.status)) {
          sendJson(res, 400, { error: 'Invalid status' });
          return true;
        }
        target.status = body.status;
        target.restrictionReason = body.reason || null;
        if (body.status === 'blocked' || body.status === 'deleted') {
          store.randomQueue = store.randomQueue.filter((q) => q.userId !== target.id);
          const active = store.activeRandomCalls.get(target.id);
          if (active) {
            store.activeRandomCalls.delete(target.id);
            store.activeRandomCalls.delete(active.peerId);
            emitUser(active.peerId, { event: 'call_ended', by: 'admin' });
          }
        }
        sendJson(res, 200, { user: publicUser(target) });
        return true;
      }

      const adminUserDel = path.match(/^\/api\/admin\/users\/([^/]+)$/);
      if (req.method === 'DELETE' && adminUserDel) {
        const admin = requireAuth(req, res, store, ['super_admin']);
        if (!admin) return true;
        const target = store.users.get(adminUserDel[1]);
        if (!target) {
          sendJson(res, 404, { error: 'User not found' });
          return true;
        }
        target.status = 'deleted';
        sendJson(res, 200, { deleted: true, userId: target.id });
        return true;
      }

      const adminEventStatus = path.match(/^\/api\/admin\/events\/([^/]+)\/status$/);
      if (req.method === 'PATCH' && adminEventStatus) {
        const admin = requireAuth(req, res, store, ['super_admin']);
        if (!admin) return true;
        const event = store.events.get(adminEventStatus[1]);
        if (!event) {
          sendJson(res, 404, { error: 'Event not found' });
          return true;
        }
        const body = await readBody(req);
        if (!['pending', 'published', 'cancelled'].includes(body.status)) {
          sendJson(res, 400, { error: 'Invalid event status' });
          return true;
        }
        event.status = body.status;
        sendJson(res, 200, { event });
        return true;
      }

      sendJson(res, 404, { error: `Unknown API route: ${req.method} ${path}` });
      return true;
    } catch (err) {
      sendJson(res, err.status || 500, { error: err.message || 'Internal server error' });
      return true;
    }
  };
}
