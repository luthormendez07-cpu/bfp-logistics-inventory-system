/* Logs a dashboard out when nobody uses it, with a warning first. The times are in js/app.js. */
const idleBox = make('dialog', { className: 'logout idle' });
idleBox.setAttribute('role', 'alertdialog');
idleBox.setAttribute('aria-labelledby', 'idle-title');
idleBox.setAttribute('aria-describedby', 'idle-text idle-unsaved');
idleBox.innerHTML = `
  <div class="tape" aria-hidden="true"><i></i></div>
  <h2 id="idle-title">Are you still there?</h2>
  <p id="idle-text">You will be logged out in</p>
  <p class="left" aria-hidden="true"></p>
  <p id="idle-unsaved">Your open form is not saved yet.</p>
  <p class="spoken" role="status"></p>
  <div class="choices"><button type="button" class="no">Log out</button><button type="button" class="yes" autofocus>Stay signed in</button></div>`;
document.body.append(idleBox);

/* Starts watching. Gives false when the person was already away too long, for example when
   the browser opens a closed tab again. Then it logs out, and nothing should be shown. */
async function watchIdle() {
  const { data } = await db.auth.getSession();
  if (!data.session) return true; // The dashboard sends them to the sign-in page.
  const id = data.session.user.id,
    key = activeKey(id),
    limit = IDLE_MINUTES * 60;
  let last = Date.now(), // the newest time this tab knows, in case the storage is emptied
    mouse = '',
    pageTitle;

  /* The seconds left. It uses the clock, because timers stop while a computer sleeps. */
  function secondsLeft() {
    const now = Date.now(),
      saved = Number(localStorage.getItem(key));
    if (saved) last = saved;
    if (last > now) last = now; // The computer's clock was set back.
    return limit - (now - last) / 1000;
  }
  function used() {
    // A slept computer wakes with a key or the mouse. That must not count as being here all along.
    if (loggingOut || idleBox.open || check() <= IDLE_WARNING) return;
    if (Date.now() - last > 1000) markActive(id);
  }
  function stay() {
    if (loggingOut || secondsLeft() <= 0) return check();
    markActive(id);
    check();
  }
  function closeWarning() {
    idleBox.close();
    document.title = pageTitle;
  }
  function warn(left) {
    if (!idleBox.open) {
      pageTitle = document.title;
      const unsaved = [...document.querySelectorAll('dialog[open] form')].some(form =>
        form.checkVisibility({ visibilityProperty: true })
      );
      $('idle-unsaved').hidden = !unsaved;
      idleBox.querySelector('[role=status]').textContent = '';
      idleBox.showModal();
    }
    const seconds = Math.ceil(left),
      clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    idleBox.querySelector('.left').textContent = clock;
    idleBox.querySelector('.tape i').style.clipPath = `inset(0 ${100 - (100 * left) / IDLE_WARNING}% 0 0)`;
    document.title = `${clock} Still there?`; // Seen on the tab while another one is open.
    // Read aloud only now and then, not every second.
    if ([IDLE_WARNING, 30, 10].includes(seconds))
      idleBox.querySelector('[role=status]').textContent = `${seconds} seconds left`;
  }
  /* Logs out, warns or closes the warning, whichever the time asks for. */
  function check() {
    const left = secondsLeft();
    if (loggingOut) return left;
    if (left <= 0) leave();
    else if (left <= IDLE_WARNING) warn(left);
    else if (idleBox.open) closeWarning(); // Someone stayed signed in, here or in another tab.
    return left;
  }
  function leave() {
    // The records go out of sight at once, also those in open boxes.
    document.querySelector('.dash').hidden = true;
    document.querySelectorAll('dialog[open]').forEach(box => box !== logoutBox && box.close());
    if (pageTitle) document.title = pageTitle;
    sessionStorage.setItem('idle', 'yes');
    logOut();
  }

  if (check() <= 0) return false;
  if (!localStorage.getItem(key)) markActive(id);

  for (const kind of ['keydown', 'pointerdown', 'wheel', 'touchmove'])
    addEventListener(kind, used, { capture: true, passive: true });
  addEventListener(
    'pointermove',
    event => {
      // Browsers also report a mouse that lies still when the page under it changes.
      const place = event.screenX + ',' + event.screenY;
      if (mouse && place !== mouse) used();
      mouse = place;
    },
    { capture: true, passive: true }
  );
  idleBox.querySelector('.yes').addEventListener('click', stay);
  idleBox.querySelector('.no').addEventListener('click', () => {
    closeWarning();
    logOut();
  });
  idleBox.addEventListener('cancel', event => {
    event.preventDefault();
    stay();
  });
  setInterval(check, 1000);
  addEventListener('focus', check);
  addEventListener('storage', event => event.key === key && check());
  document.addEventListener('visibilitychange', check);
  return true;
}
