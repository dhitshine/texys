import {
  Check,
  Copy,
  DownloadSimple,
  File,
  FileImage,
  FilePdf,
  SidebarSimple,
  TextAa,
  WarningCircle,
} from '@phosphor-icons/react';
import { type Ref, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';

export interface AssetPreviewProps {
  path: string;
  content: Uint8Array;
  sidebarCollapsed?: boolean;
  onShowSidebar?: () => void;
  showSidebarButtonRef?: Ref<HTMLButtonElement>;
}

type AssetKind = 'image' | 'pdf' | 'font' | 'binary';
type FontLoadState =
  | { status: 'loading' }
  | { status: 'loaded'; family: string }
  | { status: 'unavailable'; reason: string }
  | { status: 'error'; reason: string };

const IMAGE_MIME_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

const FONT_EXTENSIONS = new Set(['.ttf', '.otf', '.ttc', '.pfb']);

function getPathParts(path: string): {
  dir: string;
  fileName: string;
  baseName: string;
  ext: string;
} {
  const slashIdx = path.lastIndexOf('/');
  const dir = slashIdx === -1 ? './' : `${path.slice(0, slashIdx)}/`;
  const fileName = slashIdx === -1 ? path : path.slice(slashIdx + 1);
  const dotIdx = fileName.lastIndexOf('.');
  const baseName = dotIdx === -1 ? fileName : fileName.slice(0, dotIdx);
  const ext = dotIdx === -1 ? '' : fileName.slice(dotIdx).toLowerCase();
  return { dir, fileName, baseName, ext };
}

function getAssetKind(ext: string): AssetKind {
  if (ext in IMAGE_MIME_TYPES) return 'image';
  if (ext === '.pdf') return 'pdf';
  if (FONT_EXTENSIONS.has(ext)) return 'font';
  return 'binary';
}

function getMimeType(ext: string): string {
  if (ext in IMAGE_MIME_TYPES) return IMAGE_MIME_TYPES[ext];
  if (ext === '.pdf') return 'application/pdf';
  if (ext === '.ttf') return 'font/ttf';
  if (ext === '.otf') return 'font/otf';
  if (ext === '.ttc') return 'font/collection';
  return 'application/octet-stream';
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function renderKindIcon(kind: AssetKind) {
  switch (kind) {
    case 'image':
      return <FileImage size={16} className="shrink-0 text-info-foreground" aria-hidden="true" />;
    case 'pdf':
      return (
        <FilePdf size={16} className="shrink-0 text-destructive-foreground" aria-hidden="true" />
      );
    case 'font':
      return <TextAa size={16} className="shrink-0 text-warning-foreground" aria-hidden="true" />;
    case 'binary':
      return <File size={16} className="shrink-0 text-muted-foreground" aria-hidden="true" />;
  }
}

export function AssetPreview({
  path,
  content,
  sidebarCollapsed,
  onShowSidebar,
  showSidebarButtonRef,
}: AssetPreviewProps) {
  const { dir, fileName, baseName, ext } = useMemo(() => getPathParts(path), [path]);
  const kind = getAssetKind(ext);
  const mimeType = getMimeType(ext);
  const formattedSize = useMemo(() => formatByteSize(content.byteLength), [content.byteLength]);
  const fontSnippet = useMemo(
    () => `\\setmainfont{${baseName}}[Path=${dir}, Extension=${ext}]`,
    [baseName, dir, ext],
  );

  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [fontState, setFontState] = useState<FontLoadState>({ status: 'loading' });
  const [copied, setCopied] = useState(false);

  const rawId = useId();
  const safeFamilyId = useMemo(() => rawId.replace(/[^a-zA-Z0-9_-]/g, ''), [rawId]);
  const loadCounterRef = useRef(0);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      setObjectUrl(null);
      return;
    }

    const blob = new Blob([new Uint8Array(content)], { type: mimeType });
    const url = URL.createObjectURL(blob);
    setObjectUrl(url);

    return () => {
      if (typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url);
      }
    };
  }, [content, mimeType]);

  useEffect(() => {
    if (kind !== 'font') {
      return;
    }

    if (ext === '.pfb') {
      setFontState({
        status: 'unavailable',
        reason:
          'Preview is not supported for .pfb fonts. You can still use this font with XeLaTeX.',
      });
      return;
    }

    if (
      typeof FontFace === 'undefined' ||
      typeof document === 'undefined' ||
      !document.fonts ||
      typeof document.fonts.add !== 'function'
    ) {
      setFontState({
        status: 'unavailable',
        reason: 'Live font preview unavailable in this browser environment.',
      });
      return;
    }

    let cancelled = false;
    let loadedFace: FontFace | null = null;
    const family = `texys-preview-${safeFamilyId}-${++loadCounterRef.current}`;
    setFontState({ status: 'loading' });

    const face = new FontFace(family, new Uint8Array(content));
    face
      .load()
      .then((resolvedFace) => {
        if (cancelled) return;
        loadedFace = resolvedFace;
        document.fonts.add(resolvedFace);
        setFontState({ status: 'loaded', family });
      })
      .catch(() => {
        if (cancelled) return;
        setFontState({
          status: 'error',
          reason:
            'Could not preview this font. Check that the file is a valid .ttf or .otf font. You can still try compiling with XeLaTeX.',
        });
      });

    return () => {
      cancelled = true;
      if (loadedFace && document.fonts && typeof document.fonts.delete === 'function') {
        document.fonts.delete(loadedFace);
      }
    };
  }, [content, ext, kind, safeFamilyId]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset copied state whenever fontSnippet changes
  useEffect(() => {
    setCopied(false);
    return () => {
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, [fontSnippet]);

  async function handleCopySnippet() {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
      return;
    }
    try {
      await navigator.clipboard.writeText(fontSnippet);
      setCopied(true);
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-background text-foreground">
      <div className="flex h-10 shrink-0 items-center justify-between gap-3 border-b border-border-subtle bg-card px-3">
        <div className="flex min-w-0 items-center gap-2">
          {sidebarCollapsed && onShowSidebar && (
            <Button
              ref={showSidebarButtonRef}
              type="button"
              variant="ghost"
              size="icon-xs"
              onClick={onShowSidebar}
              aria-label="Show file tree"
              title="Show file tree, Ctrl/Cmd+B"
              className="h-7 w-7 shrink-0 rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground"
            >
              <SidebarSimple size={15} aria-hidden="true" />
            </Button>
          )}
          {renderKindIcon(kind)}
          <span className="truncate font-mono text-xs font-medium text-foreground">{path}</span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Badge
            variant="outline"
            className="rounded-sm border-border-subtle bg-primary px-1.5 py-0.5 font-mono text-[11px] uppercase text-muted-foreground"
          >
            {ext ? ext.slice(1) : 'bin'}
          </Badge>
          <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
            {formattedSize}
          </span>
          {objectUrl && (
            <a
              href={objectUrl}
              download={fileName}
              className={buttonVariants({
                variant: 'outline',
                size: 'xs',
                className:
                  'h-7 rounded-md border-border-subtle bg-primary px-2 text-xs font-medium text-foreground hover:border-border hover:bg-secondary dark:bg-primary dark:hover:bg-secondary',
              })}
            >
              <DownloadSimple data-icon="inline-start" aria-hidden="true" />
              <span>Download</span>
            </a>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto p-4">
        {kind === 'image' && (
          <div className="flex min-h-full items-center justify-center">
            {objectUrl ? (
              <div className="rounded-2xl border border-border-subtle bg-card p-3 shadow-[var(--shadow-sm)]">
                <img
                  src={objectUrl}
                  alt={fileName}
                  className="max-h-[70dvh] max-w-full rounded-sm object-contain outline -outline-offset-1 outline-border-subtle"
                />
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">Image preview unavailable.</p>
            )}
          </div>
        )}

        {kind === 'pdf' && (
          <div className="flex h-full min-h-[360px] flex-col">
            {objectUrl ? (
              <object
                data={objectUrl}
                type="application/pdf"
                aria-label={`PDF preview: ${fileName}`}
                className="h-full min-h-[360px] w-full flex-1 rounded-lg border border-border-subtle bg-card"
              >
                <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
                  <FilePdf size={32} className="text-destructive-foreground" aria-hidden="true" />
                  <p className="text-xs text-muted-foreground">
                    Inline PDF preview is unavailable in this browser.
                  </p>
                  <a
                    href={objectUrl}
                    download={fileName}
                    className={buttonVariants({
                      size: 'sm',
                      className: 'h-8 rounded-md px-3 text-xs font-semibold',
                    })}
                  >
                    <DownloadSimple data-icon="inline-start" aria-hidden="true" />
                    <span>Download PDF</span>
                  </a>
                </div>
              </object>
            ) : (
              <p className="text-xs text-muted-foreground">PDF preview unavailable.</p>
            )}
          </div>
        )}

        {kind === 'font' && (
          <div className="mx-auto flex max-w-2xl flex-col gap-4">
            <div className="rounded-lg border border-border-subtle bg-card p-4 shadow-[var(--shadow-sm)]">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  How to use this font
                </h3>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => void handleCopySnippet()}
                  className="h-7 rounded-md border-border-subtle bg-primary px-2.5 text-xs font-medium text-foreground hover:border-border hover:bg-secondary dark:bg-primary dark:hover:bg-secondary"
                >
                  {copied ? (
                    <>
                      <Check
                        data-icon="inline-start"
                        weight="bold"
                        className="text-accent-foreground"
                        aria-hidden="true"
                      />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy data-icon="inline-start" aria-hidden="true" />
                      <span>Copy snippet</span>
                    </>
                  )}
                </Button>
              </div>
              <pre className="mt-2 overflow-x-auto rounded-md border border-border-subtle bg-background px-3 py-2 font-mono text-xs text-foreground">
                <code>{fontSnippet}</code>
              </pre>
            </div>

            <div className="rounded-lg border border-border-subtle bg-card p-5 shadow-[var(--shadow-sm)]">
              <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Font preview
              </h3>

              {fontState.status === 'loading' && (
                <p className="text-xs text-muted-foreground">Loading font preview…</p>
              )}

              {(fontState.status === 'unavailable' || fontState.status === 'error') && (
                <div className="flex items-start gap-2 rounded-md border border-warning/30 bg-primary px-3 py-2.5 text-xs text-warning-foreground">
                  <WarningCircle
                    size={15}
                    weight="fill"
                    className="mt-0.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{fontState.reason}</span>
                </div>
              )}

              {fontState.status === 'loaded' && (
                <div
                  style={{ fontFamily: `"${fontState.family}", sans-serif` }}
                  className="flex flex-col gap-3 text-foreground"
                >
                  <p className="text-3xl leading-tight">{baseName}</p>
                  <p className="text-xl leading-snug">
                    The quick brown fox jumps over the lazy dog
                  </p>
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    ABCDEFGHIJKLMNOPQRSTUVWXYZ abcdefghijklmnopqrstuvwxyz
                  </p>
                  <p className="text-sm leading-relaxed text-muted-foreground tabular-nums">
                    0123456789 · α β γ Δ π ∑ ∫ ≠ ≤ ≥ · café résumé naïve
                  </p>
                </div>
              )}
            </div>
          </div>
        )}

        {kind === 'binary' && (
          <div className="flex min-h-full items-center justify-center">
            <div className="flex max-w-sm flex-col items-center gap-3 rounded-lg border border-border-subtle bg-card p-6 text-center shadow-[var(--shadow-sm)]">
              <File size={32} className="text-muted-foreground" aria-hidden="true" />
              <div className="flex flex-col gap-1">
                <p className="font-mono text-sm font-semibold text-foreground">{fileName}</p>
                <p className="font-mono text-xs tabular-nums text-muted-foreground">
                  {path} · {formattedSize}
                </p>
              </div>
              <p className="text-xs text-muted-foreground">
                Preview is not supported for this file. Download it to view.
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
