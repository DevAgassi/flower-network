interface AddressLike {
  address: string;
  latitude: number;
  longitude: number;
}

interface RecipientLike {
  name: string;
  phone: string;
}

/** Case, extra spaces and Unicode composition do not make a text different. */
function normalized(text: string): string {
  return text.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
}

/** The same place: same text and exactly the same point; the label is not compared. */
export function sameAddress(a: AddressLike, b: AddressLike): boolean {
  return (
    a.latitude === b.latitude &&
    a.longitude === b.longitude &&
    normalized(a.address) === normalized(b.address)
  );
}

/** The same person: same name and same phone digits, however it is written. */
export function sameRecipient(a: RecipientLike, b: RecipientLike): boolean {
  const digits = (phone: string) => phone.replace(/\D/g, '');
  return (
    digits(a.phone) === digits(b.phone) &&
    normalized(a.name) === normalized(b.name)
  );
}
