
const $ = id => document.getElementById(id);
const video = $("video"), overlay = $("overlay"), ctx = overlay.getContext("2d");

/* ---------- Settings (saved in LocalStorage) ---------- */
function load(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage blocked */ }
}
const settings = { sleepAfter: 2.5, drowsyAfter: 0.5, threshold: 0.2, volume: 0.8, sound: "siren", theme: "dark", ...load("sg-settings", {}) };

for (const id of ["sleepAfter", "drowsyAfter", "threshold", "volume"]) {
  const input = $(id), out = input.parentElement.querySelector("output");
  input.value = settings[id];
  out.textContent = settings[id];
  input.oninput = () => { settings[id] = +input.value; out.textContent = input.value; save("sg-settings", settings); };
}
$("sound").value = settings.sound === "custom" ? "siren" : settings.sound;
$("sound").onchange = e => { stopSound(); settings.sound = e.target.value; save("sg-settings", settings); };

function applyTheme() {
  document.documentElement.dataset.theme = settings.theme;
  $("themeBtn").textContent = settings.theme === "dark" ? "Light mode" : "Dark mode";
}
$("themeBtn").onclick = () => { settings.theme = settings.theme === "dark" ? "light" : "dark"; applyTheme(); save("sg-settings", settings); };
applyTheme();

/* ---------- Alarm ---------- */
let audioCtx, toneTimer, customUrl, testing = false, silenced = false;
const player = new Audio();
player.loop = true;

function beep() {
  const osc = audioCtx.createOscillator(), gain = audioCtx.createGain(), t = audioCtx.currentTime;
  osc.type = "square";
  osc.frequency.setValueAtTime(880, t);
  if (settings.sound === "siren") osc.frequency.linearRampToValueAtTime(1500, t + 0.4);
  gain.gain.value = settings.volume * 0.4;
  osc.connect(gain).connect(audioCtx.destination);
  osc.start(t);
  osc.stop(t + (settings.sound === "siren" ? 0.45 : 0.2));
}
function unlockAudio() { audioCtx ??= new AudioContext(); audioCtx.resume(); }
function startSound() {
  if (toneTimer || !player.paused) return;
  unlockAudio();
  const src = settings.sound === "file" ? "assets/alarm.mp3" : settings.sound === "custom" ? customUrl : null;
  const useTone = () => { if (!toneTimer) { beep(); toneTimer = setInterval(beep, 500); } };
  if (!src) return useTone();
  player.src = src;
  player.volume = settings.volume;
  player.play().catch(e => { if (e.name !== "AbortError") useTone(); }); // fall back if file fails
}
function stopSound() {
  clearInterval(toneTimer); toneTimer = null;
  player.pause();
  testing = false;
  $("testBtn").textContent = "Test alarm";
}
$("testBtn").onclick = () => {
  if (testing) return stopSound();
  startSound(); testing = true; $("testBtn").textContent = "Stop test";
};
$("soundFile").onchange = e => {
  const file = e.target.files[0];
  if (!file) return;
  stopSound();
  if (customUrl) URL.revokeObjectURL(customUrl);
  customUrl = URL.createObjectURL(file);
  settings.sound = $("sound").value = "custom";
};
$("silenceBtn").onclick = () => { silenced = true; stopSound(); $("warning").hidden = true; };

/* ---------- Notifications ---------- */
$("notifyBtn").onclick = async () => {
  if (!("Notification" in window)) return ($("notifyBtn").textContent = "Notifications unsupported");
  const result = await Notification.requestPermission();
  $("notifyBtn").textContent = result === "granted" ? "Notifications on" : "Notifications blocked";
};
function notify() {
  if (window.Notification?.permission !== "granted") return;
  try { new Notification("SLEEP GUARD AI", { body: "Possible sleeping detected. Wake up!", icon: "assets/logo.png" }); }
  catch { /* some mobile browsers do not allow this */ }
}

