/* The tabs of Settings and Help, on every dashboard. Returns a function that gives the open tab. */
const calm = matchMedia('(prefers-reduced-motion: reduce)');
function tabGroup(list) {
  const tabs = [...list.querySelectorAll('[role=tab]')],
    pill = list.querySelector('.tab-pill');
  const chosen = () => tabs.find(t => t.getAttribute('aria-selected') === 'true');
  function placePill() {
    pill.style.width = chosen().offsetWidth + 'px';
    pill.style.transform = `translateX(${chosen().offsetLeft}px)`;
  }
  function open(tab) {
    tabs.forEach(t => {
      t.setAttribute('aria-selected', t === tab);
      t.tabIndex = t === tab ? 0 : -1;
      $(t.getAttribute('aria-controls')).hidden = t !== tab;
    });
    tab.scrollIntoView({ block: 'nearest', inline: 'center', behavior: calm.matches ? 'auto' : 'smooth' });
    placePill();
    list.dispatchEvent(new Event('tabopen'));
  }
  tabs.forEach((tab, place) => {
    tab.addEventListener('click', () => open(tab));
    tab.addEventListener('keydown', event => {
      const next = { ArrowRight: place + 1, ArrowLeft: place - 1 + tabs.length, Home: 0, End: tabs.length - 1 }[
        event.key
      ];
      if (next === undefined) return;
      event.preventDefault();
      tabs[next % tabs.length].focus();
      open(tabs[next % tabs.length]);
    });
  });
  new ResizeObserver(placePill).observe(list);
  return chosen;
}
tabGroup($('help-tabs'));
const chosenTab = tabGroup($('settings-tabs'));
