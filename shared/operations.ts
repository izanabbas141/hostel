/** Lists used by both sides. */
export const COMPLAINT_CATEGORIES = ['Electricity', 'Water', 'Internet', 'Cleaning', 'Mess', 'Room or furniture', 'Security', 'Noise or behaviour', 'Other'] as const;
export const MEALS = ['Breakfast', 'Lunch', 'Dinner'] as const;
export const ROLLS = ['Night', ...MEALS] as const;
export const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
/** 1 is Monday. */
export const weekday = (date: string) => new Date(date).getUTCDay() || 7;
