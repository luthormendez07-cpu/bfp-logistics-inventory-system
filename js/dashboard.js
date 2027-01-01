/* Opens this dashboard only for the right access, and sends anyone else
   where they belong. This is for convenience: what protects the data is the
   row level security in Supabase, so every new table needs its own policies. */
(async () => {
  let profile;
  try {
    profile = await currentProfile();
  } catch (error) {
    console.error(error);
    document.body.textContent = UNREACHABLE;
    return;
  }
  if (profile && !(await watchIdle())) return; // left alone for too long, and logged out now
  if (!profile) return location.replace('login.html');
  if (profile.access !== document.body.dataset.access) return openDashboard(profile);
  $('who').textContent = profile.username;
  $('greeting').textContent = $('greeting').title = `Welcome, ${profile.first_name} ${profile.surname}`;
  $('sign-out').addEventListener('click', askToLogOut);
  document.querySelector('.dash').hidden = false;
})();

// Pressing Back after signing out must check the account again, not show an old copy.
window.addEventListener('pageshow', event => {
  if (event.persisted) location.reload();
});
