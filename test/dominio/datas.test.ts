import { describe, expect, it } from 'vitest';
import { fimDoDia, formatarData, inicioDoDia } from '../../src/dominio/datas.js';
import { ErroEntrada } from '../../src/dominio/erros.js';

describe('formatarData', () => {
  it('formata no fuso de Brasília', () => {
    expect(formatarData(1764559800)).toBe('01/12/2025 00:30'); // 2025-12-01T03:30Z
    expect(formatarData('1764559800')).toBe('01/12/2025 00:30');
  });
});

describe('inicioDoDia / fimDoDia', () => {
  it('usa meia-noite e fim do dia em Brasília', () => {
    expect(inicioDoDia('2026-11-30').toISOString()).toBe('2026-11-30T03:00:00.000Z');
    expect(fimDoDia('2026-11-30').toISOString()).toBe('2026-12-01T02:59:59.999Z');
  });
  it('inclui mensagens perto da virada do dia em Brasília', () => {
    const meiaNoiteEMeia = Date.parse('2026-11-30T03:30:00Z'); // 30/11 00:30 BRT
    const quaseMeiaNoite = Date.parse('2026-12-01T02:50:00Z'); // 30/11 23:50 BRT
    expect(meiaNoiteEMeia).toBeGreaterThanOrEqual(inicioDoDia('2026-11-30').getTime());
    expect(quaseMeiaNoite).toBeLessThanOrEqual(fimDoDia('2026-11-30').getTime());
  });
  it('rejeita formato inválido', () => {
    expect(() => inicioDoDia('30/11/2026')).toThrow(ErroEntrada);
    expect(() => fimDoDia('2026-13-45')).toThrow(ErroEntrada);
  });
});
