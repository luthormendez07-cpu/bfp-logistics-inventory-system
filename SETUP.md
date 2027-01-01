# BFP Logistics Inventory System

Sign in and registration, built with HTML, CSS and JavaScript. Supabase (PostgreSQL) is the database.

## Set up Supabase

1. Create a project at https://supabase.com/dashboard.
2. Open **SQL Editor**, paste everything in `supabase/setup.sql`, and press **Run**.
   Then do the same with `supabase/settings.sql`, and after that with `supabase/approval.sql`, `supabase/approval-email.sql`, `supabase/inventory.sql`, `supabase/archive.sql`, `supabase/issuance.sql`, `supabase/issuance-edit.sql`, `supabase/damaged.sql`, `supabase/returns.sql`, `supabase/requests.sql`, `supabase/requests-only.sql`, `supabase/names-and-copies.sql`, `supabase/profile.sql`, `supabase/reminders.sql` (put your own project address in it, where it says `functions/v1/requests`), `supabase/issue-for-requests.sql`, `supabase/in-person-requests.sql`, `supabase/user-requests.sql`, `supabase/no-account-requests.sql`, `supabase/account-details.sql`, `supabase/security.sql`, `supabase/contact-number.sql` `supabase/backups.sql` and after it `supabase/backup-switch.sql` (put your own project address in both, where they say `functions/v1/backup`), and `supabase/supplies-name.sql`.
3. Open **Authentication**, find the **Email** provider under the sign-in providers, turn off **Confirm email**, and save.
   Supabase's built-in email service only sends to members of your Supabase organization, about 2 emails an hour, so staff could not confirm their accounts.
4. Press **Connect** at the top of the project. Copy the project URL and the publishable key into `js/config.js`.

## Set up the password reset emails

"Forgot password" needs an email service. A Gmail account used only for this system is enough.

1. In that Google account, turn on 2-Step Verification, then create an app password at https://myaccount.google.com/apppasswords.
2. In Supabase, open **Authentication > Emails > SMTP Settings** and turn on **Enable custom SMTP**.
   Sender email and username: the Gmail address. Sender name: `BFP Logistics`. Host: `smtp.gmail.com`. Port: `465`. Password: the app password.
3. In **Authentication > Emails > Templates**, open **Reset password**. Set the subject to `Your BFP Logistics code` and replace the message with everything in `supabase/email-reset-password.html`.

Type the app password only in Supabase. Never put it in these files.

## Email people when they are approved

1. Set up the password reset emails first (above).
2. In **Authentication > Emails > Templates**, open **Magic link**. Replace the subject with `{{ if .Data.approved }}Your BFP Logistics account is approved{{ else }}BFP Logistics{{ end }}` and the message with everything in `supabase/email-approved.html`.

Supabase has no template for approvals, so this uses the Magic link one, which this website does not need for anything else.

## Email people about their request

A requestor may have no account here, so Supabase's own emails can't reach them. A small program on Supabase's server, `requests`, sends them a copy when a request is stored, and the news when it is approved, through the same Gmail account.

1. In Supabase, open **Edge Functions > Secrets** and add two secrets:
   `MAIL_USER`: the Gmail address. `MAIL_PASSWORD`: its app password, the same kind as in SMTP Settings.
2. Only for a new Supabase project: make a function named `requests`, paste in `supabase/functions/requests/index.ts`, turn off **Verify JWT** (the program checks the person itself), and deploy it.

Without the secrets, storing and approving still work, and the page says that the email was not sent.

## Automatic backups

Every night at 10:00 PM Philippine time, Supabase emails a copy of the data from the station's Gmail to that same Gmail. It uses the secrets `MAIL_USER` and `MAIL_PASSWORD` above.

Only for a new Supabase project: make a function named `backup` with the two files in `supabase/functions/backup`, turn off **Verify JWT** (it needs a key the database makes for each night), deploy it, and run `supabase/backups.sql`.

