import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const modulo = new URL('../../src/transcricao/runtime-wasm.ts', import.meta.url).href;

// Roda num processo Node limpo (o vitest já mexe no sistema de módulos). Só importa o
// carregador, sem baixar nem carregar modelo, e observa tudo o que passa por require().
const script = `
import Module from 'node:module';
const pedidos = [];
const original = Module._load;
Module._load = function (pedido, ...resto) {
  const r = original.call(this, pedido, ...resto);
  if (String(pedido).includes('onnxruntime-node')) pedidos.push({ pedido, falso: r?.__semOnnxNode === true });
  return r;
};
const { carregarTransformers } = await import(${JSON.stringify(modulo)});
const a = carregarTransformers();
const b = carregarTransformers();
const t = await a;
console.log(JSON.stringify({
  pedidos,
  memoizado: a === b,
  nomeRestaurado: process.release.name,
  wasmPaths: t.env.backends.onnx.wasm.wasmPaths,
  threads: t.env.backends.onnx.wasm.numThreads,
}));
`;

describe('carregarTransformers', () => {
  it('não carrega o onnxruntime-node real, restaura process.release.name e aponta para os .wasm', () => {
    const r = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', script], {
      encoding: 'utf8',
      timeout: 60_000,
    });
    expect(r.stderr).toBe('');
    const saida = JSON.parse(r.stdout);
    // houve o pedido do pacote nativo (o transformers.js o exige ao carregar), mas só o módulo falso respondeu
    expect(saida.pedidos.length).toBeGreaterThan(0);
    expect(saida.pedidos.every((p: { falso: boolean }) => p.falso)).toBe(true);
    expect(saida.memoizado).toBe(true);
    expect(saida.nomeRestaurado).toBe('node');
    expect(saida.wasmPaths).toMatch(/^file:\/\/\/.*onnxruntime-web\/dist\/$/);
    expect(saida.threads).toBe(1);
  }, 60_000);
});
