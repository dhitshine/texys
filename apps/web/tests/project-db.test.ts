import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { sha256Hex } from '@texys/compiler-core';
import { createProjectStore, type ProjectData } from '../src/store/project-db.js';

let dbSeq = 0;
function nextDbName(): string {
  dbSeq += 1;
  return `texys-test-db-${Date.now()}-${dbSeq}`;
}

async function makeProject(id: string, name: string, updatedAt = 1000): Promise<ProjectData> {
  const mainContent = '\\documentclass{article}\n\\begin{document}\nHi\n\\end{document}\n';
  const ch1Content = '\\section{Intro}\nHello world.\n';
  const fontBytes = new Uint8Array([0, 1, 2, 255, 128, 64]);

  return {
    meta: {
      id,
      name,
      engine: 'pdflatex',
      mainFile: 'main.tex',
      autoCompile: true,
      createdAt: 500,
      updatedAt,
    },
    files: {
      'main.tex': {
        content: mainContent,
        hash: await sha256Hex(mainContent),
        isBinary: false,
      },
      'chapters/intro.tex': {
        content: ch1Content,
        hash: await sha256Hex(ch1Content),
        isBinary: false,
      },
      'chapters/nested/sub.tex': {
        content: 'sub',
        hash: await sha256Hex('sub'),
        isBinary: false,
      },
      'chapters-extra/keep.tex': {
        content: 'keep',
        hash: await sha256Hex('keep'),
        isBinary: false,
      },
      'fonts/sample.ttf': {
        content: fontBytes,
        hash: await sha256Hex(fontBytes),
        isBinary: true,
      },
    },
  };
}

