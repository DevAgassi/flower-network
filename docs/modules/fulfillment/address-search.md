---
title: Address search
module: fulfillment
kind: reference
audience: [developer]
---

# Address search

Suggests delivery addresses while the customer types and finds the address of a pin on the map. Used by the checkout and the address book of the account. Overview: [Fulfillment module](README.md).

The search is a help, never a condition: when it is off, slow or down, the address is typed and the pin placed by hand, and the order goes through as usual. The order keeps what the fields hold; the API does not compare the address with the point.

## API

Code: [`apps/api/src/geocoding/`](../../../apps/api/src/geocoding/geocoding.service.ts). Both routes are public and in the [`geocode`](../platform/rate-limits.md#groups) rate-limit group.

- `POST /geocoding/search` `{ text, near? }` → `{ available, addresses }`: at most 5 addresses in the network's country (settings), those close to `near` first.
- `POST /geocoding/reverse` `{ latitude, longitude }` → `{ available, address }`: the closest house within 100 m, else a street, else `null`.

`available: false` means the search is off or its service gave no answer; it is not an error. An address is one line from the city to the house (`Київ, вулиця Хрещатик, 22`), so the customer can add a flat behind it. `precision: street` means the point is only somewhere on the street.

They are `POST` although they only read: the request log keeps the URL, and an address is personal data.

## Provider

`Geocoding` asks a [`Geocoder`](../../../apps/api/src/geocoding/geocoder.ts) (`search`, `reverse`), chosen by `GEOCODING_PROVIDER` ([configuration](../platform/configuration.md#variables)): `photon` or `none`. Another service is another class with these two methods.

[`PhotonGeocoder`](../../../apps/api/src/geocoding/photon.geocoder.ts) calls [Photon](https://github.com/komoot/photon), an open search over OpenStreetMap, at `PHOTON_URL`:

- Several shops of one building have one address, so equal addresses are shown once.
- For half a word Photon finds shops and stops rather than the street. Their street is suggested when it has a typed word.
- Names are in the local language; Photon has no Ukrainian among its translations.
- It does not forgive every typo and does not know every house or renamed street. The customer then places the pin by hand.

**Production needs its own Photon server.** The public `photon.komoot.io` is the default for development only: it promises no availability and limits heavy use. In production the search is off until `PHOTON_URL` is set.

**What leaves our server:** the typed text and a point (the pin, or a store before there is one). Not the customer's IP address, name or phone.

**Failures.** A request waits 3 seconds. After 3 failures in a row the service is not asked for 30 seconds, and one warning without the address is logged. Metric: `geocoding_requests_total{operation, result}` with `answered`, `failed` and `paused`.

## Form

[`AddressPicker`](../../../apps/web/src/checkout/address-picker.tsx) holds the address field and the map; its rules are in [`address-search.ts`](../../../apps/web/src/checkout/address-search.ts).

- It searches from 3 letters, 350 ms after the last one. Text behind a chosen house (`…, 22, кв. 5`) starts no search.
- A chosen address moves the pin, and at checkout the delivery cost follows it. After a street the form asks for the house number.
- A pin placed by the customer fills an empty field, or replaces a text that the search put there without a certain house. An address the customer typed or chose is not replaced: the form shows the address at the pin with a button **Use this address**.
- The field is a combobox: arrows, Enter and Escape work, and a screen reader hears how many addresses were found.

Tests: [`photon.geocoder.spec.ts`](../../../apps/api/src/geocoding/photon.geocoder.spec.ts), [`geocoding.service.spec.ts`](../../../apps/api/src/geocoding/geocoding.service.spec.ts), [`geocoding.e2e-spec.ts`](../../../apps/api/test/geocoding.e2e-spec.ts), [`address-search.spec.ts`](../../../apps/web/src/checkout/address-search.spec.ts). Tests never call the real service.
