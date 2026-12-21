// The escort mission. The viewer picks two airports, a lead aircraft and up to four escorts; a made-up
// flight then follows the great circle between the airports at cruise, and the 3D view (plane-3d.ts) shows
// it: the lead plane with the escorts holding formation round it. Takeoff and landing are left out: the
// flight starts at cruise and stops at the far airport.
//
// This file connects the pieces: the choices (mission-panel.ts, mission-config.ts), the flight's clock
// (mission-flight.ts, mission-route.ts) and the 3D view, which asks for the plane's pose every frame
// and draws the escorts from the formation maths (formation.ts).
import { AIRPORTS_BY_ICAO } from '../api/_airports';
import { escortCount } from './formation';
import type { EscortSetup, Plane3D } from './plane-3d';
import type { Pose } from './plane-3d-camera';
import {
  airportByIcao, airportChoices, defaultConfig, paintColor, parseConfig, type MissionConfig,
} from './mission-config';
import { CRUISE_KT, createFlight, type Flight } from './mission-flight';
import { createMissionPanel } from './mission-panel';
import { createRoute } from './mission-route';
import { choicesFor, loadManifest, pickChoice, PLACEHOLDER_CHOICE, type ModelChoice } from './plane-3d-models';

const STORAGE_KEY = 'firstlight.mission';
/** How often the card's progress is refreshed, ms. */
const STATUS_EVERY_MS = 250;
/** The camera starts further back than for one plane, so the escorts are in the picture. */
const CAMERA_DISTANCE = 1.7;

function loadConfig(): MissionConfig {
  try {
    return parseConfig(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? 'null'));
  } catch {
    return defaultConfig();
  }
}

function saveConfig(config: MissionConfig): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    /* storage may be off: the choices are then only for this visit */
  }
}

export function addMission(view3d: Plane3D): void {
  const airports = airportChoices(AIRPORTS_BY_ICAO);
  let leads: ModelChoice[] = [PLACEHOLDER_CHOICE];
  let escorts: ModelChoice[] = [PLACEHOLDER_CHOICE];
  let config = loadConfig();
  let flight: Flight | null = null;
  let leg = '';
  let flying = false;
  let timer = 0;
  /** The time of the last frame, so the flight advances by how long a frame took. */
  let lastFrame: number | null = null;

  /** Where the plane is at a frame: the flight moves on by the time since the last one. */
  const drive = (now: number): Pose | null => {
    if (!flight) return null;
    flight.step(lastFrame === null ? 0 : (now - lastFrame) / 1000);
    lastFrame = now;
    return flight.pose();
  };

  /** Give the 3D view the lead, the escorts and the clock as the choices now stand. */
  function apply(): void {
    view3d.setLead(pickChoice(leads, config.lead)?.entry ?? null);
    const setup: EscortSetup = {
      formation: config.formation,
      spacing: config.spacing,
      // Only as many escorts as the formation has places for, from the first.
      escorts: config.escorts.slice(0, escortCount(config.formation)).map(e => ({
        entry: pickChoice(escorts, e.model)?.entry ?? null,
        tint: paintColor(e.paint),
        stack: e.stack,
      })),
    };
    view3d.setEscorts(setup);
    flight?.setWarp(config.warp);
  }

  function report(): void {
    if (!flying || !flight) return;
    // If the view was closed by something else, the mission is over with it.
    if (!view3d.isOn()) {
      end();
      return;
    }
    panel.setStatus({
      route: leg,
      progress: flight.progress(),
      remainingM: flight.remainingM(),
      etaS: flight.etaS(),
      arrived: flight.arrived(),
      paused: flight.paused(),
    });
  }

  function launch(next: MissionConfig): void {
    config = next;
    saveConfig(config);
    const from = airportByIcao(airports, config.from);
    const to = airportByIcao(airports, config.to);
    const route = from && to ? createRoute(from, to) : null;
    if (!from || !to || !route) {
      panel.setMessage('Pick two different airports from the list.');
      return;
    }
    panel.setMessage(null);
    // Let go of any plane the 3D view is following, and stop the globe turning.
    window.dispatchEvent(new Event('mission-start'));
    window.dispatchEvent(new Event('stop-spin'));
    if (view3d.isOn()) view3d.exit();

    flight = createFlight(route);
    flight.setWarp(config.warp);
    leg = `${from.iata || from.icao} → ${to.iata || to.icao}`;
    lastFrame = null;
    const start = flight.pose();
    view3d.enter(
      { lng: start.lng, lat: start.lat, altM: start.altM, headingDeg: start.headingDeg, speedKt: CRUISE_KT, onGround: false, typeCode: '', helicopter: false },
      { drive, lead: pickChoice(leads, config.lead)?.entry ?? null, distance: CAMERA_DISTANCE },
    );
    apply();
    flying = true;
    panel.setMode('flying');
    // The card steps aside so the formation is in clear view; the Escort button brings it back.
    panel.close();
    report();
    timer = window.setInterval(report, STATUS_EVERY_MS);
  }

  function end(): void {
    window.clearInterval(timer);
    timer = 0;
    flying = false;
    flight = null;
    leg = '';
    view3d.setEscorts(null);
    view3d.exit();
    panel.setMode('idle');
  }

  const panel = createMissionPanel({
    airports,
    config,
    onChange: next => {
      config = next;
      saveConfig(config);
      if (flying) apply();
    },
    onLaunch: launch,
    onEnd: end,
    onPause: paused => {
      flight?.setPaused(paused);
      report();
    },
    onRestart: () => {
      flight?.restart();
      flight?.setPaused(false);
      lastFrame = null;
      report();
    },
  });

  // The models the manifest offers arrive a moment after the page does.
  void loadManifest().then(manifest => {
    leads = choicesFor(manifest, 'lead');
    escorts = choicesFor(manifest, 'escort');
    panel.setModels(leads, escorts);
    if (flying) apply();
  });

  // Escape leaves the mission, as it leaves the 3D view; with the card open and no flight, it closes the card.
  window.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    const t = e.target as HTMLElement | null;
    // In a box or a list, Escape closes its suggestions, not the mission.
    if (t && /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) return;
    if (flying) end();
    else if (panel.isOpen()) panel.close();
  });
}
