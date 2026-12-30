import { Pill } from '@/components/drip/parts';
import { GOOD } from '@/lib/lab/types';

export const LAB = '/api/ai/lab';

export const LabPill = ({ score }: { score: number }) => <Pill tone={score >= GOOD ? 'good' : 'todo'}>{score}</Pill>;
