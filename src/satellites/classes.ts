// Which class an object in orbit belongs to. Ported from God's Eye View
// (src/layers/satellites/classify.js and classes.js), Copyright (c) 2026 Bilawal Sidhu,
// MIT License: https://github.com/bilawalsidhu/gods-eye-view
//
// The evidence, strongest first: SATCAT's object type and status, the UCS database's
// purpose, the name, then the CelesTrak group the elements came in.

export const CLASSES = {
  stations: { label: 'Stations', color: '#fff6e5' },
  imaging: { label: 'Imaging', color: '#4fd8ff' },
  nav: { label: 'Navigation', color: '#5fe3c0' },
  telecom: { label: 'Telecom', color: '#c89bff' },
  starlink: { label: 'Starlink', color: '#54697f' },
  probes: { label: 'Probes', color: '#9fb3c4' },
  debris: { label: 'Debris', color: '#7d7468' },
  classified: { label: 'Classified', color: '#ff7aa8' },
} as const;

export type ClassId = keyof typeof CLASSES;

export type Subject = {
  noradId: number;
  name: string;
  /** Every group the object came in, the first being the one it is shown under. */
  groups: string[];
  purpose?: string;
  objectType?: string;
  status?: string;
  launchYear?: number;
};

const STATION = /^(ISS\b|TIANGONG|TIANHE|WENTIAN|MENGTIAN|CSS\b|SHENZHOU|TIANZHOU|SOYUZ|PROGRESS|CREW DRAGON|DRAGON|CYGNUS|STARLINER|HTV\b|AXIOM)/i;
const IMAGING =
  /^(SENTINEL|LANDSAT|WORLDVIEW|LEGION[ -]?\d|GEOEYE|PLEIADES|SPOT[ -]\d|ICEYE|CAPELLA|UMBRA|FLOCK|SKYSAT|PELICAN|TANAGER|SUPERDOVE|DOVE\b|NOAA[ -]?\d|GOES|METEOSAT|METOP|HIMAWARI|FENGYUN|FY-?\d|GAOFEN|JILIN|SUPERVIEW|KOMPSAT|RADARSAT|RCM-|TERRA\b|AQUA\b|SUOMI NPP|JPSS|CARTOSAT|RESOURCESAT|RISAT|EOS-\d|ALOS|COSMO-SKYMED|CSG-|TERRASAR|TANDEM-X|PAZ\b|SAOCOM|KANOPUS|RESURS|METEOR-M|ELEKTRO-L|ARKTIKA-M|YAOGAN|NUSAT|NEWSAT|BLACKSKY|GLOBAL-\d|GHGSAT|LEMUR|HAIYANG|HY-\d|ZIYUAN|ZY-\d|TIANHUI|SWOT|ICESAT|GRACE|CRYOSAT|SMAP|SMOS|PROBA-V|DEIMOS|THEOS|GOKTURK|EROS|OFEQ|OPTSAT|PRISMA|ENMAP|NISAR|BIOMASS|EARTHCARE|FORMOSAT|CBERS|AMAZONIA|SICH|DMSP|ELECTRO)/i;
const NAV = /^(NAVSTAR|GPS\b|GLONASS|GSAT0|GALILEO|BEIDOU|QZS|IRNSS|NVS-)/i;
const TELECOM =
  /^(ONEWEB|IRIDIUM|GLOBALSTAR|ORBCOMM|INTELSAT|IS-\d|SES[ -]?\d|ASTRA|EUTELSAT|INMARSAT|VIASAT|ECHOSTAR|DIRECTV|SIRIUS|XM-|TDRS|KUIPER|LYNK|BLUEBIRD|O3B|TELESAT|ANIK|NIMIQ|AMAZONAS|HISPASAT|ARABSAT|NILESAT|TURKSAT|YAMAL|EXPRESS-|CHINASAT|ZHONGXING|APSTAR|ASIASAT|THAICOM|MEASAT|JCSAT|SUPERBIRD|OPTUS|SKYNET|WGS|MUOS|AEHF|MILSTAR|QIANFAN|GUOWANG|SPACEMOBILE|GONETS|MERIDIAN|LUCH|RADUGA|SKYTERRA|TERRESTAR|SPACEWAY|HYLAS|ARSAT|AMOS|BADR|KA-SAT|YAHSAT|THURAYA|SICRAL|GOVSAT)/i;

const GROUP_CLASS: Record<string, ClassId> = {
  starlink: 'starlink', resource: 'imaging', weather: 'imaging', planet: 'imaging', sar: 'imaging',
  'gps-ops': 'nav', 'glo-ops': 'nav', galileo: 'nav', geo: 'telecom', science: 'probes',
};

export function classify(s: Subject, nowYear = new Date().getUTCFullYear()): ClassId {
  if (s.noradId === 25544) return 'stations';
  const name = s.name.trim();
  const recent = s.launchYear !== undefined && nowYear - s.launchYear < 2;
  if (s.objectType === 'R/B' || s.objectType === 'DEB') return 'debris';
  if (s.objectType === 'UNK' && !recent) return 'debris';
  if (!s.objectType && /\bR\/B\b|\bDEB\b|\bAKM\b|ROCKET BODY/i.test(name)) return 'debris';
  if (!s.objectType && s.groups[0] === 'classified' && /\s(?:R|RK|COVER)$|\bCENTAUR\b/i.test(name)) return 'debris';
  if (s.status === '-' || s.status === 'D') return 'debris';
  if (s.groups[0] === 'classified') return 'classified';
  if (STATION.test(name)) return 'stations';
  if (/^STARLINK/i.test(name)) return 'starlink';

  const purpose = s.purpose && !/^unknown$/i.test(s.purpose) ? s.purpose : '';
  if (/earth observation|earth\/space observation|earth science|meteorolog|surveillance/i.test(purpose)) return 'imaging';
  if (/navigation|positioning/i.test(purpose)) return 'nav';
  if (/communications/i.test(purpose)) return 'telecom';
  if (purpose) return 'probes';

  if (IMAGING.test(name)) return 'imaging';
  if (NAV.test(name)) return 'nav';
  if (TELECOM.test(name)) return 'telecom';
  // A decades-old payload with no status and no recognisable job is presumed dead.
  if (s.objectType && (s.status === '' || s.status === '?') && s.launchYear !== undefined && nowYear - s.launchYear >= 20) {
    return 'debris';
  }
  // A mission group says more than the geostationary orbit group.
  const group = [...s.groups.filter(g => g !== 'geo'), ...s.groups.filter(g => g === 'geo')].find(g => GROUP_CLASS[g]);
  return group ? GROUP_CLASS[group] : 'probes';
}
