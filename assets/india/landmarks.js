(() => {
  'use strict';
  const gallery = document.querySelector('.landmarks');
  if (!gallery) return;
  const find = (selector) => gallery.querySelector(selector);
  const photos = [...gallery.querySelectorAll('.landmark-photo')];
  const toggle = find('[data-toggle]');
  const controls = find('.landmark-controls');
  const bars = find('.landmark-index');
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const interval = 6000;
  let paused = motion.matches || Boolean(navigator.connection?.saveData);
  let visible = !('IntersectionObserver' in window);
  let index = 0, target = 0, generation = 0, timer, gesture;
  const failed = new Set();

  function prepare(photo) {
    if (!photo.hasAttribute('src')) photo.src = photo.dataset.src;
    if (photo.complete) return photo.naturalWidth ? Promise.resolve() : Promise.reject();
    return new Promise((resolve,reject) => {
      photo.onload = resolve;
      photo.onerror = reject;
    });
  }

  function schedule() {
    clearTimeout(timer);
    if (paused || !visible || document.hidden || failed.size >= photos.length - 1) return;
    timer = setTimeout(() => advance(1, false), interval);
  }

  function setPaused(value) {
    paused = value;
    toggle.toggleAttribute('data-paused', value);
    const label = value ? 'Play slideshow' : 'Pause slideshow';
    toggle.setAttribute('aria-label',label);
    toggle.title = label;
    schedule();
  }

  function show(next, announce) {
    const photo = photos[next];
    photos[index].classList.remove('is-current');
    bars.children[index].classList.remove('is-current');
    index = target = next;
    photo.classList.add('is-current');
    bars.children[next].classList.add('is-current');
    find('.landmark-place').textContent = photo.dataset.city;
    find('.landmark-name').textContent = photo.dataset.place;
    find('.landmark-status').textContent = announce ?
      (next+1)+' of '+photos.length+', '+photo.dataset.place+', '+photo.dataset.city : '';
    schedule();
  }

  async function advance(direction, manual = true) {
    if (manual) setPaused(true);
    clearTimeout(timer);
    const request = ++generation;
    // Keep the current photo and caption together until another image is ready.
    for (let tries = 0; tries < photos.length; tries++) {
      target = (target + direction + photos.length) % photos.length;
      const next = target;
      if (failed.has(next)) continue;
      try {
        await prepare(photos[next]);
      } catch {
        failed.add(next);
        if (generation !== request) return;
        continue;
      }
      if (generation !== request) return;
      show(next, manual);
      return;
    }
    controls.hidden = bars.hidden = true;
    find('.landmark-info').hidden = true;
  }

  photos.forEach((_, n) => bars.appendChild(document.createElement('i')).classList.toggle('is-current', n===0));
  controls.hidden = bars.hidden = false;
  find('[data-previous]').addEventListener('click', () => advance(-1));
  find('[data-next]').addEventListener('click', () => advance(1));
  toggle.addEventListener('click', () => {
    generation++;
    target = index;
    setPaused(!paused);
  });
  gallery.addEventListener('focusin', event => {
    if (event.target.matches(':focus-visible')) setPaused(true);
  });
  gallery.addEventListener('keydown', event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    advance(event.key === 'ArrowLeft' ? -1 : 1);
  });
  gallery.addEventListener('touchstart', event => {
    gesture = event.touches.length === 1 && !event.target.closest('button') ? event.touches[0] : null;
  }, {passive:true});
  gallery.addEventListener('touchend', event => {
    if (!gesture) return;
    const dx = event.changedTouches[0].clientX - gesture.clientX;
    const dy = event.changedTouches[0].clientY - gesture.clientY;
    gesture = null;
    if (Math.abs(dx)>45 && Math.abs(dx)>1.5*Math.abs(dy)) advance(dx<0 ? 1 : -1);
  }, {passive:true});
  gallery.addEventListener('touchcancel', () => { gesture = null; }, {passive:true});
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(entries => {
      visible = entries[0].isIntersecting;
      schedule();
    }).observe(gallery);
  }
  document.addEventListener('visibilitychange', schedule);
  motion.addEventListener?.('change', event => { if (event.matches) setPaused(true); });
  setPaused(paused);
  prepare(photos[0]).catch(() => {
    failed.add(0);
    if (!generation) advance(1, false);
  });
})();
