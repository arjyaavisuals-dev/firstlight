import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { mergeSets, parseCsv, tleEpoch, unzipFirst } from './_satellites';

const line1 = (number: string, epoch: string) => `1 ${number}U 98067A   ${epoch}  .00000000  00000-0  00000-0 0  9990`;
const line2 = (number: string) => `2 ${number}  51.6400 000.0000 0000000 000.0000 000.0000 15.50000000000000`;

describe('satellite feeds', () => {
  it('reads quoted CSV fields', () => {
    expect(parseCsv('A,B\r\n"x, ""y""",2\r\n')).toEqual([{ A: 'x, "y"', B: '2' }]);
  });

  it('reads a TLE epoch', () => {
    expect(tleEpoch(line1('25544', '26002.50000000'))).toBe(Date.UTC(2026, 0, 2, 12));
  });

  it('keeps the newest current set of each object', () => {
    const now = Date.UTC(2026, 0, 10);
    const set = (name: string, epoch: string) => `${name}\n${line1('00001', epoch)}\n${line2('00001')}\n`;
    const merged = mergeSets([set('OLD', '26002.00000000'), set('NEW', '26005.00000000'), set('STALE', '25001.00000000')], now);
    expect(merged.map(s => s[0])).toEqual(['NEW']);
  });

  it('unzips the first file', () => {
    const data = Buffer.from('hello satellites');
    const packed = deflateRawSync(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(packed.length, 20);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt32LE(30 + packed.length, 16);
    expect(unzipFirst(Buffer.concat([local, packed, central, end]))).toBe('hello satellites');
  });
});
