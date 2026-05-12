# Strangerz 🌑

Your own anonymous stranger chat site — text & video, with interest-tag matching.

---

## Stack
- **Backend**: Node.js + Express + Socket.io
- **Video**: WebRTC (peer-to-peer, server just does signaling)
- **Frontend**: Vanilla HTML/CSS/JS, no frameworks

---

## Setup

### 1. Install dependencies
```bash
cd strangerz
npm install
```

### 2. Run (dev)
```bash
npm run dev
```
or just
```bash
node server.js
```

### 3. Open
```
http://localhost:3000
```

---

## How it works

### Matchmaking
1. User enters interest tags (optional) and picks text or video mode
2. Server tries to find a match with:
   - Same mode + shared tags (best)
   - Same mode, any tags
   - Any mode + shared tags
   - Any mode, any tags (fallback — pure random)

### Text Chat
Messages are relayed through the server (Socket.io).

### Video Chat
WebRTC peer-to-peer — the server only relays offer/answer/ICE candidates.
STUN: Google's public STUN servers (works on LAN and internet).

> **Note**: For production/internet use, you'll want a TURN server too (for users behind strict NATs). Free option: [Metered TURN](https://www.metered.ca/tools/openrelay/).

---

## Deploying to the internet

### Easy option — Railway
1. Push to GitHub
2. Connect repo on [railway.app](https://railway.app)
3. Set `PORT` env var if needed (Railway sets it automatically)
4. Done — your site is live

### Also works on
- Render (free tier)
- Fly.io
- Any VPS (just `node server.js` behind nginx)

---

## File structure
```
strangerz/
├── server.js           ← Node + Socket.io (matchmaking + signaling)
├── package.json
├── README.md
└── public/
    ├── index.html      ← Landing page
    ├── chat.html       ← Chat room
    ├── style.css       ← Shared styles (dark neon theme)
    ├── particles.js    ← Canvas particle mesh background
    └── app.js          ← Client socket + WebRTC logic
```
