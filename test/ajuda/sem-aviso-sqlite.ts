// O node:sqlite imprime um ExperimentalWarning nas versões 22.x; filtra só esse aviso.
const original = process.emitWarning.bind(process);
process.emitWarning = ((aviso: any, ...resto: any[]) => {
  const texto = typeof aviso === 'string' ? aviso : aviso?.message ?? '';
  if (/SQLite is an experimental feature/i.test(texto)) return;
  return (original as any)(aviso, ...resto);
}) as typeof process.emitWarning;