/* ---------- Chart ---------- */
const line = (label, color) => ({ label, data: [], borderColor: color, pointRadius: 0, tension: 0.3 });
const chart = window.Chart && new Chart($("chart"), {
  type: "line",
  data: { labels: [], datasets: [line("Sleepiness %", "#8b5cf6"), line("Eye openness %", "#22d3ee")] },
  options: { maintainAspectRatio: false, animation: false, scales: { y: { min: 0, max: 100 }, x: { ticks: { maxTicksLimit: 8 } } } }
});

/* ---------- Face measurements ---------- */
const RIGHT_EYE = [33, 160, 158, 133, 153, 144], LEFT_EYE = [362, 385, 387, 263, 373, 380];
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
// Eye Aspect Ratio: eyelid gap divided by eye width
const eyeRatio = (p, i) => (dist(p[i[1]], p[i[5]]) + dist(p[i[2]], p[i[4]])) / (2 * dist(p[i[0]], p[i[3]]));

function measure(face) {
  const p = face.map(l => ({ x: l.x * video.videoWidth, y: l.y * video.videoHeight }));
  const eyeY = (p[33].y + p[263].y) / 2;
  return {
    ear: (eyeRatio(p, RIGHT_EYE) + eyeRatio(p, LEFT_EYE)) / 2,
    mouth: dist(p[13], p[14]) / dist(p[78], p[308]),
    pitch: (p[1].y - eyeY) / (p[152].y - eyeY) // nose position: rises when the head tips forward
  };
}
// Width x height of the face box, used to pick the closest person
function faceArea(face) {
  const xs = face.map(l => l.x), ys = face.map(l => l.y);
  return (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
}

/* ---------- Session state ---------- */
let landmarker, stream, timer, s, running = false, run = 0;

function newSession() {
  return { start: Date.now(), state: "Idle", since: Date.now(), closedAt: 0, openAt: 0, yawnAt: 0, yawning: false,
    yawnTimes: [], yawns: 0, events: 0, inEvent: false, window: [], samples: [], lastSample: 0,
    calib: { until: Date.now() + 3000, ear: [], pitch: [] }, basePitch: null };
}

const COLORS = { Awake: "#22c55e", Drowsy: "#eab308", Sleeping: "#ef4444" };
function setState(name) {
  if (s.state !== name) { s.state = name; s.since = Date.now(); }
  $("status").textContent = name;
  document.documentElement.style.setProperty("--state", COLORS[name] || "#8b5cf6");
}
const median = a => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const clock = ms => [Math.floor(ms / 60000), Math.floor(ms / 1000) % 60].map(n => String(n).padStart(2, "0")).join(":");

/* ---------- Detection logic ---------- */
function analyse(m) {
  const now = Date.now();

  // Calibration: learn this user's open-eye and head position for 3 seconds
  if (s.calib) {
    s.calib.ear.push(m.ear); s.calib.pitch.push(m.pitch);
    $("message").textContent = "Calibrating: look at the screen with eyes open.";
    if (now < s.calib.until) return null;
    settings.threshold = Math.min(0.3, Math.max(0.1, +(median(s.calib.ear) * 0.72).toFixed(3)));
    $("threshold").value = settings.threshold;
    $("threshold").dispatchEvent(new Event("input"));
    s.basePitch = median(s.calib.pitch);
    s.calib = null;
  }

  const closed = m.ear < settings.threshold;
  if (closed) { s.closedAt ||= now; s.openAt = 0; }
  else { s.closedAt = 0; s.openAt ||= now; }
  const closedFor = closed ? (now - s.closedAt) / 1000 : 0;
  const headDown = m.pitch - s.basePitch > 0.09;

  // Yawn: mouth wide open for 1.5 s, counted once
  if (m.mouth > 0.6) {
    s.yawnAt ||= now;
    if (!s.yawning && now - s.yawnAt > 1500) { s.yawning = true; s.yawns++; s.yawnTimes.push(now); }
  } else { s.yawnAt = 0; s.yawning = false; }
  s.yawnTimes = s.yawnTimes.filter(t => now - t < 120000);

  // Share of the last 60 s with eyes closed, ignoring short blinks
  s.window.push({ t: now, long: closedFor >= settings.drowsyAfter });
  s.window = s.window.filter(f => now - f.t < 60000);
  const closedShare = s.window.filter(f => f.long).length / Math.max(s.window.length, 150);

  const limit = settings.sleepAfter * (headDown ? 0.7 : 1); // head drop = earlier warning
  let score = closedFor >= settings.drowsyAfter ? (closedFor / limit) * 100 : 0;
  score = Math.max(score, closedShare * 250) + s.yawnTimes.length * 12 + (headDown ? (closed ? 25 : 10) : 0);
  const sleeping = closedFor >= limit;
  score = sleeping ? 100 : Math.min(99, Math.round(score));

  setState(sleeping ? "Sleeping" : closedFor >= settings.drowsyAfter || score >= 40 ? "Drowsy" : "Awake");

  if (sleeping && !s.inEvent) { s.inEvent = true; s.events++; silenced = false; notify(); }
  if (s.openAt && now - s.openAt > 1000) s.inEvent = false;

  $("eyes").textContent = closed ? "CLOSED" : "OPEN";
  $("head").textContent = headDown ? "Dropping" : "Upright";
  return { score, closed, headDown };
}

function setAlarm(on) {
  if (on && !silenced) { $("warning").hidden = false; if (testing) stopSound(); startSound(); }
  else { $("warning").hidden = true; if (!testing) stopSound(); }
}

/* ---------- Main loop (about 15 frames per second) ---------- */
function loop() {
  if (!running) return;
  if (video.readyState >= 2) {
    const faces = landmarker.detectForVideo(video, performance.now()).faceLandmarks;
    overlay.width = video.videoWidth; overlay.height = video.videoHeight;
    let result = null, m = null;

    if (!faces.length) {
      s.closedAt = s.openAt = s.yawnAt = 0;
      $("message").textContent = s.state === "Sleeping" ? "Face lost while sleeping. Sit up and face the camera." : "Face not detected. Face the camera in good light.";
      if (s.state !== "Sleeping") setState("No face");
      $("eyes").textContent = $("head").textContent = $("ear").textContent = "–";
    } else {
      const face = faces.reduce((a, b) => faceArea(b) > faceArea(a) ? b : a);
      ctx.fillStyle = "#22d3ee";
      for (const i of [...RIGHT_EYE, ...LEFT_EYE, 13, 14, 78, 308])
        ctx.fillRect(face[i].x * overlay.width - 2, face[i].y * overlay.height - 2, 4, 4);
      $("message").textContent = faces.length > 1 ? `${faces.length} faces found. Tracking the closest one.` : "";
      m = measure(face);
      $("ear").textContent = m.ear.toFixed(3);
      result = analyse(m);
    }

    const score = result?.score ?? 0;
    $("percent").textContent = score + "%";
    $("fill").style.width = score + "%";
    setAlarm(s.state === "Sleeping");
    record(score, m);
  }
  timer = setTimeout(loop, 66);
}

// Once per second: update the graph and the CSV log
function record(score, m) {
  const now = Date.now();
  $("stateTime").textContent = clock(now - s.since);
  $("sessionTime").textContent = clock(now - s.start);
  $("events").textContent = s.events;
  $("yawns").textContent = s.yawns;
  if (now - s.lastSample < 1000) return;
  s.lastSample = now;
  s.samples.push([new Date(now).toISOString(), s.state, score, m ? m.ear.toFixed(3) : "", m ? m.mouth.toFixed(3) : "", s.events, s.yawns]);
  if (!chart) return;
  const [a, b] = chart.data.datasets;
  chart.data.labels.push(clock(now - s.start));
  a.data.push(score);
  b.data.push(m ? Math.min(100, Math.round(m.ear / 0.35 * 100)) : null);
  if (chart.data.labels.length > 60) { chart.data.labels.shift(); a.data.shift(); b.data.shift(); }
  chart.update();
}

/* ---------- Camera ---------- */
async function openCamera() {
  const id = $("camera").value;
  stream = await navigator.mediaDevices.getUserMedia({ audio: false,
    video: { width: { ideal: 640 }, height: { ideal: 480 }, ...(id ? { deviceId: { exact: id } } : { facingMode: "user" }) } });
  video.srcObject = stream;
  await video.play();
  const cams = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === "videoinput");
  const active = stream.getVideoTracks()[0].getSettings().deviceId;
  $("camera").replaceChildren(...cams.map((c, i) => new Option(c.label || `Camera ${i + 1}`, c.deviceId, false, c.deviceId === active)));
  stream.getVideoTracks()[0].onended = () => { stop(); $("message").textContent = "Camera disconnected. Press Start monitoring again."; };
}
const releaseCamera = () => { stream?.getTracks().forEach(t => t.stop()); video.srcObject = null; };

