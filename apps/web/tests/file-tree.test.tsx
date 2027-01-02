import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AssetPreview } from '../src/components/AssetPreview';
import { FileTree, type FileTreeProps } from '../src/components/FileTree';
import type { ProjectFileEntry } from '../src/store/project-db';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const EMOJI_REGEX = /\p{Extended_Pictographic}/u;

function textEntry(content: string): ProjectFileEntry {
  return {
    content,
    hash: `hash-${content.length}`,
    isBinary: false,
  };
}

function binaryEntry(bytes: number[]): ProjectFileEntry {
  return {
    content: new Uint8Array(bytes),
    hash: `bin-${bytes.length}`,
    isBinary: true,
  };
}

function createSampleFiles(): Record<string, ProjectFileEntry> {
  return {
    'main.tex': textEntry('\\documentclass{article}\\begin{document}Hi\\end{document}'),
    'chapters/intro.tex': textEntry('\\section{Intro}'),
    'figures/plot.png': binaryEntry([137, 80, 78, 71]),
    'refs.bib': textEntry('@article{a}'),
  };
}

function renderFileTree(overrides: Partial<FileTreeProps> = {}) {
  const props: FileTreeProps = {
    files: createSampleFiles(),
    activePath: 'main.tex',
    mainFile: 'main.tex',
    onSelectFile: vi.fn(),
    onCreateFile: vi.fn(),
    onCreateFolder: vi.fn(),
    onRenamePath: vi.fn(),
    onDeletePath: vi.fn(),
    onUploadFiles: vi.fn(),
    onSetMainFile: vi.fn(),
    ...overrides,
  };

  const result = render(<FileTree {...props} />);
  return { ...result, props };
}

function createFileInputErrorAssertion(input: HTMLElement, expectedPattern: RegExp) {
  expect(input).toHaveAttribute('aria-invalid', 'true');
  const describedBy = input.getAttribute('aria-describedby');
  expect(describedBy, 'expected input to have aria-describedby').toBeTruthy();
  const errorEl = document.getElementById(describedBy as string);
  expect(errorEl, `expected element with id="${describedBy}"`).not.toBeNull();
  expect(errorEl).toHaveTextContent(expectedPattern);
}

