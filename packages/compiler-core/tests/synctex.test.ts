import { describe, expect, it } from 'vitest';
import { parseSyncTex, syncTexForward, syncTexInverse } from '../src/index.js';

const SAMPLE_SYNCTEX = [
  'SyncTeX Version:1',
  'Input:1:./main.tex',
  'Input:2:./chapters/ch1.tex',
  'Output:pdf',
  'Magnification:1000',
  'Unit:1',
  'X Offset:0',
  'Y Offset:0',
  'Content:',
  '{1',
  '[1,1:0,50000000:40000000,50000000,0',
  'h2,14:4736286,9472573:20000000,786432,0',
  'h2,20:4736286,11000000:18000000,786432,131072',
  ']',
  '}1',
  '{2',
  'h1,45:4736286,9472573:15000000,786432,0',
  '}2',
  'Postamble:',
].join('\n');

describe('parseSyncTex / syncTexForward / syncTexInverse', () => {
  it('maps source file and line forward to PDF box coordinates in PDF points', () => {
    const doc = parseSyncTex(SAMPLE_SYNCTEX);
    const box = syncTexForward(doc, 'chapters/ch1.tex', 14);

    expect(box).not.toBeNull();
    expect(box?.page).toBe(1);
    expect(box?.x).toBeCloseTo(4736286 / 65536, 5);
    expect(box?.y).toBeCloseTo((9472573 - 786432) / 65536, 5);
    expect(box?.width).toBeCloseTo(20000000 / 65536, 5);
    expect(box?.height).toBeCloseTo(786432 / 65536, 5);
  });

  it('normalizes leading ./, /, and backslashes on forward queries', () => {
    const doc = parseSyncTex(SAMPLE_SYNCTEX);

    const a = syncTexForward(doc, './chapters/ch1.tex', 14);
    const b = syncTexForward(doc, '/chapters/ch1.tex', 14);
    const c = syncTexForward(doc, 'chapters\\ch1.tex', 14);

    expect(a).toEqual(b);
    expect(b).toEqual(c);
  });

  it('maps PDF coordinates back to normalized source file and line via syncTexInverse', () => {
    const doc = parseSyncTex(SAMPLE_SYNCTEX);
    const box = syncTexForward(doc, 'chapters/ch1.tex', 14);
    expect(box).not.toBeNull();
    if (!box) return;

    const loc = syncTexInverse(doc, 1, box.x + box.width / 2, box.y + box.height / 2);

    expect(loc).toEqual({
      file: 'chapters/ch1.tex',
      line: 14,
      column: 0,
    });
  });

  it('prefers the smaller leaf box over an enclosing container vbox on inverse lookup', () => {
    const doc = parseSyncTex(SAMPLE_SYNCTEX);
    const xPt = 4736286 / 65536 + 10;
    const yPt = 11000000 / 65536; // on the baseline of line 20 (inside both [1,1] and h2,20)

    expect(syncTexInverse(doc, 1, xPt, yPt)).toEqual({
      file: 'chapters/ch1.tex',
      line: 20,
      column: 0,
    });
  });

  it('applies Unit, Magnification, X Offset, and Y Offset when converting scaled points', () => {
    const raw = [
      'SyncTeX Version:1',
      'Input:1:/main.tex',
      'Magnification:2000',
      'Unit:2',
      'X Offset:65536',
      'Y Offset:131072',
      '{1',
      'h1,5:65536,262144:131072,65536,0',
      '}1',
    ].join('\n');

    // scale = (2 * 2000) / (65536 * 1000) = 4 / 65536
    const doc = parseSyncTex(raw);
    const box = syncTexForward(doc, 'main.tex', 5);

    expect(box).toEqual({
      page: 1,
      x: 8, // (65536 + 65536) * 4 / 65536
      y: 20, // (262144 - 65536 + 131072) * 4 / 65536
      width: 8, // 131072 * 4 / 65536
      height: 4, // 65536 * 4 / 65536
    });
  });

  it('handles x, k, g, (, and ) records and falls back to nearest line on forward lookup', () => {
    const raw = [
      'SyncTeX Version:1',
      'Input:1:./main.tex',
      '{1',
      '(1,10,2:65536,655360:655360,65536,0',
      'x1,10,3:131072,655360',
      'k1,10,4:196608,655360:65536',
      'g1,12:262144,655360',
      ')',
      '}1',
    ].join('\n');

    const doc = parseSyncTex(raw);
    const exactLine = syncTexForward(doc, 'main.tex', 10);
    expect(exactLine).not.toBeNull();
    expect(exactLine?.page).toBe(1);

    const nearest = syncTexForward(doc, 'main.tex', 11);
    expect(nearest).not.toBeNull();
    expect(nearest?.page).toBe(1);

    const inv = syncTexInverse(doc, 1, 131072 / 65536, 655360 / 65536);
    expect(inv).toEqual({
      file: 'main.tex',
      line: 10,
      column: 3,
    });
  });

  it('returns null for unknown file, unknown page, or empty SyncTeX content', () => {
    const doc = parseSyncTex(SAMPLE_SYNCTEX);
    expect(syncTexForward(doc, 'nonexistent.tex', 1)).toBeNull();
    expect(syncTexInverse(doc, 99, 100, 100)).toBeNull();

    const empty = parseSyncTex('');
    expect(syncTexForward(empty, 'main.tex', 1)).toBeNull();
    expect(syncTexInverse(empty, 1, 10, 10)).toBeNull();
  });

  it('supports SyncTeX = shorthand for repeated coordinates and box fields per page', () => {
    const raw = [
      'SyncTeX Version:1',
      'Input:1:./main.tex',
      'Input:2:./chapters/ch1.tex',
      'Magnification:1000',
      'Unit:1',
      'Content:',
      '{1',
      'h2,14:4736286,9472573:20000000,786432,0',
      'x2,14:5242880,=',
      'k=,:,', // intentionally ignored malformed line
      'k2,15:=,=:655360',
      'h=,16:=,10485760:=,=,=',
      'g=,=:5898240,=',
      '}1',
      '{2',
      'h1,30:=,=:1310720,655360,0',
      '}2',
      'Postamble:',
    ].join('\n');

    const doc = parseSyncTex(raw);

    // Line 16 repeats tag=2 (chapters/ch1.tex), h=5242880, W=655360 (from k), H=786432, D=0 (from h2,14)
    const box16 = syncTexForward(doc, 'chapters/ch1.tex', 16);
    expect(box16).toEqual({
      page: 1,
      x: 5242880 / 65536,
      y: (10485760 - 786432) / 65536,
      width: 655360 / 65536,
      height: 786432 / 65536,
    });

    // Inverse hit inside line 16's box resolves back to chapters/ch1.tex:16
    expect(
      syncTexInverse(
        doc,
        1,
        5242880 / 65536 + 2,
        10485760 / 65536 - 2,
      ),
    ).toEqual({
      file: 'chapters/ch1.tex',
      line: 16,
      column: 0,
    });

    // Inverse hit on x2,14 (which repeated v=9472573 via =) resolves to chapters/ch1.tex:14
    expect(syncTexInverse(doc, 1, 5242880 / 65536, 9472573 / 65536)).toEqual({
      file: 'chapters/ch1.tex',
      line: 14,
      column: 0,
    });

    // Page 2 resets prevH and prevV to 0 instead of leaking page 1 coordinates
    const box30 = syncTexForward(doc, 'main.tex', 30);
    expect(box30).toEqual({
      page: 2,
      x: 0,
      y: -655360 / 65536,
      width: 1310720 / 65536,
      height: 655360 / 65536,
    });
  });

  it('tracks repeated tag, line, column, h, v across x/k/g/h records with =', () => {
    const raw = [
      'SyncTeX Version:1',
      'Input:1:./main.tex',
      '{1',
      'h1,10,4:655360,1310720:2621440,655360,131072',
      'x=,=,=:786432,=',
      'k=,=:=,=:131072',
      'h=,12:=,1966080:=,=,=',
      '}1',
    ].join('\n');

    const doc = parseSyncTex(raw);

    // x=,=,= repeated tag=1, line=10, col=4, v=1310720
    expect(syncTexInverse(doc, 1, 786432 / 65536, 1310720 / 65536)).toEqual({
      file: 'main.tex',
      line: 10,
      column: 4,
    });

    // h=,12:=,1966080:=,=,= repeated tag=1, h=786432, W=131072 (from k), H=655360, D=131072 (from h1,10)
    expect(syncTexForward(doc, 'main.tex', 12)).toEqual({
      page: 1,
      x: 786432 / 65536,
      y: (1966080 - 655360) / 65536,
      width: 131072 / 65536,
      height: (655360 + 131072) / 65536,
    });
  });
});
