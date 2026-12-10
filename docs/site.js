(() => {
  const top = document.querySelector(".top");
  if (top) {
    const onScroll = () => {
      top.classList.toggle("is-stuck", window.scrollY > 8);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
  }

  const screenshotViewer = document.querySelector(".shot-viewer");
  if (screenshotViewer) {
    const viewerImage = screenshotViewer.querySelector(".shot-viewer-image");
    const viewerTitle = screenshotViewer.querySelector(".shot-viewer-title");
    const viewerTime = screenshotViewer.querySelector(".shot-viewer-time");
    const closeButton = screenshotViewer.querySelector(".shot-viewer-close");

    document.querySelectorAll(".shot-open").forEach((button) => {
      button.addEventListener("click", () => {
        const thumbnail = button.querySelector("img");
        const caption = button.closest("figure")?.querySelector("figcaption");
        const title = caption?.querySelector("span");
        const time = caption?.querySelector("time");

        if (!thumbnail || !viewerImage) return;

        viewerImage.src = thumbnail.src;
        viewerImage.alt = button.dataset.imageAlt || "Full-size HollowRun screenshot";
        if (viewerTitle) viewerTitle.textContent = title?.textContent?.trim() || "Screenshot";
        if (viewerTime && time) {
          viewerTime.dateTime = time.dateTime;
          viewerTime.textContent = time.textContent.trim();
        }

        screenshotViewer.showModal();
      });
    });

    closeButton?.addEventListener("click", () => screenshotViewer.close());
    screenshotViewer.addEventListener("click", (event) => {
      if (event.target === screenshotViewer) screenshotViewer.close();
    });
  }

  const releaseLabel = document.getElementById("release-label");
  const linkSetup = document.getElementById("link-setup");
  const linkPortable = document.getElementById("link-portable");
  const metaSetup = document.getElementById("meta-setup");
  const metaPortable = document.getElementById("meta-portable");

  const fallback = "https://github.com/rwr97/hollowrun/releases/latest";

  fetch("https://api.github.com/repos/rwr97/hollowrun/releases/latest")
    .then((response) => {
      if (!response.ok) throw new Error("release lookup failed");
      return response.json();
    })
    .then((release) => {
      const assets = Array.isArray(release.assets) ? release.assets : [];
      const setup = assets.find((asset) => /setup/i.test(asset.name) && /\.exe$/i.test(asset.name) && !/blockmap/i.test(asset.name));
      const portable = assets.find((asset) => !/setup/i.test(asset.name) && /^HollowRun[.\s].*\.exe$/i.test(asset.name));

      if (releaseLabel) {
        releaseLabel.textContent = release.tag_name
          ? `Latest release · ${release.tag_name}`
          : "Latest release";
      }

      if (setup && linkSetup) {
        linkSetup.href = setup.browser_download_url;
        if (metaSetup) metaSetup.textContent = setup.name;
      } else if (linkSetup) {
        linkSetup.href = release.html_url || fallback;
      }

      if (portable && linkPortable) {
        linkPortable.href = portable.browser_download_url;
        if (metaPortable) metaPortable.textContent = portable.name;
      } else if (linkPortable) {
        linkPortable.href = release.html_url || fallback;
      }
    })
    .catch(() => {
      if (linkSetup) linkSetup.href = fallback;
      if (linkPortable) linkPortable.href = fallback;
    });
})();
