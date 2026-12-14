// los fallos de una tool que el agente debe leer (entrada que no casa con los datos, propuesta que no vale, nada que
// leer) son ToolUserError: su mensaje viaja tal cual en el isError y nunca lleva valores de salud. cualquier otro error
// es interno y llega al agente como un texto fijo (errorText del registro de @platform/mcp-server, P4b)
export class ToolUserError extends Error {
  override name = 'ToolUserError';
}

export const MCP_INTERNAL_ERROR = 'internal error';

/** el texto del isError de una tool que lanzó */
export const toolErrorText = (err: unknown): string => (err instanceof ToolUserError ? err.message : MCP_INTERNAL_ERROR);
