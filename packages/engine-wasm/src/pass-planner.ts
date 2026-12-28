import {
  detectRerunNeeded,
  extractAuxCitationSignature,
  type TexEngine,
} from '@texys/compiler-core';

export interface ShouldRunBibtexInput {
  auxContent: string;
  hasBbl: boolean;
  currentBibHash: string;
  prevBibHash: string | null;
  prevCitationsSig: string | null;
}

export interface ShouldRunBibtexResult {
  run: boolean;
  citationsSig: string;
}

export interface ShouldRunAnotherTexPassInput {
  passNumber: number;
  maxPasses: number;
  bibtexRan: boolean;
  log: string;
  prevAuxHash: string | null;
  nextAuxHash: string;
}

export interface ShouldRunXdvipdfmxInput {
  engine: TexEngine;
  willRerun: boolean;
  hasEmittedIntermediate: boolean;
}

export function shouldUseFormatCache(
  engine: TexEngine,
  graphCacheable: boolean,
  forceFullRebuild: boolean,
  isNegativelyCached: boolean,
): boolean {
  if (engine !== 'pdflatex') return false;
  return graphCacheable && !forceFullRebuild && !isNegativelyCached;
}

const BIBDATA_RE = /\\bibdata\{\s*[^}\s][^}]*\}/;

export function shouldRunBibtex(input: ShouldRunBibtexInput): ShouldRunBibtexResult {
  const { hasCitations, signature } = extractAuxCitationSignature(input.auxContent);
  if (!hasCitations || !BIBDATA_RE.test(input.auxContent)) {
    return { run: false, citationsSig: signature };
  }

  const run =
    !input.hasBbl ||
    input.prevBibHash !== input.currentBibHash ||
    input.prevCitationsSig !== signature;

  return { run, citationsSig: signature };
}

export function shouldRunAnotherTexPass(input: ShouldRunAnotherTexPassInput): boolean {
  if (input.passNumber >= input.maxPasses) return false;
  if (input.bibtexRan) return true;
  if (input.prevAuxHash !== null && input.prevAuxHash === input.nextAuxHash) {
    return false;
  }
  return detectRerunNeeded(input.log);
}

export function shouldRunXdvipdfmx(input: ShouldRunXdvipdfmxInput): boolean {
  if (input.engine !== 'xelatex') return false;
  return !input.willRerun;
}
