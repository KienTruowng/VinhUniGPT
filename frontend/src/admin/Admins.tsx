import { adminText } from './adminText';
import { useEffect, useState } from 'react';
import { useSelector } from 'react-redux';

import adminService from '../api/services/adminService';
import { Badge } from '../components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui/table';
import { selectToken } from '../preferences/preferenceSlice';
import { LoadingState } from '@/components/ui/loading-state';
import { EmptyState } from '../components/ui/empty-state';
import { LoadError, UserIdentity, fmtDate } from './AdminUI';

type Admin = {
  user_id: string;
  email?: string | null;
  granted_at?: string;
  sources?: string[];
};

export default function Admins() {
  const token = useSelector(selectToken);
  const [admins, setAdmins] = useState<Admin[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setFailed(false);
    adminService
      .getAdmins(token)
      .then((res) => res.json())
      .then((json) => {
        if (!cancelled) {
          setAdmins(json.admins ?? []);
          setFailed(!json.success);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setFailed(true);
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token, reloadKey]);

  if (loading) return <LoadingState fill="block" />;
  if (failed)
    return (
      <LoadError
        message={adminText('failed_to_load_admins')}
        onRetry={() => setReloadKey((k) => k + 1)}
      />
    );

  return (
    <div>
      <p className="text-muted-foreground mb-4 text-sm">
        {adminText('admin_access_is_the_deployment_super')}
      </p>
      {admins.length === 0 ? (
        <EmptyState
          size="sm"
          illustration="none"
          title={adminText('no_admins')}
        />
      ) : (
        <TableContainer>
          <Table>
            <TableHead>
              <TableRow>
                <TableHeader>{adminText('user')}</TableHeader>
                <TableHeader>{adminText('sources')}</TableHeader>
                <TableHeader>{adminText('granted')}</TableHeader>
              </TableRow>
            </TableHead>
            <TableBody>
              {admins.map((a) => (
                <TableRow key={a.user_id}>
                  <TableCell>
                    <UserIdentity userId={a.user_id} email={a.email} />
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {(a.sources ?? []).map((s) => (
                        <Badge key={s} variant="neutral">
                          {s}
                        </Badge>
                      ))}
                    </div>
                  </TableCell>
                  <TableCell className="text-muted-foreground whitespace-nowrap">
                    {fmtDate(a.granted_at)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </div>
  );
}
