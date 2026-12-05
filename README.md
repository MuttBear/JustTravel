# Just Travel

A slow-travel sandbox for the **AYN Thor**. You are a dot on a 3D globe of the real Earth, and you can go
anywhere by any real means: walk, cycle, hail a ride, take real trains, metros, trams, buses and ferries
from live timetables, fly real airline routes, or book passage on a ship. Every trip plays out in real time,
or as fast as you like.

**Install:** open the [latest release](https://github.com/MuttBear/JustTravel/releases/tag/latest) on the
Thor, download `JustTravel.apk` and install it. Every push to `main` rebuilds it, and each new build installs
over the old one without losing your save.

## Two screens

| Top screen (1920×1080) | Bottom screen (1240×1080) |
| --- | --- |
| The globe: your traveller, your route, the HUD (local time, speed, progress) | The travel phone: Go, Transit, Rydr, Zoomo, SkyHop, Harbor, Tickets, Journal, Clock, Settings |

Tap anywhere on the top-screen map to pick that spot as a destination. If the bottom screen is switched off
(AYN button) or dual-screen is turned off in Settings, the phone becomes a side panel on the top screen
(Select or ☰ hides it).

## Controls

| Button | Does |
| --- | --- |
| D-pad | Move around the phone UI (left/right change a setting) |
| A / B | Select / back (swap them in Settings for Nintendo-style) |
| Y / X | Speed time up / slow it down (1× … 1800×) |
| Stick click (L3 / R3) | Camera: follow me again |
| L1 / R1 (and L2 / R2) | Zoom the map out / in |
| Left stick | Pan the map · Right stick: zoom (up/down) and rotate (left/right) |
| Start | Phone home screen |
| Select | Current trip (single-screen: hide/show the phone) |

In search, X is backspace and Y is space.

## How travel works

* **Go** → pick a destination (search, recent, tap the map, or an idea), then see every way to get there.
* **Walk / bike share**: real footpaths and cycle routes (OSRM on OpenStreetMap).
* **Rydr / Zoomo**: pick a ride class, watch your driver come to you, then ride the real road route. Only
  available in and around cities.
* **Transit**: real departures from [Transitous](https://transitous.org) for trains (high-speed, intercity,
  regional, night), metros, trams, buses, coaches and ferries, including platforms and line colours. Buy the
  ticket and you'll walk to the stop, wait on the platform, and ride.
* **SkyHop**: flights on the real airline network (about 3,800 airports, 58,000 routes and 600 airlines, with
  real block times). Times, gates and fares are generated the same way every time from that network. Book,
  get yourself to the airport, and check-in happens on its own 3 h before departure. It closes 40 min before
  departure: miss it and you'll need to rebook.
* **Harbor**: ferries, freighter passage and cruises between about 130 world ports along real shipping lanes.
* **Clock**: time can run at real time or up to 1800×. "Skip" jumps to the next thing that happens.
* **Journal**: distance by mode, countries, places, flights, and every trip.
* **Settings**: nine map styles (vector OpenFreeMap styles, satellite, topo, CARTO), globe or flat, atmosphere,
  labels, airports, shipping lanes, camera follow or heading-up, tilt, route colour, traveller colour and size,
  phone theme, accent and text size, units, 12/24 h, A/B swap, sandbox money or a budget challenge.

## Thor-specific handling

All the notes from the dual-screen checklist are built in (`MainActivity.java`):

* The bottom screen is a `Presentation`. It is hidden in `onStop()` and shown again in `onStart()` (hide/show,
  not dismiss), so it doesn't stay up after Home.
* `setDefaultFocusHighlightEnabled(false)` on both WebViews and their root layouts, so there's no white wash
  while you use the D-pad. The UI draws its own focus rings.
* The bottom display is found through `DisplayManager` (presentation category first) and never by a
  hard-coded ID. Display add/remove/change events are debounced (about 0.5 s) and fall back cleanly to
  one-screen mode.
* Key and motion events are handled in both the Activity and the Presentation and go to one central
  handler.
* The bottom WebView is the "brain": it owns the game state, saves it, and sends precomputed state to the
  top map, which only draws. The once-per-launch intro flag is kept on the Java side.
* Immersive mode is applied to the Presentation's window too.
* The app doesn't pause when focus moves to the other screen. Time is computed from the wall clock.
* If another app takes the bottom screen, tap the top screen to bring the controller back.
* Runtime notification permission (Android 13) is requested the first time a trip shows progress.

## Data & credits

Map data © OpenStreetMap contributors. Tiles: OpenFreeMap, Esri World Imagery, CARTO, OpenTopoMap.
Timetables: Transitous / MOTIS (please keep usage light, it's volunteer-run). Routing: OSRM via FOSSGIS.
Geocoding: Photon by komoot. Airline routes: [Jonty/airline-route-data](https://github.com/Jonty/airline-route-data).
Shipping lanes: [searoute](https://github.com/johnx25bd/searoute) (Eurostat SeaRoute). Rendering: MapLibre GL JS.

To refresh the bundled flight network:

```sh
git clone --depth 1 https://github.com/Jonty/airline-route-data /tmp/ard
python3 tools/build_data.py /tmp/ard/airline_routes.json path/to/marnet_densified.json
```

## Developing in a desktop browser

Serve `app/src/main/assets/web/` (for example with `python3 -m http.server`) and open two tabs,
`index.html?role=top` and `index.html?role=bottom` (they talk over a BroadcastChannel), or one
`index.html?role=single`. Arrow keys, Enter and Esc stand in for the D-pad, A and B; `[` and `]` zoom;
F2 = Y, F3 = X, F4 = follow, Tab = Select.