- Each email has an Excel file to read and a `.sql` file to restore from. They hold names, contact numbers and email addresses, so don't forward them. Passwords and codes are never in them.
- When an email fails, it is tried again every 10 minutes until 10:50 PM, and the activity log says so. **Settings > Backup Data** shows when the last one was sent, in red when that is more than 26 hours ago.
- The switch in **Settings > Backup Data** turns it on or off (`set_automatic_backup()` in `supabase/backup-switch.sql`, only for the Super admin). Off means that nothing is emailed, nothing is shown as late, and backups are made by hand with **Download backup**. The activity log says who changed it.
- The time is in UTC in `supabase/backups.sql` (`14` is 10:00 PM here).
- The free plan pauses a project after about a week with little use, and then there are no backups either. The nightly backup is some use, but not a promise. Supabase emails a warning about a week before. Opening the project in Supabase prevents it.
- `private.backup_copy()` takes every table in the `public` schema by itself. Name a new table in the `private` schema there, or it is not in the backup.

### Put a backup back

This is for when the database is lost. It works only in a new, empty project, so it can never overwrite the one in use.

1. Make a new Supabase project and set it up with this file, but don't register anyone.
2. Run `supabase/restore.sql` in the SQL Editor.
3. Open the `.sql` file from the newest backup email, paste all of it in the SQL Editor, and press **Run**. It says how many accounts and records are back.
4. Put the new project URL and publishable key in `js/config.js`.
5. Everyone sets a new password with **Forgot password**, the Super admin too.

## The emailed codes

The pages have six boxes for a code, so Supabase must send 6 digits. If codes ever have more, set **Email OTP length** back to `6` in the **Email** provider under **Authentication**.

A code is checked by itself when its sixth digit is typed or pasted. A wrong code turns the boxes red and shakes them. On the forgot password page a right code turns green, then the new password is next.

## Confirm email

New accounts can be asked for a code sent to their email, so nobody can register with someone else's address.

1. Set up the password reset emails first (above).
2. In **Authentication > Emails > Templates**, open **Confirm sign up** and replace the message with everything in `supabase/email-confirm-registration.html`.
3. In **Authentication**, open the **Email** provider, turn on **Confirm email**, and save.

An account that is not confirmed within an hour is removed, so it does not hold one of the 35 places.

## Turn on approving and changing emails

The Super admin approves people and changes a person's email, and everyone changes their own email, through a small program on Supabase's server, because that needs a secret key.
In Supabase, open **Edge Functions**, make a function named `accounts`, paste in `supabase/functions/accounts/index.ts`, turn off **Verify JWT** in its settings (the program checks the person itself), and deploy it.

## Run it in VS Code

1. Open this folder with **File > Open Folder**.
2. Install the **Live Server** extension when VS Code suggests it.
3. Right-click `login.html` and choose **Open with Live Server**.

## Make the first Super admin

Everyone who registers waits until the Super admin approves them in **Settings > Accounts**, and then gets User access. They get a username made from their name: `tfs` and their initials, with a number if that is taken. The database makes it (`private.next_username()`). The position they choose is only a record.
To change the list of positions, change it in `register.html`, `js/layout.js` (`POSITIONS`) and the `position` rule in Supabase.
The Super admin can approve or reject people, make a User an Admin and back, and edit or delete accounts, in **Settings > Accounts**. Super admin accounts can't be changed there, only by the Super admin in **Settings > Profile**, or inside Supabase.
For the first Super admin, register on the website, then put your username in `supabase/make-superadmin.sql` and run it in the SQL Editor.

## Who can do what

| | Super admin | Admin | User |
|---|---|---|---|
| Supplies | View, store, edit and delete | View, store, edit and delete | View only |
| Issuance | View, issue, edit and delete | View, issue, edit and delete | View only |
| Damaged | View, store, edit and delete | View, store, edit and delete | View only |
| Returned | View, store, edit and delete | View, store, edit and delete | View only |
| Dashboard | View and edit | View and edit | View only |
| Reports, and every export | Yes | Yes | No |
| Requested | View, store, approve, decline, edit and delete | View, store, approve, decline, edit and delete | Send requests, and view only their own |
| Settings: About, and their own Profile | Yes | Yes | Yes |
| Settings: Archive | View and restore | View only | No |
| Settings: Accounts, Activity Log, Backup Data | Yes | No | No |
| Help | Yes | Yes | Yes |

