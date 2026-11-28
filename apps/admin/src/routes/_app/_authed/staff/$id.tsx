import { useState } from 'react';
import {
  Link,
  createFileRoute,
  notFound,
  useRouter,
} from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useTranslations } from 'use-intl';
import { PasswordDialog } from '#/components/password-dialog';
import { StaffForm, type StaffFormValues } from '#/components/staff-form';
import { Alert, AlertDescription } from '#/components/ui/alert';
import { Button } from '#/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#/components/ui/dialog';
import {
  type StaffError,
  getStaffMember,
  listLocationOptions,
  resetStaffPassword,
  updateStaff,
} from '#/server/staff.functions';
import {
  assignableRoles,
  needsLocations,
  staffActions,
} from '#/staff/permissions';

export const Route = createFileRoute('/_app/_authed/staff/$id')({
  loader: async ({ params }) => {
    const [member, locations] = await Promise.all([
      getStaffMember({ data: { id: params.id } }),
      listLocationOptions(),
    ]);
    if (!member) throw notFound();
    return { member, locations };
  },
  component: StaffDetail,
});

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id) => b.includes(id));
}

function StaffDetail() {
  const { member, locations } = Route.useLoaderData();
  const { me } = Route.useRouteContext();
  const t = useTranslations('staff.detail');
  const common = useTranslations('common');
  const router = useRouter();
  const update = useServerFn(updateStaff);
  const reset = useServerFn(resetStaffPassword);
  const [error, setError] = useState<StaffError | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [newPassword, setNewPassword] = useState<string | null>(null);

  const actions = staffActions(me, member);

  async function onSubmit(values: StaffFormValues) {
    // Only what changed: the API refuses a self-edit of role or status even if unchanged.
    const changes = {
      ...(values.name !== member.name && { name: values.name }),
      ...(values.role !== member.role && { role: values.role }),
      ...(values.status !== member.status && { status: values.status }),
      ...(needsLocations(values.role) &&
        !sameSet(values.locationIds, member.locationIds) && {
          locationIds: values.locationIds,
        }),
    };
    setSaved(false);
    if (Object.keys(changes).length === 0) return;
    setPending(true);
    setError(null);
    try {
      const result = await update({ data: { id: member.id, ...changes } });
      if (result.ok) {
        setSaved(true);
        await router.invalidate();
      } else {
        setError(result.error);
      }
    } finally {
      setPending(false);
    }
  }

  async function onReset() {
    setPending(true);
    setError(null);
    try {
      const result = await reset({ data: { id: member.id } });
      setConfirmReset(false);
      if (result.ok) setNewPassword(result.password);
      else setError(result.error);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Button asChild variant="link" className="px-0">
          <Link to="/staff">{common('back')}</Link>
        </Button>
        <h1 className="text-2xl font-semibold">{member.name}</h1>
      </div>
      {!actions.edit && (
        <Alert className="max-w-xl">
          <AlertDescription>{t('readOnly')}</AlertDescription>
        </Alert>
      )}
      {member.id === me.id && (
        <Alert className="max-w-xl">
          <AlertDescription>{t('ownAccount')}</AlertDescription>
        </Alert>
      )}
      {/* key: a saved or reloaded member starts the form from the server's values */}
      <StaffForm
        key={`${member.id}:${member.role}:${member.status}:${member.name}:${member.locationIds.join()}`}
        roles={assignableRoles(me)}
        locations={locations}
        member={member}
        actions={actions}
        submitLabel={common('save')}
        error={error}
        pending={pending}
        onSubmit={onSubmit}
      />
      {saved && !error && (
        <Alert className="max-w-xl" role="status">
          <AlertDescription>{t('saved')}</AlertDescription>
        </Alert>
      )}
      {actions.resetPassword && (
        <div>
          <Button variant="outline" onClick={() => setConfirmReset(true)}>
            {t('resetPassword')}
          </Button>
        </div>
      )}
      <Dialog open={confirmReset} onOpenChange={setConfirmReset}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('resetTitle')}</DialogTitle>
            <DialogDescription>
              {t('resetDescription', { name: member.name })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmReset(false)}>
              {common('cancel')}
            </Button>
            <Button variant="destructive" disabled={pending} onClick={onReset}>
              {t('resetConfirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {newPassword && (
        <PasswordDialog
          kind="reset"
          name={member.name}
          password={newPassword}
          onClose={async () => {
            setNewPassword(null);
            await router.invalidate();
          }}
        />
      )}
    </div>
  );
}
