// Lets a person speak instead of type, with the browser's own speech recognition.

const Recognition = globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;

const SILENCE_MS = 2000;

const PROBLEMS = {
  "not-allowed": "The microphone is blocked. Allow it for this page in your browser's settings",
  "audio-capture": "No microphone found",
  "no-speech": "I didn't hear anything. Try again",
};

/** Writes what's said into `input` and sends it after a silence. Clicking the button or typing stops it without sending. */
export function connectVoice(button, input, onProblem) {
  if (!Recognition) return; // the button stays hidden
  button.hidden = false;
  let current;

  const show = (recognition) => {
    current = recognition;
    button.ariaPressed = String(Boolean(recognition));
    button.title = recognition ? "Stop without sending" : "Speak";
  };
  const cancel = () => {
    current?.abort();
    show(undefined);
  };

  button.addEventListener("click", () => {
    if (current) return cancel();
    const recognition = new Recognition();
    const typed = input.value.trim();
    let said = "";
    let hasFailed = false;
    let silence;
    recognition.lang = navigator.language;
    recognition.interimResults = true;
    // Otherwise the browser stops at the first short pause. Chrome on Android repeats words in this mode, so there it decides.
    recognition.continuous = !navigator.userAgent.includes("Android");
    recognition.addEventListener("result", ({ results }) => {
      if (recognition !== current) return;
      clearTimeout(silence);
      silence = setTimeout(() => recognition.stop(), SILENCE_MS);
      said = Array.from(results, ([best]) => best.transcript.trim()).join(" ").trim();
      input.value = [typed, said].filter(Boolean).join(" ");
      input.scrollLeft = input.scrollWidth;
    });
    recognition.addEventListener("error", ({ error }) => {
      if (recognition !== current) return;
      hasFailed = true;
      onProblem(PROBLEMS[error] ?? "Voice isn't working in this browser right now. You can type instead");
    });
    recognition.addEventListener("end", () => {
      clearTimeout(silence);
      if (recognition !== current) return;
      show(undefined);
      input.focus();
      if (said && !hasFailed) input.form.requestSubmit();
    });
    recognition.start();
    show(recognition);
  });

  // Words that arrive late must not replace what's typed, or fill the box again after sending.
  input.addEventListener("input", cancel);
  input.form.addEventListener("submit", cancel);
}
