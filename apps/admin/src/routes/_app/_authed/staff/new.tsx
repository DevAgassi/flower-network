import { useState } from 'react';
import { createFileRoute, useRouter } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useTranslations } from 'use-intl';
import { PasswordDialog } from '#/components/password-dialog';
import { StaffForm, type StaffFormValues } from '#/components/staff-form';
import { requirePermission } from '#/lib/require-permission';
import {
  type StaffError,
  createStaff,
  listLocationOptions,
} from '#/server/staff.functions';
import { assignableRoles, needsLocations } from '#/staff/permissions';

export const Route = createFileRoute('/_app/_authed/staff/new')({
  beforeLoad: ({ context }) => requirePermission(context, 'staff:manage'),
  loader: () => listLocationOptions(),
  component: NewStaff,
});

function NewStaff() {
  const locations = Route.useLoaderData();
  const { me } = Route.useRouteContext();
  const t = useTranslations('staff.create');
  const router = useRouter();
  const create = useServerFn(createStaff);
  const [error, setError] = useState<StaffError | null>(null);
  const [pending, setPending] = useState(false);
  const [created, setCreated] = useState<{
    name: string;
    password: string;
  } | null>(null);

  async function onSubmit(values: StaffFormValues) {
    setPending(true);
    setError(null);
    try {
      const result = await create({
        data: {
          name: values.name,
          email: values.email,
          role: values.role,
          locationIds: needsLocations(values.role) ? values.locationIds : [],
        },
      });
      if (result.ok) {
        setCreated({ name: result.member.name, password: result.password });
      } else {
        setError(result.error);
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold">{t('title')}</h1>
        <p className="text-muted-foreground">{t('description')}</p>
      </div>
      <StaffForm
        roles={assignableRoles(me)}
        locations={locations}
        actions={{
          edit: true,
          changeRole: true,
          changeStatus: false,
          resetPassword: false,
        }}
        submitLabel={t('submit')}
        error={error}
        pending={pending}
        onSubmit={onSubmit}
      />
      {created && (
        <PasswordDialog
          kind="created"
          name={created.name}
          password={created.password}
          onClose={async () => {
            setCreated(null);
            await router.invalidate();
            await router.navigate({ to: '/staff' });
          }}
        />
      )}
    </div>
  );
}
