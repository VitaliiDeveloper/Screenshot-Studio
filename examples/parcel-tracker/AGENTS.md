# Parcel tracker example

Follow the repository [workflow](../../RULES.md) and [project contracts](../../AGENTS.md).
The [walkthrough](../README.md#parcel-tracker) uses the layout names, screen ids, and layer ids.

- Keep `Campaign` as the preferred export layout. It has three iPhone and three Android screens
  in matching order. `Original` uses the same three iPhone captures as `Campaign`.
- Keep `Campaign` in connected mode. The first screen for each store owns the locked `route`
  layer spanning its three screens.
- Use the matching platform's capture for both `phone` and `detail`. The latter is a crop of the
  former. Check the crop after changing an asset so the date, alert, and prices stay legible.
- Use the built-in display font and project-relative assets. Keep the demo data fictional.

Run `screenshots check --layout Campaign --render` and `screenshots check --layout Original --render`
here. Export both layouts to separate folders and inspect the PNGs at thumbnail size. Refresh the
matching README previews when the exported pixels change.
