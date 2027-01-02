import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { useState } from 'react';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GitHubConnectionForm,
  type GitHubConnectionFormProps,
} from '../src/components/GitHubConnectionForm';
import {
  GitHubProjectDialog,
  type GitHubProjectDialogProps,
} from '../src/components/GitHubProjectDialog';
import {
  ImportGitHubDialog,
  type ImportGitHubDialogProps,
} from '../src/components/ImportGitHubDialog';
import {
  GitHubApiError,
  type GitHubBranchSummary,
  type GitHubConnectionConfig,
  type GitHubImportResult,
  type GitHubPullResult,
  type GitHubRepoSummary,
  type GitHubRepositoryBinding,
} from '../src/services/github-types';
import type { ProjectData } from '../src/store/project-db';

afterEach(() => {
  cleanup();
});

const CONNECTION: GitHubConnectionConfig = {
  token: 'github_pat_valid_123',
  username: 'alice',
  validatedAt: 1_700_000_000_000,
};

const REPOS: GitHubRepoSummary[] = [
  {
    owner: 'lab-ai',
    name: 'icml-2026',
    fullName: 'lab-ai/icml-2026',
    defaultBranch: 'main',
    private: true,
    htmlUrl: 'https://github.com/lab-ai/icml-2026',
    description: 'ICML submission',
  },
  {
    owner: 'alice',
    name: 'thesis',
    fullName: 'alice/thesis',
    defaultBranch: 'master',
    private: false,
    htmlUrl: 'https://github.com/alice/thesis',
    description: 'PhD thesis LaTeX sources',
  },
];

const BRANCHES: GitHubBranchSummary[] = [
  { name: 'main', sha: 'sha-main', protected: false },
  { name: 'feat/intro', sha: 'sha-feat-intro', protected: false },
];

const CLEAN_PROJECT: ProjectData = {
  meta: {
    id: 'proj-1',
    name: 'ICML Paper',
    engine: 'pdflatex',
    mainFile: 'main.tex',
    autoCompile: true,
    createdAt: 100,
    updatedAt: 200,
  },
  files: {
    'main.tex': { content: '\\documentclass{article}', hash: 'h-main', isBinary: false },
    'refs.bib': { content: '@article{a}', hash: 'h-refs', isBinary: false },
  },
};

const DIRTY_PROJECT: ProjectData = {
  ...CLEAN_PROJECT,
  files: {
    'main.tex': {
      content: '\\documentclass{article}\n% edit',
      hash: 'h-main-new',
      isBinary: false,
    },
    'appendix.tex': { content: '\\section{Appendix}', hash: 'h-app', isBinary: false },
  },
};

const CONFLICT_PROJECT: ProjectData = {
  ...CLEAN_PROJECT,
  files: {
    ...CLEAN_PROJECT.files,
    'main.conflict-20261229120000.tex': {
      content: 'local conflict copy',
      hash: 'h-conflict',
      isBinary: false,
    },
  },
};

const BINDING: GitHubRepositoryBinding = {
  projectId: 'proj-1',
  owner: 'lab-ai',
  repo: 'icml-2026',
  branch: 'main',
  basePath: 'paper',
  lastCommitSha: 'abcdef1234567890',
  syncedHashes: {
    'main.tex': 'h-main',
    'refs.bib': 'h-refs',
  },
  lastSyncedAt: 1_700_000_000_000,
  lastCheckedRemoteSha: 'abcdef1234567890',
};

function assertNoIconOnlyMissingLabels(container: HTMLElement) {
  const buttons = container.querySelectorAll('button');
  for (const button of buttons) {
    const visibleText = (button.textContent ?? '').trim();
    const ariaLabel = button.getAttribute('aria-label')?.trim() ?? '';
    if (!visibleText) {
      expect(
        ariaLabel.length,
        `Icon-only button missing aria-label: ${button.outerHTML}`,
      ).toBeGreaterThan(0);
    }
  }
}

function assertNoEmoji(container: HTMLElement) {
  expect(container.textContent ?? '').not.toMatch(/\p{Extended_Pictographic}/u);
}

function renderConnectionForm(overrides: Partial<GitHubConnectionFormProps> = {}) {
  const props: GitHubConnectionFormProps = {
    config: null,
    onSave: vi.fn().mockResolvedValue(CONNECTION),
    onTestToken: vi.fn().mockResolvedValue({ username: 'alice' }),
    onDisconnect: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
  return { ...render(<GitHubConnectionForm {...props} />), props };
}

function renderImportDialog(overrides: Partial<ImportGitHubDialogProps> = {}) {
  const props: ImportGitHubDialogProps = {
    open: true,
    connection: null,
    onClose: vi.fn(),
    onSaveConnection: vi.fn().mockResolvedValue(CONNECTION),
    onDisconnectConnection: vi.fn().mockResolvedValue(undefined),
    onTestToken: vi.fn().mockResolvedValue({ username: 'alice' }),
    onListRepos: vi.fn().mockResolvedValue(REPOS),
    onListBranches: vi.fn().mockResolvedValue(BRANCHES),
    onImport: vi.fn().mockResolvedValue(undefined),
    onOpenExistingProject: vi.fn(),
    ...overrides,
  };
  return { ...render(<ImportGitHubDialog {...props} />), props };
}

function renderProjectDialog(overrides: Partial<GitHubProjectDialogProps> = {}) {
  const props: GitHubProjectDialogProps = {
    open: true,
    project: CLEAN_PROJECT,
    binding: null,
    connection: CONNECTION,
    remoteAhead: false,
    onClose: vi.fn(),
    onSaveConnection: vi.fn().mockResolvedValue(CONNECTION),
    onDisconnectConnection: vi.fn().mockResolvedValue(undefined),
    onTestToken: vi.fn().mockResolvedValue({ username: 'alice' }),
    onListRepos: vi.fn().mockResolvedValue(REPOS),
    onListBranches: vi.fn().mockResolvedValue(BRANCHES),
    onLink: vi.fn().mockResolvedValue(undefined),
    onUnlink: vi.fn().mockResolvedValue(undefined),
    onPull: vi.fn().mockResolvedValue(undefined),
    onPush: vi.fn().mockResolvedValue(undefined),
    onRefreshStatus: vi.fn().mockResolvedValue(undefined),
    onCreateBranch: vi.fn().mockResolvedValue(BINDING),
    onSwitchBranch: vi.fn().mockResolvedValue(undefined),
    onOpenExistingProject: vi.fn(),
    ...overrides,
  };
  return { ...render(<GitHubProjectDialog {...props} />), props };
}

function ImportFocusHarness() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open import
      </button>
      <ImportGitHubDialog
        open={open}
        connection={null}
        onClose={() => setOpen(false)}
        onSaveConnection={vi.fn()}
        onDisconnectConnection={vi.fn()}
        onTestToken={vi.fn()}
        onListRepos={vi.fn().mockResolvedValue([])}
        onListBranches={vi.fn().mockResolvedValue([])}
        onImport={vi.fn()}
      />
    </>
  );
}

