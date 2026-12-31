---
title: Import your BQ brews
group: how-to
covers:
  - /users/[username]/account/bean-conqueror
  - /users/[username]/account/bean-conqueror/review
---

# Import your BQ brews

Bring your brews, beans and water profiles from Bean Conqueror (BQ) into your account, and turn your BQ beans into coffees. You need to be signed in.

1. In BQ open **Settings** then **Export** and save `Beanconqueror.zip`. Use the regular export, not the one with photos: uploads over 20 MB are refused.
2. Open [Bean Conqueror](/account/bean-conqueror) in your account and find **Brew data (zip)**. New accounts also get this as a setup step.
3. Press **Choose export** and pick the zip.
4. Leave **Review before creating coffees** ticked to check the list first, or untick it to have coffees created for you. Your choice is remembered for next time.
5. Press **Import**.

## With review

You land on **Review your beans**, which lists every bag that has no coffee yet. Untick what you don't want and press the button at the bottom, for example **Create 40 coffees, link 2**. See [Link BQ beans to your coffees](how-link-coffees.md) for what each choice does.

## Without review

Each new bag becomes a coffee right away, and the result says how many. A bag that needs a decision is never guessed at: it waits for review when it has no roaster in BQ, or looks like a coffee you already have. Bags left over from earlier imports wait too.

## What a coffee gets from BQ

- Its name, roaster, roast date, weight, cost, origin details and tasting notes, where BQ has them.
- Its roast level, from the roast slider in BQ. BQ also saves 0 when no roast is set, so 0 is left blank. If the custom roast text in BQ is the name of one of [your roast levels](how-account-settings.md#brewing), that level is used.
- A stage: finished in BQ goes to Archive, already brewed goes to Open, and the rest go to Backlog. The opened and archived dates come from your first and last brew.
- A bag that is still frozen in BQ arrives frozen.

BQ saves an empty cost as 0, so a cost of 0 is left blank. If a bag was a gift, tick **Gift (free)** in the review to record a cost of 0.

## Rating scales

Each import reads BQ's bean and brew rating scales, so a 4 on a scale of 5 counts as a 4 of 5, not of 10. When the export doesn't say, the scale is worked out from your ratings. Check or correct it under [Ratings](how-account-settings.md#ratings).

## Undo

**Last created** on the Bean Conqueror and review pages has an **Undo** for 7 days, or until you create more. It removes the coffees that were created and the links that were made. Coffees you changed since are kept, and your brews and beans stay imported. To remove a whole import, ask an admin.

The site keeps a copy of your latest BQ export, so Export to BQ can build on it and leave the rest of your BQ data as it is. Your Visualizer login, webhook login and AI key are never kept. An export older than the one already kept is still imported, but the newer copy stays. If an admin undoes the import the copy came from, the copy is removed too.

You can import again whenever you like; it only adds or updates. A bag split for freezing counts once. Brews worth fixing in BQ appear under **Data warnings**; nothing there blocks the import.

Also upload [flow data](how-upload-flow.md) so brews carry their pour detail.

## Send changes back

Press **Export to BQ** on the [Bean Conqueror](/account/bean-conqueror) page to get your corrections and new coffees back into the app. See [Export to BQ](how-export-to-bq.md#export-everything).
