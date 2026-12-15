// el lint de submit_evaluation y de submit_workout_evaluation (plan §9), en código y contra lo que se envió al agente (el
// bundle de la semana o del entreno): cada id de evidencia es un campo
// del bundle enviado; cada ancla lleva su puntuación, a ±1 del código o con delta_reason; como mucho 3
// recomendaciones, cada una con su métrica de éxito; y cada número citado está en lo enviado (a un 1 % o redondeado),
// salvo los enteros pequeños sin decimales. el texto llega en nfkc (lo que se guarda es lo que se miró), limpio y con su
// tope: sin dígitos no ascii ni separadores de miles (1.000, 1,000 o 1 000 no son un 1). los problemas no llevan
// valores: la ruta del campo, un código y, en un número, su ordinal dentro de ese texto
import {
  LOCAL_DATE_RE,
  WEEKLY_EVAL_LIMITS,
  type AnchorDimension,
  type EvaluationBody,
  type Field,
  type Goal,
  type UserTargets,
  type WeekBundle,
  type WeeklyFinding,
  type WeeklyRecommendation,
  type WeeklyScore,
  type WorkoutBundle,
} from '@jevi/contracts';
import { WEEKLY_LINT } from '../../constants.js';
import { oneLine, plainText } from './untrusted.js';

export interface EvaluationInput {
  summary: string;
  scores: { dimension: AnchorDimension; score: number; delta_reason?: string | undefined }[];
  findings: { text: string; evidence: string[] }[];
  recommendations: { text: string; success_metric: string; evidence: string[] }[];
}

export const LINT_ISSUES = [
  'empty',
  'unknown_id',
  'unknown_anchor',
  'duplicate_score',
  'missing_score',
  'score_delta',
  'too_many_recommendations',
  'missing_metric',
  'number',
  'separator',
  'digits',
] as const;
export type LintIssueCode = (typeof LINT_ISSUES)[number];
export interface LintIssue {
  path: string;
  code: LintIssueCode;
  // el n-ésimo número de ese texto (desde 1)
  nth?: number;
}

export type LintResult<S extends string> = { evaluation: EvaluationBody & { schema: S } } | { issues: LintIssue[] };

/** lo que recibió el agente (WeeklySent, WorkoutSent): el bundle y, en la semanal, el objetivo y los objetivos propios */
export interface LintSent {
  bundle: WeekBundle | WorkoutBundle;
  goal?: Goal;
  userTargets?: UserTargets | null;
}

const NUMBER_RE = /\d+(?:[.,]\d+)?/g;
const DECIMAL_RE = /[.,]/;
// grupos de miles (con punto, coma o un espacio de la línea): ambiguos entre decimal y millar
const GROUPED_RE = /(?<![\d.,])\d{1,3}(?:[.,\p{Zs}]\d{3})+(?!\d)/gu;
// un dígito que nfkc no lleva a ascii (árabe, devanagari…): \d no lo ve
const NON_ASCII_DIGIT_RE = /(?![0-9])\p{Nd}/u;
const NFKC = 'NFKC';
const EPSILON = 1e-9;
const ANCHOR_SLACK = 1;

const isField = (node: unknown): node is Field<unknown> => typeof node === 'object' && node !== null && 'id' in node && 'value' in node;
const fieldsOf = (fields: LintSent['bundle']['fields']): Field<unknown>[] => Object.values(fields).flatMap((value) => (Array.isArray(value) ? value : [value])).filter(isField);

// cada hoja numérica (o de texto) de lo enviado
function leaves(node: unknown, out: { numbers: number[]; strings: string[] }): void {
  if (typeof node === 'number' && Number.isFinite(node)) out.numbers.push(Math.abs(node));
  else if (typeof node === 'string') out.strings.push(node);
  else if (Array.isArray(node)) node.forEach((item) => leaves(item, out));
  else if (typeof node === 'object' && node !== null) Object.values(node).forEach((item) => leaves(item, out));
}

const roundTo = (value: number, digits: number): number => Math.round(value * 10 ** digits) / 10 ** digits;

// el número citado está en lo enviado: a un 1 % de un valor, o ese valor redondeado a sus decimales; un entero pequeño
// sin decimales siempre (1.0 no)
const quoted = (token: string, numbers: readonly number[]): boolean => {
  const value = Number(token.replace(',', '.'));
  const digits = token.split(DECIMAL_RE)[1]?.length ?? 0;
  return (
    (digits === 0 && value <= WEEKLY_LINT.freeIntegerMax) ||
    numbers.some((n) => Math.abs(value - n) <= WEEKLY_LINT.tolerance * n || Math.abs(roundTo(n, digits) - value) < EPSILON)
  );
};

/** lo que un texto puede citar: los números de lo enviado y los literales que no cuentan como números (ids y fechas del
 *  bundle: un id de plantilla de hevy lleva cifras); `extra` (la propia propuesta, la rutina leída) suma sus números y
 *  sus textos como literales */
export interface Citable {
  numbers: number[];
  literals: string[];
  ids: Set<string>;
}

