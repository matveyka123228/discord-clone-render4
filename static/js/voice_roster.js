// Список людей под голосовыми каналами слева: обновляется сам, без перезагрузки страницы.
(function () {
  const side = document.querySelector("[data-roster]");
  if (!side) return;

  function render(box, users) {
    box.replaceChildren(...users.map((u) => {
      const row = document.createElement("div");
      row.className = "voice-member";
      const av = document.createElement("span");
      av.className = "avatar tiny";
      av.textContent = u.name.charAt(0).toUpperCase();
      row.append(av, u.name);
      return row;
    }));
  }

  let busy = false;
  async function poll() {
    if (busy) return;
    busy = true;
    try {
      const res = await fetch(side.dataset.roster, { credentials: "same-origin" });
      if (!res.ok) return;
      const data = await res.json();
      side.querySelectorAll(".voice-members").forEach((box) => {
        render(box, data.channels[box.dataset.channel] || []);
      });
    } catch (e) { /* нет сети — обновим в следующий раз */ }
    finally { busy = false; }
  }
  setInterval(poll, 2000);
})();
