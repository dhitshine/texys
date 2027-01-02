import {
  ArrowClockwise,
  CaretDown,
  Check,
  CheckCircle,
  CloudArrowUp,
  Command as CommandIcon,
  DotsThreeVertical,
  Export,
  FileZip,
  GitBranch,
  GithubLogo,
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
import { BrandWordmark } from '@/components/BrandWordmark';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button, buttonVariants } from '@/components/ui/button';
import { ButtonGroup, ButtonGroupSeparator } from '@/components/ui/button-group';
import {
  Combobox,
  ComboboxCollection,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
  ComboboxValue,
} from '@/components/ui/combobox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Field, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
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
  onOpenCommandPalette?: () => void;
}

interface OptionItem {
  value: string;
  label: string;
}

interface TelemetrySummary {
  text: string;
  detail: string;
  tone: 'idle' | 'active' | 'success' | 'error';
}

const ENGINE_OPTIONS: Array<{ value: TexEngine; label: string }> = [
  { value: 'pdflatex', label: 'pdfLaTeX' },
  { value: 'xelatex', label: 'XeLaTeX' },
];

const enPluralRules = new Intl.PluralRules('en');

function pluralize(count: number, one: string, other: string): string {
  return enPluralRules.select(count) === 'one' ? one : other;
}

