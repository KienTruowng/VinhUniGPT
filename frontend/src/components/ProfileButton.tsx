import { KeyRound, LogOut } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import userService from '../api/services/userService';
import useTokenAuth from '../hooks/useTokenAuth';
import LocalPasswordDialog from './LocalPasswordDialog';
import { Avatar } from './ui/avatar';
import { Button } from './ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';

/**
 * Account menu for OIDC and local identities.
 */
export default function ProfileButton({
  size = 'sm',
}: {
  /** Trigger avatar: `sm` (32px) in the desktop corner, `xs` (28px) in the mobile bar. */
  size?: 'xs' | 'sm';
} = {}) {
  const { t } = useTranslation();
  const { authType, userName, userEmail, userPicture, logout, token } =
    useTokenAuth();
  const [changingPassword, setChangingPassword] = useState(false);
  const [logoutError, setLogoutError] = useState(false);
  const [profile, setProfile] = useState<{
    token: string;
    universityRole: 'student' | 'staff' | 'admin' | null;
  }>();
  const [loadingRole, setLoadingRole] = useState(false);

  const loadRole = async () => {
    if (authType !== 'local' || !token) return;
    setLoadingRole(true);
    try {
      const response = await userService.getMe(token);
      if (!response.ok) throw new Error('profile_unavailable');
      const { university_role: role } = await response.json();
      setProfile({
        token,
        universityRole:
          role === 'student' || role === 'staff' || role === 'admin'
            ? role
            : null,
      });
    } catch {
      setProfile({ token, universityRole: null });
    } finally {
      setLoadingRole(false);
    }
  };

  if (
    (authType !== 'oidc' && authType !== 'local') ||
    (!userName && !userEmail)
  )
    return null;

  const initial = (userName || userEmail || '?').charAt(0).toUpperCase();
  // `sm` is size-8/text-sm, `lg` is size-10/text-base; the size variant
  // also brings the flex centring and the overflow-hidden that clips both the
  // photo and the initials to the circle.
  const renderAvatar = (avatarSize: 'xs' | 'sm' | 'lg') =>
    userPicture ? (
      <Avatar
        size={avatarSize}
        shape="circle"
        src={userPicture}
        alt={userName || userEmail || t('components.profile.avatarAlt')}
        imgClassName="size-full object-cover"
      />
    ) : (
      <Avatar size={avatarSize} shape="circle" variant="primary">
        {initial}
      </Avatar>
    );

  return (
    <>
      <DropdownMenu
        onOpenChange={(open) => {
          if (open) void loadRole();
        }}
      >
        <DropdownMenuTrigger asChild>
          {/* inline + pill: the avatar sets the size and the Button brings
            only the round focus ring; ghost's hover fill sits under it. */}
          <Button
            type="button"
            variant="ghost"
            size="inline"
            shape="pill"
            aria-label={t('auth.account')}
          >
            {renderAvatar(size)}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" sideOffset={8} className="w-64">
          <DropdownMenuLabel>
            <div className="flex items-center gap-3">
              {renderAvatar('lg')}
              <span className="flex min-w-0 flex-col">
                {userName && (
                  <span
                    className="text-foreground truncate text-sm font-medium"
                    title={userName}
                  >
                    {userName}
                  </span>
                )}
                {userEmail && (
                  <span
                    className="text-muted-foreground truncate text-xs font-normal"
                    title={userEmail}
                  >
                    {userEmail}
                  </span>
                )}
                {authType === 'local' && (
                  <span className="text-muted-foreground text-xs font-normal">
                    {loadingRole
                      ? t('auth.local.loadingRole')
                      : profile?.token === token && profile.universityRole
                        ? t(`admin.university.role.${profile.universityRole}`)
                        : t('auth.local.roleUnavailable')}
                  </span>
                )}
              </span>
            </div>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          {authType === 'local' && (
            <DropdownMenuItem onSelect={() => setChangingPassword(true)}>
              <KeyRound aria-hidden />
              {t('auth.local.changePassword')}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onSelect={(event) => {
              if (authType === 'local') event.preventDefault();
              void Promise.resolve(logout()).catch(() => setLogoutError(true));
            }}
            data-testid={
              authType === 'local' ? 'local-signout' : 'oidc-signout'
            }
          >
            <LogOut aria-hidden />
            {t('auth.signOut')}
          </DropdownMenuItem>
          {logoutError && (
            <p role="alert" className="text-destructive px-2 py-1 text-sm">
              {t('auth.local.unavailable')}
            </p>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {authType === 'local' && changingPassword && (
        <LocalPasswordDialog
          open={changingPassword}
          onOpenChange={setChangingPassword}
          token={token}
        />
      )}
    </>
  );
}
