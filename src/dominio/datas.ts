import { ErroEntrada } from './erros.js';

const FORMATO = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** Timestamp em segundos → "dd/mm/aaaa hh:mm" no horário de Brasília. */
export function formatarData(tsSegundos: number | string): string {
  const partes = Object.fromEntries(FORMATO.formatToParts(new Date(Number(tsSegundos) * 1000)).map((p) => [p.type, p.value]));
  return `${partes.day}/${partes.month}/${partes.year} ${partes.hour}:${partes.minute}`;
}

function validar(aaaaMmDd: string, sufixo: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(aaaaMmDd ?? '')) {
    throw new ErroEntrada(`Data inválida "${aaaaMmDd}": use AAAA-MM-DD.`);
  }
  const [a, m, d] = aaaaMmDd.split('-').map(Number);
  const calendario = new Date(Date.UTC(a, m - 1, d));
  if (calendario.getUTCFullYear() !== a || calendario.getUTCMonth() !== m - 1 || calendario.getUTCDate() !== d) {
    throw new ErroEntrada(`Data inválida "${aaaaMmDd}": use AAAA-MM-DD.`);
  }
  return new Date(`${aaaaMmDd}${sufixo}`);
}

/** 00:00 do dia em Brasília (sem horário de verão: -03:00 fixo). */
export function inicioDoDia(aaaaMmDd: string): Date {
  return validar(aaaaMmDd, 'T00:00:00.000-03:00');
}

/** 23:59:59.999 do dia em Brasília. */
export function fimDoDia(aaaaMmDd: string): Date {
  return validar(aaaaMmDd, 'T23:59:59.999-03:00');
}
