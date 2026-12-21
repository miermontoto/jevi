// el entreno sintético del escaparate en las tablas que lee el motor (plantillas, una rutina con sus rangos, entrenos con
// su payload), como lo dejaría la sync de hevy pero con hevy_derived = 0: no son datos de hevy
import { getDb } from '../db/connection.js';
import { hevyRoutine, hevyTemplate, hevyWorkout } from '../db/schema.js';

const NOT_FROM_HEVY = false;

export interface DemoTemplate {
  id: string;
  title: string;
  type: string;
  primary: string;
  secondary: string[];
}

export interface DemoRoutine {
  id: string;
  title: string;
  payloadJson: string;
}

export interface DemoWorkout {
  id: string;
  title: string;
  startTime: Date;
  endTime: Date;
  payloadJson: string;
}

export const insertDemoTraining = (userId: number, templates: readonly DemoTemplate[], routine: DemoRoutine, workouts: readonly DemoWorkout[]): void =>
  getDb().transaction((tx) => {
    const now = new Date();
    tx.insert(hevyTemplate)
      .values(templates.map((t) => ({ userId, id: t.id, title: t.title, type: t.type, primaryMuscleGroup: t.primary, secondaryMuscleGroups: t.secondary, syncedAt: now, hevyDerived: NOT_FROM_HEVY })))
      .run();
    tx.insert(hevyRoutine).values({ userId, ...routine, updatedAt: now, syncedAt: now, hevyDerived: NOT_FROM_HEVY }).run();
    if (workouts.length) tx.insert(hevyWorkout).values(workouts.map((w) => ({ userId, ...w, updatedAt: now, syncedAt: now, hevyDerived: NOT_FROM_HEVY }))).run();
  });
