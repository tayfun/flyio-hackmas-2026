// Runs before anything is drawn, so the page opens in the colours it had last time.

globalThis.drawLook = ({ pattern, panels, variables }) => {
  const { dataset, style } = document.documentElement;
  dataset.pattern = pattern;
  dataset.panels = panels;
  for (const [name, value] of Object.entries(variables)) style.setProperty(name, value);
};

try {
  const look = JSON.parse(localStorage.getItem("look"));
  if (look) globalThis.drawLook(look);
} catch {} // storage may be switched off
