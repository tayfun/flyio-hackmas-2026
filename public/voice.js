// Lets a person speak instead of type, with the browser's own speech recognition.

const Recognition = globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;

const PROBLEMS = {
  "not-allowed": "The microphone is blocked. Allow it for this page in your browser's settings",
  "audio-capture": "No microphone found",
  "no-speech": "I didn't hear anything. Try again",
};

/** Writes what's said into `input` for the person to check. It's never sent by itself. */
export function connectVoice(button, input, onProblem) {
  if (!Recognition) return; // the button stays hidden
  button.hidden = false;
  let current;

  const show = (recognition) => {
    current = recognition;
    button.ariaPressed = String(Boolean(recognition));
  };
  const cancel = () => {
    current?.abort();
    show(undefined);
  };

  button.addEventListener("click", () => {
    if (current) return current.stop(); // what was said so far still arrives
    const recognition = new Recognition();
    const typed = input.value.trim();
    recognition.lang = navigator.language;
    recognition.interimResults = true;
    recognition.addEventListener("result", ({ results }) => {
      if (recognition !== current) return;
      const said = Array.from(results, ([best]) => best.transcript).join("").trim();
      input.value = [typed, said].filter(Boolean).join(" ");
      input.scrollLeft = input.scrollWidth;
    });
    recognition.addEventListener("error", ({ error }) => {
      if (recognition === current) onProblem(PROBLEMS[error] ?? "Voice isn't working in this browser right now. You can type instead");
    });
    recognition.addEventListener("end", () => {
      if (recognition !== current) return;
      show(undefined);
      input.focus();
    });
    recognition.start();
    show(recognition);
  });

  // Words that arrive late must not replace what's typed, or fill the box again after sending.
  input.addEventListener("input", cancel);
  input.form.addEventListener("submit", cancel);
}