Supplies, Issuance, Damaged, Returned and Requested are ready for the Super admin and Admins, and so is the Dashboard on all three. In Requested, Users see the button Request an item and the requests they sent, without a way to change them. Requests hold contact details, so the database gives a User only their own (`requests.requested_by`), and none of them once deleted. A User's request always gets the name, email address and contact number of their own account (`supabase/contact-number.sql`), so their form asks only for the item. An account without a number is asked for it once, and a User can send 20 in 24 hours (`supabase/user-requests.sql`). When a table is made, its policies in Supabase must follow this: reading for `superadmin`, `admin` and `user`; adding and changing only for `superadmin` and `admin`. Hiding a button on the page is not enough.

## How the profile works

- In **Settings > Profile** everyone can change their own first name, middle name, surname, position, email address and password. The username and the access can't be changed there.
- `update_my_profile()` only changes the account of the person who is signed in. The change is in the activity log.
- New records get the new name. Records made earlier, and the activity log, keep the name the person had then.
- A new email needs the person's password and a 6-digit code sent to the new address. The old email stays until the code is entered. A code works for one hour, for five tries, and only the newest one counts. A person can ask for one each minute, 10 in a day, and one address gets 5 in a day at most.
- The code is sent by the `accounts` program through the station's Gmail, with the same secrets `MAIL_USER` and `MAIL_PASSWORD` as the request emails. No email template in Supabase is needed for it.
- In Supabase, keep **Secure email change** on in the **Email** provider under **Authentication**. The website doesn't use Supabase's own way to change an email, and this keeps that way closed to someone who only has an open session.

## How Supplies works

- **Quantity** is how many were stored. **Current stock** is the quantity minus everything damaged or still borrowed. The database works it out, and it can never go below zero, even when two people issue at the same time.
- Item names, borrowers and returners are stored with a capital at the start of each word (`private.item_case`, `private.name_case`). Words with their own capitals stay, such as SCBA, and so does a measure after a number, such as 50 mm.
- IDs look like INV-00001. The database numbers them, and never gives the same one twice.
- The ID, the name of the supplies personnel and the date come from the database. The personnel is whoever stored the item, and the name stays if that account is deleted.
- Every field is required. A serial number can only be used once, also when its item is in the archive.
- Editing the quantity changes the current stock with it. It can't go below what was already issued or damaged.
- **Delete** moves an item to **Settings > Archive**, with who deleted it and when. Only the Super admin can restore it. Nothing is erased, and an archived item keeps its ID and serial number.
- The categories are in the table `categories`. To rename one, run `update public.categories set name = 'NEW NAME' where name = 'OLD NAME';` in the SQL Editor. Every item follows.

## How the issuance works

- `issue_item()` saves the record and takes the quantity off the item's current stock together, or does neither. It refuses more than what is left.
- IDs look like ISS-00001. The ID, the issuance personnel, the borrowed date and the issued date come from the database.
- A record shows the item's serial number, name and unit. Correcting those in Supplies corrects them in Issuance too. Archiving an item keeps its records.
- **Online** is for an approved request (`issues.request_id`). The requestor is the borrower, and that name can't be typed. **In person** is for someone at the station: the borrower, email address, contact number, purpose and return date are typed. The database then stores the issued item and an approved request together, or neither. That request is in Requested, marked In person (`requests.in_person`). It is never in the list to issue, and it sends no copy or approval email.
- In person, the issued item and its request stay the same: editing, deleting or restoring one does it to the other. Items issued before this have no request. They can stay so, or get one with **Edit**.
- A request can be issued once. Then it leaves the list, also after the item is returned. Deleting the issued item makes its request free again.
- **Due date** has its own column, only for the Super admin and Admins, because it comes from the request. **Status** is Issued, Partly returned or Returned, from `issues.returned`, with Overdue under it once the due date has passed.
- **Edit** can change the request, the item and the quantity, and without a request the borrower too. The current stock changes with it.
- **Delete** moves a record to **Settings > Archive** and puts its quantity back in the current stock. Only the Super admin can restore it, which takes the quantity off again. That is refused when there is not enough left.

