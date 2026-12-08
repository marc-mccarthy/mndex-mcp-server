export type PlanId = 'free' | 'pro' | 'business';

export interface Plan {
  id: PlanId;
  name: string;
  priceCentsPerMonth: number;
  callsPerDay: number;
  watchItems: number;
  apiKeys: number;
}

export const PLANS: Record<PlanId, Plan> = {
  free: { id: 'free', name: 'Free', priceCentsPerMonth: 0, callsPerDay: 25, watchItems: 0, apiKeys: 1 },
  pro: { id: 'pro', name: 'Pro', priceCentsPerMonth: 2900, callsPerDay: 2000, watchItems: 250, apiKeys: 1 },
  business: { id: 'business', name: 'Business', priceCentsPerMonth: 9900, callsPerDay: 20000, watchItems: 2500, apiKeys: 5 },
};

export function planFor(id: string): Plan {
  if (!Object.hasOwn(PLANS, id)) throw new Error(`unknown plan: ${id}`);
  return PLANS[id as PlanId];
}
