const state = {
  token: localStorage.getItem('fc_token') || null,
  user: null,
  ws: null,
  activePeerId: null,
  coords: { lat: 9.9312, lng: 76.2673 },
  currentTab: null,
};

const $ = (sel) => document.querySelector(sel);

function toast(msg, kind = 'info') {
  const el = $('#toast');
  if (!el) return;
  el.textContent = msg;
  el.className = `toast ${kind}`;
  el.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add('hidden'), 5000);
}

async function api(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const res = await fetch(path, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function connectWs() {
  if (!state.token) return;
  if (state.ws) {
    try { state.ws.close(); } catch {}
  }
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${proto}//${location.host}/ws?token=${encodeURIComponent(state.token)}`);
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.event === 'queue_joined') {
      setRandomUI('waiting', 'Waiting for an online friend...', 'Audio-only queue active (no video).');
    } else if (msg.event === 'random_matched') {
      state.activePeerId = msg.peerId;
      setRandomUI(
        'matched',
        `Connected (Audio) with ${msg.peerName}`,
        `Room: ${msg.roomId} · canPublishVideo = ${msg.callToken.permissions.canPublishVideo}`
      );
      toast(`Matched with ${msg.peerName} for an audio call!`, 'success');
    } else if (msg.event === 'call_ended') {
      state.activePeerId = null;
      setRandomUI('idle', 'Call ended', 'Click below to connect with another random friend.');
      toast('Audio call ended.');
    } else if (msg.event === 'celebrity_serial_added' || msg.event === 'celebrity_serial_updated') {
      if (state.currentTab === 'celebrities') loadCelebrities();
      if (state.currentTab === 'celeb-portal') loadCelebPortal();
    }
  };
  state.ws = ws;
}

function setRandomUI(mode, title, sub) {
  $('#random-status-text').textContent = title;
  $('#random-sub-text').textContent = sub;
  $('#random-join-btn').classList.toggle('hidden', mode !== 'idle');
  $('#random-leave-btn').classList.toggle('hidden', mode !== 'waiting');
  $('#random-end-btn').classList.toggle('hidden', mode !== 'matched');
  $('#random-report-btn').classList.toggle('hidden', mode !== 'matched');
}

function tabsForRole(role) {
  if (role === 'normal') {
    return [
      { id: 'random', label: 'Random Friends (Audio)' },
      { id: 'events', label: 'Events Nearby' },
      { id: 'celebrities', label: 'Celebrities (Audio/Video)' },
      { id: 'support', label: 'Customer Support' },
    ];
  }
  if (role === 'organization') {
    return [
      { id: 'org', label: 'Organization Events' },
      { id: 'support', label: 'Customer Support' },
    ];
  }
  if (role === 'celebrity') {
    return [
      { id: 'celeb-portal', label: 'My Celebrity Portal' },
      { id: 'support', label: 'Customer Support' },
    ];
  }
  if (role === 'support') {
    return [{ id: 'support', label: 'Support Desk Queue' }];
  }
  return [
    { id: 'admin', label: 'Super Admin' },
    { id: 'events', label: 'Events' },
    { id: 'celebrities', label: 'Celebrities' },
    { id: 'support', label: 'Support Desk' },
  ];
}

function switchTab(tabId) {
  state.currentTab = tabId;
  document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tabId));
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('hidden', p.id !== `tab-${tabId}`));

  if (tabId === 'events') loadEvents();
  if (tabId === 'celebrities') loadCelebrities();
  if (tabId === 'org') loadOrgPortal();
  if (tabId === 'celeb-portal') loadCelebPortal();
  if (tabId === 'support') loadSupport();
  if (tabId === 'admin') loadAdmin();
}

function renderApp() {
  const loggedIn = Boolean(state.user);
  $('#auth-view').classList.toggle('hidden', loggedIn);
  $('#app-view').classList.toggle('hidden', !loggedIn);
  $('#user-bar').classList.toggle('hidden', !loggedIn);
  if (!loggedIn) return;

  $('#user-name').textContent = state.user.displayName;
  $('#user-badge').textContent = state.user.role.replace('_', ' ');
  $('#premium-badge').classList.toggle('hidden', !state.user.isPremium);
  $('#upgrade-premium-btn').classList.toggle('hidden', state.user.isPremium || state.user.role !== 'normal');
  $('#new-ticket-card').classList.toggle('hidden', ['support', 'super_admin'].includes(state.user.role));

  const tabs = tabsForRole(state.user.role);
  const nav = $('#nav-tabs');
  nav.innerHTML = tabs
    .map((t) => `<button class="tab-btn" data-tab="${t.id}">${t.label}</button>`)
    .join('');
  nav.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  switchTab(tabs[0].id);
  connectWs();
}

