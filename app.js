/**
 * app.js — Strangerz client
 * Handles: socket connection, matchmaking, text chat relay, WebRTC video call
 */

// ── Config ──────────────────────────────────────────────────────────────────
const ICE_SERVERS = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
];

// ── State ────────────────────────────────────────────────────────────────────
const tags = JSON.parse(sessionStorage.getItem("sz_tags") || "[]");
const mode = sessionStorage.getItem("sz_mode") || "text";

let peerConn = null;
let localStream = null;
let role = null; // "caller" | "callee"
let connected = false;
let camEnabled = true;
let micEnabled = true;

// ── DOM refs ─────────────────────────────────────────────────────────────────
const statusDot  = document.getElementById("status-dot");
const statusText = document.getElementById("status-text");
const waitingOverlay = document.getElementById("waiting-overlay");
const waitingSub = document.getElementById("waiting-sub");
const messages   = document.getElementById("messages");
const msgInput   = document.getElementById("msg-input");
const sendBtn    = document.getElementById("send-btn");
const skipBtn    = document.getElementById("skip-btn");
const stopBtn    = document.getElementById("stop-btn");
const videoPanel = document.getElementById("video-panel");
const localVideo = document.getElementById("local-video");
const remoteVideo = document.getElementById("remote-video");
const localPlaceholder  = document.getElementById("local-placeholder");
const remotePlaceholder = document.getElementById("remote-placeholder");
const sharedTagsBar = document.getElementById("shared-tags");
const toggleCam  = document.getElementById("toggle-cam");
const toggleMic  = document.getElementById("toggle-mic");

// ── Socket ───────────────────────────────────────────────────────────────────
const socket = io();

// ── Helpers ───────────────────────────────────────────────────────────────────
function setStatus(state, text) {
  statusDot.className = "dot " + state;
  statusText.textContent = text;
}

function addMsg(text, from = "system") {
  const div = document.createElement("div");
  div.className = "msg " + from;
  div.textContent = text;
  messages.appendChild(div);
  messages.scrollTop = messages.scrollHeight;
}

function enableChat() {
  msgInput.disabled = false;
  sendBtn.disabled  = false;
  msgInput.focus();
}

function disableChat() {
  msgInput.disabled = true;
  sendBtn.disabled  = true;
}

function showWaiting(show) {
  waitingOverlay.style.display = show ? "flex" : "none";
}

function setSharedTags(shared) {
  if (!shared || shared.length === 0) return;
  sharedTagsBar.classList.add("visible");
  shared.forEach(t => {
    const span = document.createElement("span");
    span.className = "shared-tag";
    span.textContent = "#" + t;
    sharedTagsBar.appendChild(span);
  });
}

// ── Searching ─────────────────────────────────────────────────────────────────
function startSearch() {
  connected = false;
  disableChat();
  showWaiting(true);
  closePeer();

  const subs = [
    "Scanning the void...",
    "Reaching into the dark...",
    "Casting your signal...",
    "Looking for a stranger...",
    "Almost there...",
  ];
  let i = 0;
  const cycle = setInterval(() => {
    waitingSub.textContent = subs[i % subs.length];
    i++;
  }, 2200);

  socket._waitingCycle = cycle;

  setStatus("waiting", "Searching...");
  socket.emit("find_stranger", { tags, mode });
}

function clearWaitingCycle() {
  if (socket._waitingCycle) {
    clearInterval(socket._waitingCycle);
    socket._waitingCycle = null;
  }
}

// ── WebRTC ────────────────────────────────────────────────────────────────────
async function startLocalStream() {
  try {
    localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    localVideo.srcObject = localStream;
    localPlaceholder.style.display = "none";
    camEnabled = true;
    micEnabled = true;
  } catch (err) {
    console.warn("Camera/mic access denied:", err);
    localStream = null;
    addMsg("Camera/mic access denied. Video unavailable.", "system");
  }
}

function createPeer() {
  closePeer();
  peerConn = new RTCPeerConnection({ iceServers: ICE_SERVERS });

  // Add local tracks
  if (localStream) {
    localStream.getTracks().forEach(track => peerConn.addTrack(track, localStream));
  }

  // Remote stream → video element
  peerConn.ontrack = e => {
    remoteVideo.srcObject = e.streams[0];
    remotePlaceholder.style.display = "none";
  };

  // ICE candidates → server relay
  peerConn.onicecandidate = e => {
    if (e.candidate) socket.emit("webrtc_ice", { candidate: e.candidate });
  };

  peerConn.onconnectionstatechange = () => {
    if (peerConn?.connectionState === "failed") {
      addMsg("Video connection failed.", "system");
    }
  };

  return peerConn;
}

