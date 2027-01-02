import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  computeFileDelta,
  computePreambleCacheKey,
  computeProjectMerkleHash,
  detectBiberRequired,
  extractAuxCitationSignature,
  extractPreambleDependencyGraph,
  type ProjectFileValue,
  padStrippedPreambleLines,
  parseSyncTex,
  parseTexLog,
  sha256Hex,
  syncTexForward,
  syncTexInverse,
  type TexEngine,
} from '../src/index.js';

function countLineBreaks(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '\r') {
      count += 1;
      if (text[i + 1] === '\n') i += 1;
    } else if (text[i] === '\n') {
      count += 1;
    }
  }
  return count;
}

const arbEngine = fc.constantFrom<TexEngine>('pdflatex', 'xelatex');

const arbSegment = fc.stringMatching(/^[a-z0-9][a-z0-9_-]{0,8}$/);
const arbSafeTexPath = fc
  .array(arbSegment, { minLength: 1, maxLength: 3 })
  .map((parts) => `${parts.join('/')}.tex`);

const arbHexHash = fc.stringMatching(/^[0-9a-f]{16}$/);

describe('compiler-core property-based tests', () => {
  describe('hash.ts', () => {
    it('sha256Hex produces identical 64-char lowercase hex for string and UTF-8 bytes', async () => {
      const encoder = new TextEncoder();
      await fc.assert(
        fc.asyncProperty(fc.string(), async (text) => {
          const fromString = await sha256Hex(text);
          const fromBytes = await sha256Hex(encoder.encode(text));
          expect(fromString).toMatch(/^[0-9a-f]{64}$/);
          expect(fromBytes).toBe(fromString);
        }),
        { numRuns: 50 },
      );
    });

    it('computeFileDelta exactly transforms prevHashes into nextFiles with minimal disjoint ops', () => {
      const arbHashMap = fc.dictionary(arbSafeTexPath, arbHexHash, { maxKeys: 12 });

      fc.assert(
        fc.property(arbHashMap, arbHashMap, (prevHashes, nextHashMap) => {
          const nextFiles: Record<string, { content: ProjectFileValue; hash: string }> = {};
          for (const [path, hash] of Object.entries(nextHashMap)) {
            nextFiles[path] = { content: `content:${hash}`, hash };
          }

          const delta = computeFileDelta(prevHashes, nextFiles);
          const upsertKeys = new Set(Object.keys(delta.upsert));
          const removeKeys = new Set(delta.remove);

          // Upsert and remove sets must be disjoint.
          for (const path of removeKeys) {
            expect(upsertKeys.has(path)).toBe(false);
          }

          // Unchanged entries must not be emitted.
          for (const [path, hash] of Object.entries(nextHashMap)) {
            if (Object.hasOwn(prevHashes, path) && prevHashes[path] === hash) {
              expect(upsertKeys.has(path)).toBe(false);
              expect(removeKeys.has(path)).toBe(false);
            }
          }

          // Applying delta to prevHashes yields exact nextHashMap.
          const applied: Record<string, string> = { ...prevHashes };
          for (const path of delta.remove) {
            delete applied[path];
          }
          for (const [path, entry] of Object.entries(delta.upsert)) {
            applied[path] = entry.hash;
          }
          expect(applied).toEqual(nextHashMap);
        }),
        { numRuns: 100 },
      );
    });

    it('computeProjectMerkleHash is invariant under file key permutation', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.uniqueArray(fc.tuple(arbSafeTexPath, arbHexHash), {
            selector: ([path]) => path,
            minLength: 1,
            maxLength: 10,
          }),
          arbSafeTexPath,
          arbEngine,
          fc.string({ minLength: 1, maxLength: 24 }),
          async (entries, mainFile, engine, runtimeKey) => {
            const forward = Object.fromEntries(entries);
            const reversed = Object.fromEntries([...entries].reverse());

            const h1 = await computeProjectMerkleHash(forward, mainFile, engine, runtimeKey);
            const h2 = await computeProjectMerkleHash(reversed, mainFile, engine, runtimeKey);
            expect(h1).toBe(h2);
          },
        ),
        { numRuns: 50 },
      );
    });

    it('computePreambleCacheKey is invariant under depHashes permutation and sensitive to runtimeKey', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.string({ minLength: 1, maxLength: 20 }),
          fc.string({ minLength: 1, maxLength: 20 }),
          arbEngine,
          fc.string({ maxLength: 20 }),
          fc.integer({ min: 1, max: 500 }),
          fc.string({ maxLength: 80 }),
          fc.array(fc.tuple(arbSafeTexPath, arbHexHash), { maxLength: 8 }),
          async (
            runtimeKeyA,
            runtimeKeyB,
            engine,
            mainFileDir,
            splitLine,
            preambleSource,
            depHashes,
          ) => {
            const keyA1 = await computePreambleCacheKey({
              runtimeKey: runtimeKeyA,
              engine,
              mainFileDir,
              splitLine,
              preambleSource,
              depHashes,
            });
            const keyA2 = await computePreambleCacheKey({
              runtimeKey: runtimeKeyA,
              engine,
              mainFileDir,
              splitLine,
              preambleSource,
              depHashes: [...depHashes].reverse(),
            });
            expect(keyA1).toBe(keyA2);

            if (runtimeKeyA !== runtimeKeyB) {
              const keyB = await computePreambleCacheKey({
                runtimeKey: runtimeKeyB,
                engine,
                mainFileDir,
                splitLine,
                preambleSource,
                depHashes,
              });
              expect(keyB).not.toBe(keyA1);
            }
          },
        ),
        { numRuns: 50 },
      );
    });
  });

  describe('preamble-graph.ts', () => {
    it('padStrippedPreambleLines preserves total line count and exact body suffix', () => {
      const arbLine = fc.stringMatching(/^[a-zA-Z0-9 \\{}[\]%._-]{0,30}$/);
      const arbSep = fc.constantFrom('\n', '\r\n', '\r');

      fc.assert(
        fc.property(
          fc.array(fc.tuple(arbLine, arbSep), { minLength: 0, maxLength: 20 }),
          fc.integer({ min: -10, max: 400 }),
          (parts, rawSplitIndex) => {
            const source = parts.map(([line, sep]) => `${line}${sep}`).join('');
            const clamped = Math.max(0, Math.min(rawSplitIndex, source.length));
            // Avoid splitting in the middle of a \r\n pair, which is never a valid token boundary.
            const splitIndex =
              clamped > 0 && source[clamped - 1] === '\r' && source[clamped] === '\n'
                ? clamped + 1
                : clamped;

            const padded = padStrippedPreambleLines(source, splitIndex);
            const expectedPrefixLines = countLineBreaks(source.slice(0, splitIndex));
            const expectedPrefix = '%\n'.repeat(expectedPrefixLines);

            expect(padded.startsWith(expectedPrefix)).toBe(true);
            expect(padded.slice(expectedPrefix.length)).toBe(source.slice(splitIndex));
            expect(countLineBreaks(padded)).toBe(countLineBreaks(source));
          },
        ),
        { numRuns: 150 },
      );
    });

    it('extractPreambleDependencyGraph keeps 1-to-1 splitLine parity and sorted unique acyclic dependencies', () => {
      const arbPreambleLine = fc.oneof(
        fc.constant('\\usepackage{amsmath}'),
        fc.constant('% \\begin{document}'),
        fc.constant('\\iffalse\n\\begin{document}\n\\fi'),
        fc.constant('\\newcommand{\\foo}{bar}'),
        fc.constant(''),
      );

      fc.assert(
        fc.property(
          fc.array(arbPreambleLine, { minLength: 1, maxLength: 10 }),
          fc.uniqueArray(arbSegment, { minLength: 0, maxLength: 5 }),
          fc.array(fc.stringMatching(/^[a-zA-Z0-9 .]{0,30}$/), { minLength: 1, maxLength: 6 }),
          (preambleLines, depNames, bodyLines) => {
            const files: Record<string, ProjectFileValue> = {};
            const inputLines: string[] = [];

            // Build a cyclic local dependency chain to guarantee termination and deduplication.
            for (let i = 0; i < depNames.length; i += 1) {
              const name = depNames[i];
              const next = depNames[(i + 1) % depNames.length];
              files[`inc/${name}.tex`] =
                depNames.length > 1
                  ? `% cyclic dep\n\\input{inc/${next}}\n`
                  : '% leaf dep\n\\def\\x{1}\n';
              if (i === 0) {
                inputLines.push(`\\input{inc/${name}}`);
              }
            }

            const mainSource = [
              '\\documentclass{article}',
              ...preambleLines,
              ...inputLines,
              '\\begin{document}',
              ...bodyLines,
              '\\end{document}',
            ].join('\n');
            files['main.tex'] = mainSource;

            const result = extractPreambleDependencyGraph('main.tex', files);
            expect(result.cacheable).toBe(true);
            if (!result.cacheable) return;

            expect(result.splitLine).toBe(countLineBreaks(result.preambleSource) + 1);
            expect(mainSource.slice(result.splitIndex)).toMatch(/^\\begin\{document\}/);

            // Dependencies must be strictly sorted, unique, exist in files, and exclude main.tex.
            const sortedUnique = [...new Set(result.dependencies)].sort();
            expect(result.dependencies).toEqual(sortedUnique);
            expect(result.dependencies).not.toContain('main.tex');
            for (const dep of result.dependencies) {
              expect(Object.hasOwn(files, dep)).toBe(true);
            }
            expect(result.dependencies.length).toBe(depNames.length);

            // Stripped + padded body must keep \begin{document} on the exact same 1-based line.
            const padded = padStrippedPreambleLines(mainSource, result.splitIndex);
            const paddedLines = padded.split('\n');
            expect(paddedLines[result.splitLine - 1]).toBe('\\begin{document}');
          },
        ),
        { numRuns: 100 },
      );
    });

    it('extractPreambleDependencyGraph never throws on arbitrary main.tex input', () => {
      fc.assert(
        fc.property(fc.string({ maxLength: 300 }), (arbitrarySource) => {
          const result = extractPreambleDependencyGraph('main.tex', {
            'main.tex': arbitrarySource,
          });
          expect(typeof result.cacheable).toBe('boolean');
        }),
        { numRuns: 100 },
      );
    });
  });

  describe('log-parser.ts', () => {
    it('parseTexLog never throws and always produces well-formed diagnostics on arbitrary logs', () => {
      fc.assert(
        fc.property(fc.string({ maxLength: 500 }), arbSafeTexPath, (rawLog, mainFile) => {
          const diagnostics = parseTexLog(rawLog, mainFile);
          expect(Array.isArray(diagnostics)).toBe(true);
          for (const diag of diagnostics) {
            expect(['error', 'warning']).toContain(diag.severity);
            expect(typeof diag.file).toBe('string');
            expect(diag.file.length).toBeGreaterThan(0);
            expect(Number.isInteger(diag.line)).toBe(true);
            expect(diag.line).toBeGreaterThanOrEqual(0);
            expect(typeof diag.message).toBe('string');
          }
        }),
        { numRuns: 120 },
      );
    });

    it('parseTexLog recovers exact file and line numbers from synthetic --file-line-error lines', () => {
      const arbErrorMsg = fc
        .stringMatching(/^[A-Za-z][A-Za-z0-9 ,._-]{2,40}$/)
        .filter((s) => !s.includes('Warning:'));

      fc.assert(
        fc.property(
          fc.array(fc.tuple(arbSafeTexPath, fc.integer({ min: 1, max: 9999 }), arbErrorMsg), {
            minLength: 1,
            maxLength: 8,
          }),
          (items) => {
            const log = items.map(([file, line, msg]) => `./${file}:${line}: ${msg}`).join('\n');
            const diagnostics = parseTexLog(log, 'main.tex');
            expect(diagnostics.length).toBe(items.length);
            for (let i = 0; i < items.length; i += 1) {
              expect(diagnostics[i].file).toBe(items[i][0]);
              expect(diagnostics[i].line).toBe(items[i][1]);
              expect(diagnostics[i].severity).toBe('error');
              expect(diagnostics[i].message).toBe(items[i][2].trim());
            }
          },
        ),
        { numRuns: 80 },
      );
    });

    it('extractAuxCitationSignature deduplicates repeated citation keys and detectBiberRequired honors hasBcf && !hasBbl', () => {
      const arbCiteKey = fc.stringMatching(/^[a-zA-Z0-9_-]{1,12}$/);

      fc.assert(
        fc.property(
          fc.array(arbCiteKey, { maxLength: 12 }),
          fc.string({ maxLength: 100 }),
          (keys, randomLog) => {
            const auxSingle = keys.map((k) => `\\citation{${k}}`).join('\n');
            const auxDoubled = [...keys, ...keys].map((k) => `\\citation{${k}}`).join('\n');
            const sig1 = extractAuxCitationSignature(auxSingle);
            const sig2 = extractAuxCitationSignature(auxDoubled);

            expect(sig1.hasCitations).toBe(keys.length > 0);
            expect(sig2).toEqual(sig1);
            expect(detectBiberRequired(randomLog, true, false)).toBe(true);
          },
        ),
        { numRuns: 80 },
      );
    });
  });

  describe('synctex.ts', () => {
    it('parseSyncTex never throws on arbitrary text and preserves positive unit/magnification', () => {
      fc.assert(
        fc.property(fc.string({ maxLength: 500 }), (raw) => {
          const doc = parseSyncTex(raw);
          expect(doc.unit).toBeGreaterThan(0);
          expect(doc.magnification).toBeGreaterThan(0);
          expect(syncTexInverse(doc, 999_999, 0, 0)).toBeNull();
        }),
        { numRuns: 100 },
      );
    });

    it('syncTexForward and syncTexInverse round-trip non-overlapping boxes accurately', () => {
      fc.assert(
        fc.property(
          fc.uniqueArray(fc.integer({ min: 1, max: 200 }), { minLength: 1, maxLength: 12 }),
          (lines) => {
            const sortedLines = [...lines].sort((a, b) => a - b);
            const spPerPt = 65536;
            const records: string[] = [
              'SyncTeX Version:1',
              'Input:1:./main.tex',
              'Unit:1',
              'Magnification:1000',
              'X Offset:0',
              'Y Offset:0',
              'Content:',
              '{1',
            ];

            // Lay out strictly non-overlapping horizontal bands on page 1.
            for (let i = 0; i < sortedLines.length; i += 1) {
              const lineNo = sortedLines[i];
              const hSp = 72 * spPerPt;
              const vSp = (100 + i * 30) * spPerPt;
              const wSp = 200 * spPerPt;
              const heightSp = 12 * spPerPt;
              const depthSp = 2 * spPerPt;
              records.push(`h1,${lineNo}:${hSp},${vSp}:${wSp},${heightSp},${depthSp}`);
            }
            records.push('}1', 'Postamble:');

            const doc = parseSyncTex(records.join('\n'));

            for (const lineNo of sortedLines) {
              const box = syncTexForward(doc, 'main.tex', lineNo);
              expect(box).not.toBeNull();
              if (!box) continue;
              expect(box.page).toBe(1);
              expect(box.width).toBeGreaterThan(0);
              expect(box.height).toBeGreaterThan(0);

              const inv = syncTexInverse(
                doc,
                box.page,
                box.x + box.width / 2,
                box.y + box.height / 2,
              );
              expect(inv).toEqual({ file: 'main.tex', line: lineNo, column: 0 });
            }
          },
        ),
        { numRuns: 80 },
      );
    });
  });
});
