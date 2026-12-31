---
title: Recipes
group: pages
covers:
  - /users/[username]/recipes
  - /users/[username]/recipes/[slug]
---

# Recipes

A recipe here is a pour structure: how many pours, when you bloom, how fast you pour and how much water goes in each. You do not write recipes from scratch. They are found in your brews, and you are asked to keep them.

## How patterns are found

Without flow data nothing is found. Brews recorded with a scale (see [flow data](how-upload-flow.md)) are read automatically for their pours: bloom, fast or slow pours, swirls. Brews that share the same number of blooms, the same fast and slow pattern and about the same ratio count as one structure.

Once 10 or more of your brews share a structure, it appears under **Found in your brews** with its brew count and average rating. Structures with fewer than 10 are only counted ("other structures with fewer than 10 brews"). Brews the reader was unsure about are left out, and so is a structure that saved recipes already cover for at least half its brews.

## Save a recipe

1. On [Recipes](/recipes) press **Name & save** on a found structure and give it a name.
2. Optionally add note tags: words you write in a brew's note in BQ to say "this is that recipe".
3. Save. Use **Edit** first to adjust pours, drippers or ratios, and **Not a recipe** to hide a structure (find it under Hidden).

## How brews are matched to recipes

Every brew is matched again whenever you save or delete a recipe.

- **By note:** if the note names the recipe or one of its tags, the brew is that recipe (a sentence of advice such as "next time try…" does not count).
- **By how it was brewed:** otherwise a brew counts when it passes all of these checks: its dripper fits the recipe (a recipe tied to a dripper never matches another); its number of pours is in the recipe's range; its fast and slow pattern is the same (unless the recipe says pour speed does not matter); each pour holds about the share of water the recipe asks for, within 6 percentage points; and the ratio is within the recipe's tolerance of a target ratio.
- **Closest wins:** if several recipes pass, the closest is used. A brew that passes but strays, for example more than 2 degrees off the recipe's temperature, is shown as modified rather than a match.

## Copy to my account

On someone else's recipe, signed in, **Copy to my account** copies it to your recipes: its name, steps, drippers and tags. Their brews and dripper locks stay behind. Your brews are matched to it from then on, like any recipe you save. If you already have a recipe with that name, you pick a new name first. Your own recipe is never replaced.

If the owner keeps their gear private, the recipe says "Gear is private" where its drippers would be, and the copy comes without them, so it can match brews on any dripper.

## Use a recipe

Press **Brew now** on a recipe: see [Brew now](how-brew-now.md). **Latest** and **Top rated** change the order of your recipes.
