---
title: Coffee stages
group: start
covers:
  - /users/[username]/coffees
---

# Coffee stages

Every coffee is in exactly one of three stages, and can also carry a few flags.

## The three stages

- **Backlog:** a bag you own and have not opened. The backlog is how we keep track of what is waiting on the shelf or in the freezer.
- **Open:** the bag you are drinking now. It has an opened date, shows how many grams are left (once it is linked to a BQ bean) and gets a **Brew now** button.
- **Archive:** a finished bag. It stops counting toward what is on hand and its urgency reads Done.

## Flags

- **Frozen:** a backlog bag in the freezer. **Freeze** records today as the frozen date; **Thaw** records the thaw date. Opening a frozen bag thaws it for you. Freezer days do not count toward the coffee's age, so its rest clock pauses while it is frozen.
- **Decaf:** a yes/no on the coffee's form. Decaf coffees wear a Decaf badge, and On Deck and Stats can show caffeinated, decaf or all.
- **In BQ:** the coffee is linked to a bean in BQ. See [Link BQ beans to your coffees](how-link-coffees.md).

## Rest window and urgency

A coffee can have a rest window: the fewest and most days after roasting that it tastes best. The coffee is ready after the fewest days and is best used before the most days plus a week. Urgency turns that into a number from -100 (still resting) to 100 (use it soon). Coffees without a roast date or rest window sit at -100, and archived coffees read Done. Sorting by urgency, the default, puts the coffee to drink first at the top.

## Moving between stages

The buttons are on each coffee's card or row and on its own page (signed in):

- **Open** moves backlog to Open. **Unopen** puts it back in the backlog.
- **Freeze** and **Thaw** work on backlog coffees only.
- **Archive** finishes a coffee from any stage. **Unarchive** returns it to Open if it had been opened, otherwise to the backlog.
- **Delete** removes the coffee entirely.

To see a stage on the list, use the Show buttons: [try it on Coffees](/coffees). More in [Edit a coffee or its stage](how-edit-coffee.md).
