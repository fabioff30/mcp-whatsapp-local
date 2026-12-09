// Sem imports: o cli.ts carrega este arquivo antes de saber se o Node é novo o bastante.

/**
 * Node 22.16+ ou 24+. O `node:sqlite` existe sem flag desde o 22.13, mas a busca de texto (FTS5)
 * só veio no SQLite embutido do 22.16 e do 24.0; o Node 23 inteiro ficou sem ela.
 */
export function versaoSuportada(versao: string): boolean {
  const m = /^v?(\d+)\.(\d+)\.\d+/.exec(versao);
  if (!m) return false;
  const maior = Number(m[1]);
  const menor = Number(m[2]);
  return maior >= 24 || (maior === 22 && menor >= 16);
}

export function mensagemNodeAntigo(versao: string): string {
  return (
    `Este programa precisa do Node.js 22 (versão 22.16 ou mais nova) ou do 24 em diante, e o seu é o ${versao}.\n` +
    'Baixe e instale a versão LTS em https://nodejs.org/pt-br/download, feche e abra o terminal e rode o comando de novo.\n'
  );
}
