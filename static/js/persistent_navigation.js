// SPA-переходы только во время активного звонка: WebRTC-потоки остаются в текущем JS-контексте.
(function () {
  const dock = document.getElementById("persistent-call-dock");
  if (!dock) return;

  const PAGE_SELECTOR = ".app, .social-page, .auth-wrap, .auth-container";
  let navigating = false;

  function hasActiveCall() {
    return !!(
      document.querySelector('#voice[data-in-call="1"]') ||
      document.querySelector('#dm-page[data-call-active="1"]') ||
      dock.querySelector('[data-call-kind="voice"], [data-call-kind="dm"]')
    );
  }

  function renameIds(node, prefix) {
    if (node.id) node.id = prefix + node.id;
    node.querySelectorAll("[id]").forEach((el) => { el.id = prefix + el.id; });
  }

  function preserveCallNodes() {
    const voice = document.querySelector('#voice[data-in-call="1"]');
    if (voice && !dock.contains(voice)) {
      voice.dataset.callKind = "voice";
      renameIds(voice, "persistent-");
      dock.append(voice);
      dock.hidden = false;
    }

    const dmPage = document.querySelector('#dm-page[data-call-active="1"]');
    if (dmPage) {
      const panel = dmPage.querySelector("#call-panel");
      const rejoin = dmPage.querySelector("#call-rejoin");
      if (panel && !dock.contains(panel)) {
        panel.dataset.callKind = "dm";
        renameIds(panel, "persistent-");
        dock.append(panel);
      }
      if (rejoin && !dock.contains(rejoin)) {
        rejoin.dataset.callKind = "dm";
        renameIds(rejoin, "persistent-");
        dock.append(rejoin);
      }
      dock.hidden = false;
    }
  }

  function pageScripts(doc) {
    return [...doc.querySelectorAll('script[src]')]
      .map((s) => s.getAttribute("src"))
      .filter((src) => src && src.includes("/static/js/") &&
        !src.includes("calls.js") && !src.includes("persistent_navigation.js"));
  }

  async function loadPage(url, addHistory) {
    if (navigating) return;
    navigating = true;
    try {
      const response = await fetch(url, {
        credentials: "same-origin",
        headers: { "X-Requested-With": "XMLHttpRequest" }
      });
      if (!response.ok || !response.url.startsWith(location.origin)) {
        location.href = url;
        return;
      }
      const html = await response.text();
      const nextDoc = new DOMParser().parseFromString(html, "text/html");
      const nextPage = nextDoc.querySelector(PAGE_SELECTOR);
      const currentPage = document.querySelector(PAGE_SELECTOR);
      if (!nextPage || !currentPage) {
        location.href = url;
        return;
      }

      preserveCallNodes();
      currentPage.replaceWith(nextPage);
      document.title = nextDoc.title;
      document.body.className = nextDoc.body.className;
      if (addHistory) history.pushState({ persistentNavigation: true }, "", response.url);

      const scripts = pageScripts(nextDoc);
      for (const src of scripts) {
        // Пока старый голосовой звонок жив, не запускаем второй voice runtime.
        if (src.includes("voice.js") && dock.querySelector('[data-call-kind="voice"]')) continue;
        await new Promise((resolve) => {
          const script = document.createElement("script");
          script.src = new URL(src, response.url).href;
          script.onload = resolve;
          script.onerror = resolve;
          document.body.append(script);
        });
      }
      window.scrollTo(0, 0);
    } catch (error) {
      console.warn("Переход без перезагрузки не удался:", error);
      location.href = url;
    } finally {
      navigating = false;
    }
  }

  document.addEventListener("click", (event) => {
    const link = event.target.closest("a[href]");
    if (!link || !hasActiveCall()) return;
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey ||
        event.shiftKey || event.altKey || link.target || link.hasAttribute("download")) return;
    const url = new URL(link.href, location.href);
    if (url.origin !== location.origin || url.pathname === location.pathname && url.search === location.search) return;
    if (url.pathname.includes("/logout/")) return;
    event.preventDefault();
    loadPage(url.href, true);
  });

  window.addEventListener("popstate", () => {
    if (hasActiveCall()) loadPage(location.href, false);
  });

  window.addEventListener("app:call-ended", () => {
    setTimeout(() => {
      [...dock.children].forEach((node) => {
        if (node.hidden || node.dataset.callKind === "dm") node.remove();
      });
      if (!dock.children.length) dock.hidden = true;
    }, 1900);
  });
})();
