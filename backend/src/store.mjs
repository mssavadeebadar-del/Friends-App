import crypto from 'node:crypto';

const TOKEN_SECRET = process.env.TOKEN_SECRET || 'friends-connect-dev-secret-change-in-prod';

export const ROLES = ['normal', 'organization', 'celebrity', 'support', 'super_admin'];

/**
 * Calling & Chat Matrix:
 * - random_friend: audio ONLY (no video)
 * - support:       audio ONLY + text chat (no video)
 * - celebrity:     audio AND video (premium required)
 */
export function buildCallToken({ callScope, mediaMode, roomId, userId, peerId }) {
  if (callScope !== 'celebrity' && mediaMode === 'video') {
    const err = new Error(`Video calls are not permitted for scope "${callScope}". Only celebrity calls allow video.`);
    err.status = 403;
    throw err;
  }
  const canPublishVideo = callScope === 'celebrity' && mediaMode === 'video';
  const payload = {
    roomId,
    callScope,
    mediaMode,
    userId,
    peerId: peerId || null,
    canPublishAudio: true,
    canPublishVideo,
    canSubscribe: true,
    exp: Math.floor(Date.now() / 1000) + 3600,
  };
  return {
    token: signPayload(payload),
    roomId,
    callScope,
    mediaMode,
    permissions: {
      canPublishAudio: true,
      canPublishVideo,
    },
  };
}

export function signPayload(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifyToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', TOKEN_SECRET).update(body).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

export function hashOtp(otp) {
  return crypto.createHash('sha256').update(`${otp}:${TOKEN_SECRET}`).digest('hex');
}

export function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 10) / 10;
}

