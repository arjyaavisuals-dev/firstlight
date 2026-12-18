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
- **`nose`**: which axis of the file the nose points along: `+x`, `-x`, `+z` or `-z`.
  Defaults to `+z`, the glTF convention. If a plane flies backwards or sideways, change this.
  The model's up must be +Y (glTF's own convention).
- The model is centred on its bounding box, so the plane's reported position is its middle.
- Meshopt-compressed GLBs load; Draco-compressed ones do not.
- The model is drawn 10 times life size so it can be seen from the camera.
