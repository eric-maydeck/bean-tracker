---
title: Download or delete your account
group: how-to
covers:
  - /users/[username]/account/data
---

# Download or delete your account

Both are on [Your data](/account/data), the last entry in the Account menu.

## Download your data

Press **Download**. You get a zip with your data and images. It has no passwords or other sign-in details. Inside:

- `Beanconqueror.zip`: your latest BQ export, there once one has been kept at an import.
- `README.txt`: what each file is.
- `account.db`: your database (SQLite).
- `brews.csv`: one row per brew, for any spreadsheet.
- `coffees.csv`: one row per coffee, for any spreadsheet, with **Rating (out of 10)** and **Comment**.
- `data.json`: your coffees, brews, beans, recipes, gear, water and subscriptions as JSON.
- `images/`: your pictures.

Site ratings in these files are out of 10, whatever scale you use.

To put your coffees and corrections into the BQ app, use [Export to BQ](how-export-to-bq.md#export-everything) instead.

## Delete your account

1. [Download your data](#download-your-data) first if you want a copy.
2. Under **Delete my account**, choose how:
   - **Delete (restorable for 90 days on request):** your account is switched off and your username is held. If you ask, an admin can restore it within 90 days, with everything back, including two-factor sign-in. After 90 days it is erased.
   - **Delete now:** erases everything at once. This cannot be undone.
3. Enter your password. If you sign in only with Discord, you need to have signed in within the last 10 minutes instead: when the page says "For your security, sign in again to do this", sign out, sign back in and try again.
4. Press **Delete my account** or **Delete now**, and confirm.

You are signed out, and your pages show "This account isn't available". Deleted data can remain in backups for up to 90 days before it is erased.

The owner of the site can't delete their account here.
