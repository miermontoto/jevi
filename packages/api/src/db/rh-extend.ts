// columnas de jevi en las tablas rh_* del kit (schema.ts, defineRunnerHostTables): el sujeto de cada run y su
// procedencia de hevy, que una tool marca la primera vez que le da al agente un dato de hevy (la purga de la
// desconexión borra los runs marcados). fijan la X de HostPolicy; el host falso de desarrollo las rellena con defaults
import { integer, text } from 'drizzle-orm/sqlite-core';
import type { RhExtend } from '@platform/runner-host';
import { AGENT_SUBJECT_KINDS } from '@jevi/contracts';

export const RH_EXTEND = {
  run: {
    subjectKind: text('subject_kind', { enum: AGENT_SUBJECT_KINDS }),
    subjectId: integer('subject_id'),
    hevyDerived: integer('hevy_derived', { mode: 'boolean' }).notNull().default(false),
  },
} satisfies RhExtend;
