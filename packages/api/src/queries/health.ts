// purga de lo registrado a mano con el consentimiento de salud: comidas y sus líneas, estado de los días, alimentos
// propios, recetas y comidas guardadas, escaneos vistos, pesos y el perfil corporal (columnas de users), y lo que los
// agentes generaron con ellos (estimaciones con su foto, alimentos vistos, respuestas, los runs del kit, cuyo input,
// resultado y feed los llevan, las revisiones semanales con sus propuestas y las evaluaciones de entrenos), y el objetivo con los objetivos propios.
// va tras purgeHevyData en la misma transacción (los pesos de hevy ya no están: borra los que queden, de cualquier
// origen). off_product es compartido y no se toca
import { and, eq, isNotNull, or } from 'drizzle-orm';
import type { DeletionScope } from '@jevi/contracts';
import { getDb } from '../db/connection.js';
import {
  agentFoodRef,
  agentReply,
  dayLog,
  deletionLedger,
  meal,
  mealEstimate,
  mealItem,
  mealPhoto,
  offSeen,
  recipe,
  recipeItem,
  rhRun,
  savedMeal,
  savedMealItem,
  userFood,
  userGoal,
  users,
  weeklyEvaluation,
  weeklyProposal,
  weightEntry,
  workoutEvaluation,
} from '../db/schema.js';
import { DELETION_SUBJECT_USER_PREFIX, type AuditCounts } from '../constants.js';

const HEALTH_SCOPE: DeletionScope = 'health';

// las columnas de users que son datos de salud (el prior del tdee: sexo, nacimiento y altura): la purga las vacía y
// health-consent.test.ts exige clasificar cada columna nueva de users
export const HEALTH_USER_COLUMNS = ['bmrSex', 'birthYear', 'heightCm'] as const satisfies readonly (keyof typeof users.$inferSelect)[];

/** borra lo del titular y lo apunta en el ledger de borrados (con `at`, el instante de un borrado que se re-aplica);
 *  devuelve las filas borradas por tabla */
export const purgeHealthData = (userId: number, at = new Date()): AuditCounts =>
  getDb().transaction((tx) => {
    // las líneas antes que sus comidas: el cascade no contaría las suyas
    const counts = {
      mealPhotos: tx.delete(mealPhoto).where(eq(mealPhoto.userId, userId)).run().changes,
      mealEstimates: tx.delete(mealEstimate).where(eq(mealEstimate.userId, userId)).run().changes,
      agentRuns: tx.delete(rhRun).where(eq(rhRun.userId, userId)).run().changes,
      agentFoodRefs: tx.delete(agentFoodRef).where(eq(agentFoodRef.userId, userId)).run().changes,
      agentReplies: tx.delete(agentReply).where(eq(agentReply.userId, userId)).run().changes,
      // las propuestas antes que sus evaluaciones, por la misma razón
      weeklyProposals: tx.delete(weeklyProposal).where(eq(weeklyProposal.userId, userId)).run().changes,
      weeklyEvaluations: tx.delete(weeklyEvaluation).where(eq(weeklyEvaluation.userId, userId)).run().changes,
      workoutEvaluations: tx.delete(workoutEvaluation).where(eq(workoutEvaluation.userId, userId)).run().changes,
      goals: tx.delete(userGoal).where(eq(userGoal.userId, userId)).run().changes,
      mealItems: tx.delete(mealItem).where(eq(mealItem.userId, userId)).run().changes,
      meals: tx.delete(meal).where(eq(meal.userId, userId)).run().changes,
      savedMealItems: tx.delete(savedMealItem).where(eq(savedMealItem.userId, userId)).run().changes,
      savedMeals: tx.delete(savedMeal).where(eq(savedMeal.userId, userId)).run().changes,
      recipeItems: tx.delete(recipeItem).where(eq(recipeItem.userId, userId)).run().changes,
      recipes: tx.delete(recipe).where(eq(recipe.userId, userId)).run().changes,
      dayLogs: tx.delete(dayLog).where(eq(dayLog.userId, userId)).run().changes,
      userFoods: tx.delete(userFood).where(eq(userFood.userId, userId)).run().changes,
      offSeen: tx.delete(offSeen).where(eq(offSeen.userId, userId)).run().changes,
      weights: tx.delete(weightEntry).where(eq(weightEntry.userId, userId)).run().changes,
      // el perfil del prior del tdee vive en users: se vacía, y cuenta 1 si había algo
      bodyProfile: tx
        .update(users)
        .set(Object.fromEntries(HEALTH_USER_COLUMNS.map((column) => [column, null])))
        .where(and(eq(users.id, userId), or(...HEALTH_USER_COLUMNS.map((column) => isNotNull(users[column])))))
        .run().changes,
    };
    tx.insert(deletionLedger).values({ subject: `${DELETION_SUBJECT_USER_PREFIX}${userId}`, scope: HEALTH_SCOPE, at }).onConflictDoNothing().run();
    return counts;
  });
