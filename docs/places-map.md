# The projects map (Projects & units window)

`src/components/map/PlacesMap.tsx`: named pins, a card straight above the pin under the mouse, our own district names
and controls. Saad approved the look on 13 December 2026.

## Which service draws the streets

| Case | Streets |
|---|---|
| The build has `VITE_ARCGIS_API_KEY` | Esri, in Wassel's colours (`src/lib/map`, MapLibre) |
| No key | Google, as before |
| Esri refuses, is down, or does not answer in 12 seconds | Google, until the map is opened again |

- **A live app never uses Esri's public style without a key.** Esri's terms ask for an account. The ArcGIS Location Platform
  agreement (E204, 3.1 c) allows customer applications that earn money. `?map=esri` shows the public style on a developer's machine only.
- The key is visible in the browser, so it is limited to our own addresses in the Esri account. It comes from Secret
  Manager through `cloudbuild/app.yaml` (`_ARCGIS_API_KEY_SECRET`).
- Price (13 December 2026): 2,000,000 map tiles a month free, then $0.15 per 1,000. One visit measured about 24 tiles.
- A map request carries only the place being viewed, never a client's name or number.
- `maplibre-gl` (BSD-3, about 440 KB compressed) loads only when the map opens with a key.

## Other maps that use it

- HQ's sales map (`control/app/src/pages/hq/sales/SalesMap.tsx`, docs/hq/sales.md): pins coloured by stage
  (`PlacePin.color`), outlined pins for a place known only roughly (`PlacePin.approx`), its own words (`words`), its own
  count line (`showCount={false}`), and no district names (`districtNames` is optional; the company app's are loaded
  only when a map asks for a city's names).
- Every map: the first view fits all pins once the map's box has its size (a box still laid out at nothing is waited
  for), fits again when the box changes size and when the pins change, and stops refitting once the person moves the
  map (drag, zoom, a pin, a group, a focus). `here` draws the person's own place as a dot and brings the map to it.

## District names

Both services' own names are off. The names come from `wassell_city_district_shapes`, for people with `geo.view`. Without
it, the map and the card work with no names.
