/* The parts that all three dashboards share: the menu, the pages, Settings and Help.
   Change something here and it changes for the Super admin, the Admins and the Users.
   What only the Super admin has is in dashboard-superadmin.html, inside the <template> parts,
   so it is never on the other two pages. */
const ROLE = {
  superadmin: {
    name: 'Super admin',
    settings:
      'Information about the system, your profile, the accounts, the activity log, the backup and the archive. A number here means people are waiting for approval.',
    approval:
      'The Super admin approves or rejects new accounts in Settings, under Accounts. You get an email when you are approved. Approved people start with User access, and the Super admin can make them an Admin.'
  },
  admin: {
    name: 'Admin',
    settings: 'Information about the system, your profile, and the archive of what was deleted.',
    approval: 'The Super admin approves new accounts. You get an email when you are approved.',
    access:
      'You have Admin access. In Supplies you can view, store, edit and delete items, and in Issuance you can issue them and correct or delete the records. In Damaged you can store what is broken, and correct or delete those records too. In Returned you can store what borrowers bring back, and in Requested you can store requests and approve or decline them. Reports makes the report of a month, to export as a PDF. Deleted items are in Settings, under Archive.'
  },
  user: {
    name: 'User',
    settings: 'Information about the system, and your profile.',
    approval: 'The Super admin approves new accounts. You get an email when you are approved.',
    access:
      "You have User access. You can view the items in Supplies, what was given out in Issuance, the broken ones in Damaged and what came back in Returned, but you can't change them. In Requested you can ask for an item you need, and see the requests you sent."
  }
}[document.body.dataset.access];

const CAN_EDIT = document.body.dataset.access !== 'user'; // The database checks this again.
const CAN_RESTORE = document.body.dataset.access === 'superadmin';

/* The pages in the menu, in order. Remove "soon" when a page is ready. */
const PAGES = [
  {
    id: 'dashboard',
    name: 'Dashboard',
    about: CAN_EDIT
      ? 'The first page after you sign in: what needs action today, what is due, and what is running out.'
      : 'The first page after you sign in: what you borrowed, and how far your requests are.',
    icon: '<rect x="3.500" y="3.500" width="7" height="7" rx="2"/><rect x="13.500" y="3.500" width="7" height="7" rx="2"/><rect x="3.500" y="13.500" width="7" height="7" rx="2"/><rect x="13.500" y="13.500" width="7" height="7" rx="2"/>'
  },
  {
    id: 'inventory',
    name: 'Supplies',
    about: 'The list of supplies and equipment the station has, and how many are left.',
    icon: '<path d="M12 3l8 4.300v9.400L12 21l-8-4.300V7.300zM4 7.300l8 4.400 8-4.400M12 11.700V21M8 5.200l8 4.300"/>'
  },
  {
    id: 'issuance',
    name: 'Issuance',
    about: 'Items that are given out, and who borrowed them.',
    icon: '<path d="M12 14.500V3.500M8 7.300l4-3.800 4 3.800M7 11H5.500a2 2 0 0 0-2 2v5.500a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2V13a2 2 0 0 0-2-2H17"/>'
  },
  {
    id: 'damaged-items',
    name: 'Damaged',
    about: 'Items that are broken or can no longer be used.',
    icon: '<path d="M10.300 4.500L2.900 17.300a2 2 0 0 0 1.700 3h14.800a2 2 0 0 0 1.700-3L13.700 4.500a2 2 0 0 0-3.400 0zM12 9.500v4.500M12 17v.1"/>'
  },
  {
    id: 'return-items',
    name: 'Returned',
    about: 'Items that were given out and brought back.',
    icon: '<path d="M8 4.500L3.500 9 8 13.500M3.500 9H15a5.500 5.500 0 0 1 0 11H8"/>'
  },
  {
    id: 'request-items',
    name: 'Requested',
    about: CAN_EDIT
      ? 'Requests for items, who needs them, and which ones are approved.'
      : 'Where you ask for an item you need, and see the requests you sent.',
    icon: '<path d="M8.500 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-1.500"/><rect x="8.500" y="3" width="7" height="4" rx="1.500"/><path d="M9 12h6M9 16h4"/>'
  },
  ...(CAN_EDIT
    ? [
        {
          id: 'reports',
          name: 'Reports',
          about: 'What happened in a month, on paper: choose the month, then export it as a PDF.',
          icon: '<path d="M13.500 3.500H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9zM13.500 3.500V9H19M9 17v-2.500M12 17v-5M15 17v-3.500"/>'
        }
      ]
    : [])
];
// The pages with records, which each have a part in the Archive.
const RECORD_PAGES = PAGES.filter(page => page.id !== 'dashboard' && page.id !== 'reports');
const SETTINGS_ICON =
  '<path d="M4 7h9M18.500 7H20M4 17h1.500M11 17h9"/><circle cx="15.800" cy="7" r="2.600"/><circle cx="8.200" cy="17" r="2.600"/>';
const HELP_ICON =
  '<circle cx="12" cy="12" r="9"/><path d="M9.300 9.300a2.800 2.800 0 1 1 4.300 2.400c-1 .6-1.600 1.100-1.600 2.200M12 17v.1"/>';
const LOGOUT_ICON =
  '<path d="M14 4H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h7M10.500 12H20.500M17 8.500l3.500 3.500-3.500 3.500"/>';
// The same list as in register.html and in the database.
const POSITIONS = [
  'Fire Officer I',
  'Fire Officer II',
  'Fire Officer III',
  'Senior Fire Officer I',
  'Senior Fire Officer II',
  'Senior Fire Officer III',
  'Senior Fire Officer IV',
  'Fire Inspector – Senior Inspector',
  'Fire Chief Inspector – Superintendent',
  'Fire Senior Superintendent',
  'Fire Chief Superintendent – Director'
];
const icon = shape => `<svg viewBox="0 0 24 24" aria-hidden="true">${shape}</svg>`;