// ── AUTH ─────────────────────────────────────────────────────
async function loadDemoAccounts() {
  try {
    const { accounts } = await api('/api/demo-accounts');
    $('#demo-accounts').innerHTML = accounts
      .map(
        (a) =>
          `<button class="btn btn-ghost btn-sm" data-phone="${a.phone}" data-role="${a.role}" data-name="${a.displayName}">
            ${a.displayName}<br><small class="muted">${a.role}</small>
          </button>`
      )
      .join('');
    $('#demo-accounts').querySelectorAll('button').forEach((btn) => {
      btn.addEventListener('click', () => {
        $('#phone-input').value = btn.dataset.phone;
        $('#role-select').value = btn.dataset.role;
        $('#name-input').value = btn.dataset.name;
      });
    });
  } catch {}
}

$('#send-otp-btn').addEventListener('click', async () => {
  try {
    const data = await api('/api/auth/request-otp', {
      method: 'POST',
      body: JSON.stringify({
        phone: $('#phone-input').value.trim(),
        role: $('#role-select').value,
        displayName: $('#name-input').value.trim(),
      }),
    });
    $('#dev-otp-banner').textContent = `Dev OTP: ${data.devOtp}`;
    $('#dev-otp-banner').classList.remove('hidden');
    $('#otp-input').value = data.devOtp;
    $('#otp-step').classList.remove('hidden');
  } catch (e) {
    alert(e.message);
  }
});

$('#verify-otp-btn').addEventListener('click', async () => {
  try {
    const data = await api('/api/auth/verify-otp', {
      method: 'POST',
      body: JSON.stringify({
        phone: $('#phone-input').value.trim(),
        otp: $('#otp-input').value.trim(),
      }),
    });
    state.token = data.accessToken;
    state.user = data.user;
    localStorage.setItem('fc_token', state.token);
    renderApp();
  } catch (e) {
    alert(e.message);
  }
});

$('#logout-btn').addEventListener('click', () => {
  state.token = null;
  state.user = null;
  localStorage.removeItem('fc_token');
  if (state.ws) state.ws.close();
  renderApp();
});

// ── RANDOM FRIENDS (AUDIO ONLY) ──────────────────────────────
$('#random-join-btn').addEventListener('click', async () => {
  try {
    const res = await api('/api/random/join', { method: 'POST', body: JSON.stringify({ mediaMode: 'audio' }) });
    if (res.status === 'matched') {
      state.activePeerId = res.peerId;
      setRandomUI(
        'matched',
        `Connected (Audio) with ${res.peerName}`,
        `Room: ${res.callToken.roomId} · canPublishVideo = ${res.callToken.permissions.canPublishVideo}`
      );
      toast(`Matched with ${res.peerName}!`, 'success');
    } else {
      setRandomUI('waiting', 'Waiting for an online friend...', 'Open another browser tab with a 2nd Normal User to test matching.');
    }
  } catch (e) {
    toast(e.message, 'error');
  }
});

$('#random-leave-btn').addEventListener('click', async () => {
  await api('/api/random/leave', { method: 'POST' });
  setRandomUI('idle', 'Ready to connect', 'Click the button below to join the online audio queue.');
});

$('#random-end-btn').addEventListener('click', async () => {
  await api('/api/random/end', { method: 'POST' });
  state.activePeerId = null;
  setRandomUI('idle', 'Call ended', 'Click below to connect with another random friend.');
});

$('#random-report-btn').addEventListener('click', async () => {
  if (!state.activePeerId) return;
  await api('/api/reports', {
    method: 'POST',
    body: JSON.stringify({ targetUserId: state.activePeerId, reason: 'Inappropriate audio call', block: true }),
  });
  await api('/api/random/end', { method: 'POST' });
  state.activePeerId = null;
  setRandomUI('idle', 'User reported & blocked', 'You will not be matched with this user again.');
  toast('Report submitted to Super Admin.', 'success');
});

