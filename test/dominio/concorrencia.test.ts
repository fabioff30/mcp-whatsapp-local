import { describe, expect, it } from 'vitest';
import { mapComLimite } from '../../src/dominio/concorrencia.js';

describe('mapComLimite', () => {
  it('respeita o limite e mantém a ordem', async () => {
    let emVoo = 0;
    let maximo = 0;
    const r = await mapComLimite([30, 10, 20, 5, 15], 2, async (ms) => {
      emVoo++;
      maximo = Math.max(maximo, emVoo);
      await new Promise((ok) => setTimeout(ok, ms));
      emVoo--;
      return ms * 2;
    });
    expect(r).toEqual([60, 20, 40, 10, 30]);
    expect(maximo).toBe(2);
  });
});
