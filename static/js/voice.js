// Голосовой канал: WebRTC (звук и видео идут напрямую между браузерами),
// а обмен служебными сообщениями идёт через Django (опрос раз в секунду).
// Можно включить камеру и показать экран; у каждого участника своя карточка.
(function () {
  const root = document.getElementById("voice");
  if (!root) return;

  const $ = (id) => document.getElementById(id);
  const btnJoin = $("voice-join"), btnMute = $("voice-mute"), btnLeave = $("voice-leave");
  const btnCam = $("voice-cam"), btnScreen = $("voice-screen");
  const grid = $("voice-users"), statusEl = $("voice-status");
  const ICE = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] };

  let stream = null, timer = null, me = null, busy = false, isMuted = false;
  let screenStream = null;        // поток показа экрана, пока он включён
  let rendered = false;           // первая отрисовка заменяет карточки, пришедшие от сервера
  const ALONE_LIMIT = 180 * 1000; // если в канале никого, кроме вас, через 3 минуты выходим сами
  let aloneSince = null;
  const fmt = (s) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;

  // Звуки: положите файлы в static/sounds/
  const sounds = {
    join: new Audio("/static/sounds/user_join.mp3"),
    leave: new Audio("/static/sounds/disconnect.mp3"),
    mute: new Audio("/static/sounds/mute.mp3"),
    unmute: new Audio("/static/sounds/unmute.mp3"),
  };
  function playSound(name) {
    const a = sounds[name];
    a.currentTime = 0;
    a.play().catch(() => {});
  }

  const peers = new Map(); // id участника -> { pc, pendingIce, remote }
  const media = new Map(); // id участника -> <video> (только картинка)
  const audios = new Map(); // id участника -> <audio> (только звук)
  const cards = new Map(); // id участника -> элементы карточки
  // ICE-кандидаты, которые пришли раньше offer от этого участника (запросы идут в разном порядке)
  const earlyIce = new Map();
  const RECONNECT_AFTER = 10 * 1000; // соединение не поднялось за 10 секунд — пересоздаём

  async function post(url, data) {
    const fd = new FormData();
    Object.entries(data || {}).forEach(([k, v]) => fd.append(k, v));
    const res = await fetch(url, { method: "POST", body: fd, headers: { "X-CSRFToken": root.dataset.csrf } });
    if (!res.ok) throw new Error(res.status);
    return res.json();
  }
  const send = (to, type, payload) =>
    post(root.dataset.send, { to, type, payload: JSON.stringify(payload) }).catch(() => {});

  // ---------- Камера и экран: какая дорожка сейчас уходит в видеоканал ----------
  const camTrack = () => (stream ? stream.getVideoTracks().find((t) => t.readyState !== "ended") : undefined);
  const currentVideo = () => (screenStream ? screenStream.getVideoTracks()[0] : camTrack() || null);

  function videoTx(pc) {
    return pc.getTransceivers().find((t) => t.receiver.track && t.receiver.track.kind === "video");
  }
  async function applyVideo(peer) {
    const tx = videoTx(peer.pc), want = currentVideo();
    if (tx && tx.sender.track !== want) await tx.sender.replaceTrack(want);
  }
  async function applyVideoAll() {
    for (const peer of peers.values()) await applyVideo(peer);
  }

  // ---------- На весь экран ----------
  function toggleFullscreen(el) {
    if (document.fullscreenElement) { document.exitFullscreen(); return; }
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    if (req) Promise.resolve(req.call(el)).catch(() => {});
  }

  // ---------- Карточки участников ----------
  function getVideo(id) {
    let v = media.get(id);
    if (!v) {
      v = document.createElement("video");
      v.autoplay = true;
      v.playsInline = true;
      v.muted = true;          // звук идёт отдельно, через <audio>
      media.set(id, v);
    }
    return v;
  }

  // Звук собеседника играет в своём <audio>, отдельно от картинки: если видеодорожка пустая
  // (камеры нет), <video> может не начать воспроизведение, и звук пропадал бы вместе с ним.
  function getAudio(id) {
    let a = audios.get(id);
    if (!a) {
      a = document.createElement("audio");
      a.autoplay = true;
      (document.getElementById("voice-audio") || document.body).append(a);
      audios.set(id, a);
    }
    return a;
  }

  function makeCard(id) {
    const el = document.createElement("div");
    el.className = "voice-card";

    const videoBox = document.createElement("div");   // сюда ставится видео (камера или экран)
    videoBox.className = "voice-video";

    const avatarWrap = document.createElement("div"); // а пока видео нет — виден аватар
    avatarWrap.className = "voice-avatar-wrap";
    const av = document.createElement("div");
    av.className = "avatar voice-avatar";
    const avatarImg = document.createElement("img");
    avatarImg.alt = "";
    avatarImg.hidden = true;
    av.append(avatarImg);
    const mic = document.createElement("span");
    mic.className = "voice-muted-icon";
    mic.title = "Микрофон выключен";
    mic.setAttribute("aria-label", "Микрофон выключен");
    mic.style.display = "none";
    avatarWrap.append(av, mic);

    const label = document.createElement("div");
    label.className = "voice-label";
    const nameEl = document.createElement("span");
    const badge = document.createElement("span");    // значок «микрофон выключен», когда виден не аватар, а видео
    badge.className = "voice-name-muted";
    badge.textContent = "🔇";
    badge.style.display = "none";
    label.append(nameEl, badge);

    const fs = document.createElement("button");     // «на весь экран» (виден, когда есть видео)
    fs.type = "button";
    fs.className = "fs-btn";
    fs.title = "На весь экран";
    fs.setAttribute("aria-label", "На весь экран");
    fs.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>';
    fs.addEventListener("click", () => toggleFullscreen(el));
    videoBox.addEventListener("dblclick", () => toggleFullscreen(el));

    el.append(videoBox, avatarWrap, label, fs);
    grid.append(el);
    const card = { el, videoBox, av, avatarImg, mic, nameEl, badge };
    cards.set(id, card);
    return card;
  }

  function renderUsers(users) {
    if (!rendered) { grid.replaceChildren(); rendered = true; }
    const ids = new Set(users.map((u) => u.id));
    for (const [id, c] of cards) {
      if (ids.has(id)) continue;
      c.el.remove();
      cards.delete(id);
      const v = media.get(id);
      if (v) { v.srcObject = null; v.remove(); media.delete(id); }
      const a = audios.get(id);
      if (a) { a.srcObject = null; a.remove(); audios.delete(id); }
    }
    users.forEach((u) => {
      const c = cards.get(u.id) || makeCard(u.id);
      const mine = u.id === me;
      const sharing = mine ? !!screenStream : !!u.screen;
      const hasVideo = sharing || (mine ? !!camTrack() : !!u.cam);

      c.nameEl.textContent = u.name;
      c.av.firstChild && (c.av.firstChild.nodeType === Node.TEXT_NODE) && c.av.firstChild.remove();
      if (u.avatar) {
        if (c.avatarImg.src !== new URL(u.avatar, location.href).href) c.avatarImg.src = u.avatar;
        c.avatarImg.hidden = false;
        c.av.classList.add("has-avatar");
      } else {
        c.avatarImg.hidden = true;
        c.avatarImg.removeAttribute("src");
        c.av.classList.remove("has-avatar");
        c.av.dataset.initial = u.name.charAt(0).toUpperCase();
      }
      c.mic.style.display = u.muted ? "" : "none";
      c.badge.style.display = u.muted ? "" : "none";
      c.el.classList.toggle("has-video", hasVideo);
      c.el.classList.toggle("screen", sharing);
      c.el.classList.toggle("me", mine);

      const v = getVideo(u.id);
      if (v.parentNode !== c.videoBox) c.videoBox.append(v);
      if (mine) {
        v.muted = true;  // себя не слышим
        const want = hasVideo ? (screenStream || stream) : null;
        if (v.srcObject !== want) v.srcObject = want;
        if (want) v.play().catch(() => {});
      }
    });
  }

  // ---------- Соединения ----------
  // isOfferer: true у того, кто звонит. Только он сам заводит пустой видеоканал;
  // у отвечающего канал появляется из offer собеседника (см. handleSignal).
  function createPeer(id, isOfferer) {
    const pc = new RTCPeerConnection(ICE);
    const peer = { pc, pendingIce: [], audioStream: new MediaStream(), videoStream: new MediaStream(), born: Date.now() };
    stream.getTracks().forEach((t) => pc.addTrack(t, stream));
    if (isOfferer && !camTrack()) pc.addTransceiver("video", { direction: "sendrecv", streams: [stream] });
    pc.onicecandidate = (e) => { if (e.candidate) send(id, "ice", e.candidate); };
    pc.ontrack = (e) => {
      if (peers.get(id) !== peer) return;
      if (e.track.kind === "audio") {
        if (!peer.audioStream.getTracks().includes(e.track)) peer.audioStream.addTrack(e.track);
        const a = getAudio(id);
        if (a.srcObject !== peer.audioStream) a.srcObject = peer.audioStream;
        a.play().catch(() => {});
      } else {
        if (!peer.videoStream.getTracks().includes(e.track)) peer.videoStream.addTrack(e.track);
        const v = getVideo(id);
        if (v.srcObject !== peer.videoStream) v.srcObject = peer.videoStream;
        v.play().catch(() => {});
      }
    };
    pc.onconnectionstatechange = () => {
      if (peers.get(id) === peer && ["failed", "closed"].includes(pc.connectionState)) removePeer(id);
    };
    peers.set(id, peer);
    return peer;
  }

  function removePeer(id) {
    const peer = peers.get(id);
    if (!peer) return;
    peers.delete(id);
    peer.pc.close();
    const v = media.get(id);
    if (v) v.srcObject = null;
    const a = audios.get(id);
    if (a) a.srcObject = null;
  }

  async function flushIce(peer) {
    for (const c of peer.pendingIce) await peer.pc.addIceCandidate(c).catch(() => {});
    peer.pendingIce = [];
  }

  async function call(id) {
    const peer = createPeer(id, true);
    await applyVideo(peer);   // если уже показываем экран — новый участник сразу его получит
    await peer.pc.setLocalDescription(await peer.pc.createOffer());
    send(id, "offer", peer.pc.localDescription);
  }

  async function handleSignal(s) {
    const payload = JSON.parse(s.payload);
    let peer = peers.get(s.from);
    if (s.type === "ice" && !peer) {
      // Кандидат обогнал offer: запоминаем, а не выбрасываем (иначе соединение поднимается долго)
      if (!earlyIce.has(s.from)) earlyIce.set(s.from, []);
      earlyIce.get(s.from).push(payload);
      return;
    }
    if (s.type === "offer") {
      if (peer) removePeer(s.from);
      peer = createPeer(s.from, false);
      peer.pendingIce = earlyIce.get(s.from) || [];
      earlyIce.delete(s.from);
      await peer.pc.setRemoteDescription(payload);
      // Видеоканал из offer по умолчанию «только приём». Разрешаем и отправку,
      // чтобы отвечающий тоже мог включить камеру или показать экран.
      const tx = videoTx(peer.pc);
      if (tx && tx.direction !== "sendrecv") tx.direction = "sendrecv";
      await applyVideo(peer);
      await flushIce(peer);
      await peer.pc.setLocalDescription(await peer.pc.createAnswer());
      send(s.from, "answer", peer.pc.localDescription);
    } else if (!peer) {
      return;
    } else if (s.type === "answer") {
      await peer.pc.setRemoteDescription(payload);
      await flushIce(peer);
    } else if (s.type === "ice") {
      if (peer.pc.remoteDescription) await peer.pc.addIceCandidate(payload).catch(() => {});
      else peer.pendingIce.push(payload);
    }
  }

  async function tick(join) {
    if (busy) return;
    busy = true;
    try {
      const data = await post(root.dataset.sync, {
        ...(join ? { join: 1 } : {}),
        muted: isMuted ? 1 : 0,
        cam: camTrack() ? 1 : 0,
        screen: screenStream ? 1 : 0,
      });
      me = data.me;
      renderUsers(data.users);
      const ids = new Set(data.users.map((u) => u.id));
      [...peers.keys()].forEach((id) => { if (!ids.has(id)) removePeer(id); });
      [...earlyIce.keys()].forEach((id) => { if (!ids.has(id)) earlyIce.delete(id); });
      for (const s of data.signals) await handleSignal(s);
      // Соединение зависло (не поднялось за 10 секунд) — звонящий создаёт его заново
      for (const [id, p] of [...peers]) {
        if (me < id && p.pc.connectionState !== "connected" && Date.now() - p.born > RECONNECT_AFTER) removePeer(id);
      }
      // Звонит тот, у кого id меньше — так не бывает встречных offer
      for (const u of data.users) {
        if (u.id !== me && me < u.id && !peers.has(u.id)) await call(u.id);
      }
      if (data.users.length <= 1) {
        aloneSince = aloneSince || Date.now();
        const left = ALONE_LIMIT - (Date.now() - aloneSince);
        if (left <= 0) { await leave("В канале никого нет, вы вышли автоматически."); return; }
        statusEl.textContent = `Вы в канале одни · автовыход через ${fmt(Math.ceil(left / 1000))}`;
      } else {
        aloneSince = null;
        statusEl.textContent = "Вы в голосовом канале";
      }
    } catch (e) {
      statusEl.textContent = "Проблема со связью, пробуем снова…";
    } finally {
      busy = false;
    }
  }

  // ---------- Кнопки ----------
  btnJoin.addEventListener("click", async () => {
    if (!navigator.mediaDevices || !window.RTCPeerConnection) {
      statusEl.textContent = "Браузер не поддерживает звонки (нужен localhost или HTTPS).";
      return;
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      statusEl.textContent = "Нет доступа к микрофону. Разрешите его в настройках браузера.";
      return;
    }
    root.dataset.inCall = "1";
    root.dataset.callKind = "voice";
    playSound("join");            // нажали «Присоединиться»
    btnJoin.hidden = true;
    btnMute.hidden = false;
    btnCam.hidden = false;
    btnScreen.hidden = !(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia);
    btnLeave.hidden = false;
    await tick(true);
    timer = setInterval(() => tick(false), 1000);
  });

  btnMute.addEventListener("click", () => {
    const tracks = stream.getAudioTracks();
    const enabled = !tracks[0].enabled;
    tracks.forEach((t) => (t.enabled = enabled));
    isMuted = !enabled;
    playSound(enabled ? "unmute" : "mute");   // нажали микрофон
    btnMute.classList.toggle("off", !enabled);
    tick(false); // сразу сообщаем остальным об изменении состояния
  });

  // Камера: новая дорожка подставляется в уже согласованный видеоканал, без пересоздания соединений
  let camBusy = false;
  async function cameraOff() {
    const t = camTrack();
    if (!t) return;
    t.onended = null;
    t.stop();
    stream.removeTrack(t);
    if (!screenStream) await applyVideoAll();   // пока показывается экран, канал занят им
    btnCam.classList.add("off");
    btnCam.classList.remove("active");
    btnCam.setAttribute("aria-pressed", "false");
    btnCam.title = "Включить камеру";
    tick(false);
  }
  async function cameraOn() {
    let media;
    try {
      media = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } } });
    } catch (e) {
      statusEl.textContent = "Нет доступа к камере. Разрешите её в настройках браузера.";
      return;
    }
    const t = media.getVideoTracks()[0];
    if (!stream) { media.getTracks().forEach((x) => x.stop()); return; } // уже вышли из канала
    t.onended = () => { if (stream) cameraOff(); };  // камеру отключили или выдернули
    stream.addTrack(t);
    if (!screenStream) await applyVideoAll();
    btnCam.classList.remove("off");
    btnCam.classList.add("active");
    btnCam.setAttribute("aria-pressed", "true");
    btnCam.title = "Выключить камеру";
    tick(false);
  }
  btnCam.addEventListener("click", async () => {
    if (!stream || camBusy) return;
    camBusy = true;
    try { await (camTrack() ? cameraOff() : cameraOn()); } finally { camBusy = false; }
  });

  // Показ экрана
  function stopScreenLocal() {
    if (!screenStream) return;
    screenStream.getTracks().forEach((t) => { t.onended = null; t.stop(); });
    screenStream = null;
    btnScreen.classList.remove("active");
    btnScreen.setAttribute("aria-pressed", "false");
    btnScreen.title = "Показать экран";
  }
  async function stopScreen() {
    if (!screenStream) return;
    stopScreenLocal();
    await applyVideoAll();     // вместо экрана возвращается камера (или пустота)
    tick(false);
  }
  async function toggleScreen() {
    if (!stream) return;
    if (screenStream) { await stopScreen(); return; }
    let s;
    try {
      s = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
    } catch (e) { return; }    // человек закрыл окно выбора экрана
    screenStream = s;
    s.getVideoTracks()[0].onended = () => stopScreen();   // «Прекратить доступ» в самом браузере
    btnScreen.classList.add("active");
    btnScreen.setAttribute("aria-pressed", "true");
    btnScreen.title = "Остановить показ экрана";
    await applyVideoAll();
    tick(false);
  }
  btnScreen.addEventListener("click", toggleScreen);

  async function leave(message) {
    clearInterval(timer);
    aloneSince = null;
    stopScreenLocal();
    earlyIce.clear();
    [...peers.keys()].forEach(removePeer);
    if (stream) stream.getTracks().forEach((t) => { t.onended = null; t.stop(); });
    stream = null;
    root.dataset.inCall = "0";
    isMuted = false;
    btnJoin.hidden = false;
    btnMute.hidden = true;
    btnCam.hidden = true;
    btnScreen.hidden = true;
    btnLeave.hidden = true;
    btnCam.classList.add("off");
    btnCam.classList.remove("active");
    btnCam.setAttribute("aria-pressed", "false");
    btnCam.title = "Включить камеру";
    btnScreen.classList.remove("active");
    btnScreen.setAttribute("aria-pressed", "false");
    btnScreen.title = "Показать экран";
    statusEl.textContent = typeof message === "string" ? message : "";
    await post(root.dataset.leave).catch(() => {});
    playSound("leave");           // нажали «Выйти»
    const docked = !!root.closest("#persistent-call-dock");
    setTimeout(() => {
      if (docked) {
        root.remove();
        const dock = document.getElementById("persistent-call-dock");
        if (dock && !dock.children.length) dock.hidden = true;
      } else {
        location.reload();
      }
    }, 1300); // ждём, пока доиграет звук
  }
  btnLeave.addEventListener("click", () => leave());

  window.addEventListener("beforeunload", () => {
    if (!stream) return;
    const fd = new FormData();
    fd.append("csrfmiddlewaretoken", root.dataset.csrf);
    navigator.sendBeacon(root.dataset.leave, fd);
  });
})();
