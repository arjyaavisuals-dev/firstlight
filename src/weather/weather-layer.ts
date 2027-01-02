// A weather layer: one observed product (rain radar, lightning density, satellite infrared) with its own
// row of controls. Ported from Bilawal-gods-eye (src/layers/weather/index.js). The original is a Cesium
// layer inside an application shell; this one is the same logic on a MapLibre map: the same products, text,
// legends, altitude opacity, history playback through the weather clock, source and age lines.
import type { Map as MapLibreMap } from 'maplibre-gl';
import { insideExtent, weatherDisplay, weatherSourceName } from './weather-display';
import {
  GLOBAL_INFRARED_MAX_GAP_MS,
  LIGHTNING_MAX_GAP_MS,
  RADAR_MAX_GAP_MS,
  REGIONAL_INFRARED_MAX_GAP_MS,
  atLeastFrameSpacing,
  moveWorldTime,
  type WeatherClock,
} from './weather-clock';
import { RADAR_MANUAL_ALTITUDE_FLOOR, cameraHeightM, lightningAltitudeOpacityFactor, radarAltitudeOpacityFactor } from './weather-altitude';
import { createWeatherRendering, type WeatherRendering } from './weather-rendering';
import type { WeatherFeed, WeatherProduct, WeatherSnapshot } from './weather-source';
import { formatScaleLabel, formatUtcDayMonth, msg, t, translateFeedError } from './weather-text';

type Stops = ReadonlyArray<readonly [string, string]>;

const STOPS: Stops = [
  ['10', '#00ecec'],
  ['20', '#0000f6'],
  ['30', '#00c800'],
  ['40', '#ffff00'],
  ['50', '#ff9000'],
  ['60', '#dc0000'],
  ['70', '#ff00ff'],
  ['80', '#05ede0'],
];
const LIGHTNING_STOPS: Stops = [
  ['0.1', '#FFFFCC'],
  ['1', '#FFA400'],
  ['5', '#FF4500'],
  ['10', '#FF0000'],
  ['50', '#FF00FF'],
  ['100', '#4000C0'],
  ['200', '#00C7FF'],
  ['300+', '#00FF00'],
];

type Kind = {
  feedKind: 'radar' | 'lightning' | 'satellite';
  name: string;
  icon: string;
  updateInterval: number;
  alpha: number;
  lightAlpha: number;
  gapMs: number;
  delayMs: number;
  label: () => string;
  heading: () => string;
  coverage: () => string;
  region: () => string;
  units: () => string;
  stops: Stops;
  blurb: (value: string) => string;
  viewCoverage: () => string;
  infoTitle: () => string;
  chip?: () => string;
  chipTitle?: () => string;
};

// What each product names, paces and says. Text is a function so it is translated when the row is built.
const satellite = (own: Pick<Kind, 'gapMs' | 'delayMs' | 'heading' | 'coverage' | 'region' | 'chip' | 'chipTitle'>): Kind => ({
  feedKind: 'satellite',
  name: 'Satellite clouds',
  icon: '☁',
  updateInterval: 120_000,
  alpha: 0.7,
  lightAlpha: 0.4,
  label: () => t('Satellite clouds'),
  units: () => '',
  stops: [],
  blurb: () => '',
  viewCoverage: () => t('View coverage'),
  infoTitle: () =>
    t(
      'GOES-19/18 longwave infrared Band 14 regional; NESDIS global longwave mosaic. Clouds only dims everything but bright, cold cloud tops; a brightness filter, not a cloud mask. Coverage and freshness differ by region.',
    ),
  ...own,
});

