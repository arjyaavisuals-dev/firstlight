// Ground heights for the photorealistic tiles that need no Cesium terrain. Approximate, in metres:
// [lng, lat, height of the low ground above sea level, height of sea level above the ellipsoid].
// The two added together are the ground above the ellipsoid.
type City = [number, number, number, number];

export const CITIES: City[] = [
  // Spain and Portugal
  [-3.7, 40.42, 610, 51], // Madrid
  [2.17, 41.39, 12, 49], // Barcelona
  [-0.38, 39.47, 15, 50], // Valencia
  [-5.98, 37.39, 10, 49], // Seville
  [-2.93, 43.26, 10, 50], // Bilbao
  [-4.42, 36.72, 10, 46], // Malaga
  [-0.89, 41.65, 200, 51], // Zaragoza
  [-9.14, 38.72, 20, 54], // Lisbon
  [-8.61, 41.15, 50, 56], // Porto
  // Europe
  [12.5, 41.9, 25, 48], // Rome
  [9.19, 45.46, 120, 47], // Milan
  [12.33, 45.44, 1, 44], // Venice
  [11.26, 43.77, 50, 46], // Florence
  [14.27, 40.85, 15, 47], // Naples
  [13.4, 52.52, 35, 40], // Berlin
  [9.99, 53.55, 8, 40], // Hamburg
  [11.58, 48.14, 515, 46], // Munich
  [8.68, 50.11, 100, 48], // Frankfurt
  [4.9, 52.37, 0, 43], // Amsterdam
  [4.35, 50.85, 40, 45], // Brussels
  [16.37, 48.21, 170, 44], // Vienna
  [14.42, 50.09, 190, 45], // Prague
  [19.04, 47.5, 105, 43], // Budapest
  [21.01, 52.23, 90, 33], // Warsaw
  [8.54, 47.37, 408, 48], // Zurich
  [12.57, 55.68, 5, 36], // Copenhagen
  [18.07, 59.33, 10, 24], // Stockholm
  [10.75, 59.91, 10, 39], // Oslo
  [24.94, 60.17, 10, 18], // Helsinki
  [-6.26, 53.35, 10, 56], // Dublin
  [-3.19, 55.95, 50, 52], // Edinburgh
  [-2.24, 53.48, 40, 51], // Manchester
  [23.73, 37.98, 80, 39], // Athens
  [28.98, 41.01, 20, 37], // Istanbul
  // More of Europe: Spain, France and Monaco
  [-3.6, 37.18, 680, 50], // Granada
  [2.65, 39.57, 15, 49], // Palma
  [4.84, 45.76, 170, 50], // Lyon
  [5.37, 43.3, 20, 50], // Marseille
  [1.44, 43.6, 145, 50], // Toulouse
  [7.26, 43.7, 10, 49], // Nice
  [-0.58, 44.84, 10, 48], // Bordeaux
  [3.06, 50.63, 25, 44], // Lille
  [-1.55, 47.22, 15, 49], // Nantes
  [7.75, 48.58, 140, 48], // Strasbourg
  // Britain
  [-1.89, 52.48, 140, 49], // Birmingham
  [-4.25, 55.86, 20, 54], // Glasgow
  [-2.98, 53.41, 20, 52], // Liverpool
  [-1.55, 53.8, 50, 49], // Leeds
  [-2.59, 51.45, 20, 50], // Bristol
  // Germany, the Low Countries and the Alps
  [6.96, 50.94, 50, 47], // Cologne
  [9.18, 48.78, 250, 48], // Stuttgart
  [6.78, 51.23, 38, 46], // Dusseldorf
  [12.37, 51.34, 115, 45], // Leipzig
  [13.74, 51.05, 115, 44], // Dresden
  [11.08, 49.45, 310, 47], // Nuremberg
  [4.48, 51.92, 0, 44], // Rotterdam
  [4.4, 51.22, 8, 44], // Antwerp
  [6.13, 49.61, 300, 48], // Luxembourg
  [6.14, 46.2, 375, 50], // Geneva
  [13.04, 47.81, 425, 47], // Salzburg
  [11.4, 47.27, 575, 50], // Innsbruck
  // Italy and Malta
  [7.69, 45.07, 240, 49], // Turin
  [11.34, 44.49, 55, 43], // Bologna
  [8.93, 44.41, 20, 46], // Genoa
  [10.99, 45.44, 60, 46], // Verona
  [13.36, 38.12, 15, 43], // Palermo
  [15.09, 37.5, 10, 42], // Catania
  [14.51, 35.9, 30, 41], // Valletta
  // Central Europe
  [19.94, 50.06, 210, 40], // Krakow
  [17.03, 51.11, 120, 41], // Wroclaw
  [16.93, 52.41, 70, 38], // Poznan
  [16.61, 49.2, 220, 44], // Brno
  [17.11, 48.15, 140, 43], // Bratislava
  [14.51, 46.05, 300, 47], // Ljubljana
  // South-east Europe
  [15.98, 45.81, 120, 46], // Zagreb
  [16.44, 43.51, 10, 43], // Split
  [18.09, 42.64, 10, 42], // Dubrovnik
  [20.46, 44.82, 90, 43], // Belgrade
  [18.41, 43.86, 540, 45], // Sarajevo
  [21.43, 42.0, 245, 45], // Skopje
  [19.82, 41.33, 110, 43], // Tirana
  [23.32, 42.7, 550, 44], // Sofia
  [26.1, 44.43, 80, 36], // Bucharest
  [22.94, 40.64, 10, 41], // Thessaloniki
  // The north
  [11.97, 57.71, 10, 36], // Gothenburg
  [5.32, 60.39, 10, 45], // Bergen
  [-21.94, 64.15, 15, 66], // Reykjavik
  [24.75, 59.44, 15, 18], // Tallinn
  [24.11, 56.95, 8, 22], // Riga
  [25.28, 54.69, 100, 25], // Vilnius
  // The Americas
  [-75.17, 39.95, 10, -34], // Philadelphia
  [-95.37, 29.76, 12, -27], // Houston
  [-96.8, 32.78, 135, -27], // Dallas
  [-97.74, 30.27, 145, -26], // Austin
  [-84.39, 33.75, 290, -30], // Atlanta
  [-104.99, 39.74, 1600, -17], // Denver
  [-112.07, 33.45, 335, -30], // Phoenix
  [-117.16, 32.72, 15, -35], // San Diego
  [-122.68, 45.52, 15, -22], // Portland
  [-79.38, 43.65, 80, -36], // Toronto
  [-73.57, 45.5, 25, -32], // Montreal
  [-123.12, 49.28, 15, -18], // Vancouver
  [-99.13, 19.43, 2235, -7], // Mexico City
  [-46.63, -23.55, 730, -3], // Sao Paulo
  [-43.17, -22.91, 5, -6], // Rio de Janeiro
  [-58.38, -34.6, 10, 16], // Buenos Aires
  [-70.65, -33.45, 540, 26], // Santiago
  // Asia, Africa and Oceania
  [55.27, 25.2, 5, -34], // Dubai
  [103.85, 1.29, 8, 7], // Singapore
  [114.17, 22.3, 8, -3], // Hong Kong
  [135.5, 34.69, 5, 37], // Osaka
  [31.24, 30.04, 22, 15], // Cairo
  [18.42, -33.92, 15, 31], // Cape Town
  [151.21, -33.87, 15, 22], // Sydney
  [144.96, -37.81, 15, 5], // Melbourne
  [174.76, -36.85, 15, 34], // Auckland
];

/** Kilometres from a point to a city, near enough for picking the closest. */
export function cityDistance(lng: number, lat: number, city: City): number {
  const east = ((((lng - city[0] + 540) % 360) + 360) % 360) - 180;
  return 111 * Math.hypot(east * Math.cos((lat * Math.PI) / 180), lat - city[1]);
}

export function nearestCity(lng: number, lat: number): { city: City; km: number } {
  let city = CITIES[0];
  let km = Infinity;
  for (const next of CITIES) {
    const far = cityDistance(lng, lat, next);
    if (far < km) {
      city = next;
      km = far;
    }
  }
  return { city, km };
}
