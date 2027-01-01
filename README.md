# BFP Logistics Inventory System

A website that keeps the logistics records of a fire station in one place: what is in stock, who borrowed what, what came back, what is damaged, and what people are asking for.

![The Super admin's dashboard](screenshots/3-super-admin/02-dashboard.png)

**[See every page in the screenshots folder](screenshots/README.md)**

## What it does

- **Supplies:** every item with its serial number, category and current stock. The database works out the stock, so it can't go below zero.
- **Issuance and Returned:** who borrowed an item, when it is due, and what came back, with overdue items marked.
- **Damaged:** what is broken and why, taken off the stock.
- **Requested:** people ask for an item online, with or without an account, and an Admin approves or declines it.
- **Emails:** codes, approvals, and a daily reminder from the return date until the item is back.
- **Reports:** a monthly report, slips to sign, and lists between two dates, all as PDFs.
- **Accounts:** the Super admin approves each new account. There is an activity log, an archive to restore from, and a nightly backup.
- Light and dark mode, and a layout for phones.

## Who can do what

| | Super admin | Admin | User |
|---|---|---|---|
| View the records | Yes | Yes | Yes |
| Store, issue, return, edit and delete | Yes | Yes | No |
| Request an item | Yes | Yes | Yes, and sees only their own requests |
| Approve requests, make reports | Yes | Yes | No |
| Restore deleted records | Yes | No | No |
| Accounts, activity log and backup | Yes | No | No |

The database enforces these rules with row level security. They don't depend on which buttons a page shows.

## Built with

- HTML, CSS and JavaScript, without a framework
- [Supabase](https://supabase.com): PostgreSQL, sign-in, and Edge Functions in TypeScript
- [jsPDF](https://github.com/parallax/jsPDF) for the PDFs

## Some of the screens

| | |
|---|---|
| ![Sign-in page](screenshots/1-sign-in-and-registration/01-sign-in.png) | ![List of supplies](screenshots/3-super-admin/04-supplies.png) |
| ![Form to issue an item](screenshots/3-super-admin/15-issuance-in-person-form.png) | ![Monthly report](screenshots/3-super-admin/42-reports.png) |
| ![Dashboard of a User](screenshots/5-user/01-dashboard.png) | ![Dashboard in dark mode](screenshots/6-dark-mode/01-super-admin-dashboard.png) |

## Run it yourself

It needs a Supabase project of your own. [SETUP.md](SETUP.md) has the steps, how each part works, and what each file is for.

This copy has no keys and no real records. Put your project URL and publishable key in `js/config.js`. Where the SQL files say `YOUR-PROJECT`, put your project's ID.
