---
title: Coffees
group: pages
covers:
  - /users/[username]/coffees
  - /users/[username]/coffees/[slug]
---

# Coffees

The [Coffees page](/coffees) holds every bag you track, in three stages: Backlog, Open and Archive ([Coffee stages](stages.md)). Each coffee shows as a card, a list row or a compact row, and has its own page with every detail.

## What is on the page

- **Show** and **View** buttons, a search box, **+ Filter**, **Sort by**, **Refresh** and **Reset**: see [Search and filters](search.md).
- Per coffee: urgency, rest window, roast date, frozen dates and badges for the stage, Decaf and Frozen.
- Signed in: **+ Add Coffee**, **Edit** and the stage buttons.
- Per coffee icons: Open coffee page, **Brew now** (open coffees), **Share** (copies the coffee's link, or opens your phone's share sheet), Clone and Edit.

## On a coffee's own page

Top to bottom:

- **Top row:** Back, a coffee search box, and **Share** at the far right.
- **Banner:** the photo shown whole on its backdrop color, with a dark fade behind the text taken from the photo (black when it has no dark color; a plain brown banner when there is no photo), with the roaster, a **Product page** link, the coffee's name and its badges (stage, Decaf, Frozen). Tasting notes show as chips, at most two lines; the rest are behind a **+N more** chip.
- **Toolbar:** **Brew now**, then the stage buttons with their labels (Open or Unopen, Freeze or Thaw, Archive or Unarchive, and the red **Delete**), then **Edit**, **Clone** and **Add coffee**, then **Import into BQ**. On someone else's coffee you see **Brew now**, **Import into BQ** and (signed in) **Copy to my account**. On a phone the buttons are laid out in rows of four, three and two, so none is dropped.
- **Tiles:** every tile has the same layout as the Stats tiles: a header, one large value, an optional bar, and a two-line note at the bottom (longer notes end in "…" and show in full on hover; the Rating comment opens on a click or tap). Tiles never make the page wider; the toolbar sets the width. Under the banner and toolbar, a row of three: **At a glance** (processing, roast level, roast date), **Bag** (amount, cost, cost per gram, a colored bar, "Ng left of Ng" and, on its own line below, the subscription, which links to your subscriptions), **Freshness** (days since roast, whether it is ready, a colored bar with a marker at today, the ideal rest range and the days to or from the peak window); below the Timeline card, a second row: **Rating** (see [Ratings](#ratings); not on every page), **Favorite grind** (the setting of your highest-rated brew, with its grinder and dripper on their own lines), **Best brew** (its rating, date, setting, grinder and dripper) and **Vs like coffees** (the score, the gap to the group average, your rank and a small-sample note in the caution color). Each of the last three has a **See details** link that opens a tip you can read and click in: every grinder's favorite (and a higher-rated bag of the same coffee, with a link to it), the best brew's full recipe (with a chart of pressure, flow and weight for an espresso or soup shot with uploaded flow data), and the sentence saying what the comparison is against (with **Back to defaults**, or why there is no comparison). Click outside it or press Esc to close it. Once a grinder has used two or more burr sets ([Gear](gear.md)), **Favorite grind** and **Best brew** name the burrs beside it, the Favorite grind tip lists each set's favorite, and a higher-rated bag only counts on the same set; a brew with two sets ticked is left out of Favorite grind. A row with fewer tiles shares its width among the ones it has (Favorite grind and Best brew need brews to base them on; Vs like coffees needs a comparison or a reason). If your Gear section is private, visitors don't see Favorite grind, and Best brew leaves out the gear and grind setting. On a narrow page, including a phone, tiles go two per row. The Bag bar always shows "Ng left of Ng"; when the coffee has no BQ bean to say how much is left it is grayed out and reads "— left of Ng".
- **Origin card** (origin, region, producer, farm, type, variety, elevation, harvest, certification), then the **Timeline card** (roasted, rest window, opened, frozen, archived), both the full width of the page; the second row of tiles follows.
- **Footer lines:** "Added: *date* · Updated: *date* · BQ: *bean* · Brews: *N* · Unlink" (Unlink is a link and asks to confirm first; the bean's brews stay in BQ; a bag you split for freezing adds "(split into *N* for freezing)" after the bean), then "Source: Loffee Labs Bean Base · Image: *credit*".

## Ratings

The **Rating** tile shows the coffee's ratings out of their scale (8.5/10), each with a colored label for where it came from (**Site** or **BQ**), side by side when there are both, and two lines of the comment (click or tap a longer one to read it all). Visitors see it when **Show coffee ratings on coffee pages** is on ([Ratings settings](how-account-settings.md#ratings)). Comments are private unless that page makes them public.

With site ratings on, press **Rate** or **Edit** on your own coffee's tile to open the rating window. A coffee with no rating and no comment has no tile: give its first rating with the page's **Edit** ([Rate a coffee](how-edit-coffee.md#rate-a-coffee)).

The other ratings on this page, on [Recipes](recipes.md) and [Gear](gear.md) and in Pick for me are your brews', shown on your rating scale (with BQ data, the one picked under **Ratings are shown on**; BQ's own while site ratings are off). Stats and Recaps show ratings out of 10.

## Copy to my account

On someone else's coffee page, signed in, **Copy to my account** copies the coffee into your own backlog: roaster, name, link, photo, bag size and bean facts, and the cost when they show it. Their dates, ratings, comments, notes and brews stay behind. If you already have the coffee, you are asked first, and can copy it anyway. The copy is yours: change it as you like.

## How to

- [Add a coffee](how-add-coffee.md) and [fill it from a page](how-fill-from-url.md)
- [Edit a coffee or its stage](how-edit-coffee.md)
- [Add from a subscription](how-add-from-subscription.md)
- [Export to BQ](how-export-to-bq.md)
