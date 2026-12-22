# Earth

A full-screen 3D globe with three looks and live plane, wind, temperature, rain, cloud and weather layers.

It turns slowly until you touch it. Drag to turn it, scroll or pinch to zoom.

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

## Traffic cameras

Public traffic cameras, free and keyless: about 600 statewide from Nevada DOT
(nvroads.com, ported from Aegis Martin), the San Francisco cameras with live
video from Caltrans (cwwp2.dot.ca.gov), the Manhattan snapshot cameras from
NYC DOT (webcams.nyctmc.org), and in South Korea about 500 live cameras from
Seoul's transport centre (topis.seoul.go.kr) and about 180 from Daegu
(car.daegu.go.kr), both ported from Aegis Martin, and in Poland about 70 live HLS cameras
from nadmorski24.pl on the Baltic coast and in Pomerania plus the Słupsk city-hall still, also ported
from Aegis Martin (`src/cctv/poland.ts`, copied as it is, so it needs no function: the Vercel Hobby plan allows 12 functions; its Gdańsk YouTube embed plays in an embedded player). Turn them on with the **Traffic cameras**
row in the Data layers panel; it starts off. Click a camera icon to open the video
panel. Video plays from the agencies' servers with hls.js, and a camera without a
working stream shows its snapshot instead. The camera list comes through
`api/cameras.ts`, a Vercel function, so like the planes the layer appears on the
Vercel deployment or under `vercel dev`, not under plain `npm run dev`.

Seoul's list names every camera but not its stream, which the city's map looks up
when a camera is opened. `api/camera-stream.ts` does the same: it finds the
stream, checks it is on the city's or the police's servers, and redirects the
player there. Daegu's streams are on the city's own server and play directly.
Seoul and Daegu name their cameras in Korean, as the cities do.

## Run it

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

`public/universe.jpg` is the picture behind the Earth. Replace the file to
change it. It is turned on its side on wide screens, so a tall picture is not
cropped. The map is transparent outside the globe, so nothing paints over it:
this app sets no sky and no fog.
