// lo que la web ve de un run de evaluación mientras vive: si sigue trabajando, la pregunta que el agente espera que el
// titular conteste (questions-lite del kit) con la respuesta que lo reanuda en el segmento siguiente (runs.reply), y su
// feed en vivo. todo por titular y con los consentimientos y la puerta de hevy de su clase. la pregunta es texto del
// agente (y lo que leyó puede venir de off, que edita cualquiera): llega como texto plano sin caracteres de control, con
// su etiqueta de ia, y una con una url no se enseña (ni deja el run esperando: se cierra al acabar el turno); informar
// de ella cancela el run. la respuesta se valida contra su clase y sus opciones. el feed solo lleva las tools de jevi de
// la clase del run por nombre: ni argumentos (el body del evento los resume), ni resultados, ni la prosa del agente, que
// puede citar valores de salud
import { AGENT_RUN_EVENT_KIND } from '@platform/runner-protocol';
import { RUN_STATUS, QUESTION_KIND, QUESTION_OPTION_LABEL_MAX_CHARS, QUESTION_STATUS, QUESTION_TEXT_MAX_CHARS, questionOptions, type QuestionRow, type RunStatus } from '@platform/runner-host';
import {
  AGENT_ANSWER_MAX_CHARS,
  AGENT_ERRORS,
  AGENT_QUESTION_KINDS,
  backendProvider,
  RUN_FEED_LIVE_STATUSES,
  YES_NO_ANSWERS,
  type AgentQuestionKind,
  type AgentQuestionView,
  type AgentRunFeed,
  type AiLabel,
} from '@jevi/contracts';
import { recordAudit } from '../../queries/audit.js';
import { AGENT_FEED_LIMIT, AGENT_KIND, AGENT_MCP, AGENT_TOOL, API_ERRORS } from '../../constants.js';
import { runAccess, runBlocked, type RunBlock } from './access.js';
import { agentHost, type AgentRun } from './host.js';
import { hasLink, oneLine, plainText } from './untrusted.js';

// trabajando: en cola, en marcha o sin latido; waiting espera al titular (la web deja de sondear)
const WORKING: ReadonlySet<string> = new Set(RUN_FEED_LIVE_STATUSES satisfies readonly RunStatus[]);
// el nombre de una tool de jevi en el feed (claude code: mcp__<servidor>__<tool>)
const TOOL_PREFIX = `mcp__${AGENT_MCP.serverName}__`;

export type AnswerError = typeof API_ERRORS.notFound | typeof API_ERRORS.invalid | typeof AGENT_ERRORS.closed | RunBlock;

const runOf = (userId: number, runId: number | null): AgentRun | null => (runId === null ? null : (agentHost()?.runs.get(userId, runId) ?? null));

/** quién escribió lo del run: su modelo (o el de su clase) y el proveedor del backend de su máquina */
export function runAiLabel(run: AgentRun): AiLabel {
  const machine = agentHost()?.machines.list(run.userId).find((m) => m.id === run.runnerId);
  return { model: run.model ?? AGENT_KIND[run.kind].model, provider: backendProvider(machine?.backendInfo) };
}

/** el run sigue trabajando (la pantalla sondea) */
export const runWorking = (userId: number, runId: number | null): boolean => WORKING.has(runOf(userId, runId)?.status ?? '');

// de las guardadas (questionOptions del kit: ninguna si la fila no se lee), la etiqueta limpia, o el id limpio si no le
// queda nada (nunca el id tal cual: puede llevar control o dirección); una opción sin ninguno de los dos no se enseña ni
// se contesta
const optionsOf = (row: QuestionRow): { id: string; label: string }[] =>
  questionOptions(row).flatMap((option) => {
    const label = oneLine(option.label, QUESTION_OPTION_LABEL_MAX_CHARS) ?? oneLine(option.id, QUESTION_OPTION_LABEL_MAX_CHARS);
    return label ? [{ id: option.id, label }] : [];
  });

const isLiteKind = (kind: string): kind is AgentQuestionKind => (AGENT_QUESTION_KINDS as readonly string[]).includes(kind);

// la pregunta tal como la ve el titular: ninguna si no es de questions-lite, ya caducó (aunque el barrido aún no la
// cerrara), se queda sin texto o lleva un enlace (jevi nunca manda a ningún sitio)
function shownQuestion(row: QuestionRow, now: number): Omit<AgentQuestionView, 'ai'> | null {
  if (!isLiteKind(row.kind) || row.expiresAt.getTime() <= now) return null;
  const text = plainText(row.text, QUESTION_TEXT_MAX_CHARS);
  const options = optionsOf(row);
  if (!text || (row.kind === QUESTION_KIND.choice && !options.length) || [text, ...options.map((option) => option.label)].some(hasLink)) return null;
  return { id: row.id, kind: row.kind, text, options, expiresAt: row.expiresAt.getTime() };
}

