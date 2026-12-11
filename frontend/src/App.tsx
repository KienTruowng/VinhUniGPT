import { envVar } from '@/env';
import './locale/i18n';

import { lazy, Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSelector } from 'react-redux';
import { Outlet, Route, Routes, useLocation } from 'react-router-dom';

import { cn } from '@/lib/utils';

import SharedAgentGate from './agents/SharedAgentGate';
import { selectWorkflowPreviewOpen } from './agents/workflow/workflowPreviewSlice';
import VinhUniMark from './assets/vinhuni-mark.svg?react';
import ActionButtons from './components/ActionButtons';
import AdminRoute from './components/AdminRoute';
import ErrorBoundary from './components/ErrorBoundary';
import LocalSignIn from './components/LocalSignIn';
import { LoadingState } from '@/components/ui/loading-state';
import { Button } from './components/ui/button';
import { Card } from './components/ui/card';
import { ToastViewport } from './components/ui/toast';
import {
  createToastAvoidRegistry,
  ToastAvoidContext,
} from './components/ui/toast-layout';
import UploadToast from './components/UploadToast';
import Conversation from './conversation/Conversation';
import { SharedConversation } from './conversation/SharedConversation';
import { EventStreamProvider } from './events/EventStreamProvider';
import { MOBILE_QUERY, useDarkTheme, useMediaQuery } from './hooks';
import useDataInitializer from './hooks/useDataInitializer';
import useTokenAuth from './hooks/useTokenAuth';
import ConnectorCallback from './connectors/ConnectorCallback';
import ApprovalPage from './monitors/ApprovalPage';
import Navigation from './Navigation';
import { outletBoundaryKey } from './navigation/outletBoundaryKey';
import { getSectionForPath } from './navigation/sections';
import { SidebarLevelProvider } from './navigation/SidebarLevelProvider';
import PageNotFound from './PageNotFound';
import useWorkspaceLanding from './workspace/useWorkspaceLanding';
import { selectWorkspaceId } from './workspace/workspaceSlice';

// Dev-only style guide (see frontend/DESIGN.md). The DEV guard around the
// import lets the bundler drop the chunk from production builds entirely.
const DesignSystem = import.meta.env.DEV
  ? lazy(() => import('./design/DesignSystem'))
  : null;
import Notification from './components/Notification';
import WaitingToast from './notifications/WaitingToast';
import TeamNotificationToast from './notifications/TeamNotificationToast';
import ActionToast from './notifications/ActionToast';
import ConnectionHealthToast from './notifications/ConnectionHealthToast';
import { selectInAppNotifications } from './notifications/notificationsSlice';
import BackgroundNotifications from './backgroundJobs/BackgroundNotifications';

const AcademicPlanner = lazy(() => import('./academic/AcademicPlanner'));
const Activity = lazy(() => import('./activity'));
const Admin = lazy(() => import('./admin'));
const Agents = lazy(() => import('./agents'));
const Setting = lazy(() => import('./settings'));
const Teams = lazy(() => import('./settings/Teams'));