## How the damaged items work

- `store_damage()` saves the record and takes the quantity off the item's current stock together, or does neither. It refuses more than what is left.
- IDs look like DAM-00001. The ID, who checked it and the checked date come from the database.
- A record shows the item's serial number, name, unit and category. Correcting those in Supplies corrects them here too.
- **Edit**, **Delete** and restoring work the same as in Issuance, and the current stock always follows.

## How the returned items work

- A return belongs to one issued item, so only what is still borrowed can be returned, all of it or part of it. `issues.returned` counts how many came back, and the database refuses more than was issued.
- **Return an item** starts with one list of everything still borrowed, the soonest due date first, 3 at a time. The one chosen fills in the borrower and the item. Quantity and returner are typed. An item leaves the list once all of it is returned.
- `store_return()` saves the record and adds the quantity to the item's current stock together, or does neither.
- IDs look like RET-00001. The ID, the receiver (who is signed in) and the returned date come from the database.
- Correcting the item in Supplies, or the borrower in Issuance, corrects the return too.
- **Delete** moves a record to **Settings > Archive**. It counts as borrowed again, so its quantity leaves the current stock. That is refused when those were already issued again. Only the Super admin can restore it.
- An issued item with returns keeps its item, can't go below what was returned, and can't be deleted until its returns are deleted.

## How the slips and reports work

- The sheet with an arrow beside a record in Supplies, Issuance, Damaged, Returned and Requested downloads its slip as a PDF, and so does **Export** right after storing one. The website itself never prints. A slip is one A4 page with two copies, such as one for the station and one for the borrower, and a line to cut along.
- **Export all** in Supplies, Issuance, Damaged, Returned and Requested asks for two dates, and downloads every record from the first up to the last day as one PDF (`js/export-all.js`). The dates are when an item was stored, issued, checked, returned or requested. It starts with all dates.
- It is a plain layout, not an official BFP form. To change its words or fields, change `itemSlip`, `issueSlip`, `returnSlip`, `damageSlip` or `requestSlip` in `js/papers.js`.
- **Reports** makes the report of one month: what was stored, issued, returned and damaged, what was still borrowed, and the supplies at the end of the month. Months follow Philippine time. **Export** downloads it as a PDF for A4 paper (`js/pdf.js`).
- The report is worked out from the records each time, and nothing is stored. So a correction made later also shows in the report of an earlier month. Keep the PDF when the report must stay as it was. It uses the return date a request has now, also when it was extended later.
- Deleted records are left out. An item deleted in a later month is still in the reports from before that.

## How the requested items work

- A request never changes the stock, whether it is stored, approved, declined, deleted or restored. After approving it, someone issues the item in Issuance, and that takes it off the stock.
- An approved request shows as Issued once Issuance has an item for it. `requests.status` stays `approved`, so deleting the issued item shows Approved again.
- The item name is whatever the requestor typed, so it can be an item that is not in Supplies. The quantity can be more than what is in stock.
- Storing a request emails the requestor a copy. `claim_copy()` allows it once for each request, only within 10 minutes after it was stored, at most 60 in an hour for each account and 20 in a day for each address. If the email fails, the request stays stored and the page says so.
- The page and the database both write names with capitals (Juan Santos), the purpose in sentence case, and the contact number as 09xx-xxx-xxxx. Words with their own capitals stay, such as McArthur and BFP.
- IDs look like REQ-00001. The return date can't be in the past.
- Approving goes through the `requests` program: `approve_request()` marks it approved, and then the requestor gets an email. If the email fails, the approval stands and the page says so. Declining sends no email.
- **Extend** gives an approved request a later return date (`extend_return_date()`), here or in Issuance, until everything is returned. The reminder emails wait until that date. The borrower gets no email about it.
- Only a waiting request can be edited. **Delete** moves it to **Settings > Archive**. Only the Super admin can restore it.

## How people without an account request an item

