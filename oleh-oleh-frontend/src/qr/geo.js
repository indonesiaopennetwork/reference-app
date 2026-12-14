// Location helpers shared by the QR pages: place search / reverse geocoding
// (Photon, OpenStreetMap data, no API key) and the phone's position.

const PHOTON = 'https://photon.komoot.io';
// Searches stay inside Indonesia (minLon,minLat,maxLon,maxLat).
export const INDONESIA_BBOX = '94.9,-11.1,141.1,6.1';

// describe turns a Photon feature's properties into a title, a detail line
// and an address (the province and postcode are left out of the address).
export function describe(p) {
  const street = [p.street, p.housenumber].filter(Boolean).join(' ');
  const parts = [p.name, street, p.district || p.locality, p.city || p.county, p.state, p.postcode]
    .filter(Boolean)
    .filter((v, i, a) => a.indexOf(v) === i);
  const [title = 'Unnamed place', ...rest] = parts;
  const address = parts.filter(v => v !== p.state && v !== p.postcode).join(', ');
  return { title, detail: rest.join(', '), address };
}

// photon calls a Photon endpoint ('/api/' search or '/reverse') and returns its features.
export async function photon(path, params, signal) {
  const res = await fetch(`${PHOTON}${path}?${new URLSearchParams(params)}`, { signal });
  if (!res.ok) throw new Error(`Location search failed (${res.status})`);
  return (await res.json()).features || [];
}

// areaAt is the address at a point, or '' when it can't be looked up in time.
export async function areaAt(lat, lon, timeoutMs = 5000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const [f] = await photon('/reverse', { lat, lon, limit: 1 }, ctrl.signal);
    return f ? describe(f.properties).address : '';
  } catch {
    return '';
  } finally {
    clearTimeout(t);
  }
}

// LocationError says why the phone's position couldn't be read.
export class LocationError extends Error {
  constructor(reason, message) {
    super(message);
    this.reason = reason; // DENIED | UNAVAILABLE | TIMEOUT | UNSUPPORTED | INSECURE
  }
}

// currentPosition asks the browser for the phone's position: {lat, lon, accuracy}.
export function currentPosition() {
  return new Promise((resolve, reject) => {
    // Browsers share location only with https:// pages (and localhost).
    if (!window.isSecureContext) {
      reject(new LocationError('INSECURE', 'Location needs a secure (https://) page.'));
      return;
    }
    if (!navigator.geolocation) {
      reject(new LocationError('UNSUPPORTED', 'This browser cannot share its location.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ lat: coords.latitude, lon: coords.longitude, accuracy: coords.accuracy }),
      err => {
        if (err.code === err.PERMISSION_DENIED) reject(new LocationError('DENIED', 'Location access is blocked.'));
        else if (err.code === err.TIMEOUT) reject(new LocationError('TIMEOUT', 'Finding your location took too long.'));
        else reject(new LocationError('UNAVAILABLE', 'Your location is not available right now.'));
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    );
  });
}
