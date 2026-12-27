// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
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

const player = document.querySelector(".player");
const video = player?.querySelector("video");
if (video && typeof player.showModal === "function") {
  const instructions = video.textTracks[0];
  const step = player.querySelector(".step-copy");
  instructions.mode = "hidden";
  instructions.addEventListener("cuechange", () => {
    step.textContent = instructions.activeCues?.[0]?.text ?? "";
  });

  for (const link of document.querySelectorAll("a[data-tour]")) {
    link.addEventListener("click", (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return;
      event.preventDefault();
      player.showModal();
      // Seeking exactly to a WebVTT boundary can leave the preceding instruction active.
      video.currentTime = link.hash ? Number(link.hash.slice(3)) + 0.05 : 0;
      video.play().catch(() => {});
    });
  }

  player.querySelector("button").addEventListener("click", () => player.close());
  player.addEventListener("close", () => video.pause());
}
