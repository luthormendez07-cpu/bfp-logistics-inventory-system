/* Logout on every dashboard: asks first, then shows a short loading step. */
const logoutBox = document.createElement('dialog');
logoutBox.className = 'logout';
logoutBox.setAttribute('aria-labelledby', 'logout-title');
logoutBox.innerHTML = `
  <div class="ask">
    <img src="assets/img/emblem.svg" alt="" width="60" height="60">
    <h2 id="logout-title">Log out?</h2>
    <p>You will go back to the login page.</p>
    <div class="choices"><button type="button" class="no" autofocus>Cancel</button><button type="button" class="yes">Yes</button></div>
  </div>
  <div class="busy"><img class="mark" src="assets/img/emblem.svg" alt="" width="108" height="108"><p role="status"></p></div>`;
document.body.append(logoutBox);

let loggingOut = false;
function askToLogOut() {
  if (!loggingOut) logoutBox.showModal();
}

/* Signs out right away. The loading step is only for show, so closing the page early is safe. */
async function endSession() {
  try {
    const { error } = await Promise.race([
      db.auth.signOut({ scope: 'local' }),
      wait(5000).then(() => ({ error: 'No answer from Supabase.' }))
    ]);
    if (error) console.error(error);
  } catch (error) {
    console.error(error);
  }
  // Whatever Supabase answered, keep nothing of the sign-in on this computer.
  Object.keys(sessionStorage)
    .filter(key => key.startsWith('sb-'))
    .forEach(key => sessionStorage.removeItem(key));
}

logoutBox.querySelector('.no').addEventListener('click', () => logoutBox.close());
logoutBox.querySelector('.yes').addEventListener('click', logOut);

/* The loading step, then the sign-in page. js/idle.js uses it too. */
async function logOut() {
  if (loggingOut) return;
  loggingOut = true;
  if (!logoutBox.open) logoutBox.showModal();
  logoutBox.setAttribute('closedby', 'none');
  logoutBox.classList.add('loading');
  logoutBox.querySelector('[role=status]').textContent = 'Logging out…';
  document.body.classList.add('leaving');
  await Promise.all([endSession(), wait(LOADING_TIME)]);
  logoutBox.close();
  await wait(350);
  location.replace('login.html');
}
// Escape closes the question, but not the loading step.
logoutBox.addEventListener('cancel', event => {
  if (loggingOut) event.preventDefault();
});
