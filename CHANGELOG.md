# CHANGELOG

1.1.0
- feat: Game data updated to 0.8.9 (Update 4.3). Your factories are updated the first time you open them
- feat: A copy of each factory from before the update is kept. Find it in the archive in the zone sidebar, under "Before game update", to restore, download or delete it
- feat: Rockets now use the game's real build times, 240s for Rocket T1 and 360s for Rocket T2 instead of our assumed 60s. Factories may need more rocket assembly depots
- feat: Scrap from recycling now follows the game's rules, so your scrap and recyclables amounts may change
- feat: Each zone can set its Recycling Recipe Mix in Edicts & Research, for products that recycle differently depending on how they're made, like mechanical parts and microchips
- feat: Waste sorting plants can be added to factories, to work out how many you need
- feat: Microchips can be added as one Microchip line that covers all 12 stages, instead of a node for each. It still counts as 12 machines
- feat: The enriched uranium recipe that used plutonium is gone from the game, so it's removed from saved factories. A message tells you when this happens
- feat: Each browser tab remembers its own zone, factory and sidebar width, so two tabs no longer change each other's
- fix: A factory that can't be loaded now shows as "Blocked" with the reason, and its save is left alone instead of being overwritten
- fix: Deleting a zone then making a new one with the same name no longer stops the new zone from saving
- fix: Archiving a factory no longer replaces an older archive with the same name
- fix: A new factory with the same name as a deleted one no longer shows the deleted one
- fix: Importing several factories carries on if one fails, and tells you which
- fix: Status no longer gets stuck on "Solving..." when there's nothing to solve
- fix: Both ends of a connection now show the same rounded amount
- fix: Launch pads no longer have upgrade buttons, as switching rocket with a rocket depot connected crashed the factory. To change rocket, delete the launch pad and add one for the other rocket. Fixes Issue #4
- fix: Factories that crashed after switching a launch pad's rocket open again, without the connection that broke them
- fix: Adding a producer for a launch goal now asks which rocket to use, instead of always picking Rocket T1 when there's already a launch pad

1.0.8
- feat: Add factory re-ordering

1.0.7
- feat: Save viewport position to storage of factory and restore on switch
- feat: Add checkbox for automatically adding a producer for goals 

1.0.6
- feat: Add button for switching between machine tiers where available. Fixes Issue #3

1.0.5
- fix: Waste water not being scaled by settlement water multiplier
- fix: Modifiers UI now doesn't use tooltips for key info

1.0.4
- fix: large performance issues with Edge rendering, especially with large plans
- featu: Producing space research from stations and all the associated rocket logic

1.0.3 
- feat: Add housing tiers
- fix: Thermal storage infrastructure costs 
- fix: Recylcling output of recipes
- fix: Biomass output of settlements
- feat: add power_multipliers for recipes

1.0.2

- feat: Thermal storage node type, models heat loss as a recipe with slider
- feat: Construction costs popover for material and power breakdown
- feat: Contracts as recipes (trade contracts in planner)
- feat: Rainwater yield setting per zone (replaces scaling)
- feat: Output optimising method re-enabled, improved solver status
- feat: Goals UI redesign (sidebar overhaul)
- feat: Balancer UI improvements (visual tweaks, water-balancer help)
- feat: GitHub links added to app
- bug: Fix thermal storage import/export and matrix rounding causing solve failures
- bug: Fix rainwater harvesting solver accuracy (absolute value setting)
- bug: Fix negative goal inputs rejected
- bug: Fix settlement node flipping orientation
- bug: Fix rounding error in machine cycle durations
- bug: Fix recipe selection dropdown width for settlements
- bug: Detect goals with open ports before solve, show error
- data: Update game data for v0.4 (machines, buildings, contracts, products)
- chore: Add data extractor as submodule


1.0.1
Update welcome factory with recycling


---

1.0.0