describe('project-db', () => {
  it('supports CRUD lifecycle including binary files and sorted listProjects', async () => {
    const store = createProjectStore(nextDbName());
    expect(await store.listProjects()).toEqual([]);
    expect(await store.getProject('missing')).toBeNull();

    const p1 = await makeProject('p1', 'First', 1000);
    const p2 = await makeProject('p2', 'Second', 2000);
    await store.saveProject(p1);
    await store.saveProject(p2);

    const listed = await store.listProjects();
    expect(listed.map((m) => m.id)).toEqual(['p2', 'p1']);

    const loaded = await store.getProject('p1');
    expect(loaded).not.toBeNull();
    expect(loaded?.meta.name).toBe('First');
    expect(loaded?.files['main.tex'].content).toContain('\\documentclass');
    expect(loaded?.files['fonts/sample.ttf'].isBinary).toBe(true);
    expect(Array.from(loaded?.files['fonts/sample.ttf'].content as Uint8Array)).toEqual([
      0, 1, 2, 255, 128, 64,
    ]);

    const upserted = await store.upsertFile('p1', 'notes.tex', 'updated note');
    expect(upserted.isBinary).toBe(false);
    expect(upserted.hash).toBe(await sha256Hex('updated note'));

    const afterUpsert = await store.getProject('p1');
    expect(afterUpsert?.files['notes.tex'].content).toBe('updated note');
    expect(afterUpsert?.meta.updatedAt).toBeGreaterThanOrEqual(1000);

    await store.deleteFile('p1', 'notes.tex');
    const afterDeleteFile = await store.getProject('p1');
    expect(afterDeleteFile?.files['notes.tex']).toBeUndefined();

    // saveProject replaces stale files for that project
    await store.saveProject({
      meta: { ...p1.meta, updatedAt: 3000 },
      files: {
        'only.tex': { content: 'only', hash: await sha256Hex('only'), isBinary: false },
      },
    });
    const replaced = await store.getProject('p1');
    expect(Object.keys(replaced?.files ?? {})).toEqual(['only.tex']);

    await store.deleteProject('p1');
    expect(await store.getProject('p1')).toBeNull();
    expect((await store.listProjects()).map((m) => m.id)).toEqual(['p2']);
  });

  it('renames folders atomically without touching sibling prefix folders', async () => {
    const store = createProjectStore(nextDbName());
    const project = await makeProject('p-rename', 'Rename Test');
    project.meta.mainFile = 'chapters/intro.tex';
    await store.saveProject(project);

    await store.renamePath('p-rename', 'chapters', 'sections');

    const loaded = await store.getProject('p-rename');
    expect(loaded).not.toBeNull();
    const paths = Object.keys(loaded!.files).sort();
    expect(paths).toEqual([
      'chapters-extra/keep.tex',
      'fonts/sample.ttf',
      'main.tex',
      'sections/intro.tex',
      'sections/nested/sub.tex',
    ]);
    expect(loaded!.meta.mainFile).toBe('sections/intro.tex');
    expect(loaded!.files['sections/intro.tex'].content).toBe('\\section{Intro}\nHello world.\n');
    expect(loaded!.files['chapters-extra/keep.tex'].content).toBe('keep');
  });

  it('renames a single file and updates mainFile when matching', async () => {
    const store = createProjectStore(nextDbName());
    const project = await makeProject('p-file-rename', 'Single Rename');
    await store.saveProject(project);

    await store.renamePath('p-file-rename', 'main.tex', 'paper.tex');

    const loaded = await store.getProject('p-file-rename');
    expect(loaded?.files['main.tex']).toBeUndefined();
    expect(loaded?.files['paper.tex']).toBeDefined();
    expect(loaded?.meta.mainFile).toBe('paper.tex');
  });

  it('preserves overlapping nested paths when renaming a folder into its ancestor', async () => {
    const store = createProjectStore(nextDbName());
    await store.saveProject({
      meta: {
        id: 'p-overlap',
        name: 'Overlap Rename',
        engine: 'pdflatex',
        mainFile: 'a/b/c.tex',
        autoCompile: true,
        createdAt: 1,
        updatedAt: 1,
      },
      files: {
        'a/b/b/c.tex': {
          content: 'inner',
          hash: await sha256Hex('inner'),
          isBinary: false,
        },
        'a/b/c.tex': {
          content: 'outer',
          hash: await sha256Hex('outer'),
          isBinary: false,
        },
      },
    });

    await store.renamePath('p-overlap', 'a/b', 'a');

    const loaded = await store.getProject('p-overlap');
    expect(Object.keys(loaded?.files ?? {}).sort()).toEqual(['a/b/c.tex', 'a/c.tex']);
    expect(loaded?.files['a/b/c.tex']?.content).toBe('inner');
    expect(loaded?.files['a/c.tex']?.content).toBe('outer');
    expect(loaded?.meta.mainFile).toBe('a/c.tex');
  });

  it('rejects invalid rename targets (collision or descendant directory)', async () => {
    const store = createProjectStore(nextDbName());
    await store.saveProject(await makeProject('p-err', 'Err'));

    await expect(store.renamePath('p-err', 'chapters', 'chapters/sub')).rejects.toThrow();
    await expect(store.renamePath('p-err', 'main.tex', 'chapters/intro.tex')).rejects.toThrow();
    await expect(store.renamePath('p-err', 'main.tex', '../escape.tex')).rejects.toThrow();
  });

  it('seeds starter projects once even when ensureSeeded is called concurrently', async () => {
    const store = createProjectStore(nextDbName());
    const [first, second] = await Promise.all([store.ensureSeeded(), store.ensureSeeded()]);

    expect(first.length).toBe(2);
    expect(second.length).toBe(2);
    expect(new Set(first.map((m) => m.id)).size).toBe(2);

    const engines = new Set(first.map((m) => m.engine));
    expect(engines.has('pdflatex')).toBe(true);
    expect(engines.has('xelatex')).toBe(true);

    const xelatexMeta = first.find((m) => m.engine === 'xelatex')!;
    const xelatexProject = await store.getProject(xelatexMeta.id);
    expect(xelatexProject?.files['fonts/DejaVuSans.ttf']?.isBinary).toBe(true);
    const fontBytes = xelatexProject?.files['fonts/DejaVuSans.ttf']?.content as Uint8Array;
    expect(fontBytes.byteLength).toBeGreaterThan(1000);
    expect(Array.from(fontBytes.slice(0, 4))).toEqual([0x00, 0x01, 0x00, 0x00]);
  });
});
