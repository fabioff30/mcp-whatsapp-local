#!/usr/bin/env node
// Os imports estáticos rodam antes de qualquer linha deste arquivo, e o resto do programa usa o
// `node:sqlite`, que não existe em Node antigo. Por isso aqui só entra o que não depende de nada;
// o resto é carregado com import() depois de conferir a versão.
import { mensagemNodeAntigo, versaoSuportada } from './versao-node.js';

if (!versaoSuportada(process.versions.node)) {
  process.stderr.write(mensagemNodeAntigo(process.versions.node));
  process.exit(1);
}

// O node:sqlite avisa que é experimental (Node 22 a 24). É inofensivo, mas assusta no terminal.
const emitirAviso = process.emitWarning.bind(process);
process.emitWarning = ((aviso: string | Error, ...resto: unknown[]) => {
  const texto = typeof aviso === 'string' ? aviso : aviso?.message ?? '';
  if (/SQLite is an experimental feature/i.test(texto)) return;
  return (emitirAviso as (...a: unknown[]) => void)(aviso, ...resto);
}) as typeof process.emitWarning;

const { executarCli } = await import('./instalador/comandos.js');
const codigo = await executarCli(process.argv.slice(2));

if (codigo !== null) {
  // Comandos: sai assim que a saída for escrita (algum timer esquecido não segura o terminal).
  await new Promise<void>((r) => process.stdout.write('', () => r()));
  await new Promise<void>((r) => process.stderr.write('', () => r()));
  process.exit(codigo);
}
