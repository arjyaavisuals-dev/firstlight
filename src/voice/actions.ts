// What the voice assistant can do on the map. One list of tools, given to whichever AI provider is
// chosen, and one function that carries a call out. Layers are worked through their own buttons, so
// the assistant can do exactly what a viewer can.
import { Marker, Popup, type Map as MapLibreMap } from 'maplibre-gl';
import { droneCamera } from './drone';

export type Tool = { name: string; description: string; parameters: Record<string, unknown> };
export type RunTool = (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;

export type ActionHost = {
  looks: readonly string[];
  filters: readonly string[];
  setFilter(id: string): boolean;
};

const object = (properties: Record<string, unknown> = {}, required: string[] = []) => ({ type: 'object', properties, required });
const text = (description: string, values?: readonly string[]) => ({ type: 'string', description, ...(values ? { enum: [...values] } : {}) });
const num = (description: string) => ({ type: 'number', description });
const bool = (description: string) => ({ type: 'boolean', description });

/** OpenStreetMap tags behind each kind of place that can be marked. */
export const CATEGORIES: Record<string, string[]> = {
  historical: ['["historic"]', '["heritage"]'],
  attraction: ['["tourism"="attraction"]'],
  museum: ['["tourism"~"^(museum|gallery)$"]'],
  restaurant: ['["amenity"~"^(restaurant|fast_food)$"]'],
  cafe: ['["amenity"="cafe"]'],
  hotel: ['["tourism"~"^(hotel|guest_house|hostel)$"]'],
  park: ['["leisure"~"^(park|garden)$"]'],
  worship: ['["amenity"="place_of_worship"]'],
  hospital: ['["amenity"~"^(hospital|clinic)$"]'],
  pharmacy: ['["amenity"="pharmacy"]'],
  shopping: ['["shop"~"^(mall|supermarket|department_store)$"]'],
  school: ['["amenity"~"^(school|college|university)$"]'],
  atm: ['["amenity"~"^(atm|bank)$"]'],
  fuel: ['["amenity"="fuel"]'],
  viewpoint: ['["tourism"="viewpoint"]'],
  transport: ['["railway"="station"]', '["amenity"="bus_station"]', '["aeroway"="aerodrome"]'],
};

/** `sees` is false for a service whose model cannot look at pictures. */
export function toolList(host: ActionHost, sees = true): Tool[] {
  return [
    { name: 'get_view', description: 'Where the map is looking now (place name, coordinates, zoom), which layers are on, and the local time.', parameters: object() },
    { name: 'list_layers', description: 'Every layer that can be switched, with its id and whether it is on.', parameters: object() },
    { name: 'set_layer', description: 'Switch one layer on or off. Use an id from list_layers. "city-3d" is the 3D buildings.', parameters: object({ layer: text('Layer id or name'), on: bool('true for on') }, ['layer', 'on']) },
    { name: 'all_layers_off', description: 'Switch every layer off.', parameters: object() },
    { name: 'go_to', description: 'Fly the map to a place: a country, city, address or landmark.', parameters: object({ place: text('Place name, with city or country if it could be mistaken'), zoom: num('Optional: 3 country, 11 city, 16 street') }, ['place']) },
    { name: 'move_camera', description: 'Zoom, turn or tilt the view.', parameters: object({ zoom_by: num('Levels to zoom in (negative: out)'), turn_by: num('Degrees to turn'), tilt: num('Tilt in degrees, 0 to 70') }) },
    { name: 'spin_globe', description: 'Start or stop the slow turning of the globe.', parameters: object({ on: bool('true to spin') }, ['on']) },
    { name: 'set_map_look', description: 'Change the base map.', parameters: object({ look: text('Base map', host.looks) }, ['look']) },
    { name: 'set_visual_filter', description: 'Change the visual filter over the whole view.', parameters: object({ filter: text('Filter', host.filters) }, ['filter']) },
    {
      name: 'mark_places',
      description: 'Find places of one kind around the middle of the view (from OpenStreetMap) and pin them with numbers. Go to the city first. Returns the names pinned.',
      parameters: object({ category: text('Kind of place', Object.keys(CATEGORIES)), radius_km: num('Search radius, default 4, at most 25'), name_contains: text('Optional: only names containing this') }, ['category']),
    },
    { name: 'mark_place', description: 'Pin one named place, with a short note shown when it is tapped.', parameters: object({ place: text('Place name with its city'), note: text('A sentence about it') }, ['place']) },
    { name: 'go_to_mark', description: 'Fly to a pinned place by its number.', parameters: object({ number: num('Pin number') }, ['number']) },
    { name: 'clear_marks', description: 'Remove all pins.', parameters: object() },
    { name: 'get_weather', description: 'Current weather at a named place, or at the middle of the view.', parameters: object({ place: text('Optional place name') }) },
    {
      name: 'drone_view',
      description: 'Circle the camera like a drone, tilted, around a place or the current view. It keeps flying until stopped.',
      parameters: object({ place: text('Optional: fly there first'), speed: num('Degrees a second, default 6; negative turns the other way'), buildings: bool('Show 3D buildings, default true') }),
    },
    { name: 'stop_flying', description: 'Stop the drone camera or a guided tour.', parameters: object() },
    {
      name: 'guided_tour',
      description: 'A tour you plan yourself: the camera visits each stop in turn, circles it and shows your line about it. Use for "give me a tour of ...". Returns at once while the tour plays, so only say a short introduction.',
      parameters: object(
        { stops: { type: 'array', description: '2 to 8 stops, in a sensible order', items: object({ place: text('Place name with its city'), line: text('One or two sentences to show there, in the viewer\'s language') }, ['place', 'line']) } },
        ['stops'],
      ),
    },
    ...(sees
      ? [{ name: 'look_at_view', description: 'Get a picture of the map as it is now, to describe or explain what is visible: landforms, city shape, cloud or weather patterns.', parameters: object() }]
      : []),
    { name: 'look_up', description: 'Facts about a place, landmark or topic from Wikipedia.', parameters: object({ topic: text('What to look up') }, ['topic']) },
  ];
}

/** Where a tool's result carries a picture for the model, taken out before the result is sent. */
export const PICTURE = '__picture';

type Hit = { lat: number; lng: number; name: string; box?: [number, number, number, number] };

const json = async (url: string, init: RequestInit = {}): Promise<any> => {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000), ...init });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
};

