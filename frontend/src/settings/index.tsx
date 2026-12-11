import { useTranslation } from 'react-i18next';
import { useDispatch, useSelector } from 'react-redux';
import {
  Navigate,
  Route,
  Routes,
  useLocation,
  useMatch,
} from 'react-router-dom';

import { ACTIVITY_MONITORS_PATH } from '../activity/paths';
import userService from '../api/services/userService';
import { isSourceBusy } from '../components/chunkUtils';
import { LoadingState } from '../components/ui/loading-state';
import { syncForgotten } from '../connectors/connectorsSlice';
import { useMediaQuery } from '../hooks';
import { Doc } from '../models/misc';
import SectionIndexPage from '../navigation/SectionIndexPage';
import SectionShell from '../navigation/SectionShell';
import { SETTINGS_SECTION } from '../navigation/sections';
import {
  selectPaginatedDocuments,
  selectChatToolsEnabled,
  selectSourceDocs,
  selectToken,
  selectRolesResolved,
  selectUniversityRole,
  setPaginatedDocuments,
  setSourceDocs,
} from '../preferences/preferenceSlice';
import { selectCurrentWorkspace } from '../workspace/workspaceSlice';
import AccountAnalytics from './AccountAnalytics';
import AccountInsights from './AccountInsights';
import CampusSettings, {
  isCampusSettingsPath,
  secondaryCampusPages,
} from './CampusSettings';
import Connectors from './Connectors';
import CustomModels from './CustomModels';
import General from './General';
import Logs from './Logs';
import PersonalAccessTokens from './PersonalAccessTokens';
import Prompts from './Prompts';
import Sources from './Sources';
import Tools from './Tools';
import UniversityLibrary from './UniversityLibrary';

/**
 * Settings shell. The section's destinations live in the sidebar
 * (see `navigation/SectionNav`), so this only renders the active page and
 * its title — except below `lg`, where the sidebar is an overlay and
 * `/settings` shows the destination list as page content instead.
 */
export default function Settings() {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const location = useLocation();
  const { isMobile } = useMediaQuery();
  const role = useSelector(selectUniversityRole);
  const rolesResolved = useSelector(selectRolesResolved);
  const workspace = useSelector(selectCurrentWorkspace);
  const campus = Boolean(role) && workspace.kind === 'personal';
  const campusPath = isCampusSettingsPath(location.pathname);

  const showIndex =
    !campus && isMobile && location.pathname === SETTINGS_SECTION.rootPath;
  // Prompts draws its own shell: an open prompt docks the drafter's drawer
  // beside the page, as the agent form does.
  const onPrompts = useMatch(`${SETTINGS_SECTION.rootPath}/prompts`);

  const token = useSelector(selectToken);
  const toolsEnabled = useSelector(selectChatToolsEnabled);
  const documents = useSelector(selectSourceDocs);
  const paginatedDocuments = useSelector(selectPaginatedDocuments);

  /**
   * Deletes a source and drops it from both lists by id. Returned to Sources'
   * ConfirmationModal: a refused or failed delete (403 for a role without
   * `delete`) rejects with the message the dialog shows, and leaves the
   * lists alone.
   */
  const handleDeleteClick = async (_index: number, doc: Doc) => {
    const withoutDoc = (list: Doc[]) => list.filter((d) => d.id !== doc.id);
    let response: Response;
    try {
      response = await userService.deletePath(doc.id ?? '', token);
    } catch (error) {
      console.error(error);
      throw new Error(t('settings.sources.errors.delete'), { cause: error });
    }
    if (!response.ok) {
      // A page change or a sync holding the source: it can be tried again.
      if (await isSourceBusy(response))
        throw new Error(t('settings.sources.chunkErrors.busy'));
      throw new Error(
        response.status === 403
          ? t('settings.sources.errors.forbidden')
          : t('settings.sources.errors.delete'),
      );
    }
    if (paginatedDocuments) {
      dispatch(setPaginatedDocuments(withoutDoc(paginatedDocuments)));
    }
    if (documents) dispatch(setSourceDocs(withoutDoc(documents)));
    // A sync started for it this session no longer shows as indexing.
    if (doc.id) dispatch(syncForgotten([doc.id]));
  };

  if (token && !rolesResolved && campusPath) {
    return <LoadingState fill="screen" />;
  }

  if (showIndex) {
    return (
      <SectionShell header={false}>
        <SectionIndexPage section={SETTINGS_SECTION} />
      </SectionShell>
    );
  }

  if (onPrompts) return <Prompts />;

  if (location.pathname === '/settings/library') {
    return (
      <SectionShell title={t('universityLibrary.title')}>
        <UniversityLibrary />
      </SectionShell>
    );
  }

  return (
    <SectionShell
      width={campus ? 'wide' : 'default'}
      title={campus && campusPath ? t('settings.label') : undefined}
    >
      <Routes>
        <Route
          index
          element={campus ? <CampusSettings page="general" /> : <General />}
        />
        <Route
          path="general"
          element={campus ? <CampusSettings page="general" /> : <General />}
        />
        {campus &&
          secondaryCampusPages.map((page) => (
            <Route
              key={page}
              path={page}
              element={<CampusSettings page={page} />}
            />
          ))}
        {/* Sources are called Knowledge now; old links keep working. */}
        <Route path="sources" element={<SourcesRedirect />} />
        <Route
          path="knowledge"
          element={
            <Sources
              paginatedDocuments={paginatedDocuments}
              handleDeleteDocument={handleDeleteClick}
            />
          }
        />
        <Route path="analytics" element={<AccountAnalytics />} />
        <Route path="insights" element={<AccountInsights />} />
        <Route path="logs" element={<Logs />} />
        {/* Monitors moved to Activity; old links keep working. */}
        <Route
          path="monitors"
          element={<Navigate to={ACTIVITY_MONITORS_PATH} replace />}
        />
        <Route path="connectors" element={<Connectors />} />
        <Route
          path="tools"
          element={
            toolsEnabled ? <Tools /> : <Navigate to="/settings" replace />
          }
        />
        <Route
          path="devices"
          element={<Navigate to="/settings/tools" replace />}
        />
        <Route path="custom-models" element={<CustomModels />} />
        <Route path="access-tokens" element={<PersonalAccessTokens />} />
        <Route path="*" element={<Navigate to="/settings" replace />} />
      </Routes>
    </SectionShell>
  );
}

/** `/settings/sources` from before the rename, query string kept. */
function SourcesRedirect() {
  const { search, hash } = useLocation();
  return (
    <Navigate to={{ pathname: '/settings/knowledge', search, hash }} replace />
  );
}
