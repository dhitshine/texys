// @vitest-environment jsdom

import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  createBlankProject,
  duplicateProjectData,
  importZipAsProject,
  slugifyProjectName,
} from '../src/services/project-actions';

describe('project-actions', () => {
  it('slugifies project names with a safe fallback', () => {
    expect(slugifyProjectName('My Quantum Paper (v2)!')).toBe('my-quantum-paper-v2');
    expect(slugifyProjectName('   !!!   ')).toBe('texys-project');
  });

  it('creates blank pdfLaTeX and XeLaTeX projects and duplicates with isolated binary copies', async () => {
    const xe = await createBlankProject(1, { name: 'Unicode Study', engine: 'xelatex' });
    expect(xe.meta.name).toBe('Unicode Study');
    expect(xe.meta.engine).toBe('xelatex');
    expect(xe.files['main.tex'].content).toContain('\\usepackage{fontspec}');

    const rawBytes = new Uint8Array([1, 2, 3, 4]);
    xe.files['font.ttf'] = { content: rawBytes, hash: 'h-font', isBinary: true };

    const copy = duplicateProjectData(xe);
    expect(copy.meta.id).not.toBe(xe.meta.id);
    expect(copy.meta.name).toBe('Unicode Study (Copy)');
    expect(copy.files['font.ttf'].content).not.toBe(rawBytes);
    expect(Array.from(copy.files['font.ttf'].content as Uint8Array)).toEqual([1, 2, 3, 4]);
  });

  it('imports a ZIP archive into a ProjectData record', async () => {
    const bytes = zipSync({
      'thesis/main.tex': strToU8(
        '\\documentclass{article}\n\\usepackage{fontspec}\n\\begin{document}Hi\\end{document}\n',
      ),
    });
    const file = new File([new Uint8Array(bytes)], 'thesis.zip', { type: 'application/zip' });
    const imported = await importZipAsProject(file);
    expect(imported.meta.name).toBe('thesis');
    expect(imported.meta.engine).toBe('xelatex');
    expect(imported.meta.mainFile).toBe('main.tex');
  });
});
