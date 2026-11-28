import { Link, createFileRoute, useNavigate } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';
import { z } from 'zod';
import { Badge } from '#/components/ui/badge';
import { Button } from '#/components/ui/button';
import { Label } from '#/components/ui/label';
import { Switch } from '#/components/ui/switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '#/components/ui/table';
import { listLocations } from '#/server/locations.functions';

const searchSchema = z.object({
  archived: z.boolean().optional().catch(undefined),
});

export const Route = createFileRoute('/_app/_authed/locations/')({
  validateSearch: searchSchema,
  loaderDeps: ({ search }) => ({ archived: search.archived === true }),
  loader: ({ deps }) =>
    listLocations({ data: { includeArchived: deps.archived } }),
  component: LocationList,
});

function LocationList() {
  const locations = Route.useLoaderData();
  const { archived } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const t = useTranslations('locations');
  const kinds = useTranslations('locations.kinds');
  const statuses = useTranslations('locations.statuses');

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <Button asChild>
          <Link to="/locations/new">{t('add')}</Link>
        </Button>
      </div>
      <div className="flex items-center gap-2">
        <Switch
          id="show-archived"
          checked={archived === true}
          onCheckedChange={(checked) =>
            void navigate({ search: { archived: checked ? true : undefined } })
          }
        />
        <Label htmlFor="show-archived">{t('showArchived')}</Label>
      </div>
      {locations.length === 0 ? (
        <p className="text-muted-foreground">{t('empty')}</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('columns.name')}</TableHead>
              <TableHead>{t('columns.kind')}</TableHead>
              <TableHead>{t('columns.status')}</TableHead>
              <TableHead>{t('columns.address')}</TableHead>
              <TableHead>{t('columns.phone')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {locations.map((location) => (
              <TableRow key={location.id}>
                <TableCell className="font-medium">
                  <Link
                    to="/locations/$id"
                    params={{ id: location.id }}
                    className="underline-offset-4 hover:underline"
                  >
                    {location.name}
                  </Link>
                </TableCell>
                <TableCell>{kinds(location.kind)}</TableCell>
                <TableCell>
                  <Badge
                    variant={
                      location.status === 'active' ? 'secondary' : 'outline'
                    }
                  >
                    {statuses(location.status)}
                  </Badge>
                </TableCell>
                <TableCell>{location.address}</TableCell>
                <TableCell>{location.phone}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
