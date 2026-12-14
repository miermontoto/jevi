// la propuesta de propose_meal, validada y calculada en código: cada línea debe ser un alimento que el run vio por sus
// tools (agent_food_ref) y que el titular puede registrar; los nutrientes salen de su ficha por 100 g y los gramos
// estimados. un fallo devuelve problemas por línea (el agente corrige y reintenta); lo dudoso, avisos que la
// propuesta conserva para la tarjeta. ni problemas ni avisos llevan valores, solo el índice de la línea y un código
import {
  GRAMS_PER_100,
  MAX_ITEM_KCAL,
  MEAL_QUESTION_MAX_CHARS,
  scaleNutrients,
  sumNutrients,
  type FoodDetail,
  type Locale,
  type MealGramBasis,
  type MealGrams,
  type MealProposal,
  type MealProposalItem,
  type MealProposalWarning,
} from '@jevi/contracts';
import { listGroundedFoodRefs } from '../../queries/agent.js';
import { getFood } from '../foods.js';
import { plainText } from './untrusted.js';
import { PROPOSAL_SANITY } from '../../constants.js';

export interface ProposedItem {
  ref: string;
  grams: MealGrams;
  basis: MealGramBasis;
  implicit?: boolean;
}

export interface ProposalInput {
  items: ProposedItem[];
  question?: string;
}

export const PROPOSAL_ISSUES = ['ungrounded', 'unknown_food', 'too_much_energy'] as const;
export type ProposalIssueCode = (typeof PROPOSAL_ISSUES)[number];
export interface ProposalIssue {
  item: number;
  code: ProposalIssueCode;
}

export type ProposalResult = { proposal: MealProposal } | { issues: ProposalIssue[] };
type Line = { issue: ProposalIssue } | { line: MealProposalItem; warnings: MealProposalWarning[] };

// la ración de referencia de un alimento: la mayor de sus raciones o la del envase
const referenceGrams = (food: FoodDetail): number | null => Math.max(0, ...food.portions.map((p) => p.grams), food.servingG ?? 0) || null;

function itemWarnings(i: number, food: FoodDetail, grams: MealGrams): MealProposalWarning[] {
  const reference = referenceGrams(food);
  const high = reference ? grams.est > reference * PROPOSAL_SANITY.maxPortionMultiple : grams.est > PROPOSAL_SANITY.noPortionMaxG;
  const low = reference !== null && grams.est < reference * PROPOSAL_SANITY.minPortionMultiple;
  return [
    ...(food.atwater.warn ? [{ item: i, code: 'atwater' as const }] : []),
    ...(high ? [{ item: i, code: 'portion_high' as const }] : []),
    ...(low ? [{ item: i, code: 'portion_low' as const }] : []),
    ...(grams.high > grams.low * PROPOSAL_SANITY.wideRangeRatio ? [{ item: i, code: 'wide_range' as const }] : []),
  ];
}

/** la propuesta de un run para su titular, o por qué no vale */
export function buildMealProposal(userId: number, runId: number, input: ProposalInput, locale: Locale): ProposalResult {
  const grounded = listGroundedFoodRefs(userId, runId, input.items.map((item) => item.ref));
  const lines = input.items.map((item, i): Line => {
    if (!grounded.has(item.ref)) return { issue: { item: i, code: 'ungrounded' } };
    const food = getFood(userId, item.ref as MealProposalItem['ref'], locale);
    if (!food) return { issue: { item: i, code: 'unknown_food' } };
    const nutrients = scaleNutrients(food.per100, item.grams.est / GRAMS_PER_100);
    if (nutrients.kcal > MAX_ITEM_KCAL) return { issue: { item: i, code: 'too_much_energy' } };
    const line: MealProposalItem = {
      ref: food.ref,
      source: food.source,
      name: food.name,
      brand: food.brand,
      grams: item.grams,
      basis: item.basis,
      implicit: item.implicit ?? false,
      nutrients,
    };
    return { line, warnings: itemWarnings(i, food, item.grams) };
  });
  const issues = lines.flatMap((entry) => ('issue' in entry ? [entry.issue] : []));
  if (issues.length) return { issues };
  const ok = lines.flatMap((entry) => ('line' in entry ? [entry] : []));
  const totals = sumNutrients(ok.map((entry) => entry.line.nutrients));
  return {
    proposal: {
      items: ok.map((entry) => entry.line),
      totals,
      question: plainText(input.question, MEAL_QUESTION_MAX_CHARS),
      warnings: [...ok.flatMap((entry) => entry.warnings), ...(totals.kcal > PROPOSAL_SANITY.mealKcalWarn ? [{ item: null, code: 'meal_energy_high' as const }] : [])],
    },
  };
}
