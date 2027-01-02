import type { TexEngine } from '@texys/compiler-core';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { FormatCacheStore } from '../src/format-cache.js';
import {
  shouldRunAnotherTexPass,
  shouldRunBibtex,
  shouldRunXdvipdfmx,
  shouldUseFormatCache,
} from '../src/pass-planner.js';
import {
  buildMainDocBase,
  computeFontFingerprint,
  normalizeProjectPath,
} from '../src/worker-vfs.js';
import { createMemoryDiskBackend } from './helpers/memory-disk-backend.js';

const arbEngine = fc.constantFrom<TexEngine>('pdflatex', 'xelatex');
const arbPathSeg = fc.stringMatching(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,10}$/);
const arbSafeRelPath = fc
  .array(arbPathSeg, { minLength: 1, maxLength: 4 })
  .map((parts) => parts.join('/'));

describe('engine-wasm property-based tests', () => {
  describe('pass-planner.ts', () => {
    it('shouldUseFormatCache never enables caching for xelatex and matches boolean contract for pdflatex', () => {
      fc.assert(
        fc.property(
          arbEngine,
          fc.boolean(),
          fc.boolean(),
          fc.boolean(),
          (engine, graphCacheable, forceFullRebuild, isNegativelyCached) => {
            const actual = shouldUseFormatCache(
              engine,
              graphCacheable,
              forceFullRebuild,
              isNegativelyCached,
            );
            if (engine === 'xelatex') {
              expect(actual).toBe(false);
            } else {
              expect(actual).toBe(graphCacheable && !forceFullRebuild && !isNegativelyCached);
            }
          },
        ),
        { numRuns: 100 },
      );
    });

    it('shouldRunAnotherTexPass enforces maxPasses bound, bibtex rerun, and stabilized aux short-circuit', () => {
      fc.assert(
        fc.property(
          fc.integer({ min: 1, max: 10 }),
          fc.integer({ min: 1, max: 10 }),
          fc.boolean(),
          fc.oneof(
            fc.constant(''),
            fc.constant(
              'LaTeX Warning: Label(s) may have changed. Rerun to get cross-references right.',
            ),
            fc.string({ maxLength: 80 }),
          ),
          fc.option(fc.stringMatching(/^[0-9a-f]{8}$/), { nil: null }),
          fc.stringMatching(/^[0-9a-f]{8}$/),
          (passNumber, maxPasses, bibtexRan, log, prevAuxHash, nextAuxHash) => {
            const actual = shouldRunAnotherTexPass({
              passNumber,
              maxPasses,
              bibtexRan,
              log,
              prevAuxHash,
              nextAuxHash,
            });

            if (passNumber >= maxPasses) {
              expect(actual).toBe(false);
            } else if (bibtexRan) {
              expect(actual).toBe(true);
            } else if (prevAuxHash !== null && prevAuxHash === nextAuxHash) {
              expect(actual).toBe(false);
            }
          },
        ),
        { numRuns: 150 },
      );
    });

    it('shouldRunXdvipdfmx runs only on the final xelatex pass', () => {
      fc.assert(
        fc.property(
          arbEngine,
          fc.boolean(),
          fc.boolean(),
          (engine, willRerun, hasEmittedIntermediate) => {
            const actual = shouldRunXdvipdfmx({ engine, willRerun, hasEmittedIntermediate });
            expect(actual).toBe(engine === 'xelatex' && !willRerun);
          },
        ),
        { numRuns: 50 },
      );
    });

    it('shouldRunBibtex requires both citations and bibdata, and skips unchanged warm runs', () => {
      const arbKey = fc.stringMatching(/^[a-z0-9_-]{1,8}$/);

      fc.assert(
        fc.property(
          fc.array(arbKey, { maxLength: 5 }),
          fc.boolean(),
          fc.boolean(),
          fc.stringMatching(/^[0-9a-f]{8}$/),
          fc.option(fc.stringMatching(/^[0-9a-f]{8}$/), { nil: null }),
          (citations, hasBibdata, hasBbl, currentBibHash, prevBibHash) => {
            const auxLines = citations.map((c) => `\\citation{${c}}`);
            if (hasBibdata) {
              auxLines.push('\\bibdata{refs}');
            }
            const auxContent = auxLines.join('\n');

            const first = shouldRunBibtex({
              auxContent,
              hasBbl,
              currentBibHash,
              prevBibHash,
              prevCitationsSig: null,
            });

            if (citations.length === 0 || !hasBibdata) {
              expect(first.run).toBe(false);
            } else {
              expect(first.run).toBe(true);

              // Repeating with matching bib hash, matching citations signature, and existing .bbl skips bibtex.
              const warm = shouldRunBibtex({
                auxContent,
                hasBbl: true,
                currentBibHash,
                prevBibHash: currentBibHash,
                prevCitationsSig: first.citationsSig,
              });
              expect(warm.run).toBe(false);
            }
          },
        ),
        { numRuns: 100 },
      );
    });
  });

  describe('format-cache.ts', () => {
    it('FormatCacheStore matches an exact L1/L2 LRU, negative-key, and runtimeKey reference model across random sequences', async () => {
      type CacheOp =
        | { kind: 'put'; key: string; runtimeKey: string; size: number }
        | { kind: 'get'; key: string; runtimeKey: string }
        | { kind: 'invalidate'; key: string }
        | { kind: 'markNegative'; key: string }
        | { kind: 'clear' };

      const arbKey = fc.constantFrom('k1', 'k2', 'k3', 'k4', 'k5');
      const arbRuntime = fc.constantFrom('rt-a', 'rt-b');
      const arbOp: fc.Arbitrary<CacheOp> = fc.oneof(
        fc.record({
          kind: fc.constant('put' as const),
          key: arbKey,
          runtimeKey: arbRuntime,
          size: fc.integer({ min: 8, max: 120 }),
        }),
        fc.record({
          kind: fc.constant('get' as const),
          key: arbKey,
          runtimeKey: arbRuntime,
        }),
        fc.record({
          kind: fc.constant('invalidate' as const),
          key: arbKey,
        }),
        fc.record({
          kind: fc.constant('markNegative' as const),
          key: arbKey,
        }),
        fc.record({
          kind: fc.constant('clear' as const),
        }),
      );

      await fc.assert(
        fc.asyncProperty(fc.array(arbOp, { minLength: 1, maxLength: 35 }), async (ops) => {
          const maxRamEntries = 2;
          const maxDiskBytes = 100;
          const maxNegativeKeys = 3;
          let tick = 100;
          let modelTick = 100;

          const store = new FormatCacheStore({
            disk: createMemoryDiskBackend(),
            maxRamEntries,
            maxDiskBytes,
            maxNegativeKeys,
            now: () => {
              tick += 10;
              return tick;
            },
          });

          // Reference model mirroring L1 RAM LRU, L2 Disk LRU, negative-key LRU, and runtimeKey checks.
          const modelRam = new Map<string, { runtimeKey: string; byteSize: number }>();
          const modelDisk = new Map<
            string,
            { runtimeKey: string; byteSize: number; lastUsedAt: number }
          >();
          const modelNeg = new Map<string, true>();
          const modelAccess = new Map<string, number>();

          const nextModelTs = () => {
            modelTick += 10;
            return modelTick;
          };

          const touchL1 = (key: string, value: { runtimeKey: string; byteSize: number }) => {
            modelRam.delete(key);
            modelRam.set(key, value);
            while (modelRam.size > maxRamEntries) {
              const oldest = modelRam.keys().next().value;
              if (oldest === undefined) break;
              modelRam.delete(oldest);
            }
          };

          const isNegModel = (key: string): boolean => {
            if (!modelNeg.has(key)) return false;
            modelNeg.delete(key);
            modelNeg.set(key, true);
            return true;
          };

          const invalidateModel = (key: string) => {
            modelRam.delete(key);
            modelDisk.delete(key);
            modelAccess.delete(key);
          };

          const evictDiskModel = (protectedKey: string) => {
            let total = 0;
            for (const entry of modelDisk.values()) total += entry.byteSize;
            if (total <= maxDiskBytes) return;

            const ordered = Array.from(modelDisk.entries())
              .map(([key, entry], index) => ({
                key,
                byteSize: entry.byteSize,
                index,
                effectiveLastUsedAt: Math.max(entry.lastUsedAt, modelAccess.get(key) ?? 0),
              }))
              .sort((a, b) => a.effectiveLastUsedAt - b.effectiveLastUsedAt || a.index - b.index);

            for (const item of ordered) {
              if (total <= maxDiskBytes) break;
              if (item.key === protectedKey) continue;
              modelDisk.delete(item.key);
              modelAccess.delete(item.key);
              total -= item.byteSize;
            }
          };

          for (const op of ops) {
            if (op.kind === 'put') {
              const fmtData = new Uint8Array(op.size).fill(7);
              await store.put({
                key: op.key,
                runtimeKey: op.runtimeKey,
                splitLine: 5,
                fmtData,
                sideEffectFiles: {},
                byteSize: op.size,
                lastUsedAt: 0,
              });

              if (!isNegModel(op.key)) {
                const ts = nextModelTs();
                touchL1(op.key, { runtimeKey: op.runtimeKey, byteSize: op.size });
                modelAccess.set(op.key, ts);
                if (op.size <= maxDiskBytes) {
                  modelDisk.set(op.key, {
                    runtimeKey: op.runtimeKey,
                    byteSize: op.size,
                    lastUsedAt: ts,
                  });
                  evictDiskModel(op.key);
                } else {
                  modelDisk.delete(op.key);
                }
              }
            } else if (op.kind === 'get') {
              const hit = await store.get(op.key, op.runtimeKey);

              let expectedStatus: 'hit-ram' | 'hit-disk' | null = null;
              let expectedSize: number | null = null;
              if (!isNegModel(op.key)) {
                const ram = modelRam.get(op.key);
                if (ram) {
                  if (ram.runtimeKey !== op.runtimeKey) {
                    invalidateModel(op.key);
                  } else {
                    const ts = nextModelTs();
                    touchL1(op.key, ram);
                    modelAccess.set(op.key, ts);
                    expectedStatus = 'hit-ram';
                    expectedSize = ram.byteSize;
                  }
                } else {
                  const disk = modelDisk.get(op.key);
                  if (disk) {
                    if (disk.runtimeKey !== op.runtimeKey) {
                      invalidateModel(op.key);
                    } else {
                      const ts = nextModelTs();
                      touchL1(op.key, {
                        runtimeKey: disk.runtimeKey,
                        byteSize: disk.byteSize,
                      });
                      modelAccess.set(op.key, ts);
                      expectedStatus = 'hit-disk';
                      expectedSize = disk.byteSize;
                    }
                  }
                }
              }

              if (expectedStatus === null) {
                expect(hit).toBeNull();
              } else {
                expect(hit).not.toBeNull();
                if (hit) {
                  expect(hit.status).toBe(expectedStatus);
                  expect(hit.entry.key).toBe(op.key);
                  expect(hit.entry.runtimeKey).toBe(op.runtimeKey);
                  expect(hit.entry.byteSize).toBe(expectedSize);
                }
              }
            } else if (op.kind === 'invalidate') {
              await store.invalidate(op.key);
              invalidateModel(op.key);
            } else if (op.kind === 'markNegative') {
              await store.markNegative(op.key);
              modelNeg.delete(op.key);
              modelNeg.set(op.key, true);
              while (modelNeg.size > maxNegativeKeys) {
                const oldest = modelNeg.keys().next().value;
                if (oldest === undefined) break;
                modelNeg.delete(oldest);
              }
              invalidateModel(op.key);
            } else {
              await store.clear();
              modelRam.clear();
              modelDisk.clear();
              modelNeg.clear();
              modelAccess.clear();
            }

            let expectedRamBytes = 0;
            for (const entry of modelRam.values()) expectedRamBytes += entry.byteSize;
            let expectedDiskBytes = 0;
            for (const entry of modelDisk.values()) expectedDiskBytes += entry.byteSize;

            const stats = await store.getStats();
            expect(stats).toEqual({
              ramEntries: modelRam.size,
              ramBytes: expectedRamBytes,
              diskEntries: modelDisk.size,
              diskBytes: expectedDiskBytes,
              negativeKeys: modelNeg.size,
            });
            expect(stats.ramEntries).toBeLessThanOrEqual(maxRamEntries);
            expect(stats.diskBytes).toBeLessThanOrEqual(maxDiskBytes);
            expect(stats.negativeKeys).toBeLessThanOrEqual(maxNegativeKeys);
          }
        }),
        { numRuns: 80 },
      );
    });
  });

  describe('worker-vfs.ts', () => {
    it('normalizeProjectPath is idempotent, canonical, and rejects root-escaping paths', () => {
      fc.assert(
        fc.property(arbSafeRelPath, (relPath) => {
          const decorated = `///./${relPath.replace(/\//g, '\\')}`;
          const normalized = normalizeProjectPath(decorated);
          expect(normalized).toBe(relPath);
          expect(normalizeProjectPath(normalized)).toBe(normalized);
          expect(normalized.startsWith('/')).toBe(false);
          expect(normalized.includes('\\')).toBe(false);
          expect(normalized.split('/')).not.toContain('..');
          expect(normalized.split('/')).not.toContain('.');
        }),
        { numRuns: 100 },
      );

      fc.assert(
        fc.property(
          fc.array(arbPathSeg, { minLength: 0, maxLength: 3 }),
          fc.integer({ min: 1, max: 4 }),
          (prefix, extraParents) => {
            const escapes = [...prefix, ...Array(prefix.length + extraParents).fill('..'), 'leak'];
            expect(() => normalizeProjectPath(escapes.join('/'))).toThrow();
          },
        ),
        { numRuns: 80 },
      );
    });

    it('buildMainDocBase produces consistent sourcePath, workingDirectory, docBase, and jobName', () => {
      fc.assert(
        fc.property(arbSafeRelPath, (relPath) => {
          const texPath = `${relPath}.tex`;
          const info = buildMainDocBase(texPath);
          expect(info.normalizedMain).toBe(texPath);
          expect(info.sourcePath).toBe(`/${texPath}`);
          expect(info.docBase).toBe(`/${relPath}`);
          expect(info.jobName.includes('/')).toBe(false);
          if (info.workingDirectory === '/') {
            expect(info.sourcePath).toBe(`/${info.jobName}.tex`);
          } else {
            expect(info.workingDirectory.startsWith('/')).toBe(true);
            expect(info.workingDirectory.endsWith('/')).toBe(false);
            expect(info.sourcePath).toBe(`${info.workingDirectory}/${info.jobName}.tex`);
          }
        }),
        { numRuns: 100 },
      );
    });

    it('computeFontFingerprint is permutation-invariant, ignores non-font files, and detects custom font hash changes', () => {
      const arbFontExt = fc.constantFrom('.ttf', '.otf', '.ttc', '.pfb');
      const arbFontEntry = fc
        .tuple(arbSafeRelPath, arbFontExt, fc.stringMatching(/^[0-9a-f]{12}$/))
        .map(([p, ext, h]): [string, string] => [`${p}${ext}`, h]);
      const arbNonFontEntry = fc
        .tuple(arbSafeRelPath, fc.stringMatching(/^[0-9a-f]{12}$/))
        .map(([p, h]): [string, string] => [`${p}.tex`, h]);

      fc.assert(
        fc.property(
          fc.array(arbPathSeg, { maxLength: 6 }),
          fc.uniqueArray(arbFontEntry, { selector: ([p]) => p, minLength: 1, maxLength: 5 }),
          fc.array(arbNonFontEntry, { maxLength: 5 }),
          fc.uniqueArray(arbFontEntry, { selector: ([p]) => p, maxLength: 4 }),
          (bundles, projectFonts, nonFontFiles, ctanFonts) => {
            const fp1 = computeFontFingerprint(
              bundles,
              [...projectFonts, ...nonFontFiles],
              ctanFonts,
            );
            const fp2 = computeFontFingerprint(
              [...bundles].reverse(),
              [...projectFonts].reverse(),
              [...ctanFonts].reverse(),
            );
            expect(fp1).toBe(fp2);

            const mutatedFonts: Array<[string, string]> = projectFonts.map(([p, h], idx) =>
              idx === 0 ? [p, `${h}ff`] : [p, h],
            );
            const fpMutated = computeFontFingerprint(bundles, mutatedFonts, ctanFonts);
            expect(fpMutated).not.toBe(fp1);
          },
        ),
        { numRuns: 80 },
      );
    });
  });
});
