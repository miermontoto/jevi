// lo que la web ve de un run de evaluación mientras vive: si sigue trabajando, la pregunta que el agente espera que el
// titular conteste (questions-lite del kit) con la respuesta que lo reanuda en el segmento siguiente (runs.reply), y su
// feed en vivo. todo por titular y con los consentimientos y la puerta de hevy de su clase. la pregunta es texto del
// agente: llega como texto plano sin caracteres de control; la respuesta se valida contra su clase y sus opciones. el feed
// solo lleva las tools de jevi de la clase del run por nombre: ni argumentos (el body del evento los resume), ni
// resultados, ni la prosa del agente, que puede citar valores de salud
import { z } from 'zod';
import { RUN_STATUS, QUESTION_KIND, QUESTION_OPTION_LABEL_MAX_CHARS, QUESTION_STATUS, QUESTION_TEXT_MAX_CHARS, type QuestionRow, type RunStatus } from '@platform/runner-host';
import {
  AGENT_ANSWER_MAX_CHARS,
  AGENT_ERRORS,
  AGENT_QUESTION_KINDS,
  RUN_FEED_LIVE_STATUSES,
  YES_NO_ANSWERS,
  type AgentQuestionKind,
  type AgentQuestionView,
  type AgentRunFeed,
} from '@jevi/contracts';
import { listRunToolEvents } from '../../queries/agent.js';
import { AGENT_FEED_LIMIT, AGENT_KIND, AGENT_MCP, AGENT_TOOL, API_ERRORS } from '../../constants.js';
import { runAccess, runBlocked } from './access.js';
import { agentHost, type AgentRun } from './host.js';
import { oneLine, plainText } from './untrusted.js';

// trabajando: en cola, en marcha o sin latido; waiting espera al titular (la web deja de sondear)
const WORKING: ReadonlySet<string> = new Set(RUN_FEED_LIVE_STATUSES satisfies readonly RunStatus[]);
// el nombre de una tool de jevi en el feed (claude code: mcp__<servidor>__<tool>)
const TOOL_PREFIX = `mcp__${AGENT_MCP.serverName}__`;
const optionsSchema = z.array(z.object({ id: z.string(), label: z.string() }));

export type AnswerError = typeof API_ERRORS.notFound | typeof API_ERRORS.invalid | typeof AGENT_ERRORS.closed | NonNullable<ReturnType<typeof runBlocked>>;

const runOf = (userId: number, runId: number | null): AgentRun | null => (runId === null ? null : (agentHost()?.runs.get(userId, runId) ?? null));

/** el run sigue trabajando (la pantalla sondea) */
export const runWorking = (userId: number, runId: number | null): boolean => WORKING.has(runOf(userId, runId)?.status ?? '');

const optionsOf = (row: QuestionRow): { id: string; label: string }[] => {
  let raw: unknown = null;
  try {
    raw = JSON.parse(row.optionsJson ?? '[]');
  } catch {
    // una fila corrupta no tiene opciones
  }
  const parsed = optionsSchema.safeParse(raw);
  return parsed.success ? parsed.data.map((option) => ({ id: option.id, label: oneLine(option.label, QUESTION_OPTION_LABEL_MAX_CHARS) ?? option.id })) : [];
};

const isLiteKind = (kind: string): kind is AgentQuestionKind => (AGENT_QUESTION_KINDS as readonly string[]).includes(kind);

/** la pregunta pendiente del run, solo mientras espera al titular */
export function pendingQuestion(userId: number, runId: number | null): AgentQuestionView | null {
  const run = runOf(userId, runId);
  if (run?.status !== RUN_STATUS.waiting) return null;
  const row = agentHost()!.questions.list(userId, { runId: run.id, status: [QUESTION_STATUS.pending] })[0];
  if (!row || !isLiteKind(row.kind)) return null;
  return { id: row.id, kind: row.kind, text: plainText(row.text, QUESTION_TEXT_MAX_CHARS) ?? '', options: optionsOf(row), expiresAt: row.expiresAt.getTime() };
}

// la respuesta tal como la lee el agente con get_answer: el id de la opción, o el texto limpio
function answerText(row: QuestionRow, answer: string): string | null {
  if (row.kind === QUESTION_KIND.yesNo) return (YES_NO_ANSWERS as readonly string[]).includes(answer) ? answer : null;
  if (row.kind === QUESTION_KIND.choice) return optionsOf(row).some((option) => option.id === answer) ? answer : null;
  return row.kind === QUESTION_KIND.text ? plainText(answer, AGENT_ANSWER_MAX_CHARS) : null;
}

/** contesta la pregunta pendiente de un run que espera: el kit la marca contestada y lo devuelve a la cola, y su
 *  siguiente segmento la lee con get_answer */
export function answerQuestion(userId: number, questionId: number, answer: string): { ok: true } | { error: AnswerError } {
  const host = agentHost();
  const row = host?.questions.get(userId, questionId) ?? null;
  const run = row && runOf(userId, row.runId);
  if (!host || !row || !run || !(AGENT_KIND[run.kind].tools as readonly string[]).includes(AGENT_TOOL.askUser)) return { error: API_ERRORS.notFound };
  const blocked = runBlocked(run, runAccess(run));
  if (blocked) return { error: blocked };
  if (row.status !== QUESTION_STATUS.pending || run.status !== RUN_STATUS.waiting) return { error: AGENT_ERRORS.closed };
  const text = answerText(row, answer);
  if (text === null) return { error: API_ERRORS.invalid };
  return host.runs.reply(userId, run.id, { text, questionId }) ? { ok: true } : { error: AGENT_ERRORS.closed };
}

/** el feed en vivo de un run: su estado y las tools de su clase que llamó, por nombre */
export function runFeed(userId: number, runId: number): AgentRunFeed | { error: AnswerError } {
  const run = runOf(userId, runId);
  if (!run) return { error: API_ERRORS.notFound };
  const blocked = runBlocked(run, runAccess(run));
  if (blocked) return { error: blocked };
  const allowed: ReadonlySet<string> = new Set(AGENT_KIND[run.kind].tools);
  const tools = listRunToolEvents(userId, run.id, AGENT_FEED_LIMIT).flatMap(({ seq, tool }) => {
    const name = tool.startsWith(TOOL_PREFIX) ? tool.slice(TOOL_PREFIX.length) : null;
    return name && allowed.has(name) ? [{ seq, tool: name }] : [];
  });
  return { status: run.status, live: WORKING.has(run.status), tools };
}
