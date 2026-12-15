// poda diaria del ledger de borrados: lo que pasó de DELETION_LEDGER_RETENTION_MS ya no se guarda
import { every } from '@platform/observability';
import { pruneDeletionLedger } from '../queries/ledger.js';
import { DELETION_LEDGER_PRUNE_INTERVAL_MS, DELETION_LEDGER_RETENTION_MS } from '../constants.js';

export const startLedgerJob = (): (() => void) =>
  every('prune deletion ledger', DELETION_LEDGER_PRUNE_INTERVAL_MS, (job) => job.span.setAttribute('ledger.pruned', pruneDeletionLedger(new Date(Date.now() - DELETION_LEDGER_RETENTION_MS))));
