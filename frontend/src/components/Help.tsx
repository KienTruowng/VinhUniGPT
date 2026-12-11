import { BookOpen, FileText, Info, Settings, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { useSelector } from 'react-redux';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { selectIsAdmin } from '../preferences/preferenceSlice';
import { Button } from './ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
import { Modal } from './ui/modal';

const Help = ({ onNavigate }: { onNavigate: () => void }) => {
  const { t } = useTranslation();
  const isAdmin = useSelector(selectIsAdmin);
  const [guideOpen, setGuideOpen] = useState(false);

  return (
    <div className="inline-block text-sm">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="sidebar-item"
            className="mx-4 my-auto w-full"
          >
            <Info className="text-muted-foreground size-5 shrink-0" />
            {t('help')}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" className="w-48">
          {isAdmin && (
            <DropdownMenuItem asChild>
              <Link to="/admin" onClick={onNavigate}>
                <ShieldCheck />
                {t('admin.label', 'Admin')}
              </Link>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => setGuideOpen(true)}>
            <FileText />
            {t('brand.guide.title')}
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link to="/settings/knowledge" onClick={onNavigate}>
              <BookOpen />
              {t('settings.sources.label')}
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link to="/settings/general" onClick={onNavigate}>
              <Settings />
              {t('settings.general.label')}
            </Link>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Modal
        open={guideOpen}
        onOpenChange={setGuideOpen}
        title={t('brand.guide.title')}
        footer={
          <Button
            asChild
            shape="pill"
            onClick={() => {
              setGuideOpen(false);
              onNavigate();
            }}
          >
            <Link to="/settings/knowledge">{t('settings.sources.label')}</Link>
          </Button>
        }
      >
        <ol className="text-foreground list-decimal space-y-3 pl-5 text-sm leading-relaxed">
          <li>{t('brand.guide.sources')}</li>
          <li>{t('brand.guide.ask')}</li>
          <li>{t('brand.guide.verify')}</li>
        </ol>
      </Modal>
    </div>
  );
};

export default Help;
