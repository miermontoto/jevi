// motor de métricas de jevi: solo funciones puras (sin io, reloj ni azar) para que cada resultado se pueda
// reproducir desde sus entradas. la versión va en cada bundle y evaluación: sube con cualquier cambio de fórmula.
export { METRICS_VERSION } from './version.js';
export type { BuildOptions, DayInput, ExerciseInput, History, RepRangeInput, SetInput, TemplateInput, WeightInput, WorkoutInput } from './types.js';
export { buildWeekBundle } from './bundles/week.js';
export { buildWorkoutBundle } from './bundles/workout.js';
export { buildDayBundle } from './bundles/day.js';
export { exerciseHistory, exerciseList } from './exercises.js';
export { nutritionOnly, verifyHash } from './bundles/fields.js';
export { canonicalJson, sha256Hex } from './hash.js';
export { syntheticHistory, SYNTHETIC_PREFIX, SYNTHETIC_TDEE, type SyntheticOptions } from './synthetic.js';
export { e1rm, setLoad, classifySets } from './training/sets.js';
export { RP_LANDMARKS, volumeZone } from './training/volume.js';
export { routineProgressions, type RoutineProgression } from './training/progression.js';
export { macroTargets, goalRate, floorKcal, checkTargets, MAINTAIN_TOLERANCE_KCAL, type TargetsReference } from './body/targets.js';
export { tdeeWeeks, bmr, TDEE_LIMITS } from './body/tdee.js';
export { weightTrend, weightSlope } from './body/weight.js';
