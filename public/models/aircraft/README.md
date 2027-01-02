# Aircraft models for the 3D view

Put the `.glb` files here and describe them in `manifest.json` (copy
`manifest.example.json` and edit it). Nothing else needs changing: the 3D view reads
the manifest when it opens.

```json
{
  "default":    { "file": "airliner.glb",   "lengthM": 40, "nose": "+z" },
  "helicopter": { "file": "helicopter.glb", "lengthM": 14 },
  "types": { "B738": { "file": "b737-800.glb", "lengthM": 39.5 } }
}
```

- **Which model is used.** The plane's own ICAO type code under `types` (`B738`, `A320`, ...),
  otherwise `helicopter` for a helicopter, otherwise `default`. A plane that matches nothing
  gets a plain placeholder aeroplane (orange tail), as does any file that fails to load.
- **`file`**: a path inside this folder (subfolders are fine).
- **`lengthM`**: the real length of the aircraft in metres. The model is scaled to it, and the
  camera keeps its distance from it, so give each type its true length. Defaults to 40.
- **`spanM`** (optional): the real wingspan in metres. Only needed for aircraft much wider than long (a flying wing);
  the escort mission uses it to keep wingtips apart. Left out, the length is used.
- **`engines`** (optional): where the engines are, as `{ "x", "y", "z", "r" }` in metres from the middle of the model
  (`x` forward, `y` up, `z` to the side, `r` the nozzle's radius). `"mirror": true` makes the pair, one each side.
  The escort mission starts its contrails here (one trail per side). Left out, one nozzle at the tail.
- **`burner`** (optional): `true` for a plane with an afterburner. Its nozzles glow, and flare when it speeds up
  to rejoin the formation.
- **`mission`**: the planes the Escort card offers, as `lead` and `escorts` lists of `{ id, label, file, lengthM, nose }`.
- **`nose`**: which axis of the file the nose points along: `+x`, `-x`, `+z` or `-z`.
  Defaults to `+z`, the glTF convention. If a plane flies backwards or sideways, change this.
  The model's up must be +Y (glTF's own convention).
- **`credit`** (optional): who made the model, for licences that ask for it (Creative Commons
  Attribution does). While the 3D view draws a model with a credit, the map's attribution strip
  shows it, with links:
  `"credit": { "title": "...", "author": "...", "license": "CC BY 4.0", "sourceUrl": "https://...", "authorUrl": "https://...", "licenseUrl": "https://..." }`.
  `title`, `author` and `license` are required; the three links are optional and must be http(s).
  To share one credit between many types, write it once under a top-level `"credits": { "name": {...} }`
  and give each type `"credit": "name"`.
- The model is centred on its bounding box, so the plane's reported position is its middle.
- Meshopt-compressed GLBs load; Draco-compressed ones do not.
- The model is drawn 10 times life size so it can be seen from the camera.

## Credits

- `boeing-747-200.glb`: ["Boeing 747 200"](https://skfb.ly/pQYWQ) by
  [zairiq-zairiq-123-pixar-cars-bfdi](https://sketchfab.com/zairiqzairiqpixarcarsbfdi) is licensed
  under [Creative Commons Attribution 4.0](http://creativecommons.org/licenses/by/4.0/). Used for every
  civil Boeing jet type in the manifest (707, 717, 727, 737, 747, 757, 767, 777, 787), each scaled to its own real length. The file is used as downloaded; the 3D view
  only scales it to the aircraft's length. The credit is also shown on the map while the model is drawn.
- `airbus-a380-800.glb`: ["Airbus A380-800"](https://skfb.ly/pAU8L) by OUTPISTON is licensed under
  [Creative Commons Attribution-NonCommercial-ShareAlike](http://creativecommons.org/licenses/by-nc-sa/4.0/). Used for every
  Airbus airliner type in the manifest (A300, A310, A318 to A321 and the neos, A330, A340, A350, A380), each scaled to its own real length. The file is used as downloaded; the 3D view
  only scales it to the aircraft's length. The credit is also shown on the map while the model is drawn.
- `c-17_globemaster_iii__low_poly_3d_aircraft.glb`: ["Boeing C-17B Globemaster III"](https://sketchfab.com/3d-models/boeing-c-17b-globemaster-iii-2f58a20aa82f404889ff8870f14ddd67) by Muhamad Mirza Arrafi, licensed under [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/).
- `iss.glb`: ["Internaitonal space station (ISS)"](https://sketchfab.com/3d-models/internaitonal-space-station-iss-85fb3a40435b457498c1cabfa30b9faf) by Freemodels, licensed under [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/).
- `11_low_poly_us_navy_ddg-51_uss_arleigh_burke..glb`: ["1:1 Low poly US NAVY DDG-51 USS Arleigh Burke."](https://sketchfab.com/3d-models/11-low-poly-us-navy-ddg-51-uss-arleigh-burke-17be09c31c6047e4a5969b68c29eba03) by Yi Tsung Lee, licensed under [CC BY 4.0](http://creativecommons.org/licenses/by/4.0/).
