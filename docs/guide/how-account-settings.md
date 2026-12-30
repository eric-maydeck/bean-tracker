---
title: Change your account settings
group: how-to
covers:
  - /users/[username]/account
  - /users/[username]/account/bean-conqueror
  - /users/[username]/account/brewing
  - /users/[username]/account/data
  - /users/[username]/account/privacy
  - /users/[username]/account/profile
  - /users/[username]/account/security
  - /users/[username]/account/time
  - /users/[username]/setup
---

# Change your account settings

Open [Account](/account) (on a phone, open **Menu**, then **Account**). The overview has a tile for each subpage below, and the menu lists them too. Selects (on Brewing and Time and dates) and adding or removing a dose or ratio save as soon as you change them, with a toast that has **Undo**. Everything else, including every switch on Privacy, waits until you press **Save**.

## First-time setup

A new account gets a six-step setup: **Sign in** (link Discord or set a password that meets the rules below), **Your name**, **Privacy**, **Basics** (time zone, date format, household size and default caffeine filter), **Import from BQ** and **Add a coffee**. Skip any step. Skipped Privacy and Basics stay open (Import from BQ and Add a coffee are optional, so skipping them finishes them); Sign in and Your name can be revisited until you finish. Each step says where to change it later: [Sign-in and security](/account/security), [Profile](/account/profile), [Privacy](/account/privacy), [Time and dates](/account/time) and [Bean Conqueror](/account/bean-conqueror). Until the open steps are done or you press **Dismiss**, the Account overview offers **Finish setting up** and lists what is still open.

## Profile

[Profile](/account/profile) is how your page is named and found.

- **Display name:** optional, up to 40 characters. It is shown instead of your username where a name appears.
- **Username:** the name in your page links (`/users/<name>`). You can change it once every 30 days. Links to your old names keep working, and nobody else can take them. BQ uploads keep working; update the username there when you can.
- **Your public page:** opens your page as visitors see it.

## Privacy

[Privacy](/account/privacy) controls who can open your page, who sees costs and who can help you. What the site stores about you, and how to clear it, is on the [Privacy page](privacy.md).

- **Public page:** switch on to let visitors open the sections you switch on below it (Coffees and backlog, Stats, Recaps, Recipes, Water, Gear, Pick for me). Off hides all of them. Signed in as you, you always see everything, and account settings are always private. Coffee names from hidden sections still show elsewhere, without links. With Gear off, the coffee pages, [Brew now](how-brew-now.md) and Pick for me don't show your gear or grind settings either. Stats, Recipes and Recaps still name gear while they are on.
- **Hide cost data:** hides prices from everyone viewing, you included. Switch it on first, then pick which of the two switches under it you want:
  - **Hide costs in backlog and subscriptions:** the cost per gram on the coffee list, the cost on a coffee page, Pick for me, subscription prices, and prices on Export to BQ.
  - **Hide costs in stats:** the stats tiles, the Spend tab, leaderboards and records by cost, insights, Recaps and gear cost.

  The edit forms still let you enter prices, so your data stays complete.
- **Let an admin help:** lets an admin open your account to help while it is on, for 1 hour, 24 hours, 7 days or Always. Saving again restarts the window. The site owner can always help, and you will see a note on the page when they do.

## Brewing

[Brewing](/account/brewing) is what Brew now offers and how stats count it.

- **Doses and Ratios:** add or remove (the x) the doses and ratios offered on [Brew now](how-brew-now.md), up to 6 of each. Until you edit the list, ratios come from your own most common ones.
- **Household size:** the number of people you share coffee with. Per-person stats divide your totals evenly by it.
- **Default caffeine filter:** used when the Stats Caffeine filter is on Default.

## Time and dates

[Time and dates](/account/time) holds the **Brewing timezone** (where the day and hour lines fall in stats), the **Display timezone** (how update and upload times are shown) and the **Date format**.

## Bean Conqueror

[Bean Conqueror](/account/bean-conqueror) is where BQ meets your account.

- **Brew data (zip):** [import your BQ brews](how-import-bq.md), and review data warnings.
- **Bean matching:** [link BQ beans to your coffees](how-link-coffees.md).
- **Flow data (automatic upload):** every account has its own upload key, so each person's BQ sends to their own account. See [Upload brew flow data from BQ](how-upload-flow.md).

## Sign-in and security

[Sign-in and security](/account/security) is where you change your password, connect Discord, set up or turn off an authenticator app, and sign out of signed-in devices (one at a time or **Sign out everywhere**). A password has to meet these rules:

- 12 or more characters
- an uppercase letter
- a lowercase letter
- a number
- a symbol (spaces count)
- not your username or name
- hard to guess (no common words or patterns)

A checklist under the field lists the rules and ticks them off as you type; "Hard to guess" is checked when you save, and if the password is refused the reason shows under that line. If your older password misses these rules, you are asked to change it the next time you sign in.

## Your data

[Your data](/account/data) is the last tile on the Account overview and the last entry in the Account menu. It lets you take a copy of everything or delete your account. Once an account is deleted, its pages show "This account isn't available".

- **Download my data:** a zip with your data and images. It has no passwords or other sign-in details. Inside:
  - `Beanconqueror.zip`: your latest BQ export, there once one has been kept at an import.
  - `README.txt`: what each file is.
  - `account.db`: your database (SQLite).
  - `brews.csv`: one row per brew, for any spreadsheet.
  - `coffees.csv`: one row per coffee, for any spreadsheet.
  - `data.json`: your coffees, brews, beans, recipes, gear, water and subscriptions as JSON.
  - `images/`: your pictures.
- **Delete my account:** enter your password (Discord-only accounts need a recent sign-in), then pick **Delete** or **Delete now**. Download first if you want a copy.
  - **Delete (restorable for 90 days on request):** your account is switched off and your username is held. If you ask, an admin can restore it within 90 days, with everything back, including two-factor sign-in. After 90 days it is erased.
  - **Delete now:** erases everything at once. This cannot be undone.