function AuthWrapper({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation();
  const {
    authType,
    isAuthLoading,
    authUnavailable,
    oidcFailed,
    oidcErrorCode,
    oidcProviderName,
    retryOidcLogin,
    token,
    handleTokenSubmit,
  } = useTokenAuth();
  const localSignInRequired = authType === 'local' && !token;
  useDataInitializer(
    isAuthLoading || authUnavailable || localSignInRequired,
    authType,
  );
  if (oidcFailed) {
    const message =
      oidcErrorCode === 'not_authorized'
        ? t('auth.notAuthorized')
        : oidcErrorCode === 'account_disabled'
          ? t('auth.accountDisabled')
          : t('auth.signInToContinue');
    return (
      <main className="auth-brand-surface flex h-dvh items-center justify-center overflow-auto p-4">
        <Card variant="outline" padding="lg" className="w-full max-w-md">
          <div className="flex flex-col items-center gap-4 py-4 text-center">
            <VinhUniMark className="text-primary size-14" aria-hidden />
            <div>
              <p className="text-link mb-2 text-sm font-semibold">
                {t('brand.university')}
              </p>
              <h1 className="text-foreground text-3xl font-bold">
                {t('brand.name')}
              </h1>
            </div>
            <p className="text-muted-foreground text-sm leading-relaxed">
              {message}
            </p>
            <Button
              type="button"
              onClick={retryOidcLogin}
              shape="pill"
              className="mt-1 w-full"
              data-testid="oidc-signin"
            >
              {t('auth.signInWith', { provider: oidcProviderName || 'SSO' })}
            </Button>
          </div>
        </Card>
      </main>
    );
  }
  if (isAuthLoading) {
    return <LoadingState fill="screen" />;
  }
  if (authUnavailable) {
    return (
      <main className="auth-brand-surface flex h-dvh items-center justify-center p-4">
        <Card
          variant="outline"
          padding="lg"
          className="flex max-w-md flex-col gap-4"
        >
          <p role="alert" className="text-sm">
            {t('auth.local.unavailable')}
          </p>
          <Button onClick={() => window.location.reload()}>
            {t('admin.university.retry')}
          </Button>
        </Card>
      </main>
    );
  }
  if (localSignInRequired) {
    return <LocalSignIn onSignIn={handleTokenSubmit} />;
  }
  return <EventStreamProvider>{children}</EventStreamProvider>;
}

function MainLayout() {
  const { isMobile } = useMediaQuery();
  const [navOpen, setNavOpen] = useState(
    () => !window.matchMedia(MOBILE_QUERY).matches,
  );
  const location = useLocation();
  // Settings and admin pages keep the profile menu but drop the chat actions:
  // the conversation now survives the trip, so "share" would target a chat
  // that isn't on screen.
  const inSection = Boolean(getSectionForPath(location.pathname));
  // The workflow Preview drawer occupies the right edge; move the toast
  // stack to the bottom-left while it's open so it stays visible without
  // covering the drawer's attach/send controls.
  const previewOpen = useSelector(selectWorkflowPreviewOpen);
  const inAppNotifications = useSelector(selectInAppNotifications);
  // The composers the toast stack keeps clear of (see useAvoidToasts).
  const [toastAvoid] = useState(createToastAvoidRegistry);
  // A switch remounts the page, so every page loads its lists again from the
  // new workspace; the sidebar stays mounted and follows the id itself.
  const workspaceId = useSelector(selectWorkspaceId);
  useWorkspaceLanding();

  return (
    <SidebarLevelProvider>
      <ToastAvoidContext.Provider value={toastAvoid}>
        <div className="bg-background relative h-dvh overflow-hidden">
          <Navigation navOpen={navOpen} setNavOpen={setNavOpen} />
          <ActionButtons showShare={!inSection} />
          <div
            className={cn(
              'h-[calc(100dvh-56px)] overflow-auto transition-[margin] duration-300 ease-in-out lg:h-dvh',
              !isMobile ? (navOpen ? 'lg:ml-72' : 'lg:ml-14') : 'ml-0 lg:ml-16',
            )}
          >
            {/* Contain route render crashes so navigation stays usable;
            any navigation clears a crash, and leaving a page remounts it. */}
            <ErrorBoundary
              key={outletBoundaryKey(location.pathname)}
              resetKey={location.pathname}
            >
              <Suspense fallback={<LoadingState fill="screen" />}>
                <Outlet key={workspaceId} />
              </Suspense>
            </ErrorBoundary>
          </div>
          {/* The one toast stack (and live region) for the app. Each toast
          renders only its cards, top to bottom: team notifications, what
          waits for the person (requests, approvals, questions), uploads,
          action results. It rises above a composer it would cover. */}
          <ToastViewport
            className={cn(previewOpen && 'right-auto left-2')}
            onMouseDown={(e) => e.stopPropagation()}
          >
            {inAppNotifications && <TeamNotificationToast />}
            <BackgroundNotifications />
            {inAppNotifications && <ConnectionHealthToast />}
            {inAppNotifications && <WaitingToast />}
            <UploadToast />
            <ActionToast />
          </ToastViewport>
        </div>
      </ToastAvoidContext.Provider>
    </SidebarLevelProvider>
  );
}
export default function App() {
  const [, , componentMounted] = useDarkTheme();
  const location = useLocation();
  const [showNotification, setShowNotification] = useState<boolean>(() => {
    const saved = localStorage.getItem('showNotification');
    return saved ? JSON.parse(saved) : true;
  });
  const notificationText = envVar('VITE_NOTIFICATION_TEXT');
  const notificationLink = envVar('VITE_NOTIFICATION_LINK');
  // Hide the changelog banner on public share routes — those pages are
  // embedded / shared externally and shouldn't carry product chrome — and in
  // the connector sign-in pop-up.
  const isPublicShareRoute =
    location.pathname.startsWith('/share/') ||
    location.pathname.startsWith('/shared/') ||
    location.pathname.startsWith('/approve/') ||
    location.pathname.startsWith('/connectors/callback');
  if (!componentMounted) {
    return <div />;
  }
  return (
    <div className="relative h-full overflow-hidden">
      {notificationLink &&
        notificationText &&
        showNotification &&
        !isPublicShareRoute && (
          <Notification
            notificationText={notificationText}
            notificationLink={notificationLink}
            handleCloseNotification={() => {
              setShowNotification(false);
              localStorage.setItem('showNotification', 'false');
            }}
          />
        )}
      <Routes>
        <Route
          element={
            <AuthWrapper>
              <MainLayout />
            </AuthWrapper>
          }
        >
          <Route index element={<Conversation />} />
          {/* One dynamic route (accepting "new" or a UUID) so the
              /c/new → /c/<id> replace doesn't remount Conversation. */}
          <Route path="/c/:conversationId" element={<Conversation />} />
          <Route
            path="/agents/:agentId/c/:conversationId"
            element={<Conversation />}
          />
          <Route path="/activity/*" element={<Activity />} />
          <Route path="/academic" element={<AcademicPlanner />} />
          <Route path="/settings/*" element={<Setting />} />
          <Route path="/teams/*" element={<Teams />} />
          <Route path="/agents/*" element={<Agents />} />
          <Route
            path="/admin/*"
            element={
              <AdminRoute>
                <Admin />
              </AdminRoute>
            }
          />
        </Route>
        <Route path="/share/:identifier" element={<SharedConversation />} />
        <Route path="/shared/agent/:agentId" element={<SharedAgentGate />} />
        {/* Where connector OAuth sign-ins return; finished with the user's login. */}
        <Route
          path="/connectors/callback"
          element={
            <AuthWrapper>
              <ConnectorCallback />
            </AuthWrapper>
          }
        />
        {/* Public: a human approval link (the token is the credential). */}
        <Route path="/approve/:token" element={<ApprovalPage />} />
        {DesignSystem && (
          <Route
            path="/design"
            element={
              <Suspense fallback={null}>
                <DesignSystem />
              </Suspense>
            }
          />
        )}
        <Route path="/*" element={<PageNotFound />} />
      </Routes>
    </div>
  );
}
