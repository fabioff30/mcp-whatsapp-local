import { z } from 'zod';
import { fimDoDia, inicioDoDia } from '../dominio/datas.js';
import { ErroEntrada } from '../dominio/erros.js';

export const DATA = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD');

const DIA_S = 86_400;
const segundos = (d: Date) => Math.floor(d.getTime() / 1000);

/**
 * Período em segundos. `ate` vale o fim do dia em Brasília (padrão: agora); `desde` vale o começo
 * do dia (padrão: `dias` antes de `ate`). Sem teto de tamanho.
 */
export function periodoEmSegundos(a: { desde?: string; ate?: string }, agora: Date, dias: number): { gte: number; lte: number } {
  const lte = a.ate ? segundos(fimDoDia(a.ate)) : segundos(agora);
  const gte = a.desde ? segundos(inicioDoDia(a.desde)) : lte - dias * DIA_S;
  if (gte > lte) throw new ErroEntrada('A data inicial (desde) é depois da final (ate); troque uma das duas.');
  return { gte, lte };
}
