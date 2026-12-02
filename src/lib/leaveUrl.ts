import { pickOne, type ReadParams } from './pageUrlState';

// `?leave=product|credit` opens the coffee page's "You're leaving" dialog for that link (#242).
export const LEAVE_LINKS = ['product', 'credit'] as const;
export type LeaveLink = (typeof LEAVE_LINKS)[number];
export const leaveParam = (p: ReadParams): LeaveLink | undefined => pickOne(p, 'leave', LEAVE_LINKS);
