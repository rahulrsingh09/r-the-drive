---
title: Tour of the app
description: See every page of R:The Drive, with screenshots, and what each one answers.
slug: /overview/features/
sidebar_label: Tour of the app
---

# Tour of the app

R:The Drive turns the data Rivian already has about your car into four simple pages: **Now**, **Activity**, **Insights** and **Car**. Each page opens with the answer, and the detail is one tap away. The screenshots use made-up sample data.

## Now

Your car right now: battery and charge limit, estimated range, doors, tires and cabin, with one sentence that says whether anything needs you. Below that are your latest drive and charge, this week, and the last 30 days. The page changes while you drive or charge.

| Phone | Desktop |
| --- | --- |
| ![The Now page on a phone](../assets/screens/now-mobile-light.webp) | ![The Now page on a desktop](../assets/screens/now-desktop-light.webp) |

## Activity

One line per day. Open a day to see its drives, charges and long parked periods. You can tag a charge as Home, Office or Other, and enter what it cost or mark it free, without changing earlier charges. Longer journeys are grouped as a road trip. To take a screenshot safely, choose **Hide places** in the **…** menu.

| Phone | Desktop |
| --- | --- |
| ![The Activity page on a phone](../assets/screens/activity-mobile-light.webp) | ![The Activity page on a desktop](../assets/screens/activity-desktop-light.webp) |

Open a drive for its route, replay, battery use and efficiency:

| Phone | Desktop |
| --- | --- |
| ![A single trip on a phone](../assets/screens/trip-mobile-light.webp) | ![A single trip on a desktop](../assets/screens/trip-desktop-light.webp) |

## Insights

One card per question, each with its number and a small graph. Tap a card for the detail.

| Phone | Desktop |
| --- | --- |
| ![The Insights page on a phone](../assets/screens/insights-mobile-light.webp) | ![The Insights page on a desktop](../assets/screens/insights-desktop-light.webp) |

- **Cost:** Total charging spend, cents per mile, Home/Office/Other energy split, weekly cost bars, per-place summaries, and gas-car savings calculator.
- **Charging:** Total kWh, AC vs. DC session breakdown, pack-equivalent cycles, charging calendar, and session time windows.
- **Battery:** Usable capacity health tracking over time.
- **Parked:** Battery lost while parked over 30 days: how much, what it cost, which days, and why, from Rivian's own energy report. Anything Rivian does not name shows as not explained.
- **Efficiency:** Distance-weighted `Wh/mi` or `mi/kWh` trends across speed and outside-temperature bands (excluding sub-3-mile coarse trips).
- **Lifetime:** Odometer coverage vs. recorded trip miles and monthly mileage/energy ledger.

What driving costs:

| Phone | Desktop |
| --- | --- |
| ![The cost page on a phone](../assets/screens/cost-mobile-light.webp) | ![The cost page on a desktop](../assets/screens/cost-desktop-light.webp) |

What you lose while parked, and why:

| Phone | Desktop |
| --- | --- |
| ![The parked battery loss page on a phone](../assets/screens/parked-mobile-light.webp) | ![The parked battery loss page on a desktop](../assets/screens/parked-desktop-light.webp) |

## Car

One verdict for the whole car, then each tire's pressure, doors and windows, software and connection. Further down are the 12V battery, temperature warnings, and past software versions.

| Phone | Desktop |
| --- | --- |
| ![The Car page on a phone](../assets/screens/car-mobile-light.webp) | ![The Car page on a desktop](../assets/screens/car-desktop-light.webp) |

## Settings

Sign in to Rivian and recover missed charges, set your Home and Office electricity rates, choose units and light or dark mode, manage backups, and invite other people as owner, manager or viewer.

## Connections

Rivian access is read-only: the app cannot lock, climate-control or otherwise command the car. Weather, backups and Claude are off until you set them up, and you can turn street maps off. See [API and connections](../connections.md).

**Settings > API access** creates read-only keys for Claude or your own tools. Each key is shown once, works for one vehicle and expires after one year. The card shows when each key was last used, and you can revoke one there at any time.

## Accounts and sharing

The first account owns the instance. Owners can create activation links for other people. Each invitation can allow password sign-in, SSO, or both, according to the site's available methods. During invitation, an owner can assign any number of vehicles, including none; the invited account receives viewer access for every selected vehicle after activation.

## Honest telemetry

The app shows the readings Rivian makes available. Sleeping vehicles and unavailable signals leave gaps, and missing readings are never presented as measured values.

## Exploring demo vehicles

Open **Settings > Vehicles**, choose **Demo Vehicle**, and select a model. Creating a model that already exists returns the same vehicle without changing its name, sharing, preferences, or dashboards. Demo vehicles are marked **Demo data** and use the same dashboards as connected vehicles, but remote commands, schedules, Rivian login repair, and remote artwork repair are not simulated.

New demo creation works with production history protection: it populates an empty vehicle without deleting history, and concurrent requests for the same owner's model return the same demo. If seeding fails, the transaction also removes the unfinished vehicle and its memberships.

In development, an administrator can use **Refresh Demo Data** on a demo vehicle card to replace its illustrative history with a fresh window ending at the current time. The confirmation describes what will be replaced. Refresh preserves membership, default selection, sharing, display name, user settings, and dashboard customizations. Production installations reject refresh with HTTP 409 before changing data, because existing demo history receives the same deletion protection as recorded history. New and refreshed demos end in connected standby so the Charging page shows its connection card without simulating an active charging rate or time-to-full. Demo weather and locations are examples only and are not current-condition claims.
