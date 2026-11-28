import { Link, createFileRoute } from '@tanstack/react-router';
import { useFormatter, useTranslations } from 'use-intl';
import { Badge } from '#/components/ui/badge';
import { Button } from '#/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#/components/ui/table';
import { listStaff } from '#/server/staff.functions';

export const Route = createFileRoute('/_app/_authed/staff/')({
  loader: () => listStaff(),
  component: StaffList,
});

function StaffList() {
  const members = Route.useLoaderData();
  const { me } = Route.useRouteContext();
  const t = useTranslations('staff');
  const roles = useTranslations('roles');
  const statuses = useTranslations('statuses');
  const format = useFormatter();

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        {me.permissions.includes('staff:manage') && (
          <Button asChild>
            <Link to="/staff/new">{t('add')}</Link>
          </Button>
        )}
      </div>
      {members.length === 0 ? (
        <p className="text-muted-foreground">{t('empty')}</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('columns.name')}</TableHead>
              <TableHead>{t('columns.email')}</TableHead>
              <TableHead>{t('columns.role')}</TableHead>
              <TableHead>{t('columns.status')}</TableHead>
              <TableHead>{t('columns.locations')}</TableHead>
              <TableHead>{t('columns.lastSignIn')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {members.map((member) => (
              <TableRow key={member.id}>
                <TableCell className="font-medium">
                  <Link
                    to="/staff/$id"
                    params={{ id: member.id }}
                    className="underline-offset-4 hover:underline"
                  >
                    {member.name}
                  </Link>
                </TableCell>
                <TableCell>{member.email}</TableCell>
                <TableCell>{roles(member.role)}</TableCell>
                <TableCell>
                  <Badge
                    variant={
                      member.status === 'active' ? 'secondary' : 'outline'
                    }
                  >
                    {statuses(member.status)}
                  </Badge>
                </TableCell>
                <TableCell>
                  {member.role === 'owner' || member.role === 'admin'
                    ? t('locationsAll')
                    : t('locationsCount', { count: member.locationIds.length })}
                </TableCell>
                <TableCell>
                  {member.lastLoginAt
                    ? format.dateTime(new Date(member.lastLoginAt), {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })
                    : t('neverSignedIn')}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
