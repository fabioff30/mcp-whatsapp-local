// Sem imports: o cli.ts carrega este arquivo antes de saber se o Node é novo o bastante.

const MINIMA = [22, 13] as const;

/** Node 22.13 ou mais novo (o primeiro com `node:sqlite` sem flag). */
export function versaoSuportada(versao: string): boolean {
  const m = /^v?(\d+)\.(\d+)\.\d+/.exec(versao);
  if (!m) return false;
  const maior = Number(m[1]);
  const menor = Number(m[2]);
  return maior > MINIMA[0] || (maior === MINIMA[0] && menor >= MINIMA[1]);
}

export function mensagemNodeAntigo(versao: string): string {
  return (
    `Este programa precisa do Node.js ${MINIMA.join('.')} ou mais novo, e o seu é o ${versao}.\n` +
    'Baixe e instale a versão LTS em https://nodejs.org/pt-br/download, feche e abra o terminal e rode o comando de novo.\n'
  );
}
