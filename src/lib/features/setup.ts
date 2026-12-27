import { readLabels, type Labels } from './names';
import { AGENCY_PARTS, isFeature, type Feature, type FeatureState, type Part } from './registry';

/** What an agency decides for a client: also what a package holds. */
export interface SetupInput {
  features: Partial<Record<Feature, FeatureState>>;
  hidden: Part[];
  labels: Labels;
}

/** From a request: unknown features and parts are left out. Null when it is not a setup at all. */
export function readSetup(raw: unknown): SetupInput | null {
  const { features, hidden, labels } = (raw ?? {}) as Record<string, unknown>;
  if (!features || typeof features !== 'object' || !Array.isArray(hidden)) return null;
  return {
    features: Object.fromEntries(
      Object.entries(features).filter(([key, state]) => isFeature(key) && (state === 'off' || state === 'hidden')),
    ),
    hidden: AGENCY_PARTS.filter((p) => hidden.includes(p)),
    labels: readLabels(labels),
  };
}