// ── EVENTS ───────────────────────────────────────────────────
$('#location-select').addEventListener('change', (e) => {
  const [lat, lng] = e.target.value.split(',').map(Number);
  state.coords = { lat, lng };
  loadEvents();
});

$('#geo-btn').addEventListener('click', () => {
  if (!navigator.geolocation) return toast('Geolocation not supported', 'error');
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      state.coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      toast('Location updated from GPS!', 'success');
      loadEvents();
    },
    () => toast('Could not access GPS; using selected city.', 'error')
  );
});

async function loadEvents() {
  const { events } = await api(`/api/events?lat=${state.coords.lat}&lng=${state.coords.lng}`);
  $('#events-grid').innerHTML = events
    .map(
      (e) => `
      <div class="card">
        <div class="row-between">
          <span class="badge">${e.category}</span>
          <span class="muted">${e.distanceKm !== null ? `${e.distanceKm} km away` : ''}</span>
        </div>
        <h3>${e.title}</h3>
        <p class="muted">${e.description}</p>
        <p><strong>${e.venue}, ${e.city}</strong></p>
        <div class="row-between">
          <span>₹${e.priceInr} · ${e.availableTickets} left</span>
          ${state.user.role === 'normal' ? `<button class="btn btn-primary btn-sm" data-book="${e.id}">Book Ticket</button>` : ''}
        </div>
      </div>`
    )
    .join('');

  $('#events-grid').querySelectorAll('[data-book]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        const { booking } = await api(`/api/events/${btn.dataset.book}/book`, {
          method: 'POST',
          body: JSON.stringify({ qty: 1 }),
        });
        toast(`Ticket booked! QR: ${booking.qrCode}`, 'success');
        loadEvents();
      } catch (e) {
        toast(e.message, 'error');
      }
    });
  });

  const { bookings } = await api('/api/bookings/me');
  $('#my-bookings').innerHTML = bookings.length
    ? bookings
        .map(
          (b) => `<div class="list-item">
            <div><strong>${b.eventTitle}</strong><br><small class="muted">${b.venue}, ${b.city} · Qty: ${b.qty}</small></div>
            <span class="badge badge-audio">${b.qrCode}</span>
          </div>`
        )
        .join('')
    : '<p class="muted">No tickets booked yet.</p>';
}

// ── CELEBRITIES (AUDIO + VIDEO) ──────────────────────────────
$('#upgrade-premium-btn').addEventListener('click', async () => {
  try {
    const res = await api('/api/premium/subscribe', {
      method: 'POST',
      body: JSON.stringify({ planCode: 'celebrity_monthly', provider: 'razorpay' }),
    });
    state.user = res.user;
    renderApp();
    toast('Premium activated! You can now Audio & Video call celebrities.', 'success');
  } catch (e) {
    toast(e.message, 'error');
  }
});

async function loadCelebrities() {
  const { celebrities } = await api('/api/celebrities');
  $('#celebrities-grid').innerHTML = celebrities
    .map(
      (c) => `
      <div class="card">
        <div class="row-between">
          <span class="badge">${c.category}</span>
          <span class="badge ${c.isOnline ? 'badge-audio' : ''}">${c.isOnline ? 'Online' : 'Offline'}</span>
        </div>
        <h3>${c.displayName}</h3>
        <p class="muted">${c.bio}</p>
        <div class="media-strip">
          ${c.media
            .map((m) => (m.type === 'video' ? `<video src="${m.url}" muted controls></video>` : `<img src="${m.url}" alt="${m.caption}" />`))
            .join('')}
        </div>
        <div class="row gap-sm">
          <button class="btn btn-success btn-sm" data-cel-call="${c.id}" data-type="audio">Audio Call</button>
          <button class="btn btn-primary btn-sm" data-cel-call="${c.id}" data-type="video">Video Call</button>
          <span class="muted">Queue: ${c.queueCount}</span>
        </div>
      </div>`
    )
    .join('');

  $('#celebrities-grid').querySelectorAll('[data-cel-call]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        const res = await api(`/api/celebrities/${btn.dataset.celCall}/serials`, {
          method: 'POST',
          body: JSON.stringify({ callType: btn.dataset.type }),
        });
        toast(
          `Serial #${res.serial.serialNumber} booked (${res.serial.callType.toUpperCase()} call) · canPublishVideo=${res.callToken.permissions.canPublishVideo}`,
          'success'
        );
        loadCelebrities();
      } catch (e) {
        toast(e.message, 'error');
      }
    });
  });

  const { serials } = await api('/api/celebrities/serials/me');
  $('#my-serials').innerHTML = serials.length
    ? serials
        .map(
          (s) => `<div class="list-item">
            <div><strong>#${s.serialNumber} · ${s.celebrityName}</strong><br><small class="muted">${s.callType.toUpperCase()} call · Room ${s.roomId}</small></div>
            <span class="badge ${s.callType === 'video' ? 'badge-video' : 'badge-audio'}">${s.status}</span>
          </div>`
        )
        .join('')
    : '<p class="muted">No call serials booked yet.</p>';
}