describe('GitHubConnectionForm', () => {
  it('shows localStorage security warning covering Fine-grained vs Classic PATs', () => {
    const { container } = renderConnectionForm();

    const warning = screen.getByText(/stays only in this browser/i).closest('p');
    expect(warning).not.toBeNull();
    expect(warning?.textContent).toMatch(/fine-grained token/i);
    expect(warning?.textContent).toMatch(/Contents read and write/i);
    expect(warning?.textContent).toMatch(/selected repos/i);
    expect(warning?.textContent).toMatch(/classic token/i);
    expect(warning?.textContent).toMatch(/\brepo\b/i);
    assertNoEmoji(container);
    assertNoIconOnlyMissingLabels(container);
  });

  it('shows step-by-step PAT creation guide expanded when disconnected and collapsed when connected', async () => {
    const user = userEvent.setup();
    const { unmount } = renderConnectionForm({ config: null });

    const toggle = screen.getByRole('button', { name: /How to create and connect a PAT/i });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    const fineGrainedLink = screen.getByRole('link', { name: /GitHub Fine-grained tokens/i });
    expect(fineGrainedLink).toHaveAttribute(
      'href',
      'https://github.com/settings/personal-access-tokens/new',
    );
    expect(fineGrainedLink).toHaveAttribute('target', '_blank');
    expect(fineGrainedLink).toHaveAttribute('rel', 'noopener noreferrer');

    const classicLink = screen.getByRole('link', { name: /GitHub Classic tokens/i });
    expect(classicLink).toHaveAttribute(
      'href',
      'https://github.com/settings/tokens/new?scopes=repo&description=TeXys',
    );
    expect(classicLink).toHaveAttribute('target', '_blank');
    expect(classicLink).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByRole('link', { name: /Read GitHub docs/i })).toHaveAttribute(
      'href',
      '/docs',
    );

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('link', { name: /GitHub Fine-grained tokens/i })).toBeNull();

    unmount();

    renderConnectionForm({ config: CONNECTION });
    const connectedToggle = screen.getByRole('button', {
      name: /How to create and connect a PAT/i,
    });
    expect(connectedToggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('link', { name: /GitHub Fine-grained tokens/i })).toBeNull();

    await user.click(connectedToggle);
    expect(connectedToggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('link', { name: /GitHub Fine-grained tokens/i })).toBeInTheDocument();
  });

  it('validates non-empty PAT with role="alert" before testing or saving', async () => {
    const user = userEvent.setup();
    const { props } = renderConnectionForm();

    await user.click(screen.getByRole('button', { name: 'Test token' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/personal access token/i);
    expect(props.onTestToken).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/personal access token/i);
    expect(props.onSave).not.toHaveBeenCalled();
  });

  it('calls onTestToken, onSave, and onDisconnect with status and error handling', async () => {
    const user = userEvent.setup();
    const onTestToken = vi
      .fn()
      .mockResolvedValueOnce({ username: 'alice' })
      .mockRejectedValueOnce(new Error('Bad credentials'));
    const { props } = renderConnectionForm({ config: CONNECTION, onTestToken });

    expect(screen.getByText(/@alice/)).toBeInTheDocument();
    expect(screen.getByLabelText('Personal access token')).toHaveValue(CONNECTION.token);

    await user.click(screen.getByRole('button', { name: 'Test token' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/alice/i));
    expect(props.onTestToken).toHaveBeenCalledWith(CONNECTION.token);

    await user.click(screen.getByRole('button', { name: 'Test token' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Bad credentials'));

    const input = screen.getByLabelText('Personal access token');
    await user.clear(input);
    await user.type(input, '  ghp_new_token  ');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(props.onSave).toHaveBeenCalledWith('ghp_new_token'));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/saved/i));

    await user.click(screen.getByRole('button', { name: 'Disconnect' }));
    const cancelDialog = await screen.findByRole('alertdialog');
    expect(cancelDialog).toHaveTextContent('Disconnect GitHub account?');
    await user.click(within(cancelDialog).getByRole('button', { name: 'Cancel' }));
    expect(props.onDisconnect).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Disconnect' }));
    const confirmDialog = await screen.findByRole('alertdialog');
    await user.click(within(confirmDialog).getByRole('button', { name: 'Disconnect GitHub' }));
    await waitFor(() => expect(props.onDisconnect).toHaveBeenCalledTimes(1));
  });

  it('keeps edited draft when rerendered with a new config object holding the same token', async () => {
    const user = userEvent.setup();
    const { rerender, props } = renderConnectionForm({ config: CONNECTION });

    const input = screen.getByLabelText('Personal access token');
    await user.clear(input);
    await user.type(input, 'ghp_draft_override');

    rerender(<GitHubConnectionForm {...props} config={{ ...CONNECTION }} />);
    expect(screen.getByLabelText('Personal access token')).toHaveValue('ghp_draft_override');
  });
});

