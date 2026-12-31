---
title: Upload brew flow data from BQ
group: how-to
covers:
  - /users/[username]/account/bean-conqueror
---

# Upload brew flow data from BQ

Every account has its own upload key, so each person on the site sends from their own BQ to their own account. Flow data is the weight-over-time record from a connected scale. It powers pour detection and [Recipes](recipes.md). BQ sends it to Bean Tracker through its Visualizer setting.

1. Open [Bean Conqueror](/account/bean-conqueror) in your account and find **Flow data (automatic upload)**. It shows the address and username to use.
2. In BQ open **Settings** then **Visualizer**.
3. Choose a custom server and enter the address from that page.
4. Enter the username shown there. For the password, tap **Generate key** on that page and copy the key into BQ (it is shown once).
5. Turn on **Upload each brewing automatically**.
6. Tap **Upload all brews** once to send past brews.

You will see "Flow data for N of M brews" and the last upload time on that page. Only brews recorded with a scale have flow. If you lose the key, tap **Regenerate key** and enter the new one in BQ; the old key stops working. A flow can arrive before its brew; the page counts those as waiting until you [import the zip](how-import-bq.md).

Pressure readings are kept too when BQ recorded them, and espresso and soup brews then show a pressure line on their shot chart. "Upload all brews" skips shots BQ has already uploaded and BQ has no way to send one again, so shots uploaded before the site started keeping pressure show weight and flow only.
