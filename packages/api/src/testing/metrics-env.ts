// el historial sintético de @jevi/metrics guardado en la db como lo dejarían la sync de hevy (plantillas, una rutina
// con rep_range, entrenos con su payload, pesos) y el registro de comida y completitud
import { MANUAL_SOURCE, MANUAL_WEIGHT_SOURCE } from '@jevi/contracts';
import type { History } from '@jevi/metrics';
import { getDb } from '../db/connection.js';
import { hevyRoutine, hevyTemplate, hevyWorkout, weightEntry } from '../db/schema.js';
import { createMeal, setDayCompleteness } from '../queries/meals.js';

const MINUTE_MS = 60_000;

// el historial como lo guardarían la sync de hevy y el registro de comida y peso
export function storeHistory(userId: number, h: History) {
  const now = new Date();
  const db = getDb();
  h.templates.forEach((t) =>
    db
      .insert(hevyTemplate)
      .values({ userId, id: t.id, title: t.title, type: t.type, primaryMuscleGroup: t.primary, secondaryMuscleGroups: t.secondary, syncedAt: now, hevyDerived: t.hevy_derived })
      .run(),
  );
  const exercises = h.repRanges.map((r) => ({ exercise_template_id: r.templateId, sets: [{ type: 'normal', rep_range: { start: r.min, end: r.max } }, { type: 'normal', rep_range: { start: null, end: null } }] }));
  db.insert(hevyRoutine)
    .values({ userId, id: 'syn-routine', title: 'Rutina', updatedAt: now, payloadJson: JSON.stringify({ id: 'syn-routine', exercises }), syncedAt: now })
    .run();
  h.workouts.forEach((w) => {
    const payload = {
      id: w.id,
      title: w.title,
      exercises: w.exercises.map((e) => ({
        exercise_template_id: e.templateId,
        title: e.title,
        sets: e.sets.map((s) => ({ type: s.type, weight_kg: s.weightKg, reps: s.reps, rpe: s.rpe, distance_meters: s.distanceM, duration_seconds: s.durationS })),
      })),
    };
    db.insert(hevyWorkout)
      .values({
        userId,
        id: w.id,
        title: w.title,
        startTime: new Date(w.startMs),
        endTime: new Date(w.startMs + w.durationMin * MINUTE_MS),
        updatedAt: now,
        payloadJson: JSON.stringify(payload),
        syncedAt: now,
        hevyDerived: w.hevy_derived,
      })
      .run();
  });
  h.weights.forEach((w) =>
    db
      .insert(weightEntry)
      .values({ userId, localDate: w.date, kg: w.kg, fatPct: null, source: w.hevy_derived ? 'hevy' : MANUAL_WEIGHT_SOURCE, hevyDerived: w.hevy_derived, updatedAt: now })
      .run(),
  );
  // los completos se declaran; los parciales, la mitad sí y la otra mitad salen de tener algo registrado
  h.days.forEach((d, i) => {
    createMeal(userId, { localDate: d.date, slot: 'lunch', eatenAt: null }, [
      {
        foodRef: null,
        source: MANUAL_SOURCE,
        name: 'Comida',
        brand: null,
        grams: null,
        basis: 'manual',
        nutrients: { kcal: d.kcal, protein: d.protein, carbs: d.carbs, fat: d.fat, fiber: null, sugars: null, satFat: null, salt: null, alcohol: null },
      },
    ]);
    if (d.status === 'complete' || i % 2 === 0) setDayCompleteness(userId, d.date, d.status);
  });
}
