import { sha256Hex } from '@texys/compiler-core';
import * as fc from 'fast-check';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  bindingsOverlap,
  classifyGitHubTreeEntry,
  isIgnoredGitHubPath,
  isLfsPointerBytes,
  MAX_GITHUB_FILE_BYTES,
  normalizeBasePath,
  scopeRepoPath,
  unscopeRepoPath,
} from '../src/services/github-config.js';
import { computeLocalGitHubDiff } from '../src/services/github-sync.js';
import type { GitHubRepositoryBinding } from '../src/services/github-types.js';
import {
  decodeProjectFileBytes,
  detectProjectEngine,
  detectProjectMainFile,
} from '../src/services/project-detect.js';
import { makeConflictPath, planProjectSync } from '../src/services/sync-planner.js';
import type { RemoteProjectManifest, SyncFileHash } from '../src/services/sync-types.js';
import { exportProjectZip, importProjectZip } from '../src/services/zip-io.js';
import type { ProjectData, ProjectFileEntry, ProjectMeta } from '../src/store/project-db.js';

const arbSeg = fc.stringMatching(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,8}$/);
const arbSafePath = fc
  .tuple(fc.array(arbSeg, { minLength: 1, maxLength: 3 }), fc.constantFrom('.tex', '.bib', '.sty'))
  .map(([parts, ext]) => `${parts.join('/')}${ext}`);
const arbHash = fc.stringMatching(/^[0-9a-f]{12}$/);

function makeProjectMeta(overrides: Partial<ProjectMeta> = {}): ProjectMeta {
  return {
    id: 'proj-1',
    name: 'Test Project',
    engine: 'pdflatex',
    mainFile: 'main.tex',
    autoCompile: true,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    ...overrides,
  };
}

