// la evaluación de un entreno (j6b): el agente del titular interpreta su workout_bundle/1 (workout_eval/1, con el mismo
// lint que la semanal) tras sincronizarse un entreno nuevo (petición fija, como mucho una al día) o con el botón. todo
// sale de hevy: solo con la puerta de ia de hevy abierta
import type { AgentError, AgentQuestionView, AiLabel } from './agent.js';
import type { EvaluationBody, WeeklyStatus, WeeklyTrigger } from './weekly.js';

export const WORKOUT_EVAL_SCHEMA = 'workout_eval/1';

export interface WorkoutEvaluation extends EvaluationBody {
  schema: typeof WORKOUT_EVAL_SCHEMA;
}

// trigger y status son los de la semanal: petición fija o botón; evaluating, done o failed
export interface WorkoutEvaluationView {
  id: number;
  workoutId: string;
  trigger: WeeklyTrigger;
  status: WeeklyStatus;
  createdAt: number;
  evaluation: WorkoutEvaluation | null;
  ai: AiLabel | null;
  reported: boolean;
  live: boolean;
  runId: number | null;
  question: AgentQuestionView | null;
}

export const WORKOUT_EVALUATIONS_QUERY = { workout: 'workout' } as const;

export interface WorkoutEvaluationsResponse {
  // la petición fija tras cada entreno nuevo
  standing: boolean;
  // este servidor la programa (con HEVY_AI_APPROVAL on_demand, no: solo el botón)
  scheduled: boolean;
  // por qué no se puede pedir ahora (consentimiento, runner, la puerta de hevy); null = se puede
  blocked: AgentError | null;
  // las de los entrenos recientes, o la del pedido (WORKOUT_EVALUATIONS_QUERY.workout)
  evaluations: WorkoutEvaluationView[];
}

export interface WorkoutEvaluationRequest {
  workoutId: string;
}
