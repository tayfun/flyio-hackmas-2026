// Runs inside each tile, before the tile's own code. The only link to the page.
(() => {
  let draw;
  let latest;
  const post = (message) => parent.postMessage({ dash: true, ...message }, "*");
  const fail = (error) => post({ kind: "problem", text: String(error?.stack ?? error).slice(0, 1000) });

  /** How far the content reaches, including parts the tile itself hides. */
  const contentSize = () => {
    let { scrollWidth: width, scrollHeight: height } = document.documentElement;
    for (const element of document.body.querySelectorAll("*")) {
      const { right, bottom } = element.getBoundingClientRect();
      width = Math.max(width, Math.ceil(right));
      height = Math.max(height, Math.ceil(bottom));
    }
    return [width, height];
  };

  const deliver = () => {
    if (!draw || !latest) return;
    try {
      draw(latest.data, { sourcePage: latest.sourcePage });
    } catch (error) {
      return fail(error);
    }
    setTimeout(() => {
      post({
        kind: "drawn",
        text: document.body.innerText.trim().slice(0, 600),
        content: contentSize(),
        visible: [innerWidth, innerHeight],
      });
    }, 300);
  };

  // Photos come through the page, which only passes on the ones in the tile's data.
  const photos = new Map(); // address -> data: URL, or "" while it loads
  const showPhotos = () => {
    for (const image of document.querySelectorAll("img[data-src]")) {
      const url = image.dataset.src;
      if (!photos.has(url)) {
        photos.set(url, "");
        post({ kind: "photo", url });
      } else if (photos.get(url) && image.src !== photos.get(url)) image.src = photos.get(url);
    }
  };
  new MutationObserver(showPhotos).observe(document, { childList: true, subtree: true, attributeFilter: ["data-src"] });

  addEventListener("error", (event) => fail(event.error ?? event.message));
  addEventListener("unhandledrejection", (event) => fail(event.reason));
  addEventListener("securitypolicyviolation", (event) =>
    fail(`Tiles have no internet access. For photos set data-src, not src. Blocked: ${event.violatedDirective} ${event.blockedURI}`),
  );
  addEventListener("message", (event) => {
    if (event.source !== parent || !event.data?.dash) return;
    if (event.data.photo) {
      photos.set(event.data.photo, event.data.src);
      return showPhotos();
    }
    latest = event.data;
    deliver();
  });
  // The seal stops links from opening here, so the page opens them.
  addEventListener("click", (event) => {
    const link = event.target.closest?.("a[href]");
    if (!link) return;
    event.preventDefault();
    post({ kind: "open", url: link.getAttribute("href") });
  });
  addEventListener("DOMContentLoaded", () => post({ kind: "ready" }));

  globalThis.dash = Object.freeze({
    onData(callback) {
      draw = callback;
      deliver();
    },
    /** Ticks something off the person's list. Only works in tiles that show it, right after a click. */
    setDone(id, isDone) {
      post({ kind: "set done", id, isDone });
    },
  });
})();