describe('web services property-based tests', () => {
  describe('sync-planner.ts', () => {
    it('makeConflictPath always produces a unique path outside existingPaths preserving dir and ext', () => {
      fc.assert(
        fc.property(
          arbSafePath,
          fc.array(arbSafePath, { maxLength: 10 }),
          fc.integer({ min: 1_600_000_000_000, max: 1_900_000_000_000 }),
          (targetPath, extras, timestamp) => {
            const existing = new Set<string>([targetPath, ...extras]);
            const first = makeConflictPath(targetPath, existing, timestamp);
            expect(existing.has(first)).toBe(false);
            expect(first).toContain('.conflict-');

            const slash = targetPath.lastIndexOf('/');
            const expectedDir = slash >= 0 ? targetPath.slice(0, slash + 1) : '';
            const expectedExt = targetPath.slice(targetPath.lastIndexOf('.'));
            expect(first.startsWith(expectedDir)).toBe(true);
            expect(first.endsWith(expectedExt)).toBe(true);

            // Adding the first conflict path to existing forces a distinct second path.
            existing.add(first);
            const second = makeConflictPath(targetPath, existing, timestamp);
            expect(existing.has(second)).toBe(false);
            expect(second).not.toBe(first);
          },
        ),
        { numRuns: 100 },
      );
    });

    it('planProjectSync converges local and remote to nextSyncedHashes with zero lost diverged edits and is idempotent', () => {
      const arbFileHashRecord = fc.dictionary(arbSafePath, arbHash, { maxKeys: 10 });

      fc.assert(
        fc.property(
          arbFileHashRecord,
          arbFileHashRecord,
          arbFileHashRecord,
          fc.integer({ min: 1_600_000_000_000, max: 1_900_000_000_000 }),
          (localMap, remoteMap, baseHashes, now) => {
            const localFiles: Record<string, SyncFileHash> = {};
            for (const [path, hash] of Object.entries(localMap)) {
              localFiles[path] = { hash, isBinary: false };
            }
            const remoteFiles: Record<string, SyncFileHash> = {};
            for (const [path, hash] of Object.entries(remoteMap)) {
              remoteFiles[path] = { hash, isBinary: false };
            }

            const localMeta = makeProjectMeta({ updatedAt: now });
            const remote: RemoteProjectManifest = {
              schemaVersion: 1,
              meta: makeProjectMeta({ updatedAt: now - 100 }),
              files: remoteFiles,
            };

            const plan = planProjectSync({
              local: { meta: localMeta, files: localFiles },
              remote,
              baseHashes,
              now,
            });

            // Every action list must be strictly sorted and unique.
            for (const list of [
              plan.uploadFiles,
              plan.downloadFiles,
              plan.deleteRemoteFiles,
              plan.deleteLocalFiles,
            ]) {
              expect(list).toEqual([...new Set(list)].sort());
            }

            // Simulate executing the plan on local and remote snapshots.
            const nextLocal: Record<string, string> = { ...localMap };
            const nextRemote: Record<string, string> = { ...remoteMap };

            for (const copy of plan.conflictCopies) {
              expect(Object.hasOwn(localMap, copy.fromPath)).toBe(true);
              nextLocal[copy.toPath] = localMap[copy.fromPath];
            }
            for (const path of plan.downloadFiles) {
              expect(Object.hasOwn(remoteMap, path)).toBe(true);
              nextLocal[path] = remoteMap[path];
            }
            for (const path of plan.deleteLocalFiles) {
              delete nextLocal[path];
            }
            for (const path of plan.uploadFiles) {
              expect(Object.hasOwn(nextLocal, path)).toBe(true);
              nextRemote[path] = nextLocal[path];
            }
            for (const path of plan.deleteRemoteFiles) {
              delete nextRemote[path];
            }

            // Local and remote converge to the exact same state, matching nextSyncedHashes.
            expect(nextLocal).toEqual(nextRemote);
            expect(nextLocal).toEqual(plan.nextSyncedHashes);

            // Every diverged file must preserve both remote hash (at path) and local hash (at conflict copy).
            for (const path of Object.keys(localMap)) {
              if (!Object.hasOwn(remoteMap, path)) continue;
              const lHash = localMap[path];
              const rHash = remoteMap[path];
              const base = baseHashes[path];
              const isDiverged =
                lHash !== rHash &&
                !(base !== undefined && lHash === base) &&
                !(base !== undefined && rHash === base);
              if (isDiverged) {
                const copy = plan.conflictCopies.find((c) => c.fromPath === path);
                expect(copy).toBeDefined();
                expect(nextLocal[path]).toBe(rHash);
                if (copy) {
                  expect(nextLocal[copy.toPath]).toBe(lHash);
                }
              }
            }

            // Second sync against converged state is a complete no-op.
            const convergedFiles: Record<string, SyncFileHash> = {};
            for (const [path, hash] of Object.entries(nextLocal)) {
              convergedFiles[path] = { hash, isBinary: false };
            }
            const secondPlan = planProjectSync({
              local: { meta: plan.nextMeta, files: convergedFiles },
              remote: { schemaVersion: 1, meta: plan.nextMeta, files: convergedFiles },
              baseHashes: plan.nextSyncedHashes,
              now: now + 1000,
            });
            expect(secondPlan.uploadFiles).toEqual([]);
            expect(secondPlan.downloadFiles).toEqual([]);
            expect(secondPlan.deleteLocalFiles).toEqual([]);
            expect(secondPlan.deleteRemoteFiles).toEqual([]);
            expect(secondPlan.conflictCopies).toEqual([]);
          },
        ),
        { numRuns: 100 },
      );
    });
  });

  describe('github-config.ts and github-sync.ts', () => {
    it('normalizeBasePath is idempotent on valid paths and rejects traversal, UNC, drive, and NUL paths', () => {
      const arbValidBase = fc
        .array(arbSeg, { minLength: 0, maxLength: 4 })
        .map((segs) => segs.join('/'));

      fc.assert(
        fc.property(arbValidBase, (base) => {
          const res = normalizeBasePath(` ${base} `);
          expect(res.error).toBeNull();
          expect(res.basePath).toBe(base);
          if (res.basePath !== null) {
            expect(normalizeBasePath(res.basePath)).toEqual(res);
          }
        }),
        { numRuns: 80 },
      );

      fc.assert(
        fc.property(
          arbSeg,
          fc.constantFrom(
            '../secret',
            './local',
            '//unc/share',
            '\\\\unc\\share',
            'C:/win',
            'a\0b',
          ),
          (prefix, bad) => {
            const candidate =
              bad.startsWith('/') || bad.startsWith('\\') || bad.includes(':')
                ? bad
                : `${prefix}/${bad}`;
            const res = normalizeBasePath(candidate);
            expect(res.basePath).toBeNull();
            expect(res.error).not.toBeNull();
          },
        ),
        { numRuns: 60 },
      );
    });

    it('scopeRepoPath and unscopeRepoPath round-trip inside basePath and return null outside basePath', () => {
      const arbBase = fc
        .array(arbSeg, { minLength: 0, maxLength: 3 })
        .map((segs) => segs.join('/'));

      fc.assert(
        fc.property(arbBase, arbSafePath, (basePath, projectPath) => {
          const scoped = scopeRepoPath(basePath, projectPath);
          expect(unscopeRepoPath(basePath, scoped)).toBe(projectPath);

          if (basePath.length > 0) {
            expect(unscopeRepoPath(basePath, `other-prefix-zz/${projectPath}`)).toBeNull();
          }
        }),
        { numRuns: 100 },
      );
    });

    it('bindingsOverlap is reflexive, symmetric, and detects parent/child basePath containment', () => {
      const arbBaseSegs = fc.array(arbSeg, { minLength: 0, maxLength: 3 });

      fc.assert(
        fc.property(
          arbSeg,
          arbSeg,
          arbSeg,
          arbBaseSegs,
          arbBaseSegs,
          (owner, repo, branch, segsA, segsB) => {
            const a = { owner, repo, branch, basePath: segsA.join('/') };
            const b = { owner: owner.toUpperCase(), repo, branch, basePath: segsB.join('/') };

            expect(bindingsOverlap(a, a)).toBe('exact');
            expect(bindingsOverlap(a, b)).toBe(bindingsOverlap(b, a));

            if (segsA.length > 0) {
              const child = { owner, repo, branch, basePath: [...segsA, 'sub'].join('/') };
              expect(bindingsOverlap(a, child)).toBe('overlap');
              expect(bindingsOverlap(child, a)).toBe('overlap');
            }
          },
        ),
        { numRuns: 80 },
      );
    });

    it('classifyGitHubTreeEntry and computeLocalGitHubDiff enforce Ignore-and-Preserve and conflict blocking', () => {
      const arbIgnoredExt = fc.constantFrom(
        '.aux',
        '.log',
        '.out',
        '.fls',
        '.fdb_latexmk',
        '.synctex.gz',
        '.toc',
        '.nav',
        '.snm',
      );
      const arbIgnoredPath = fc.oneof(
        arbSeg.map((s) => `.github/workflows/${s}.yml`),
        arbSeg.map((s) => `.${s}`),
        fc.tuple(arbSeg, arbIgnoredExt).map(([s, ext]) => `${s}${ext}`),
      );

      fc.assert(
        fc.property(
          arbIgnoredPath,
          fc.constantFrom('160000', '120000', '040000'),
          fc.integer({ min: MAX_GITHUB_FILE_BYTES + 1, max: MAX_GITHUB_FILE_BYTES + 1_000_000 }),
          (ignoredPath, specialMode, oversizedBytes) => {
            expect(isIgnoredGitHubPath(ignoredPath)).toBe(true);
            expect(
              classifyGitHubTreeEntry({
                path: ignoredPath,
                mode: '100644',
                type: 'blob',
                size: 10,
              }),
            ).toBe('ignored');
            expect(
              classifyGitHubTreeEntry({
                path: 'main.tex',
                mode: specialMode,
                type: 'blob',
                size: 10,
              }),
            ).toBe('ignored');
            expect(
              classifyGitHubTreeEntry({
                path: 'figure.pdf',
                mode: '100644',
                type: 'blob',
                size: oversizedBytes,
              }),
            ).toBe('too-large');
          },
        ),
        { numRuns: 80 },
      );

      // Verify isLfsPointerBytes detects LFS pointers and rejects > 1024 byte payloads.
      fc.assert(
        fc.property(
          fc.stringMatching(/^[0-9a-f]{64}$/),
          fc.integer({ min: 1, max: 1_000_000 }),
          (oid, size) => {
            const pointer = `version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\nsize ${size}\n`;
            expect(isLfsPointerBytes(strToU8(pointer))).toBe(true);
            expect(isLfsPointerBytes(strToU8(`${pointer}${'x'.repeat(1100)}`))).toBe(false);
          },
        ),
        { numRuns: 50 },
      );

      // Verify computeLocalGitHubDiff never includes ignored, preserved, LFS, or conflict files in added/modified/deleted.
      fc.assert(
        fc.property(
          fc.dictionary(arbSafePath, arbHash, { maxKeys: 6 }),
          fc.dictionary(arbSafePath, arbHash, { maxKeys: 6 }),
          arbIgnoredPath,
          arbSafePath,
          (localSyncable, syncedBase, ignoredPath, preservedPath) => {
            const conflictPath = 'main.conflict-20260101120000.tex';
            const lfsPath = 'assets/large.bin';
            const lfsContent =
              'version https://git-lfs.github.com/spec/v1\noid sha256:abcdef\nsize 99999\n';

            const files: Record<string, ProjectFileEntry> = {};
            for (const [p, h] of Object.entries(localSyncable)) {
              files[p] = { content: `body:${h}`, hash: h, isBinary: false };
            }
            files[ignoredPath] = { content: 'ignored', hash: 'ign000000000', isBinary: false };
            files[conflictPath] = { content: 'conflict', hash: 'cnf000000000', isBinary: false };
            files[lfsPath] = { content: lfsContent, hash: 'lfs000000000', isBinary: false };

            const binding: GitHubRepositoryBinding = {
              projectId: 'proj-1',
              owner: 'octocat',
              repo: 'paper',
              branch: 'main',
              basePath: '',
              lastCommitSha: 'abc123',
              syncedHashes: {
                ...syncedBase,
                [ignoredPath]: 'old-ignored',
                [preservedPath]: 'old-preserved',
              },
              lastSyncedAt: 1_700_000_000_000,
              lastCheckedRemoteSha: 'abc123',
              preservedRemotePaths: [preservedPath],
            };

            const diff = computeLocalGitHubDiff({ meta: makeProjectMeta(), files }, binding);

            const mutated = new Set([...diff.added, ...diff.modified, ...diff.deleted]);
            expect(mutated.has(ignoredPath)).toBe(false);
            expect(mutated.has(preservedPath)).toBe(false);
            expect(mutated.has(conflictPath)).toBe(false);
            expect(mutated.has(lfsPath)).toBe(false);

            expect(diff.conflictFiles).toContain(conflictPath);
            expect(
              diff.skippedLocalFiles.some((f) => f.path === lfsPath && f.reason === 'lfs'),
            ).toBe(true);
            expect(diff.dirtyCount).toBe(
              diff.added.length + diff.modified.length + diff.deleted.length,
            );
            expect(diff.isDirty).toBe(diff.dirtyCount > 0);
          },
        ),
        { numRuns: 80 },
      );
    });
  });

  describe('zip-io.ts and project-detect.ts', () => {
    it('exportProjectZip and importProjectZip round-trip text and binary project files faithfully', async () => {
      const arbTextContent = fc.stringMatching(/^[a-zA-Z0-9 \\{}\n%.,_-]{1,80}$/);
      const arbTextFiles = fc.uniqueArray(fc.tuple(arbSafePath, arbTextContent), {
        selector: ([p]) => p,
        minLength: 1,
        maxLength: 5,
      });
      const arbBinaryBytes = fc.uint8Array({ minLength: 4, maxLength: 64 });

      await fc.assert(
        fc.asyncProperty(arbTextFiles, arbBinaryBytes, async (textEntries, binBytes) => {
          const files: Record<string, ProjectFileEntry> = {};
          // Ensure a root-level file exists so unwrapSingleRootDirectory doesn't strip a single shared folder.
          files['main.tex'] = {
            content: '\\documentclass{article}\n\\begin{document}\nHi\n\\end{document}\n',
            hash: await sha256Hex(
              '\\documentclass{article}\n\\begin{document}\nHi\n\\end{document}\n',
            ),
            isBinary: false,
          };

          for (const [path, text] of textEntries) {
            if (path === 'main.tex') continue;
            files[path] = { content: text, hash: await sha256Hex(text), isBinary: false };
          }
          files['assets/fig.png'] = {
            content: binBytes,
            hash: await sha256Hex(binBytes),
            isBinary: true,
          };

          const project: ProjectData = { meta: makeProjectMeta(), files };
          const zipped = exportProjectZip(project);
          const imported = await importProjectZip(zipped, 'paper.zip');

          expect(Object.keys(imported.files).sort()).toEqual(Object.keys(files).sort());
          for (const [path, original] of Object.entries(files)) {
            expect(imported.files[path].hash).toBe(original.hash);
            expect(imported.files[path].isBinary).toBe(original.isBinary);
          }
        }),
        { numRuns: 40 },
      );
    });

    it('importProjectZip strips traversal paths, absolute paths, and macOS metadata entries', async () => {
      await fc.assert(
        fc.asyncProperty(arbSeg, async (safeName) => {
          const safePath = `${safeName}.tex`;
          const archive = zipSync({
            [safePath]: strToU8(
              '\\documentclass{article}\n\\begin{document}\nOk\n\\end{document}\n',
            ),
            '../escape.tex': strToU8('bad'),
            '/etc/passwd': strToU8('bad'),
            'C:/windows/win.tex': strToU8('bad'),
            '__MACOSX/main.tex': strToU8('junk'),
            '.DS_Store': strToU8('junk'),
            '._main.tex': strToU8('junk'),
          });

          const imported = await importProjectZip(archive, 'safe.zip');
          expect(Object.keys(imported.files)).toEqual([safePath]);
          expect(imported.mainFile).toBe(safePath);
        }),
        { numRuns: 40 },
      );
    });

    it('detectProjectMainFile and detectProjectEngine honor % !TEX program magic comments', () => {
      fc.assert(
        fc.property(
          fc.constantFrom<'pdflatex' | 'xelatex'>('pdflatex', 'xelatex'),
          fc.boolean(),
          (magicProgram, includeFontspec) => {
            const fontLine = includeFontspec ? '\\usepackage{fontspec}\n' : '';
            const content = `% !TEX program = ${magicProgram}\n\\documentclass{article}\n${fontLine}\\begin{document}\nHi\n\\end{document}\n`;
            const decoded = decodeProjectFileBytes('main.tex', strToU8(content));
            expect(decoded.isBinary).toBe(false);

            const files: Record<string, ProjectFileEntry> = {
              'main.tex': { content: decoded.content, hash: 'h1', isBinary: false },
              'sub/notes.tex': { content: 'notes', hash: 'h2', isBinary: false },
            };

            const mainFile = detectProjectMainFile(files);
            expect(mainFile).toBe('main.tex');
            expect(detectProjectEngine(files, mainFile)).toBe(magicProgram);
          },
        ),
        { numRuns: 40 },
      );
    });
  });
});
