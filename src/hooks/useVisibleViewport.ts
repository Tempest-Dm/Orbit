import { useEffect } from 'react';

// iOS can pan and shrink the visual viewport without resizing the layout viewport.
export function useVisibleViewport() {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const root = document.documentElement;
    let updateId = 0;
    function reset() {
      delete root.dataset.keyboard;
      root.style.removeProperty('--visible-top');
      root.style.removeProperty('--visible-height');
    }
    function update() {
      if (!viewport) return;
      // Don't turn pinch zoom or a browser toolbar into a keyboard layout.
      const reduced = root.clientHeight - viewport.height > 105 && Math.abs(viewport.scale - 1) < 0.04;
      const focused = document.activeElement;
      if (
        !reduced ||
        (!root.dataset.keyboard && !focused?.matches('.auth-page input, .composer textarea'))
      ) {
        reset();
        return;
      }
      root.dataset.keyboard = 'open';
      root.style.setProperty('--visible-top', Math.round(viewport.offsetTop) + 'px');
      root.style.setProperty('--visible-height', Math.floor(viewport.height) + 'px');

      // Keep the action and focused field together when both fit. On very short
      // screens prioritise the focused field and allow normal form scrolling.
      const page = focused?.closest('.auth-page');
      if (page && focused?.matches('input')) {
        const card = page.getBoundingClientRect();
        const field = focused.getBoundingClientRect();
        const submit = page.querySelector('.cta')?.getBoundingClientRect();
        const bottom =
          submit && submit.bottom - field.top < card.height - 24 ? submit.bottom : field.bottom;
        if (bottom > card.bottom - 10) page.scrollTop += bottom - card.bottom + 10;
        else if (field.top < card.top + 10) page.scrollTop -= card.top + 10 - field.top;
      }
    }
    function schedule() {
      cancelAnimationFrame(updateId);
      updateId = requestAnimationFrame(update);
    }
    viewport.addEventListener('resize', schedule);
    viewport.addEventListener('scroll', schedule);
    window.addEventListener('resize', schedule);
    document.addEventListener('focusin', schedule);
    return () => {
      cancelAnimationFrame(updateId);
      viewport.removeEventListener('resize', schedule);
      viewport.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      document.removeEventListener('focusin', schedule);
      reset();
    };
  }, []);
}
