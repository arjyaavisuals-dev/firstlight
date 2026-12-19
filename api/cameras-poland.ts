// Poland's cameras for the Traffic cameras layer, ported from Aegis Martin. Keyless:
//   - nadmorski24.pl, about 70 live HLS cameras on the Baltic coast and in Pomerania
//     (beaches, piers, harbours, town squares, crossings, falcon nests), all streamed
//     from ls.tkchopin.pl
//   - Słupsk city hall, one motion-JPEG camera on the city's own server
//
// The list is fixed, so there is nothing to fetch: this is its own function only so the
// page can ask for it separately, like the US and Korean lists. Aegis Martin also lists a
// Gdańsk YouTube embed; the video panel plays HLS and stills only, so it is left out.

const POLAND_ID = 6_000_000_000;
const TZ = 'Europe/Warsaw';
const STREAM = 'https://ls.tkchopin.pl/live';
const AGENCY = 'nadmorski24.pl';

type Camera = { id: number; agency: string; tz: string; name: string; road: string; lat: number; lng: number; video?: string; image?: string; code: string };

// [nadmorski24 number, lat, lng, name, stream name on ls.tkchopin.pl]
const NADMORSKI: [number, number, number, string, string][] = [
  [2, 54.48052014236284, 18.564330339431766, 'Gdynia - Orłowo', 'gdynia_orlowo_plaza_obrotowa'],
  [3, 54.35191693108313, 18.658819198608402, 'Gdańsk - Stare Miasto, Motława', 'gdansk_olowianka_widok_motlawa_obrotowa'],
  [4, 54.82870259306066, 17.94723987579346, 'Białogóra - Plaża', 'bialogora_plaza_obrotowa'],
  [5, 54.61055943936092, 18.181536197662357, 'Bolszewo - Skrzyżowanie Zamostna/DW468', 'bolszewo_skrzyzowanie_k6_zamostna_static'],
  [6, 54.77307471900191, 18.02515268325806, 'Brzyno - Przystań', 'brzyno_przystan_j_zarnowieckie_static'],
  [7, 54.75998068704836, 18.50546926259995, 'Chałupy - Przystań', 'chalupy_molo_obrotowa'],
  [8, 54.829468912628776, 18.087283372879032, 'Dębki - ul. Morska', 'debki_ulica_morska_static'],
  [9, 54.83304075870433, 18.08807730674744, 'Dębki - Plaża', 'debki_plaza_static'],
  [10, 54.833043848399754, 18.08834552764893, 'Dębki - Plaża (kamera obrotowa)', 'debki_plaza_obrotowa'],
  [11, 54.368183549741005, 18.778617382049564, 'Gdańsk - Górki Zachodnie NCŻ', 'gdansk_gorki_zachodnie_ncz_obrotowa'],
  [12, 54.34760851181469, 18.648573160171512, 'Gdańsk - Teatr Szekspirowski', 'gdansk_centrum_teatr_szekspirowski_obrotowa'],
  [13, 54.51774365884892, 18.55496406555176, 'Gdynia - Przystań jachtowa', 'gdynia_marina_obrotowa'],
  [14, 54.51878364838858, 18.55346202850342, 'Gdynia - Molo Południowe', 'gdynia_al_jana_pawla_nabrzerze_pomorskie_obrotowa'],
  [15, 53.83392279530925, 18.82345318794251, 'Gniew - Panorama miasta', 'gniew_widok_rynek_wieza_kosciola_static'],
  [16, 53.82994016522363, 18.837003707885746, 'Gniew - Zakole Wisły', 'gniew_widok_zakole_wisly_obrotowa'],
  [17, 54.752331515437675, 18.38520169258118, 'Gnieżdżewo - Rondo', 'gniezdzewo_rondo_obrotowa'],
  [18, 54.604935923129695, 18.801383972167972, 'Hel - Bulwar Nadmorski', 'hel_bulwar_nadmorski_obrotowa'],
  [19, 54.61098194842774, 18.801593184471134, 'Hel - ul. Dworcowa', 'hel_skrzyzowanie_dworcowa_przybyszewskiego_static'],
  [20, 54.697063520549094, 18.66937637329102, 'Jastarnia - Molo', 'jastarnia_molo_static'],
  [21, 54.706028002542894, 18.657799959182743, 'Jastarnia - Rondo', 'jastarnia_rondo_static'],
  [22, 54.83543829125787, 18.305261135101322, 'Jastrzębia Góra - Plaża', 'jastrzebiagora_plaza_static'],
  [23, 54.68189502493287, 18.71078968048096, 'Jurata - Molo', 'jurata_molo_static'],
  [24, 54.83227450693353, 18.209259510040287, 'Karwia - Plaża', 'karwia_plaza_static'],
  [25, 54.77908955902161, 18.16372632980347, 'Krokowa - Rondo', 'krokowa_rondo_obrotowa'],
  [26, 54.77761068435877, 18.06357264518738, 'Lubkowo - Przystań', 'lubkowo_przystan_wies_static'],
  [27, 54.723275645706956, 18.41391742229462, 'Puck - Plaża, Przystań, Molo', 'puck_molo_port_jachtowy_obrotowa'],
  [28, 54.72291626555111, 18.414008617401127, 'Puck - Molo', 'puck_molo_static'],
  [29, 54.7204575, 18.4112916, 'Puck - Stary Rynek', 'puck_stary_rynek_static'],
  [30, 54.60303742264476, 18.355594279211747, 'Reda - Gniazdo pustułek', 'reda_gniazdo_pustulek_static'],
  [31, 54.60523420648384, 18.34751129150391, 'Reda - Skrzyżowanie', 'reda_skrzyzowanie_pucka_k6_obrotowa'],
  [32, 54.44615123082206, 18.570799827575687, 'Sopot - Molo', 'sopot_molo_skwer_kuracyjny_obrotowa'],
  [33, 54.44928282456209, 18.568353652954105, 'Sopot - Plaża, Małe Molo', 'sopot_plaza_male_molo_obrotowa'],
  [34, 54.60262415303196, 18.22790622711182, 'Wejherowo - Filharmonia Kaszubska', 'wejherowo_filharmonia_static'],
  [35, 54.60293488245544, 18.299982547760013, 'Wejherowo - ul. Orzeszkowej', 'wejherowo_skrzyzowanie_orzeszkowej_k6_static'],
  [36, 54.60189082218993, 18.23940753936768, 'Wejherowo - Plac Jakuba Wejhera', 'wejherowo_plac_jakuba_obrotowa'],
  [37, 54.60356876312585, 18.261272907257084, 'Wejherowo - ul. Rybacka', 'wejherowo_skrzyzowanie_rybacka_k6_static'],
  [38, 54.79970463706625, 18.399116992950443, 'Władysławowo - Aleja Gwiazd Sportu', 'wladyslawowo_aleja_gwiazd'],
  [39, 54.79545257447648, 18.412077426910404, 'Władysławowo - Widok na Bałtyk', 'wladyslawowo_widok_na_baltyk_z_wiezy_domu_rybaka_static'],
  [40, 54.7818349, 18.4435644, 'Władysławowo - Małe Morze', 'wladyslawowo_kemping_male_morze_molo_obrotowa'],
  [41, 54.800827106961634, 18.404776453971866, 'Władysławowo - Plaża', 'wladyslawowo_plaza_obrotowa'],
  [42, 54.79448149526527, 18.409320116043094, 'Władysławowo - Półwysep Helski', 'wladyslawowo_widok_na_polwysep_helski_z_wiezy_static'],
  [43, 54.79743177198074, 18.41489911079407, 'Władysławowo - Port', 'wladyslawowo_port_nabrzeze_static'],
  [44, 54.79012990801725, 18.408751487731937, 'Władysławowo - Rondo', 'wladyslawowo_rondo_gdanska_starowiejska_obrotowa'],
  [46, 54.75949472440226, 18.504651188850406, 'Chałupy - FunSurf', 'chalupy_szkolka_funsurf'],
  [47, 53.834074748257535, 18.82712004092468, 'Gniew - Zamek', 'gniew_widok_na_zamek_static'],
  [49, 54.6016686, 18.2396967, 'Wejherowo - Plac Jakuba Wejhera, Fontanna', 'wejherowo_rynek_fontanna_obrotowa'],
  [50, 54.83276268514629, 18.088002204895023, 'Dębki - Widok z wieży', 'debki_wieza_rybaczowka_obrotowa'],
  [52, 53.46979741054067, 18.732097148895267, 'Grudziądz - Widok na Wisłę', 'grudziadz_wisla_static'],
  [54, 54.7217755, 18.4110611, 'Puck - Zatoka Pucka', 'puck_wieza_kosciola_zatokapucka_obrotowa'],
  [55, 54.600417905932005, 18.341621160507206, 'Reda - Jara, panorama miasta', 'reda_jara_static'],
  [56, 54.59200821169998, 18.227348327636722, 'Wejherowo - Panorama miasta', 'wejherowo_wzgorze_wolnosci_obrotowa'],
  [82, 54.7183419, 18.0523041, 'Gniewino - Kaszubskie Oko', 'gniewino_kaszubskie_oko_obrotowa'],
  [83, 54.715113, 18.6336011, 'Jastarnia - Kemping Maszoperia', 'jastarnia_kemping_maszoperia_obrotowa'],
  [84, 54.741680322686186, 18.059549331665043, 'Nadole - Przystań', 'nadole_przystan_obrotowa'],
  [88, 54.757668443190546, 18.078432083129886, 'Lubkowo - DPS, Przystań', 'lubkowo_przystan_dps_obrotowa'],
  [91, 54.18634432098426, 15.553550720214846, 'Kołobrzeg - Port', 'kolobrzeg_port_static'],
  [94, 54.60124759316259, 18.36521923542023, 'Reda - MPCK Koksik, gniazdo sokoła', 'reda_koksik_gniazdo_obrotowa'],
  [95, 54.60116990780972, 18.365643024444584, 'Reda - MPCK Koksik, gniazdo sokoła platforma', 'reda_koksik_gniazdo_static'],
  [96, 54.808043565519235, 18.382616043090824, 'Chłapowo - Bałtyk z kempingu Lazurowe', 'wladyslawowo_kemping_lazurowe_obrotowa'],
  [99, 54.69959621848603, 18.683205842971805, 'Jastarnia - Plaża, Dom Zdrojowy', 'jastarnia_plaza_dom_zdrojowy_obrotowa'],
  [100, 54.76172948523679, 18.497194647789005, 'Chałupy - Kite.pl', 'chalupy6_szkolka_kitepl'],
  [101, 53.906145847299236, 14.236114025115969, 'Świnoujście - Centrum', 'swinoujscie_centrum_obrotowa'],
  [103, 54.609807610910956, 18.256509304046634, 'Wejherowo - OPEC, gniazdo sokoła', 'wejherowo_opec_gniazdo_static'],
  [104, 54.60968334040826, 18.256552219390873, 'Wejherowo - OPEC, gniazdo sokoła platforma', 'wejherowo_opec_gniazdo_obrotowa'],
  [105, 54.615088756567886, 18.178760111331943, 'Bolszewo - ArtPark', 'bolszewo_artpark_static'],
  [106, 54.63222601228011, 18.504356145858768, 'Rewa - Surfstacja', 'rewa_surf_stacja_obrotowa'],
  [108, 54.56474, 18.3830754, 'Rumia - Wzgórze Markowca', 'rumia_wzgorze_markowca_obrotowa'],
  [110, 54.08211474414523, 18.74384385582091, 'Tczew - GPEC, gniazdo sokoła (wnętrze)', 'tczew_gpec_gniazdo_wnetrze_720P'],
  [111, 54.082146213160655, 18.743844264094125, 'Tczew - GPEC, gniazdo sokoła', 'tczew_gpec_gniazdo_podest_720P'],
  [10113, 54.44848747234753, 18.577804576303542, 'Sopot - Widok z mola', 'sopot_molo_meridian_obrotowa'],
  [10114, 54.75885708303593, 18.507906806608744, 'Chałupy - Solar EASY/SURF', 'easysurf_1080P'],
];

const CAMERAS: Camera[] = [
  ...NADMORSKI.map(([n, lat, lng, name, stream]): Camera => ({
    id: POLAND_ID + n,
    agency: AGENCY,
    tz: TZ,
    name,
    road: '',
    lat,
    lng,
    video: `${STREAM}/${stream}/playlist.m3u8`,
    code: `PL ${String(n).padStart(4, '0')}`,
  })),
  {
    id: POLAND_ID + 900_001,
    agency: 'Urząd Miasta Słupsk',
    tz: TZ,
    name: 'Słupsk - Centrum (Ratusz)',
    road: '',
    lat: 54.46474539073614,
    lng: 17.026874823866272,
    // The city publishes a motion-JPEG feed, not HLS: the panel shows it as a picture it asks for again every few seconds.
    image: 'https://www.slupsk.pl/kamera2',
    code: 'PL SLUPSK',
  },
];

export async function GET() {
  // Fixed list: cache hard.
  return Response.json(CAMERAS, { headers: { 'Cache-Control': 'public, s-maxage=86400, stale-while-revalidate=604800' } });
}
