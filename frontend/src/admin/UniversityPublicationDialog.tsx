import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';

import apiClient from '../api/client';
import { Button } from '../components/ui/button';
import { Modal } from '../components/ui/modal';
import {
  LibraryMetadataFields,
  readLibraryMetadata,
} from '../settings/LibraryMetadataFields';
import {
  type LibraryMetadata,
  type PublicationScope,
  publicationScopes,
} from '../settings/libraryTypes';

type Source = {
  id: string;
  name: string;
  access_level: PublicationScope | null;
  in_library: boolean | null;
  library_metadata: LibraryMetadata | null;
};

export default function UniversityPublicationDialog({
  source,
  token,
  onClose,
  onSaved,
}: {
  source: Source;
  token: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const draft = source.library_metadata ?? {};

  async function save(body: object) {
    setBusy(true);
    setError('');
    try {
      const result: Response = await apiClient.put(
        `/api/vinhgpt/admin/library/${source.id}`,
        body,
        token,
      );
      if (!result.ok) {
        if (result.status === 409) setError(t('universityLibrary.requiresPDF'));
        else setError(t('admin.university.saveFailed'));
        return;
      }
      onSaved();
    } catch {
      setError(t('admin.university.saveFailed'));
    } finally {
      setBusy(false);
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const metadata = readLibraryMetadata(data);
    void save({
      published: true,
      access_level: String(data.get('scope')),
      metadata,
    });
  }

  return (
    <Modal
      open
      onOpenChange={(open) => !open && !busy && onClose()}
      title={t('universityLibrary.manage')}
      size="lg"
    >
      <form className="flex flex-col gap-4" onSubmit={onSubmit}>
        <p className="font-medium break-words">{source.name}</p>
        <label className="flex flex-col gap-1.5 text-sm">
          {t('universityLibrary.scope')}
          <select
            name="scope"
            className="border-input bg-background h-10 rounded-lg border px-3"
            required
            defaultValue={source.in_library ? (source.access_level ?? '') : ''}
          >
            <option value="" disabled>
              {t('universityLibrary.chooseScope')}
            </option>
            {publicationScopes.map((scope) => (
              <option key={scope} value={scope}>
                {t(`universityLibrary.scopes.${scope}`)}
              </option>
            ))}
          </select>
        </label>
        <LibraryMetadataFields draft={draft} />
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          {source.in_library && (
            <Button
              variant="outline"
              type="button"
              disabled={busy}
              onClick={() => void save({ published: false })}
            >
              {t('universityLibrary.unpublish')}
            </Button>
          )}
          <Button type="submit" disabled={busy}>
            {t(
              source.in_library
                ? 'universityLibrary.save'
                : 'universityLibrary.publish',
            )}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
