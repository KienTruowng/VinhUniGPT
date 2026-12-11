import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';

import VinhUniMark from '../assets/vinhuni-mark.svg?react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Modal } from '../components/ui/modal';
import { ActiveState } from '../models/misc';

type JWTModalProps = {
  modalState: ActiveState;
  handleTokenSubmit: (enteredToken: string) => void;
};

export default function JWTModal({
  modalState,
  handleTokenSubmit,
}: JWTModalProps) {
  const { t } = useTranslation();
  const [jwtToken, setJwtToken] = useState<string>('');
  const formId = useId();

  return (
    <Modal
      open={modalState === 'ACTIVE'}
      onOpenChange={() => {
        /* uncloseable by design; P1.7 revisits */
      }}
      isPerformingTask={true}
      size="sm"
      leading={
        <VinhUniMark className="text-primary size-10 shrink-0" aria-hidden />
      }
      title={t('modals.jwt.title')}
      description={t('auth.signInToContinue')}
      footer={
        <Button
          type="submit"
          form={formId}
          size="lg"
          shape="pill"
          disabled={jwtToken.length === 0}
          data-testid="jwt-token-submit"
        >
          {t('modals.jwt.save')}
        </Button>
      }
    >
      <form
        id={formId}
        data-testid="jwt-modal"
        onSubmit={(event) => {
          event.preventDefault();
          if (jwtToken.length > 0) handleTokenSubmit(jwtToken);
        }}
      >
        <Input
          name="JWT Token"
          label={t('modals.jwt.label')}
          type="password"
          value={jwtToken}
          onChange={(e) => setJwtToken(e.target.value)}
          data-testid="jwt-token-input"
        />
      </form>
    </Modal>
  );
}