- `request.html` is open to anyone. The sign-in page links to it. It stores a request and nothing else, and it can't read any record.
- They enter their details, then the 6-digit code that is emailed to them. Only the right code stores the request, marked **No account** in Requested (`requests.no_account`). It always gets the email address the code went to. After that it works the same as every other request.
- The `requests` program does it with `start_visitor_request()` and `confirm_visitor_request()`. Only that program can call them, with Supabase's secret key, which every Edge Function already has.
- A code works for one hour and for five tries. One address gets one code a minute and 5 in a day. One internet connection gets 20 in an hour and 40 in a day, and everyone together 40 in an hour and 120 in a day, so Gmail's daily limit is not used up. The numbers are in `supabase/security.sql`. The records of these codes, with the internet address, are removed after a day, when the next code is asked for.
- The codes need the secrets `MAIL_USER` and `MAIL_PASSWORD`. Without them nobody can send a request from this page.
- Other people can open the page only once the website is online.

## How the reminder and thank-you emails work

- The email address and the return date come from the request, also for what was issued in person.
- From the return date on, the requestor gets one email a day for each request, at 8:00 AM Philippine time, with what is still to return. It stops once everything is returned.
- Once everything issued for the request is returned, a thank-you email goes out at once. Correcting, deleting or restoring a return later doesn't send it again.
- Deleting the issued item or the request in the website stops its emails. Restoring it starts them again.
- `supabase/reminders.sql` has the schedule, and `supabase/in-person-requests.sql` the rules (`return-reminders` in Supabase, **Integrations**, **Cron**). It runs every 10 minutes from 8:00 to 8:50, and the later runs only send what failed before. To change the hour, change `0` in the schedule: it is in UTC, so 8:00 AM here is `0` and 7:00 AM is `23`.
- The database starts the `requests` program with a key that works for 10 minutes. Without it, nobody can start emails or read what is in them.
- The Super admin sees every email in **Settings > Activity Log**, under Reminder emails, also the ones that could not be sent.
- They need the secrets `MAIL_USER` and `MAIL_PASSWORD`, the same as the approval email.

## What each file does