// ── ORGANIZATION PORTAL ──────────────────────────────────────
async function loadOrgPortal() {
  const { events } = await api('/api/events?all=true');
  $('#org-events-list').innerHTML = events
    .map(
      (e) => `<div class="list-item">
        <div><strong>${e.title}</strong> (${e.city})<br><small class="muted">${e.soldTickets}/${e.totalTickets} tickets sold · ₹${e.priceInr}</small></div>
        <span class="badge">${e.status}</span>
      </div>`
    )
    .join('');
}

$('#create-event-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const fd = new FormData(ev.target);
  try {
    await api('/api/events', {
      method: 'POST',
      body: JSON.stringify(Object.fromEntries(fd.entries())),
    });
    ev.target.reset();
    toast('Event created!', 'success');
    loadOrgPortal();
  } catch (e) {
    toast(e.message, 'error');
  }
});

// ── CELEBRITY PORTAL ─────────────────────────────────────────
async function loadCelebPortal() {
  const { serials } = await api('/api/celebrities/serials/me');
  $('#celeb-serials-list').innerHTML = serials.length
    ? serials
        .map(
          (s) => `<div class="list-item">
            <div><strong>Serial #${s.serialNumber} · ${s.userName}</strong><br><small class="muted">${s.callType.toUpperCase()} Call</small></div>
            <div class="row gap-sm">
              <span class="badge ${s.callType === 'video' ? 'badge-video' : 'badge-audio'}">${s.status}</span>
              ${s.status === 'waiting' ? `<button class="btn btn-primary btn-sm" data-ser="${s.id}" data-st="active">Start Call</button>` : ''}
              ${s.status === 'active' ? `<button class="btn btn-success btn-sm" data-ser="${s.id}" data-st="completed">Complete</button>` : ''}
            </div>
          </div>`
        )
        .join('')
    : '<p class="muted">No incoming call serials yet.</p>';

  $('#celeb-serials-list').querySelectorAll('[data-ser]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await api(`/api/celebrities/serials/${btn.dataset.ser}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: btn.dataset.st }),
      });
      loadCelebPortal();
    });
  });
}

$('#add-media-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const fd = new FormData(ev.target);
  try {
    const { celebrities } = await api('/api/celebrities');
    const mine = celebrities.find((c) => c.userId === state.user.id);
    if (!mine) throw new Error('Celebrity profile not found');
    await api(`/api/celebrities/${mine.id}/media`, {
      method: 'POST',
      body: JSON.stringify(Object.fromEntries(fd.entries())),
    });
    ev.target.reset();
    toast('Media added to your profile!', 'success');
  } catch (e) {
    toast(e.message, 'error');
  }
});