const KINDS: Record<WeatherProduct, Kind> = {
  radar: {
    feedKind: 'radar',
    name: 'Rain radar',
    icon: '◉',
    updateInterval: 120_000,
    alpha: 0.48,
    lightAlpha: 0.28,
    gapMs: RADAR_MAX_GAP_MS,
    delayMs: 20 * 60_000,
    label: () => t('Rain radar · US'),
    heading: () => t('RADAR REFLECTIVITY · dBZ'),
    coverage: () => t('Contiguous US · gaps ≠ no rain'),
    region: () => 'CONUS',
    units: () => 'dBZ',
    stops: STOPS,
    blurb: value => t('{value} dBZ radar reflectivity', { value }),
    viewCoverage: () => t('View US radar'),
    infoTitle: () =>
      t(
        'NOAA MRMS radar echoes indicate precipitation patterns, not rain rate, a storm warning or a future forecast. Native source approximately 1 km; display is limited to level 8. Frames use exact advertised observation times.',
      ),
  },
  lightning: {
    feedKind: 'lightning',
    name: 'Lightning density',
    icon: 'ϟ',
    updateInterval: 600_000,
    alpha: 0.8,
    lightAlpha: 0.4,
    gapMs: LIGHTNING_MAX_GAP_MS,
    delayMs: 45 * 60_000,
    label: () => t('Lightning density · 15 min'),
    heading: () => t('LIGHTNING DENSITY · 15 min accumulation'),
    coverage: () => t('Americas + Pacific · not individual strikes'),
    region: () => t('Americas + Pacific'),
    units: () => t('strikes/km²/min ×10³'),
    stops: LIGHTNING_STOPS,
    blurb: value => t('{value} strikes/km²/min ×10³ (15-minute density)', { value }),
    viewCoverage: () => t('View Americas & Pacific'),
    infoTitle: () =>
      t(
        'NOAA/NWS 15-minute lightning density derived from Vaisala NLDN/GLD360. Coverage 110°E across the Pacific/Americas to 0°, 25°S–80°N. Not a live strike count, global coverage or a safety warning.',
      ),
  },
  'clouds-regional': satellite({
    gapMs: REGIONAL_INFRARED_MAX_GAP_MS,
    delayMs: 20 * 60_000,
    heading: () => t('GOES INFRARED · ~5 min'),
    coverage: () => t('North America · infrared imagery'),
    region: () => t('North America'),
    chip: () => t('N. America'),
    chipTitle: () => t('GOES regional clouds; approximately 5-minute updates'),
  }),
  clouds: satellite({
    gapMs: GLOBAL_INFRARED_MAX_GAP_MS,
    delayMs: 240 * 60_000,
    heading: () => t('GLOBAL INFRARED · hourly'),
    coverage: () => t('60°S–60°N · typically 2–3 h delayed'),
    region: () => t('Global · 60°S–60°N'),
    chip: () => t('Global'),
    chipTitle: () => t('Hourly global mosaic; usually 2–3 hours delayed'),
  }),
};

const utc = (value: string | null | undefined): string => (value ? `${formatUtcDayMonth(value)} ${value.slice(11, 16)} UTC` : t('Unavailable'));

/** What a layer that has not built its own clock yet reads: live, no frames. */
export type WeatherParams = {
  opacity?: 'light' | 'strong';
  infrared?: number | 'full' | 'filtered';
  product?: WeatherProduct;
  focus?: boolean;
  play?: boolean;
  latest?: boolean;
  step?: number;
};

export type Chip = { id: string; label: string; active?: boolean; params: WeatherParams; title?: string; disabled?: boolean };
export type RangeControl = { id: string; param: string; min: number; max: number; step: number; value: number; label: string; unit: string; ariaLabel: string; commitOnChange: boolean };
export type Setting = { id: string; label: string; chips: Chip[]; range?: RangeControl };
export type LegendEntry = { label: string; color: string; blurb: string };
export type RowControls = {
  readout: boolean;
  summary: {
    label: string;
    coverage: string;
    shownTime: string | null | undefined;
    maxGapMinutes: number;
    detail: string;
    status: string | null;
    units: string;
    unitsVerbatim?: boolean;
    settings: Setting[];
    actions: Chip[];
  };
  chips: Chip[];
  legend: LegendEntry[];
  info: string;
  infoTitle: string;
};
export type LayerStats = {
  count: number;
  countLabel: string;
  lastUpdate: number | null;
  atMs?: number;
  loading: boolean;
  error: string | null;
  stale: boolean;
  source: string;
  sourceVerbatim?: boolean;
  observedAt: string | null | undefined;
};

export type WeatherLayer = {
  id: string;
  name: string;
  icon: string;
  source: string;
  updateInterval: number;
  init(): void;
  enable(): void;
  disable(): void;
  isEnabled(): boolean;
  update(options?: { signal?: AbortSignal }): Promise<boolean>;
  setParams(params?: WeatherParams): void;
  getParams(): Record<string, unknown>;
  getRowControls(): RowControls;
  getStats(): LayerStats;
  setLayerOpacity(value: number): void;
  setAutoManaged(value: boolean): void;
  getDiagnostics(): Record<string, unknown>;
  destroy(): void;
};

