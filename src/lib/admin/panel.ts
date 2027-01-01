/** The agency's own pages that the platform can hide ("hidden") or really shut ("off"). */
export const PANEL_PARTS = ['usage', 'ai', 'calling', 'team', 'packages', 'brand', 'domain'] as const;
export type PanelPart = (typeof PANEL_PARTS)[number];
export type Panel = Partial<Record<PanelPart, 'hidden' | 'off'>>;
