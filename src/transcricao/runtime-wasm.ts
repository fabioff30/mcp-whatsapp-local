// Carrega o transformers.js forçando o runtime WASM (onnxruntime-web) dentro do Node.
// Assim não dependemos do onnxruntime-node (binário nativo), que não carrega em alguns
// ambientes (Macs Intel, certos Windows). Este arquivo não importa nada relativo de
// propósito: o teste dele roda num processo filho do Node puro.
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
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

  let chaveNativo: string | undefined;
  try {
    chaveNativo = doTransformers.resolve('onnxruntime-node');
  } catch {
    // sem o pacote nativo instalado não há o que trocar
  }
  const jaEstava = chaveNativo !== undefined && doTransformers.cache[chaveNativo] !== undefined;
  const nomeOriginal = process.release.name;
  try {
    if (chaveNativo && !jaEstava) {
      doTransformers.cache[chaveNativo] = {
        id: chaveNativo,
        filename: chaveNativo,
        loaded: true,
        exports: { __semOnnxNode: true },
        children: [],
        paths: [],
      } as unknown as NodeJS.Module;
    }
    Object.defineProperty(process.release, 'name', { value: 'forcar-wasm', configurable: true });
    const modulo = await import('@huggingface/transformers');
    modulo.env.backends.onnx.wasm!.wasmPaths = pastaWasm;
    modulo.env.backends.onnx.wasm!.numThreads = 1;
    return modulo;
  } finally {
    Object.defineProperty(process.release, 'name', { value: nomeOriginal, configurable: true });
    if (chaveNativo && !jaEstava) delete doTransformers.cache[chaveNativo];
  }
}
