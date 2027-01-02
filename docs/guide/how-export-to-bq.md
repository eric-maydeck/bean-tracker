---
title: Export to BQ
group: how-to
covers:
  - /users/[username]/coffees/[slug]
  - /users/[username]/account/bean-conqueror/export
  - /users/[username]/account/bean-conqueror/export/download
---

# Export to BQ

Send what you track here back to Bean Conqueror (BQ): [one coffee](#send-one-coffee) by QR code, or [every change at once](#export-everything) as a file BQ imports. You need to be signed in.

## Send one coffee

Create the bean in BQ from a coffee you track, without retyping it.

1. Open the coffee's page.
2. Press **Import into BQ**. A pop-up titled "Import into BQ" shows the coffee and a QR code; ×, Escape or a click outside closes it.
3. On your phone, scan the QR code with its camera or the BQ app. Or, on a device with BQ, press **Open in BQ on this device**.
4. Check the bean in BQ. Amount, cost and roast level go over exactly (62.5g, cents and half-step roasts included) on BQ 8.8.0 or newer; an older BQ drops them, so update BQ first.

You will see the new bean in BQ. After your next [BQ import](how-import-bq.md) it is matched to this coffee automatically when the roaster, name and roast date agree; otherwise [link it by hand](how-link-coffees.md).

## Export everything

Open [Export to BQ](/account/bean-conqueror/export), or press **Export to BQ** on your [Bean Conqueror](/account/bean-conqueror) page. The site takes the latest BQ export you [imported](how-import-bq.md), writes your ticked changes into it and gives it back as `Beanconqueror.zip`.

**Restoring it replaces everything in BQ**, so anything logged there since that export is lost. The page shows when the export was made. If it is over a day old, import a new one first.

### What changes

The page lists each difference between the site and BQ, and every coffee BQ doesn't have under **Not in BQ yet**. Only the ticked ones are written. Your brews, gear, water and settings in BQ stay as they are, so do its ratings and notes unless you [send yours](#ratings-and-comments), and a blank here never blanks a value in BQ.

Roast levels go over as their exact number of beans, half steps included, even if you renamed them or switched half steps off. If two levels show the same name, the number is listed next to it, such as "Nordic (1.5)".

Ticked to start with:

- anything that is blank in BQ, except as listed below
- names, roasters, product links, origin details, roast levels and roast, freeze and thaw dates
- a coffee archived here and open in BQ
- decaf or blend set here and not in BQ
- coffees that are not in BQ yet
- ratings and notes

Unticked to start with:

- a change to the formatting only, such as "🇧🇷 Brazil" to "Brazil" (never a product link)
- a weight or cost BQ already has
- a coffee finished in BQ and still open here
- decaf or blend set in BQ and not here
- origin details of a bean with more than one origin in BQ
- a new coffee that looks like a bean already in BQ

With **Hide cost data** on, a cost change is listed without its prices. Tasting notes only fill an empty flavour profile. A bag split for freezing never has its weight, cost, finished or freeze dates changed.

### Ratings and comments

Your own ratings and comments can go back to BQ. All three settings are under **With Bean Conqueror** on [Ratings](/account/ratings), need **Rate coffees on the site** on, and start off:

- **Send ratings to BQ:** **Don't send** (the default), **Only when BQ has none** (a rating of 0 in BQ is none; a split bag with a rating on any part has one) or **Always, replacing BQ's**.
- **A rating of 0:** BQ reads 0 as no rating, so for a real score of 0 choose **Don't send it** (the default), **BQ's lowest rating**, **Only a note** or **Lowest rating and a note**. The note reads "Rated 0 out of 10 on Bean Tracker.", with your own highest rating.
- **Send comments to BQ:** **Don't send** (the default), **Add below BQ's notes** or **Replace BQ's notes**.

The list then has a **Rating** and a **Notes** change. Text added to BQ's notes shows in green under what is there already. Only ratings and comments entered on this site are sent, whichever of the two the site is set to show. A bag split for freezing gets them on every part.

A rating is put on BQ's bean scale and rounded to its step, and one above 0 never rounds down to 0. When that changes it, the list says what you have here, such as "4.25 (8.7 out of 10 here)".

With **Add below BQ's notes**, a comment you edit here is added again below the old one. The note for a rating of 0 is added again too if you change your highest rating.

### Choose and download

1. Untick what you don't want. **Search** finds a coffee by name or roaster, and **Select all** and **Deselect all** then act on what it shows. Changes marked **Formatting only** have their own **Select these** and **Deselect these**. A coffee's name opens it in a new tab, so your ticks stay. The coffee you last clicked is highlighted, to keep your place.
2. Press **Download**. The button says how many changes and new beans are in the file.

What you tick or untick is remembered when you download, until that value changes here or in BQ. A new coffee you untick stays unticked.

Anything the site can't export is listed under **Not exported**, with the reason.

## How to restore in BQ

1. Make a fresh export in BQ and keep that file: importing it again is the way back.
2. If anything changed since the date shown, import that file here first.
3. Download, and move the zip to the phone.
4. Import it in BQ: menu > **Settings** > **General** > **Import**. It replaces everything in the app.
5. Enter your Visualizer login, brew-by-weight webhook login and AI key again if you use them; the file leaves them out.
6. Check the counts, then import once more here so new beans link to their coffees.

These steps have not been tried on an iPhone.

## What is not included

Photos and flow curves are not in the file. Photos on this phone stay; a new phone won't have them.

## The way back

Import the fresh export you made in step 1 into BQ. It puts the app back as it was.
