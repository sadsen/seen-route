import type { DrivingProfile, Goal, Level, PrefId, Text, UnknownPolicy, Vehicle } from './types.ts';
import { DEFAULT_PARAMS } from './prefs.ts';

type Extra = Partial<Pick<DrivingProfile, 'budget' | 'unknown'>> & { params?: Partial<DrivingProfile['params']> };
const make = (id: string, ar: string, en: string, goal: Goal, avoid: PrefId[], forbid: PrefId[] = [], x: Extra = {}): DrivingProfile => ({
  id, builtin: true, goal, name: { ar, en } satisfies Text,
  levels: Object.fromEntries([...avoid.map((p) => [p, 'avoid' as Level]), ...forbid.map((p) => [p, 'forbid' as Level])]),
  params: { ...DEFAULT_PARAMS, ...x.params },
  unknown: x.unknown ?? ('allow' as UnknownPolicy),
  budget: x.budget ?? { kind: 'minutes', value: 10 },
});

export const DEFAULT_PROFILES: DrivingProfile[] = [
  make('daily', 'القيادة اليومية', 'Daily driving', 'fastest', ['unpaved', 'closures', 'traffic', 'residential'], ['ferries'], { budget: { kind: 'minutes', value: 5 } }),
  make('comfort', 'القيادة المريحة', 'Comfortable', 'comfort', ['bumps', 'turns', 'signals', 'residential', 'merges', 'closures'], ['unpaved'], { budget: { kind: 'minutes', value: 10 } }),
  make('night', 'القيادة الليلية', 'Night driving', 'comfort', ['preferLit', 'preferMain', 'narrow', 'remote', 'bumps', 'curvy'], ['unpaved'], { budget: { kind: 'percent', value: 25 }, unknown: 'avoid' }),
  make('rain', 'القيادة أثناء الأمطار', 'Rainy weather', 'comfort', ['tunnels', 'steep', 'curvy', 'weather', 'preferMain'], ['flood', 'unpaved', 'closures'], { budget: { kind: 'percent', value: 30 } }),
  make('novice', 'السائق المبتدئ', 'New driver', 'simple', ['motorways', 'roundabouts', 'merges', 'hardLefts', 'uturns', 'turns', 'preferSignalized', 'narrow'], ['unpaved'], { budget: { kind: 'percent', value: 40 } }),
  make('senior', 'كبار السن', 'Senior driver', 'comfort', ['merges', 'hardLefts', 'uturns', 'roundabouts', 'motorways', 'bumps', 'preferLit', 'narrow'], ['unpaved'], { budget: { kind: 'percent', value: 40 } }),
  make('sport', 'السيارة الرياضية', 'Sports car', 'comfort', ['bumps', 'signals', 'roundabouts', 'residential'], ['unpaved', 'rough'], { budget: { kind: 'minutes', value: 15 } }),
  make('low', 'السيارات المنخفضة', 'Low-clearance car', 'comfort', ['steep', 'flood', 'residential'], ['bumps', 'unpaved', 'rough'], { budget: { kind: 'none' }, unknown: 'allow' }),
  make('family', 'المركبات العائلية', 'Family vehicle', 'comfort', ['bumps', 'narrow', 'merges', 'preferServices', 'remote'], ['unpaved'], { budget: { kind: 'minutes', value: 15 } }),
  make('truck', 'الشاحنات', 'Truck', 'vehicle', ['residential', 'narrow', 'steep', 'roundabouts', 'uturns', 'turns', 'preferMain'], ['unpaved'], { budget: { kind: 'none' } }),
  make('caravan', 'الكرفانات', 'Caravan', 'vehicle', ['narrow', 'steep', 'uturns', 'roundabouts', 'bumps', 'residential', 'preferServices'], ['unpaved'], { budget: { kind: 'percent', value: 50 } }),
  make('desert', 'السفر البري', 'Overland travel', 'fastest', ['sand', 'preferFuel', 'preferServices'], [], { budget: { kind: 'percent', value: 30 } }),
  make('mountain', 'القيادة الجبلية', 'Mountain driving', 'comfort', ['steep', 'narrow', 'flood', 'rough'], ['sand'], { budget: { kind: 'percent', value: 40 }, params: { steepPercent: 10 } }),
  make('explore', 'التنزه والاستكشاف', 'Leisure & exploring', 'scenic', ['motorways', 'signals', 'residential'], [], { budget: { kind: 'none' } }),
];

export const DEFAULT_VEHICLE: Vehicle = { id: 'sedan', name: 'سيارة صغيرة', type: 'car', lengthM: 4.7, widthM: 1.85, heightM: 1.5, weightT: 1.6, fuel: 'petrol91', tankL: 55, per100: 8 };

export function vehiclePreset(type: Vehicle['type']): Omit<Vehicle, 'id' | 'name'> {
  const t: Record<Vehicle['type'], [number, number, number, number, Vehicle['fuel'], number, number]> = {
    car: [4.7, 1.85, 1.5, 1.6, 'petrol91', 55, 8], suv: [5.1, 2, 1.9, 2.6, 'petrol91', 90, 13], sport: [4.6, 1.95, 1.3, 1.6, 'petrol95', 60, 12],
    van: [5.4, 2.1, 2.3, 3, 'diesel', 75, 11], truck: [12, 2.55, 4, 26, 'diesel', 400, 32], caravan: [8, 2.4, 3.1, 4, 'diesel', 90, 16],
    motorcycle: [2.2, 0.9, 1.3, 0.25, 'petrol95', 17, 5], bus: [12, 2.55, 3.3, 18, 'diesel', 300, 28],
  };
  const [lengthM, widthM, heightM, weightT, fuel, tankL, per100] = t[type];
  return { type, lengthM, widthM, heightM, weightT, fuel, tankL, per100 };
}
