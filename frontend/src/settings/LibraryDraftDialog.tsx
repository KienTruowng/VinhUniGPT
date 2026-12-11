import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';

import apiClient from '../api/client';
import { Button } from '../components/ui/button';
import { Modal } from '../components/ui/modal';
import {
  LibraryMetadataFields,
  readLibraryMetadata,
} from './LibraryMetadataFields';
import { libraryPath, type LibrarySource } from './libraryTypes';

export default function LibraryDraftDialog({
  source,
  token,
  onClose,
  onSaved,
}: {
  source: LibrarySource;
  token: string | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const metadata = readLibraryMetadata(new FormData(event.currentTarget));
    setBusy(true);
    setError('');
    try {
      const result: Response = await apiClient.put(
        `${libraryPath}/${source.id}/metadata`,
        metadata,
        token,
      );
      if (result.ok) onSaved();
      else if (result.status === 409)
        setError(t('universityLibrary.draftLocked'));
      else setError(t('admin.university.saveFailed'));
    } catch {
      setError(t('admin.university.saveFailed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onOpenChange={(open) => !open && !busy && onClose()}
      title={t('universityLibrary.editDraft')}
      size="lg"
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => void submit(event)}
      >
        <p className="font-medium break-words">{source.name}</p>
        <LibraryMetadataFields draft={source.metadata} />
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        <Button type="submit" className="self-end" disabled={busy}>
          {t('universityLibrary.save')}
        </Button>
      </form>
    </Modal>
  );
}