export function createStore() {
  const now = new Date().toISOString();

  const users = new Map([
    [
      'usr-normal-1',
      {
        id: 'usr-normal-1',
        phone: '+919876543210',
        displayName: 'Arjun',
        role: 'normal',
        isVerified: true,
        status: 'active',
        restrictionReason: null,
        isPremium: false,
        premiumUntil: null,
        createdAt: now,
      },
    ],
    [
      'usr-normal-2',
      {
        id: 'usr-normal-2',
        phone: '+919876543211',
        displayName: 'Meera',
        role: 'normal',
        isVerified: true,
        status: 'active',
        restrictionReason: null,
        isPremium: true,
        premiumUntil: '2027-12-31T00:00:00.000Z',
        createdAt: now,
      },
    ],
    [
      'usr-org-1',
      {
        id: 'usr-org-1',
        phone: '+919800000001',
        displayName: 'Malabar Live Events',
        role: 'organization',
        isVerified: true,
        status: 'active',
        restrictionReason: null,
        isPremium: false,
        premiumUntil: null,
        createdAt: now,
      },
    ],
    [
      'usr-celeb-1',
      {
        id: 'usr-celeb-1',
        phone: '+919900000001',
        displayName: 'Aarav Nair',
        role: 'celebrity',
        isVerified: true,
        status: 'active',
        restrictionReason: null,
        isPremium: false,
        premiumUntil: null,
        createdAt: now,
      },
    ],
    [
      'usr-celeb-2',
      {
        id: 'usr-celeb-2',
        phone: '+919900000002',
        displayName: 'Kavya Menon',
        role: 'celebrity',
        isVerified: true,
        status: 'active',
        restrictionReason: null,
        isPremium: false,
        premiumUntil: null,
        createdAt: now,
      },
    ],
    [
      'usr-support-1',
      {
        id: 'usr-support-1',
        phone: '+919700000001',
        displayName: 'Support Desk — Rahul',
        role: 'support',
        isVerified: true,
        status: 'active',
        restrictionReason: null,
        isPremium: false,
        premiumUntil: null,
        createdAt: now,
      },
    ],
    [
      'usr-admin-1',
      {
        id: 'usr-admin-1',
        phone: '+919600000001',
        displayName: 'Super Admin',
        role: 'super_admin',
        isVerified: true,
        status: 'active',
        restrictionReason: null,
        isPremium: true,
        premiumUntil: '2030-01-01T00:00:00.000Z',
        createdAt: now,
      },
    ],
  ]);

  const organizations = new Map([
    [
      'org-1',
      {
        id: 'org-1',
        userId: 'usr-org-1',
        companyName: 'Malabar Live Events',
        description: 'Concerts, tech meetups, and cultural fests across Kerala.',
        verificationStatus: 'approved',
        createdAt: now,
      },
    ],
  ]);

  const events = new Map([
    [
      'evt-1',
      {
        id: 'evt-1',
        orgId: 'org-1',
        orgName: 'Malabar Live Events',
        title: 'Kochi Indie Music Night',
        description: 'Open-air live indie concert at Marine Drive.',
        category: 'Music',
        venue: 'Marine Drive Grounds',
        city: 'Kochi',
        lat: 9.9746,
        lng: 76.2756,
        startTime: '2026-12-28T13:30:00.000Z',
        priceInr: 499,
        totalTickets: 300,
        soldTickets: 42,
        status: 'published',
        createdAt: now,
      },
    ],
    [
      'evt-2',
      {
        id: 'evt-2',
        orgId: 'org-1',
        orgName: 'Malabar Live Events',
        title: 'Kozhikode Beach Food & Tech Fest',
        description: 'Street food showcase paired with startup demos.',
        category: 'Festival',
        venue: 'Kozhikode Beach Arena',
        city: 'Kozhikode',
        lat: 11.2588,
        lng: 75.7804,
        startTime: '2027-01-05T10:00:00.000Z',
        priceInr: 299,
        totalTickets: 500,
        soldTickets: 88,
        status: 'published',
        createdAt: now,
      },
    ],
    [
      'evt-3',
      {
        id: 'evt-3',
        orgId: 'org-1',
        orgName: 'Malabar Live Events',
        title: 'Bengaluru Creators Summit',
        description: 'Meet video creators, musicians, and community builders.',
        category: 'Conference',
        venue: 'Indiranagar Hall',
        city: 'Bengaluru',
        lat: 12.9716,
        lng: 77.5946,
        startTime: '2027-01-18T05:00:00.000Z',
        priceInr: 899,
        totalTickets: 200,
        soldTickets: 15,
        status: 'published',
        createdAt: now,
      },
    ],
  ]);

  const celebrities = new Map([
    [
      'celeb-1',
      {
        id: 'celeb-1',
        userId: 'usr-celeb-1',
        displayName: 'Aarav Nair',
        category: 'Actor & Filmmaker',
        bio: 'Chat live about cinema, behind-the-scenes stories, and creative journeys.',
        isOnline: true,
        acceptsAudio: true,
        acceptsVideo: true,
        verificationStatus: 'approved',
        media: [
          {
            id: 'med-1',
            type: 'photo',
            caption: 'On set in Fort Kochi',
            url: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=600&q=80',
            createdAt: now,
          },
          {
            id: 'med-2',
            type: 'video',
            caption: 'Teaser shoot BTS clip',
            url: 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4',
            createdAt: now,
          },
        ],
        createdAt: now,
      },
    ],
    [
      'celeb-2',
      {
        id: 'celeb-2',
        userId: 'usr-celeb-2',
        displayName: 'Kavya Menon',
        category: 'Playback Singer',
        bio: 'Live acoustic requests, music tips, and one-on-one fan video calls.',
        isOnline: true,
        acceptsAudio: true,
        acceptsVideo: true,
        verificationStatus: 'approved',
        media: [
          {
            id: 'med-3',
            type: 'photo',
            caption: 'Studio rehearsal session',
            url: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=600&q=80',
            createdAt: now,
          },
        ],
        createdAt: now,
      },
    ],
  ]);

  const supportTickets = new Map([
    [
      'tkt-1',
      {
        id: 'tkt-1',
        requesterId: 'usr-normal-1',
        requesterName: 'Arjun',
        requesterRole: 'normal',
        subject: 'Question about random call audio quality',
        channel: 'chat',
        status: 'open',
        createdAt: now,
        updatedAt: now,
        messages: [
          {
            id: 'msg-1',
            senderId: 'usr-normal-1',
            senderName: 'Arjun',
            senderRole: 'normal',
            body: 'Hi team, can I switch audio output to Bluetooth during a friend call?',
            createdAt: now,
          },
        ],
      },
    ],
  ]);

  return {
    users,
    otps: new Map(), // phone -> { otpHash, devOtp, expiresAt, role, displayName }
    organizations,
    events,
    bookings: new Map(),
    celebrities,
    callSerials: new Map(),
    subscriptions: new Map(),
    randomQueue: [], // [{ userId, displayName, joinedAt }]
    activeRandomCalls: new Map(), // userId -> { roomId, peerId, peerName, callScope, mediaMode, startedAt }
    supportTickets,
    reports: new Map(),
    blocks: new Map(), // blockerId -> Set<blockedId>
    callLogs: [],
    nextId(prefix) {
      return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
    },
  };
}
