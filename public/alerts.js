// Shows reminders over the page when they're due, or when the page is next opened. The server keeps them until they're answered.

const LONGEST_TIMER_MS = 2 ** 31 - 1;
const CHIMES = 5;
const CHIME_EVERY_MS = 4000;

/** `answer(id, action)` saves what the person chose. Returns a function to call with the items whenever they may have changed. */
export function connectAlerts(dialog, answer) {
  const openedAt = Date.now();
  const pageTitle = document.title;
  const answered = new Set(); // so an alert doesn't come back while its answer is being saved
  const keyOf = ({ id, due }) => `${id} ${due}`;
  let items = [];
  let timeOf;
  let timer;
  let shown = "";
  let stopSound = () => {};

  const respond = (item, action) => {
    answered.add(keyOf(item));
    show();
    answer(item.id, action).catch(() => answered.delete(keyOf(item)));
  };

  const button = (label, item, action) => {
    const element = document.createElement("button");
    element.textContent = label;
    if (action === "dismiss") element.className = "quiet";
    element.addEventListener("click", () => respond(item, action));
    return element;
  };

  const makeRow = (item) => {
    const row = document.createElement("li");
    const text = document.createElement("strong");
    text.textContent = item.text;
    const time = document.createElement("time");
    time.textContent = timeOf(item.due);
    const buttons = document.createElement("div");
    buttons.append(button("Done", item, "done"), button("Dismiss", item, "dismiss"));
    row.append(text, time, buttons);
    return row;
  };

  const show = () => {
    clearTimeout(timer);
    const open = items.filter((item) => item.due && !item.done && !item.dismissed && !answered.has(keyOf(item)));
    const due = open.filter((item) => Date.parse(item.due) <= Date.now());
    const next = Math.min(...open.filter((item) => !due.includes(item)).map((item) => Date.parse(item.due)));
    if (next < Infinity) timer = setTimeout(show, Math.min(next - Date.now(), LONGEST_TIMER_MS));

    const key = due.map((item) => `${keyOf(item)} ${item.text}`).join("\n");
    if (key === shown) return;
    const isNew = due.length > (shown ? shown.split("\n").length : 0);
    shown = key;
    if (!isNew || !due.length) stopSound();
    if (!due.length) {
      document.title = pageTitle;
      return dialog.close();
    }
    const wasAway = due.every((item) => Date.parse(item.due) < openedAt);
    dialog.querySelector("h2").textContent = wasAway ? "While you were away" : due.length > 1 ? "Reminders" : "Reminder";
    dialog.querySelector("ul").replaceChildren(...due.map(makeRow));
    document.title = `Reminder: ${due.at(-1).text}`;
    if (!dialog.open) dialog.showModal();
    if (isNew && !wasAway) {
      stopSound();
      stopSound = ring();
    }
  };

  // Escape dismisses everything shown.
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    for (const item of items.filter((one) => shown.includes(keyOf(one)))) respond(item, "dismiss");
  });

  return (latest, formatTime) => {
    items = latest;
    timeOf = formatTime;
    show();
  };
}

/** Three rising notes, a few times. Returns a function that stops them. Browsers keep it silent until the page has been clicked. */
function ring() {
  const audio = new AudioContext();
  const volume = new GainNode(audio, { gain: 0 });
  volume.connect(audio.destination);
  for (let chime = 0; chime < CHIMES; chime++) {
    [659, 784, 1047].forEach((frequency, index) => {
      const start = audio.currentTime + (chime * CHIME_EVERY_MS) / 1000 + index * 0.18;
      const note = new OscillatorNode(audio, { frequency });
      note.connect(volume);
      volume.gain.setValueAtTime(0.25, start);
      volume.gain.exponentialRampToValueAtTime(0.001, start + 0.17);
      note.start(start);
      note.stop(start + 0.18);
    });
  }
  return () => {
    if (audio.state !== "closed") void audio.close();
  };
}
