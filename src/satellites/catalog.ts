// Turns the feed's answers into satellites: names, numbers, owners and classes.
import { classify, type ClassId } from './classes';
import { ORGANISATIONS, SATCAT_COUNTRIES } from './owners';
import type { Elements } from './worker';

/** The groups loaded when the layer starts, in order of precedence. Starlink waits to be asked for. */
export const CORE_GROUPS = [
  'stations', 'military', 'visual', 'gps-ops', 'glo-ops', 'galileo', 'geo', 'resource', 'weather', 'planet', 'sar', 'science', 'classified',
];

export type Feed = {
  gp?: (string | number)[][];
  satcat?: Record<string, string[]>;
  tle?: [string, string, string][];
};

/** One UCS record: [operator, owner country, purpose]. */
export type Ucs = Map<number, [string, string, string]>;

export type Satellite = {
  noradId: number;
  name: string;
  cosparId: string;
  classId: ClassId;
  owner: string;
  operator: string;
  purpose: string;
  inclination: number;
  /** Minutes an orbit. */
  period: number;
  elements: Elements;
  groups: string[];
};

export function readUcs(pack: { strings: Record<string, string[]>; records: number[][] }): Ucs {
  const { operator = [], operatorCountry = [], purpose = [] } = pack.strings;
  return new Map(pack.records.map(([id, a, b, c]) => [id, [operator[a] ?? '', operatorCountry[b] ?? '', purpose[c] ?? '']]));
}

const regions = new Intl.DisplayNames(['en'], { type: 'region' });

export function ownerName(code: string): string {
  if (!code) return '';
  const country = SATCAT_COUNTRIES[code];
  if (country) return regions.of(country) ?? code;
  return ORGANISATIONS[code] ?? code;
}

/** Adds a group's satellites to the catalog and returns the ones that are new. */
export function addGroup(catalog: Map<number, Satellite>, group: string, feed: Feed, ucs: Ucs): Satellite[] {
  type Row = { noradId: number; name: string; cosparId: string; inclination: number; period: number; elements: Elements; year?: number };
  const rows: Row[] = [];
  for (const g of feed.gp ?? []) {
    const [id, name, cosparId, epoch, meanMotion, ecc, inc, raan, argp, anomaly, bstar, dot, ddot] = g;
    rows.push({
      noradId: Number(id), name: String(name), cosparId: String(cosparId), inclination: Number(inc), period: 1440 / Number(meanMotion),
      year: Number(String(cosparId).slice(0, 4)) || undefined,
      elements: {
        omm: {
          NORAD_CAT_ID: id, OBJECT_NAME: name, OBJECT_ID: cosparId, EPOCH: epoch, MEAN_MOTION: meanMotion, ECCENTRICITY: ecc,
          INCLINATION: inc, RA_OF_ASC_NODE: raan, ARG_OF_PERICENTER: argp, MEAN_ANOMALY: anomaly, BSTAR: bstar,
          MEAN_MOTION_DOT: dot, MEAN_MOTION_DDOT: ddot,
        },
      },
    });
  }
  for (const [name, line1, line2] of feed.tle ?? []) {
    const short = Number(line1.slice(9, 11));
    const year = line1.slice(9, 11).trim() ? (short >= 57 ? 1900 + short : 2000 + short) : undefined;
    rows.push({
      noradId: Number(line1.slice(2, 7)), name, year,
      cosparId: year ? `${year}-${line1.slice(11, 17).trim()}` : '',
      inclination: Number(line2.slice(8, 16)), period: 1440 / Number(line2.slice(52, 63)),
      elements: { line1, line2 },
    });
  }

  const added: Satellite[] = [];
  for (const row of rows) {
    const held = catalog.get(row.noradId);
    if (held) {
      held.groups.push(group);
      continue;
    }
    const [objectType, status, owner, launch] = feed.satcat?.[row.noradId] ?? [];
    const [operator = '', country = '', purpose = ''] = ucs.get(row.noradId) ?? [];
    const starlink = group === 'starlink';
    const { year, ...rest } = row;
    const classId = classify({
      noradId: row.noradId, name: row.name, groups: [group], purpose, objectType, status,
      launchYear: Number(launch?.slice(0, 4)) || year,
    });
    // Debris and dead objects are not shown.
    if (classId === null) continue;
    const satellite: Satellite = {
      ...rest,
      owner: starlink ? 'United States' : ownerName(owner ?? '') || country,
      operator: starlink ? 'SpaceX' : operator,
      purpose: starlink ? 'Communications' : purpose,
      groups: [group],
      classId,
    };
    catalog.set(row.noradId, satellite);
    added.push(satellite);
  }
  return added;
}
