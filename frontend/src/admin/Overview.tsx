import { adminText } from './adminText';
import { useEffect, useState } from 'react';
import { useSelector } from 'react-redux';
import { Link } from 'react-router-dom';

import adminService from '../api/services/adminService';
import {
  selectToken,
  selectUniversityRole,
} from '../preferences/preferenceSlice';
import { Button } from '@/components/ui/button';
import { LoadingState } from '@/components/ui/loading-state';
import StatCard from '@/components/StatCard';
import { LoadError, fmtNumber } from './AdminUI';
import { decodeJwtPayload } from '../utils/jwtUtils';
import UniversityOverview from './UniversityOverview';
import UniversityLLMSettings from './UniversityLLMSettings';

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    // The shell puts the first group 32px under the title.
    <div className="mt-8 first:mt-0">
      <p className="text-muted-foreground mb-3 text-sm font-medium">{title}</p>
      {children}
    </div>
  );
}

export default function Overview() {
  const token = useSelector(selectToken);
  const universityRole = useSelector(selectUniversityRole);
  if (token && decodeJwtPayload(token)?.aud === 'vinhgpt-local') {
    return <UniversityOverview token={token} />;
  }
  if (token && universityRole === 'admin') {
    return (
      <>
        <UniversityLLMSettings token={token} />
        <PlatformOverview token={token} />
      </>
    );
  }
  return <PlatformOverview token={token} />;
}

function PlatformOverview({ token }: { token: string | null }) {
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    adminService
      .getOverview(token)
      .then((res) => res.json())
      .then((json) => {
        if (!cancelled) {
          setData(json);
          setLoading(false);
        }
      })
      .catch(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [token, reloadKey]);

  if (loading) return <LoadingState fill="block" />;
  if (!data?.success)
    return (
      <LoadError
        message={adminText('failed_to_load_overview')}
        onRetry={() => setReloadKey((k) => k + 1)}
      />
    );

  const users = data.users ?? {};
  const failed = data.failed_logins_7d ?? 0;

  return (
    <div>
      <Section title={adminText('users')}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            label={adminText('total_users')}
            value={fmtNumber(users.total)}
            sub={`${fmtNumber(users.active)} active · ${fmtNumber(users.inactive)} inactive`}
          />
          <StatCard
            label={adminText('admins')}
            value={fmtNumber(data.admins)}
          />
          <StatCard
            label={adminText('new_users_7d')}
            value={fmtNumber(data.new_users_7d)}
          />
          <StatCard
            label={adminText('active_users_30d')}
            value={fmtNumber(data.active_users_30d)}
          />
        </div>
      </Section>

      <Section title={adminText('activity')}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            label={adminText('agents')}
            value={fmtNumber(data.agents)}
          />
          <StatCard
            label={adminText('sources')}
            value={fmtNumber(data.sources)}
          />
          <StatCard
            label={adminText('conversations')}
            value={fmtNumber(data.conversations)}
          />
          <StatCard
            label={adminText('tokens_30d')}
            value={fmtNumber(data.tokens_30d)}
          />
        </div>
      </Section>

      <Section title={adminText('security_access')}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            label={adminText('failed_logins_7d')}
            value={fmtNumber(failed)}
            tone={failed > 0 ? 'destructive' : 'default'}
            valueTone={failed > 0 ? 'destructive' : undefined}
            sub={
              failed > 0 ? (
                <Button
                  variant="link"
                  size="inline"
                  asChild
                  // eslint-disable-next-line shadcn/no-restyle -- keeps the tile's destructive tone at hint size
                  className="text-destructive text-xs font-normal"
                >
                  <Link to="/admin/audit?event=oidc_login_denied">
                    {adminText('view_in_audit')}
                  </Link>
                </Button>
              ) : (
                adminText('no_denied_logins')
              )
            }
          />
        </div>
      </Section>
    </div>
  );
}
