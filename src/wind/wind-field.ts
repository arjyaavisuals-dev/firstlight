/** The wind grid as /api/wind sends it: m/s in tenths, rows north to south. */
export interface WindField {
  refTime: string;
  ni: number;
  nj: number;
  la1: number;
  lo1: number;
  dx: number;
  dy: number;
  u: number[];
  v: number[];
}
