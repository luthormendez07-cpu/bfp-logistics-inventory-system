/* Light or dark mode. Every page loads this first and without "defer", so the right colors are
   there before anything shows. The colors themselves are in assets/colors.css.
   The choice is made in Settings (js/layout.js draws it) and stays on this computer, also after logging out. */
const MODE = 'bfp_mode';

function savedMode() {
  try {
    return localStorage.getItem(MODE) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light'; // The browser does not allow storage.
  }
}
function showMode(mode) {
  document.documentElement.dataset.theme = mode;
  const choice = document.querySelector(`.mode input[value="${mode}"]`);
  if (choice) choice.checked = true;
}
/* The new colors sweep over the page on the slant of the stripes. The look is in assets/settings.css. */
function changeMode(mode) {
  try {
    localStorage.setItem(MODE, mode);
  } catch (error) {
    console.error(error); // It still changes, until the next page.
  }
  const root = document.documentElement;
  if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return showMode(mode);
  root.classList.add('recolor');
  const sweep = (changeMode.last = document.startViewTransition(() => showMode(mode)));
  const end = () => changeMode.last === sweep && root.classList.remove('recolor');
  sweep.ready.catch(() => {}); // A second click ends the first sweep early.
  sweep.finished.then(end, end);
}

showMode(savedMode());
document.addEventListener('DOMContentLoaded', () => {
  showMode(savedMode());
  document.querySelectorAll('.mode input').forEach(input => {
    input.addEventListener('change', () => changeMode(input.value));
  });
});
// Other open tabs follow, and so does a page that Back brings up again.
addEventListener('storage', event => (event.key === MODE || event.key === null) && showMode(savedMode()));
addEventListener('pageshow', event => event.persisted && showMode(savedMode()));
