// Plays the spoken summary of the day.

/** Turns `button` into play and stop. Returns a function that stops the sound. */
export function connectListen(button, onProblem) {
  const label = button.textContent;
  let current;

  const stop = () => {
    void current?.close();
    current = undefined;
    button.textContent = label;
  };

  button.addEventListener("click", async () => {
    if (current) return stop();
    // Made during the click, because browsers only allow sound that a person asked for.
    const audio = new AudioContext();
    current = audio;
    button.textContent = "Getting it ready…";
    try {
      const response = await fetch("/api/summary", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      if (!response.ok) throw new Error((await response.json()).error);
      const sound = await audio.decodeAudioData(await response.arrayBuffer());
      if (current !== audio) return; // stopped while it was loading
      const player = new AudioBufferSourceNode(audio, { buffer: sound });
      player.connect(audio.destination);
      player.addEventListener("ended", () => {
        if (current === audio) stop();
      });
      player.start();
      button.textContent = "Stop";
    } catch (error) {
      if (current !== audio) return;
      stop();
      onProblem(error.message);
    }
  });
  return stop;
}
