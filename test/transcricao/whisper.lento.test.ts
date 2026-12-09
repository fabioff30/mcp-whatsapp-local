import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { normalizar } from '../../src/dominio/texto.js';
import { criarTranscritorLocal } from '../../src/transcricao/whisper.js';

// Baixa o modelo na primeira vez (~1 min) e transcreve de verdade: só com RODAR_LENTOS=1.
// MCP_WHATSAPP_CACHE_TESTE reaproveita uma pasta de modelos entre execuções.
const lento = process.env.RODAR_LENTOS === '1' ? describe : describe.skip;

lento('transcritor local (Whisper)', () => {
  const temporaria = process.env.MCP_WHATSAPP_CACHE_TESTE ? null : mkdtempSync(join(tmpdir(), 'mwl-modelos-'));
  const pasta = process.env.MCP_WHATSAPP_CACHE_TESTE ?? temporaria!;
  afterAll(() => {
    if (temporaria) rmSync(temporaria, { recursive: true, force: true });
  });

  it('transcreve a fixture e contém "reunião"', async () => {
    const transcritor = criarTranscritorLocal({ pastaModelos: pasta, modelo: 'base' });
    const ogg = new Uint8Array(readFileSync(new URL('../fixtures/audio/fala-pt.ogg', import.meta.url)));
    const texto = await transcritor.transcrever(ogg);
    expect(normalizar(texto)).toContain(normalizar('reunião'));
    expect(transcritor.estadoModelo()).toEqual({ estado: 'pronto', progresso: null });

    // um novo transcritor (como depois de reiniciar o processo) já enxerga o modelo no disco
    const reiniciado = criarTranscritorLocal({ pastaModelos: pasta, modelo: 'base' });
    expect(reiniciado.estadoModelo()).toEqual({ estado: 'pronto', progresso: null });
    // e o modelo "small", que não foi baixado, segue ausente
    expect(criarTranscritorLocal({ pastaModelos: pasta, modelo: 'small' }).estadoModelo().estado).toBe('ausente');
  }, 300_000);
});
