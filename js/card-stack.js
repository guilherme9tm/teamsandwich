/* Decorative copies reuse the loaded artwork without extra image requests. */
window.DeckCardStack = {
  update(art, quantity) {
    art.classList.add('card-copy-stack');
    const copies = Math.min(4, Math.max(1, Number(quantity) || 1));
    if (art.dataset.visibleCopies === String(copies)) return;
    art.dataset.visibleCopies = String(copies);
    art.querySelectorAll('.card-copy-layer').forEach(layer => layer.remove());
    for (let index = copies - 1; index > 0; index--) {
      const layer = document.createElement('span');
      layer.className = 'card-copy-layer';
      layer.setAttribute('aria-hidden', 'true');
      layer.style.setProperty('--copy-index', index);
      art.prepend(layer);
    }
  }
};
