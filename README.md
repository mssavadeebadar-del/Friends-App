# Friends Connect Platform

A full-stack social connecting & entertainment platform featuring:
- **Web App** (all 5 roles: Normal User, Organization, Celebrity, Customer Support, Super Admin)
- **Native Android App** (`mobile/android/` — Kotlin + Jetpack Compose)
- **Native iOS App** (`mobile/ios/` — Swift + SwiftUI)
- **Backend API & Realtime Signaling** (`backend/` — Node.js REST API + WebSocket server)
- **PostgreSQL + PostGIS Schema** (`database/schema.sql`)

## Calling & Chat Matrix (Enforced by Backend)

| Communication | Audio Call | Video Call | Text Chat |
| :--- | :---: | :---: | :---: |
| Normal User ↔ Normal User (Random Friend) | Yes | **No** | No |
| Normal User (Premium) ↔ Celebrity | Yes | **Yes** | — |
| Normal User ↔ Customer Support | Yes | **No** | Yes |
| Celebrity ↔ Customer Support | Yes | **No** | Yes |
| Organization ↔ Customer Support | Yes | **No** | Yes |

Backend call-token issuance strictly enforces `canPublishVideo: true` **only** for `celebrity` video calls; `random_friend` and `support` call sessions always receive `canPublishVideo: false`.

## Quick Start (Local Dev)

No external npm install is required to run the Phase 1 prototype — it runs directly on Node.js 20+ (built-in `node:http`, `node:crypto`, `node:test`).

```powershell
# Start Backend API + Web App + WebSocket server
node backend/src/server.mjs
```

Then open `http://localhost:3000` in your browser.

> **Demo OTP:** In development mode, requesting an OTP returns `devOtp` in the API response and displays it in the UI so you can test login immediately without an SMS provider.

### Run Automated Tests

```powershell
node --test backend/tests/api.test.mjs
```

## Project Layout

```text
Friends App/
├── backend/
│   ├── src/
│   │   ├── store.mjs          # Seeded data store + helpers (Haversine geo, OTP, tokens)
│   │   ├── ws.mjs             # RFC 6455 WebSocket signaling & matchmaking server
│   │   ├── router.mjs         # REST API routes (Auth, Random, Events, Celebrities, Support, Admin)
│   │   └── server.mjs         # HTTP + WebSocket entrypoint (also serves web/)
│   └── tests/
│       └── api.test.mjs       # Integration tests (Auth, RBAC, Call Matrix, Events, Admin)
├── web/
│   ├── index.html             # Single-page web app for all 5 roles
│   ├── styles.css             # Responsive modern UI
│   └── app.js                 # API + WebSocket client & role dashboards
├── database/
│   └── schema.sql             # Production PostgreSQL + PostGIS schema
└── mobile/
    ├── android/               # Native Android (Kotlin + Jetpack Compose)
    └── ios/                   # Native iOS (Swift + SwiftUI)
```

## Production Integration Points

- **Database:** Apply `database/schema.sql` to PostgreSQL 15+ with `postgis` enabled.
- **Cache/Queue:** Replace in-memory matchmaking/serial queues with Redis (`BLPOP`/Lua atomic matching).
- **Audio/Video Media:** Swap the signed signaling tokens in `backend/src/router.mjs` (`issueCallToken`) with LiveKit or Agora SDK token generators while preserving the `canPublishVideo` matrix rule.
- **OTP / SMS:** Connect MSG91, Twilio, or Firebase Auth in `/api/auth/request-otp`.
- **Payments:** Connect Razorpay/Stripe for event tickets, and Apple IAP / Google Play Billing for native app digital celebrity plans.
