(() => {
  const root = document.documentElement;
  const button = document.querySelector("button.theme");

  const isDark = () =>
    root.dataset.theme
      ? root.dataset.theme === "dark"
      : matchMedia("(prefers-color-scheme: dark)").matches;

  const label = () => {
    if (button) button.textContent = isDark() ? "light" : "dark";
  };

  button?.addEventListener("click", () => {
    const next = isDark() ? "light" : "dark";
    root.dataset.theme = next;
    try {
      localStorage.setItem("theme", next);
    } catch {}
    label();
  });
  label();

  for (const pre of document.querySelectorAll("pre:not(.out)")) {
    const copy = document.createElement("button");
    copy.type = "button";
    copy.textContent = "copy";
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(
          pre.querySelector("code").innerText,
        );
        copy.textContent = "copied";
        setTimeout(() => (copy.textContent = "copy"), 1200);
      } catch {
        copy.textContent = "ctrl+c";
      }
    });
    pre.appendChild(copy);
  }
})();
