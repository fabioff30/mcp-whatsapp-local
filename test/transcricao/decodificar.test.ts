import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ErroEntrada } from '../../src/dominio/erros.js';
import { oggOpusParaPcm16k } from '../../src/transcricao/decodificar.js';

describe('oggOpusParaPcm16k', () => {
  it('decodifica a fixture em ~20 s de PCM a 16 kHz', async () => {
    const ogg = new Uint8Array(readFileSync(new URL('../fixtures/audio/fala-pt.ogg', import.meta.url)));
    const pcm = await oggOpusParaPcm16k(ogg);
    expect(pcm).toBeInstanceOf(Float32Array);
    expect(pcm.length / 16000).toBeGreaterThan(15);
    expect(pcm.length / 16000).toBeLessThan(25);
  });

  it('bytes aleatórios lançam ErroEntrada', async () => {
    await expect(oggOpusParaPcm16k(new Uint8Array(randomBytes(4096)))).rejects.toThrow(ErroEntrada);
    await expect(oggOpusParaPcm16k(new Uint8Array(0))).rejects.toThrow('Formato de áudio não suportado.');
  });
});
