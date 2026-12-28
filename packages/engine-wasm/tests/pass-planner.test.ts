import { describe, expect, it } from 'vitest';
import {
  shouldRunAnotherTexPass,
  shouldRunBibtex,
  shouldRunXdvipdfmx,
  shouldUseFormatCache,
} from '../src/pass-planner.js';

describe('pass-planner', () => {
  describe('shouldUseFormatCache', () => {
    it('always returns false for xelatex', () => {
      expect(shouldUseFormatCache('xelatex', true, false, false)).toBe(false);
      expect(shouldUseFormatCache('xelatex', false, false, false)).toBe(false);
      expect(shouldUseFormatCache('xelatex', true, true, false)).toBe(false);
      expect(shouldUseFormatCache('xelatex', true, false, true)).toBe(false);
    });

    it('returns true for pdflatex only when cacheable, not forced rebuild, and not negatively cached', () => {
      expect(shouldUseFormatCache('pdflatex', true, false, false)).toBe(true);
      expect(shouldUseFormatCache('pdflatex', false, false, false)).toBe(false);
      expect(shouldUseFormatCache('pdflatex', true, true, false)).toBe(false);
      expect(shouldUseFormatCache('pdflatex', true, false, true)).toBe(false);
    });
  });

  describe('shouldRunBibtex', () => {
    const auxWithCite = [
      '\\citation{knuth1984}',
      '\\bibdata{refs}',
      '\\bibstyle{plain}',
    ].join('\n');

    it('skips bibtex8 when no citations are present', () => {
      const result = shouldRunBibtex({
        auxContent: '\\relax\n\\@writefile{toc}{...}\n',
        hasBbl: false,
        currentBibHash: 'bib-1',
        prevBibHash: null,
        prevCitationsSig: null,
      });

      expect(result).toEqual({ run: false, citationsSig: '' });
    });

    it('skips bibtex8 for manual \\thebibliography when citations exist without \\bibdata', () => {
      const result = shouldRunBibtex({
        auxContent: '\\relax\n\\citation{manual1}\n\\bibcite{manual1}{1}\n',
        hasBbl: false,
        currentBibHash: '',
        prevBibHash: null,
        prevCitationsSig: null,
      });

      expect(result).toEqual({ run: false, citationsSig: 'c:manual1|d:|s:' });
    });

    it('skips bibtex8 when .bbl exists and both .bib hash and citation signature match', () => {
      const first = shouldRunBibtex({
        auxContent: auxWithCite,
        hasBbl: false,
        currentBibHash: 'bib-1',
        prevBibHash: null,
        prevCitationsSig: null,
      });
      expect(first.run).toBe(true);

      const second = shouldRunBibtex({
        auxContent: auxWithCite,
        hasBbl: true,
        currentBibHash: 'bib-1',
        prevBibHash: 'bib-1',
        prevCitationsSig: first.citationsSig,
      });
      expect(second).toEqual({ run: false, citationsSig: first.citationsSig });
    });

    it('runs bibtex8 when .bib hash or citation signature changes or .bbl is missing', () => {
      const base = shouldRunBibtex({
        auxContent: auxWithCite,
        hasBbl: true,
        currentBibHash: 'bib-1',
        prevBibHash: 'bib-1',
        prevCitationsSig: null,
      });
      expect(base.run).toBe(true);

      expect(
        shouldRunBibtex({
          auxContent: auxWithCite,
          hasBbl: true,
          currentBibHash: 'bib-2',
          prevBibHash: 'bib-1',
          prevCitationsSig: base.citationsSig,
        }).run,
      ).toBe(true);

      expect(
        shouldRunBibtex({
          auxContent: `${auxWithCite}\n\\citation{lamport1994}`,
          hasBbl: true,
          currentBibHash: 'bib-1',
          prevBibHash: 'bib-1',
          prevCitationsSig: base.citationsSig,
        }).run,
      ).toBe(true);

      expect(
        shouldRunBibtex({
          auxContent: auxWithCite,
          hasBbl: false,
          currentBibHash: 'bib-1',
          prevBibHash: 'bib-1',
          prevCitationsSig: base.citationsSig,
        }).run,
      ).toBe(true);
    });
  });

  describe('shouldRunAnotherTexPass', () => {
    it('caps strictly at maxPasses', () => {
      expect(
        shouldRunAnotherTexPass({
          passNumber: 3,
          maxPasses: 3,
          bibtexRan: true,
          log: 'LaTeX Warning: Label(s) may have changed. Rerun to get cross-references right.',
          prevAuxHash: 'a',
          nextAuxHash: 'b',
        }),
      ).toBe(false);
    });

    it('reruns when bibtex8 ran and passNumber < maxPasses', () => {
      expect(
        shouldRunAnotherTexPass({
          passNumber: 1,
          maxPasses: 3,
          bibtexRan: true,
          log: '',
          prevAuxHash: 'a',
          nextAuxHash: 'a',
        }),
      ).toBe(true);
    });

    it('stops when .aux hash stops changing even if log mentions rerun', () => {
      expect(
        shouldRunAnotherTexPass({
          passNumber: 1,
          maxPasses: 3,
          bibtexRan: false,
          log: 'LaTeX Warning: Citation `missing` on page 1 undefined.',
          prevAuxHash: 'aux-same',
          nextAuxHash: 'aux-same',
        }),
      ).toBe(false);
    });

    it('reruns when rerun trigger appears in log and .aux hash changed (or had no prior hash)', () => {
      expect(
        shouldRunAnotherTexPass({
          passNumber: 1,
          maxPasses: 3,
          bibtexRan: false,
          log: 'Package hyperref Warning: Rerun to get outlines right.',
          prevAuxHash: null,
          nextAuxHash: 'aux-1',
        }),
      ).toBe(true);

      expect(
        shouldRunAnotherTexPass({
          passNumber: 2,
          maxPasses: 3,
          bibtexRan: false,
          log: 'LaTeX Warning: Label(s) may have changed. Rerun to get cross-references right.',
          prevAuxHash: 'aux-1',
          nextAuxHash: 'aux-2',
        }),
      ).toBe(true);

      expect(
        shouldRunAnotherTexPass({
          passNumber: 1,
          maxPasses: 3,
          bibtexRan: false,
          log: 'Output written on main.pdf (3 pages).',
          prevAuxHash: 'aux-1',
          nextAuxHash: 'aux-2',
        }),
      ).toBe(false);
    });
  });

  describe('shouldRunXdvipdfmx', () => {
    it('skips xdvipdfmx on intermediate xelatex passes and runs on final pass', () => {
      expect(
        shouldRunXdvipdfmx({
          engine: 'xelatex',
          willRerun: true,
          hasEmittedIntermediate: false,
        }),
      ).toBe(false);

      expect(
        shouldRunXdvipdfmx({
          engine: 'xelatex',
          willRerun: true,
          hasEmittedIntermediate: true,
        }),
      ).toBe(false);

      expect(
        shouldRunXdvipdfmx({
          engine: 'xelatex',
          willRerun: false,
          hasEmittedIntermediate: false,
        }),
      ).toBe(true);
    });

    it('returns false for pdflatex', () => {
      expect(
        shouldRunXdvipdfmx({
          engine: 'pdflatex',
          willRerun: false,
          hasEmittedIntermediate: false,
        }),
      ).toBe(false);
    });
  });
});
