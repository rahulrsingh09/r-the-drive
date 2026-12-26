/** The Insights pages, in the order of the start page. The keys are in the URL. */
export const INSIGHT_QUESTIONS = {
  cost: 'What does driving cost?',
  efficiency: 'How far does a full battery go?',
  charging: 'Where do I charge?',
  battery: 'Is the battery healthy?',
  parked: 'What do I lose while parked?',
  lifetime: 'Since day one',
} as const;
export type InsightTab = keyof typeof INSIGHT_QUESTIONS;
export const isInsightTab = (value: unknown): value is InsightTab => typeof value === 'string' && Object.hasOwn(INSIGHT_QUESTIONS, value);