const menuItem = (page, first) =>
  `<a href="#${page.id}"${first ? ' aria-current="page"' : ''}>${icon(page.icon)}<span class="name">${page.name}</span>${page.count ? '<span class="count" id="menu-count"></span>' : ''}</a>`;
const helpItem = (shape, title, text) => `<li>${icon(shape)}<div><h3>${title}</h3><p>${text}</p></div></li>`;

/* The tabs of Settings and Help. */
const TABS = {
  settings: [
    {
      id: 'about',
      name: 'About',
      html: `
      <div class="scroll words about">
        <img src="assets/img/emblem.svg" alt="Logistics emblem" width="120" height="120">
        <div>
          <h2>BFP Logistics Inventory System</h2>
          <p>Keeps the logistics records of the Bureau of Fire Protection in Tanay, Rizal, in one place. It is for the personnel of the Tanay Fire Station, and the Super admin approves every new account.</p>
        </div>
        <div class="facts">
          <div><h3>BFP Mission</h3><p>BFP personnel work to protect lives, assets, and ecosystems by combining fire prevention, emergency operations, and cause investigation to strengthen public safety across communities.</p></div>
          <div><h3>BFP Vision</h3><p>The bureau aspires to be a contemporary, dependable emergency and fire service that helps communities stay safe and bounce back from crises.</p></div>
          <div><h3>Contact</h3>
          <ul class="contact" aria-label="Station contact details">
            <li><svg viewBox="0 0 28 28" role="img" aria-label="Facebook"><circle cx="14" cy="14" r="14"/><path d="M15.300 23v-8h2.700l.4-3.100h-3.100V9.900c0-.9.3-1.500 1.600-1.500h1.600V5.600c-.3 0-1.300-.1-2.400-.1-2.400 0-4 1.400-4 4.100v2.300H9.400V15h2.700v8z" fill="#fff"/></svg>BFP RIVA Tanay Rizal</li>
            <li><svg viewBox="0 0 28 28" role="img" aria-label="Phone"><circle cx="14" cy="14" r="14"/><path d="M10.200 6.500l2.400 4-1.700 1.900c.9 2 2.500 3.600 4.600 4.600l1.900-1.700 4 2.400c0 2.300-1.700 4-3.900 3.900C11.500 21 7 16.500 6.400 10.500c-.1-2.300 1.500-4 3.800-4z" fill="#fff"/></svg>0917 555 0199</li>
          </ul></div>
          <div><h3>Developer</h3><p>Charles Darwin D Baldelomar</p></div>
        </div>
      </div>`
    },
    {
      id: 'profile',
      name: 'Profile',
      html: `
      <div class="scroll profile">
        <div class="plate">
          <h2 id="my-name"></h2>
          <p id="my-rank"></p>
          <dl>
            <div><dt>Username</dt><dd id="my-username"></dd></div>
            <div><dt>Access</dt><dd>${ROLE.name}</dd></div>
          </dl>
        </div>
        <div class="mine">
          <form id="my-form" method="post" autocomplete="off" novalidate>
            <div class="fields">
              <div class="third"><label for="my-first">First name</label><input id="my-first" type="text" autocomplete="off" maxlength="60" required aria-describedby="my-first-e"><p class="err" id="my-first-e"></p></div>
              <div class="third"><label for="my-middle">Middle name (optional)</label><input id="my-middle" type="text" autocomplete="off" maxlength="60" aria-describedby="my-middle-e"><p class="err" id="my-middle-e"></p></div>
              <div class="third"><label for="my-surname">Surname</label><input id="my-surname" type="text" autocomplete="off" maxlength="60" required aria-describedby="my-surname-e"><p class="err" id="my-surname-e"></p></div>
              <div class="half"><label for="my-contact">Contact number</label><input id="my-contact" type="text" inputmode="numeric" autocomplete="off" required placeholder="09xx-xxx-xxxx" aria-describedby="my-contact-e"><p class="err" id="my-contact-e"></p></div>
              <div class="half"><label for="my-position">Position / role at the station</label><select id="my-position" required aria-describedby="my-position-e"><option value="">Choose your position</option>${POSITIONS.map(name => `<option>${name}</option>`).join('')}</select><p class="err" id="my-position-e"></p></div>
            </div>
            <div class="save"><button class="go" id="my-save">Save changes</button><p class="message" id="my-message" role="status"></p></div>
          </form>
          <div class="sign-in">
            <div><h3>Email address</h3><p id="my-email"></p></div><button type="button" class="quiet" id="my-email-open">Change email</button>
            <div><h3>Password</h3><p>Change it right away if someone else may know it.</p></div><button type="button" class="quiet" data-change-password>Change password</button>
          </div>
        </div>
      </div>`
    },
    ...(CAN_EDIT
      ? [
          {
            id: 'archive',
            name: 'Archive',
            html: `
      <div class="tabs parts" id="archive-tabs" role="tablist" aria-label="Archive">
        <span class="tab-pill" aria-hidden="true"></span>
        ${RECORD_PAGES.map(
          (page, i) =>
            `<button type="button" role="tab" id="archive-tab-${page.id}" aria-controls="archive-${page.id}" aria-selected="${!i}"${i ? ' tabindex="-1"' : ''}>${page.name}</button>`
        ).join('')}
      </div>
      <div class="part" role="tabpanel" id="archive-inventory" aria-labelledby="archive-tab-inventory">
        <div class="bar"><input type="search" id="archive-find" placeholder="Search deleted items" aria-label="Search deleted items" autocomplete="off"></div>
        <p class="message" id="archive-message" role="status"></p>
        <div class="scroll" tabindex="0" role="group" aria-label="Deleted items">
          <table class="items" id="archive-table" hidden>
            <thead><tr><th scope="col">ID</th><th scope="col">Serial number</th><th scope="col">Item name</th><th scope="col">Category</th><th scope="col">Current stock</th><th scope="col">Deleted by</th><th scope="col">Date deleted</th>${CAN_RESTORE ? '<th scope="col">Actions</th>' : ''}</tr></thead>
            <tbody id="archive"></tbody>
          </table>
          <p class="empty" id="archive-empty">Loading the archive…</p>
        </div>
      </div>
      <div class="part" role="tabpanel" id="archive-issuance" aria-labelledby="archive-tab-issuance" hidden>
        <div class="bar"><input type="search" id="archive-issues-find" placeholder="Search deleted records" aria-label="Search deleted records of Issuance" autocomplete="off"></div>
        <p class="message" id="archive-issues-message" role="status"></p>
        <div class="scroll" tabindex="0" role="group" aria-label="Deleted records of Issuance">
          <table class="items" id="archive-issues-table" hidden>
            <thead><tr><th scope="col">ID</th><th scope="col">Serial number</th><th scope="col">Item name</th><th scope="col">Quantity</th><th scope="col">Name of borrower</th><th scope="col">Issued date</th><th scope="col">Deleted by</th><th scope="col">Date deleted</th>${CAN_RESTORE ? '<th scope="col">Actions</th>' : ''}</tr></thead>
            <tbody id="archive-issues"></tbody>
          </table>
          <p class="empty" id="archive-issues-empty">Loading the archive…</p>
        </div>
      </div>
      <div class="part" role="tabpanel" id="archive-damaged-items" aria-labelledby="archive-tab-damaged-items" hidden>
        <div class="bar"><input type="search" id="archive-damages-find" placeholder="Search deleted records" aria-label="Search deleted records of Damaged" autocomplete="off"></div>
        <p class="message" id="archive-damages-message" role="status"></p>
        <div class="scroll" tabindex="0" role="group" aria-label="Deleted records of Damaged">
          <table class="items" id="archive-damages-table" hidden>
            <thead><tr><th scope="col">ID</th><th scope="col">Serial number</th><th scope="col">Item name</th><th scope="col">Quantity</th><th scope="col">Remarks</th><th scope="col">Checked date</th><th scope="col">Deleted by</th><th scope="col">Date deleted</th>${CAN_RESTORE ? '<th scope="col">Actions</th>' : ''}</tr></thead>
            <tbody id="archive-damages"></tbody>
          </table>
          <p class="empty" id="archive-damages-empty">Loading the archive…</p>
        </div>
      </div>
      <div class="part" role="tabpanel" id="archive-return-items" aria-labelledby="archive-tab-return-items" hidden>
        <div class="bar"><input type="search" id="archive-returns-find" placeholder="Search deleted records" aria-label="Search deleted records of Returned" autocomplete="off"></div>
        <p class="message" id="archive-returns-message" role="status"></p>
        <div class="scroll" tabindex="0" role="group" aria-label="Deleted records of Returned">
          <table class="items" id="archive-returns-table" hidden>
            <thead><tr><th scope="col">ID</th><th scope="col">Serial number</th><th scope="col">Item name</th><th scope="col">Quantity</th><th scope="col">Name of borrower</th><th scope="col">Returned date</th><th scope="col">Deleted by</th><th scope="col">Date deleted</th>${CAN_RESTORE ? '<th scope="col">Actions</th>' : ''}</tr></thead>
            <tbody id="archive-returns"></tbody>
          </table>
          <p class="empty" id="archive-returns-empty">Loading the archive…</p>
        </div>
      </div>
      <div class="part" role="tabpanel" id="archive-request-items" aria-labelledby="archive-tab-request-items" hidden>
        <div class="bar"><input type="search" id="archive-requests-find" placeholder="Search deleted records" aria-label="Search deleted records of Requested" autocomplete="off"></div>
        <p class="message" id="archive-requests-message" role="status"></p>
        <div class="scroll" tabindex="0" role="group" aria-label="Deleted records of Requested">
          <table class="items" id="archive-requests-table" hidden>
            <thead><tr><th scope="col">ID</th><th scope="col">Item name</th><th scope="col">Quantity</th><th scope="col">Requestor</th><th scope="col">Return date</th><th scope="col">Status</th><th scope="col">Deleted by</th><th scope="col">Date deleted</th>${CAN_RESTORE ? '<th scope="col">Actions</th>' : ''}</tr></thead>
            <tbody id="archive-requests"></tbody>
          </table>
          <p class="empty" id="archive-requests-empty">Loading the archive…</p>
        </div>
      </div>
      ${RECORD_PAGES.filter(page => page.soon)
        .map(
          page =>
            `<div class="part" role="tabpanel" id="archive-${page.id}" aria-labelledby="archive-tab-${page.id}" hidden><p class="empty">Nothing here yet. Records deleted from ${page.name} will be kept here once that page is ready.</p></div>`
        )
        .join('')}`
          }
        ]
      : [])
  ],
  help: [
    {
      id: 'start',
      name: 'Getting Started',
      html: `
      <div class="scroll guide" tabindex="0" role="group" aria-label="Getting Started">
        <h2>From registering to signing in</h2>
        <ol>
          <li><h3>Register</h3><p>On the login page, press Create an account and fill in your details. The system makes your username, so write it down.</p></li>
          <li><h3>Confirm your email</h3><p>Type the code that was sent to your email. It works for one hour.</p></li>
          <li><h3>Wait for approval</h3><p>${ROLE.approval}</p></li>
          <li><h3>Sign in</h3><p>Use your username and password. The dashboard for your access opens.</p></li>
        </ol>
      </div>`
    },
    {
      id: 'menus',
      name: 'Menus',
      html: `
      <div class="scroll guide" tabindex="0" role="group" aria-label="Menus">
        <h2>What each menu is for</h2>
        <ul>
          ${PAGES.map(page => helpItem(page.icon, `<a href="#${page.id}">${page.name}</a>${page.soon ? '<span class="soon">Coming soon</span>' : ''}`, page.about)).join('')}
          ${helpItem(SETTINGS_ICON, '<a href="#settings">Settings</a>', ROLE.settings)}
          ${helpItem(HELP_ICON, 'Help', 'This page.')}
          ${helpItem(LOGOUT_ICON, 'Logout', 'Signs you out. It asks first, so a wrong click does no harm. Always log out on a shared computer.')}
        </ul>
        <p>The menu takes up too much room? On a computer, press the round arrow on its edge to show only the icons.</p>
      </div>`
    },
    {
      id: 'items',
      name: 'Items',
      html: `
      <div class="scroll guide" tabindex="0" role="group" aria-label="Items">
        <h2>Using the dashboard</h2>
        <div class="topics">
          ${
            CAN_EDIT
              ? `<div><h3>What needs action</h3><p>The four numbers at the top of the <a href="#dashboard">Dashboard</a> are lists. Press one to open it. Press See all beside a list to open all of it. The search box there then says what is shown, and emptying it shows everything again.</p></div>
          <div><h3>Due soon and low stock</h3><p>Due soon is from today up to the next 7 days. Low stock is 5 or fewer left.</p></div>
          <div><h3>The last 6 months</h3><p>Borrowed and returned counts the items given out and brought back each month. Most requested counts the requests, also the declined ones.</p></div>`
              : `<div><h3>Your numbers</h3><p>The <a href="#dashboard">Dashboard</a> shows only what is yours. To return counts what you still have, and Overdue counts what is past its return date.</p></div>
          <div><h3>How far a request is</h3><p>One stripe means sent, two mean approved and ready for pickup, and three mean you have the item.</p></div>
          <div><h3>Something you borrowed is missing</h3><p>My borrowed items shows what you requested with your own account. What was issued to you in person is not in it, but you still have to return it.</p></div>`
          }
          <div><h3>Light or dark mode</h3><p>Open <a href="#settings">Settings</a> and press Light mode or Dark mode beside the title. This computer remembers it for every page.${CAN_EDIT ? ' The PDFs you export stay white.' : ''}</p></div>
        </div>
        <h2 class="next">Using Supplies</h2>
        <div class="topics">
          ${
            CAN_EDIT
              ? `<div><h3>Store an item</h3><p>Open <a href="#inventory">Supplies</a> and press Store an item. The ID, your name and the date are added for you. Every field is required, and a serial number can only be used once.</p></div>
          <div><h3>Delete an item</h3><p>Press the trash can beside the item. It moves to the Archive in <a href="#settings">Settings</a>. ${CAN_RESTORE ? 'Press Restore there to put it back.' : 'Only the Super admin can put it back.'}</p></div>
          <div><h3>Correct a mistake</h3><p>Press the pencil beside the item. If you change the quantity, the current stock changes with it.</p></div>`
              : '<div><h3>Find an item</h3><p>Open <a href="#inventory">Supplies</a> and type its ID, serial number, name, category or the personnel name in the search box. Part of a word is enough.</p></div>'
          }
          <div><h3>Quantity and current stock</h3><p>Quantity is how many were stored. Current stock is how many are left after taking off what is still borrowed and what is damaged.</p></div>
        </div>
        <h2 class="next">Using the issuance</h2>
        <div class="topics">
          ${
            CAN_EDIT
              ? `<div><h3>Issue an item</h3><p>Open <a href="#issuance">Issuance</a> and press Issue an item. Type the serial number, and the item name and unit are filled in. The ID, your name and the dates are added for you.</p></div>
          <div><h3>You only know the name</h3><p>Type the item name, or part of it. When only one item matches, it is filled in. When more match, a short list opens, so pick the right one from the list.</p></div>
          <div><h3>In person or Online</h3><p>Choose Online for a request that was approved, and pick who asked for it. Their name is filled in as the borrower. The list has only approved requests that are not issued yet. Choose In person for someone who borrows at the station, and type their details. It is stored in <a href="#request-items">Requested</a> too, marked In person. Deleting one of the two deletes the other.</p></div>
          <div><h3>Reminder emails</h3><p>From the return date on, the borrower gets a reminder every morning at 8:00 until everything is returned. Then they get a thank-you email. To give more time, press Extend under the name of the borrower.</p></div>
          <div><h3>How many you can issue</h3><p>The number in stock shows beside Quantity. You can't issue more than that.</p></div>
          <div><h3>See what is returned</h3><p>Status says Issued until the item is stored in <a href="#return-items">Returned</a>, then Returned. Partly returned means some are still borrowed. Overdue means the due date has passed.</p></div>
          <div><h3>Correct or delete a record</h3><p>Press the pencil or the trash can beside it. Deleted records move to the Archive in <a href="#settings">Settings</a>. ${CAN_RESTORE ? 'Press Restore there to put one back.' : 'Only the Super admin can put them back.'}</p></div>`
              : '<div><h3>Find a record</h3><p>Open <a href="#issuance">Issuance</a> and type an ID, serial number, item name, borrower or personnel name in the search box. Part of a word is enough.</p></div>'
          }
          <div><h3>What happens to the stock</h3><p>What is issued is taken off the item's current stock in <a href="#inventory">Supplies</a> right away.${CAN_EDIT ? ' Deleting the record puts it back.' : ''}</p></div>
        </div>
        <h2 class="next">Using the damaged items</h2>
        <div class="topics">
          ${
            CAN_EDIT
              ? `<div><h3>Store a damaged item</h3><p>Open <a href="#damaged-items">Damaged</a> and press Store a damaged item. Type the serial number or the item name, and the rest of the item is filled in. Then enter how many are damaged and what is wrong.</p></div>
          <div><h3>Correct or delete a record</h3><p>Press the pencil or the trash can beside it. Deleting the record puts its quantity back in the stock. ${CAN_RESTORE ? 'Press Restore in the Archive to bring the record back.' : 'Only the Super admin can restore it.'}</p></div>`
              : '<div><h3>Find a damaged item</h3><p>Open <a href="#damaged-items">Damaged</a> and type an ID, serial number, item name, category, remark or name in the search box.</p></div>'
          }
          <div><h3>What happens to the stock</h3><p>Damaged items are taken off the item's current stock in <a href="#inventory">Supplies</a> right away.</p></div>
        </div>
        <h2 class="next">Using the returned items</h2>
        <div class="topics">
          ${
            CAN_EDIT
              ? `<div><h3>Return an item</h3><p>Open <a href="#return-items">Returned</a> and press Return an item. Press Borrowed item and pick what came back, and the rest is filled in. Only items issued in Issuance that are not returned yet are listed. Your name is added as the receiver.</p></div>
          <div><h3>Many people borrowed it</h3><p>Each borrower has their own line in the list, with how many they still have and when it is due. The soonest due date is at the top.</p></div>
          <div><h3>Only some came back</h3><p>Enter how many came back today. The rest stays borrowed, and you can return it later.</p></div>
          <div><h3>Correct or delete a record</h3><p>Press the pencil or the trash can beside it. Deleting the record means the item is still borrowed, so it leaves the stock again. ${CAN_RESTORE ? 'Press Restore in the Archive to bring the record back.' : 'Only the Super admin can restore it.'}</p></div>`
              : '<div><h3>Find a returned item</h3><p>Open <a href="#return-items">Returned</a> and type an ID, serial number, item name or a person\'s name in the search box.</p></div>'
          }
          <div><h3>What happens to the stock</h3><p>What comes back is added to the item's current stock in <a href="#inventory">Supplies</a> right away.</p></div>
        </div>
        ${
          CAN_EDIT
            ? `<h2 class="next">Using the requested items</h2>
        <div class="topics">
          <div><h3>Request an item</h3><p>Open <a href="#request-items">Requested</a> and press Request an item. First enter who is asking, then press Next and enter what they need. Any item can be requested, also one that is not in Supplies. The requestor gets a copy by email.</p></div>
          <div><h3>People without an account</h3><p>On the sign-in page they press Request an item without an account. They fill in the same details and enter a code from their email, then the request appears here, marked No account. Approve or decline it as usual.</p></div>
          <div><h3>Approve or decline</h3><p>New requests are at the top of the list. Approve emails the requestor that the item is ready for pickup. Decline sends no email. Neither one changes the stock.</p></div>
          <div><h3>Give the item</h3><p>When the requestor picks it up, issue the item in <a href="#issuance">Issuance</a> and choose their request there. That takes it off the current stock, and the request changes from Approved to Issued.</p></div>
          <div><h3>Give more time</h3><p>Press Extend under the return date of an approved request and choose the new date. The reminder emails wait until then. It works until everything is returned, and also in <a href="#issuance">Issuance</a>.</p></div>
          <div><h3>Correct or delete a request</h3><p>Press the pencil while it is still waiting. The trash can deletes it. ${CAN_RESTORE ? 'Press Restore in the Archive to bring it back.' : 'Only the Super admin can restore it.'}</p></div>
        </div>
        <h2 class="next">Slips and reports</h2>
        <div class="topics">
          <div><h3>Export a slip</h3><p>Press the sheet with the arrow beside a record in <a href="#inventory">Supplies</a>, <a href="#issuance">Issuance</a>, <a href="#damaged-items">Damaged</a>, <a href="#return-items">Returned</a> or <a href="#request-items">Requested</a>, or Export right after you store one. A PDF is downloaded, with two copies on one page and lines to sign on.</p></div>
          <div><h3>Export all</h3><p>Press Export all in <a href="#inventory">Supplies</a>, <a href="#issuance">Issuance</a>, <a href="#damaged-items">Damaged</a>, <a href="#return-items">Returned</a> or <a href="#request-items">Requested</a> and choose the dates. Everything from the first date up to the last one is downloaded as one PDF. It starts with all dates.</p></div>
          <div><h3>Export the report of a month</h3><p>Open <a href="#reports">Reports</a>, choose the month and press Export. The report is downloaded as a PDF. This month's report shows what happened so far.</p></div>
          <div><h3>Find the PDF</h3><p>It is in the Downloads folder of your computer, named after what you exported. It is made for A4 paper.</p></div>
          <div><h3>What is in the report</h3><p>What was stored, issued, returned and damaged, what was still borrowed, and the supplies. Deleted records are left out. If a record is corrected later, the report shows the correction.</p></div>
        </div>`
            : `<h2 class="next">Requesting an item</h2>
        <div class="topics">
          <div><h3>Send a request</h3><p>Open <a href="#request-items">Requested</a> and press Request an item. Enter what you need. Your name, email address and contact number come from your account. If your account has no contact number yet, you are asked for it once. Any item can be requested, also one that is not in Supplies.</p></div>
          <div><h3>After you send it</h3><p>You get a copy by email, with the ID of your request. When it is approved, another email says it is ready for pickup.</p></div>
          <div><h3>Follow your requests</h3><p>Status says Waiting, then Approved or Declined, and Issued once you have the item. The list has only the requests you sent. Nobody with User access can see the requests of someone else.</p></div>
          <div><h3>Something is wrong in it</h3><p>Tell an Admin the ID of your request. They can correct it while it is still waiting.</p></div>
          <div><h3>How many you can send</h3><p>Each request is for one kind of item. You can send 20 in 24 hours.</p></div>
        </div>`
        }
      </div>`
    },
    ...(ROLE.access
      ? [
          {
            id: 'access',
            name: 'Your Access',
            html: `
      <div class="scroll guide" tabindex="0" role="group" aria-label="Your Access">
        <h2>What you can do</h2>
        <p>${ROLE.access}</p>
        <div class="topics">
          <div><h3>Your own account</h3><p>You can change your name, position, contact number, email address and password in <a href="#settings">Settings</a>, under Profile.</p></div>
          <div><h3>Your username</h3><p>The system made it from the name you registered with. It stays the same, also when you change your name.</p></div>
          <div><h3>You need different access</h3><p>Ask the Super admin. The change shows the next time you sign in.</p></div>
        </div>
      </div>`
          }
        ]
      : []),
    {
      id: 'signin',
      name: 'Passwords',
      html: `
      <div class="scroll guide" tabindex="0" role="group" aria-label="Passwords">
        <h2>Passwords and signing in</h2>
        <div class="topics">
          <div><h3>You forgot your password</h3><p>Press Forgot password on the login page. A 6-digit code is sent to your email, then you can choose a new password.</p></div>
          <div><h3>Your account is locked</h3><p>After five wrong passwords, you have to wait 15 minutes before you can sign in from the same internet connection. Wait, or set a new password with Forgot password.</p></div>
          <div><h3>You want a new password</h3><p>Open <a href="#settings">Settings</a>, then Profile, and press Change password. Use at least 10 characters, with a capital letter, a small letter, a number and a symbol. Your other devices are signed out.</p></div>
          <div><h3>You have a new email address</h3><p>Open <a href="#settings">Settings</a>, then Profile, and press Change email. A code is sent to the new address. Your old email stays until you enter that code.</p></div>
          <div><h3>You share the computer</h3><p>Always press Logout when you are done. Closing the tab also signs you out, and so do ${IDLE_MINUTES} minutes without using the website.</p></div>
        </div>
      </div>`
    }
  ]
};
// The list of positions in the box that edits an account, which only the Super admin has.
if ($('position')) $('position').append(...POSITIONS.map(name => make('option', { textContent: name })));
// The Super admin's own tabs. data-after says which tab each one follows.
document.querySelectorAll('template[data-tabs]').forEach(({ dataset, innerHTML }) => {
  const list = TABS[dataset.tabs];
  list.splice(list.findIndex(tab => tab.id === dataset.after) + 1, 0, {
    id: dataset.id,
    name: dataset.name,
    count: 'count' in dataset,
    html: innerHTML
  });
});

