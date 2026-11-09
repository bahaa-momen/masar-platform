/**
 * Timetable conflicts: two slots on the same weekday whose times overlap
 * (touching end = start is not a conflict). Pure function, unit-tested.
 */
export interface Slot { id: string; weekday: number; start: string; end: string }

const mins = (hm: string) => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };

export function findConflicts<S extends Slot>(slots: S[]): Array<[S, S]> {
  const out: Array<[S, S]> = [];
  for (let i = 0; i < slots.length; i++) {
    for (let j = i + 1; j < slots.length; j++) {
      const a = slots[i]; const b = slots[j];
      if (a.weekday === b.weekday && mins(a.start) < mins(b.end) && mins(b.start) < mins(a.end)) out.push([a, b]);
    }
  }
  return out;
}

/** Lane (0, 1, …) for each slot so overlapping slots sit side by side. */
export function lanes<S extends Slot>(slots: S[]): Map<string, { lane: number; of: number }> {
  const res = new Map<string, { lane: number; of: number }>();
  const byDay = new Map<number, S[]>();
  for (const s of slots) byDay.set(s.weekday, [...(byDay.get(s.weekday) ?? []), s]);
  for (const list of byDay.values()) {
    const sorted = [...list].sort((a, b) => mins(a.start) - mins(b.start));
    const laneEnds: number[] = [];
    const assigned: Array<[S, number]> = [];
    for (const s of sorted) {
      let lane = laneEnds.findIndex((end) => end <= mins(s.start));
      if (lane < 0) { lane = laneEnds.length; laneEnds.push(0); }
      laneEnds[lane] = mins(s.end);
      assigned.push([s, lane]);
    }
    // A slot's lane count = lanes in use among the slots that overlap it.
    for (const [s, lane] of assigned) {
      const overlapping = assigned.filter(([o]) => mins(o.start) < mins(s.end) && mins(s.start) < mins(o.end));
      res.set(s.id, { lane, of: Math.max(...overlapping.map(([, l]) => l)) + 1 });
    }
  }
  return res;
}
