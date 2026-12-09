// Carrega o transformers.js forçando o runtime WASM (onnxruntime-web) dentro do Node.
// Assim não dependemos do onnxruntime-node (binário nativo), que não carrega em alguns
// ambientes (Macs Intel, certos Windows). Este arquivo não importa nada relativo de
// propósito: o teste dele roda num processo filho do Node puro.
import { createRequire } from 'node:module';
import Module from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

type Transformers = typeof import('@huggingface/transformers');

let carregado: Promise<Transformers> | undefined;

/**
 * O transformers.js, em Node, só aceita o runtime nativo e rejeita `device: 'wasm'`.
 * Para usar o onnxruntime-web, escondemos por um instante que isto é Node
 * (`process.release.name`) enquanto o módulo é carregado, e ele escolhe o ramo "web".
 * Esse pacote, porém, dá `require('onnxruntime-node')` incondicionalmente ao carregar;
 * por isso colocamos um módulo vazio no lugar dele durante a importação. A importação
 * acontece uma única vez e tudo é restaurado no `finally`.
 */
export function carregarTransformers(): Promise<Transformers> {
  carregado ??= importar().catch((e) => {
    carregado = undefined; // permite tentar de novo
    throw e;
  });
  return carregado;
}

async function importar(): Promise<Transformers> {
  const aqui = createRequire(import.meta.url);
  const doTransformers = createRequire(aqui.resolve('@huggingface/transformers'));

  // pasta com os .wasm do onnxruntime-web: URL de arquivo terminada em "/" (o prefixo que ele espera)
  const pastaWasm = pathToFileURL(dirname(aqui.resolve('onnxruntime-web/ort-wasm-simd-threaded.wasm')) + '/').href;

  // Chave do cache do require sob a qual o transformers vai pedir o pacote nativo.
  let chaveNativo: string;
  let removido = false; // pacote nativo ausente (pacote .mcpb podado): usamos um caminho inventado
  try {
    chaveNativo = doTransformers.resolve('onnxruntime-node');
  } catch {
    chaveNativo = join(dirname(aqui.resolve('@huggingface/transformers')), '__sem-onnxruntime-node__', 'index.js');
    removido = true;
  }
  const jaEstava = doTransformers.cache[chaveNativo] !== undefined;
  const moduloInterno = Module as unknown as { _resolveFilename: (pedido: string, ...resto: unknown[]) => string };
  const resolverOriginal = moduloInterno._resolveFilename;
  const nomeOriginal = process.release.name;
  try {
    if (!jaEstava) {
      doTransformers.cache[chaveNativo] = {
        id: chaveNativo,
        filename: chaveNativo,
        loaded: true,
        exports: { __semOnnxNode: true },
        children: [],
        paths: [],
      } as unknown as NodeJS.Module;
    }
    if (removido) {
      // sem o pacote no disco o require falharia ao resolver o nome, antes de consultar o cache
      const chave = chaveNativo;
      moduloInterno._resolveFilename = function (this: unknown, pedido, ...resto) {
        return pedido === 'onnxruntime-node' ? chave : resolverOriginal.call(this, pedido, ...resto);
      };
    }
    Object.defineProperty(process.release, 'name', { value: 'forcar-wasm', configurable: true });
    const modulo = await import('@huggingface/transformers');
    modulo.env.backends.onnx.wasm!.wasmPaths = pastaWasm;
    modulo.env.backends.onnx.wasm!.numThreads = 1;
    return modulo;
  } finally {
    Object.defineProperty(process.release, 'name', { value: nomeOriginal, configurable: true });
    moduloInterno._resolveFilename = resolverOriginal;
    if (!jaEstava) delete doTransformers.cache[chaveNativo];
  }
}
