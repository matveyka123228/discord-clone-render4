// Входящие звонки: работает на любой странице (кроме входа/регистрации).
// Раз в 2 секунды спрашивает сервер, не звонит ли кто-то, и показывает окно «Принять / Отклонить».
(function () {
  const root = document.getElementById("call-root");
  if (!root) return;

  // ---------- Рингтон (генерируется в браузере, файл не нужен) ----------
  let Ringtone;
  Ringtone = (() => {
    const SOUNDS = (root.dataset.sounds || "").replace(/\/?$/, "/");
    const files = {
      incoming: new Audio(SOUNDS + "incoming.mp3"),
      outgoing: new Audio(SOUNDS + "outgoing.mp3"),
    };
    Object.values(files).forEach((audio) => {
      audio.loop = true;
      audio.preload = "auto";
    });

    const RING_MAX_MS = 30 * 1000;  // рингтон играет не дольше 30 секунд
    let current = null;
    let capTimer = null;
    let unlocked = false;

    function unlock() {
      if (unlocked) return;
      unlocked = true;

      // Вызывается непосредственно по клику пользователя: браузер разрешает звук.
      const audio = files.outgoing;
      const wasMuted = audio.muted;
      audio.muted = true;
      const attempt = audio.play();
      if (attempt && typeof attempt.then === "function") {
        attempt.then(() => {
          if (current !== audio) {   // гудки уже могли начаться — не обрываем их
            audio.pause();
            audio.currentTime = 0;
          }
          audio.muted = wasMuted;
        }).catch(() => {
          audio.muted = wasMuted;
          unlocked = false;
        });
      } else {
        audio.pause();
        audio.currentTime = 0;
        audio.muted = wasMuted;
      }
    }

    return {
      unlock,
      start(name = "incoming") {
        const audio = files[name];
        if (!audio) return;

        if (current && current !== audio) {
          current.pause();
          current.currentTime = 0;
        }
        if (current === audio && !audio.paused) return;

        current = audio;
        audio.loop = true;
        audio.muted = false;
        audio.currentTime = 0;
        clearTimeout(capTimer);
        capTimer = setTimeout(() => Ringtone.stop(), RING_MAX_MS);
        audio.play().catch((error) => {
          console.warn("Не удалось запустить рингтон:", error);
          if (current === audio) current = null;
        });
      },
      stop() {
        clearTimeout(capTimer);
        if (!current) return;
        current.pause();
        current.currentTime = 0;
        current = null;
      },
    };
  })();
  window.Ringtone = Ringtone;

  // ---------- Окно входящего звонка ----------
  const csrf = root.dataset.csrf;
  const box = document.createElement("div");
  box.className = "incoming-call";
  box.hidden = true;

  const avatar = document.createElement("div");
  avatar.className = "incoming-avatar";
  const info = document.createElement("div");
  info.className = "incoming-info";
  const nameEl = document.createElement("strong");
  const kindEl = document.createElement("span");
  info.append(nameEl, kindEl);

  const actions = document.createElement("div");
  actions.className = "incoming-actions";
  const btnAccept = document.createElement("button");
  btnAccept.type = "button";
  btnAccept.className = "btn incoming-accept";
  btnAccept.textContent = "Принять";
  const btnDecline = document.createElement("button");
  btnDecline.type = "button";
  btnDecline.className = "btn danger incoming-decline";
  btnDecline.textContent = "Отклонить";
  actions.append(btnAccept, btnDecline);

  box.append(avatar, info, actions);
  document.body.append(box);

  const callUrl = (id, action) =>
    root.dataset.callUrl.replace("/0/", `/${id}/`).replace("ACTION", action);
  const dmUrl = (userId) => root.dataset.dmUrl.replace("/0/", `/${userId}/`);

  let shown = null; // звонок, который сейчас показан

  function incomingcall(c) {
    shown = c;
    avatar.textContent = c.from_name.charAt(0).toUpperCase();
    nameEl.textContent = c.from_name;
    kindEl.textContent = c.video ? "Входящий видеозвонок…" : "Входящий звонок…";
    box.hidden = false;
    Ringtone.start("incoming");
  }

  function outgoingcall(c) {
    shown = c;
    avatar.textContent = c.to_name.charAt(0).toUpperCase();
    nameEl.textContent = c.to_name;
    kindEl.textContent = c.video ? "Исходящий видеозвонок…" : "Исходящий звонок…";
    box.hidden = false;
    Ringtone.start("outgoing");
  }
  function hide(keepSound) {
    shown = null;
    box.hidden = true;
    if (!keepSound) Ringtone.stop();
  }

  btnAccept.addEventListener("click", () => {
    const c = shown;
    if (!c) return;
    hide();
    if (window.DMCall && window.DMCall.peerId === c.from_id) {
      window.DMCall.accept(c); // мы уже на странице этого чата — отвечаем сразу
    } else {
      // Переходим в личные сообщения; там звонок примется автоматически
      location.href = `${dmUrl(c.from_id)}?accept=${c.id}&video=${c.video ? 1 : 0}`;
    }
  });

  btnDecline.addEventListener("click", () => {
    const c = shown;
    if (!c) return;
    hide();
    const fd = new FormData();
    fetch(callUrl(c.id, "end"), { method: "POST", body: fd, headers: { "X-CSRFToken": csrf } }).catch(() => {});
  });

  async function poll() {
    // Если уже разговариваем, окно входящего звонка не показываем
    if (window.DMCall && window.DMCall.busy()) {
        hide(true); // только прячем окно; гудки исходящего звонка не трогаем
        return;
    }
    try {
        const res = await fetch(root.dataset.poll, {
            credentials: "same-origin"
        });
        if (!res.ok) return;
        const data = await res.json();
      window.dispatchEvent(new CustomEvent("calls:poll", { detail: data }));
        const c = data.incoming?.[0];
        // Нет входящего звонка — скрываем окно и выключаем звук
        if (!c) {
            hide();
            Ringtone.stop();
            return;
        }
        // Новый входящий звонок
        if (!shown || shown.id !== c.id) {
            incomingcall(c);
        }
    } catch (e) {
        console.warn("Ошибка проверки звонков:", e);
    }
}
  
  setInterval(poll, 2000);
  poll();
})();
