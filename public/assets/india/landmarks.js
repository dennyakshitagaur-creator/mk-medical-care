(() => {
  'use strict';
  const gallery = document.querySelector('.landmarks');
  if (!gallery) return;
  const find = (selector) => gallery.querySelector(selector);
  const photos = [...gallery.querySelectorAll('.landmark-photo')];
  const toggle = find('[data-toggle]');
  const controls = find('.landmark-controls');
  const bars = find('.landmark-index');
  const firstDelay = 1500;
  const interval = 4000;
  // Start without a tap. CSS disables the fade for reduced motion.
  let paused = false;
  let visible = true;
  let index = 0, target = 0, generation = 0, timer, gesture;
  const failed = new Set();

  function loadPhoto(photo) {
    if (!photo.hasAttribute('src')) photo.src = photo.dataset.src;
  }

  function prepare(photo) {
    loadPhoto(photo);
    if (photo.complete) return photo.naturalWidth ? Promise.resolve() : Promise.reject();
    return new Promise((resolve,reject) => {
      photo.onload = resolve;
      photo.onerror = reject;
    });
  }

  function schedule() {
    clearTimeout(timer);
    if (paused || !visible || document.hidden || failed.size >= photos.length - 1) return;
    // Load one slide ahead during autoplay so the network wait overlaps the current slide.
    if (!navigator.connection?.saveData) loadPhoto(photos[(index + 1) % photos.length]);
    const delay = generation === 0 ? firstDelay : interval;
    timer = setTimeout(() => advance(1, false), delay);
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
    if (event.touches.length !== 1) {
      gesture = null;
      return;
    }
    const {identifier, clientX, clientY} = event.touches[0];
    gesture = {identifier, clientX, clientY, button:event.target.closest('button')};
  }, {passive:true});
  // A drag starting on a control is neither a tap nor a photo swipe.
  const moved = (start, point) => Math.hypot(point.clientX - start.clientX, point.clientY - start.clientY) > 12;
  controls.addEventListener('touchmove', event => {
    if (gesture?.button && (event.touches.length !== 1 || moved(gesture, event.touches[0]))) gesture = null;
  }, {passive:true});
  gallery.addEventListener('touchend', event => {
    const start = gesture;
    gesture = null;
    const end = event.changedTouches[0];
    if (!start || event.touches.length || !end || end.identifier !== start.identifier || event.defaultPrevented) return;
    if (start.button) {
      // A fast swipe can suppress the browser's next click. Handle a clean tap
      // here and cancel its synthetic click so the control only runs once.
      if (!event.cancelable || moved(start, end)) return;
      const hit = document.elementFromPoint(end.clientX, end.clientY);
      if (!start.button.contains(hit)) return;
      event.preventDefault();
      start.button.click();
      return;
    }
    const dx = end.clientX - start.clientX;
    const dy = end.clientY - start.clientY;
    if (Math.abs(dx)>45 && Math.abs(dx)>1.5*Math.abs(dy)) advance(dx<0 ? 1 : -1);
  }, {passive:false});
  gallery.addEventListener('touchcancel', () => { gesture = null; }, {passive:true});
  if ('IntersectionObserver' in window) {
    // Start on short screens even when the photo sits just below the search box.
    new IntersectionObserver(entries => {
      const inView = entries[entries.length - 1].isIntersecting;
      if (visible === inView) return;
      visible = inView;
      schedule();
    }, {rootMargin: '0px 0px 480px 0px'}).observe(gallery);
  }
  document.addEventListener('visibilitychange', schedule);
  setPaused(paused);
  prepare(photos[0]).catch(() => {
    failed.add(0);
    if (!generation) advance(1, false);
  });
})();
