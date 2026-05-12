const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const { v4: uuidv4 } = require("uuid");
const path = require("path");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*" }
});

app.use(express.static(path.join(__dirname, "public")));

// ── State ──────────────────────────────────────────────────────────────────
// waitingPool: Map<socketId, { socket, tags: string[], mode: "text"|"video" }>
const waitingPool = new Map();

// activePairs: Map<socketId, socketId>  (both directions)
const activePairs = new Map();

// ── Helpers ────────────────────────────────────────────────────────────────
function normalizeTags(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map(t => t.toLowerCase().trim())
    .filter(t => t.length > 0 && t.length < 32)
    .slice(0, 10);
}

function tagsOverlap(a, b) {
  for (const t of a) if (b.includes(t)) return true;
  return false;
}

/**
 * Try to find a match for `socket` from the waiting pool.
 * Priority: same mode + shared tag → same mode any → any mode shared tag → any mode any
 */
function findMatch(socket, tags, mode) {
  const candidates = [...waitingPool.entries()].filter(([id]) => id !== socket.id);
  if (candidates.length === 0) return null;

  const priorities = [
    ([, e]) => e.mode === mode && tagsOverlap(tags, e.tags),
    ([, e]) => e.mode === mode,
    ([, e]) => tagsOverlap(tags, e.tags),
    () => true,
  ];

  for (const pred of priorities) {
    const match = candidates.find(pred);
    if (match) return match;
  }
  return null;
}

function getSharedTags(a, b) {
  return a.filter(t => b.includes(t));
}

function pairUp(socketA, entryA, socketB, entryB) {
  // Remove both from pool
  waitingPool.delete(socketA.id);
  waitingPool.delete(socketB.id);

  // Register pair (both directions)
  activePairs.set(socketA.id, socketB.id);
  activePairs.set(socketB.id, socketA.id);

  const roomId = uuidv4();
  const shared = getSharedTags(entryA.tags, entryB.tags);
  const finalMode = entryA.mode === "video" && entryB.mode === "video" ? "video" : "text";

  // Tell A they're the "caller" (initiates WebRTC offer)
  socketA.emit("matched", {
    roomId,
    role: "caller",
    mode: finalMode,
    sharedTags: shared,
  });

  socketB.emit("matched", {
    roomId,
    role: "callee",
    mode: finalMode,
    sharedTags: shared,
  });
}

// ── Socket events ──────────────────────────────────────────────────────────
io.on("connection", (socket) => {
  console.log(`[+] ${socket.id} connected`);

  // Client wants to find a stranger
  socket.on("find_stranger", ({ tags, mode }) => {
    const normTags = normalizeTags(tags);
    const safeMode = mode === "video" ? "video" : "text";

    // If already paired, ignore
    if (activePairs.has(socket.id)) return;

    // If already waiting, update entry
    waitingPool.set(socket.id, { socket, tags: normTags, mode: safeMode });

    const match = findMatch(socket, normTags, safeMode);
    if (match) {
      const [matchId, matchEntry] = match;
      pairUp(socket, { tags: normTags, mode: safeMode }, matchEntry.socket, matchEntry);
    } else {
      socket.emit("waiting");
    }
  });

  // ── Chat relay ────────────────────────────────────────────────────────────
  socket.on("chat_message", ({ text }) => {
    const partnerId = activePairs.get(socket.id);
    if (!partnerId) return;
    const partner = io.sockets.sockets.get(partnerId);
    if (partner) partner.emit("chat_message", { text, from: "stranger" });
  });

  // ── WebRTC signaling relay ────────────────────────────────────────────────
  socket.on("webrtc_offer", ({ offer }) => {
    const partnerId = activePairs.get(socket.id);
    if (!partnerId) return;
    io.to(partnerId).emit("webrtc_offer", { offer });
  });

  socket.on("webrtc_answer", ({ answer }) => {
    const partnerId = activePairs.get(socket.id);
    if (!partnerId) return;
    io.to(partnerId).emit("webrtc_answer", { answer });
  });

  socket.on("webrtc_ice", ({ candidate }) => {
    const partnerId = activePairs.get(socket.id);
    if (!partnerId) return;
    io.to(partnerId).emit("webrtc_ice", { candidate });
  });

  // ── Skip / disconnect ────────────────────────────────────────────────────
  socket.on("skip", () => cleanup(socket, true));
  socket.on("disconnect", () => cleanup(socket, false));

  function cleanup(sock, selfInitiated) {
    waitingPool.delete(sock.id);

    const partnerId = activePairs.get(sock.id);
    if (partnerId) {
      activePairs.delete(sock.id);
      activePairs.delete(partnerId);
      const partner = io.sockets.sockets.get(partnerId);
      if (partner) partner.emit("stranger_left");
    }

    if (selfInitiated) sock.emit("skipped");
    console.log(`[-] ${sock.id} cleaned up`);
  }

  // ── Stats (optional) ─────────────────────────────────────────────────────
  socket.on("get_stats", () => {
    socket.emit("stats", {
      online: io.sockets.sockets.size,
      waiting: waitingPool.size,
      chatting: activePairs.size / 2,
    });
  });
});

// ── Start ──────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`\n🌑 Strangerz running → http://localhost:${PORT}\n`);
});
