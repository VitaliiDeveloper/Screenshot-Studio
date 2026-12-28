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
  function showStep() {
    step.textContent = instructions.activeCues?.[0]?.text ?? "";
  }
  instructions.addEventListener("cuechange", showStep);
  video.addEventListener("playing", showStep);

  // Some static hosts return the whole file even for byte ranges, so native seeking stays at zero.
  let chapterSource;
  let request = 0;
  async function loadChapters() {
    const source = [...video.querySelectorAll("source")].find((item) => video.canPlayType(item.type));
    // A paused native stream can hold the HTTP cache entry until its request times out.
    const response = await globalThis.fetch(video.currentSrc || source.src, { cache: "no-store" });
    if (!response.ok) throw new Error("Could not load walkthrough");
    return globalThis.URL.createObjectURL(await response.blob());
  }

  for (const link of document.querySelectorAll("a[data-tour]")) {
    link.addEventListener("click", async (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return;
      event.preventDefault();
      player.showModal();
      // Seeking exactly to a WebVTT boundary can leave the preceding instruction active.
      const time = link.hash ? Number(link.hash.slice(3)) + 0.05 : 0;
      const current = ++request;
      if (time && !video.src && (!video.seekable.length || video.seekable.end(0) < time)) {
        step.textContent = "Loading chapter…";
        try {
          chapterSource ??= loadChapters();
          const source = await chapterSource;
          if (!player.open || current !== request) return;
          video.src = source;
          video.load();
        } catch {
          chapterSource = undefined;
          if (!player.open || current !== request) return;
          step.textContent = "Chapter unavailable. Use the video controls to play from the beginning.";
          return;
        }
      }
      video.currentTime = time;
      video.play().catch(() => {});
    });
  }

  player.querySelector("button").addEventListener("click", () => player.close());
  player.addEventListener("close", () => {
    request++;
    video.pause();
    step.textContent = "";
  });
}
