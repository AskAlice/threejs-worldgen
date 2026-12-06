# 03: Enrich aircraftCarrier, launch tower & Kelvin wakes, and fix vehicles gallery tarmac framing

**What to build:** Upgrade flagship geometry and water FX in `packages/vehicles/src/models.ts` (`aircraftCarrier`, rocket launch pad/tower), improve Kelvin wave wake rendering (`material.ts`, `fleet.ts`), and replace the `GridHelper` + giant 9 m bicycle normalization in `example/vehicles/vanilla/vehicles.ts` `gallery()` with grounded studio/tarmac real-scale presentation.

**Priority:** P2
**Photorealism Audit:** `threejs-vehicles` (`vehicles.ts`: 2.9/10)
**Blocked by:** None (can start immediately).
**Status:** ready-for-agent

- [ ] `aircraftCarrier` (`models.ts:943-996`) features catapult tracks, arresting wires, threshold/centerline deck markings, deck-edge elevators, catwalks, and island radar details
- [ ] Launch complex (`models.ts:1318-1343`) has 4-sided cross-braced umbilical tower with deck platforms, pad flame trench/deflector cutout, hold-down clamps, and 4 perimeter lightning masts
- [ ] Vessel wakes (`material.ts:123-142`, `fleet.ts:595-626`) pitch/roll gently with waves and draw frothy multi-scale Kelvin crests instead of flat hovering blur strips
- [ ] `gallery()` displays vehicles on a grounded studio/tarmac floor at true comparative scale (or distinct scale zones/plaques) instead of a 9 m bicycle next to a 9 m carrier on a CAD grid

## Visual Defects / Root Cause
- `carrier.jpg` shows an overly minimalist hull/deck (2 stripes + box island) and flat hovering wake; `models.ts:1334-1339` braces only 2 of 4 launch tower sides with no flame trench; `vehicles.ts:91-125` normalizes every vehicle to `9 m` on a bare `GridHelper`.

## Implementation
- `packages/vehicles/src/models.ts`: Expand `aircraftCarrier` and launch pad/umbilical tower geometry; keep bounding dimensions compatible with existing tests.
- `packages/vehicles/src/material.ts` & `fleet.ts`: Align wake orientation with local wave slope and upgrade `createWakeMaterial` with frothy multi-octave Kelvin crest breakup.
- `example/vehicles/vanilla/vehicles.ts`: Replace `GridHelper` with subtle studio tarmac apron and showcase `GALLERY_ROWS` cleanly without jarring scale equalization.