/** Nominatim allows one request a second. */
let lastSearch = 0;
async function polite(url: string): Promise<any> {
  const wait = Math.max(0, lastSearch + 1100 - Date.now());
  lastSearch = Date.now() + wait;
  if (wait) await new Promise(r => setTimeout(r, wait));
  return json(url, { headers: { Accept: 'application/json' } });
}

async function geocode(place: string): Promise<Hit> {
  const hits = await polite(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(place)}`);
  const hit = hits?.[0];
  if (!hit) throw new Error(`No place found called "${place}"`);
  const [south, north, west, east] = (hit.boundingbox ?? []).map(Number);
  return {
    lat: Number(hit.lat),
    lng: Number(hit.lon),
    name: String(hit.display_name),
    ...([south, north, west, east].every(Number.isFinite) && east > west ? { box: [west, south, east, north] as [number, number, number, number] } : {}),
  };
}

const km = (aLat: number, aLng: number, bLat: number, bLng: number) => {
  const east = ((((aLng - bLng + 540) % 360) + 360) % 360) - 180;
  return 111 * Math.hypot(east * Math.cos((aLat * Math.PI) / 180), aLat - bLat);
};

export function mapActions(map: MapLibreMap, host: ActionHost): RunTool {
  type Pin = { marker: Marker; name: string; lat: number; lng: number };
  let pins: Pin[] = [];

  const drone = droneCamera(map);
  /** Counts tours, so that a stopped one does not carry on. */
  let tour = 0;
  const halt = () => {
    tour++;
    drone.stop();
  };
  // The viewer's own hand takes the controls back.
  for (const type of ['pointerdown', 'wheel', 'touchstart']) map.getCanvasContainer().addEventListener(type, halt, { passive: true });
  document.getElementById('drone-stop')?.addEventListener('click', halt);
  window.addEventListener('plane-3d-look', halt);

  const clearPins = () => {
    for (const pin of pins) pin.marker.remove();
    pins = [];
  };

  function addPin(name: string, lat: number, lng: number, note: string): number {
    const number = pins.length + 1;
    const dot = document.createElement('button');
    dot.type = 'button';
    dot.className = 'voice-pin';
    dot.textContent = String(number);
    dot.setAttribute('aria-label', name);
    dot.title = name;
    // Names and notes come from outside: set as text, never as markup.
    const card = document.createElement('div');
    card.className = 'voice-pin-card';
    const title = document.createElement('b');
    title.textContent = name;
    const about = document.createElement('p');
    about.textContent = note;
    card.append(title, about);
    const marker = new Marker({ element: dot }).setLngLat([lng, lat]).setPopup(new Popup({ offset: 18 }).setDOMContent(card)).addTo(map);
    pins.push({ marker, name, lat, lng });
    return number;
  }

  /** Every switch on the page: the Data layers rows and the Weather panel's layers. */
  function layers(): { id: string; name: string; button: HTMLButtonElement }[] {
    const rows = [...document.querySelectorAll<HTMLElement>('#data-toggles .data-toggle-row')].flatMap(row => {
      const button = row.querySelector<HTMLButtonElement>('button.data-toggle-btn');
      const name = row.querySelector('.data-name')?.textContent?.trim();
      return button?.id && name ? [{ id: button.id, name, button }] : [];
    });
    const weather = [...document.querySelectorAll<HTMLButtonElement>('button[data-act="layer"][data-layer]')].map(button => ({
      id: `weather:${button.dataset.layer}`,
      name: `Weather panel: ${button.getAttribute('aria-label')?.split(':')[0] ?? button.dataset.layer}`,
      button,
    }));
    return [...rows, ...weather];
  }
  const isOn = (button: HTMLButtonElement) => button.getAttribute('aria-pressed') === 'true';

  /** Moves the camera and waits until it has arrived. */
  function move(start: () => void): Promise<void> {
    window.dispatchEvent(new Event('stop-spin'));
    return new Promise(resolve => {
      const done = () => {
        clearTimeout(timer);
        map.off('moveend', done);
        resolve();
      };
      const timer = setTimeout(done, 6000);
      map.stop();
      map.on('moveend', done);
      start();
    });
  }

  async function goTo(place: string, zoom?: number): Promise<Record<string, unknown>> {
    const hit = await geocode(place);
    await move(() => {
      if (hit.box && zoom === undefined) map.fitBounds([[hit.box[0], hit.box[1]], [hit.box[2], hit.box[3]]], { padding: 80, maxZoom: 16, duration: 2800, essential: true });
      else map.flyTo({ center: [hit.lng, hit.lat], zoom: Math.max(1, Math.min(18, zoom ?? 12)), duration: 2800, essential: true });
    });
    return { arrived: hit.name, lat: hit.lat, lng: hit.lng };
  }

  async function markPlaces(category: string, radiusKm: number, contains: string): Promise<Record<string, unknown>> {
    const tags = CATEGORIES[category];
    if (!tags) return { error: `Unknown category. Use one of: ${Object.keys(CATEGORIES).join(', ')}` };
    if (map.getZoom() < 8) return { error: 'The view is too wide. Go to a city first.' };
    const { lat, lng } = map.getCenter().wrap();
    const radius = Math.round(Math.max(0.3, Math.min(25, radiusKm || 4)) * 1000);
    const around = `(around:${radius},${lat.toFixed(5)},${lng.toFixed(5)})`;
    const query = `[out:json][timeout:18];(${tags.map(tag => `nwr${tag}["name"]${around};`).join('')});out center 300;`;
    const data = await json('https://overpass-api.de/api/interpreter', { method: 'POST', body: new URLSearchParams({ data: query }) });
    const seen = new Set<string>();
    const found = (data.elements ?? [])
      .map((el: any) => {
        const tag = el.tags ?? {};
        return { name: String(tag['name:en'] ?? tag.name), lat: el.lat ?? el.center?.lat, lng: el.lon ?? el.center?.lon, tag };
      })
      .filter((p: any) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && p.name.toLowerCase().includes(contains.toLowerCase()))
      // Places with a Wikipedia or Wikidata entry are the better known ones; then the nearer.
      .sort((a: any, b: any) => Number(Boolean(b.tag.wikidata || b.tag.wikipedia)) - Number(Boolean(a.tag.wikidata || a.tag.wikipedia)) || km(lat, lng, a.lat, a.lng) - km(lat, lng, b.lat, b.lng))
      .filter((p: any) => !seen.has(p.name) && Boolean(seen.add(p.name)))
      .slice(0, 12);
    if (!found.length) return { pinned: [], note: 'OpenStreetMap has nothing of that kind there. Try a larger radius.' };
    clearPins();
    const pinned = found.map((p: any) => {
      const kind = p.tag.historic ?? p.tag.cuisine ?? p.tag.tourism ?? p.tag.amenity ?? p.tag.leisure ?? category;
      const detail = String(kind).replace(/[_;]/g, ' ');
      return { number: addPin(p.name, p.lat, p.lng, detail), name: p.name, detail, km: Number(km(lat, lng, p.lat, p.lng).toFixed(1)) };
    });
    window.dispatchEvent(new Event('stop-spin'));
    const bounds = pins.reduce(
      (b, p) => [Math.min(b[0]!, p.lng), Math.min(b[1]!, p.lat), Math.max(b[2]!, p.lng), Math.max(b[3]!, p.lat)],
      [180, 90, -180, -90],
    );
    map.fitBounds([[bounds[0]!, bounds[1]!], [bounds[2]!, bounds[3]!]], { padding: 100, maxZoom: 16, pitch: map.getPitch(), duration: 1500, essential: true });
    return { pinned };
  }

  async function weatherAt(place: string): Promise<Record<string, unknown>> {
    const at = place ? await geocode(place) : { ...map.getCenter().wrap(), name: 'middle of the view' };
    const data = await json(
      `https://api.open-meteo.com/v1/forecast?latitude=${at.lat.toFixed(4)}&longitude=${at.lng.toFixed(4)}&current=temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,wind_speed_10m,cloud_cover&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=3`,
    );
    return { place: at.name, units: data.current_units, now: data.current, daily: data.daily };
  }

  async function lookUp(topic: string): Promise<Record<string, unknown>> {
    const data = await json(
      `https://en.wikipedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrlimit=2&gsrsearch=${encodeURIComponent(topic)}&prop=extracts&exintro=1&explaintext=1&exchars=900`,
    );
    const pages = Object.values<any>(data.query?.pages ?? {}).sort((a, b) => a.index - b.index);
    return { results: pages.map(p => ({ title: p.title, summary: p.extract })) };
  }

  async function view(): Promise<Record<string, unknown>> {
    const { lat, lng } = map.getCenter().wrap();
    const zoom = map.getZoom();
    let place = 'the whole Earth';
    if (zoom >= 5) {
      try {
        const level = zoom < 8 ? 5 : zoom < 13 ? 10 : 14;
        place = (await polite(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=${level}&lat=${lat.toFixed(5)}&lon=${lng.toFixed(5)}`)).display_name ?? 'open sea';
      } catch {
        place = 'unknown';
      }
    }
    return {
      place,
      lat: Number(lat.toFixed(4)),
      lng: Number(lng.toFixed(4)),
      zoom: Number(zoom.toFixed(1)),
      layers_on: layers().filter(l => isOn(l.button)).map(l => l.name),
      pins: pins.map((p, i) => ({ number: i + 1, name: p.name })),
      viewer_time: new Date().toString(),
    };
  }

  async function setLayer(wanted: string, on: boolean): Promise<Record<string, unknown>> {
    const all = layers();
    const key = wanted.trim().toLowerCase();
    const layer = all.find(l => l.id.toLowerCase() === key || l.name.toLowerCase() === key) ?? all.find(l => l.name.toLowerCase().includes(key));
    if (!layer || !key) return { error: 'No such layer', layers: all.map(l => l.id) };
    if (layer.button.disabled) return { error: `${layer.name} cannot be switched right now` };
    // The buildings switch goes to New York from far out: come down where the viewer is instead.
    if (layer.id === 'city-3d' && on && !isOn(layer.button) && map.getZoom() < 14) {
      if (map.getZoom() >= 9) await move(() => map.flyTo({ zoom: 15.5, duration: 2000, essential: true }));
    }
    if (isOn(layer.button) !== on) layer.button.click();
    return { layer: layer.name, on: isOn(layers().find(l => l.id === layer.id)?.button ?? layer.button) };
  }

  /** Down to roof height and tilted, with the buildings up if asked for. */
  async function lowPass(buildings: boolean): Promise<void> {
    await move(() => map.flyTo({ zoom: Math.max(16, Math.min(17, map.getZoom())), pitch: 60, duration: 2200, essential: true }));
    const button = layers().find(l => l.id === 'city-3d')?.button;
    // The switch moves the camera itself, so wait for that before taking off.
    if (buildings && button && !button.disabled && !isOn(button)) await move(() => button.click());
  }

  async function droneView(place: string, speed: number, buildings: boolean): Promise<Record<string, unknown>> {
    halt();
    const mine = tour;
    const arrived = place ? await goTo(place, 16) : {};
    if (mine !== tour) return { stopped: true };
    await lowPass(buildings);
    if (mine !== tour) return { stopped: true };
    drone.orbit(speed);
    return { ...arrived, flying: true };
  }

  async function guidedTour(stops: unknown): Promise<Record<string, unknown>> {
    const list = (Array.isArray(stops) ? stops : [])
      .map((s: any) => ({ place: String(s?.place ?? '').trim(), line: String(s?.line ?? '').trim() }))
      .filter(s => s.place)
      .slice(0, 8);
    if (!list.length) return { error: 'Give the stops' };
    halt();
    const mine = tour;
    clearPins();
    const pause = (ms: number) => new Promise(r => setTimeout(r, ms));
    const play = async () => {
      for (const stop of list) {
        let hit: Hit;
        try {
          hit = await geocode(stop.place);
        } catch (error) {
          console.warn('[voice] tour', error);
          continue; // one place that cannot be found does not end the tour
        }
        if (mine !== tour) return;
        drone.stop();
        await move(() => map.flyTo({ center: [hit.lng, hit.lat], zoom: 16, pitch: 60, duration: 3500, essential: true }));
        if (mine !== tour) return;
        await lowPass(true);
        if (mine !== tour) return;
        addPin(stop.place, hit.lat, hit.lng, stop.line);
        const pin = pins[pins.length - 1]!;
        pin.marker.togglePopup();
        drone.orbit(8);
        // Long enough to read the line.
        await pause(Math.max(9000, stop.line.length * 70));
        if (mine !== tour) return;
        pin.marker.togglePopup();
      }
      drone.stop();
    };
    void play().catch(error => console.warn('[voice] tour', error));
    return { started: true, stops: list.map(s => s.place) };
  }

  /** The map's own picture, small enough to send. */
  async function lookAtView(): Promise<Record<string, unknown>> {
    // Google's terms allow its 3D tiles to be looked at by people only, not analysed by machine.
    if (document.querySelector('.city-3d-credit:not([hidden])'))
      return { error: "Google's 3D imagery may not be analysed by AI. Switch city-3d off, then look again." };
    const image = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The map did not draw')), 4000);
      // The drawing can only be read in the same frame it is made.
      map.once('render', () => {
        clearTimeout(timer);
        const source = map.getCanvas();
        const scale = Math.min(1, 1024 / Math.max(source.width, source.height));
        const small = document.createElement('canvas');
        small.width = Math.round(source.width * scale);
        small.height = Math.round(source.height * scale);
        small.getContext('2d')!.drawImage(source, 0, 0, small.width, small.height);
        resolve(small.toDataURL('image/jpeg', 0.8));
      });
      map.triggerRepaint();
    });
    return { picture: 'attached', about: await view(), [PICTURE]: image };
  }

  const run: RunTool = async (name, args) => {
    const str = (key: string) => (typeof args[key] === 'string' ? (args[key] as string).trim() : '');
    const number = (key: string) => (Number.isFinite(Number(args[key])) && args[key] !== null && args[key] !== '' ? Number(args[key]) : undefined);
    const truth = (key: string) => args[key] === true || args[key] === 'true';
    // Anything that moves the camera takes over from the drone and the tour.
    if (['go_to', 'move_camera', 'mark_places', 'mark_place', 'go_to_mark', 'spin_globe'].includes(name)) halt();
    switch (name) {
      case 'drone_view':
        return droneView(str('place'), number('speed') ?? 6, args.buildings !== false && args.buildings !== 'false');
      case 'stop_flying':
        halt();
        return { stopped: true };
      case 'guided_tour':
        return guidedTour(args.stops);
      case 'look_at_view':
        return lookAtView();
      case 'get_view':
        return view();
      case 'list_layers':
        return { layers: layers().map(l => ({ id: l.id, name: l.name, on: isOn(l.button) })) };
      case 'set_layer':
        return setLayer(str('layer'), truth('on'));
      case 'all_layers_off': {
        const on = layers().filter(l => isOn(l.button) && !l.button.disabled);
        for (const l of on) l.button.click();
        return { switched_off: on.map(l => l.name) };
      }
      case 'go_to':
        return goTo(str('place'), number('zoom'));
      case 'move_camera':
        await move(() =>
          map.easeTo({
            zoom: map.getZoom() + (number('zoom_by') ?? 0),
            bearing: map.getBearing() + (number('turn_by') ?? 0),
            pitch: Math.max(0, Math.min(70, number('tilt') ?? map.getPitch())),
            duration: 900,
            essential: true,
          }),
        );
        return { zoom: map.getZoom(), bearing: map.getBearing(), tilt: map.getPitch() };
      case 'spin_globe':
        window.dispatchEvent(new Event(truth('on') ? 'start-spin' : 'stop-spin'));
        return { spinning: truth('on') };
      case 'set_map_look': {
        const index = host.looks.indexOf(str('look'));
        const button = document.querySelectorAll<HTMLButtonElement>('#looks > button')[index];
        if (index < 0 || !button) return { error: `Use one of: ${host.looks.join(', ')}` };
        button.click();
        return { look: str('look') };
      }
      case 'set_visual_filter':
        return host.setFilter(str('filter')) ? { filter: str('filter') } : { error: 'That filter is not available' };
      case 'mark_places':
        return markPlaces(str('category'), number('radius_km') ?? 4, str('name_contains'));
      case 'mark_place': {
        const hit = await geocode(str('place'));
        const n = addPin(str('place'), hit.lat, hit.lng, str('note') || hit.name);
        await move(() => map.flyTo({ center: [hit.lng, hit.lat], zoom: Math.max(map.getZoom(), 15), duration: 2200, essential: true }));
        return { number: n, found: hit.name };
      }
      case 'go_to_mark': {
        const pin = pins[(number('number') ?? 0) - 1];
        if (!pin) return { error: 'No pin with that number' };
        await move(() => map.flyTo({ center: [pin.lng, pin.lat], zoom: 16.5, duration: 2200, essential: true }));
        return { at: pin.name };
      }
      case 'clear_marks':
        clearPins();
        return { cleared: true };
      case 'get_weather':
        return weatherAt(str('place'));
      case 'look_up':
        return lookUp(str('topic'));
      default:
        return { error: `Unknown action ${name}` };
    }
  };

  // The assistant is told what went wrong, so it can say so.
  return async (name, args) => {
    try {
      return await run(name, args ?? {});
    } catch (error) {
      console.warn('[voice]', name, error);
      return { error: error instanceof Error ? error.message : String(error) };
    }
  };
}
