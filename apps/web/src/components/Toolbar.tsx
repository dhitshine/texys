import {
  ArrowClockwise,
  CaretDown,
  Check,
  CheckCircle,
  CloudArrowUp,
  DotsThreeVertical,
  Export,
  FileZip,
  GitBranch,
  GithubLogo,
  Lightning,
  Moon,
  PencilSimple,
  Play,
  Plus,
  SpinnerGap,
  SquaresFour,
  Stop,
  Sun,
  Trash,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import type { CompileStats, TexEngine } from '@texys/compiler-core';
import {
  type ChangeEvent,
  type FormEvent,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { resolveTeXysLinks } from '../config/links';
import type { CompileSchedulerStatus } from '../services/compile-scheduler';
import type { GitHubRepositoryBinding } from '../services/github-types';
import type { SyncSnapshot } from '../services/sync-types';
import type { ProjectMeta } from '../store/project-db';

export type ThemeMode = 'dark' | 'light';

export interface ToolbarProps {
  projects: ProjectMeta[];
  activeProject: ProjectMeta;
  projectFiles: string[];
  compileStatus: CompileSchedulerStatus;
  compileStage: string;
  compileStats: CompileStats | null;
  errorCount?: number;
  theme: ThemeMode;
  onBrandClick?: () => void;
  onSelectProject: (projectId: string) => void;
  onCreateProject: () => void;
  onRenameProject: (newName: string) => void;
  onDeleteProject: (projectId: string) => void;
  onImportZip: (file: File) => void;
  onExportZip: () => void;
  onEngineChange: (engine: TexEngine) => void;
  onMainFileChange: (mainFile: string) => void;
  onAutoCompileChange: (enabled: boolean) => void;
  onCompile: (forceFullRebuild?: boolean) => void;
  onCancel: () => void;
  onToggleTheme: () => void;
  syncSnapshot?: SyncSnapshot;
  syncUsername?: string;
  onOpenSync?: () => void;
  githubBinding?: GitHubRepositoryBinding | null;
  githubStatusTone?: 'idle' | 'dirty' | 'remote-ahead' | 'conflict';
  onOpenGitHub?: () => void;
  onOpenProjects?: () => void;
}

interface TelemetrySummary {
  text: string;
  detail: string;
  tone: 'idle' | 'active' | 'success' | 'error';
}

function buildTelemetrySummary(
  status: CompileSchedulerStatus,
  stage: string,
  stats: CompileStats | null,
  errorCount?: number,
): TelemetrySummary {
  if (status === 'warming') {
    return {
      text: stage || 'Warming runtime...',
      detail: 'Initializing TeX WebAssembly runtime',
      tone: 'active',
    };
  }

  if (status === 'compiling') {
    return {
      text: stage || 'Compiling...',
      detail: 'Compilation in progress',
      tone: 'active',
    };
  }

  if (status === 'error') {
    if (errorCount && errorCount > 0) {
      return {
        text: `${errorCount} error${errorCount === 1 ? '' : 's'}`,
        detail: stage || 'Compilation failed',
        tone: 'error',
      };
    }
    return {
      text: stage || 'Compilation failed',
      detail: stage || 'Compilation failed',
      tone: 'error',
    };
  }

  if (status === 'ready' && stats) {
    const ms = Math.max(0, Math.round(stats.totalMs));
    const passLabel = `${stats.passes} pass${stats.passes === 1 ? '' : 'es'}`;

    if (stats.pdfCacheHit) {
      return {
        text: `Up to date (${ms} ms)`,
        detail: `Merkle PDF cache hit · ${passLabel}`,
        tone: 'success',
      };
    }

    switch (stats.formatCache) {
      case 'hit-ram':
        return {
          text: `Compiled in ${ms} ms using cached format`,
          detail: `L1 RAM format cache · ${passLabel}`,
          tone: 'success',
        };
      case 'hit-disk':
        return {
          text: `Compiled in ${ms} ms using cached format`,
          detail: `L2 disk format cache · ${passLabel}`,
          tone: 'success',
        };
      case 'miss-warming':
        return {
          text: `Compiled in ${ms} ms (format warmed)`,
          detail: `Built and cached format preamble · ${passLabel}`,
          tone: 'success',
        };
      case 'bypassed':
        return {
          text: `Compiled in ${ms} ms (full preamble)`,
          detail: `Format cache bypassed · ${passLabel}`,
          tone: 'success',
        };
      case 'not-applicable':
        return {
          text: stats.passes > 1 ? `Compiled in ${ms} ms (${passLabel})` : `Compiled in ${ms} ms`,
          detail: `Direct engine compile · ${passLabel}`,
          tone: 'success',
        };
    }
  }

  return {
    text: stage || 'Ready',
    detail: 'Ready to compile',
    tone: 'idle',
  };
}

const focusRingClass =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card';

const selectClass = `h-8 cursor-pointer rounded-md border border-border-subtle bg-primary px-2 text-xs font-medium text-foreground transition-colors duration-150 hover:border-border hover:bg-secondary ${focusRingClass}`;

const iconButtonClass = `inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md border border-border-subtle bg-primary text-foreground transition-colors duration-150 hover:border-border hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-50 ${focusRingClass}`;

const menuItemBaseClass = `flex w-full cursor-pointer items-center gap-2 rounded-sm px-2.5 py-1.5 text-left text-xs font-medium transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50 ${focusRingClass}`;

const menuItemDefaultClass = `${menuItemBaseClass} text-foreground hover:bg-secondary`;

const menuItemDestructiveClass = `${menuItemBaseClass} text-destructive-foreground hover:bg-destructive/10`;

export function Toolbar({
  projects,
  activeProject,
  projectFiles,
  compileStatus,
  compileStage,
  compileStats,
  errorCount,
  theme,
  onBrandClick,
  onSelectProject,
  onCreateProject,
  onRenameProject,
  onDeleteProject,
  onImportZip,
  onExportZip,
  onEngineChange,
  onMainFileChange,
  onAutoCompileChange,
  onCompile,
  onCancel,
  onToggleTheme,
  syncSnapshot,
  syncUsername,
  onOpenSync,
  githubBinding,
  githubStatusTone = 'idle',
  onOpenGitHub,
  onOpenProjects,
}: ToolbarProps) {
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [compileMenuOpen, setCompileMenuOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState(activeProject.name);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);

  const projectMenuRef = useRef<HTMLDivElement>(null);
  const projectMenuTriggerRef = useRef<HTMLButtonElement>(null);
  const compileMenuRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const cancelDeleteBtnRef = useRef<HTMLButtonElement>(null);

  const deleteTitleId = useId();
  const deleteDescId = useId();

  const isCompiling = compileStatus === 'warming' || compileStatus === 'compiling';
  const canDeleteProject = projects.length > 1;

  const texFiles = useMemo(
    () =>
      projectFiles
        .filter((path) => path.toLowerCase().endsWith('.tex'))
        .sort((a, b) => a.localeCompare(b)),
    [projectFiles],
  );

  const telemetry = useMemo(
    () => buildTelemetrySummary(compileStatus, compileStage, compileStats, errorCount),
    [compileStatus, compileStage, compileStats, errorCount],
  );

  useEffect(() => {
    if (renaming) {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [renaming]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: close delete dialog when switching active project
  useEffect(() => {
    setDeleteDialogOpen(false);
  }, [activeProject.id]);

  useEffect(() => {
    if (!deleteDialogOpen) return;
    cancelDeleteBtnRef.current?.focus();

    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setDeleteDialogOpen(false);
        projectMenuTriggerRef.current?.focus();
      }
    }

    document.addEventListener('keydown', handleEscape);
    return () => document.removeEventListener('keydown', handleEscape);
  }, [deleteDialogOpen]);

  useEffect(() => {
    if (!projectMenuOpen && !compileMenuOpen) return;

    function handleMouseDown(event: MouseEvent) {
      const target = event.target as Node;
      if (projectMenuOpen && projectMenuRef.current && !projectMenuRef.current.contains(target)) {
        setProjectMenuOpen(false);
        setRenaming(false);
      }
      if (compileMenuOpen && compileMenuRef.current && !compileMenuRef.current.contains(target)) {
        setCompileMenuOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setProjectMenuOpen(false);
        setCompileMenuOpen(false);
        setRenaming(false);
      }
    }

    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [projectMenuOpen, compileMenuOpen]);

  function handleZipFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (file) {
      onImportZip(file);
    }
    event.target.value = '';
  }

  function handleStartRename() {
    setRenameDraft(activeProject.name);
    setRenaming(true);
  }

  function handleRenameSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = renameDraft.trim();
    if (!trimmed) return;
    onRenameProject(trimmed);
    setRenaming(false);
    setProjectMenuOpen(false);
  }

  function closeDeleteDialog() {
    setDeleteDialogOpen(false);
    projectMenuTriggerRef.current?.focus();
  }

  function confirmDeleteProject() {
    if (!canDeleteProject) return;
    setDeleteDialogOpen(false);
    onDeleteProject(activeProject.id);
  }

  const { repoUrl } = resolveTeXysLinks();

  const githubTitle = githubBinding
    ? (() => {
        const target = `${githubBinding.owner}/${githubBinding.repo}@${githubBinding.branch}`;
        if (githubStatusTone === 'conflict') return `${target} (conflicts)`;
        if (githubStatusTone === 'remote-ahead') return `${target} (remote ahead)`;
        if (githubStatusTone === 'dirty') return `${target} (local changes)`;
        return target;
      })()
    : 'Connect to GitHub';

  const githubDotClass =
    githubStatusTone === 'conflict'
      ? 'bg-warning-foreground'
      : githubStatusTone === 'dirty' || githubStatusTone === 'remote-ahead'
        ? 'bg-ring'
        : null;

  const telemetryColorClass =
    telemetry.tone === 'error'
      ? 'border-destructive/40 bg-destructive/10 text-destructive-foreground'
      : telemetry.tone === 'success'
        ? 'border-accent/35 bg-primary text-foreground'
        : telemetry.tone === 'active'
          ? 'border-ring/40 bg-primary text-foreground'
          : 'border-border-subtle bg-primary text-muted-foreground';

  return (
    <header className="flex h-12 w-full shrink-0 items-center justify-between gap-2 border-b border-border-subtle bg-card px-3 text-foreground">
      <div className="flex min-w-0 items-center gap-2">
        {onBrandClick ? (
          <button
            type="button"
            onClick={onBrandClick}
            className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 font-mono text-sm font-semibold tracking-tight text-foreground transition-colors duration-150 hover:bg-primary ${focusRingClass}`}
          >
            <Lightning
              size={16}
              weight="fill"
              className="text-accent-foreground"
              aria-hidden="true"
            />
            <span>TeXys</span>
          </button>
        ) : (
          <span className="inline-flex shrink-0 items-center gap-1.5 px-1.5 py-1 font-mono text-sm font-semibold tracking-tight text-foreground">
            <Lightning
              size={16}
              weight="fill"
              className="text-accent-foreground"
              aria-hidden="true"
            />
            <span>TeXys</span>
          </span>
        )}

        <div className="h-5 w-px shrink-0 bg-border-subtle" aria-hidden="true" />

        {onOpenProjects && (
          <button
            type="button"
            aria-label="All projects"
            title="Project dashboard"
            onClick={onOpenProjects}
            className={iconButtonClass}
          >
            <SquaresFour size={16} aria-hidden="true" />
          </button>
        )}

        <div className="flex min-w-0 items-center gap-1">
          <select
            aria-label="Active project"
            value={activeProject.id}
            onChange={(event) => onSelectProject(event.target.value)}
            className={`${selectClass} max-w-[160px] truncate`}
          >
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>

          <div ref={projectMenuRef} className="relative">
            <button
              ref={projectMenuTriggerRef}
              type="button"
              aria-label="Project actions"
              aria-haspopup="menu"
              aria-expanded={projectMenuOpen}
              onClick={() => {
                setCompileMenuOpen(false);
                setRenaming(false);
                setProjectMenuOpen((open) => !open);
              }}
              className={iconButtonClass}
            >
              <DotsThreeVertical size={16} weight="bold" aria-hidden="true" />
            </button>

            {projectMenuOpen && (
              <div
                role="menu"
                aria-label="Project menu"
                className="absolute left-0 top-full z-40 mt-1.5 w-56 rounded-md border border-border-subtle bg-card p-1.5 shadow-[var(--shadow-lg)]"
              >
                {renaming ? (
                  <form onSubmit={handleRenameSubmit} className="flex flex-col gap-2 p-1">
                    <input
                      ref={renameInputRef}
                      type="text"
                      aria-label="Project name"
                      value={renameDraft}
                      onChange={(event) => setRenameDraft(event.target.value)}
                      className={`h-8 w-full rounded-sm border border-border bg-background px-2 text-xs text-foreground ${focusRingClass}`}
                    />
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setRenaming(false)}
                        className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-sm border border-border-subtle bg-primary px-2 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:bg-secondary hover:text-foreground ${focusRingClass}`}
                      >
                        <X size={12} aria-hidden="true" />
                        <span>Cancel</span>
                      </button>
                      <button
                        type="submit"
                        disabled={!renameDraft.trim()}
                        className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-sm bg-accent px-2 text-xs font-semibold text-on-accent transition-opacity duration-150 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 ${focusRingClass}`}
                      >
                        <Check size={12} weight="bold" aria-hidden="true" />
                        <span>Save</span>
                      </button>
                    </div>
                  </form>
                ) : (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      className={menuItemDefaultClass}
                      onClick={() => {
                        setProjectMenuOpen(false);
                        onCreateProject();
                      }}
                    >
                      <Plus size={14} aria-hidden="true" />
                      <span>New project</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className={menuItemDefaultClass}
                      onClick={handleStartRename}
                    >
                      <PencilSimple size={14} aria-hidden="true" />
                      <span>Rename project</span>
                    </button>
                    <div className="my-1 h-px bg-border-subtle" aria-hidden="true" />
                    <button
                      type="button"
                      role="menuitem"
                      className={menuItemDefaultClass}
                      onClick={() => {
                        setProjectMenuOpen(false);
                        fileInputRef.current?.click();
                      }}
                    >
                      <FileZip size={14} aria-hidden="true" />
                      <span>Import .zip</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className={menuItemDefaultClass}
                      onClick={() => {
                        setProjectMenuOpen(false);
                        onExportZip();
                      }}
                    >
                      <Export size={14} aria-hidden="true" />
                      <span>Export .zip</span>
                    </button>
                    <div className="my-1 h-px bg-border-subtle" aria-hidden="true" />
                    <button
                      type="button"
                      role="menuitem"
                      disabled={!canDeleteProject}
                      className={menuItemDestructiveClass}
                      onClick={() => {
                        setProjectMenuOpen(false);
                        setDeleteDialogOpen(true);
                      }}
                    >
                      <Trash size={14} aria-hidden="true" />
                      <span>Delete project</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".zip,application/zip"
            className="hidden"
            tabIndex={-1}
            aria-label="Import project ZIP file"
            onChange={handleZipFileChange}
          />
        </div>

        <div className="h-5 w-px shrink-0 bg-border-subtle" aria-hidden="true" />

        <select
          aria-label="TeX engine"
          value={activeProject.engine}
          onChange={(event) => onEngineChange(event.target.value as TexEngine)}
          className={`${selectClass} shrink-0 font-mono`}
        >
          <option value="pdflatex">pdfLaTeX</option>
          <option value="xelatex">XeLaTeX</option>
        </select>

        <select
          aria-label="Main TeX file"
          value={texFiles.includes(activeProject.mainFile) ? activeProject.mainFile : ''}
          onChange={(event) => {
            if (event.target.value) {
              onMainFileChange(event.target.value);
            }
          }}
          disabled={texFiles.length === 0}
          className={`${selectClass} max-w-[144px] truncate font-mono disabled:cursor-not-allowed disabled:opacity-50`}
        >
          {texFiles.length === 0 ? (
            <option value="">No .tex files</option>
          ) : (
            texFiles.map((filePath) => (
              <option key={filePath} value={filePath}>
                {filePath}
              </option>
            ))
          )}
        </select>
      </div>

      <div className="flex min-w-0 items-center gap-2">
        <span
          role="status"
          aria-live="polite"
          aria-atomic="true"
          title={telemetry.detail}
          className={`inline-flex h-8 min-w-0 max-w-[300px] items-center gap-1.5 rounded-md border px-2.5 font-mono text-xs tabular-nums transition-colors duration-150 ${telemetryColorClass}`}
        >
          {telemetry.tone === 'active' && (
            <SpinnerGap size={14} className="shrink-0 animate-spin text-ring" aria-hidden="true" />
          )}
          {telemetry.tone === 'success' && (
            <CheckCircle
              size={14}
              weight="fill"
              className="shrink-0 text-accent-foreground"
              aria-hidden="true"
            />
          )}
          {telemetry.tone === 'error' && (
            <WarningCircle
              size={14}
              weight="fill"
              className="shrink-0 text-destructive-foreground"
              aria-hidden="true"
            />
          )}
          <span className="truncate">{telemetry.text}</span>
        </span>

        <button
          type="button"
          role="switch"
          aria-checked={activeProject.autoCompile}
          aria-label="Auto-compile"
          onClick={() => onAutoCompileChange(!activeProject.autoCompile)}
          className={`inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-border-subtle bg-primary px-2 text-xs font-medium text-foreground transition-colors duration-150 hover:border-border hover:bg-secondary ${focusRingClass}`}
        >
          <span
            aria-hidden="true"
            className={`relative inline-flex h-3.5 w-6 items-center rounded-full transition-colors duration-150 ${
              activeProject.autoCompile ? 'bg-accent' : 'bg-border'
            }`}
          >
            <span
              className={`h-2.5 w-2.5 rounded-full bg-background transition-transform duration-150 ${
                activeProject.autoCompile ? 'translate-x-3' : 'translate-x-0.5'
              }`}
            />
          </span>
          <span>Auto</span>
        </button>

        {isCompiling ? (
          <button
            type="button"
            aria-label="Cancel compilation"
            onClick={onCancel}
            className={`inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md bg-destructive px-3 text-xs font-semibold text-on-destructive transition-opacity duration-150 hover:opacity-90 ${focusRingClass}`}
          >
            <Stop size={14} weight="fill" aria-hidden="true" />
            <span>Cancel</span>
          </button>
        ) : (
          <div ref={compileMenuRef} className="relative flex shrink-0 items-center">
            <button
              type="button"
              onClick={() => onCompile(false)}
              className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-l-md bg-accent px-3 text-xs font-semibold text-on-accent transition-opacity duration-150 hover:opacity-90 ${focusRingClass}`}
            >
              <Play size={14} weight="fill" aria-hidden="true" />
              <span>Compile</span>
            </button>
            <button
              type="button"
              aria-label="More compile options"
              aria-haspopup="menu"
              aria-expanded={compileMenuOpen}
              onClick={() => {
                setProjectMenuOpen(false);
                setCompileMenuOpen((open) => !open);
              }}
              className={`inline-flex h-8 w-6 cursor-pointer items-center justify-center rounded-r-md border-l border-on-accent/20 bg-accent text-on-accent transition-opacity duration-150 hover:opacity-90 ${focusRingClass}`}
            >
              <CaretDown size={12} weight="bold" aria-hidden="true" />
            </button>

            {compileMenuOpen && (
              <div
                role="menu"
                aria-label="Compile options"
                className="absolute right-0 top-full z-40 mt-1.5 w-48 rounded-md border border-border-subtle bg-card p-1.5 shadow-[var(--shadow-lg)]"
              >
                <button
                  type="button"
                  role="menuitem"
                  className={menuItemDefaultClass}
                  onClick={() => {
                    setCompileMenuOpen(false);
                    onCompile(false);
                  }}
                >
                  <Play size={14} aria-hidden="true" />
                  <span>Compile</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className={menuItemDefaultClass}
                  onClick={() => {
                    setCompileMenuOpen(false);
                    onCompile(true);
                  }}
                >
                  <ArrowClockwise size={14} aria-hidden="true" />
                  <span>Force Full Rebuild</span>
                </button>
              </div>
            )}
          </div>
        )}

        {repoUrl && (
          <a
            href={repoUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="View source on GitHub"
            title="View TeXys source code on GitHub"
            className={iconButtonClass}
          >
            <GithubLogo size={16} aria-hidden="true" />
          </a>
        )}

        {onOpenGitHub && (
          <button
            type="button"
            aria-label="GitHub repository"
            title={githubTitle}
            onClick={onOpenGitHub}
            className={`relative ${iconButtonClass}`}
          >
            <GitBranch size={16} aria-hidden="true" />
            {githubDotClass && (
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute right-1 top-1 h-1.5 w-1.5 rounded-full ${githubDotClass}`}
              />
            )}
          </button>
        )}

        {onOpenSync && (
          <button
            type="button"
            aria-label="Cloud sync"
            title={
              syncUsername
                ? `Cloud sync (${syncUsername}): ${syncSnapshot?.state ?? 'idle'}`
                : `Cloud sync: ${syncSnapshot?.state ?? 'disabled'}`
            }
            onClick={onOpenSync}
            className={iconButtonClass}
          >
            <CloudArrowUp size={16} aria-hidden="true" />
          </button>
        )}

        <button
          type="button"
          aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          onClick={onToggleTheme}
          className={iconButtonClass}
        >
          {theme === 'dark' ? (
            <Sun size={16} aria-hidden="true" />
          ) : (
            <Moon size={16} aria-hidden="true" />
          )}
        </button>
      </div>

      {deleteDialogOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            aria-label="Close dialog"
            tabIndex={-1}
            onClick={closeDeleteDialog}
            className="fixed inset-0 bg-background/70"
          />
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby={deleteTitleId}
            aria-describedby={deleteDescId}
            className="relative z-10 w-full max-w-sm rounded-lg border border-border-subtle bg-card p-4 text-foreground shadow-[var(--shadow-lg)]"
          >
            <div className="flex items-start gap-2.5">
              <WarningCircle
                size={20}
                weight="fill"
                className="mt-0.5 shrink-0 text-destructive-foreground"
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1">
                <h2 id={deleteTitleId} className="text-sm font-semibold text-foreground">
                  Delete project?
                </h2>
                <p
                  id={deleteDescId}
                  className="mt-1.5 text-xs leading-relaxed text-muted-foreground"
                >
                  All files in{' '}
                  <span className="font-mono text-foreground">{activeProject.name}</span> will be
                  permanently removed from this browser.
                </p>
              </div>
            </div>

            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                ref={cancelDeleteBtnRef}
                type="button"
                onClick={closeDeleteDialog}
                className={`inline-flex h-8 cursor-pointer items-center rounded-md border border-border-subtle bg-primary px-3 text-xs font-medium text-foreground transition-colors duration-150 hover:bg-secondary ${focusRingClass}`}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmDeleteProject}
                className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md bg-destructive px-3 text-xs font-semibold text-on-destructive transition-opacity duration-150 hover:opacity-90 ${focusRingClass}`}
              >
                <Trash size={14} aria-hidden="true" />
                <span>Delete project</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
