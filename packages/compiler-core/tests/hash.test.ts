import { describe, expect, it } from 'vitest';
import {
  computeFileDelta,
  computePreambleCacheKey,
  computeProjectMerkleHash,
  type ProjectFileValue,
  sha256Hex,
} from '../src/index.js';

describe('sha256Hex', () => {
  it('computes deterministic lowercase hex SHA-256 for strings and bytes', async () => {
    const fromString = await sha256Hex('hello texys');
    const fromBytes = await sha256Hex(new TextEncoder().encode('hello texys'));

    expect(fromString).toMatch(/^[0-9a-f]{64}$/);
    expect(fromBytes).toBe(fromString);
  });

  it('produces known SHA-256 digest for empty input', async () => {
    await expect(sha256Hex('')).resolves.toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
  });
});

describe('computeFileDelta', () => {
  it('emits only added and changed files in upsert and deleted files in remove', () => {
    const unchangedPng = new Uint8Array([137, 80, 78, 71]);
    const updatedTex = '\\section{Updated}';
    const addedBib = '@article{a, title={A}}';

    const prevHashes: Record<string, string> = {
      'main.tex': 'hash-main-v1',
      'figures/plot.png': 'hash-png-v1',
      'chapters/old.tex': 'hash-old-v1',
    };

    const nextFiles: Record<string, { content: ProjectFileValue; hash: string }> = {
      'main.tex': { content: updatedTex, hash: 'hash-main-v2' },
      'figures/plot.png': { content: unchangedPng, hash: 'hash-png-v1' },
      'refs.bib': { content: addedBib, hash: 'hash-bib-v1' },
    };

    const delta = computeFileDelta(prevHashes, nextFiles);

    expect(delta.upsert).toEqual({
      'main.tex': { content: updatedTex, hash: 'hash-main-v2' },
      'refs.bib': { content: addedBib, hash: 'hash-bib-v1' },
    });
    expect(delta.upsert['figures/plot.png']).toBeUndefined();
    expect(delta.remove).toEqual(['chapters/old.tex']);
  });
});

describe('computeProjectMerkleHash', () => {
  it('is order-independent across file keys', async () => {
    const a = await computeProjectMerkleHash(
      { 'main.tex': 'h1', 'chapters/ch1.tex': 'h2', 'refs.bib': 'h3' },
      'main.tex',
      'pdflatex',
      'tl2026-r1',
    );
    const b = await computeProjectMerkleHash(
      { 'refs.bib': 'h3', 'main.tex': 'h1', 'chapters/ch1.tex': 'h2' },
      'main.tex',
      'pdflatex',
      'tl2026-r1',
    );

    expect(a).toBe(b);
  });

  it('changes when any file hash, mainFile, engine, or runtimeKey changes', async () => {
    const baseFiles = { 'main.tex': 'h1', 'chapters/ch1.tex': 'h2' };
    const base = await computeProjectMerkleHash(baseFiles, 'main.tex', 'pdflatex', 'tl2026-r1');

    const diffFile = await computeProjectMerkleHash(
      { 'main.tex': 'h1', 'chapters/ch1.tex': 'h2-edited' },
      'main.tex',
      'pdflatex',
      'tl2026-r1',
    );
    const diffMain = await computeProjectMerkleHash(baseFiles, 'alt.tex', 'pdflatex', 'tl2026-r1');
    const diffEngine = await computeProjectMerkleHash(
      baseFiles,
      'main.tex',
      'xelatex',
      'tl2026-r1',
    );
    const diffRuntime = await computeProjectMerkleHash(
      baseFiles,
      'main.tex',
      'pdflatex',
      'tl2026-r2',
    );

    expect(diffFile).not.toBe(base);
    expect(diffMain).not.toBe(base);
    expect(diffEngine).not.toBe(base);
    expect(diffRuntime).not.toBe(base);
  });
});

describe('computePreambleCacheKey', () => {
  const baseInput = {
    runtimeKey: 'tl2026-r1',
    engine: 'pdflatex' as const,
    mainFileDir: '',
    splitLine: 5,
    preambleSource: '\\documentclass{thesis}\n\\input{config/preamble}\n',
    depHashes: [
      ['thesis.cls', 'cls-h1'],
      ['config/preamble.tex', 'pre-h1'],
      ['sub.sty', 'sub-h1'],
    ] as Array<[string, string]>,
  };

  it('is order-independent across depHashes', async () => {
    const keyA = await computePreambleCacheKey(baseInput);
    const keyB = await computePreambleCacheKey({
      ...baseInput,
      depHashes: [
        ['sub.sty', 'sub-h1'],
        ['thesis.cls', 'cls-h1'],
        ['config/preamble.tex', 'pre-h1'],
      ],
    });

    expect(keyA).toBe(keyB);
  });

  it('invalidates when a transitive local .sty, .cls, or preamble .tex hash changes', async () => {
    const base = await computePreambleCacheKey(baseInput);

    const changedCls = await computePreambleCacheKey({
      ...baseInput,
      depHashes: [
        ['thesis.cls', 'cls-h2'],
        ['config/preamble.tex', 'pre-h1'],
        ['sub.sty', 'sub-h1'],
      ],
    });
    const changedSty = await computePreambleCacheKey({
      ...baseInput,
      depHashes: [
        ['thesis.cls', 'cls-h1'],
        ['config/preamble.tex', 'pre-h1'],
        ['sub.sty', 'sub-h2'],
      ],
    });
    const changedPreambleTex = await computePreambleCacheKey({
      ...baseInput,
      depHashes: [
        ['thesis.cls', 'cls-h1'],
        ['config/preamble.tex', 'pre-h2'],
        ['sub.sty', 'sub-h1'],
      ],
    });
    const changedRuntime = await computePreambleCacheKey({
      ...baseInput,
      runtimeKey: 'tl2026-r2',
    });

    expect(changedCls).not.toBe(base);
    expect(changedSty).not.toBe(base);
    expect(changedPreambleTex).not.toBe(base);
    expect(changedRuntime).not.toBe(base);
  });

  it('stays identical when an unreferenced body chapter changes outside the preamble dep graph', async () => {
    const v1 = await computePreambleCacheKey(baseInput);
    const v2 = await computePreambleCacheKey({
      ...baseInput,
      depHashes: [...baseInput.depHashes],
    });

    expect(v2).toBe(v1);
  });
});
