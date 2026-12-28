import { describe, expect, it } from 'vitest';
import type { ProjectMeta } from '../src/store/project-db';
import type { RemoteProjectManifest, SyncFileHash } from '../src/services/sync-types';
import { makeConflictPath, planProjectSync } from '../src/services/sync-planner';

const meta = (updatedAt = 100, id = 'p1'): ProjectMeta => ({
  id,
  name: 'Paper',
  engine: 'pdflatex',
  mainFile: 'main.tex',
  autoCompile: true,
  createdAt: 1,
  updatedAt,
});
const f = (hash: string, isBinary = false): SyncFileHash => ({ hash, isBinary });

describe('makeConflictPath', () => {
  it('inserts UTC timestamp before final extension', () => {
    expect(makeConflictPath('main.tex', [], 1700000000000)).toBe(
      'main.conflict-20231114221320.tex',
    );
    expect(makeConflictPath('chapters/one.tex', [], 1700000000000)).toBe(
      'chapters/one.conflict-20231114221320.tex',
    );
  });

  it('handles files without extension', () => {
    expect(makeConflictPath('Makefile', [], 1700000000000)).toBe(
      'Makefile.conflict-20231114221320',
    );
  });

  it('appends numeric suffix before extension when path collides', () => {
    const existing = [
      'a.tex',
      'a.conflict-20231114221320.tex',
      'a.conflict-20231114221320-2.tex',
    ];
    expect(makeConflictPath('a.tex', existing, 1700000000000)).toBe(
      'a.conflict-20231114221320-3.tex',
    );
    expect(
      makeConflictPath(
        'Makefile',
        ['Makefile.conflict-20231114221320'],
        1700000000000,
      ),
    ).toBe('Makefile.conflict-20231114221320-2');
  });
});

