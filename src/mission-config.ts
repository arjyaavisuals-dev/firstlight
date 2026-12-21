// What the viewer chooses for an escort mission: the two airports, the lead plane, the formation and
// each escort's model, paint and height; plus the airport list the pickers search. Pure, so it can be
// tested; mission-panel.ts draws the controls and mission.ts acts on the choices.
import {
  DEFAULT_FORMATION, DEFAULT_SPACING, MAX_ESCORTS, clampSpacing, isFormationId, isStack,
  type FormationId, type Stack,
} from './formation';
import { DEFAULT_WARP, isWarp, type Warp } from './mission-flight';

export type PaintId = 'stock' | 'gunmetal' | 'desert' | 'navy' | 'forest' | 'crimson';

/** Paints are a tint over the model's own colours; stock leaves it as it came. */
export const PAINTS: readonly { id: PaintId; label: string; color: string | null }[] = [
  { id: 'stock', label: 'Stock', color: null },
  { id: 'gunmetal', label: 'Gunmetal', color: '#8b95a3' },
  { id: 'desert', label: 'Desert', color: '#d2bd92' },
  { id: 'navy', label: 'Navy', color: '#5b7aa8' },
  { id: 'forest', label: 'Forest', color: '#6d8a5a' },
  { id: 'crimson', label: 'Crimson', color: '#d4554a' },
];

export const isPaintId = (v: unknown): v is PaintId => PAINTS.some(p => p.id === v);

/** The tint for a paint, or null for stock (or anything unknown). */
export const paintColor = (id: unknown): string | null => PAINTS.find(p => p.id === id)?.color ?? null;

export type EscortConfig = {
  /** The id of one of the manifest's escort models; '' is the first. */
  model: string;
  paint: PaintId;
  stack: Stack;
};

export type MissionConfig = {
  /** ICAO codes of the two airports. */
  from: string;
  to: string;
  /** The id of one of the manifest's lead models; '' is the first. */
  lead: string;
  formation: FormationId;
  spacing: number;
  /** A choice for each of the MAX_ESCORTS places; the formation flies as many of them as it has places for, from the first. */
  escorts: EscortConfig[];
  warp: Warp;
};

export const DEFAULT_FROM = 'KJFK';
export const DEFAULT_TO = 'EGLL';

const defaultEscort = (): EscortConfig => ({ model: '', paint: 'stock', stack: 0 });

export function defaultConfig(): MissionConfig {
  return {
    from: DEFAULT_FROM,
    to: DEFAULT_TO,
    lead: '',
    formation: DEFAULT_FORMATION,
    spacing: DEFAULT_SPACING,
    escorts: Array.from({ length: MAX_ESCORTS }, defaultEscort),
    warp: DEFAULT_WARP,
  };
}

const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const AIRPORT_CODE = /^[A-Z0-9]{3,4}$/;

function code(v: unknown, fallback: string): string {
  const c = typeof v === 'string' ? v.trim().toUpperCase() : '';
  return AIRPORT_CODE.test(c) ? c : fallback;
}

const modelId = (v: unknown): string => (typeof v === 'string' ? v.trim().slice(0, 40) : '');

function parseEscort(raw: unknown): EscortConfig {
  const r = record(raw);
  return {
    model: modelId(r.model),
    paint: isPaintId(r.paint) ? r.paint : 'stock',
    stack: isStack(r.stack) ? r.stack : 0,
  };
}

/** A config from whatever was saved (or nothing): every field that is missing or wrong is the default. A save from when there were two escorts gets the default for the others. */
export function parseConfig(raw: unknown): MissionConfig {
  const r = record(raw);
  const d = defaultConfig();
  const escorts = Array.isArray(r.escorts) ? r.escorts : [];
  return {
    from: code(r.from, d.from),
    to: code(r.to, d.to),
    lead: modelId(r.lead),
    formation: isFormationId(r.formation) ? r.formation : d.formation,
    spacing: clampSpacing(r.spacing),
    escorts: Array.from({ length: MAX_ESCORTS }, (_, i) => parseEscort(escorts[i])),
    warp: isWarp(r.warp) ? r.warp : d.warp,
  };
}

// ── Airports ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export type AirportLike = { iata: string; icao: string; name: string; city: string; country: string; lat: number; lng: number };

export type AirportChoice = AirportLike & {
  /** What the picker shows and matches on: "JFK — New York (John F Kennedy)". */
  label: string;
};

/** The airports as the picker lists them: those with a real position, once each, by city. */
export function airportChoices(byIcao: Record<string, AirportLike>): AirportChoice[] {
  const seen = new Set<string>();
  const out: AirportChoice[] = [];
  for (const a of Object.values(byIcao)) {
    if (!a || !a.icao || seen.has(a.icao)) continue;
    if (!Number.isFinite(a.lat) || !Number.isFinite(a.lng) || Math.abs(a.lat) > 90) continue;
    seen.add(a.icao);
    out.push({ ...a, label: `${a.iata || a.icao} — ${a.city} (${a.name})` });
  }
  return out.sort((x, y) => x.city.localeCompare(y.city, 'en') || x.name.localeCompare(y.name, 'en'));
}

/**
 * The airport that what was typed means: a whole label, a code, a city that has one airport, or the
 * start of a label that fits only one. null when it fits none or several, so a half-typed word never
 * picks an airport by guesswork.
 */
export function findAirport(list: readonly AirportChoice[], text: string): AirportChoice | null {
  const t = text.trim().toLowerCase();
  if (!t) return null;
  const exact = list.find(a => a.label.toLowerCase() === t || a.icao.toLowerCase() === t || (a.iata !== '' && a.iata.toLowerCase() === t));
  if (exact) return exact;
  const city = list.filter(a => a.city.toLowerCase() === t);
  if (city.length === 1) return city[0];
  const starts = list.filter(a => a.label.toLowerCase().startsWith(t) || a.city.toLowerCase().startsWith(t));
  return starts.length === 1 ? starts[0] : null;
}

/** The airport with this ICAO code, if the list has it. */
export const airportByIcao = (list: readonly AirportChoice[], icao: string): AirportChoice | null =>
  list.find(a => a.icao === icao) ?? null;
