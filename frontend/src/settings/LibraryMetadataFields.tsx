import { useTranslation } from 'react-i18next';

import { Input } from '../components/ui/input';
import { Textarea } from '../components/ui/textarea';
import {
  effectiveStates,
  libraryCategories,
  libraryTextFields,
  type LibraryMetadata,
} from './libraryTypes';

export function readLibraryMetadata(data: FormData) {
  const metadata: Record<string, unknown> = {};
  for (const key of [
    ...libraryTextFields,
    'title',
    'category',
    'effective_state',
  ]) {
    const value = String(data.get(key) ?? '').trim();
    if (value) metadata[key] = value;
  }
  const pages = String(data.get('pages') ?? '');
  if (pages) metadata.pages = Number(pages);
  const keywords = String(data.get('keywords') ?? '')
    .split(',')
    .map((word) => word.trim())
    .filter(Boolean);
  if (keywords.length) metadata.keywords = keywords;
  return metadata;
}

export function LibraryMetadataFields({ draft }: { draft: LibraryMetadata }) {
  const { t } = useTranslation();
  return (
    <>
      <Input
        name="title"
        label={t('universityLibrary.fields.title')}
        defaultValue={draft.title}
        maxLength={250}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5 text-sm">
          {t('universityLibrary.fields.category')}
          <select
            name="category"
            defaultValue={draft.category ?? ''}
            className="border-input bg-background h-10 rounded-lg border px-3"
          >
            <option value="" />
            {libraryCategories.map((category) => (
              <option key={category} value={category}>
                {t(`universityLibrary.categories.${category}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          {t('universityLibrary.fields.effective_state')}
          <select
            name="effective_state"
            defaultValue={draft.effective_state ?? ''}
            className="border-input bg-background h-10 rounded-lg border px-3"
          >
            <option value="" />
            {effectiveStates.map((state) => (
              <option key={state} value={state}>
                {t(`universityLibrary.effectiveStates.${state}`)}
              </option>
            ))}
          </select>
        </label>
        {libraryTextFields
          .filter((key) => key !== 'description')
          .map((key) => (
            <Input
              key={key}
              name={key}
              label={t(`universityLibrary.fields.${key}`)}
              defaultValue={draft[key] ?? ''}
              type={key.endsWith('_on') ? 'date' : 'text'}
              maxLength={key === 'issuer' ? 200 : 100}
            />
          ))}
        <Input
          name="pages"
          type="number"
          min={1}
          max={100000}
          label={t('universityLibrary.fields.pages')}
          defaultValue={draft.pages}
        />
      </div>
      <Input
        name="keywords"
        label={t('universityLibrary.fields.keywords')}
        defaultValue={draft.keywords?.join(', ')}
        placeholder={t('universityLibrary.keywordHint')}
      />
      <label className="flex flex-col gap-1.5 text-sm">
        {t('universityLibrary.fields.description')}
        <Textarea
          name="description"
          defaultValue={draft.description}
          maxLength={2000}
          rows={3}
        />
      </label>
    </>
  );
}
