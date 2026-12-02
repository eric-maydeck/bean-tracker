// A short time zone list: zones that keep the same UTC offsets through the current year are one group, shown by one
// well-known city. Used by the setup wizard and the account page (server) and the wizard's browser-zone guess (client).

// First match wins as a group's representative; any group with none uses its first zone alphabetically.
const PREFERRED = [
  'UTC', 'Pacific/Honolulu', 'America/Anchorage', 'America/Los_Angeles', 'America/Phoenix', 'America/Denver', 'America/Chicago',
  'America/Mexico_City', 'America/New_York', 'America/Halifax', 'America/Sao_Paulo', 'America/Argentina/Buenos_Aires', 'Europe/London',
  'Europe/Paris', 'Europe/Berlin', 'Africa/Cairo', 'Africa/Johannesburg', 'Africa/Lagos', 'Africa/Nairobi', 'Europe/Moscow',
  'Asia/Dubai', 'Asia/Karachi', 'Asia/Kolkata', 'Asia/Dhaka', 'Asia/Bangkok', 'Asia/Shanghai', 'Asia/Singapore', 'Asia/Tokyo',
  'Asia/Seoul', 'Australia/Adelaide', 'Australia/Sydney', 'Australia/Brisbane', 'Pacific/Auckland'
];

// ponytail: the groups track today's rules, so zones with different past rules merge; the list is rebuilt per process (a
// year's rollover changes nothing worth caring about).
const year = new Date().getFullYear();
const samples = Array.from({ length: 24 }, (_, i) => Date.UTC(year, i >> 1, i & 1 ? 15 : 1, 12));

function offsets(zone: string): number[] | null {
  try {
    const f = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' });
    return samples.map((t) => {
      const m = /GMT(?:([+-])(\d\d):(\d\d))?/.exec(f.formatToParts(t).find((p) => p.type === 'timeZoneName')!.value)!;
      return m[1] ? (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]) : 0;
    });
  } catch {
    return null; // not a zone
  }
}
const sig = (o: number[]) => o.join();

const hhmm = (min: number) => `${min < 0 ? '−' : '+'}${String(Math.floor(Math.abs(min) / 60)).padStart(2, '0')}:${String(Math.abs(min) % 60).padStart(2, '0')}`;
function label(zone: string, o: number[]): string {
  if (zone === 'UTC') return 'UTC';
  const distinct = [...new Set(o)].sort((a, b) => a - b);
  const city = zone.split('/').pop()!.replaceAll('_', ' ');
  return `UTC${hhmm(distinct[0])}${distinct.slice(1).map((m) => `/${hhmm(m)}`).join('')} · ${city}`;
}

type Group = { rep: string; label: string; first: number };
let groups: Map<string, Group> | undefined; // signature -> group, for every zone Intl lists
function allGroups() {
  if (groups) return groups;
  const members = new Map<string, { zones: string[]; o: number[] }>();
  for (const z of new Set(['UTC', ...Intl.supportedValuesOf('timeZone')])) {
    const o = offsets(z);
    if (!o) continue;
    const g = members.get(sig(o)) ?? { zones: [], o };
    g.zones.push(z);
    members.set(sig(o), g);
  }
  groups = new Map();
  for (const [k, { zones, o }] of members) {
    const rep = PREFERRED.find((p) => zones.includes(p)) ?? zones.sort()[0];
    groups.set(k, { rep, label: label(rep, o), first: Math.min(...o) });
  }
  return groups;
}

export function zoneOptions(...keep: string[]): { value: string; label: string }[] {
  const g = allGroups();
  const out = [...g.values()].sort((a, b) => a.first - b.first || a.label.localeCompare(b.label)).map((x) => ({ value: x.rep, label: x.label }));
  for (const z of keep) {
    const o = offsets(z);
    if (o && !out.some((x) => x.value === z)) out.push({ value: z, label: label(z, o) });
  }
  return out;
}

// The representative of a zone's group. Cheap in the browser: only the zone and the preferred cities are measured unless
// the group has none of them.
export function representativeOf(zone: string): string {
  const o = offsets(zone);
  if (!o) return 'UTC';
  const s = sig(o);
  return PREFERRED.find((p) => { const po = offsets(p); return po && sig(po) === s; }) ?? allGroups().get(s)?.rep ?? zone;
}
