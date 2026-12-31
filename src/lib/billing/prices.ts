import type { AiUsage, SoldModel } from '@/lib/ai/types'

// Prices in one place. shortcut: written here by hand (27 Dec 2026), change
// them when Meta, an AI company or the dollar moves. Meta's own daily figures
// and a cost told by the AI company are used first wherever there are any.

/** Rupees for one dollar. */
export const USD_INR = 92.9

/** Meta's price of one delivered message to a number in India, in rupees. */
export const INDIA_RATE: Record<string, number> = { marketing: 0.8631, utility: 0.115, authentication: 0.115, service: 0.115 }

/** Dollars for a million tokens: read, wrote. */
const AI_PRICE: Record<string, [number, number]> = {
  'gemini-3.5-flash-lite': [0.3, 2.5],
  'gemini-3.8-flash': [0.825, 4.125],
  'gpt-6-luna': [0.1, 0.5],
  'openrouter/free': [0, 0],
}

/** The price list in rupees for a million tokens, when the model is on it. */
export function listPrice(model: string): { read: number; wrote: number } | null {
  const price = AI_PRICE[model] ?? AI_PRICE[model.replace(/^(models|google|openai|anthropic)\//, '')]
  return price ? { read: price[0] * USD_INR, wrote: price[1] * USD_INR } : null
}

/** `rate` is for a million tokens. */
export function byRate(rate: { read: number; wrote: number }, usage: Pick<AiUsage, 'promptTokens' | 'totalTokens'>): number {
  // What the model thought is only in the total, and is paid like writing.
  const wrote = Math.max(usage.totalTokens - usage.promptTokens, 0)
  return (usage.promptTokens * rate.read + wrote * rate.wrote) / 1_000_000
}

/** One call on the platform's key: what the client pays, and what the platform paid. */
export function soldCost(sold: SoldModel, usage: AiUsage): { cost_inr: number; cost_told: boolean; own_cost: number } {
  return {
    cost_inr: byRate(sold.price, usage),
    cost_told: true,
    own_cost: usage.costUsd !== undefined ? usage.costUsd * USD_INR : byRate(sold.cost, usage),
  }
}

/** What one AI call cost, in rupees; null when nobody knows the price. */
export function aiCost(model: string, usage: AiUsage): { cost_inr: number | null; cost_told: boolean } {
  if (usage.costUsd !== undefined) return { cost_inr: usage.costUsd * USD_INR, cost_told: true }
  const price = listPrice(model)
  return { cost_inr: price && byRate(price, usage), cost_told: false }
}
