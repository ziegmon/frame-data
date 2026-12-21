/* ==========================================================================
   SF6 FRAME DUEL — Verified In-Game SF6 Media Preloader
   Uses the 100%-verified SuperCombo Wiki URLs baked directly into js/data.js
   for zero-latency loading and multi-frame GIF-style flipbook playback.
   ========================================================================== */

(function () {
  const preloaded = new Set();

  function preloadUrl(url) {
    if (!url || preloaded.has(url)) return;
    preloaded.add(url);
    const img = new Image();
    img.src = url;
  }

  function resolveMoveMedia(move) {
    const imgs = Array.isArray(move.imgs) ? move.imgs.filter(Boolean) : [];
    const hbs = Array.isArray(move.hbs) ? move.hbs.filter(Boolean) : [];
    const iconUrl = move.charIcon || null;

    imgs.forEach(preloadUrl);
    hbs.slice(0, 3).forEach(preloadUrl);
    if (iconUrl) preloadUrl(iconUrl);

    return Promise.resolve({
      imgs,
      hbs,
      ingameUrl: imgs[0] || hbs[0] || null,
      hitboxUrl: hbs[0] || null,
      iconUrl,
      isGif: imgs.length > 1 || (imgs[0] ? /\.(gif|webp)$/i.test(imgs[0]) : false)
    });
  }

  function prefetchMove(move) {
    if (!move) return;
    if (Array.isArray(move.imgs)) move.imgs.forEach(preloadUrl);
    if (Array.isArray(move.hbs) && move.hbs[0]) preloadUrl(move.hbs[0]);
    if (move.charIcon) preloadUrl(move.charIcon);
  }

  window.SF6Media = {
    resolveMoveMedia,
    prefetchMove
  };
})();
