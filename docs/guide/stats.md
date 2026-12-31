---
title: Stats
group: pages
covers:
  - /users/[username]/stats
  - /users/[username]/recaps/[year]
---

# Stats

The [Stats page](/stats) turns your brews and purchases into charts. Pick a view from the Stats menu (on a phone, open Menu, then Stats). Most views share a period selector, so you can look at the last week, the last year or all time. Next to it, a **Ratings** switch picks **Calibrated** (leaves out ratings from before the rating scale settled) or **All** ratings, The Stats controls (Period, Ratings, Compare, Brews, Filters, People) are on every view in the same place; one that doesn't apply to a view is greyed out, and hovering it says why.

Long names on a chart end in "…"; hover or tap a bar to see the full name.

## Summary

- [Overview](/stats?tab=overview): the headline numbers, and your most recent brews and finished coffees. A recent brew whose BQ bean isn't linked to a coffee yet shows the bean's name and roaster from BQ; click the name for a **Link the coffee** link to [Not yet tracked](how-link-coffees.md). The rating of an espresso or soup brew with [uploaded flow data](how-upload-flow.md) opens a tip with its curve figures and a chart of pressure, flow and weight against time.
- [On hand](/stats?tab=onhand): what is in the cupboard and how long it will last.
- [Leaderboards](/stats?tab=leaderboards): your top coffees, roasters and more.

### Totals

Overview's Totals are in three rows, all for the selected period:

- **Brewing**: brews, grams brewed and rated brews.
- **Coffees and roasters**: unique coffees (a bag you buy again is the same coffee), roasters, and new roasters, whose first brew ever falls in the period. The New roasters tile on Spend goes by the roast date of the first bag instead, so the two can differ.
- **Bags**: grams and bags added, by roast date, then bags finished and what you spent.

## Habits

- [Habits](/stats?tab=habits): when you brew, by hour, weekday and calendar.
- [Consumption](/stats?tab=consumption): grams or bags over time.
- [Spend](/stats?tab=spend): what you pay, one-off against subscriptions.

## Highlights

- [Records](/stats?tab=records): your best brews.
- [Milestones](/stats?tab=milestones): counts worth celebrating. Each names the coffee and brewer behind it; click either to open its page. Brews whose BQ bean isn't linked to a coffee still count on Records and Milestones. They show the bean's name; click it for a **Link the coffee** link.
- [Insights](/stats?tab=insights): patterns found in your data.

## Lab

Dig into what drives your ratings: [Sweet spots](/stats?tab=sweetspots), [Brewing](/stats?tab=brewing), [Pours](/stats?tab=pours), [Water](/stats?tab=water) and [Gear](/stats?tab=gear).

[Pours](/stats?tab=pours) shows only when you have pour-over or immersion brews, and counts only those: shots, soup and batch brews have no pours to read.

## Brewing devices

Stats names your brewers by their brew type: **Dripper**, **Machine** or **Brewer**. When the brews in view mix types, boards and charts say **Brewing device**; filter to one type (or one brewer) and the name follows. The Dripper filter and board are named for your drippers alone (machines and soup brewers have their own), so their name does not change as you filter.

## Brew type

When you brew two or more types (pour-over, espresso, soup and so on), **Filters** offers **Brew type**. Pick one and every tab with brew filters narrows to those brews, like the other brew filters. It replaces the type buttons Records used to have. Links to a brewer now say `brewer=`; older `dripper=` links still work.

## Brew groups

**Filters** also splits your brewers by what they are: **Machine** (espresso and batch brewers), **Soup brewer** and **Basket** (the baskets you tick on espresso shots), each with a matching Leaderboards board. A board or filter shows only when you have brews for it, and a machine or soup brewer no longer counts on the Dripper board. A link to a machine, soup brewer or basket from a Gear card opens Stats filtered to it, and Gear usage over time shows every brewer by default (**Brewer**) and can switch to **Machine** once you have two or more machines.

When your brews include more than one of filter, espresso and soup, the figures about the recipe (dose, ratio, brew time, temperature, grind) are shown for one group at a time, so a 1:2 shot isn't compared with a 1:16 pour-over. Pick the group with the **Brew group** switch; it sits on each Brewing variable chart, on the temperature, ratio, dose and grind cards on Sweet spots, and on Records' brew extremes, and one click changes all of them (the choice is `group=` in the address bar). With no choice it opens on the group you brew most. Espresso and soup ranges follow your own shots rather than fixed steps, and the **Dose** filter offers the chosen group's ranges. Overview lists each group's average dose, brew time and temperature on its own line. Grind drift stays pooled across groups.

Once a grinder has used two or more burr sets (stock burrs count as one), grind figures are kept for each set and name it, as in "EG-1, 64mm Example MP". The Grind charts on Brewing and Sweet spots show the grinder's most-used set (the one with the most rated brews over all time, whatever period is picked) until you pick another with **Burrs**. A brew with two burr sets ticked is left out of grind figures and still counts everywhere else.

Once a burr set has brews, **Filters** offers **Burrs** right after **Grinder** (`burrs=` in the address bar). It lists every burr set with brews, plus the stock burrs of each grinder you have brewed on with both its stock burrs and a set. With **Burrs** picked and no **Grinder**, the Grind charts use the grinder that set has the most rated brews on. Leaderboards adds a **Burrs** board beside **Grinder**, ranking the same burr sets and stock burrs the filter lists. A brew with two sets ticked matches either one in the filter, but counts once on the board, under the first.

## When gear is private

If you switch Gear off under [Privacy](how-account-settings.md#privacy), visitors see Stats without your gear: no gear or grind charts, boards, records or milestones, the Gear tab says your gear is private, and the gear filters are greyed out. Figures that aren't about gear stay the same, though Insights may pick different cards. You still see everything yourself. Recaps never name your brewers or give an exact count of them.

## Few rated brews

Some rating figures need **10 rated brews** in the view (under your Ratings setting) and are left out below that: the Rating tile under Averages, Records' top brews, the rating milestones, and the Rating view on Habits and Consumption. On Habits and Consumption the Rating option is always there: below 10 rated brews it is greyed out, and its tip says how many you have under the current Ratings setting (switch to **All** if that has enough). The Rated tile stays while you have any rated brew under **All** ratings. Leaderboard boards keep their own minimums.

On the coffee-level boards (Coffees, Roasters, Origins, Process, Roast, Varieties, Producers, Caffeine), a coffee you rated as a whole (in Bean Conqueror or on this site) but never per brew still counts: it scores once at that rating, as one bag and one rated brew, and the board says "Includes coffees rated as a whole, not per brew." A coffee with any rated brew, on any date, is scored by its brews only, and gear boards never use the whole-coffee rating.

## Recaps

[Recaps](/stats?tab=recaps) lists a tile for each year with brews. Open one for a story-style summary of that year. The current year's recap is visible once you sign in.

## Sharing a view

Every choice you make (view, period, filters) is in the address bar. Copy it, or use **Share**, to send someone the exact same view.