describe('FileTree', () => {
  it('renders nested hierarchy sorted folders-first, marks active & main file, and emits zero emojis', async () => {
    const user = userEvent.setup();
    const { container, props } = renderFileTree();

    const tree = screen.getByRole('tree', { name: 'Project files' });
    const items = within(tree).getAllByRole('treeitem');
    const labels = items.map((el) => (el.textContent ?? '').replace(/\s+/g, ' ').trim());

    expect(labels[0]).toBe('chapters');
    expect(labels[1]).toBe('intro.tex');
    expect(labels[2]).toBe('figures');
    expect(labels[3]).toBe('plot.png');
    expect(labels[4]).toContain('main.tex');
    expect(labels[4]).toContain('Main');
    expect(labels[5]).toBe('refs.bib');

    expect(items[4]).toHaveAttribute('aria-current', 'true');
    expect(items[4]).toHaveAttribute('aria-selected', 'true');
    expect(EMOJI_REGEX.test(container.textContent ?? '')).toBe(false);

    await user.click(items[1]);
    expect(props.onSelectFile).toHaveBeenCalledWith('chapters/intro.tex');

    expect(
      screen.queryByRole('button', { name: 'Set figures/plot.png as main file' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Set main.tex as main file' }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Set chapters/intro.tex as main file' }));
    expect(props.onSetMainFile).toHaveBeenCalledWith('chapters/intro.tex');
  });

  it('expands and collapses folders via click and keyboard Enter, Space, ArrowLeft, and ArrowRight', async () => {
    const user = userEvent.setup();
    renderFileTree();

    const chaptersItem = screen.getByRole('treeitem', { name: 'chapters' });
    expect(chaptersItem).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('treeitem', { name: 'intro.tex' })).toBeInTheDocument();

    await user.click(chaptersItem);
    expect(chaptersItem).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('treeitem', { name: 'intro.tex' })).not.toBeInTheDocument();

    await user.click(chaptersItem);
    expect(chaptersItem).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('treeitem', { name: 'intro.tex' })).toBeInTheDocument();

    chaptersItem.focus();
    await user.keyboard('{Enter}');
    expect(chaptersItem).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('treeitem', { name: 'intro.tex' })).not.toBeInTheDocument();

    await user.keyboard(' ');
    expect(chaptersItem).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('treeitem', { name: 'intro.tex' })).toBeInTheDocument();

    await user.keyboard('{ArrowLeft}');
    expect(chaptersItem).toHaveAttribute('aria-expanded', 'false');

    await user.keyboard('{ArrowRight}');
    expect(chaptersItem).toHaveAttribute('aria-expanded', 'true');
  });

  it('validates new file names against empty, traversal, leading slash, NUL bytes, and duplicates via aria-describedby', async () => {
    const user = userEvent.setup();
    const { props } = renderFileTree();

    await user.click(screen.getByRole('button', { name: 'New file' }));
    const input = screen.getByRole('textbox', { name: 'New file path' });

    await user.keyboard('{Enter}');
    createFileInputErrorAssertion(input, /enter a file or folder name/i);
    expect(props.onCreateFile).not.toHaveBeenCalled();

    await user.type(input, '   {Enter}');
    createFileInputErrorAssertion(input, /enter a file or folder name/i);
    expect(props.onCreateFile).not.toHaveBeenCalled();

    await user.clear(input);
    await user.type(input, '../escape.tex{Enter}');
    createFileInputErrorAssertion(input, /traversal|\.\./i);
    expect(props.onCreateFile).not.toHaveBeenCalled();

    await user.clear(input);
    await user.type(input, '/abs.tex{Enter}');
    createFileInputErrorAssertion(input, /leading slash/i);
    expect(props.onCreateFile).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: 'bad\0name.tex' } });
    fireEvent.submit(input.closest('form') as HTMLFormElement);
    createFileInputErrorAssertion(input, /null/i);
    expect(props.onCreateFile).not.toHaveBeenCalled();

    await user.clear(input);
    await user.type(input, 'main.tex{Enter}');
    createFileInputErrorAssertion(input, /already exists/i);
    expect(props.onCreateFile).not.toHaveBeenCalled();

    await user.clear(input);
    await user.type(input, 'chapters/summary.tex{Enter}');
    expect(props.onCreateFile).toHaveBeenCalledWith('chapters/summary.tex');
    expect(screen.queryByRole('textbox', { name: 'New file path' })).not.toBeInTheDocument();
  });

  it('supports creating files inside a folder, creating empty folders, renaming with validation, and Escape cancel', async () => {
    const user = userEvent.setup();
    const { props } = renderFileTree();

    await user.click(screen.getByRole('button', { name: 'New file in chapters' }));
    const nestedInput = screen.getByRole('textbox', { name: 'New file path' });
    expect(nestedInput).toHaveValue('chapters/');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('textbox', { name: 'New file path' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'New folder' }));
    const folderInput = screen.getByRole('textbox', { name: 'New folder path' });
    await user.type(folderInput, 'appendices{Enter}');
    expect(props.onCreateFolder).toHaveBeenCalledWith('appendices');
    expect(screen.getByRole('treeitem', { name: 'appendices' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Rename chapters/intro.tex' }));
    const renameInput = screen.getByRole('textbox', { name: 'Rename path' });
    await user.clear(renameInput);
    await user.type(renameInput, 'refs.bib{Enter}');
    createFileInputErrorAssertion(renameInput, /already exists/i);
    expect(props.onRenamePath).not.toHaveBeenCalled();

    await user.clear(renameInput);
    await user.type(renameInput, 'chapters/overview.tex{Enter}');
    expect(props.onRenamePath).toHaveBeenCalledWith('chapters/intro.tex', 'chapters/overview.tex');
  });

  it('prompts confirmation before deleting and cancels on Escape', async () => {
    const user = userEvent.setup();
    const { props } = renderFileTree();

    await user.click(screen.getByRole('button', { name: 'Delete figures/plot.png' }));
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent('figures/plot.png');

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(props.onDeletePath).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Delete figures/plot.png' }));
    const confirmDialog = screen.getByRole('alertdialog');
    await user.click(within(confirmDialog).getByRole('button', { name: 'Delete file' }));
    expect(props.onDeletePath).toHaveBeenCalledWith('figures/plot.png');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('guards against deleting the sole remaining .tex file directly or via its parent folder', async () => {
    const user = userEvent.setup();
    const { props } = renderFileTree({
      files: {
        'src/only.tex': textEntry('\\documentclass{article}\\begin{document}Solo\\end{document}'),
        'figures/plot.png': binaryEntry([137, 80, 78, 71]),
      },
      activePath: 'src/only.tex',
      mainFile: 'src/only.tex',
    });

    await user.click(screen.getByRole('button', { name: 'Delete src/only.tex' }));
    const fileDialog = screen.getByRole('alertdialog');
    expect(fileDialog).toHaveTextContent(/only \.tex file/i);
    expect(
      within(fileDialog).queryByRole('button', { name: /^Delete (?:file|folder)$/i }),
    ).not.toBeInTheDocument();
    await user.click(within(fileDialog).getByRole('button', { name: 'Keep file' }));
    expect(props.onDeletePath).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Delete src' }));
    const folderDialog = screen.getByRole('alertdialog');
    expect(folderDialog).toHaveTextContent(/only \.tex file/i);
    expect(
      within(folderDialog).queryByRole('button', { name: /^Delete (?:file|folder)$/i }),
    ).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(props.onDeletePath).not.toHaveBeenCalled();
  });

  it('supports keyboard-accessible Upload files button and drag-and-drop file/folder uploads with path sanitization', async () => {
    const user = userEvent.setup();
    const { props, container } = renderFileTree();

    const uploadBtn = screen.getByRole('button', { name: 'Upload files' });
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput).not.toBeNull();
    const clickSpy = vi.spyOn(fileInput, 'click');

    uploadBtn.focus();
    await user.keyboard('{Enter}');
    expect(clickSpy).toHaveBeenCalledTimes(1);

    const png = new File([new Uint8Array([1, 2, 3])], 'diagram.png', { type: 'image/png' });
    await user.upload(fileInput, png);
    expect(props.onUploadFiles).toHaveBeenCalledWith([{ path: 'diagram.png', file: png }]);

    const dropzone = screen.getByTestId('file-tree-dropzone');
    fireEvent.dragEnter(dropzone, { dataTransfer: { types: ['Files'] } });
    expect(dropzone).toHaveAttribute('data-drag-over', 'true');
    expect(screen.getByText('Drop files or folders to upload')).toBeInTheDocument();

    const droppedTex = new File(['hello'], 'notes.tex', { type: 'text/plain' });
    const macJunk = new File(['junk'], '.DS_Store', { type: 'application/octet-stream' });

    fireEvent.drop(dropzone, {
      dataTransfer: {
        files: [droppedTex, macJunk],
      },
    });
    expect(dropzone).toHaveAttribute('data-drag-over', 'false');
    await waitFor(() => {
      expect(props.onUploadFiles).toHaveBeenCalledWith([{ path: 'notes.tex', file: droppedTex }]);
    });
    expect(screen.getByRole('alert')).toHaveTextContent(/skipped 1/i);

    const nestedPng = new File([new Uint8Array([9, 8])], 'fig.png', { type: 'image/png' });
    const mockFileEntry = {
      isFile: true,
      isDirectory: false,
      name: 'fig.png',
      file: (cb: (file: File) => void) => cb(nestedPng),
    };
    const mockDirEntry = {
      isFile: false,
      isDirectory: true,
      name: 'images',
      createReader: () => {
        let done = false;
        return {
          readEntries: (cb: (entries: unknown[]) => void) => {
            if (done) {
              cb([]);
            } else {
              done = true;
              cb([mockFileEntry]);
            }
          },
        };
      },
    };

    fireEvent.drop(dropzone, {
      dataTransfer: {
        items: [
          {
            kind: 'file',
            webkitGetAsEntry: () => mockDirEntry,
          },
        ],
        files: [],
      },
    });

    await waitFor(() => {
      expect(props.onUploadFiles).toHaveBeenCalledWith([
        { path: 'images/fig.png', file: nestedPng },
      ]);
    });
  });

  it('snapshots all DataTransfer entries synchronously before awaiting so multi-item drops survive DataTransfer clearing', async () => {
    const { props } = renderFileTree();
    const dropzone = screen.getByTestId('file-tree-dropzone');

    const firstFile = new File(['\\section{One}'], 'one.tex', { type: 'text/plain' });
    const secondFile = new File([new Uint8Array([1, 2])], 'two.png', { type: 'image/png' });
    const thirdNestedFile = new File(['\\section{Three}'], 'three.tex', { type: 'text/plain' });

    let cleared = false;
    const clearDataTransfer = () => {
      cleared = true;
      dataTransfer.items.length = 0;
      dataTransfer.files.length = 0;
    };

    const makeFileEntry = (name: string, file: File) => ({
      isFile: true,
      isDirectory: false,
      name,
      file: (cb: (resolved: File) => void) => {
        queueMicrotask(() => {
          clearDataTransfer();
          cb(file);
        });
      },
    });

    const folderEntry = {
      isFile: false,
      isDirectory: true,
      name: 'chapters',
      createReader: () => {
        let done = false;
        return {
          readEntries: (cb: (entries: unknown[]) => void) => {
            queueMicrotask(() => {
              if (done) {
                cb([]);
              } else {
                done = true;
                cb([makeFileEntry('three.tex', thirdNestedFile)]);
              }
            });
          },
        };
      },
    };

    const entryList = [
      makeFileEntry('one.tex', firstFile),
      makeFileEntry('two.png', secondFile),
      folderEntry,
    ];

    const dataTransfer = {
      items: entryList.map((entry) => ({
        kind: 'file',
        webkitGetAsEntry: () => (cleared ? null : entry),
      })),
      files: [firstFile, secondFile],
    };

    fireEvent.drop(dropzone, { dataTransfer });

    await waitFor(() => {
      expect(props.onUploadFiles).toHaveBeenCalledTimes(1);
    });
    expect(props.onUploadFiles).toHaveBeenCalledWith([
      { path: 'one.tex', file: firstFile },
      { path: 'two.png', file: secondFile },
      { path: 'chapters/three.tex', file: thirdNestedFile },
    ]);
  });

  it('gives every icon-only button in FileTree an explicit aria-label', () => {
    const { container } = renderFileTree();
    const buttons = container.querySelectorAll('button');
    for (const button of buttons) {
      const text = (button.textContent ?? '').trim();
      if (!text) {
        const label = button.getAttribute('aria-label')?.trim() ?? '';
        expect(label.length).toBeGreaterThan(0);
      }
    }
  });

  it('keeps destructive and accent row action buttons free of conflicting default Tailwind v4 tone classes', () => {
    renderFileTree();

    const folderRename = screen.getByRole('button', { name: 'Rename chapters' });
    expect(folderRename).toHaveClass('hover:bg-secondary', 'hover:text-foreground');

    const folderDelete = screen.getByRole('button', { name: 'Delete chapters' });
    expect(folderDelete).toHaveClass('hover:bg-card', 'hover:text-destructive-foreground');
    expect(folderDelete).not.toHaveClass('hover:bg-secondary');
    expect(folderDelete).not.toHaveClass('hover:text-foreground');

    const fileStar = screen.getByRole('button', { name: 'Set chapters/intro.tex as main file' });
    expect(fileStar).toHaveClass('hover:bg-card', 'hover:text-accent-foreground');
    expect(fileStar).not.toHaveClass('hover:bg-secondary');
    expect(fileStar).not.toHaveClass('hover:text-foreground');

    const fileDelete = screen.getByRole('button', { name: 'Delete figures/plot.png' });
    expect(fileDelete).toHaveClass('hover:bg-card', 'hover:text-destructive-foreground');
    expect(fileDelete).not.toHaveClass('hover:bg-secondary');
    expect(fileDelete).not.toHaveClass('hover:text-foreground');
  });

  it('uses an h-10 header and triggers onCollapseSidebar from the Hide file tree button', async () => {
    const user = userEvent.setup();
    const onCollapseSidebar = vi.fn();
    renderFileTree({ onCollapseSidebar });

    const heading = screen.getByRole('heading', { name: 'Files' });
    const header = heading.closest('div');
    expect(header).toHaveClass('h-10');

    const collapseBtn = screen.getByRole('button', { name: 'Hide file tree' });
    await user.click(collapseBtn);
    expect(onCollapseSidebar).toHaveBeenCalledTimes(1);
  });

  it('enforces touch-safe row actions, 24px upload warning dismiss target, logical indentation, and mobile-safe inline inputs', async () => {
    const user = userEvent.setup();
    renderFileTree();

    const chaptersItem = screen.getByRole('treeitem', { name: 'chapters' });
    expect(chaptersItem.style.paddingInlineStart).toBe('8px');
    const renameChaptersBtn = screen.getByRole('button', { name: 'Rename chapters' });
    expect(renameChaptersBtn.parentElement?.className).toContain(
      '[@media(hover:hover)_and_(pointer:fine)]:opacity-0',
    );

    await user.click(screen.getByRole('button', { name: 'New file' }));
    const input = screen.getByRole('textbox', { name: 'New file path' });
    expect(input).toHaveClass('text-base', 'sm:text-xs');
    expect(input).toHaveAttribute('placeholder', 'chapters/method.tex');

    const dropzone = screen.getByTestId('file-tree-dropzone');
    const macJunk = new File(['junk'], '.DS_Store', { type: 'application/octet-stream' });
    fireEvent.drop(dropzone, { dataTransfer: { files: [macJunk] } });
    const dismissBtn = await screen.findByRole('button', { name: 'Dismiss upload warning' });
    expect(dismissBtn).toHaveClass('size-6');
  });
});

describe('AssetPreview', () => {
  it('renders image preview via object URL and revokes URLs cleanly on change and unmount', () => {
    let counter = 0;
    const createObjectURL = vi.fn(() => `blob:texys-${++counter}`);
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL });

    const { rerender, unmount, container } = render(
      <AssetPreview path="figures/plot.png" content={new Uint8Array([137, 80, 78, 71])} />,
    );

    const img = screen.getByRole('img', { name: 'plot.png' });
    expect(img).toHaveAttribute('src', 'blob:texys-1');
    expect(img).toHaveClass('max-h-[70dvh]', 'outline', '-outline-offset-1');
    expect(img.parentElement).toHaveClass('rounded-2xl');
    expect(screen.getByText('figures/plot.png')).toBeInTheDocument();
    expect(screen.getByText('4 B')).toBeInTheDocument();
    expect(EMOJI_REGEX.test(container.textContent ?? '')).toBe(false);

    rerender(
      <AssetPreview
        path="figures/photo.jpg"
        content={new Uint8Array([255, 216, 255, 224, 0, 16])}
      />,
    );
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:texys-1');
    expect(screen.getByRole('img', { name: 'photo.jpg' })).toHaveAttribute('src', 'blob:texys-2');

    unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:texys-2');
  });

  it('renders PDF preview via object element with download link and revokes URL on unmount', () => {
    const createObjectURL = vi.fn(() => 'blob:texys-pdf-1');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL });

    const { unmount } = render(
      <AssetPreview path="docs/appendix.pdf" content={new Uint8Array([37, 80, 68, 70])} />,
    );

    const objectEl = document.querySelector('object[type="application/pdf"]');
    expect(objectEl).not.toBeNull();
    expect(objectEl).toHaveAttribute('data', 'blob:texys-pdf-1');
    const downloadLink = screen.getByRole('link', { name: 'Download' });
    expect(downloadLink).toHaveAttribute('href', 'blob:texys-pdf-1');
    expect(downloadLink).toHaveAttribute('download', 'appendix.pdf');
    expect(
      within(objectEl as HTMLElement).getByRole('link', { name: 'Download PDF' }),
    ).toHaveAttribute('href', 'blob:texys-pdf-1');

    unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:texys-pdf-1');
  });

  it('renders font specimen fallback gracefully without FontFace and copies exact \\setmainfont snippet', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('FontFace', undefined);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const { container } = render(
      <AssetPreview path="fonts/DejaVuSans.ttf" content={new Uint8Array(2048)} />,
    );

    const snippet = '\\setmainfont{DejaVuSans}[Path=fonts/, Extension=.ttf]';
    expect(screen.getByText(snippet)).toBeInTheDocument();
    expect(screen.getByText(/preview unavailable/i)).toBeInTheDocument();
    expect(screen.getByText('2.0 KB')).toBeInTheDocument();
    expect(EMOJI_REGEX.test(container.textContent ?? '')).toBe(false);

    const copyBtn = screen.getByRole('button', { name: /copy snippet/i });
    await user.click(copyBtn);
    expect(writeText).toHaveBeenCalledWith(snippet);
    expect(screen.getByRole('button', { name: /copied/i })).toBeInTheDocument();
  });

  it('loads and cleans up live FontFace specimen when supported', async () => {
    const added: unknown[] = [];
    const deleted: unknown[] = [];
    const loadSpy = vi.fn(async function (this: unknown) {
      return this;
    });

    class MockFontFace {
      family: string;
      source: unknown;
      constructor(family: string, source: unknown) {
        this.family = family;
        this.source = source;
      }
      load = loadSpy;
    }

    vi.stubGlobal('FontFace', MockFontFace);
    Object.defineProperty(document, 'fonts', {
      value: {
        add: (face: unknown) => added.push(face),
        delete: (face: unknown) => deleted.push(face),
      },
      configurable: true,
    });

    const { unmount } = render(
      <AssetPreview path="MySerif.otf" content={new Uint8Array([0, 1, 0, 0])} />,
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(loadSpy).toHaveBeenCalledTimes(1);
    expect(added).toHaveLength(1);
    expect(screen.getByText('\\setmainfont{MySerif}[Path=./, Extension=.otf]')).toBeInTheDocument();
    expect(screen.getByText(/The quick brown fox/i)).toBeInTheDocument();

    unmount();
    expect(deleted).toHaveLength(1);
    expect(deleted[0]).toBe(added[0]);
  });

  it('provides XeLaTeX recovery guidance when FontFace fails to decode a font', async () => {
    class FailingFontFace {
      load = vi.fn().mockRejectedValue(new Error('Invalid SFNT header'));
    }

    vi.stubGlobal('FontFace', FailingFontFace);
    Object.defineProperty(document, 'fonts', {
      value: { add: vi.fn(), delete: vi.fn() },
      configurable: true,
    });

    render(<AssetPreview path="fonts/BadFont.ttf" content={new Uint8Array([0, 1, 2])} />);

    expect(
      await screen.findByText(/Check that the file is a valid \.ttf or \.otf font.*XeLaTeX/i),
    ).toBeInTheDocument();
  });

  it('renders generic metadata fallback for unsupported binary assets', () => {
    const createObjectURL = vi.fn(() => 'blob:texys-bin-1');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL });

    const { unmount } = render(
      <AssetPreview path="data/archive.bin" content={new Uint8Array(1536)} />,
    );

    expect(screen.getByText('data/archive.bin')).toBeInTheDocument();
    expect(screen.getByText('1.5 KB')).toBeInTheDocument();
    expect(screen.getByText(/preview is not supported for this file/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /download/i })).toHaveAttribute(
      'download',
      'archive.bin',
    );

    unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:texys-bin-1');
  });
});

describe('Semantic token hygiene', () => {
  it('contains zero raw hex color literals in FileTree.tsx and AssetPreview.tsx', () => {
    const fileTreeSource = readFileSync(
      resolve(process.cwd(), 'src/components/FileTree.tsx'),
      'utf8',
    );
    const assetPreviewSource = readFileSync(
      resolve(process.cwd(), 'src/components/AssetPreview.tsx'),
      'utf8',
    );
    const hexPattern = /#[0-9a-fA-F]{3,8}\b/;
    expect(hexPattern.test(fileTreeSource)).toBe(false);
    expect(hexPattern.test(assetPreviewSource)).toBe(false);
  });
});
