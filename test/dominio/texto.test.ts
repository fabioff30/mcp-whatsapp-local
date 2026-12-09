import { describe, expect, it } from 'vitest';
import { encurtar, normalizar, trechoComTermo } from '../../src/dominio/texto.js';

describe('normalizar', () => {
  it('remove acentos e caixa', () => {
    expect(normalizar('ORÇAMENTO Ação')).toBe('orcamento acao');
  });
});

describe('trechoComTermo', () => {
  it('acha o termo ignorando acento e caixa e preserva o texto original', () => {
    expect(trechoComTermo('Segue o ORCAMENTO revisado', 'orçamento')).toContain('ORCAMENTO');
  });
  it('devolve null quando não acha', () => {
    expect(trechoComTermo('nada aqui', 'orçamento')).toBeNull();
  });
  it('recorta em volta do termo com reticências', () => {
    const texto = 'x'.repeat(200) + ' orçamento ' + 'y'.repeat(200);
    const t = trechoComTermo(texto, 'orcamento', 20)!;
    expect(t.startsWith('…')).toBe(true);
    expect(t.endsWith('…')).toBe(true);
    expect(t).toContain('orçamento');
    expect(t.length).toBeLessThan(60);
  });
});

describe('encurtar', () => {
  it('corta no tamanho máximo com reticências', () => {
    const r = encurtar('a'.repeat(200), 80);
    expect(r).toHaveLength(80);
    expect(r.endsWith('…')).toBe(true);
  });
  it('não mexe em texto curto', () => {
    expect(encurtar('oi', 80)).toBe('oi');
  });
});
