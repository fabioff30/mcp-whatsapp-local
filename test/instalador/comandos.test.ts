import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { acompanhar } from '../../src/instalador/comandos.js';
import type { Conexao, EstadoWhatsapp } from '../../src/whatsapp/tipos.js';
import { conexaoFalsa } from '../ajuda/conexao-falsa.js';

type Passo = { estado: EstadoWhatsapp; progresso?: number | null; qr?: string | null };

let saida: string;
let erros: string;

beforeEach(() => {
  vi.useFakeTimers({ now: 0 });
  saida = '';
  erros = '';
  vi.spyOn(process.stdout, 'write').mockImplementation((t) => ((saida += String(t)), true));
  vi.spyOn(process.stderr, 'write').mockImplementation((t) => ((erros += String(t)), true));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** Conexão cujo estado segue o roteiro, um passo por segundo (o último se repete). */
function roteiro(passos: Passo[]): Conexao {
  const atual = () => passos[Math.min(Math.floor(Date.now() / 1000), passos.length - 1)]!;
  const c = conexaoFalsa({ qrAtual: () => atual().qr ?? null });
  c.estado = () => ({ estado: atual().estado, progresso: atual().progresso ?? null, ultimaSincronizacao: null });
  return c;
}

async function rodar(conexao: Conexao, modo: 'qr' | 'codigo', segundos: number) {
  const r = acompanhar(conexao, modo);
  await vi.advanceTimersByTimeAsync(segundos * 1000);
  return r;
}

describe('acompanhar o pareamento', () => {
  it('pelo QR: avisa ao conectar, mostra a sincronização e termina quando fica pronto', async () => {
    const c = roteiro([
      { estado: 'sincronizando', progresso: 0, qr: 'QR1' },
      { estado: 'sincronizando', progresso: 0, qr: 'QR2' },
      { estado: 'sincronizando', progresso: 0, qr: null },
      { estado: 'sincronizando', progresso: 40 },
      { estado: 'sincronizando', progresso: 40 },
      { estado: 'pronto', progresso: 100 },
    ]);
    expect(await rodar(c, 'qr', 10)).toBe(0);
    expect(saida.match(/Conectado! Agora estou trazendo o histórico/g)).toHaveLength(1);
    expect(saida.match(/Sincronizando o histórico: 40%/g)).toHaveLength(1);
    expect(saida).toContain('Sincronização concluída. Tudo pronto!');
    expect(erros).toBe('');
  });

  it('pelo código: sem sinal da sincronização ainda não conectou; se o pareamento cai, pede para gerar outro código', async () => {
    const c = roteiro([
      { estado: 'sincronizando', progresso: 0 },
      { estado: 'sincronizando', progresso: 0 },
      { estado: 'sincronizando', progresso: 0 },
      { estado: 'nao_conectado' },
    ]);
    expect(await rodar(c, 'codigo', 10)).toBe(1);
    expect(saida).not.toContain('Conectado!');
    expect(erros).toContain(
      'O código expirou ou o pareamento foi cancelado no celular. Rode o comando de novo para receber outro código.',
    );
  });

  it('pelo código: o primeiro progresso conta como conectado; pronto antes dos 100% avisa que o resto vem aos poucos', async () => {
    const c = roteiro([
      { estado: 'sincronizando', progresso: 0 },
      { estado: 'sincronizando', progresso: 5 },
      { estado: 'pronto', progresso: 60 },
    ]);
    expect(await rodar(c, 'codigo', 5)).toBe(0);
    expect(saida).toContain('Conectado!');
    expect(saida).toContain('Sincronizando o histórico: 5%');
    expect(saida).toContain('O resto do histórico chega aos poucos');
  });
});
