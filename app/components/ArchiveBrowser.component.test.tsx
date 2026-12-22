import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ArchiveBrowser from './ArchiveBrowser';
import type { ArchivedFactoryMetadata } from '~/context/factoryArchive';
import type { FactoryBackupMetadata } from '~/context/factoryBackup';
import { ProductionZoneContext, type ProductionZoneContextType } from '~/context/ZoneContext';

const archive: ArchivedFactoryMetadata = { id: 'glass', name: 'Glass', archivedAt: 0, nodeCount: 1, edgeCount: 0, goalCount: 0 };
const backup: FactoryBackupMetadata = { key: 'steel@v0', factoryId: 'steel', name: 'Steel', backedUpAt: Date.UTC(2026, 10, 15, 12), fromVersion: 0, toVersion: 1 };

const zone = {
  listArchivedFactories: vi.fn(async () => [archive]),
  listBackups: vi.fn(async () => [backup]),
  restoreBackup: vi.fn(async () => 'steel-copy'),
  getBackup: vi.fn(async () => ({ ...backup, original: ' {"state": "Stål ⚙"} ' })),
  deleteBackup: vi.fn(async () => { }),
};
const onClose = vi.fn();
const onRestored = vi.fn();

const renderBrowser = () => render(
  <ProductionZoneContext.Provider value={zone as unknown as ProductionZoneContextType}>
    <ArchiveBrowser isOpen onClose={onClose} onRestored={onRestored} />
  </ProductionZoneContext.Provider>
);
const backupRow = async () => within(await screen.findByTestId('factory-backup'));

describe('ArchiveBrowser backups', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() { } unobserve() { } disconnect() { } });
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('lists backups with their date, next to archived factories', async () => {
    renderBrowser();
    expect(await screen.findByText('Before game update')).toBeInTheDocument();
    expect((await backupRow()).getByText('Steel')).toBeInTheDocument();
    expect((await backupRow()).getByText(/^Backed up .*2026/)).toBeInTheDocument();
    expect(screen.getByText('Glass')).toBeInTheDocument();
  });

  it('restores a backup and opens the new factory', async () => {
    renderBrowser();
    await userEvent.click((await backupRow()).getByRole('button', { name: 'Restore Steel' }));
    await waitFor(() => expect(onRestored).toHaveBeenCalledWith('steel-copy'));
    expect(zone.restoreBackup).toHaveBeenCalledWith('steel@v0');
    expect(onClose).toHaveBeenCalled();
  });

  it('stays open and says why if a restore fails', async () => {
    zone.restoreBackup.mockRejectedValueOnce(new Error('Disk full'));
    renderBrowser();
    await userEvent.click((await backupRow()).getByRole('button', { name: 'Restore Steel' }));
    expect(await screen.findByText('Failed to restore backup: Disk full')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each([
    ['the disk is full', new DOMException('', 'QuotaExceededError'), 'Your disk may be full. Free up some space, then try again.'],
    ['the error has no message', new DOMException('', 'UnknownError'), 'Something went wrong. Reload the page and try again.'],
  ])('gives a reason when %s', async (_name, error, reason) => {
    zone.restoreBackup.mockRejectedValueOnce(error);
    renderBrowser();
    await userEvent.click((await backupRow()).getByRole('button', { name: 'Restore Steel' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(`Failed to restore backup: ${reason}`);
    expect((await backupRow()).getByRole('button', { name: 'Restore Steel' })).toBeEnabled();
  });

  it('names the factory on the buttons for archived factories', async () => {
    renderBrowser();
    expect(await screen.findByRole('button', { name: 'Restore Glass' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Permanently delete Glass' })).toBeInTheDocument();
  });

  it('downloads the exact original', async () => {
    let blob: Blob | undefined;
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (b: Blob) => { blob = b; return 'blob:x'; }, revokeObjectURL: () => { } }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => { });
    renderBrowser();
    await userEvent.click((await backupRow()).getByRole('button', { name: 'Download original of Steel' }));
    await waitFor(() => expect(click).toHaveBeenCalled());
    const text = await new Promise(resolve => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.readAsText(blob!);
    });
    expect(text).toBe(' {"state": "Stål ⚙"} ');
  });

  it('only deletes a backup once the player confirms', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    renderBrowser();
    const button = (await backupRow()).getByRole('button', { name: 'Delete backup of Steel' });
    await userEvent.click(button);
    expect(confirm).toHaveBeenCalled();
    expect(zone.deleteBackup).not.toHaveBeenCalled();

    zone.listBackups.mockResolvedValueOnce([backup]);
    await userEvent.click(button);
    await waitFor(() => expect(zone.deleteBackup).toHaveBeenCalledWith('steel@v0'));
  });

  it("still shows archived factories if backups can't be read, and the reverse", async () => {
    zone.listBackups.mockRejectedValueOnce(new Error('Broken'));
    renderBrowser();
    expect(await screen.findByText('Glass')).toBeInTheDocument();
    expect(screen.getByText('Failed to load backups: Broken')).toBeInTheDocument();
    cleanup();

    zone.listArchivedFactories.mockRejectedValueOnce(new Error('Broken'));
    renderBrowser();
    expect(await screen.findByText('Steel')).toBeInTheDocument();
    expect(screen.getByText('Failed to load archives: Broken')).toBeInTheDocument();
  });
});