function closePeer() {
  if (peerConn) {
    peerConn.close();
    peerConn = null;
  }
  if (localStream) {
    localStream.getTracks().forEach(t => t.stop());
    localStream = null;
  }
  remoteVideo.srcObject = null;
  localVideo.srcObject  = null;
  remotePlaceholder.style.display = "flex";
  localPlaceholder.style.display  = "flex";
}

// ── Match handler ─────────────────────────────────────────────────────────────
socket.on("matched", async ({ role: r, mode: finalMode, sharedTags }) => {
  clearWaitingCycle();
  role = r;
  connected = true;

  showWaiting(false);
  setStatus("connected", "Connected");
  enableChat();

  // Clear old messages
  messages.innerHTML = "";
  // Clear old shared tags
  sharedTagsBar.innerHTML = '<span style="font-size:9px;letter-spacing:0.15em;text-transform:uppercase;">Common:</span>';
  sharedTagsBar.classList.remove("visible");

  addMsg("Stranger connected.", "system");
  setSharedTags(sharedTags);

  if (finalMode === "video") {
    videoPanel.classList.add("active");
    await startLocalStream();
    const pc = createPeer();

    if (role === "caller") {
      // Caller creates offer
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      socket.emit("webrtc_offer", { offer });
    }
  }
});

socket.on("waiting", () => {
  // Already in waiting UI — just update sub
  waitingSub.textContent = "Waiting for a match...";
});

// ── WebRTC signaling ──────────────────────────────────────────────────────────
socket.on("webrtc_offer", async ({ offer }) => {
  if (!peerConn) createPeer();
  await peerConn.setRemoteDescription(offer);
  const answer = await peerConn.createAnswer();
  await peerConn.setLocalDescription(answer);
  socket.emit("webrtc_answer", { answer });
});

socket.on("webrtc_answer", async ({ answer }) => {
  if (!peerConn) return;
  await peerConn.setRemoteDescription(answer);
});

socket.on("webrtc_ice", async ({ candidate }) => {
  if (!peerConn) return;
  try { await peerConn.addIceCandidate(candidate); } catch (e) { /* ignore */ }
});

// ── Chat ──────────────────────────────────────────────────────────────────────
socket.on("chat_message", ({ text }) => {
  addMsg(text, "stranger");
});

function sendMessage() {
  const text = msgInput.value.trim();
  if (!text || !connected) return;
  socket.emit("chat_message", { text });
  addMsg(text, "you");
  msgInput.value = "";
}

msgInput.addEventListener("keydown", e => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendMessage(); }
});

sendBtn.addEventListener("click", sendMessage);

// ── Stranger left ─────────────────────────────────────────────────────────────
socket.on("stranger_left", () => {
  connected = false;
  disableChat();
  setStatus("disconnected", "Disconnected");
  addMsg("Stranger has disconnected.", "system");
  addMsg("Click Skip to find a new stranger.", "system");
  closePeer();
  videoPanel.classList.remove("active");
});

// ── Skip / Stop ───────────────────────────────────────────────────────────────
skipBtn.addEventListener("click", () => {
  socket.emit("skip");
  addMsg("You skipped.", "system");
  disableChat();
  setStatus("waiting", "Searching...");
  showWaiting(true);
  connected = false;
  closePeer();
  videoPanel.classList.remove("active");
  startSearch();
});

stopBtn.addEventListener("click", () => {
  socket.emit("skip");
  window.location.href = "index.html";
});

socket.on("skipped", () => {
  // Already handled in skip button above
});

// ── Camera / Mic toggles ──────────────────────────────────────────────────────
toggleCam.addEventListener("click", () => {
  if (!localStream) return;
  camEnabled = !camEnabled;
  localStream.getVideoTracks().forEach(t => t.enabled = camEnabled);
  toggleCam.textContent = camEnabled ? "Cam Off" : "Cam On";
  localPlaceholder.style.display = camEnabled ? "none" : "flex";
  localPlaceholder.textContent   = camEnabled ? "" : "Camera off";
});

toggleMic.addEventListener("click", () => {
  if (!localStream) return;
  micEnabled = !micEnabled;
  localStream.getAudioTracks().forEach(t => t.enabled = micEnabled);
  toggleMic.textContent = micEnabled ? "Mic Off" : "Mic On";
});

// ── Init ──────────────────────────────────────────────────────────────────────
if (mode === "video") {
  // Don't show video panel until matched
}

startSearch();
