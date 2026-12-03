import { type FormEvent, useState } from 'react';
import { useTranslations } from 'use-intl';
import { FormError } from '#/components/form-error';
import { HoursEditor } from '#/components/hours-editor';
import { Alert, AlertDescription } from '#/components/ui/alert';
import { Button } from '#/components/ui/button';
import { Input } from '#/components/ui/input';
import { Label } from '#/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#/components/ui/select';
import {
  type CoordinateProblem,
  type LocationKind,
  parseCoordinates,
} from '#/locations/coordinates';
import {
  type OpeningHours,
  formToHours,
  hoursToForm,
  validateHours,
} from '#/locations/hours';
import type { ApiError } from '#/server/failure';
import type { Location } from '#/server/locations.functions';

export const LOCATION_KINDS = [
  'store',
  'warehouse',
] as const satisfies readonly LocationKind[];

/** What the form hands over once its own checks pass. Empty optional fields are `null`. */
export interface LocationFormValues {
  name: string;
  kind: LocationKind;
  address: string;
  latitude: number | null;
  longitude: number | null;
  phone: string | null;
  /** Hours a ready pickup order waits before it expires (1..168). */
  pickupHoldHours: number;
  hours: OpeningHours[];
}

interface LocationFormProps {
  /** Existing location (edit) or nothing (create). */
  location?: Location;
  submitLabel: string;
  error: ApiError | null;
  pending: boolean;
  onSubmit: (values: LocationFormValues) => void;
}

/** Fields shared by "add location" and "edit location", with the client-side checks the API repeats. */
export function LocationForm({
  location,
  submitLabel,
  error,
  pending,
  onSubmit,
}: LocationFormProps) {
  const t = useTranslations('locations.form');
  const kinds = useTranslations('locations.kinds');
  const common = useTranslations('common');
  const [name, setName] = useState(location?.name ?? '');
  const [kind, setKind] = useState<LocationKind>(location?.kind ?? 'store');
  const [address, setAddress] = useState(location?.address ?? '');
  const [latitude, setLatitude] = useState(
    location?.latitude == null ? '' : String(location.latitude),
  );
  const [longitude, setLongitude] = useState(
    location?.longitude == null ? '' : String(location.longitude),
  );
  const [phone, setPhone] = useState(location?.phone ?? '');
  const [pickupHold, setPickupHold] = useState(
    String(location?.pickupHoldHours ?? 24),
  );
  const [days, setDays] = useState(() => hoursToForm(location?.hours ?? []));
  // Problems appear after the first submit and then follow the inputs.
  const [submitted, setSubmitted] = useState(false);

  const coordinates = parseCoordinates(kind, latitude, longitude);
  const coordinateProblem: CoordinateProblem | null = coordinates.ok
    ? null
    : coordinates.problem;
  const hoursProblems = validateHours(days);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(true);
    if (!coordinates.ok || hoursProblems.length > 0) return;
    onSubmit({
      name: name.trim(),
      kind,
      address: address.trim(),
      latitude: coordinates.latitude,
      longitude: coordinates.longitude,
      phone: phone.trim() === '' ? null : phone.trim(),
      // Only stores hand out pickups; a hidden field must not block the save.
      pickupHoldHours:
        kind === 'store'
          ? Number(pickupHold)
          : (location?.pickupHoldHours ?? 24),
      hours: formToHours(days),
    });
  }

  return (
    <form onSubmit={submit} className="flex max-w-xl flex-col gap-4">
      <FormError error={error} />
      <div className="flex flex-col gap-2">
        <Label htmlFor="location-name">{t('name')}</Label>
        <Input
          id="location-name"
          value={name}
          maxLength={200}
          required
          pattern=".*\S.*"
          title={common('notBlank')}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="location-kind">{t('kind')}</Label>
        <Select value={kind} onValueChange={(v) => setKind(v as LocationKind)}>
          <SelectTrigger id="location-kind" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {LOCATION_KINDS.map((option) => (
              <SelectItem key={option} value={option}>
                {kinds(option)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="location-address">{t('address')}</Label>
        <Input
          id="location-address"
          value={address}
          maxLength={500}
          required
          pattern=".*\S.*"
          title={common('notBlank')}
          onChange={(event) => setAddress(event.target.value)}
        />
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm leading-none font-medium">
          {t('coordinates')}
        </legend>
        <p className="text-muted-foreground text-sm">
          {kind === 'store' ? t('coordinatesStore') : t('coordinatesOptional')}
        </p>
        <div className="grid grid-cols-2 gap-2">
          <div className="flex flex-col gap-2">
            <Label htmlFor="location-latitude">{t('latitude')}</Label>
            <Input
              id="location-latitude"
              inputMode="decimal"
              placeholder="50.4501"
              value={latitude}
              aria-invalid={submitted && coordinateProblem !== null}
              onChange={(event) => setLatitude(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="location-longitude">{t('longitude')}</Label>
            <Input
              id="location-longitude"
              inputMode="decimal"
              placeholder="30.5234"
              value={longitude}
              aria-invalid={submitted && coordinateProblem !== null}
              onChange={(event) => setLongitude(event.target.value)}
            />
          </div>
        </div>
        {submitted && coordinateProblem && (
          <p role="alert" className="text-destructive text-sm">
            {t(`coordinateProblems.${coordinateProblem}`)}
          </p>
        )}
      </fieldset>
      <div className="flex flex-col gap-2">
        <Label htmlFor="location-phone">{t('phone')}</Label>
        <Input
          id="location-phone"
          type="tel"
          value={phone}
          maxLength={31}
          pattern="\+?[0-9 \(\)\-]{5,31}"
          title={t('phoneHint')}
          onChange={(event) => setPhone(event.target.value)}
        />
        <p className="text-muted-foreground text-sm">{t('phoneHint')}</p>
      </div>
      {kind === 'store' && (
        <div className="flex flex-col gap-2">
          <Label htmlFor="location-pickup-hold">{t('pickupHold')}</Label>
          <Input
            id="location-pickup-hold"
            type="number"
            inputMode="numeric"
            min={1}
            max={168}
            step={1}
            required
            value={pickupHold}
            onChange={(event) => setPickupHold(event.target.value)}
          />
          <p className="text-muted-foreground text-sm">{t('pickupHoldHint')}</p>
        </div>
      )}
      <HoursEditor
        days={days}
        problems={submitted ? hoursProblems : []}
        onChange={setDays}
      />
      {submitted && (!coordinates.ok || hoursProblems.length > 0) && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{t('fixProblems')}</AlertDescription>
        </Alert>
      )}
      <div>
        <Button type="submit" disabled={pending}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