- `login.html`, `js/login.js`: the sign-in page
- `index.html`: only sends people to `login.html`, because web hosts open `index.html` first
- `register.html`, `js/register.js`: the registration form, in two steps
- `forgot-password.html`, `js/forgot-password.js`: emails a code, then sets a new password
- `js/change-password.js`, `assets/change-password.css`: the Change password box on every dashboard
- `dashboard-*.html`, `js/dashboard.js`: the three dashboards, and the check that each opens only for its own access
- `js/home.js` and `assets/home.css`: the Dashboard page. It only reads records. What counts as low stock (`LOW_STOCK`, 5 or fewer) and due soon (`DUE_SOON`, 7 days) is at the top of `js/records.js`
- `js/papers.js` and `assets/papers.css`: the slips, the lists of Export all, and what every paper shares: the station at the top and the lines to sign on
- `js/pdf.js`: turns a slip or the report into a PDF and downloads it. It loads `js/vendor/jspdf.js` (jsPDF 4.2.1, MIT license) and `js/vendor/pdf-fonts.js` (the website's fonts for a PDF) at the first export
- `js/reports.js`: the Reports page. It only reads records
- `js/layout.js`: what the three dashboards share: the menu, the pages, the words of About and Help. Change it once and all three change. Remove `soon: true` there when a page is ready
- `js/logout.js`, `assets/logout.css`: the logout question and loading step on every dashboard. The sign-in page uses the same loading look
- `js/idle.js`, `assets/idle.css`: the warning and the automatic logout when nobody uses the website
- `js/menu.js`: the side menu, and minimizing it to icons
- `js/tabs.js`: the tabs of Settings and Help
- `assets/colors.css`: every color of the website, once for light and once for dark. Change a color here, nowhere else
- `js/theme.js`: Light mode and Dark mode. The choice is in **Settings**, beside the title. It stays on that computer, light is the default, and the slips and reports are always white
- `js/profile.js`, `assets/profile.css`: the Profile tab in Settings, and the box that changes the email
- `js/settings.js`: what only the Super admin has in Settings: accounts, activity log and backup. Its words are in `dashboard-superadmin.html`
- `assets/settings.css`: the look of Settings and Help
- `js/records.js`: what Supplies, Issuance, Damaged and Returned share: rows, boxes with a form, the lists under a field, and finding an item
- `js/issuance.js`, `assets/issuance.css`: the Issuance page and its box
- `js/damaged.js`: the Damaged page and its box. Its look is in `assets/issuance.css` and `assets/inventory.css`
- `js/returns.js`: the Returned page and its box
- `js/request-form.js`: the two-step box that asks for an item, for everyone
- `js/requests.js`: the Requested page of the Super admin and Admins, and approving or declining
- `request.html`, `js/no-account.js`, `assets/no-account.css`: the page where people without an account request an item
- `js/request-item.js`: the Requested page of the Users, with only their own requests
- `js/inventory.js`, `assets/inventory.css`: the Supplies page, its boxes, and the Archive in Settings
- `js/excel.js`: makes the Excel file for the backup
- `js/app.js`: code every page shares
- `assets/login.css`: the look of the sign-in, registration and password pages
- `assets/dashboard.css`: the look of the dashboards
- `supabase/`: the database scripts
- `supabase/functions/accounts/`: approves people, changes emails and sends the code for a new email, on Supabase's server
- `supabase/functions/backup/`: emails the automatic backup, on Supabase's server. Its `excel.js` is `js/excel.js` with one line at the end, so change both
- `supabase/functions/requests/`: takes the requests of people without an account, emails the requestor a copy, approves requests and emails that too, and sends the reminder and thank-you emails, on Supabase's server

## How wrong passwords are limited

- `check_sign_in()` in `supabase/security.sql` counts wrong passwords for 15 minutes: 5 for a username from one internet connection, 30 from one connection for all usernames, and 50 for a username from everywhere.
- Only the connection that guessed wrong has to wait. So nobody can keep someone else out, such as the Super admin, by typing wrong passwords for them.
- The Super admin sees it in **Settings > Activity Log**, with the internet address it came from. The counts are removed after a day.
- The internet address comes from the header `cf-connecting-ip`, which Cloudflare writes. Never use `x-forwarded-for` for a limit, because a caller can fill in any address there.

## How the automatic logout works

- After 15 minutes without the mouse, keyboard or touch, a dashboard logs itself out. One minute before that, a box counts down, with **Stay signed in** and **Log out**.
- To change the time, change `IDLE_MINUTES` at the top of `js/app.js`. The warning (`IDLE_WARNING`, in seconds) is beside it. The words on the pages follow.
- All tabs of one account in the same browser share the time (`bfp_active_…` in the browser's storage, only a time). Working in one tab keeps the others signed in, and they log out together.
- A computer that slept past the limit is logged out when it wakes, and so is a tab that the browser opens again later. The records are hidden at once.
- The page does this, not the database. It protects a computer that was left alone. Supabase can also end unused sessions on its server (**Authentication**, **Sessions**, **Inactivity timeout**), but not on the free plan.

## How the code is written

The JavaScript, the styles and the programs in `supabase/functions` are formatted with Prettier, with the rules in `.prettierrc.json`. In VS Code, the Prettier extension does it with **Format Document**.

## Before other people use it

- Never put a Supabase secret key in these files. The publishable key is safe there.
- Host the website over HTTPS, and have the host send the headers `Content-Security-Policy: frame-ancestors 'none'` and `X-Content-Type-Options: nosniff`.
- In Supabase, a password needs 10 characters with a capital letter, a small letter, a number and a symbol (**Authentication**, **Email** provider). The website asks for the same (`PASSWORD_NEEDS` in `js/app.js`), so change both together.
- Anyone who can open the website can register, up to 35 accounts, but nothing opens until the Super admin approves them. Waiting people count, the Super admin does not. The number is in `private.registration_full()` in the database.
- Turn on **Confirm email** (see above).
- Give every new table its own grants, row level security and policies. Each policy must name the access it allows, such as `user`, so people who are still `waiting` stay out. New tables start closed to the website.
