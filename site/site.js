// SPDX-License-Identifier: Apache-2.0
for (const button of document.querySelectorAll("[data-copy]")) {
  button.addEventListener("click", async () => {
    const source = document.getElementById(button.dataset.copy);
    if (!source || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(source.textContent.trim());
      button.textContent = "Copied";
    } catch {
      button.textContent = "Select and copy";
    }
    setTimeout(() => { button.textContent = "Copy"; }, 2000);
  });
}

const video = document.querySelector(".demo video");
const toggle = document.querySelector(".demo .pause");
if (video && toggle) {
  const sync = () => {
    toggle.textContent = video.paused ? "Play demo" : "Pause demo";
  };
  toggle.addEventListener("click", () => {
    if (video.paused) video.play();
    else video.pause();
  });
  video.addEventListener("play", sync);
  video.addEventListener("pause", sync);
  toggle.hidden = false;
  if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) video.play().catch(() => {});
  sync();
}
