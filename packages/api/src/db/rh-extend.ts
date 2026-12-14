// columnas de jevi en las tablas rh_* del kit: el sujeto de cada run y su procedencia de hevy (la purga de la
// desconexión borra los runs marcados). entran en schema.ts con defineRunnerHostTables al cablear runner-host; hasta
// entonces el host falso las rellena con sus defaults y fijan la X de HostPolicy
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
