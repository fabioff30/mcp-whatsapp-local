import { afterEach, describe, expect, it } from 'vitest';
import { comandoDoNavegador } from '../../src/pareamento/navegador.js';
import { iniciarPaginaQr } from '../../src/pareamento/pagina.js';

const abertas: { fechar(): Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(abertas.splice(0).map((p) => p.fechar()));
});
const subir = async (o: Parameters<typeof iniciarPaginaQr>[0]) => {
  const p = await iniciarPaginaQr(o);
  abertas.push(p);
  return p;
};
const vivo = (url: string) => fetch(url).then(() => true, () => false);

describe('página do QR', () => {
  it('token errado dá 404', async () => {
    const { url } = await subir({ qrAtual: () => 'qr', conectado: () => false });
    const base = new URL(url).origin;
    expect((await fetch(`${base}/errado`)).status).toBe(404);
    expect((await fetch(`${base}/`)).status).toBe(404);
    expect((await fetch(`${url}/outra`)).status).toBe(404);
    expect((await fetch(`${url}x/estado`)).status).toBe(404);
  });

  it('serve a página em português e o estado traz svg quando há QR', async () => {
    const { url } = await subir({ qrAtual: () => '2@abc,def,ghi', conectado: () => false });
    const html = await (await fetch(url)).text();
    expect(html).toContain('Aparelhos conectados');
    expect(html).toContain('Conectado! Pode fechar esta página.');
    const e: any = await (await fetch(`${url}/estado`)).json();
    expect(e.conectado).toBe(false);
    expect(e.qr_svg).toMatch(/^<\?xml|^<svg/);
  });

  it('o script da página alcança a rota de estado a partir da URL da página', async () => {
    const { url } = await subir({ qrAtual: () => 'x', conectado: () => false });
    const html = await (await fetch(url)).text();
    const expr = /fetch\((.+?),\{cache/.exec(html)![1]!;
    const alvo = new Function('location', `return ${expr}`)({ pathname: new URL(url).pathname }) as string;
    const r = await fetch(new URL(alvo, url));
    expect(r.status).toBe(200);
    expect(await r.json()).toHaveProperty('conectado', false);
  });

  it('sem QR o svg é null e, conectado, não mostra mais o QR', async () => {
    const a = await subir({ qrAtual: () => null, conectado: () => false });
    expect(await (await fetch(`${a.url}/estado`)).json()).toEqual({ qr_svg: null, conectado: false, expirado: false });
    const b = await subir({ qrAtual: () => 'x', conectado: () => true });
    expect(await (await fetch(`${b.url}/estado`)).json()).toEqual({ qr_svg: null, conectado: true, expirado: false });
  });

  it('QR que some sem conectar (pareamento desfeito) vira expirado e a página avisa', async () => {
    let qr: string | null = 'x';
    const { url } = await subir({ qrAtual: () => qr, conectado: () => false });
    expect(await (await fetch(`${url}/estado`)).json()).toMatchObject({ expirado: false });
    qr = null;
    expect(await (await fetch(`${url}/estado`)).json()).toEqual({ qr_svg: null, conectado: false, expirado: true });
    const html = await (await fetch(url)).text();
    expect(html).toContain('O QR expirou. Peça de novo para conectar o WhatsApp (ou rode o comando de novo, se começou pelo terminal).');
    expect(html).toContain('e.expirado');
  });

  it('escuta só em 127.0.0.1', async () => {
    const { url } = await subir({ qrAtual: () => null, conectado: () => false });
    expect(new URL(url).hostname).toBe('127.0.0.1');
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{32}$/);
  });

  it('fecha depois de conectado', async () => {
    let conectado = false;
    const { url } = await subir({ qrAtual: () => null, conectado: () => conectado, verificarMs: 10, margemMs: 20 });
    expect(await vivo(url)).toBe(true);
    conectado = true;
    await new Promise((r) => setTimeout(r, 150));
    expect(await vivo(url)).toBe(false);
  });

  it('falha ao consultar o estado não derruba o servidor: responde 500 e segue', async () => {
    let falhar = true;
    const conectado = () => {
      if (falhar) throw new Error('database is locked');
      return false;
    };
    const { url } = await subir({ qrAtual: () => 'x', conectado, verificarMs: 10 });
    expect((await fetch(`${url}/estado`)).status).toBe(500);
    await new Promise((r) => setTimeout(r, 50)); // o vigia roda algumas vezes com a falha
    falhar = false;
    expect((await fetch(`${url}/estado`)).status).toBe(200);
  });

  it('fecha ao passar a validade', async () => {
    const { url } = await subir({ qrAtual: () => 'x', conectado: () => false, validadeMs: 30 });
    await new Promise((r) => setTimeout(r, 150));
    expect(await vivo(url)).toBe(false);
  });
});

describe('abrirNavegador', () => {
  const url = `http://127.0.0.1:5000/${'a1b2c3d4'.repeat(4)}`;
  it('usa o comando de cada sistema, sem shell', () => {
    expect(comandoDoNavegador(url, 'darwin')).toEqual({ cmd: 'open', args: [url] });
    expect(comandoDoNavegador(url, 'win32')).toEqual({ cmd: 'cmd', args: ['/c', 'start', '""', url] });
    expect(comandoDoNavegador(url, 'linux')).toEqual({ cmd: 'xdg-open', args: [url] });
  });
  it('recusa URL fora do formato da página do QR', () => {
    expect(() => comandoDoNavegador('http://127.0.0.1:5000/x&calc', 'win32')).toThrow();
    expect(() => comandoDoNavegador('https://exemplo.com/', 'darwin')).toThrow();
  });
});