function tabbedBox(group, label) {
  const list = TABS[group],
    tabId = group === 'help' ? 'help-tab-' : 'tab-',
    panelId = group === 'help' ? 'help-' : 'panel-';
  return `
    <div class="box tools">
      <div class="tabs" id="${group}-tabs" role="tablist" aria-label="${label}">
        <span class="tab-pill" aria-hidden="true"></span>
        ${list.map((tab, i) => `<button type="button" role="tab" id="${tabId}${tab.id}" aria-controls="${panelId}${tab.id}" aria-selected="${!i}"${i ? ' tabindex="-1"' : ''}>${tab.name}${tab.count ? '<span class="count" id="tab-count"></span>' : ''}</button>`).join('')}
      </div>
      ${list.map((tab, i) => `<div class="panel" role="tabpanel" id="${panelId}${tab.id}" aria-labelledby="${tabId}${tab.id}"${i ? ' hidden' : ''}>${tab.html}</div>`).join('')}
    </div>`;
}

document.querySelector('.frame').innerHTML = `
  <div class="dash" hidden>
    <div class="side">
      <div class="brand">
        <img src="assets/img/seal.svg" alt="Bureau of Fire Protection seal" width="44" height="44">
        <img src="assets/img/badge.svg" alt="Tanay Fire Station badge" width="36" height="44">
        <p><b>BFP Logistics</b>Inventory System</p>
      </div>
      <button type="button" class="open-menu" id="open-menu" aria-expanded="false" aria-controls="menu">Menu</button>
      <button type="button" class="fold" id="fold" aria-label="Minimize menu" aria-expanded="true" aria-controls="menu">${icon('<path d="M14.500 6l-6 6 6 6"/>')}</button>
      <nav id="menu" aria-label="Main menu">
        <ul>
          <li class="pill" aria-hidden="true"></li>
          ${PAGES.map((page, i) => `<li>${menuItem(page, !i)}</li>`).join('')}
          <li class="apart">${menuItem({ id: 'settings', name: 'Settings', icon: SETTINGS_ICON, count: document.body.dataset.access === 'superadmin' })}</li>
          <li>${menuItem({ id: 'help', name: 'Help', icon: HELP_ICON })}</li>
        </ul>
        <div class="last"><button type="button" id="sign-out">${icon(LOGOUT_ICON)}<span class="name">Logout</span></button></div>
      </nav>
    </div>
    <div class="tip" id="tip" aria-hidden="true"></div>
    <div class="shade" id="shade"></div>

    <main id="main">
      <div class="account">${icon('<circle cx="12" cy="8" r="4"/><path d="M4.500 20.500c.6-4 3.600-6 7.500-6s6.900 2 7.500 6"/>')}<p><b id="who"></b>${ROLE.name}</p></div>

      <section class="view" id="view-dashboard">
        <header><h1>Dashboard</h1><p id="greeting"></p></header>
        <!-- js/home.js fills this. -->
        <div class="home" id="home"><p class="empty">Loading the dashboard…</p></div>
      </section>
      <section class="view" id="view-inventory" hidden>
        <header><h1>Supplies</h1></header>
        <div class="box tools stock"><div class="panel">
          <div class="bar">
            <input type="search" id="items-find" placeholder="Search ID, serial number, item, category or personnel" aria-label="Search by ID, serial number, item name, category or personnel name" autocomplete="off">
            ${CAN_EDIT ? '<div class="buttons"><button type="button" class="quiet" id="items-export" disabled>Export all</button><button type="button" class="go" id="store-open" disabled>Store an item</button></div>' : ''}
          </div>
          <p class="message" id="items-message" role="status"></p>
          <div class="scroll" tabindex="0" role="group" aria-label="Items">
            <table class="items" id="items-table" hidden>
              <thead><tr><th scope="col">ID</th><th scope="col">Serial number</th><th scope="col">Item name</th><th scope="col">Quantity</th><th scope="col">Unit</th><th scope="col">Category</th><th scope="col">Supplies personnel</th><th scope="col">Supplies date</th><th scope="col">Current stock</th>${CAN_EDIT ? '<th scope="col">Actions</th>' : ''}</tr></thead>
              <tbody id="items"></tbody>
            </table>
            <p class="empty" id="items-empty">Loading items…</p>
            <button type="button" class="quiet" id="items-more" hidden>Show more items</button>
          </div>
        </div></div>
      </section>
      <section class="view" id="view-issuance" hidden>
        <header><h1>Issuance</h1></header>
        <div class="box tools stock"><div class="panel">
          <div class="bar">
            <input type="search" id="issues-find" placeholder="Search ID, serial number, item, borrower or personnel" aria-label="Search by ID, serial number, item name, name of borrower, personnel name or status" autocomplete="off">
            ${CAN_EDIT ? '<div class="buttons"><button type="button" class="quiet" id="issues-export" disabled>Export all</button><button type="button" class="go" id="issue-open" disabled>Issue an item</button></div>' : ''}
          </div>
          <p class="message" id="issues-message" role="status"></p>
          <div class="scroll" tabindex="0" role="group" aria-label="Issued items">
            <table class="items" id="issues-table" hidden>
              <thead><tr><th scope="col">ID</th><th scope="col">Serial number</th><th scope="col">Item name</th><th scope="col">Quantity</th><th scope="col">Unit</th><th scope="col">Name of borrower</th>${CAN_EDIT ? '<th scope="col">Due date</th>' : ''}<th scope="col">Borrowed date</th><th scope="col">Issuance personnel</th><th scope="col">Issued date</th><th scope="col">Status</th>${CAN_EDIT ? '<th scope="col">Actions</th>' : ''}</tr></thead>
              <tbody id="issues"></tbody>
            </table>
            <p class="empty" id="issues-empty">Loading issued items…</p>
            <button type="button" class="quiet" id="issues-more" hidden>Show more issued items</button>
          </div>
        </div></div>
      </section>
      <section class="view" id="view-damaged-items" hidden>
        <header><h1>Damaged</h1></header>
        <div class="box tools stock"><div class="panel">
          <div class="bar">
            <input type="search" id="damages-find" placeholder="Search ID, serial number, item, remarks or name" aria-label="Search by ID, serial number, item name, category, remarks or who checked it" autocomplete="off">
            ${CAN_EDIT ? '<div class="buttons"><button type="button" class="quiet" id="damages-export" disabled>Export all</button><button type="button" class="go" id="damage-open" disabled>Store a damaged item</button></div>' : ''}
          </div>
          <p class="message" id="damages-message" role="status"></p>
          <div class="scroll" tabindex="0" role="group" aria-label="Damaged items">
            <table class="items" id="damages-table" hidden>
              <thead><tr><th scope="col">ID</th><th scope="col">Serial number</th><th scope="col">Item name</th><th scope="col">Quantity</th><th scope="col">Unit</th><th scope="col">Category</th><th scope="col">Remarks</th><th scope="col">Checked by</th><th scope="col">Checked date</th>${CAN_EDIT ? '<th scope="col">Actions</th>' : ''}</tr></thead>
              <tbody id="damages"></tbody>
            </table>
            <p class="empty" id="damages-empty">Loading damaged items…</p>
            <button type="button" class="quiet" id="damages-more" hidden>Show more damaged items</button>
          </div>
        </div></div>
      </section>
      <section class="view" id="view-return-items" hidden>
        <header><h1>Returned</h1></header>
        <div class="box tools stock"><div class="panel">
          <div class="bar">
            <input type="search" id="returns-find" placeholder="Search ID, serial number, item or name" aria-label="Search by ID, serial number, item name, or the name of the borrower, receiver or returner" autocomplete="off">
            ${CAN_EDIT ? '<div class="buttons"><button type="button" class="quiet" id="returns-export" disabled>Export all</button><button type="button" class="go" id="return-open" disabled>Return an item</button></div>' : ''}
          </div>
          <p class="message" id="returns-message" role="status"></p>
          <div class="scroll" tabindex="0" role="group" aria-label="Returned items">
            <table class="items" id="returns-table" hidden>
              <thead><tr><th scope="col">ID</th><th scope="col">Serial number</th><th scope="col">Item name</th><th scope="col">Quantity</th><th scope="col">Unit</th><th scope="col">Name of borrower</th><th scope="col">Name of receiver</th><th scope="col">Name of returner</th><th scope="col">Returned date</th>${CAN_EDIT ? '<th scope="col">Actions</th>' : ''}</tr></thead>
              <tbody id="returns"></tbody>
            </table>
            <p class="empty" id="returns-empty">Loading returned items…</p>
            <button type="button" class="quiet" id="returns-more" hidden>Show more returned items</button>
          </div>
        </div></div>
      </section>
      ${
        CAN_EDIT
          ? `<section class="view" id="view-request-items" hidden>
        <header><h1>Requested</h1></header>
        <div class="box tools stock"><div class="panel">
          <div class="bar">
            <input type="search" id="requests-find" placeholder="Search ID, item, requestor, purpose or contact" aria-label="Search by ID, item name, requestor, purpose, contact number, email address or status" autocomplete="off">
            <div class="buttons"><button type="button" class="quiet" id="requests-export" disabled>Export all</button><button type="button" class="go" id="request-open">Request an item</button></div>
          </div>
          <p class="message" id="requests-message" role="status"></p>
          <div class="scroll" tabindex="0" role="group" aria-label="Requested items">
            <table class="items" id="requests-table" hidden>
              <thead><tr><th scope="col">ID</th><th scope="col">Item name</th><th scope="col">Quantity</th><th scope="col">Unit</th><th scope="col">Requestor</th><th scope="col">Purpose</th><th scope="col">Return date</th><th scope="col">Contact number</th><th scope="col">Email address</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
              <tbody id="requests"></tbody>
            </table>
            <p class="empty" id="requests-empty">Loading requests…</p>
            <button type="button" class="quiet" id="requests-more" hidden>Show more requests</button>
          </div>
        </div></div>
      </section>`
          : `<section class="view" id="view-request-items" hidden>
        <header><h1>Requested</h1></header>
        <!-- Users see the button and only the requests they sent. Without any, the button is in the center. -->
        <div class="box tools stock"><div class="panel first loading" id="requests-panel">
          <div class="bar"><div class="buttons"><button type="button" class="go" id="request-open">Request an item</button></div></div>
          <p class="message" id="requests-message" role="status"></p>
          <div class="scroll" tabindex="0" role="group" aria-label="Your requests">
            <table class="items" id="requests-table" hidden>
              <thead><tr><th scope="col">ID</th><th scope="col">Item name</th><th scope="col">Quantity</th><th scope="col">Unit</th><th scope="col">Purpose</th><th scope="col">Requested date</th><th scope="col">Return date</th><th scope="col">Status</th></tr></thead>
              <tbody id="requests"></tbody>
            </table>
            <p class="empty" id="requests-empty">Loading your requests…</p>
            <button type="button" class="quiet" id="requests-more" hidden>Show more requests</button>
          </div>
        </div></div>
      </section>`
      }
      ${
        CAN_EDIT
          ? `<section class="view" id="view-reports" hidden>
        <header><h1>Reports</h1></header>
        <!-- js/reports.js fills this. -->
        <div class="box tools stock"><div class="panel">
          <div class="bar">
            <label for="report-month">Month</label><select id="report-month" disabled></select>
            <label class="tick"><input type="checkbox" id="report-items" checked disabled>Include the supplies list</label>
            <div class="buttons"><button type="button" class="go" id="report-export" disabled>Export</button></div>
          </div>
          <p class="message" id="report-message" role="status"></p>
          <div class="scroll" id="report-scroll" tabindex="0" role="group" aria-label="The report">
            <article class="paper report" id="report" hidden></article>
            <p class="empty" id="report-empty">Loading the report…</p>
          </div>
        </div></div>
      </section>`
          : ''
      }
      ${PAGES.slice(1)
        .filter(page => page.soon)
        .map(
          page => `
      <section class="view" id="view-${page.id}" hidden>
        <header><h1>${page.name}</h1></header>
        <div class="box blank"><h2>This page isn't ready yet</h2><p>It will hold ${page.about[0].toLowerCase() + page.about.slice(1)}</p></div>
      </section>`
        )
        .join('')}
      <section class="view" id="view-settings" hidden>
        <header><h1>Settings</h1>
          <!-- js/theme.js makes these work, on every page. -->
          <fieldset class="mode">
            <legend class="unseen">Colors of the website</legend>
            <label><input type="radio" name="mode" value="light" class="unseen">${icon('<circle cx="12" cy="12" r="4.200"/><path d="M12 2.800v2M12 19.200v2M2.800 12h2M19.200 12h2M5.500 5.500l1.400 1.400M17.100 17.100l1.400 1.400M5.500 18.500l1.400-1.400M17.100 6.900l1.400-1.400"/>')}<span>Light<i> mode</i></span></label>
            <label><input type="radio" name="mode" value="dark" class="unseen">${icon('<path d="M20 14.300A8.300 8.300 0 0 1 9.700 4a8.300 8.300 0 1 0 10.300 10.300z"/>')}<span>Dark<i> mode</i></span></label>
          </fieldset>
        </header>${tabbedBox('settings', 'Settings')}
      </section>
      <section class="view" id="view-help" hidden>
        <header><h1>Help</h1></header>${tabbedBox('help', 'Help')}
      </section>
    </main>
  </div>`;
