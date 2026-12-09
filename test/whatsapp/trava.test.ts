import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, statSync, utimesSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Trava } from '../../src/whatsapp/trava.js';

let pasta: string;
let caminho: string;

beforeEach(() => {
  pasta = mkdtempSync(path.join(os.tmpdir(), 'trava-'));
  caminho = path.join(pasta, 'trava');
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(pasta, { recursive: true, force: true });
});

const vivos = () => true;

describe('Trava', () => {
  it('primeiro processo pega, segundo não', () => {
    const a = new Trava(caminho, { pid: 1, vivo: vivos });
    const b = new Trava(caminho, { pid: 2, vivo: vivos });
    expect(a.tentar()).toBe(true);
    expect(a.dona()).toBe(true);
    expect(b.tentar()).toBe(false);
    expect(b.dona()).toBe(false);
  });

  it('o arquivo da trava fica com permissão 0600', () => {
    new Trava(caminho, { pid: 1, vivo: vivos }).tentar();
    if (process.platform !== 'win32') expect(statSync(caminho).mode & 0o777).toBe(0o600);
  });

  it('emUsoPorOutro: só com outro processo vivo segurando', () => {
    let vivo = true;
    const a = new Trava(caminho, { pid: 1, vivo: () => vivo });
    const b = new Trava(caminho, { pid: 2, vivo: () => vivo });
    expect(b.emUsoPorOutro()).toBe(false); // sem trava
    a.tentar();
    expect(a.emUsoPorOutro()).toBe(false); // a própria
    expect(b.emUsoPorOutro()).toBe(true);
    vivo = false;
    expect(b.emUsoPorOutro()).toBe(false); // dono morreu: trava velha
  });

  it('liberar deixa o segundo pegar', () => {
    const a = new Trava(caminho, { pid: 1, vivo: vivos });
    const b = new Trava(caminho, { pid: 2, vivo: vivos });
    a.tentar();
    a.liberar();
    expect(existsSync(caminho)).toBe(false);
    expect(b.tentar()).toBe(true);
  });

  it('liberar de quem não é dono não apaga', () => {
    const a = new Trava(caminho, { pid: 1, vivo: vivos });
    const b = new Trava(caminho, { pid: 2, vivo: vivos });
    a.tentar();
    b.liberar();
    expect(existsSync(caminho)).toBe(true);
    expect(a.dona()).toBe(true);
  });

  it('trava de pid morto é tomada', () => {
    new Trava(caminho, { pid: 1, vivo: vivos }).tentar();
    const b = new Trava(caminho, { pid: 2, vivo: () => false });
    expect(b.tentar()).toBe(true);
    expect(b.dona()).toBe(true);
    expect(JSON.parse(readFileSync(caminho, 'utf8')).pid).toBe(2);
  });

  it('trava sem batida há mais de vidaMs é tomada', () => {
    let t = 1_000;
    const a = new Trava(caminho, { pid: 1, vivo: vivos, vidaMs: 30_000, agora: () => t });
    const b = new Trava(caminho, { pid: 2, vivo: vivos, vidaMs: 30_000, agora: () => t });
    a.tentar();
    t += 30_000;
    expect(b.tentar()).toBe(false); // exatamente na vida ainda não é velha
    t += 1;
    expect(b.tentar()).toBe(true);
    expect(a.dona()).toBe(false);
  });

  it('renovar mantém a trava viva', () => {
    let t = 0;
    const a = new Trava(caminho, { pid: 1, vivo: vivos, vidaMs: 30_000, agora: () => t });
    const b = new Trava(caminho, { pid: 2, vivo: vivos, vidaMs: 30_000, agora: () => t });
    a.tentar();
    t = 25_000;
    a.renovar();
    t = 50_000;
    expect(b.tentar()).toBe(false);
  });

  it('renovar de quem não é dono não sobrescreve', () => {
    const a = new Trava(caminho, { pid: 1, vivo: vivos });
    const b = new Trava(caminho, { pid: 2, vivo: vivos });
    a.tentar();
    b.renovar();
    expect(a.dona()).toBe(true);
  });

  it('arquivo corrompido e antigo conta como velho', () => {
    writeFileSync(caminho, 'isso não é json');
    const antigo = new Date(Date.now() - 60_000);
    utimesSync(caminho, antigo, antigo);
    const a = new Trava(caminho, { pid: 1, vivo: vivos });
    expect(a.tentar()).toBe(true);
    expect(a.dona()).toBe(true);
  });

  it('arquivo vazio ou parcial recém-criado não é tomado', () => {
    writeFileSync(caminho, '');
    const b = new Trava(caminho, { pid: 2, vivo: () => false });
    expect(b.tentar()).toBe(false);
    expect(readFileSync(caminho, 'utf8')).toBe('');
  });

  it('a criação não deixa temporários para trás', () => {
    new Trava(caminho, { pid: 1, vivo: vivos }).tentar();
    expect(readdirSync(pasta)).toEqual(['trava']);
  });

  it('guarda de tomada abandonada é removida', () => {
    writeFileSync(caminho, JSON.stringify({ pid: 99, batida: 0 }));
    writeFileSync(`${caminho}.tomada`, '');
    const antigo = new Date(Date.now() - 60_000);
    utimesSync(`${caminho}.tomada`, antigo, antigo);
    const b = new Trava(caminho, { pid: 2, vivo: () => false });
    expect(b.tentar()).toBe(false); // limpa a guarda
    expect(b.tentar()).toBe(true);
  });

  it('o vivo padrão considera o próprio processo vivo', () => {
    const a = new Trava(caminho, { pid: process.pid });
    expect(a.tentar()).toBe(true);
    expect(new Trava(caminho, { pid: process.pid + 1 }).tentar()).toBe(false);
  });

  it('dois processos vendo a mesma trava velha: só um toma', () => {
    writeFileSync(caminho, JSON.stringify({ pid: 99, batida: 0 }));
    const soOAntigoMorreu = (pid: number) => pid !== 99;
    const a = new Trava(caminho, { pid: 1, vivo: soOAntigoMorreu });
    const b = new Trava(caminho, { pid: 2, vivo: soOAntigoMorreu });
    const resultados = [a.tentar(), b.tentar()];
    expect(resultados.filter(Boolean)).toHaveLength(1);
    expect(a.dona() !== b.dona()).toBe(true);
  });

  it('duas travas no mesmo processo: uma não solta, renova nem toma a da outra', () => {
    let t = 1_000;
    const a = new Trava(caminho, { pid: 7, vivo: vivos, vidaMs: 30_000, agora: () => t });
    const b = new Trava(caminho, { pid: 7, vivo: vivos, vidaMs: 30_000, agora: () => t });
    expect(a.tentar()).toBe(true);
    expect(b.tentar()).toBe(false); // mesmo pid, mas a trava é de outra instância
    expect(b.dona()).toBe(false);
    expect(b.emUsoPorOutro()).toBe(true);

    t = 2_000;
    b.renovar();
    expect(JSON.parse(readFileSync(caminho, 'utf8')).batida).toBe(1_000);
    b.liberar();
    expect(existsSync(caminho)).toBe(true);
    expect(a.dona()).toBe(true);

    a.liberar();
    expect(b.tentar()).toBe(true);
    expect(a.dona()).toBe(false);
  });

  it('trava sem id (versão antiga) não conta como nossa, mesmo com o nosso pid', () => {
    writeFileSync(caminho, JSON.stringify({ pid: 7, batida: Date.now() }));
    const a = new Trava(caminho, { pid: 7, vivo: vivos });
    expect(a.dona()).toBe(false);
    expect(a.emUsoPorOutro()).toBe(true);
    a.liberar();
    expect(existsSync(caminho)).toBe(true);
  });

  it('adquirir espera e consegue quando o outro libera', async () => {
    vi.useFakeTimers();
    const a = new Trava(caminho, { pid: 1, vivo: vivos });
    const b = new Trava(caminho, { pid: 2, vivo: vivos });
    a.tentar();
    const p = b.adquirir(5_000);
    await vi.advanceTimersByTimeAsync(500);
    a.liberar();
    await vi.advanceTimersByTimeAsync(300);
    await expect(p).resolves.toBe(true);
    expect(b.dona()).toBe(true);
  });

  it('adquirir desiste depois de esperaMs', async () => {
    vi.useFakeTimers();
    const a = new Trava(caminho, { pid: 1, vivo: vivos });
    const b = new Trava(caminho, { pid: 2, vivo: vivos });
    a.tentar();
    const p = b.adquirir(1_000);
    await vi.advanceTimersByTimeAsync(1_500);
    await expect(p).resolves.toBe(false);
  });
});