function buildTelemetrySummary(
  status: CompileSchedulerStatus,
  stage: string,
  stats: CompileStats | null,
  errorCount?: number,
): TelemetrySummary {
  if (status === 'warming') {
    return {
      text: stage || 'Warming runtime…',
      detail: 'Initializing TeX WebAssembly runtime',
      tone: 'active',
    };
  }

  if (status === 'compiling') {
    return {
      text: stage || 'Compiling…',
      detail: 'Compilation in progress',
      tone: 'active',
    };
  }

  if (status === 'error') {
    if (errorCount && errorCount > 0) {
      return {
        text: `${errorCount} ${pluralize(errorCount, 'error', 'errors')}`,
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
    const passLabel = `${stats.passes} ${pluralize(stats.passes, 'pass', 'passes')}`;

    if (stats.pdfCacheHit) {
      return {
        text: `Up to date (${ms} ms)`,
        detail: `Unchanged since last compile · ${passLabel}`,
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

const iconBtnClass =
  'shrink-0 rounded-md border-border-subtle bg-primary text-foreground hover:border-border hover:bg-secondary dark:bg-primary dark:hover:bg-secondary';

const triggerSurfaceClass =
  'inline-flex h-8 cursor-pointer items-center justify-between gap-1.5 rounded-md border border-border-subtle bg-primary px-2.5 text-xs font-medium text-foreground transition-colors outline-none hover:border-border hover:bg-secondary focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 dark:bg-primary dark:hover:bg-secondary';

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
  onOpenCommandPalette,
}: ToolbarProps) {
  const [renameDialogOpen, setRenameDialogOpen] = useState(false);
  const [renameDraft, setRenameDraft] = useState(activeProject.name);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);

  const projectMenuTriggerRef = useRef<HTMLButtonElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const cancelDeleteBtnRef = useRef<HTMLButtonElement>(null);

  const autoCompileId = useId();
  const renameInputId = useId();
  const renameErrorId = useId();

  const isCompiling = compileStatus === 'warming' || compileStatus === 'compiling';
  const canDeleteProject = projects.length > 1;

  const projectItems = useMemo<OptionItem[]>(
    () => projects.map((project) => ({ value: project.id, label: project.name })),
    [projects],
  );

  const activeProjectItem = useMemo<OptionItem | null>(
    () => projectItems.find((item) => item.value === activeProject.id) ?? null,
    [activeProject.id, projectItems],
  );

  const texFiles = useMemo(
    () =>
      projectFiles
        .filter((path) => path.toLowerCase().endsWith('.tex'))
        .sort((a, b) => a.localeCompare(b)),
    [projectFiles],
  );

  const texFileItems = useMemo<OptionItem[]>(
    () => texFiles.map((filePath) => ({ value: filePath, label: filePath })),
    [texFiles],
  );

  const activeMainFileItem = useMemo<OptionItem | null>(
    () => texFileItems.find((item) => item.value === activeProject.mainFile) ?? null,
    [activeProject.mainFile, texFileItems],
  );

  const telemetry = useMemo(
    () => buildTelemetrySummary(compileStatus, compileStage, compileStats, errorCount),
    [compileStatus, compileStage, compileStats, errorCount],
  );

  useEffect(() => {
    if (renameDialogOpen) {
      renameInputRef.current?.select();
    }
  }, [renameDialogOpen]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: close dialogs when switching active project
  useEffect(() => {
    setDeleteDialogOpen(false);
    setRenameDialogOpen(false);
    setRenameError(null);
  }, [activeProject.id]);

  function handleZipFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (file) {
      onImportZip(file);
    }
    event.target.value = '';
  }

  function handleOpenRename() {
    setRenameDraft(activeProject.name);
    setRenameError(null);
    setRenameDialogOpen(true);
  }

  function handleRenameSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = renameDraft.trim();
    if (!trimmed) {
      setRenameError('Enter a project name.');
      renameInputRef.current?.focus();
      return;
    }
    setRenameError(null);
    onRenameProject(trimmed);
    setRenameDialogOpen(false);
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

  const syncTitle = syncUsername
    ? `Cloud sync (${syncUsername}): ${syncSnapshot?.state ?? 'idle'}`
    : `Cloud sync: ${syncSnapshot?.state ?? 'disabled'}`;

  const telemetryColorClass =
    telemetry.tone === 'error'
      ? 'border-destructive/40 bg-destructive/10 text-destructive-foreground'
      : telemetry.tone === 'success'
        ? 'border-accent/35 bg-primary text-foreground'
        : telemetry.tone === 'active'
          ? 'border-ring/40 bg-primary text-foreground'
          : 'border-border-subtle bg-primary text-muted-foreground';

  return (
    <TooltipProvider>
      <header className="flex h-12 w-full shrink-0 items-center justify-between gap-2 border-b border-border-subtle bg-card px-3 text-foreground">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-accent focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-on-accent focus:outline-none focus:ring-2 focus:ring-ring"
        >
          Skip to editor
        </a>
        <div className="flex min-w-0 items-center gap-2">
          {onBrandClick ? (
            <button
              type="button"
              aria-label="TeXys"
              onClick={onBrandClick}
              className="inline-flex shrink-0 cursor-pointer items-center rounded-md px-1.5 py-1 transition-colors hover:bg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card"
            >
              <BrandWordmark variant="navbar" className="text-base" />
            </button>
          ) : (
            <BrandWordmark variant="navbar" className="shrink-0 px-1.5 text-base" />
          )}

          <Separator orientation="vertical" className="my-auto h-5 shrink-0 bg-border-subtle" />

          {onOpenProjects && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    aria-label="Project dashboard"
                    onClick={onOpenProjects}
                    className={iconBtnClass}
                  />
                }
              >
                <SquaresFour aria-hidden="true" />
              </TooltipTrigger>
              <TooltipContent>Project dashboard</TooltipContent>
            </Tooltip>
          )}

          <div className="flex min-w-0 items-center gap-1">
            <Combobox
              items={projectItems}
              value={activeProjectItem}
              itemToStringLabel={(item) => item.label}
              itemToStringValue={(item) => item.value}
              isItemEqualToValue={(a, b) => a.value === b.value}
              onValueChange={(next) => {
                if (next) {
                  onSelectProject(next.value);
                }
              }}
            >
              <ComboboxTrigger
                aria-label="Active project"
                className={cn(triggerSurfaceClass, 'max-w-[168px] min-w-[116px]')}
              >
                <span className="truncate">
                  <ComboboxValue placeholder="Select project" />
                </span>
              </ComboboxTrigger>
              <ComboboxContent align="start" className="min-w-56">
                <ComboboxInput
                  showTrigger={false}
                  placeholder="Search projects…"
                  aria-label="Search projects"
                  className="text-xs"
                />
                <ComboboxEmpty className="py-3 text-xs">No projects found.</ComboboxEmpty>
                <ComboboxList>
                  <ComboboxGroup>
                    <ComboboxCollection>
                      {(item: OptionItem) => (
                        <ComboboxItem key={item.value} value={item} className="text-xs">
                          <span className="truncate">{item.label}</span>
                        </ComboboxItem>
                      )}
                    </ComboboxCollection>
                  </ComboboxGroup>
                </ComboboxList>
              </ComboboxContent>
            </Combobox>

            <DropdownMenu>
              <DropdownMenuTrigger
                ref={projectMenuTriggerRef}
                render={
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    aria-label="Project actions"
                    className={iconBtnClass}
                  />
                }
              >
                <DotsThreeVertical weight="bold" aria-hidden="true" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-48">
                <DropdownMenuGroup>
                  <DropdownMenuItem onClick={onCreateProject} className="text-xs">
                    <Plus aria-hidden="true" />
                    <span>New project</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={handleOpenRename} className="text-xs">
                    <PencilSimple aria-hidden="true" />
                    <span>Rename project</span>
                  </DropdownMenuItem>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  <DropdownMenuItem
                    onClick={() => fileInputRef.current?.click()}
                    className="text-xs"
                  >
                    <FileZip aria-hidden="true" />
                    <span>Import .zip</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={onExportZip} className="text-xs">
                    <Export aria-hidden="true" />
                    <span>Export .zip</span>
                  </DropdownMenuItem>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  <DropdownMenuItem
                    variant="destructive"
                    disabled={!canDeleteProject}
                    onClick={() => setDeleteDialogOpen(true)}
                    className="text-xs"
                  >
                    <Trash aria-hidden="true" />
                    <span>Delete project</span>
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>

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

          <Separator orientation="vertical" className="my-auto h-5 shrink-0 bg-border-subtle" />

          <Select
            items={ENGINE_OPTIONS}
            value={activeProject.engine}
            onValueChange={(value) => {
              if (value === 'pdflatex' || value === 'xelatex') {
                onEngineChange(value);
              }
            }}
          >
            <SelectTrigger
              aria-label="TeX engine"
              size="sm"
              className="min-w-[98px] shrink-0 rounded-md border-border-subtle bg-primary font-mono text-xs hover:border-border hover:bg-secondary dark:bg-primary dark:hover:bg-secondary"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="start" alignItemWithTrigger={false}>
              <SelectGroup>
                {ENGINE_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value} className="font-mono text-xs">
                    {option.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>

          <Combobox
            items={texFileItems}
            value={activeMainFileItem}
            disabled={texFileItems.length === 0}
            itemToStringLabel={(item) => item.label}
            itemToStringValue={(item) => item.value}
            isItemEqualToValue={(a, b) => a.value === b.value}
            onValueChange={(next) => {
              if (next) {
                onMainFileChange(next.value);
              }
            }}
          >
            <ComboboxTrigger
              aria-label="Main TeX file"
              disabled={texFileItems.length === 0}
              className={cn(triggerSurfaceClass, 'max-w-[152px] min-w-[100px] font-mono')}
            >
              <span className="truncate">
                {texFileItems.length === 0 ? (
                  'No .tex files'
                ) : (
                  <ComboboxValue placeholder="Select .tex file" />
                )}
              </span>
            </ComboboxTrigger>
            <ComboboxContent align="start" className="min-w-60">
              <ComboboxInput
                showTrigger={false}
                placeholder="Search .tex files…"
                aria-label="Search main TeX files"
                className="font-mono text-xs"
              />
              <ComboboxEmpty className="py-3 text-xs">No .tex files found.</ComboboxEmpty>
              <ComboboxList>
                <ComboboxGroup>
                  <ComboboxCollection>
                    {(item: OptionItem) => (
                      <ComboboxItem key={item.value} value={item} className="font-mono text-xs">
                        <span className="truncate">{item.label}</span>
                      </ComboboxItem>
                    )}
                  </ComboboxCollection>
                </ComboboxGroup>
              </ComboboxList>
            </ComboboxContent>
          </Combobox>
        </div>

        <div className="flex min-w-0 items-center gap-2">
          <span
            role="status"
            aria-live="polite"
            aria-atomic="true"
            title={telemetry.detail}
            className={cn(
              'inline-flex h-8 min-w-0 max-w-[300px] items-center gap-1.5 rounded-md border px-2.5 font-mono text-xs tabular-nums transition-colors duration-150',
              telemetryColorClass,
            )}
          >
            {telemetry.tone === 'active' && (
              <SpinnerGap
                className="size-3.5 shrink-0 animate-spin text-accent-foreground"
                aria-hidden="true"
              />
            )}
            {telemetry.tone === 'success' && (
              <CheckCircle
                weight="fill"
                className="size-3.5 shrink-0 text-success"
                aria-hidden="true"
              />
            )}
            {telemetry.tone === 'error' && (
              <WarningCircle
                weight="fill"
                className="size-3.5 shrink-0 text-destructive-foreground"
                aria-hidden="true"
              />
            )}
            <span className="truncate">{telemetry.text}</span>
          </span>

          <div className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border-subtle bg-primary px-2 text-xs font-medium text-foreground">
            <Switch
              id={autoCompileId}
              nativeButton
              render={<button type="button" />}
              checked={activeProject.autoCompile}
              onCheckedChange={(checked) => onAutoCompileChange(checked)}
              aria-label="Auto-compile"
              size="sm"
              className="after:inset-x-0"
            />
            <label htmlFor={autoCompileId} className="cursor-pointer select-none">
              Auto
            </label>
          </div>

          {isCompiling ? (
            <Button
              type="button"
              variant="destructive"
              size="sm"
              aria-label="Cancel compilation"
              onClick={onCancel}
              className="shrink-0 rounded-md bg-destructive text-on-destructive hover:bg-destructive/90"
            >
              <Stop weight="fill" data-icon="inline-start" aria-hidden="true" />
              Cancel
            </Button>
          ) : (
            <ButtonGroup className="shrink-0 [&>[data-slot]:not(:has(~[data-slot]))]:rounded-r-md!">
              <Button
                type="button"
                variant="default"
                size="sm"
                onClick={() => onCompile(false)}
                className="rounded-l-md"
              >
                <Play weight="fill" data-icon="inline-start" aria-hidden="true" />
                Compile
              </Button>
              <ButtonGroupSeparator className="bg-on-accent/25" />
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      type="button"
                      variant="default"
                      size="icon-sm"
                      aria-label="More compile options"
                      className="w-6"
                    />
                  }
                >
                  <CaretDown weight="bold" aria-hidden="true" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                  <DropdownMenuGroup>
                    <DropdownMenuItem onClick={() => onCompile(false)} className="text-xs">
                      <Play aria-hidden="true" />
                      <span>Compile</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => onCompile(true)} className="text-xs">
                      <ArrowClockwise aria-hidden="true" />
                      <span>Force full rebuild</span>
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </ButtonGroup>
          )}

          {onOpenCommandPalette && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    aria-label="Command palette"
                    onClick={onOpenCommandPalette}
                    className={iconBtnClass}
                  />
                }
              >
                <CommandIcon aria-hidden="true" />
              </TooltipTrigger>
              <TooltipContent>Command palette (Ctrl/Cmd+K)</TooltipContent>
            </Tooltip>
          )}

          {repoUrl && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <a
                    href={repoUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="View source on GitHub"
                    className={cn(
                      buttonVariants({ variant: 'outline', size: 'icon-sm' }),
                      iconBtnClass,
                    )}
                  />
                }
              >
                <GithubLogo aria-hidden="true" />
              </TooltipTrigger>
              <TooltipContent>View TeXys source on GitHub</TooltipContent>
            </Tooltip>
          )}

          {onOpenGitHub && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    aria-label="GitHub repository"
                    onClick={onOpenGitHub}
                    className={cn('relative', iconBtnClass)}
                  />
                }
              >
                <GitBranch aria-hidden="true" />
                {githubDotClass && (
                  <span
                    aria-hidden="true"
                    className={cn(
                      'pointer-events-none absolute top-1 right-1 size-1.5 rounded-full',
                      githubDotClass,
                    )}
                  />
                )}
              </TooltipTrigger>
              <TooltipContent>{githubTitle}</TooltipContent>
            </Tooltip>
          )}

          {onOpenSync && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    aria-label="Cloud sync"
                    onClick={onOpenSync}
                    className={iconBtnClass}
                  />
                }
              >
                <CloudArrowUp aria-hidden="true" />
              </TooltipTrigger>
              <TooltipContent>{syncTitle}</TooltipContent>
            </Tooltip>
          )}

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
                  onClick={onToggleTheme}
                  className={iconBtnClass}
                />
              }
            >
              {theme === 'dark' ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
            </TooltipTrigger>
            <TooltipContent>
              {theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            </TooltipContent>
          </Tooltip>
        </div>

        <Dialog
          open={renameDialogOpen}
          onOpenChange={(nextOpen) => {
            setRenameDialogOpen(nextOpen);
            if (!nextOpen) setRenameError(null);
          }}
        >
          <DialogContent
            aria-modal="true"
            showCloseButton={false}
            initialFocus={renameInputRef}
            finalFocus={projectMenuTriggerRef}
            className="gap-4 sm:max-w-sm"
          >
            <DialogHeader>
              <DialogTitle>Rename project</DialogTitle>
              <DialogDescription>
                Choose a new display name for{' '}
                <span className="font-mono text-foreground">{activeProject.name}</span>.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleRenameSubmit} className="flex flex-col gap-4">
              <FieldGroup className="gap-3">
                <Field data-invalid={Boolean(renameError)} className="gap-1.5">
                  <FieldLabel htmlFor={renameInputId} className="text-xs font-medium">
                    Project name
                  </FieldLabel>
                  <Input
                    ref={renameInputRef}
                    id={renameInputId}
                    type="text"
                    value={renameDraft}
                    aria-invalid={renameError ? 'true' : undefined}
                    aria-describedby={renameError ? renameErrorId : undefined}
                    onChange={(event) => {
                      setRenameDraft(event.target.value);
                      if (renameError) setRenameError(null);
                    }}
                    className="h-8 text-base sm:text-xs"
                  />
                  {renameError && (
                    <FieldError id={renameErrorId} role="alert" className="text-xs">
                      {renameError}
                    </FieldError>
                  )}
                </Field>
              </FieldGroup>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setRenameDialogOpen(false)}
                  className="bg-card dark:bg-card"
                >
                  <X data-icon="inline-start" aria-hidden="true" />
                  Cancel
                </Button>
                <Button type="submit" variant="default" size="sm">
                  <Check weight="bold" data-icon="inline-start" aria-hidden="true" />
                  Save
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        <AlertDialog
          open={deleteDialogOpen}
          onOpenChange={(nextOpen) => setDeleteDialogOpen(nextOpen)}
        >
          <AlertDialogContent
            aria-modal="true"
            initialFocus={cancelDeleteBtnRef}
            finalFocus={projectMenuTriggerRef}
            size="sm"
          >
            <AlertDialogHeader>
              <AlertDialogMedia className="bg-destructive/10 text-destructive-foreground">
                <WarningCircle weight="fill" aria-hidden="true" />
              </AlertDialogMedia>
              <AlertDialogTitle>Delete project?</AlertDialogTitle>
              <AlertDialogDescription>
                All files in <span className="font-mono text-foreground">{activeProject.name}</span>{' '}
                will be permanently removed from this browser.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel
                ref={cancelDeleteBtnRef}
                size="sm"
                className="bg-card dark:bg-card"
              >
                Cancel
              </AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                size="sm"
                onClick={confirmDeleteProject}
                className="bg-destructive text-on-destructive hover:bg-destructive/90 focus-visible:ring-2"
              >
                <Trash data-icon="inline-start" aria-hidden="true" />
                Delete project
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </header>
    </TooltipProvider>
  );
}
