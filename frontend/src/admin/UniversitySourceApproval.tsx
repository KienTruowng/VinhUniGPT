import { useState } from 'react';

import apiClient from '@/api/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

type Review = {
  source_id: string;
  version: string | null;
  approval: {
    status?: string;
    version?: string;
    approved_at?: string;
    automatic?: boolean;
  };
};

const path = '/api/vinhgpt/admin/llm/sources/';
const validId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export default function UniversitySourceApproval({ token }: { token: string }) {
  const [source, setSource] = useState('');
  const [review, setReview] = useState<Review>();
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState(false);

  async function load(approved?: boolean) {
    const id = source.trim();
    setPending(true);
    setNotice('');
    try {
      if (approved !== undefined) {
        const change = await apiClient.put(
          path + id,
          { approved, version: review?.version },
          token,
        );
        if (!change.ok) throw new Error('approval_changed');
      }
      const response = await apiClient.get(path + id, token);
      if (!response.ok) throw new Error('approval_failed');
      setReview(await response.json());
    } catch {
      setReview(undefined);
      setNotice(
        'The source or its approval could not be loaded. Check the source and review its current version.',
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <fieldset className="grid gap-2 rounded-lg border p-3">
      <legend>Gemini approval for a public document</legend>
      <p className="text-muted-foreground text-sm">
        Verified official publication versions are enabled automatically. Other
        public sources can be reviewed here.
      </p>
      <label className="grid gap-1 text-sm">
        Library source ID
        <Input
          value={source}
          disabled={pending}
          onChange={(event) => {
            setSource(event.target.value);
            setReview(undefined);
            setNotice('');
          }}
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={pending || !validId.test(source.trim())}
          onClick={() => void load()}
        >
          Review version
        </Button>
        {review?.version && (
          <Button
            type="button"
            disabled={
              pending ||
              (review.approval.status === 'approved' &&
                review.approval.version === review.version)
            }
            onClick={() => void load(true)}
          >
            Approve this version
          </Button>
        )}
        {review?.approval.status === 'approved' && (
          <Button
            type="button"
            variant="destructive-outline"
            disabled={pending}
            onClick={() => void load(false)}
          >
            Revoke approval
          </Button>
        )}
      </div>
      {review && (
        <p
          role="status"
          className="text-muted-foreground text-sm wrap-anywhere"
        >
          {review.version
            ? `Version ${review.version}. `
            : 'A public index for this source is unavailable. '}
          {review.approval.status === 'approved' &&
          review.approval.version !== review.version
            ? 'Approval expired after a change to the document.'
            : review.approval.automatic
              ? 'Verified official publication. Enabled automatically.'
              : `Approval ${review.approval.status ?? 'pending'}.`}
        </p>
      )}
      {notice && <p role="alert">{notice}</p>}
    </fieldset>
  );
}
