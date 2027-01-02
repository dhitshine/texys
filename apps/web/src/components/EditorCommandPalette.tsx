import {
  ArrowClockwise,
  BookOpen,
  CloudArrowUp,
  Cpu,
  Crosshair,
  FileCode,
  FolderOpen,
  GitBranch,
  House,
  Moon,
  Play,
  SidebarSimple,
  SquaresFour,
  Sun,
  TerminalWindow,
} from '@phosphor-icons/react';
import type { TexEngine } from '@texys/compiler-core';
import { type ReactElement, useEffect, useMemo } from 'react';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from '@/components/ui/command';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Kbd, KbdGroup } from '@/components/ui/kbd';
import type { ProjectMeta } from '../store/project-db';
import type { ThemeMode } from './Toolbar';

export interface EditorCommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  files: string[];
  projects: ProjectMeta[];
  activeProjectId: string;
  engine: TexEngine;
  theme: ThemeMode;
  onSelectFile: (path: string) => void;
  onSelectProject: (id: string) => void;
  onEngineChange: (engine: TexEngine) => void;
  onCompile: (forceFullRebuild?: boolean) => void;
  onJumpToPdf: () => void;
  onOpenGitHub: () => void;
  onOpenSync: () => void;
  onToggleDiagnostics: () => void;
  onToggleTheme: () => void;
  onNavigate: (path: '/' | '/projects' | '/docs') => void;
  onToggleSidebar?: () => void;
}

