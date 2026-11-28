import { type FormEvent, useState } from 'react';
import { useTranslations } from 'use-intl';
import { Alert, AlertDescription } from '#/components/ui/alert';
import { Button } from '#/components/ui/button';
import { Checkbox } from '#/components/ui/checkbox';
import { Input } from '#/components/ui/input';
import { Label } from '#/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#/components/ui/select';
import type { LocationOption, StaffError } from '#/server/staff.functions';
import {
  STAFF_STATUSES,
  type StaffActions,
  type StaffMember,
  type StaffRole,
  type StaffStatus,
  needsLocations,
} from '#/staff/permissions';

export interface StaffFormValues {
  name: string;
  email: string;
  role: StaffRole;
  status: StaffStatus;
  locationIds: string[];
}

interface StaffFormProps {
  /** Roles offered in the role select (the current role is always shown). */
  roles: StaffRole[];
  locations: LocationOption[];
  /** Existing member (edit) or nothing (create). */
  member?: StaffMember;
  /** What the signed-in user may change; create mode allows everything. */
  actions: StaffActions;
  submitLabel: string;
  error: StaffError | null;
  pending: boolean;
  onSubmit: (values: StaffFormValues) => void;
}

/** Fields shared by "add staff member" and "edit staff member". Rules come from `staffActions`; the API decides. */
export function StaffForm({
  roles,
  locations,
  member,
  actions,
  submitLabel,
  error,
  pending,
  onSubmit,
}: StaffFormProps) {
  const t = useTranslations('staff.form');
  const rolesT = useTranslations('roles');
  const statusesT = useTranslations('statuses');
  const errors = useTranslations('errors');
  const common = useTranslations('common');
  const [values, setValues] = useState<StaffFormValues>({
    name: member?.name ?? '',
    email: member?.email ?? '',
    role: member?.role ?? roles[0] ?? 'florist',
    status: member?.status ?? 'active',
    locationIds: member?.locationIds ?? [],
  });

  const roleOptions = roles.includes(values.role)
    ? roles
    : [values.role, ...roles];
  const locationsVisible = needsLocations(values.role);

  function patch(next: Partial<StaffFormValues>) {
    setValues((current) => ({ ...current, ...next }));
  }

  function changeRole(role: StaffRole) {
    // Owners and admins work everywhere: no location bindings.
    patch({
      role,
      locationIds: needsLocations(role) ? values.locationIds : [],
    });
  }

  function toggleLocation(id: string, checked: boolean) {
    patch({
      locationIds: checked
        ? [...values.locationIds, id]
        : values.locationIds.filter((current) => current !== id),
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit({
      ...values,
      name: values.name.trim(),
      email: values.email.trim(),
    });
  }

  return (
    <form onSubmit={submit} className="flex max-w-xl flex-col gap-4">
      {error && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{errors(error)}</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-col gap-2">
        <Label htmlFor="staff-name">{t('name')}</Label>
        <Input
          id="staff-name"
          value={values.name}
          maxLength={200}
          required
          pattern=".*\S.*"
          title={common('notBlank')}
          disabled={!actions.edit}
          onChange={(event) => patch({ name: event.target.value })}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="staff-email">{t('email')}</Label>
        <Input
          id="staff-email"
          type="email"
          value={values.email}
          maxLength={254}
          required
          // The API cannot change an email: it is set once, when the member is created.
          disabled={member !== undefined}
          onChange={(event) => patch({ email: event.target.value })}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="staff-role">{t('role')}</Label>
        <Select
          value={values.role}
          disabled={!actions.changeRole}
          onValueChange={(role) => changeRole(role as StaffRole)}
        >
          <SelectTrigger id="staff-role" className="w-full">
            <SelectValue placeholder={t('rolePlaceholder')} />
          </SelectTrigger>
          <SelectContent>
            {roleOptions.map((role) => (
              <SelectItem key={role} value={role}>
                {rolesT(role)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {member && (
        <div className="flex flex-col gap-2">
          <Label htmlFor="staff-status">{t('status')}</Label>
          <Select
            value={values.status}
            disabled={!actions.changeStatus}
            onValueChange={(status) => patch({ status: status as StaffStatus })}
          >
            <SelectTrigger id="staff-status" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STAFF_STATUSES.map((status) => (
                <SelectItem key={status} value={status}>
                  {statusesT(status)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {locationsVisible && (
        <fieldset className="flex flex-col gap-2" disabled={!actions.edit}>
          <legend className="text-sm leading-none font-medium">
            {t('locations')}
          </legend>
          <p className="text-muted-foreground text-sm">{t('locationsHint')}</p>
          {locations.length === 0 && (
            <p className="text-muted-foreground text-sm">{t('noLocations')}</p>
          )}
          {locations.map((location) => (
            <div key={location.id} className="flex items-center gap-2">
              <Checkbox
                id={`location-${location.id}`}
                checked={values.locationIds.includes(location.id)}
                onCheckedChange={(checked) =>
                  toggleLocation(location.id, checked === true)
                }
              />
              <Label htmlFor={`location-${location.id}`}>{location.name}</Label>
            </div>
          ))}
        </fieldset>
      )}
      {actions.edit && (
        <div>
          <Button type="submit" disabled={pending}>
            {submitLabel}
          </Button>
        </div>
      )}
    </form>
  );
}
