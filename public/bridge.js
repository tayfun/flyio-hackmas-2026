// Runs inside each agent tile, before the tile's own code. The only link to the page.
(() => {
  let draw;
  let latest;
  const post = (message) => parent.postMessage({ dash: true, ...message }, "*");
  const fail = (error) => post({ kind: "problem", text: String(error?.stack ?? error).slice(0, 1000) });

  const deliver = () => {
    if (!draw || !latest) return;
    try {
      draw(latest.data);
    } catch (error) {
      return fail(error);
    }
    setTimeout(() => {
      const { scrollWidth, scrollHeight } = document.documentElement;
      post({
        kind: "drawn",
        text: document.body.innerText.trim().slice(0, 600),
        content: [scrollWidth, scrollHeight],
        visible: [innerWidth, innerHeight],
      });
    }, 300);
  };

  addEventListener("error", (event) => fail(event.error ?? event.message));
  addEventListener("unhandledrejection", (event) => fail(event.reason));
  addEventListener("securitypolicyviolation", (event) =>
    fail(`Tiles have no internet access. Blocked: ${event.violatedDirective} ${event.blockedURI}`),
  );
  addEventListener("message", (event) => {
    if (event.source !== parent || !event.data?.dash) return;
    latest = event.data;
    deliver();
  });
  addEventListener("DOMContentLoaded", () => post({ kind: "ready" }));

  globalThis.dash = Object.freeze({
    onData(callback) {
      draw = callback;
      deliver();
    },
  });
})();