export function citableOf(sent: LintSent, extra: unknown = null): Citable {
  const ids = new Set(fieldsOf(sent.bundle.fields).map((f) => f.id));
  const sentLeaves = { numbers: [] as number[], strings: [] as string[] };
  const extraLeaves = { numbers: [] as number[], strings: [] as string[] };
  leaves({ fields: sent.bundle.fields, goal: sent.goal, userTargets: sent.userTargets }, sentLeaves);
  leaves(extra, extraLeaves);
  const week = 'weekStart' in sent.bundle ? [sent.bundle.weekStart, sent.bundle.weekEnd] : [];
  const dates = [...week, ...sentLeaves.strings.filter((leaf) => LOCAL_DATE_RE.test(leaf))];
  const literals = [...new Set([...ids, ...dates, ...extraLeaves.strings])].filter(Boolean).sort((a, b) => b.length - a.length);
  return { numbers: [...sentLeaves.numbers, ...extraLeaves.numbers], literals, ids };
}

/** los problemas de los números de un texto ya limpio y en nfkc: dígitos no ascii, grupos de miles y números que no se
 *  pueden citar (por su ordinal) */
export function lintNumbers(path: string, value: string, citable: Citable): LintIssue[] {
  const bare = citable.literals.reduce((acc, literal) => acc.split(literal).join(' '), value);
  const grouped = bare.match(GROUPED_RE);
  const issues: LintIssue[] = [
    ...(NON_ASCII_DIGIT_RE.test(bare) ? [{ path, code: 'digits' as const }] : []),
    ...(grouped ? [{ path, code: 'separator' as const }] : []),
  ];
  // un grupo ya rechazado no cuenta además como número
  const loose = grouped ? bare.replace(GROUPED_RE, ' ') : bare;
  [...loose.matchAll(NUMBER_RE)].forEach(([token], i) => {
    if (!quoted(token, citable.numbers)) issues.push({ path, code: 'number', nth: i + 1 });
  });
  return issues;
}

/** el texto de una evaluación o una propuesta como se guarda: en nfkc y limpio, con su tope */
export const lintableText = (raw: string, max: number, clean = oneLine): string => clean(raw.normalize(NFKC), max) ?? '';

export function lintEvaluation<S extends string>(input: EvaluationInput, sent: LintSent, schema: S): LintResult<S> {
  const citable = citableOf(sent);
  const anchors = new Map(sent.bundle.fields.anchors.map((a) => [a.value.dimension, a.value.score]));
  const issues: LintIssue[] = [];

  const text = (path: string, raw: string, max: number, clean = oneLine, emptyCode: LintIssueCode = 'empty'): string => {
    const value = lintableText(raw, max, clean);
    if (!value) issues.push({ path, code: emptyCode });
    issues.push(...lintNumbers(path, value, citable));
    return value;
  };
  const evidence = (path: string, list: readonly string[]): string[] => {
    list.forEach((id, i) => {
      if (!citable.ids.has(id)) issues.push({ path: `${path}.evidence[${i}]`, code: 'unknown_id' });
    });
    return [...new Set(list)];
  };

  const summary = text('summary', input.summary, WEEKLY_EVAL_LIMITS.summary, plainText);
  const seen = new Set<AnchorDimension>();
  const scores = input.scores.flatMap((score, i): WeeklyScore[] => {
    const path = `scores[${i}]`;
    const anchor = anchors.get(score.dimension);
    const deltaReason = score.delta_reason ? text(`${path}.delta_reason`, score.delta_reason, WEEKLY_EVAL_LIMITS.reason) : null;
    if (anchor === undefined) issues.push({ path, code: 'unknown_anchor' });
    else if (seen.has(score.dimension)) issues.push({ path, code: 'duplicate_score' });
    else if (Math.abs(score.score - anchor) > ANCHOR_SLACK && !deltaReason) issues.push({ path, code: 'score_delta' });
    seen.add(score.dimension);
    return anchor === undefined ? [] : [{ dimension: score.dimension, score: score.score, anchor, deltaReason: deltaReason || null }];
  });
  [...anchors.keys()].filter((dimension) => !seen.has(dimension)).forEach((dimension) => issues.push({ path: `scores(${dimension})`, code: 'missing_score' }));
  const findings = input.findings.map(
    (finding, i): WeeklyFinding => ({ text: text(`findings[${i}].text`, finding.text, WEEKLY_EVAL_LIMITS.text), evidence: evidence(`findings[${i}]`, finding.evidence) }),
  );
  if (input.recommendations.length > WEEKLY_EVAL_LIMITS.recommendations) issues.push({ path: 'recommendations', code: 'too_many_recommendations' });
  const recommendations = input.recommendations.map((rec, i): WeeklyRecommendation => {
    const path = `recommendations[${i}]`;
    return {
      text: text(`${path}.text`, rec.text, WEEKLY_EVAL_LIMITS.text),
      successMetric: text(`${path}.success_metric`, rec.success_metric, WEEKLY_EVAL_LIMITS.metric, oneLine, 'missing_metric'),
      evidence: evidence(path, rec.evidence),
    };
  });
  return issues.length ? { issues } : { evaluation: { schema, summary, scores, findings, recommendations } };
}
