/** Minúsculas e sem acentos, para comparar textos. Preserva o comprimento em caracteres comuns. */
export function normalizar(s: string): string {
  return s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

/**
 * Procura `termo` em `texto` ignorando acento e caixa. Devolve um trecho do texto
 * original em volta da ocorrência, ou null.
 */
export function trechoComTermo(texto: string, termo: string, raio = 60): string | null {
  if (!texto || !termo) return null;
  // Normaliza caractere a caractere para manter o mapeamento de posições com o original.
  const chars = Array.from(texto);
  const normChars = chars.map((c) => normalizar(c));
  const alvo = normalizar(termo);
  const juntado = normChars.join('');
  const pos = juntado.indexOf(alvo);
  if (pos < 0) return null;
  // Converte a posição no texto normalizado para índice de caractere original.
  let acumulado = 0;
  let inicio = 0;
  for (let i = 0; i < normChars.length; i++) {
    if (acumulado >= pos) { inicio = i; break; }
    acumulado += normChars[i].length;
    inicio = i + 1;
  }
  let fim = inicio;
  let restante = alvo.length;
  while (fim < normChars.length && restante > 0) { restante -= normChars[fim].length; fim++; }
  const de = Math.max(0, inicio - raio);
  const ate = Math.min(chars.length, fim + raio);
  return `${de > 0 ? '…' : ''}${chars.slice(de, ate).join('')}${ate < chars.length ? '…' : ''}`;
}

/** Corta em `max` caracteres, terminando com "…" quando corta. */
export function encurtar(texto: string, max: number): string {
  const chars = Array.from(texto ?? '');
  if (chars.length <= max) return texto ?? '';
  return chars.slice(0, max - 1).join('') + '…';
}
