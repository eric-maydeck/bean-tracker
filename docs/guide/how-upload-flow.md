---
title: Upload brew flow data from BQ
group: how-to
covers:
  - /account
---

# Upload brew flow data from BQ

Flow data is the weight-over-time record from a connected scale. It powers pour detection and [Recipes](recipes.md). BQ sends it to Bean Tracker through its Visualizer setting.

1. Open [Account](/account) and find **Flow data (automatic upload)**. It shows the address and username to use.
2. In BQ open **Settings** then **Visualizer**.
3. Choose a custom server and enter the address from the Account page.
4. Enter the username shown there, and your Bean Tracker sign-in password.
5. Turn on **Upload each brewing automatically**.
6. Tap **Upload all brews** once to send past brews.

You will see "Flow data for N of M brews" and the last upload time on the Account page. Only brews recorded with a scale have flow. If you change your sign-in password, update it in BQ too. A flow can arrive before its brew; the page counts those as waiting until you [import the zip](how-import-bq.md).
