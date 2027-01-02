import { useState } from 'react';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { SyncDialog, type SyncDialogProps } from '../src/components/SyncDialog';
import type { SyncSnapshot, WebDavConfig } from '../src/services/sync-types';

beforeAll(() => {
  if (typeof window !== 'undefined' && !window.PointerEvent) {
    Object.defineProperty(window, 'PointerEvent', {
      configurable: true,
      writable: true,
      value: window.MouseEvent,
    });
  }
});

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

function SyncDialogFocusHarness() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open sync
      </button>
      <SyncDialog
        open={open}
        config={savedConfig}
        snapshot={snapshot}
        onClose={() => setOpen(false)}
        onSave={vi.fn()}
        onTestConnection={vi.fn()}
        onSyncNow={vi.fn()}
        onDisconnect={vi.fn()}
      />
    </>
  );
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
      screen.getByText('Use a WebDAV app password, not your main account password.'),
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

    const alertEl = screen.getByRole('alert');
    expect(alertEl).toHaveTextContent('Enter a WebDAV URL starting with http:// or https://.');
    expect(urlInput).toHaveAttribute('aria-invalid', 'true');
    expect(urlInput).toHaveAttribute('aria-describedby', alertEl.id);
    expect(urlInput).toHaveFocus();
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
    await waitFor(() => expect(screen.getByText('Connection works')).toBeInTheDocument());
    expect(props.onTestConnection).toHaveBeenCalledWith(savedConfig);

    await user.click(screen.getByRole('button', { name: 'Test connection' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Unauthorized'));
  });

  it('moves focus into dialog on open and restores focus on close', async () => {
    const user = userEvent.setup();

    render(<SyncDialogFocusHarness />);
    const trigger = screen.getByRole('button', { name: 'Open sync' });
    await user.click(trigger);

    const dialog = screen.getByRole('dialog');
    await waitFor(() => {
      expect(dialog.contains(document.activeElement)).toBe(true);
      expect(screen.getByLabelText('WebDAV URL')).toHaveFocus();
    });

    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(trigger).toHaveFocus();
    });
  });

  it('keeps edited draft and status when re-rendering with a new config object', async () => {
    const user = userEvent.setup();
    const { rerender, props } = renderDialog();

    const urlInput = screen.getByLabelText('WebDAV URL');
    await user.clear(urlInput);
    await user.type(urlInput, 'https://edited.example/dav');
    await user.click(screen.getByRole('button', { name: 'Test connection' }));
    await waitFor(() => expect(screen.getByText('Connection works')).toBeInTheDocument());

    rerender(<SyncDialog {...props} config={{ ...savedConfig }} />);

    expect(screen.getByLabelText('WebDAV URL')).toHaveValue('https://edited.example/dav');
    expect(screen.getByText('Connection works')).toBeInTheDocument();
  });

  it('calls onSyncNow and confirms before calling onDisconnect', async () => {
    const user = userEvent.setup();
    const { props } = renderDialog();

    await user.click(screen.getByRole('button', { name: 'Sync now' }));
    expect(props.onSyncNow).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Disconnect' }));
    const cancelDialog = await screen.findByRole('alertdialog');
    expect(cancelDialog).toHaveTextContent('Disconnect WebDAV?');
    await user.click(within(cancelDialog).getByRole('button', { name: 'Cancel' }));
    expect(props.onDisconnect).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Disconnect' }));
    const confirmDialog = await screen.findByRole('alertdialog');
    await user.click(within(confirmDialog).getByRole('button', { name: 'Disconnect WebDAV' }));
    expect(props.onDisconnect).toHaveBeenCalledTimes(1);
  });
});
