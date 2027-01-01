/* The side menu. Every section is in the same page, so choosing one does not
   load a new page. The address remembers the section, such as #inventory. */
const menu = $('menu'),
  menuButton = $('open-menu'),
  pill = menu.querySelector('.pill');
const links = [...menu.querySelectorAll('a')];
const siteName = document.title.split(' | ')[1];

const nameOf = item => item.querySelector('.name').textContent;

/* Puts the orange highlight behind the chosen item. */
function placePill() {
  const item = menu.querySelector('[aria-current]');
  pill.style.transform = `translateY(${item.offsetTop}px)`;
}

function showSection() {
  const link = links.find(a => a.hash === location.hash) || links[0];
  links.forEach(a => (a === link ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  document.querySelectorAll('.view').forEach(view => {
    view.hidden = view.id !== 'view-' + link.hash.slice(1);
  });
  document.title = `${nameOf(link)} | ${siteName}`;
  placePill();
  window.scrollTo(0, 0);
}

/* On phones the menu slides in from the side. */
function openMenu(open) {
  document.body.classList.toggle('menu-open', open);
  menuButton.setAttribute('aria-expanded', open);
  menuButton.textContent = open ? 'Close' : 'Menu';
  $('main').inert = open;
}

menuButton.addEventListener('click', () => openMenu(!document.body.classList.contains('menu-open')));
$('shade').addEventListener('click', () => openMenu(false));
links.forEach(a => a.addEventListener('click', () => openMenu(false)));
document.addEventListener('keydown', event => {
  // While the logout question is open, Escape closes only that.
  if (
    event.key !== 'Escape' ||
    document.querySelector('dialog[open]') ||
    !document.body.classList.contains('menu-open')
  )
    return;
  openMenu(false);
  menuButton.focus();
});
window.matchMedia('(max-width:860px)').addEventListener('change', () => openMenu(false));

/* On computers the menu can be minimized to its icons. This computer remembers the choice. */
const fold = $('fold'),
  tip = $('tip'),
  MINIMIZED = 'bfp_menu_minimized';
function minimize(small) {
  document.body.classList.toggle('minimized', small);
  fold.setAttribute('aria-expanded', !small);
  fold.setAttribute('aria-label', small ? 'Open menu' : 'Minimize menu');
  hideTip();
}
fold.addEventListener('click', () => {
  const small = !document.body.classList.contains('minimized');
  minimize(small);
  if (small) localStorage.setItem(MINIMIZED, 'yes');
  else localStorage.removeItem(MINIMIZED);
});

/* While minimized, pointing at an icon or reaching it with Tab shows its name. */
function showTip(item) {
  if (!document.body.classList.contains('minimized')) return;
  const place = item.getBoundingClientRect();
  tip.textContent = nameOf(item);
  tip.style.left = place.right + 34 + 'px'; // Past the round arrow on the menu's edge.
  tip.style.top = place.top + place.height / 2 + 'px';
  tip.classList.add('on');
}
function hideTip() {
  tip.classList.remove('on');
}
menu.querySelectorAll('a, button').forEach(item => {
  item.addEventListener('pointerenter', () => showTip(item));
  item.addEventListener('pointerleave', hideTip);
  item.addEventListener('focus', () => {
    if (item.matches(':focus-visible')) showTip(item);
  });
  item.addEventListener('blur', hideTip);
  item.addEventListener('click', hideTip);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') hideTip();
});
minimize(localStorage.getItem(MINIMIZED) === 'yes');

/* The small sheet that exports, the pencil and the trash can beside a row, the same in every list. */
const ICONS = {
  'Export slip': icon(
    '<path d="M13.500 3.500H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9zM13.500 3.500V9H19M12 11v6M9.300 14.500L12 17.200l2.700-2.700"/>'
  ),
  Edit: icon(
    '<path d="M4 20l1-4.500L16.200 4.300a2 2 0 0 1 2.800 0l.7.7a2 2 0 0 1 0 2.800L8.500 19zM14 6.500l3.500 3.500"/>'
  ),
  Delete: icon(
    '<path d="M4.500 7h15M9.500 7V5a1.500 1.500 0 0 1 1.500-1.500h2A1.500 1.500 0 0 1 14.500 5v2M6.500 7l.8 11.700a2 2 0 0 0 2 1.800h5.400a2 2 0 0 0 2-1.800L17.500 7M10.300 11v5.500M13.700 11v5.500"/>'
  )
};
/* Shows an icon's name above it, with the same tip as the minimized menu. */
function nameIcon(button, text) {
  const show = () => {
    const place = button.getBoundingClientRect();
    tip.textContent = text;
    tip.style.left = place.left + place.width / 2 - tip.offsetWidth / 2 + 'px';
    tip.style.top = place.top - 22 + 'px';
    tip.classList.add('on');
  };
  button.addEventListener('pointerenter', event => {
    if (event.pointerType === 'mouse') show();
  });
  button.addEventListener('focus', () => {
    if (button.matches(':focus-visible')) show();
  });
  for (const event of ['pointerleave', 'blur', 'click']) button.addEventListener(event, hideTip);
}
function drawIcon(button, name) {
  button.innerHTML = ICONS[name]; // Only the drawings above, never what people typed.
  button.classList.add('icon');
  nameIcon(button, name);
}

window.addEventListener('hashchange', showSection);
// The menu has no size until the account is checked and the page is shown.
new ResizeObserver(placePill).observe(menu);
showSection();
