import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SyncDialog, type SyncDialogProps } from '../src/components/SyncDialog';
import type { SyncSnapshot, WebDavConfig } from '../src/services/sync-types';

afterEach(() => {
  cleanup();
});

const savedConfig: WebDavConfig = {
  url: 'https://cloud.example/remote.php/dav/files/alice',
  username: 'alice',
  password: 'app-pass',
  autoSync: true,
};

const snapshot: SyncSnapshot = {
  state: 'idle',
  message: 'Ready to sync',
  lastSyncedAt: null,
  conflictCount: 0,
};

function renderDialog(overrides: Partial<SyncDialogProps> = {}) {
  const props: SyncDialogProps = {
    open: true,
    config: savedConfig,
    snapshot,
    onClose: vi.fn(),
    onSave: vi.fn(),
    onTestConnection: vi.fn(),
    onSyncNow: vi.fn(),
    onDisconnect: vi.fn(),
    ...overrides,
  };
  return { ...render(<SyncDialog {...props} />), props };
}

describe('SyncDialog', () => {
  it('renders existing config, warning, status, and closes via Close', async () => {
    const user = userEvent.setup();
    const { props } = renderDialog();

    expect(screen.getByRole('dialog')).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByRole('heading', { name: 'WebDAV sync' })).toBeInTheDocument();
    expect(screen.getByLabelText('WebDAV URL')).toHaveValue(savedConfig.url);
    expect(screen.getByLabelText('Username')).toHaveValue(savedConfig.username);
    expect(screen.getByLabelText('App password')).toHaveValue(savedConfig.password);
    expect(screen.getByLabelText('Sync automatically after edits')).toBeChecked();
    expect(
      screen.getByText('Use a Nextcloud/WebDAV app password, not your main password.'),
    ).toBeInTheDocument();
    expect(screen.getByText(/idle/i)).toBeInTheDocument();
    expect(screen.getByText('Ready to sync')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('validates config before calling onSave and normalizes URL', async () => {
    const user = userEvent.setup();
    const { props } = renderDialog({ config: null });

    const urlInput = screen.getByLabelText('WebDAV URL');
    await user.clear(urlInput);
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Enter a valid HTTP(S) WebDAV URL.');
    expect(props.onSave).not.toHaveBeenCalled();

    await user.type(urlInput, 'https://cloud.example/remote.php/dav/files/alice/');
    await user.type(screen.getByLabelText('Username'), 'alice');
    await user.type(screen.getByLabelText('App password'), 'app-pass');
    await user.click(screen.getByLabelText('Sync automatically after edits'));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(props.onSave).toHaveBeenCalledWith({
        url: 'https://cloud.example/remote.php/dav/files/alice',
        username: 'alice',
        password: 'app-pass',
        autoSync: true,
      }),
    );
  });

  it('calls onTestConnection with draft config and shows success or bridge error text', async () => {
    const user = userEvent.setup();
    const onTestConnection = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('Unauthorized'));
    const { props } = renderDialog({ onTestConnection });

    await user.click(screen.getByRole('button', { name: 'Test connection' }));
    await waitFor(() => expect(screen.getByText('Connection OK')).toBeInTheDocument());
    expect(props.onTestConnection).toHaveBeenCalledWith(savedConfig);

    await user.click(screen.getByRole('button', { name: 'Test connection' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Unauthorized'));
  });

  it('calls onSyncNow and onDisconnect', async () => {
    const user = userEvent.setup();
    const { props } = renderDialog();

    await user.click(screen.getByRole('button', { name: 'Sync now' }));
    expect(props.onSyncNow).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Disconnect' }));
    expect(props.onDisconnect).toHaveBeenCalledTimes(1);
  });
});
