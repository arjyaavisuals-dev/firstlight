# Earth

A full-screen 3D globe with three looks and a live plane layer.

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