const ERRORS = {
  NotAllowedError: "Camera blocked. Allow it from the icon in the address bar, then press Start again.",
  NotFoundError: "No camera found. Connect a webcam and try again.",
  NotReadableError: "Camera is busy. Close other apps using it and try again.",
  OverconstrainedError: "That camera is unavailable. Reload the page and try again."
};

async function start() {
  const myRun = ++run; // lets Stop cancel a start that is still loading
  $("startBtn").disabled = true; $("stopBtn").disabled = false;
  unlockAudio(); stopSound();
  try {
    if (!navigator.mediaDevices) throw new Error("Camera needs HTTPS or localhost.");
    $("message").textContent = "Loading AI model and camera…";
    if (!landmarker) {
      // Loaded on demand, so the buttons still work if this download fails
      const { FaceLandmarker, FilesetResolver } = await import("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs");
      const files = await FilesetResolver.forVisionTasks("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm");
      landmarker = await FaceLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task" },
        runningMode: "VIDEO", numFaces: 3
      });
    }
    if (myRun !== run) return;
    await openCamera();
    if (myRun !== run) return releaseCamera();
    s = newSession(); silenced = false; running = true;
    chart && (chart.data.labels = [], chart.data.datasets.forEach(d => d.data = []));
    $("calBtn").disabled = false;
    loop();
  } catch (error) {
    if (myRun !== run) return;
    stop();
    $("message").textContent = ERRORS[error.name] || "Could not start: " + error.message;
  }
}

