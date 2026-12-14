// motor de métricas de jevi: solo funciones puras (sin io, reloj ni azar) para que cada resultado se pueda
// reproducir desde sus entradas. la versión va en cada bundle y evaluación: sube con cualquier cambio de fórmula.
export { METRICS_VERSION } from './version.js';
export type { BuildOptions, DayInput, ExerciseInput, History, RepRangeInput, SetInput, TemplateInput, WeightInput, WorkoutInput } from './types.js';
export { canonicalJson, sha256Hex } from './hash.js';
export { syntheticHistory, SYNTHETIC_PREFIX, SYNTHETIC_TDEE, type SyntheticOptions } from './synthetic.js';
export { e1rm, setLoad, classifySets } from './training/sets.js';
export { RP_LANDMARKS, volumeZone } from './training/volume.js';