describe('planProjectSync', () => {
  it('uploads all files when remote manifest is absent', () => {
    const plan = planProjectSync({
      local: { meta: meta(), files: { 'main.tex': f('h1'), 'note.bin': f('h2', true) } },
      remote: null,
      baseHashes: {},
      now: 1000,
    });
    expect(plan).toEqual({
      uploadFiles: ['main.tex', 'note.bin'],
      downloadFiles: [],
      deleteRemoteFiles: [],
      deleteLocalFiles: [],
      conflictCopies: [],
      nextMeta: meta(),
      nextSyncedHashes: { 'main.tex': 'h1', 'note.bin': 'h2' },
    });
  });

  it('downloads remote-only file and uploads local-only file', () => {
    const remote: RemoteProjectManifest = {
      schemaVersion: 1,
      meta: meta(50),
      files: { 'remote.tex': f('r1') },
    };
    const plan = planProjectSync({
      local: { meta: meta(100), files: { 'local.tex': f('l1') } },
      remote,
      baseHashes: {},
      now: 1000,
    });
    expect(plan).toEqual({
      uploadFiles: ['local.tex'],
      downloadFiles: ['remote.tex'],
      deleteRemoteFiles: [],
      deleteLocalFiles: [],
      conflictCopies: [],
      nextMeta: meta(100),
      nextSyncedHashes: { 'local.tex': 'l1', 'remote.tex': 'r1' },
    });
  });

  it('keeps three-way decisions for local change, remote change, and unchanged', () => {
    const remote: RemoteProjectManifest = {
      schemaVersion: 1,
      meta: meta(100),
      files: {
        'unchanged.tex': f('h1'),
        'local.tex': f('base-l'),
        'remote.tex': f('r2'),
      },
    };
    const plan = planProjectSync({
      local: {
        meta: meta(100),
        files: {
          'unchanged.tex': f('h1'),
          'local.tex': f('l2'),
          'remote.tex': f('base-r'),
        },
      },
      remote,
      baseHashes: {
        'unchanged.tex': 'h1',
        'local.tex': 'base-l',
        'remote.tex': 'base-r',
      },
      now: 1000,
    });
    expect(plan.uploadFiles).toEqual(['local.tex']);
    expect(plan.downloadFiles).toEqual(['remote.tex']);
    expect(plan.conflictCopies).toEqual([]);
    expect(plan.nextSyncedHashes).toEqual({
      'unchanged.tex': 'h1',
      'local.tex': 'l2',
      'remote.tex': 'r2',
    });
  });

  it('deletes remote on unchanged local deletion and restores remote when remote changed', () => {
    const remote: RemoteProjectManifest = {
      schemaVersion: 1,
      meta: meta(100),
      files: { 'deleted.tex': f('d1'), 'restored.tex': f('new') },
    };
    const plan = planProjectSync({
      local: { meta: meta(100), files: {} },
      remote,
      baseHashes: { 'deleted.tex': 'd1', 'restored.tex': 'old' },
      now: 1000,
    });
    expect(plan.deleteRemoteFiles).toEqual(['deleted.tex']);
    expect(plan.downloadFiles).toEqual(['restored.tex']);
    expect(plan.nextSyncedHashes).toEqual({ 'restored.tex': 'new' });
  });

  it('deletes local when remote deleted unchanged and re-uploads when local changed', () => {
    const remote: RemoteProjectManifest = {
      schemaVersion: 1,
      meta: meta(100),
      files: {},
    };
    const plan = planProjectSync({
      local: {
        meta: meta(100),
        files: { 'gone.tex': f('g1'), 'changed.tex': f('c2') },
      },
      remote,
      baseHashes: { 'gone.tex': 'g1', 'changed.tex': 'c1' },
      now: 1000,
    });
    expect(plan.deleteLocalFiles).toEqual(['gone.tex']);
    expect(plan.uploadFiles).toEqual(['changed.tex']);
    expect(plan.nextSyncedHashes).toEqual({ 'changed.tex': 'c2' });
  });

  it('creates conflict copy, downloads remote, uploads copy for diverged files', () => {
    const plan = planProjectSync({
      local: {
        meta: meta(200),
        files: { 'main.tex': f('local2'), 'other.tex': f('o1') },
      },
      remote: {
        schemaVersion: 1,
        meta: meta(100),
        files: { 'main.tex': f('remote2'), 'other.tex': f('o1') },
      },
      baseHashes: { 'main.tex': 'base1', 'other.tex': 'o1' },
      now: 1700000000000,
    });
    expect(plan.conflictCopies).toEqual([
      { fromPath: 'main.tex', toPath: 'main.conflict-20231114221320.tex' },
    ]);
    expect(plan.downloadFiles).toEqual(['main.tex']);
    expect(plan.uploadFiles).toEqual(['main.conflict-20231114221320.tex']);
    expect(plan.deleteRemoteFiles).toEqual([]);
    expect(plan.deleteLocalFiles).toEqual([]);
    expect(plan.nextSyncedHashes).toEqual({
      'main.tex': 'remote2',
      'main.conflict-20231114221320.tex': 'local2',
      'other.tex': 'o1',
    });
    expect(plan.nextMeta).toEqual(meta(200));
  });

  it('treats differing first-sync files as conflict and avoids conflict name collisions', () => {
    const remote: RemoteProjectManifest = {
      schemaVersion: 1,
      meta: meta(100),
      files: {
        'a.tex': f('remote-a'),
        'b.tex': f('remote-b'),
        'a.conflict-20231114221320.tex': f('existing'),
      },
    };
    const plan = planProjectSync({
      local: {
        meta: meta(100),
        files: {
          'a.tex': f('local-a'),
          'b.tex': f('local-b'),
          'a.conflict-20231114221320.tex': f('existing'),
        },
      },
      remote,
      baseHashes: { 'a.conflict-20231114221320.tex': 'existing' },
      now: 1700000000000,
    });
    expect(plan.conflictCopies).toEqual([
      {
        fromPath: 'a.tex',
        toPath: 'a.conflict-20231114221320-2.tex',
      },
      {
        fromPath: 'b.tex',
        toPath: 'b.conflict-20231114221320.tex',
      },
    ]);
    expect(plan.downloadFiles).toEqual(['a.tex', 'b.tex']);
    expect(plan.uploadFiles).toEqual([
      'a.conflict-20231114221320-2.tex',
      'b.conflict-20231114221320.tex',
    ]);
    expect(plan.nextSyncedHashes).toEqual({
      'a.tex': 'remote-a',
      'b.tex': 'remote-b',
      'a.conflict-20231114221320.tex': 'existing',
      'a.conflict-20231114221320-2.tex': 'local-a',
      'b.conflict-20231114221320.tex': 'local-b',
    });
  });

  it('picks newer metadata by updatedAt while keeping local id', () => {
    const newerRemote = planProjectSync({
      local: { meta: meta(100, 'local-id'), files: {} },
      remote: {
        schemaVersion: 1,
        meta: meta(200, 'remote-id'),
        files: {},
      },
      baseHashes: {},
      now: 1000,
    });
    expect(newerRemote.nextMeta).toEqual(meta(200, 'local-id'));

    const tied = planProjectSync({
      local: { meta: meta(100, 'local-id'), files: {} },
      remote: {
        schemaVersion: 1,
        meta: meta(100, 'remote-id'),
        files: {},
      },
      baseHashes: {},
      now: 1000,
    });
    expect(tied.nextMeta).toEqual(meta(100, 'local-id'));
  });

  it('returns action arrays sorted by path', () => {
    const plan = planProjectSync({
      local: {
        meta: meta(100),
        files: { 'z.tex': f('z1'), 'm.tex': f('m1'), 'c.tex': f('c1') },
      },
      remote: {
        schemaVersion: 1,
        meta: meta(100),
        files: { 'y.tex': f('y1'), 'b.tex': f('b1') },
      },
      baseHashes: {},
      now: 1000,
    });
    expect(plan.uploadFiles).toEqual(['c.tex', 'm.tex', 'z.tex']);
    expect(plan.downloadFiles).toEqual(['b.tex', 'y.tex']);
  });
});