function stop() {
  run++;
  if (running) {
    save("sg-history", [{ date: new Date(s.start).toLocaleString(), length: clock(Date.now() - s.start), events: s.events, yawns: s.yawns }, ...load("sg-history", [])].slice(0, 10));
    showHistory();
  }
  running = false;
  clearTimeout(timer); releaseCamera(); stopSound();
  ctx.clearRect(0, 0, overlay.width, overlay.height);
  $("warning").hidden = true;
  $("startBtn").disabled = false; $("stopBtn").disabled = $("calBtn").disabled = true;
  $("status").textContent = "Idle";
  document.documentElement.style.removeProperty("--state");
  $("message").textContent = "Monitoring stopped.";
}

/* ---------- Buttons, history, CSV ---------- */
function showHistory() {
  const list = load("sg-history", []).map(h => `${h.date}: ${h.length}, ${h.events} sleeping events, ${h.yawns} yawns`);
  $("history").replaceChildren(...(list.length ? list : ["No sessions yet. Start monitoring to record one."]).map(text => {
    const li = document.createElement("li"); li.textContent = text; return li;
  }));
}
$("startBtn").onclick = start;
$("stopBtn").onclick = stop;
$("calBtn").onclick = () => { s.calib = { until: Date.now() + 3000, ear: [], pitch: [] }; s.closedAt = 0; setState("Calibrating"); };
$("camera").onchange = async () => {
  if (!running) return;
  releaseCamera();
  try { await openCamera(); $("calBtn").onclick(); }
  catch (e) { stop(); $("message").textContent = ERRORS[e.name] || e.message; }
};
$("fullBtn").onclick = () => document.fullscreenElement ? document.exitFullscreen() : $("stage").requestFullscreen?.();
$("clearBtn").onclick = () => { save("sg-history", []); showHistory(); };
$("csvBtn").onclick = () => {
  if (!s?.samples.length) return ($("message").textContent = "Nothing to export yet. Start monitoring first.");
  const csv = [["time", "state", "sleepiness", "ear", "mouth_ratio", "sleep_events", "yawns"], ...s.samples].map(r => r.join(",")).join("\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  link.download = "sleep-guard-report.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};
window.addEventListener("pagehide", () => running && stop());
showHistory();
