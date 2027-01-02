<div align="center">

# First Light

**Open source intelligence on a live 3D globe: flights, ships, satellites, weather, cameras and more.**

[![Live demo](https://img.shields.io/badge/Live_demo-firstlight--azure.vercel.app-58d5e8?style=flat-square)](https://firstlight-azure.vercel.app)
![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178c6?style=flat-square&logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-6-646cff?style=flat-square&logo=vite&logoColor=white)
![MapLibre GL](https://img.shields.io/badge/MapLibre_GL-5-396cb2?style=flat-square&logo=maplibre&logoColor=white)
![Deployed on Vercel](https://img.shields.io/badge/Deploy-Vercel-000?style=flat-square&logo=vercel)

</div>

## Overview

First Light (shown on screen as **God's Eye View**) is a full-screen 3D globe that brings public data feeds together in one place. It has three base looks, a day and night switch with city lights, visual filters, and layers you switch on as you need them. It can be installed as a web app.

## Features

| Area | What you get |
| --- | --- |
| Air | Live aircraft, flight routes, a 3D chase view |
| Sea and space | Live ships, maritime lines (submarine cable routes), the International Space Station, live satellites, satellite pass times and recent satellite imagery |
| Weather | Wind, temperature, pressure, rain, clouds, cyclones, GFS model layers and US radar |
| Voice | Talk to an AI guide (Gemini, OpenAI or Cloudflare, with your own key) that switches layers, flies to places and pins what is there |
| Ground | 3D buildings (photorealistic with `VITE_CESIUM_ION_TOKEN`, OpenStreetMap without), traffic cameras, military and former defense sites, world radio, San Francisco Muni |
| Display | Dark, White and Satellite looks, plus Thermal, NVG, CRT, Noir and Anime filters |

## Contents

[Looks](#looks) · [Planes](#planes) · [Temperature](#temperature) · [Pressure](#pressure) · [Rain](#rain) · [Clouds](#clouds) · [Weather](#weather) · [Traffic cameras](#traffic-cameras) · [Recent imagery](#recent-imagery) · [Satellites](#satellites) · [Run it](#run-it) · [Project structure](#project-structure) · [Credits](#credits)

## Controls

It turns slowly until you touch it. Drag to turn it, scroll or pinch to zoom.

## Voice

Pick **Gemini**, **OpenAI** or **Cloudflare** in Settings (the gear button), paste your key, and press
the microphone. Ask it to go somewhere, switch layers, change the look or filter, pin historical places,
restaurants, hospitals and more around the view, or tell you the weather or the history of a place.

Also try "fly a drone around Madrid", "give me a tour of Rome", or (Gemini and OpenAI) "what am I
looking at?". The last sends a picture of the map to the service, and is refused while Google's 3D
imagery is on screen, which Google does not allow to be analysed.

Keys stay in your browser. Gemini and OpenAI are called straight from it; Cloudflare goes through
`api/explore.ts` (it refuses calls from web pages), so it needs the Vercel deployment or `vercel dev`,
and speaks English. Use of each service is billed to your own account.

## Looks

| Look | Keyboard | Address | Phone |
| --- | --- | --- | --- |
| Dark (default) | `1` | `#dark` | tap with three fingers to go to the next look |
| White | `2` | `#white` | |
| Satellite | `3` | `#satellite` | |

Switching changes only the base map. The view stays where it is.

## Planes

Live aircraft from adsb.fi and adsb.lol (free, keyless), ported from Aegis Martin.
The **Planes** button turns the layer on and off. The data comes through
`api/flights.ts`, a Vercel function, so planes appear on the Vercel deployment
or under `vercel dev`, not under plain `npm run dev`. The first load after a
cold start can take up to a minute.

Click a plane to open its panel. When the flight is known, the panel shows where it
is flying from and to, how far along it is, and estimated departure and arrival
times. The route comes through `api/flight-route.ts`, which asks ADSBDB, HexDB and
airplanes.live (all free, keyless) at once and uses the first answer that fits the
plane's position. It is also ported from Aegis Martin, including its `stealthFetch`
header rotation. Some flights, such as private
and military ones, have no published schedule, and the panel says so.

### 3D view

The **3D view** button in a plane's panel flies the camera behind and above that plane
and draws a 3D model of it at its real position, altitude and heading, ported from Aegis
Martin. The arrow keys turn the camera round the plane (Shift for bigger steps). Dragging
or scrolling the map, or pressing Esc, leaves the view. While it is open the map is flat
(mercator) instead of a globe, so the model sits exactly where the camera expects.

The models are GLB files you provide in `public/models/aircraft/`, picked by aircraft
type; see the README there. Until they are added, a plain placeholder aeroplane is drawn.
The 3D view uses three.js, so run `npm install` after pulling.

Every civil Boeing jet (707 to 787, listed in the manifest) uses the model
["Boeing 747 200"](https://skfb.ly/pQYWQ) by zairiq-zairiq-123-pixar-cars-bfdi, licensed under
[Creative Commons Attribution 4.0](http://creativecommons.org/licenses/by/4.0/). Its credit is shown
on the map while the model is drawn, and the full credits for every model are in
`public/models/aircraft/README.md`.

Every Airbus airliner (A300 to A380, listed in the manifest) uses the model
["Airbus A380-800"](https://skfb.ly/pAU8L) by OUTPISTON, licensed under
[Creative Commons Attribution-NonCommercial-ShareAlike](http://creativecommons.org/licenses/by-nc-sa/4.0/). Its credit is shown
on the map while the model is drawn.

## Temperature

Current air temperature, 2 m above ground, as a smooth colour field over the
globe. It comes from the NOAA GFS model (free, keyless) and is ported from
Aegis Martin. Turn it on with the **Temperature** row in the Data layers panel;
it starts off.

While it is on, a scale docks on the right: a ruler in degrees C or F (the
switch is remembered), the colour bar, named bands from extreme cold to
extreme heat, a dashed line at freezing, an opacity control, and the GFS run
the field comes from. On a phone it shrinks to the ruler and the bar.

The tiles are painted by `api/temperature.ts`, a Vercel function, so like the
planes the layer appears on the Vercel deployment or under `vercel dev`, not
under plain `npm run dev`. The colour ramp is in two places, that function
and `src/temperature-scale.ts`, which draws the bar: change both together so
the bar and the map keep agreeing.

## Pressure

Sea-level pressure from NOAA GFS as isobars every 4 hPa, with H and L marking
the highs and lows, drawn by WeatherLayers GL. Turn it on with the **Pressure**
row in the Data layers panel; it starts off. The data comes from
`api/temperature.ts` (`?format=data&field=pressure`), so no extra function is used.

## Radar (GFS)

Simulated radar reflectivity 1000 m above ground from the 0.25 degree GFS, drawn
by WeatherLayers GL over the map with its own dBZ scale. It is a forecast
from now to a day ahead in three-hour steps, with a slider and play button, not
observed radar (that is the Rain layer). Turn it on
with the **Radar (GFS)** row. Data: `api/temperature.ts`
(`?format=data&field=radar`).

## Humidity

Relative humidity 2 m above ground from the 0.25 degree GFS, with the same
timeline and a scale of its own. Turn it on with the **Humidity** row. It and
Radar (GFS) take turns: switching one on switches the other off.

## Solar

Sunlight reaching the ground, from GFS downward short-wave radiation, one hour to
a frame, with the same timeline and its own scale. Turn it on with the **Solar**
row. It takes turns with Humidity and Radar (GFS).

## CAPE

Convective available potential energy at the surface from GFS: the fuel a
thunderstorm would have. Same timeline, its own scale. Turn it on with the
**CAPE** row. It takes turns with Solar, Humidity and Radar (GFS).

## Rain

Weather radar for the last two hours, a frame every ten minutes, from
RainViewer (free, keyless) and ported from Aegis Martin. Turn it on with the
**Rain** row in the Data layers panel; it starts off.

While it is on, a strip shows the time of the frame, play and step buttons, a
timeline and the rain at the middle of the map. **+** opens the colour key,
opacity, snow colouring and loop speed. The frame list comes through
`api/rain.ts`, a Vercel function, so like the planes the layer appears on the
Vercel deployment or under `vercel dev`, not under plain `npm run dev`.

## Clouds

The world's clouds from NOAA's GMGSI satellite mosaic (free, keyless), hourly,
lit and lifted above the globe with their shadows beneath. Ported from Aegis
Martin. Turn it on with the **Clouds** row in the Data layers panel; it starts
off. The clouds thin out as you zoom in and are gone by street level. The
browser fetches the imagery from NOAA itself, so this layer also works under
`npm run dev`.

## Weather

The weather section of Bilawal-gods-eye, ported to this app (`src/weather/`). A
**WEATHER** panel sits on the right, under the LIVE corner. It starts folded; **+**
opens it. Its cards are the original's `.rail-card` design, copied as it is
(`src/weather/weather.css`) so it can be redesigned later.

- **Weather here**: the temperature, conditions, wind, humidity, cloud, rain and
  pressure at the middle of the map, from Open-Meteo (free, keyless). It is read
  when the map holds still, so a turning globe is read once you touch it, or press
  **Read map centre**, which stops the turning.
- **Rain radar · US**: NOAA MRMS radar reflectivity for the contiguous United
  States, with its dBZ legend.
- **Lightning density · 15 min**: NOAA/NWS lightning density over the Americas and
  the Pacific, with its legend.
- **Satellite clouds**: infrared imagery, GOES regional (North America, about 5
  minutes) or the global hourly mosaic. **Clouds only** keeps just the bright, cold
  cloud tops; the **Filter** slider sets how much, and **Full** shows the whole
  image.

Every card has its own ON/OFF, opacity (Soft or Vivid), coverage and source lines,
and **View coverage**, which flies there. Radar and lightning fade with height as
in the original: full across Country and Regional views, thinner outside, and never
less than about half when switched on by hand. While a layer is on, a **Time** card
gives step back and forward, play at 10, 20 or 40 minutes a second, and **Live**.
All the layers move together, each showing the frame nearest that time.

The imagery comes through `api/_weather.ts` (manifest and 256 px web-mercator
tiles from NOAA nowCOAST). It is reached through `api/explore.ts` (`/api/weather`
is rewritten there in `vercel.json`) so the project stays within the Hobby plan's 12
functions. Like the planes, the layers need the Vercel deployment or `vercel dev`,
not plain `npm run dev`; the point readout works in both.

What differs from the original: it draws on a Cesium globe with a world timeline, a
Vue panel framework, Smart Layers and translations. Here the map is MapLibre, so
the frames are raster tiles (`weather://` protocol), time is a small clock of its own
(`weather-clock.ts`), the panel is plain DOM, and the text is English only. The
original's whole-image and detail-window routes, host-supplied frame feeds, and
Smart Layers' auto mode have no equivalent here yet; `setAutoManaged` is kept so
they can be added.

## Spain live

Zoom in to Spain and a panel appears on the right with Renfe train positions (CC BY 4.0) and DGT road incidents
(`src/spain.ts`, `api/_spain-live.ts`). Neither needs a key.

## Madrid traffic

Zoom in to the streets of Madrid and moving dots show the traffic (`src/traffic/`): green free,
amber slow, red jammed, white where there is no counter, with a tag on the worst jams. They are
simulated from the city's roadside counters (Ayuntamiento de Madrid, about every 5 minutes), not
real vehicles. The **Madrid traffic** card in the Spain panel switches them off. The 3D buildings
hide the dots behind them, and on the photorealistic tiles they are laid on the ground (on computers only:
phones, tablets and low-memory devices leave the dots off there, to keep the view smooth). The data
comes through `api/_madrid-traffic.ts` (served by `api/explore.ts`). The way the dots move is ported
from God's Eye View (MIT License).

## Traffic cameras

Public traffic cameras, free and keyless: about 600 statewide from Nevada DOT
(nvroads.com, ported from Aegis Martin), the San Francisco cameras with live
video from Caltrans (cwwp2.dot.ca.gov), the Manhattan snapshot cameras from
NYC DOT (webcams.nyctmc.org), and in South Korea about 500 live cameras from
Seoul's transport centre (topis.seoul.go.kr), about 180 from Daegu
(car.daegu.go.kr) and about 850 from Busan, Sejong, Ansan, Asan, Chungju,
Geoje, Yeosu and Jecheon's traffic centres, all ported from Aegis Martin, and in Poland about 70 live HLS cameras
from nadmorski24.pl on the Baltic coast and in Pomerania plus the Słupsk city-hall still, also ported
from Aegis Martin (`src/cctv/poland.ts`, copied as it is, so it needs no function: the Vercel Hobby plan allows 12 functions; its Gdańsk YouTube embed plays in an embedded player). Turn them on with the **Traffic cameras**
row in the Data layers panel; it starts off. Click a camera icon to open the video
panel. Video plays from the agencies' servers with hls.js, and a camera without a
working stream shows its snapshot instead. The camera list comes through
`api/cameras.ts`, a Vercel function, so like the planes the layer appears on the
Vercel deployment or under `vercel dev`, not under plain `npm run dev`.

In Spain the layer shows DGT's national road cameras, Madrid city's own, Bizkaia's (Open Data Euskadi, CC BY 4.0) and
a hand-picked set of webcams, ported from Aegis Martin (`api/_cameras-spain.ts`, served through `api/camera.ts`).

Seoul's list names every camera but not its stream, which the city's map looks up
when a camera is opened. `api/camera-stream.ts` does the same: it finds the
stream, checks it is on the city's or the police's servers, and redirects the
player there. The other Korean cities' streams are on their own servers and play
directly. Korean cameras are named in Korean, as the cities name them. Unlike
Aegis Martin, the list does not test each stream first (too slow for a
function), so a camera that is switched off shows as unavailable.

## Icebergs

The named Antarctic icebergs tracked by the [US National Ice Center](https://usicecenter.gov/Products/AntarcIcebergs)
(free, keyless, updated weekly). Turn on the **Icebergs** row in the Data layers panel and click a berg
for its size and position. The data comes through `api/_icebergs.ts` (served by `api/explore.ts`), so the
layer needs the Vercel deployment or `vercel dev`.

## Sea ice, snow and plants

Three rows under **Nature** in the Data layers panel, from [NASA GIBS](https://www.earthdata.nasa.gov/engage/open-data-services-software/earthdata-developer-portal/gibs-api)
(free, keyless): **Sea ice** (AMSR2 concentration, with a line at the ice edge), **Snow cover** (MODIS, the
last five days together, as clouds hide the ground) and **Plant greenness** (MODIS 8-day NDVI). The app
repaints NASA's pictures in its own colours (`src/nature-colours.ts`).

## Recent imagery

Recent Sentinel-2 and Landsat 8/9 pictures at 30 m, from NASA's HLS product (free,
keyless). Turn on the **Recent imagery** row in the Data layers panel, then **Draw
area** or **Use this view** (up to 500 km a side). The panel lists the days of the
last 30, or 90 when none of those is clear, with cloud cover for the whole scene.
Pick a day to lay it over the globe. The browser asks NASA itself, so this works
under `npm run dev`. Ported from God's Eye View (MIT License) to MapLibre; its
10 m Sentinel-2 mode is not included.

## Satellites

Live satellites from CelesTrak, and classified ones tracked by amateur observers
(Mike McCants' SeeSat-L element sets). Turn on the **Satellites** row in the Data
layers panel. On the 3D globe every satellite floats at its true height, and the space
station and the one you pick have their orbit drawn round the Earth; on the 2D map each dot is
the point on the ground directly below. Each class
(Stations, Imaging, Navigation, Telecom, Starlink, Probes, Debris, Classified) has its
own row under it in Data layers, and the panel has the same filters. The **Satellites**
row turns on every class; a class row turned on by itself shows that class alone.
When Starlink comes on, the globe zooms out to fit it. On the globe, up to 30 satellites carry a tag with their
name and class; Starlink is drawn as points only. Click a dot for its
owner, operator, purpose, height and speed. Operators and purposes are from the UCS
Satellite Database (release 5-1-2023). The data comes through `api/_satellites.ts`
(served by `api/explore.ts`), so the layer needs the Vercel deployment or
`vercel dev`. Ported from God's Eye View (MIT License).

## Run it

Requires [Node.js](https://nodejs.org) 18 or newer.

```bash
npm install
npm run dev      # http://localhost:5173
npm test
npm run build    # checks the types, then builds into dist/
```

## Change a tile source

Everything about the three looks is in `src/looks.ts`: one line each.

- **Dark**: CARTO Dark Matter (no labels).
- **White**: OpenFreeMap Positron.
- **Satellite**: Esri World Imagery.

All three are keyless. Read each provider's terms before you use the map in
anything public, and keep the attribution, which the styles carry.

## The universe

The sky behind the Earth is drawn live by `src/sky.ts`: 9,096 stars from the Yale Bright Star
Catalogue over a soft Milky Way, turned to match where the map is looking and the time of day.
Its data is in `public/sky/`. The Sun is drawn in the
same sky at its true place and size, with camera-like glare; the Earth hides it when it passes in
front. The globe opens facing so that the Sun stands above it. The Milky Way is by ESO/S. Brunier (CC BY 4.0), resampled, its
stars removed and blurred by Bilawal-gods-eye; keep the credit on the map.

## Project structure

```text
api/       Vercel functions (files starting with _ are shared helpers)
public/    Fonts, icons, 3D models, web app manifest and service worker
src/       Application code, one module per layer or panel
  filters/ Visual filter shaders
  weather/ Weather panel
  wind/    Wind rendering
index.html Page shell, brand block and control bar
```

## Credits

- Parts of the interface and filter order follow [God's Eye View](https://github.com/bilawalsidhu/gods-eye-view), Copyright (c) 2026 Bilawal Sidhu, MIT License.
- Several layers are ported from Aegis Martin.
- 3D aircraft model credits are in [`public/models/aircraft/README.md`](public/models/aircraft/README.md).
- Map and data providers are named in the sections above and in the on-map attribution.