const pendingRows = (run: AgentRun): QuestionRow[] => agentHost()?.questions.list(run.userId, { runId: run.id, status: [QUESTION_STATUS.pending] }) ?? [];

/** el run deja una pregunta que el titular verá: onResult solo lo deja esperando por una así */
export const awaitsAnswer = (run: AgentRun, now: number): boolean => pendingRows(run).some((row) => shownQuestion(row, now) !== null);

/** cierra las pendientes del run que el titular nunca verá (la de un enlace): el kit no lo deja esperando por ellas */
export const closeHiddenQuestions = (run: AgentRun, now: number): void =>
  pendingRows(run)
    .filter((row) => shownQuestion(row, now) === null)
    .forEach((row) => agentHost()?.questions.close(run.userId, row.id));

/** la pregunta pendiente del run, solo mientras espera al titular y no caducó */
export function pendingQuestion(userId: number, runId: number | null, now = Date.now()): AgentQuestionView | null {
  const run = runOf(userId, runId);
  if (run?.status !== RUN_STATUS.waiting) return null;
  const shown = pendingRows(run)
    .map((row) => shownQuestion(row, now))
    .find((question) => question !== null);
  return shown ? { ...shown, ai: runAiLabel(run) } : null;
}

// la respuesta tal como la lee el agente con get_answer: el id de la opción, o el texto limpio
function answerText(row: QuestionRow, answer: string): string | null {
  if (row.kind === QUESTION_KIND.yesNo) return (YES_NO_ANSWERS as readonly string[]).includes(answer) ? answer : null;
  if (row.kind === QUESTION_KIND.choice) return optionsOf(row).some((option) => option.id === answer) ? answer : null;
  return row.kind === QUESTION_KIND.text ? plainText(answer, AGENT_ANSWER_MAX_CHARS) : null;
}

/** contesta la pregunta pendiente de un run que espera: el kit la marca contestada y lo devuelve a la cola, y su
 *  siguiente segmento la lee con get_answer */
export function answerQuestion(userId: number, questionId: number, answer: string, now: number): { ok: true } | { error: AnswerError } {
  const host = agentHost();
  const row = host?.questions.get(userId, questionId) ?? null;
  const run = row && runOf(userId, row.runId);
  if (!host || !row || !run || !(AGENT_KIND[run.kind].tools as readonly string[]).includes(AGENT_TOOL.askUser)) return { error: API_ERRORS.notFound };
  const blocked = runBlocked(run, runAccess(run));
  if (blocked) return { error: blocked };
  if (row.status !== QUESTION_STATUS.pending || run.status !== RUN_STATUS.waiting || !shownQuestion(row, now)) return { error: AGENT_ERRORS.closed };
  const text = answerText(row, answer);
  if (text === null) return { error: API_ERRORS.invalid };
  // la opción elegida de una choice también queda en answer_option_id
  return host.runs.reply(userId, run.id, { text, questionId, ...(row.kind === QUESTION_KIND.choice ? { optionId: text } : {}) }) ? { ok: true } : { error: AGENT_ERRORS.closed };
}

/** informa de la pregunta que el titular ve: queda en el audit y su run se cancela (sin respuesta, la evaluación falla) */
export function reportQuestion(userId: number, questionId: number): { ok: true } | { error: typeof API_ERRORS.notFound | typeof AGENT_ERRORS.closed } {
  const host = agentHost();
  const row = host?.questions.get(userId, questionId) ?? null;
  const run = row && runOf(userId, row.runId);
  if (!host || !row || !run || !(AGENT_KIND[run.kind].tools as readonly string[]).includes(AGENT_TOOL.askUser)) return { error: API_ERRORS.notFound };
  if (row.status !== QUESTION_STATUS.pending || run.status !== RUN_STATUS.waiting || !host.runs.cancel(userId, run.id)) return { error: AGENT_ERRORS.closed };
  recordAudit(userId, 'ai.report');
  return { ok: true };
}

/** el feed en vivo de un run: su estado y las tools de su clase que llamó, por nombre (runs.events del kit: las últimas
 *  tool calls por titular, sin body) */
export function runFeed(userId: number, runId: number): AgentRunFeed | { error: AnswerError } {
  const run = runOf(userId, runId);
  if (!run) return { error: API_ERRORS.notFound };
  const blocked = runBlocked(run, runAccess(run));
  if (blocked) return { error: blocked };
  const page = agentHost()?.runs.events(userId, run.id, { limit: AGENT_FEED_LIMIT, kinds: [AGENT_RUN_EVENT_KIND.tool] });
  if (!page) return { error: API_ERRORS.notFound };
  const allowed: ReadonlySet<string> = new Set(AGENT_KIND[run.kind].tools);
  const tools = page.events.flatMap(({ seq, tool }) => {
    const name = tool?.startsWith(TOOL_PREFIX) ? tool.slice(TOOL_PREFIX.length) : null;
    return name && allowed.has(name) ? [{ seq, tool: name }] : [];
  });
  return { status: page.status, live: WORKING.has(page.status), tools };
}