// ── CUSTOMER SUPPORT (TEXT CHAT + AUDIO ONLY) ────────────────
async function loadSupport() {
  const { tickets } = await api('/api/support/tickets');
  $('#tickets-list').innerHTML = tickets.length
    ? tickets
        .map(
          (t) => `<div class="card">
            <div class="row-between">
              <div><strong>${t.subject}</strong> <span class="badge">${t.requesterRole}</span></div>
              <div class="row gap-sm">
                <span class="badge badge-audio">${t.channel}</span>
                <span class="badge">${t.status}</span>
                <button class="btn btn-success btn-sm" data-sup-call="${t.id}">Audio Call Support</button>
              </div>
            </div>
            <div class="messages-box">
              ${t.messages
                .map((m) => `<div class="msg"><div class="meta">${m.senderName} (${m.senderRole})</div>${m.body}</div>`)
                .join('')}
            </div>
            <form class="row gap-sm" data-reply="${t.id}">
              <input style="flex:1" name="body" placeholder="Write a message..." required />
              <button class="btn btn-primary btn-sm" type="submit">Send</button>
            </form>
          </div>`
        )
        .join('')
    : '<p class="muted">No support tickets yet.</p>';

  $('#tickets-list').querySelectorAll('[data-sup-call]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        const res = await api(`/api/support/tickets/${btn.dataset.supCall}/call`, {
          method: 'POST',
          body: JSON.stringify({ mediaMode: 'audio' }),
        });
        toast(`Support audio call ready! Room: ${res.callToken.roomId} · canPublishVideo=${res.callToken.permissions.canPublishVideo}`, 'success');
      } catch (e) {
        toast(e.message, 'error');
      }
    });
  });

  $('#tickets-list').querySelectorAll('[data-reply]').forEach((form) => {
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const body = new FormData(form).get('body');
      await api(`/api/support/tickets/${form.dataset.reply}/messages`, {
        method: 'POST',
        body: JSON.stringify({ body }),
      });
      loadSupport();
    });
  });
}

$('#create-ticket-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const fd = new FormData(ev.target);
  try {
    await api('/api/support/tickets', {
      method: 'POST',
      body: JSON.stringify(Object.fromEntries(fd.entries())),
    });
    ev.target.reset();
    toast('Support request created!', 'success');
    loadSupport();
  } catch (e) {
    toast(e.message, 'error');
  }
});

// ── SUPER ADMIN ──────────────────────────────────────────────
async function loadAdmin() {
  const data = await api('/api/admin/overview');
  $('#admin-stats').innerHTML = Object.entries(data.stats)
    .map(
      ([k, v]) => `<div class="stat-card"><div class="num">${v}</div><div class="lbl">${k}</div></div>`
    )
    .join('');

  const tbody = $('#admin-users-table tbody');
  tbody.innerHTML = data.users
    .map(
      (u) => `<tr>
        <td>${u.displayName}</td>
        <td>${u.phone}</td>
        <td><span class="badge">${u.role}</span></td>
        <td><span class="badge ${u.status === 'blocked' || u.status === 'deleted' ? 'badge-danger' : 'badge-audio'}">${u.status}</span></td>
        <td class="row gap-sm">
          ${u.role !== 'super_admin' ? `
            <button class="btn btn-ghost btn-sm" data-ust="${u.id}" data-val="active">Activate</button>
            <button class="btn btn-gold btn-sm" data-ust="${u.id}" data-val="restricted">Restrict</button>
            <button class="btn btn-danger btn-sm" data-ust="${u.id}" data-val="blocked">Block</button>
          ` : '<span class="muted">Protected</span>'}
        </td>
      </tr>`
    )
    .join('');

  tbody.querySelectorAll('[data-ust]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await api(`/api/admin/users/${btn.dataset.ust}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: btn.dataset.val, reason: 'Admin action' }),
      });
      toast(`User updated to ${btn.dataset.val}`, 'success');
      loadAdmin();
    });
  });

  $('#admin-reports-list').innerHTML = data.reports.length
    ? data.reports
        .map(
          (r) => `<div class="list-item">
            <div><strong>${r.reason}</strong><br><small class="muted">Reporter: ${r.reporterName} → Target: ${r.targetUserId}</small></div>
            <span class="badge badge-danger">${r.status}</span>
          </div>`
        )
        .join('')
    : '<p class="muted">No moderation reports.</p>';
}

// ── INIT ─────────────────────────────────────────────────────
(async () => {
  await loadDemoAccounts();
  if (state.token) {
    try {
      const { user } = await api('/api/auth/me');
      state.user = user;
    } catch {
      state.token = null;
      localStorage.removeItem('fc_token');
    }
  }
  renderApp();
})();