export function EditorCommandPalette({
  open,
  onOpenChange,
  files,
  projects,
  activeProjectId,
  engine,
  theme,
  onSelectFile,
  onSelectProject,
  onEngineChange,
  onCompile,
  onJumpToPdf,
  onOpenGitHub,
  onOpenSync,
  onToggleDiagnostics,
  onToggleTheme,
  onNavigate,
  onToggleSidebar,
}: EditorCommandPaletteProps): ReactElement {
  const sortedFiles = useMemo(() => [...files].sort((a, b) => a.localeCompare(b)), [files]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.isComposing || event.repeat) {
        return;
      }
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === 'k'
      ) {
        if (!open && document.querySelector('[role="dialog"], [role="alertdialog"]')) {
          return;
        }
        event.preventDefault();
        onOpenChange(!open);
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onOpenChange, open]);

  function runCommand(callback: () => void) {
    onOpenChange(false);
    callback();
  }

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => onOpenChange(nextOpen)}>
      <DialogContent
        aria-modal="true"
        showCloseButton={false}
        className="top-1/4 translate-y-0 overflow-hidden rounded-3xl p-0 sm:max-w-lg"
      >
        <DialogHeader className="sr-only">
          <DialogTitle>Command palette</DialogTitle>
          <DialogDescription>Search files, projects, and editor actions.</DialogDescription>
        </DialogHeader>
        <Command className="rounded-3xl bg-card p-1 text-foreground">
          <CommandInput placeholder="Search files, projects, or actions…" />
          <CommandList>
            <CommandEmpty className="py-6 text-center text-xs text-muted-foreground">
              No matching commands or files.
            </CommandEmpty>

            <CommandGroup heading="Actions">
              <CommandItem
                value="Compile document"
                onSelect={() => runCommand(() => onCompile(false))}
              >
                <Play weight="fill" aria-hidden="true" />
                <span>Compile document</span>
                <CommandShortcut>
                  <KbdGroup>
                    <Kbd>Ctrl</Kbd>
                    <Kbd>Enter</Kbd>
                  </KbdGroup>
                </CommandShortcut>
              </CommandItem>
              <CommandItem
                value="Force full rebuild"
                onSelect={() => runCommand(() => onCompile(true))}
              >
                <ArrowClockwise aria-hidden="true" />
                <span>Force full rebuild</span>
              </CommandItem>
              <CommandItem value="Jump to PDF SyncTeX" onSelect={() => runCommand(onJumpToPdf)}>
                <Crosshair aria-hidden="true" />
                <span>Jump to PDF</span>
                <CommandShortcut>
                  <KbdGroup>
                    <Kbd>Ctrl</Kbd>
                    <Kbd>J</Kbd>
                  </KbdGroup>
                </CommandShortcut>
              </CommandItem>
              <CommandItem
                value="Toggle diagnostics drawer logs"
                onSelect={() => runCommand(onToggleDiagnostics)}
              >
                <TerminalWindow aria-hidden="true" />
                <span>Show or hide diagnostics</span>
              </CommandItem>
              {onToggleSidebar && (
                <CommandItem
                  value="Toggle file tree sidebar"
                  onSelect={() => runCommand(onToggleSidebar)}
                >
                  <SidebarSimple aria-hidden="true" />
                  <span>Show or hide file tree</span>
                  <CommandShortcut>
                    <KbdGroup>
                      <Kbd>Ctrl</Kbd>
                      <Kbd>B</Kbd>
                    </KbdGroup>
                  </CommandShortcut>
                </CommandItem>
              )}
              <CommandItem value="Open GitHub repository" onSelect={() => runCommand(onOpenGitHub)}>
                <GitBranch aria-hidden="true" />
                <span>GitHub repository</span>
              </CommandItem>
              <CommandItem value="Open WebDAV cloud sync" onSelect={() => runCommand(onOpenSync)}>
                <CloudArrowUp aria-hidden="true" />
                <span>WebDAV sync</span>
              </CommandItem>
              <CommandItem
                value={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
                onSelect={() => runCommand(onToggleTheme)}
              >
                {theme === 'dark' ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
                <span>{theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}</span>
              </CommandItem>
            </CommandGroup>

            <CommandSeparator />

            <CommandGroup heading="Engine">
              <CommandItem
                value="Switch engine to pdfLaTeX"
                onSelect={() => runCommand(() => onEngineChange('pdflatex'))}
              >
                <Cpu aria-hidden="true" />
                <span>Switch engine to pdfLaTeX</span>
                {engine === 'pdflatex' && <CommandShortcut>Active</CommandShortcut>}
              </CommandItem>
              <CommandItem
                value="Switch engine to XeLaTeX"
                onSelect={() => runCommand(() => onEngineChange('xelatex'))}
              >
                <Cpu aria-hidden="true" />
                <span>Switch engine to XeLaTeX</span>
                {engine === 'xelatex' && <CommandShortcut>Active</CommandShortcut>}
              </CommandItem>
            </CommandGroup>

            {sortedFiles.length > 0 && (
              <>
                <CommandSeparator />
                <CommandGroup heading="Files">
                  {sortedFiles.map((path) => (
                    <CommandItem
                      key={path}
                      value={`file ${path}`}
                      onSelect={() => runCommand(() => onSelectFile(path))}
                    >
                      <FileCode aria-hidden="true" />
                      <span className="truncate font-mono text-xs">{path}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              </>
            )}

            {projects.length > 0 && (
              <>
                <CommandSeparator />
                <CommandGroup heading="Projects">
                  {projects.map((project) => (
                    <CommandItem
                      key={project.id}
                      value={`project ${project.id} ${project.name}`}
                      onSelect={() => runCommand(() => onSelectProject(project.id))}
                    >
                      <FolderOpen aria-hidden="true" />
                      <span className="truncate">{project.name}</span>
                      {project.id === activeProjectId && <CommandShortcut>Current</CommandShortcut>}
                    </CommandItem>
                  ))}
                </CommandGroup>
              </>
            )}

            <CommandSeparator />

            <CommandGroup heading="Navigate">
              <CommandItem
                value="Projects dashboard"
                onSelect={() => runCommand(() => onNavigate('/projects'))}
              >
                <SquaresFour aria-hidden="true" />
                <span>Open projects</span>
              </CommandItem>
              <CommandItem
                value="Documentation docs guide"
                onSelect={() => runCommand(() => onNavigate('/docs'))}
              >
                <BookOpen aria-hidden="true" />
                <span>Open docs</span>
              </CommandItem>
              <CommandItem value="Back to home" onSelect={() => runCommand(() => onNavigate('/'))}>
                <House aria-hidden="true" />
                <span>Home</span>
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