describe('ImportGitHubDialog', () => {
  it('auto-parses pasted URL, shows read-only notice when disconnected, and imports public repo', async () => {
    const user = userEvent.setup();
    const { props, container } = renderImportDialog({ connection: null });

    expect(screen.getByRole('dialog')).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByText(/read-only/i)).toBeInTheDocument();

    const urlInput = screen.getByLabelText('GitHub URL or owner/repo');
    fireEvent.change(urlInput, {
      target: { value: 'https://github.com/lab-ai/icml-2026/tree/main/paper' },
    });

    expect(screen.getByLabelText('Owner')).toHaveValue('lab-ai');
    expect(screen.getByLabelText('Repository')).toHaveValue('icml-2026');
    await waitFor(() => expect(screen.getByLabelText('Branch')).toHaveTextContent('main'));
    expect(screen.getByLabelText('Subfolder')).toHaveValue('paper');

    await user.click(screen.getByRole('button', { name: 'Import repository' }));
    await waitFor(() =>
      expect(props.onImport).toHaveBeenCalledWith({
        owner: 'lab-ai',
        repo: 'icml-2026',
        branch: 'main',
        basePath: 'paper',
      }),
    );

    assertNoEmoji(container);
    assertNoIconOnlyMissingLabels(container);
  });

  it('resolves slash-containing branches via resolveTreeTailAgainstBranches when onListBranches resolves', async () => {
    renderImportDialog({
      connection: null,
      onListBranches: vi.fn().mockResolvedValue(BRANCHES),
    });

    const urlInput = screen.getByLabelText('GitHub URL or owner/repo');
    fireEvent.change(urlInput, {
      target: { value: 'https://github.com/lab-ai/icml-2026/tree/feat/intro/paper' },
    });

    await waitFor(() => {
      expect(screen.getByLabelText('Branch')).toHaveTextContent('feat/intro');
      expect(screen.getByLabelText('Subfolder')).toHaveValue('paper');
    });
  });

  it('resets stale branch and Base Path when replacing a /tree URL with a bare repo URL', async () => {
    const onListBranches = vi.fn().mockImplementation((targetOwner: string) => {
      if (targetOwner === 'lab-ai') {
        return Promise.resolve(BRANCHES);
      }
      return Promise.resolve([{ name: 'trunk', sha: 'sha-trunk', protected: false }]);
    });

    renderImportDialog({ connection: null, onListBranches });

    const urlInput = screen.getByLabelText('GitHub URL or owner/repo');
    fireEvent.change(urlInput, {
      target: { value: 'https://github.com/lab-ai/icml-2026/tree/feat/intro/paper' },
    });
    await waitFor(() => {
      expect(screen.getByLabelText('Branch')).toHaveTextContent('feat/intro');
      expect(screen.getByLabelText('Subfolder')).toHaveValue('paper');
    });

    fireEvent.change(urlInput, {
      target: { value: 'https://github.com/alice/thesis' },
    });
    await waitFor(() => {
      expect(screen.getByLabelText('Owner')).toHaveValue('alice');
      expect(screen.getByLabelText('Repository', { selector: 'input' })).toHaveValue('thesis');
      expect(screen.getByLabelText('Subfolder')).toHaveValue('');
      expect(screen.getByLabelText('Branch')).toHaveTextContent('trunk');
    });
    expect(screen.queryByRole('option', { name: 'feat/intro' })).not.toBeInTheDocument();
  });

  it('shows searchable repo picker and branch dropdown when connected', async () => {
    const user = userEvent.setup();
    const { props } = renderImportDialog({ connection: CONNECTION });

    await waitFor(() => expect(props.onListRepos).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('button', { name: /lab-ai\/icml-2026/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /alice\/thesis/i })).toBeInTheDocument();

    const searchInput = screen.getByLabelText('Search repositories');
    await user.type(searchInput, 'thesis');
    expect(screen.queryByRole('button', { name: /lab-ai\/icml-2026/i })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /alice\/thesis/i }));

    expect(screen.getByLabelText('Owner')).toHaveValue('alice');
    expect(screen.getByLabelText('Repository')).toHaveValue('thesis');
    await waitFor(() => expect(props.onListBranches).toHaveBeenCalledWith('alice', 'thesis'));

    const branchSelect = screen.getByLabelText('Branch');
    expect(branchSelect).toHaveAttribute('role', 'combobox');
    await user.click(branchSelect);
    await user.click(await screen.findByRole('option', { name: 'feat/intro' }));
    expect(branchSelect).toHaveTextContent('feat/intro');
  });

  it('displays skipped LFS and > 10 MB warnings from onImport result', async () => {
    const user = userEvent.setup();
    const importResult: GitHubImportResult = {
      meta: CLEAN_PROJECT.meta,
      binding: BINDING,
      importedFiles: ['main.tex'],
      skippedFiles: [
        { path: 'figures/model.pdf', reason: 'lfs', size: 132 },
        { path: 'figures/dataset.bin', reason: 'too-large', size: 12 * 1024 * 1024 },
        { path: '.gitignore', reason: 'ignored' },
      ],
    };
    renderImportDialog({
      connection: CONNECTION,
      onImport: vi.fn().mockResolvedValue(importResult),
    });

    fireEvent.change(screen.getByLabelText('GitHub URL or owner/repo'), {
      target: { value: 'lab-ai/icml-2026' },
    });
    await waitFor(() => expect(screen.getByLabelText('Branch')).toHaveTextContent('main'));
    await user.click(screen.getByRole('button', { name: 'Import repository' }));

    await waitFor(() => {
      expect(screen.getByText('figures/model.pdf (LFS pointer)')).toBeInTheDocument();
      expect(screen.getByText('figures/dataset.bin (> 10 MB)')).toBeInTheDocument();
    });
  });

  it('shows Open existing project button on duplicate binding conflict', async () => {
    const user = userEvent.setup();
    const conflictError = new Error(
      '"lab-ai/icml-2026@main:paper" is already bound to local project "proj-existing".',
    );
    const { props } = renderImportDialog({
      connection: CONNECTION,
      onImport: vi.fn().mockRejectedValue(conflictError),
    });

    fireEvent.change(screen.getByLabelText('GitHub URL or owner/repo'), {
      target: { value: 'https://github.com/lab-ai/icml-2026/tree/main/paper' },
    });
    await waitFor(() => expect(screen.getByLabelText('Branch')).toHaveTextContent('main'));
    await user.click(screen.getByRole('button', { name: 'Import repository' }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('proj-existing'));
    await user.click(screen.getByRole('button', { name: 'Open existing project' }));
    expect(props.onOpenExistingProject).toHaveBeenCalledWith('proj-existing');
  });

  it('closes on Escape and restores focus to trigger', async () => {
    const user = userEvent.setup();
    render(<ImportFocusHarness />);

    const trigger = screen.getByRole('button', { name: 'Open import' });
    await user.click(trigger);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('GitHub URL or owner/repo')).toHaveFocus());

    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(trigger).toHaveFocus();
    });
  });

  it('shows Create new repo on GitHub shortcut and reports empty-repo initialization', async () => {
    const user = userEvent.setup();
    const emptyResult: GitHubImportResult = {
      meta: CLEAN_PROJECT.meta,
      binding: { ...BINDING, lastCommitSha: null, syncedHashes: {} },
      importedFiles: ['main.tex'],
      skippedFiles: [],
    };
    const onImport = vi.fn().mockResolvedValue(emptyResult);
    renderImportDialog({
      connection: CONNECTION,
      onListBranches: vi.fn().mockResolvedValue([]),
      onImport,
    });

    const createRepoLink = screen.getByRole('link', { name: /Create new repo on GitHub/i });
    expect(createRepoLink).toHaveAttribute('href', 'https://github.com/new');
    expect(createRepoLink).toHaveAttribute('target', '_blank');
    expect(createRepoLink).toHaveAttribute('rel', 'noopener noreferrer');

    fireEvent.change(screen.getByLabelText('GitHub URL or owner/repo'), {
      target: { value: 'https://github.com/alice/brand-new' },
    });
    await user.click(screen.getByRole('button', { name: 'Import repository' }));

    await waitFor(() =>
      expect(onImport).toHaveBeenCalledWith({
        owner: 'alice',
        repo: 'brand-new',
        branch: '',
        basePath: '',
      }),
    );
    expect(screen.getByRole('status')).toHaveTextContent(/empty repository/i);
  });

  it('offers one-click starter creation when Base Path is missing and PAT is connected', async () => {
    const user = userEvent.setup();
    const createdResult: GitHubImportResult = {
      meta: CLEAN_PROJECT.meta,
      binding: { ...BINDING, basePath: 'paper', lastSyncedAt: null, syncedHashes: {} },
      importedFiles: ['main.tex'],
      skippedFiles: [],
    };
    const onImport = vi
      .fn()
      .mockRejectedValueOnce(new Error('Base Path "paper" was not found on branch "main".'))
      .mockResolvedValueOnce(createdResult);

    const { unmount } = renderImportDialog({ connection: CONNECTION, onImport });

    fireEvent.change(screen.getByLabelText('GitHub URL or owner/repo'), {
      target: { value: 'https://github.com/lab-ai/icml-2026/tree/main/paper' },
    });
    await waitFor(() => expect(screen.getByLabelText('Branch')).toHaveTextContent('main'));
    await user.click(screen.getByRole('button', { name: 'Import repository' }));

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Base Path "paper" was not found on branch "main".',
      ),
    );
    const createBtn = screen.getByRole('button', { name: 'Create starter project in "paper"' });
    await user.click(createBtn);

    await waitFor(() =>
      expect(onImport).toHaveBeenLastCalledWith({
        owner: 'lab-ai',
        repo: 'icml-2026',
        branch: 'main',
        basePath: 'paper',
        createIfMissingBasePath: true,
      }),
    );
    expect(screen.getByRole('status')).toHaveTextContent(/Created starter project in "paper"/i);

    unmount();

    // Disconnected (read-only) mode should not offer creating a remote folder
    const readOnlyImport = vi
      .fn()
      .mockRejectedValueOnce(new Error('Base Path "paper" was not found on branch "main".'));
    renderImportDialog({ connection: null, onImport: readOnlyImport });

    fireEvent.change(screen.getByLabelText('GitHub URL or owner/repo'), {
      target: { value: 'https://github.com/lab-ai/icml-2026/tree/main/paper' },
    });
    await user.click(screen.getByRole('button', { name: 'Import repository' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Base Path "paper" was not found on branch "main".',
      ),
    );
    expect(screen.queryByRole('button', { name: /Create starter project in "paper"/i })).toBeNull();
  });

  it('shows Manage PAT repositories shortcut on 404 when PAT is connected', async () => {
    const user = userEvent.setup();
    const onImport = vi
      .fn()
      .mockRejectedValueOnce(new GitHubApiError('Not Found', { status: 404, code: 'not_found' }));

    renderImportDialog({ connection: CONNECTION, onImport });

    fireEvent.change(screen.getByLabelText('GitHub URL or owner/repo'), {
      target: { value: 'https://github.com/alice/private-new' },
    });
    await user.click(screen.getByRole('button', { name: 'Import repository' }));

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(/inaccessible with your current PAT/i),
    );
    const manageLink = screen.getByRole('link', { name: /Manage PAT repositories on GitHub/i });
    expect(manageLink).toHaveAttribute(
      'href',
      'https://github.com/settings/personal-access-tokens',
    );
    expect(manageLink).toHaveAttribute('target', '_blank');
    expect(manageLink).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('debounces URL-triggered onListBranches, caches branch lists per owner/repo, and bypasses cache on Refresh', async () => {
    const user = userEvent.setup();
    const onListBranches = vi.fn().mockImplementation((targetOwner: string) => {
      if (targetOwner.toLowerCase() === 'lab-ai') return Promise.resolve(BRANCHES);
      return Promise.resolve([{ name: 'master', sha: 'sha-master', protected: false }]);
    });

    renderImportDialog({ connection: CONNECTION, onListBranches });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /lab-ai\/icml-2026/i })).toBeInTheDocument(),
    );

    const urlInput = screen.getByLabelText('GitHub URL or owner/repo');
    await user.type(urlInput, 'https://github.com/lab-ai/icml-2026');

    await waitFor(() => {
      expect(onListBranches).toHaveBeenCalledTimes(1);
      expect(onListBranches).toHaveBeenCalledWith('lab-ai', 'icml-2026');
    });

    // Switch to another repo, then back to lab-ai/icml-2026 (should reuse cached branch list)
    await user.click(screen.getByRole('button', { name: /alice\/thesis/i }));
    await waitFor(() => expect(onListBranches).toHaveBeenCalledTimes(2));
    expect(onListBranches).toHaveBeenLastCalledWith('alice', 'thesis');

    await user.click(screen.getByRole('button', { name: /lab-ai\/icml-2026/i }));
    expect(onListBranches).toHaveBeenCalledTimes(2);
    await user.click(screen.getByLabelText('Branch'));
    expect(await screen.findByRole('option', { name: 'feat/intro' })).toBeInTheDocument();
    await user.keyboard('{Escape}');

    // Explicit Refresh branches bypasses the cache
    await user.click(screen.getByRole('button', { name: 'Refresh branches' }));
    await waitFor(() => expect(onListBranches).toHaveBeenCalledTimes(3));
    expect(onListBranches).toHaveBeenLastCalledWith('lab-ai', 'icml-2026');
  });

  it('prevents closing via Escape, backdrop click, or X button while importing', async () => {
    const user = userEvent.setup();
    let resolveImport!: () => void;
    const onImport = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveImport = resolve;
        }),
    );
    const { props } = renderImportDialog({ connection: null, onImport });

    fireEvent.change(screen.getByLabelText('GitHub URL or owner/repo'), {
      target: { value: 'lab-ai/icml-2026' },
    });
    await waitFor(() => expect(screen.getByLabelText('Branch')).toHaveTextContent('main'));
    await user.click(screen.getByRole('button', { name: 'Import repository' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Importing…' })).toBeDisabled());

    const closeButton = screen.getByRole('button', { name: 'Close dialog' });
    const overlay = document.querySelector('[data-slot="dialog-overlay"]');
    expect(closeButton).toBeDisabled();
    expect(overlay).not.toBeNull();
    fireEvent.click(closeButton);
    if (overlay) {
      fireEvent.pointerDown(overlay);
      fireEvent.click(overlay);
    }
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(props.onClose).not.toHaveBeenCalled();

    resolveImport();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Import repository' })).toBeEnabled(),
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('supports roving tabIndex, Arrow/Home/End keyboard navigation, and aria-controls/aria-labelledby on tabs', async () => {
    const user = userEvent.setup();
    renderImportDialog({ connection: null });

    const importTab = screen.getByRole('tab', { name: 'Import repository' });
    const connectionTab = screen.getByRole('tab', { name: 'GitHub account' });

    const checkTabPanelLinkage = (activeTab: HTMLElement, inactiveTab: HTMLElement) => {
      expect(activeTab).toHaveAttribute('aria-selected', 'true');
      expect(activeTab).toHaveAttribute('tabindex', '0');
      expect(inactiveTab).toHaveAttribute('aria-selected', 'false');
      expect(inactiveTab).toHaveAttribute('tabindex', '-1');
      const panel = screen.getByRole('tabpanel');
      expect(activeTab.getAttribute('aria-controls')).toBe(panel.id);
      expect(panel.getAttribute('aria-labelledby')).toBe(activeTab.id);
    };

    checkTabPanelLinkage(importTab, connectionTab);
    importTab.focus();

    await user.keyboard('{ArrowRight}');
    expect(connectionTab).toHaveFocus();
    checkTabPanelLinkage(connectionTab, importTab);

    await user.keyboard('{ArrowRight}');
    expect(importTab).toHaveFocus();
    checkTabPanelLinkage(importTab, connectionTab);

    await user.keyboard('{ArrowLeft}');
    expect(connectionTab).toHaveFocus();
    checkTabPanelLinkage(connectionTab, importTab);

    await user.keyboard('{Home}');
    expect(importTab).toHaveFocus();
    checkTabPanelLinkage(importTab, connectionTab);

    await user.keyboard('{End}');
    expect(connectionTab).toHaveFocus();
    checkTabPanelLinkage(connectionTab, importTab);
  });
});

describe('GitHubProjectDialog', () => {
  it('renders unbound Link form, external Create new repo link, and Connection tab', async () => {
    const user = userEvent.setup();
    const { props, container } = renderProjectDialog({ binding: null });

    const createLink = screen.getByRole('link', { name: /Create new repo on GitHub/i });
    expect(createLink).toHaveAttribute('href', 'https://github.com/new');
    expect(createLink).toHaveAttribute('target', '_blank');
    expect(createLink).toHaveAttribute('rel', 'noopener noreferrer');

    fireEvent.change(screen.getByLabelText('GitHub URL or owner/repo'), {
      target: { value: 'https://github.com/lab-ai/icml-2026/tree/feat/intro/paper' },
    });
    await waitFor(() => {
      expect(screen.getByLabelText('Branch')).toHaveTextContent('feat/intro');
      expect(screen.getByLabelText('Subfolder')).toHaveValue('paper');
    });

    await user.click(screen.getByRole('button', { name: 'Link repository' }));
    await waitFor(() =>
      expect(props.onLink).toHaveBeenCalledWith({
        owner: 'lab-ai',
        repo: 'icml-2026',
        branch: 'feat/intro',
        basePath: 'paper',
      }),
    );

    await user.click(screen.getByRole('tab', { name: 'GitHub account' }));
    expect(screen.getByText(/stays only in this browser/i)).toBeInTheDocument();

    assertNoEmoji(container);
    assertNoIconOnlyMissingLabels(container);
  });

  it('resets stale branch and Base Path when replacing a /tree URL with a bare repo URL in link mode', async () => {
    const onListBranches = vi.fn().mockImplementation((targetOwner: string) => {
      if (targetOwner === 'lab-ai') {
        return Promise.resolve(BRANCHES);
      }
      return Promise.resolve([{ name: 'trunk', sha: 'sha-trunk', protected: false }]);
    });

    renderProjectDialog({ binding: null, connection: null, onListBranches });

    const urlInput = screen.getByLabelText('GitHub URL or owner/repo');
    fireEvent.change(urlInput, {
      target: { value: 'https://github.com/lab-ai/icml-2026/tree/feat/intro/paper' },
    });
    await waitFor(() => {
      expect(screen.getByLabelText('Branch')).toHaveTextContent('feat/intro');
      expect(screen.getByLabelText('Subfolder')).toHaveValue('paper');
    });

    fireEvent.change(urlInput, {
      target: { value: 'https://github.com/alice/thesis' },
    });
    await waitFor(() => {
      expect(screen.getByLabelText('Owner')).toHaveValue('alice');
      expect(screen.getByLabelText('Repository', { selector: 'input' })).toHaveValue('thesis');
      expect(screen.getByLabelText('Subfolder')).toHaveValue('');
      expect(screen.getByLabelText('Branch')).toHaveTextContent('trunk');
    });
    expect(screen.queryByRole('option', { name: 'feat/intro' })).not.toBeInTheDocument();
  });

  it('shows Open existing project on overlapping link conflict', async () => {
    const user = userEvent.setup();
    const conflictError = new Error(
      'Base Path for "lab-ai/icml-2026@main:paper/sub" overlaps existing binding "lab-ai/icml-2026@main:paper" on project "proj-parent".',
    );
    const { props } = renderProjectDialog({
      binding: null,
      onLink: vi.fn().mockRejectedValue(conflictError),
    });

    fireEvent.change(screen.getByLabelText('GitHub URL or owner/repo'), {
      target: { value: 'https://github.com/lab-ai/icml-2026/tree/main/paper/sub' },
    });
    await waitFor(() => expect(screen.getByLabelText('Branch')).toHaveTextContent('main'));
    await user.click(screen.getByRole('button', { name: 'Link repository' }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('proj-parent'));
    await user.click(screen.getByRole('button', { name: 'Open existing project' }));
    expect(props.onOpenExistingProject).toHaveBeenCalledWith('proj-parent');
  });

  it('renders bound status, remote-ahead banner, refresh, pull warnings, and unlink', async () => {
    const user = userEvent.setup();
    const pullResult: GitHubPullResult = {
      binding: BINDING,
      upToDate: false,
      downloaded: ['main.tex'],
      deletedLocal: [],
      conflictCopies: [],
      skippedFiles: [{ path: 'big.bin', reason: 'too-large', size: 15 * 1024 * 1024 }],
      warning: 'Skipped 1 file (LFS pointer or > 10 MB): big.bin.',
    };
    const { props, container } = renderProjectDialog({
      project: CLEAN_PROJECT,
      binding: BINDING,
      remoteAhead: true,
      onPull: vi.fn().mockResolvedValue(pullResult),
    });

    expect(screen.getByText('lab-ai/icml-2026@main')).toBeInTheDocument();
    expect(screen.getByText('paper')).toBeInTheDocument();
    expect(screen.getByText(/New edits are on GitHub/i)).toBeInTheDocument();

    const pushButton = screen.getByRole('button', { name: 'Push' });
    expect(pushButton).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Refresh status' }));
    expect(props.onRefreshStatus).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Pull' }));
    await waitFor(() => expect(props.onPull).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByText(/big\.bin/)).toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'Unlink' }));
    const unlinkDialog = await screen.findByRole('alertdialog');
    await user.click(within(unlinkDialog).getByRole('button', { name: 'Cancel' }));
    expect(props.onUnlink).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Unlink' }));
    const confirmUnlinkDialog = await screen.findByRole('alertdialog');
    await user.click(
      within(confirmUnlinkDialog).getByRole('button', { name: 'Unlink repository' }),
    );
    expect(props.onUnlink).toHaveBeenCalledTimes(1);

    assertNoEmoji(container);
    assertNoIconOnlyMissingLabels(container);
  });

  it('lists Added/Modified/Deleted files, pre-fills commit message, and pushes edited message', async () => {
    const user = userEvent.setup();
    const { props } = renderProjectDialog({
      project: DIRTY_PROJECT,
      binding: BINDING,
      onPush: vi.fn().mockResolvedValue({
        binding: { ...BINDING, lastCommitSha: 'newsha123456' },
        commitSha: 'newsha123456',
        added: ['appendix.tex'],
        modified: ['main.tex'],
        deleted: ['refs.bib'],
      }),
    });

    expect(screen.getByText('appendix.tex')).toBeInTheDocument();
    expect(screen.getByText('main.tex')).toBeInTheDocument();
    expect(screen.getByText('refs.bib')).toBeInTheDocument();

    const commitInput = screen.getByLabelText('Commit message');
    expect(commitInput).toHaveValue('Update 3 files');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Close dialog' })).toHaveFocus());

    await user.clear(commitInput);
    await user.type(commitInput, 'Add appendix and revise intro');
    await user.click(screen.getByRole('button', { name: 'Push' }));

    await waitFor(() => expect(props.onPush).toHaveBeenCalledWith('Add appendix and revise intro'));
  });

  it('blocks Push with role="alert" when conflict copy exists or when disconnected (read-only)', () => {
    const { rerender, props } = renderProjectDialog({
      project: CONFLICT_PROJECT,
      binding: BINDING,
      connection: CONNECTION,
    });

    expect(screen.getByRole('button', { name: 'Push' })).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent(/conflict/i);

    rerender(<GitHubProjectDialog {...props} project={DIRTY_PROJECT} connection={null} />);

    expect(screen.getByRole('button', { name: 'Push' })).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent(/PAT|read-only/i);
  });

  it('guards dirty branch switch with Push / Create branch / Discard confirmation and supports creating branch', async () => {
    const user = userEvent.setup();
    const { props } = renderProjectDialog({
      project: DIRTY_PROJECT,
      binding: BINDING,
    });

    await waitFor(() => expect(props.onListBranches).toHaveBeenCalledWith('lab-ai', 'icml-2026'));

    const branchSelect = screen.getByLabelText('Switch branch');
    await user.click(branchSelect);
    await user.click(await screen.findByRole('option', { name: 'feat/intro' }));
    await user.click(screen.getByRole('button', { name: 'Switch branch' }));

    expect(props.onSwitchBranch).not.toHaveBeenCalled();
    const guard = await screen.findByRole('alertdialog');
    expect(within(guard).getByRole('button', { name: 'Push first' })).toBeInTheDocument();
    expect(within(guard).getByRole('button', { name: 'Create new branch' })).toBeInTheDocument();
    await user.click(within(guard).getByRole('button', { name: 'Discard edits and switch' }));

    await waitFor(() =>
      expect(props.onSwitchBranch).toHaveBeenCalledWith('feat/intro', {
        discardLocalChanges: true,
      }),
    );

    await user.type(screen.getByLabelText('New branch name'), 'feat/camera-ready');
    await user.click(screen.getByRole('button', { name: 'Create branch' }));
    await waitFor(() => expect(props.onCreateBranch).toHaveBeenCalledWith('feat/camera-ready'));
  });

  it('moves focus to Commit message on Push first and New branch name on Create new branch', async () => {
    const user = userEvent.setup();
    const { props } = renderProjectDialog({
      project: DIRTY_PROJECT,
      binding: BINDING,
    });

    await waitFor(() => expect(props.onListBranches).toHaveBeenCalledWith('lab-ai', 'icml-2026'));

    await user.click(screen.getByLabelText('Switch branch'));
    await user.click(await screen.findByRole('option', { name: 'feat/intro' }));
    await user.click(screen.getByRole('button', { name: 'Switch branch' }));

    const pushFirstGuard = await screen.findByRole('alertdialog');
    await user.click(within(pushFirstGuard).getByRole('button', { name: 'Push first' }));
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
      expect(screen.getByLabelText('Commit message')).toHaveFocus();
    });

    await user.click(screen.getByRole('button', { name: 'Switch branch' }));
    const createBranchGuard = await screen.findByRole('alertdialog');
    await user.click(within(createBranchGuard).getByRole('button', { name: 'Create new branch' }));
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
      expect(screen.getByLabelText('New branch name')).toHaveFocus();
    });
  });

  it('switches branch immediately when clean and closes on Escape', async () => {
    const user = userEvent.setup();
    const { props } = renderProjectDialog({
      project: CLEAN_PROJECT,
      binding: BINDING,
    });

    await waitFor(() => expect(props.onListBranches).toHaveBeenCalledWith('lab-ai', 'icml-2026'));
    await user.click(screen.getByLabelText('Switch branch'));
    await user.click(await screen.findByRole('option', { name: 'feat/intro' }));
    await user.click(screen.getByRole('button', { name: 'Switch branch' }));

    await waitFor(() => expect(props.onSwitchBranch).toHaveBeenCalledWith('feat/intro'));

    await user.keyboard('{Escape}');
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('shows role="alert" and suppresses success when onSwitchBranch aborts or emits warning', async () => {
    const user = userEvent.setup();
    const abortedResult: GitHubPullResult = {
      binding: BINDING,
      upToDate: false,
      downloaded: [],
      deletedLocal: [],
      conflictCopies: [],
      skippedFiles: [],
      abortedEmptyDeletion: true,
      warning: 'Switch aborted because target branch would leave the project empty.',
    };
    const { props, rerender } = renderProjectDialog({
      project: CLEAN_PROJECT,
      binding: BINDING,
      onSwitchBranch: vi.fn().mockResolvedValue(abortedResult),
    });

    await waitFor(() => expect(props.onListBranches).toHaveBeenCalledWith('lab-ai', 'icml-2026'));
    await user.click(screen.getByLabelText('Switch branch'));
    await user.click(await screen.findByRole('option', { name: 'feat/intro' }));
    await user.click(screen.getByRole('button', { name: 'Switch branch' }));

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Switch aborted because target branch would leave the project empty.',
      ),
    );
    expect(screen.queryByText(/Switched to branch/)).not.toBeInTheDocument();

    // Also cover discard-confirm path with abortedEmptyDeletion
    rerender(
      <GitHubProjectDialog
        {...props}
        project={DIRTY_PROJECT}
        onSwitchBranch={vi.fn().mockResolvedValue(abortedResult)}
      />,
    );
    await user.click(screen.getByLabelText('Switch branch'));
    await user.click(await screen.findByRole('option', { name: 'feat/intro' }));
    await user.click(screen.getByRole('button', { name: 'Switch branch' }));
    const guard = await screen.findByRole('alertdialog');
    await user.click(within(guard).getByRole('button', { name: 'Discard edits and switch' }));

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Switch aborted because target branch would leave the project empty.',
      ),
    );
    expect(screen.queryByText(/Switched to branch/)).not.toBeInTheDocument();
  });

  it('surfaces non-aborted warning returned by onSwitchBranch', async () => {
    const user = userEvent.setup();
    const warnedResult: GitHubPullResult = {
      binding: { ...BINDING, branch: 'feat/intro' },
      upToDate: false,
      downloaded: ['main.tex'],
      deletedLocal: [],
      conflictCopies: [],
      skippedFiles: [],
      warning: 'Some remote metadata could not be reconciled.',
    };
    const { props } = renderProjectDialog({
      project: CLEAN_PROJECT,
      binding: BINDING,
      onSwitchBranch: vi.fn().mockResolvedValue(warnedResult),
    });

    await waitFor(() => expect(props.onListBranches).toHaveBeenCalledWith('lab-ai', 'icml-2026'));
    await user.click(screen.getByLabelText('Switch branch'));
    await user.click(await screen.findByRole('option', { name: 'feat/intro' }));
    await user.click(screen.getByRole('button', { name: 'Switch branch' }));

    await waitFor(() =>
      expect(screen.getByText('Some remote metadata could not be reconciled.')).toBeInTheDocument(),
    );
    expect(screen.getByText('Switched to branch "feat/intro".')).toBeInTheDocument();
  });

  it('prevents closing via Escape, backdrop click, or X button while a mutation is in flight', async () => {
    const user = userEvent.setup();
    let resolvePull!: () => void;
    const onPull = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolvePull = resolve;
        }),
    );
    const { props } = renderProjectDialog({
      project: CLEAN_PROJECT,
      binding: BINDING,
      onPull,
    });

    await user.click(screen.getByRole('button', { name: 'Pull' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Pulling…' })).toBeDisabled());

    const closeButton = screen.getByRole('button', { name: 'Close dialog' });
    const overlay = document.querySelector('[data-slot="dialog-overlay"]');
    expect(closeButton).toBeDisabled();
    expect(overlay).not.toBeNull();
    fireEvent.click(closeButton);
    if (overlay) {
      fireEvent.pointerDown(overlay);
      fireEvent.click(overlay);
    }
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(props.onClose).not.toHaveBeenCalled();

    resolvePull();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Pull' })).toBeEnabled());
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('supports roving tabIndex, Arrow/Home/End keyboard navigation, and aria-controls/aria-labelledby on tabs', async () => {
    const user = userEvent.setup();
    renderProjectDialog({ project: CLEAN_PROJECT, binding: BINDING });

    const repoTab = screen.getByRole('tab', { name: 'Repository' });
    const connectionTab = screen.getByRole('tab', { name: 'GitHub account' });

    const checkTabPanelLinkage = (activeTab: HTMLElement, inactiveTab: HTMLElement) => {
      expect(activeTab).toHaveAttribute('aria-selected', 'true');
      expect(activeTab).toHaveAttribute('tabindex', '0');
      expect(inactiveTab).toHaveAttribute('aria-selected', 'false');
      expect(inactiveTab).toHaveAttribute('tabindex', '-1');
      const panel = screen.getByRole('tabpanel');
      expect(activeTab.getAttribute('aria-controls')).toBe(panel.id);
      expect(panel.getAttribute('aria-labelledby')).toBe(activeTab.id);
    };

    checkTabPanelLinkage(repoTab, connectionTab);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Close dialog' })).toHaveFocus());
    repoTab.focus();

    await user.keyboard('{ArrowRight}');
    expect(connectionTab).toHaveFocus();
    checkTabPanelLinkage(connectionTab, repoTab);

    await user.keyboard('{ArrowRight}');
    expect(repoTab).toHaveFocus();
    checkTabPanelLinkage(repoTab, connectionTab);

    await user.keyboard('{ArrowLeft}');
    expect(connectionTab).toHaveFocus();
    checkTabPanelLinkage(connectionTab, repoTab);

    await user.keyboard('{Home}');
    expect(repoTab).toHaveFocus();
    checkTabPanelLinkage(repoTab, connectionTab);

    await user.keyboard('{End}');
    expect(connectionTab).toHaveFocus();
    checkTabPanelLinkage(connectionTab, repoTab);
  });

  it('shows skipped local oversized and LFS-pointer files warning in Push section when clean and when dirty', () => {
    const lfsPointer =
      'version https://git-lfs.github.com/spec/v1\noid sha256:abcdef0123456789\nsize 5000000\n';
    const oversizedBytes = new Uint8Array(10 * 1024 * 1024 + 1);

    const cleanWithSkipped: ProjectData = {
      ...CLEAN_PROJECT,
      files: {
        ...CLEAN_PROJECT.files,
        'assets/model.bin': { content: oversizedBytes, hash: 'h-big', isBinary: true },
        'figures/chart.pdf': { content: lfsPointer, hash: 'h-lfs', isBinary: false },
      },
    };
    const { rerender, props } = renderProjectDialog({
      project: cleanWithSkipped,
      binding: BINDING,
    });

    expect(screen.getByRole('button', { name: 'Push' })).toBeDisabled();
    expect(screen.getByText('No local changes to push.')).toBeInTheDocument();
    expect(screen.getByText('assets/model.bin (> 10 MB)')).toBeInTheDocument();
    expect(screen.getByText('figures/chart.pdf (LFS pointer)')).toBeInTheDocument();

    const dirtyWithSkipped: ProjectData = {
      ...DIRTY_PROJECT,
      files: {
        ...DIRTY_PROJECT.files,
        'assets/model.bin': { content: oversizedBytes, hash: 'h-big', isBinary: true },
        'figures/chart.pdf': { content: lfsPointer, hash: 'h-lfs', isBinary: false },
      },
    };
    rerender(<GitHubProjectDialog {...props} project={dirtyWithSkipped} />);

    expect(screen.getByRole('button', { name: 'Push' })).toBeEnabled();
    expect(screen.getByText('assets/model.bin (> 10 MB)')).toBeInTheDocument();
    expect(screen.getByText('figures/chart.pdf (LFS pointer)')).toBeInTheDocument();
  });
});

describe('GitHub dialog design-system constraints', () => {
  it('contains zero raw hex color literals across the three component files', () => {
    const componentDir = resolve(__dirname, '../src/components');
    const files = ['GitHubConnectionForm.tsx', 'ImportGitHubDialog.tsx', 'GitHubProjectDialog.tsx'];
    for (const file of files) {
      const source = readFileSync(resolve(componentDir, file), 'utf8');
      expect(source, `${file} must not contain raw hex color literals`).not.toMatch(
        /#[0-9a-fA-F]{3,8}\b/,
      );
    }
  });
});