/**
 * A per-application observation layer. Its time is the weather clock's, so a layer opened away from live
 * shows its imagery at that time; one opened live shows the latest. Its frames follow `clock`, a weather
 * clock several layers share. The feed may name its source with `sourceName(kind)`, `kind` being 'radar',
 * 'lightning' or 'satellite'; NOAA nowCOAST is named otherwise.
 */
export function createWeatherLayer({
  map,
  feed,
  clock,
  id = 'weather-radar',
  onChange = () => {},
  createRendering = createWeatherRendering,
}: {
  map: MapLibreMap;
  feed: WeatherFeed;
  clock: WeatherClock;
  id?: string;
  onChange?: () => void;
  createRendering?: typeof createWeatherRendering;
}): WeatherLayer {
  if (typeof feed?.getSnapshot !== 'function') throw new TypeError('Weather requires a snapshot source');
  const radar = id === 'weather-radar';
  const lightning = id === 'weather-lightning';
  const isSatellite = !radar && !lightning;
  let product: WeatherProduct = radar ? 'radar' : lightning ? 'lightning' : 'clouds-regional';
  const kind = () => KINDS[product];
  // A feed may name the source behind each product; a name that fails leaves the built-in one.
  let sourceName: string | null = null;
  try {
    sourceName = weatherSourceName(feed.sourceName?.(kind().feedKind)) ?? null;
  } catch (cause) {
    console.warn('[weather] source name unavailable:', cause);
  }
  let opacity: 'light' | 'strong' = 'strong';
  let infrared = 100;
  let layerOpacity = 1;
  let autoManaged = false;
  let lastAppliedAlpha: number | null = null;
  let rendering: WeatherRendering | null = null;
  let manifest: WeatherSnapshot | null = null;
  let request: AbortController | null = null;
  let enabled = false;
  let loading = false;
  let generation = 0;
  let error: string | null = null;
  let removeCamera: (() => void) | null = null;
  let unregisterClock: (() => void) | null = null;
  let frameRequest: AbortController | null = null;
  let noFrame = false;
  let destroyed = false;
  const motion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;

  const baseAlpha = () => (opacity === 'light' ? kind().lightAlpha : kind().alpha);
  const effectiveAlpha = () => {
    const base = baseAlpha();
    const floor = autoManaged ? 0 : RADAR_MANUAL_ALTITUDE_FLOOR;
    const height = cameraHeightM(map);
    const alt = radar ? radarAltitudeOpacityFactor(height, { manualFloor: floor }) : product === 'lightning' ? lightningAltitudeOpacityFactor(height, { manualFloor: floor }) : 1;
    return base * alt * layerOpacity;
  };
  const syncAlpha = ({ force = false } = {}) => {
    if (!rendering) return;
    const next = effectiveAlpha();
    if (!force && lastAppliedAlpha !== null && Math.abs(next - lastAppliedAlpha) <= 1e-4) return;
    lastAppliedAlpha = next;
    rendering.setAlpha(next);
  };
  // A product's own gap, and the delay after which its latest frame reads late. A feed whose frames come
  // further apart holds each frame, and waits for the next, as long as its frames are apart.
  const maxGap = () => atLeastFrameSpacing(kind().gapMs, manifest?.times ?? []);
  const clockState = () => clock.getState();
  const isLatest = () => clockState().mode === 'latest';
  const notify = () => onChange();
  const shownTime = () => (noFrame ? null : rendering?.getDiagnostics().time);
  const suspended = () => Boolean(document.hidden || motion?.matches);
  // The row and readout follow the time through the panel; the clock only steers prefetching here.
  const onClock = () => {
    if (!clock.getState().advancing || suspended()) rendering?.cancelPrefetch();
    notify();
  };
  const unsubscribeClock = clock.subscribe(onClock);
  // Ages and delays are measured from the time the layer shows: the clock's time at a past time, the wall clock while live.
  const worldNow = () => {
    const shared = clockState();
    return shared.mode === 'history' && shared.target ? Date.parse(shared.target) : Date.now();
  };
  const observationDelayed = () => Boolean(manifest?.latest && worldNow() - Date.parse(manifest.latest) > atLeastFrameSpacing(kind().delayMs, manifest.times ?? []));

  /** Forget the frames: abort their requests and drop the shown imagery and the manifest. */
  const dropFrames = () => {
    ++generation;
    frameRequest?.abort();
    frameRequest = null;
    noFrame = false;
    request?.abort();
    request = null;
    rendering?.cancelPrefetch();
    rendering?.clear();
    manifest = null;
    loading = false;
    error = null;
  };
  const onVisibility = () => {
    if (suspended()) rendering?.cancelPrefetch();
    void clock.refresh();
    notify();
  };
  const onStyle = () => {
    if (!rendering || !enabled) return;
    ++generation;
    rendering.rehome();
    syncAlpha({ force: true });
    notify();
  };

  async function applyClockTime(time: string | null, { signal }: { signal: AbortSignal }): Promise<boolean> {
    if (!enabled || signal.aborted) return false;
    if (time !== null) return show(time, signal);
    ++generation;
    frameRequest?.abort();
    frameRequest = null;
    noFrame = true;
    rendering?.setHidden(true);
    loading = Boolean(request && !request.signal.aborted);
    notify();
    return true;
  }
  function registerClock() {
    if (unregisterClock || !rendering || !enabled) return;
    unregisterClock = clock.register({
      id,
      get maxGapMs() {
        return maxGap();
      },
      getTimes: () => manifest?.times ?? [],
      getShownTime: () => shownTime() ?? null,
      apply: applyClockTime,
      isSuspended: suspended,
    });
  }
  async function warmNext(time: string) {
    if (!enabled || suspended() || !clockState().advancing || !rendering || !manifest) return;
    // The world plays on past the newest frame, never round to the first.
    const times = manifest.times ?? [];
    const next = times[times.indexOf(time) + 1];
    if (!next) return;
    try {
      await rendering.prefetch(manifest, next, isSatellite ? { infrared } : {});
    } catch {
      // Speculative work must not change the displayed frame or playback state.
    }
  }
  async function show(time: string, signal?: AbortSignal): Promise<boolean> {
    if (!enabled || !rendering || !manifest?.times?.includes(time)) return false;
    signal?.throwIfAborted();
    frameRequest?.abort();
    const controller = new AbortController();
    frameRequest = controller;
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    const owner = ++generation;
    loading = true;
    notify();
    try {
      const ok = await rendering.setFrame(manifest, time, { signal: controller.signal, ...(isSatellite ? { infrared } : {}) });
      if (owner !== generation || !enabled || controller.signal.aborted) return false;
      if (ok) {
        noFrame = false;
        rendering.setHidden(false);
        void warmNext(time);
      }
      error = ok ? null : msg('Frame unavailable; previous observation retained');
      return ok;
    } catch {
      if (owner === generation && !controller.signal.aborted) error = msg('Weather imagery unavailable');
      return false;
    } finally {
      signal?.removeEventListener('abort', abort);
      if (frameRequest === controller) frameRequest = null;
      if (owner === generation) {
        loading = Boolean(request && !request.signal.aborted);
        notify();
        if (isLatest()) void clock.refresh();
      }
    }
  }

  const layer: WeatherLayer = {
    id,
    name: kind().name,
    icon: kind().icon,
    source: sourceName ?? 'NOAA nowCOAST · OBSERVED',
    updateInterval: kind().updateInterval,
    init() {
      rendering = createRendering({ map, id, onChange: notify });
      syncAlpha({ force: true });
      map.on('style.load', onStyle);
      document.addEventListener('visibilitychange', onVisibility);
      motion?.addEventListener?.('change', onVisibility);
      registerClock();
    },
    isEnabled: () => enabled,
    enable() {
      // Destroyed, the layer stays off.
      if (destroyed) return;
      enabled = true;
      syncAlpha();
      if (!removeCamera) {
        // A turning globe ends a move every frame: the panel is told twice a second at most.
        let pending = 0;
        const onMove = () => {
          syncAlpha();
          if (pending) return;
          pending = window.setTimeout(() => {
            pending = 0;
            notify();
          }, 500);
        };
        // The zoom moves the opacity (radar and lightning fade by height); a move changes the row's readouts.
        const onZoom = () => syncAlpha();
        map.on('moveend', onMove);
        map.on('zoom', onZoom);
        removeCamera = () => {
          window.clearTimeout(pending);
          map.off('moveend', onMove);
          map.off('zoom', onZoom);
        };
      }
      registerClock();
      notify();
    },
    disable() {
      // Who switched the layer on is Smart Layers' to say (`setAutoManaged`), and stays as it said across a disable and the enable that follows.
      enabled = false;
      removeCamera?.();
      removeCamera = null;
      unregisterClock?.();
      unregisterClock = null;
      dropFrames();
      notify();
    },
    async update({ signal } = {}) {
      if (!enabled) return false;
      request?.abort();
      const controller = new AbortController();
      if (signal?.aborted) controller.abort(signal.reason);
      request = controller;
      const abort = () => controller.abort(signal?.reason);
      signal?.addEventListener('abort', abort, { once: true });
      loading = true;
      notify();
      try {
        signal?.throwIfAborted();
        const snapshot = await feed.getSnapshot({ product, signal: controller.signal });
        if (!enabled || controller.signal.aborted || request !== controller) return enabled && !signal?.aborted && request !== controller;
        if (snapshot.unavailable) {
          error = msg('Weather source unavailable; previous observation retained');
          return true;
        }
        manifest = snapshot;
        error = null;
        // The shown frame may stay; its credit follows the refreshed manifest.
        rendering?.updateSnapshot(snapshot);
        await clock.refresh();
        if (isLatest() && request === controller && !controller.signal.aborted && snapshot.latest) await show(snapshot.latest, controller.signal);
        return enabled && !signal?.aborted && (!controller.signal.aborted || request !== controller);
      } catch (cause) {
        if (controller.signal.aborted || request !== controller) return enabled && !signal?.aborted && request !== controller;
        error = (cause as Error)?.message || msg('Weather unavailable');
        return true;
      } finally {
        signal?.removeEventListener('abort', abort);
        if (request === controller) {
          request = null;
          loading = Boolean(rendering?.getDiagnostics().loading);
          notify();
        }
      }
    },
    setParams(params = {}) {
      const nextInfrared = isSatellite ? (params.infrared === 'full' ? 0 : params.infrared === 'filtered' ? 100 : params.infrared) : null;
      const infraredChanged = isSatellite && typeof nextInfrared === 'number' && Number.isInteger(nextInfrared) && nextInfrared >= 0 && nextInfrared <= 100 && nextInfrared !== infrared;
      if (infraredChanged) infrared = nextInfrared as number;
      if (params.opacity === 'light' || params.opacity === 'strong') {
        opacity = params.opacity;
        syncAlpha({ force: true });
      }
      if (isSatellite && (params.product === 'clouds' || params.product === 'clouds-regional') && params.product !== product) {
        product = params.product;
        dropFrames();
        void clock.refresh();
        if (enabled) void layer.update();
      }
      if (infraredChanged && enabled && manifest) {
        if (!isLatest()) void clock.refresh();
        else {
          // The strength is part of every tile's address, so the frame is made again at the new one. The shown
          // frame stays on screen until it is in, then goes: clearing it first left the map bare while it loaded.
          noFrame = false;
          void show(shownTime() || manifest.latest || '');
        }
      }
      if (params.focus === true && enabled && manifest?.bounds) {
        const b = weatherDisplay(manifest).extent ?? (lightning ? { west: 110, south: -25, east: 0, north: 80 } : manifest.bounds);
        // A layer that flies the camera somewhere stops the turning first.
        window.dispatchEvent(new Event('stop-spin'));
        // West greater than east crosses the antimeridian: the box goes on past 180.
        const east = b.west > b.east ? b.east + 360 : b.east;
        map.fitBounds(
          [
            [b.west, b.south],
            [east, b.north],
          ],
          { padding: 48, maxZoom: 6, duration: motion?.matches ? 0 : 1400 },
        );
      }
      // Time is the clock's: these move it as its controls do, and every layer that follows it moves along. A
      // step goes through every shown observation's frames, and this row's own even while it is suspended. Play
      // does nothing while every observation it would show is suspended (reduced motion, a hidden page).
      if (enabled)
        moveWorldTime(clock.world, [...clock.getTimeline(), ...(manifest?.times ?? [])], params, clock.getState().products.some(({ suspended: held }) => !held));
      notify();
    },
    getParams() {
      return radar ? { opacity } : isSatellite ? { product, opacity, infrared } : { product, opacity };
    },
    getRowControls() {
      const shared = clockState();
      const followLatest = isLatest();
      // Source-described text is data: shown as is.
      const display = weatherDisplay(manifest);
      const missing =
        noFrame && shared.mode === 'history' && shared.products.find(entry => entry.id === id)?.selected === null
          ? maxGap() / 60_000 < 60
            ? t('No frame within {gap} min of {time}', { gap: Math.round(maxGap() / 60_000), time: utc(shared.target) })
            : t('No frame within {gap} h of {time}', { gap: Math.round(maxGap() / 360_000) / 10, time: utc(shared.target) })
          : null;
      const time = shownTime();
      const relation = shared.mode === 'history' && time && shared.target ? (Date.parse(time) === Date.parse(shared.target) ? 'synced' : Date.parse(time) < Date.parse(shared.target) ? 'nearest' : '') : '';
      const times = manifest?.times || [];
      const index = time ? times.indexOf(time) : -1;
      const current = index >= 0;
      const age = time ? Math.max(0, Math.floor((worldNow() - Date.parse(time)) / 60000)) : null;
      const lag = age === null ? '' : age >= 60 ? t('{hours}h {minutes}m ago', { hours: Math.floor(age / 60), minutes: age % 60 }) : t('{minutes}m ago', { minutes: age });
      const diagnostic = rendering?.getDiagnostics();
      // Errors are stored in English (stats, diagnostics); shown translated.
      const problem = error || diagnostic?.error;
      const shownProblem = problem ? translateFeedError(problem) : null;
      const b = manifest?.bounds;
      const { lng: lon, lat } = map.getCenter().wrap();
      const outside = Boolean(b && (lon < b.west || lon > b.east || lat < b.south || lat > b.north || (display.extent ? !insideExtent(display.extent, lon, lat) : lightning && lon > 0 && lon < 110)));
      let detail = time ? t('{state} · {time} · {lag}', { state: followLatest ? t('Observed') : t('History'), time: utc(time), lag }) : missing ? t('Observation unavailable') : t('Waiting for observation');
      if (relation === 'synced') detail = t('{detail} · synced', { detail });
      else if (relation === 'nearest') detail = t('{detail} · nearest', { detail });
      const infoHeading = radar && display.units !== undefined ? t('RADAR · {units}', { units: display.units }) : kind().heading();
      const infoTime = time
        ? `${t('{state}: {time}', { state: followLatest ? t('Latest observation') : t('History'), time: utc(time) })}\n${[
            lag,
            current && !followLatest ? t('frame {index}/{total}', { index: index + 1, total: times.length }) : '',
            loading ? t('loading') : '',
          ]
            .filter(Boolean)
            .join(' · ')}`
        : [t('Observation: unavailable'), loading ? t('loading') : ''].filter(Boolean).join(' · ');
      const coverageLine = display.coverage ?? kind().coverage();
      const infoCoverage = lightning ? `${coverageLine}\n${display.units === undefined ? t('Color: strikes/km²/min ×10³') : t('Color: {units}', { units: display.units })}` : coverageLine;
      const stops: Stops = display.legend ?? kind().stops;
      const infoMotion = motion?.matches ? t('Reduced motion · history playback unavailable') : '';
      const chips: Chip[] = [
        ...(isSatellite
          ? (['clouds-regional', 'clouds'] as const).map(value => ({
              id: value,
              label: KINDS[value].chip?.() ?? value,
              active: product === value,
              params: { product: value },
              title: KINDS[value].chipTitle?.(),
            }))
          : []),
        ...(isSatellite
          ? [
              { id: 'filtered', label: t('Clouds only'), active: infrared === 100, params: { infrared: 100 }, title: t('Apply the full cloud brightness key; 100% filter strength') },
              { id: 'full', label: t('Full'), active: infrared === 0, params: { infrared: 0 }, title: t('Show the complete infrared image; 0% filter strength') },
            ]
          : []),
        ...(['light', 'strong'] as const).map(value => ({
          id: `opacity-${value}`,
          label: value === 'light' ? t('Soft') : t('Vivid'),
          active: opacity === value,
          params: { opacity: value },
          title: t('Image opacity; does not alter the observed values'),
        })),
        {
          id: 'coverage',
          label: display.coverage !== undefined || display.extent !== undefined ? t('View coverage') : kind().viewCoverage(),
          disabled: !manifest,
          params: { focus: true },
        },
      ];
      const controls: RowControls = {
        readout: true,
        summary: {
          label: kind().label(),
          coverage: display.coverage ?? kind().region(),
          shownTime: time,
          maxGapMinutes: Math.round(maxGap() / 60_000),
          detail,
          status:
            missing ||
            shownProblem ||
            (observationDelayed() ? t('Source observations delayed') : manifest?.stale ? t('Cached source') : loading ? t('Loading next frame…') : outside ? t('Map center outside coverage') : null),
          units: display.units ?? kind().units(),
          // Source units are data: the panel shows them untranslated.
          ...(display.units !== undefined ? { unitsVerbatim: true } : {}),
          settings: [],
          actions: [],
        },
        chips,
        legend: stops.map(([label, color]) => ({
          label: String(label),
          color,
          blurb: display.legend ? `${formatScaleLabel(label)} ${display.units}` : kind().blurb(formatScaleLabel(label)),
        })),
        info: `${infoHeading}\n${infoTime}${missing ? `\n${missing}` : ''}${manifest?.stale ? `\n${t('Cached source metadata')}` : ''}${shownProblem ? `\n${shownProblem}` : ''}\n${infoCoverage}${outside ? `\n${t('Map center is outside source coverage')}` : ''}${infoMotion ? `\n${infoMotion}` : ''}`,
        infoTitle: display.info ?? kind().infoTitle(),
      };
      controls.summary.settings = [
        ...(isSatellite
          ? [
              { id: 'region', label: t('REGION'), chips: controls.chips.filter(({ params }) => params.product) },
              {
                id: 'image',
                label: t('IMAGE'),
                chips: controls.chips.filter(({ params }) => params.infrared !== undefined),
                range: {
                  id: 'cloud-filter',
                  param: 'infrared',
                  min: 0,
                  max: 100,
                  step: 1,
                  value: infrared,
                  label: t('FILTER'),
                  unit: '%',
                  ariaLabel: t('Cloud filter strength'),
                  commitOnChange: true,
                },
              },
            ]
          : []),
        { id: 'opacity', label: t('OPACITY'), chips: controls.chips.filter(({ params }) => params.opacity) },
      ];
      controls.summary.actions = controls.chips.filter(({ id: chip }) => chip === 'coverage');
      return controls;
    },
    getStats() {
      const { source } = weatherDisplay(manifest);
      const shown = shownTime();
      return {
        count: shown ? 1 : 0,
        countLabel: isLatest() ? t('Observed') : t('History'),
        lastUpdate: shown ? Date.parse(shown) : null,
        // At a past time the frame's age counts from that time, as the layer's own readout does, not from the wall clock.
        ...(clockState().mode === 'history' ? { atMs: worldNow() } : {}),
        loading,
        error: error || rendering?.getDiagnostics().error || null,
        stale: Boolean(manifest?.stale || observationDelayed()),
        // Source text is data: the panel shows it untranslated.
        ...(source === undefined && sourceName === null ? { source: 'NOAA nowCOAST' } : { source: source ?? sourceName ?? 'NOAA nowCOAST', sourceVerbatim: true }),
        observedAt: shown,
      };
    },
    setLayerOpacity(value) {
      const clamped = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 1;
      if (clamped === layerOpacity) return;
      layerOpacity = clamped;
      syncAlpha();
    },
    setAutoManaged(value) {
      const next = Boolean(value);
      if (next === autoManaged) return;
      autoManaged = next;
      syncAlpha();
    },
    getDiagnostics() {
      const shared = clockState();
      return {
        ...rendering?.getDiagnostics(),
        effectiveAlpha: lastAppliedAlpha,
        autoManaged,
        playing: shared.advancing,
        followLatest: isLatest(),
        clock: { mode: shared.mode, target: shared.target, playing: shared.advancing },
        historyFrames: manifest?.times?.length || 0,
      };
    },
    destroy() {
      destroyed = true;
      layer.disable();
      unsubscribeClock();
      map.off('style.load', onStyle);
      motion?.removeEventListener?.('change', onVisibility);
      document.removeEventListener('visibilitychange', onVisibility);
      rendering?.destroy();
      rendering = null;
    },
  };
  return layer;
}
