import { randomBytes, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import QRCode from 'qrcode';

export type OpcoesPagina = {
  qrAtual(): string | null;
  conectado(): boolean;
  /** Tempo máximo no ar (padrão 10 min). */
  validadeMs?: number;
  /** De quanto em quanto tempo confere se conectou (padrão 1 s). */
  verificarMs?: number;
  /** Quanto fica no ar depois de conectar, para a página mostrar a confirmação (padrão 5 s). */
  margemMs?: number;
};

const HTML = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Conectar WhatsApp</title>
<style>
body{font-family:system-ui,sans-serif;max-width:30rem;margin:2rem auto;padding:0 1rem;text-align:center;color:#222}
#qr svg{width:18rem;height:18rem}
ol{text-align:left;line-height:1.6}
#ok{font-size:1.4rem;color:#0a7a3d}
#expirou{font-size:1.2rem;color:#a33}
</style></head><body>
<h1>Conectar WhatsApp</h1>
<div id="qr">Gerando o QR...</div>
<p id="ok" hidden>Conectado! Pode fechar esta página.</p>
<p id="expirou" hidden>O QR expirou. Peça de novo para conectar o WhatsApp (ou rode o comando de novo, se começou pelo terminal).</p>
<ol id="passos">
<li>No celular, abra o WhatsApp.</li>
<li>Vá em Configurações (ou nos três pontinhos) e depois em Aparelhos conectados.</li>
<li>Toque em Conectar aparelho e aponte a câmera para o QR acima.</li>
</ol>
<script>
async function atualizar(){
  try{
    const r=await fetch(location.pathname.replace(/[/]$/,'')+'/estado',{cache:'no-store'});
    const e=await r.json();
    if(e.conectado){
      document.getElementById('qr').hidden=true;
      document.getElementById('passos').hidden=true;
      document.getElementById('ok').hidden=false;
      return;
    }
    if(e.expirado){
      document.getElementById('qr').hidden=true;
      document.getElementById('passos').hidden=true;
      document.getElementById('expirou').hidden=false;
      return;
    }
    if(e.qr_svg) document.getElementById('qr').innerHTML=e.qr_svg;
  }catch(_){}
  setTimeout(atualizar,2000);
}
atualizar();
</script></body></html>`;

function mesmoToken(recebido: string, esperado: string): boolean {
  const a = Buffer.from(recebido);
  const b = Buffer.from(esperado);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Sobe uma página local (só 127.0.0.1, porta aleatória, caminho com token) que mostra o QR e
 * acompanha a conexão. Fecha sozinha depois de conectar ou passada a validade.
 */
export async function iniciarPaginaQr(o: OpcoesPagina): Promise<{ url: string; fechar(): Promise<void> }> {
  const token = randomBytes(16).toString('hex');
  const caminho = `/${token}`;
  let teveQr = false;

  const servidor = http.createServer((req, res) => {
    const cabecalhos = {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy':
        "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src data:",
    };
    const caminhoReq = (req.url ?? '').split('?')[0] ?? '';
    const ehPagina = req.method === 'GET' && mesmoToken(caminhoReq, caminho);
    const ehEstado = req.method === 'GET' && mesmoToken(caminhoReq, `${caminho}/estado`);
    if (ehPagina) {
      res.writeHead(200, { ...cabecalhos, 'Content-Type': 'text/html; charset=utf-8' }).end(HTML);
    } else if (ehEstado) {
      // Tudo dentro do async: uma falha ao ler o estado (banco ocupado, por exemplo) vira 500 em vez
      // de uma exceção solta, que derrubaria o servidor inteiro.
      (async () => {
        const qr = o.qrAtual();
        const conectado = o.conectado();
        if (qr) teveQr = true;
        // Já houve QR, ele sumiu e não conectou: o pareamento foi desfeito (QR expirou ou foi cancelado).
        const expirado = teveQr && !qr && !conectado;
        const qr_svg = qr && !conectado ? await QRCode.toString(qr, { type: 'svg' }) : null;
        res
          .writeHead(200, { ...cabecalhos, 'Content-Type': 'application/json' })
          .end(JSON.stringify({ qr_svg, conectado, expirado }));
      })().catch(() => res.writeHead(500, cabecalhos).end());
    } else {
      res.writeHead(404, cabecalhos).end();
    }
  });

  await new Promise<void>((resolve, reject) => {
    servidor.once('error', reject);
    servidor.listen(0, '127.0.0.1', resolve);
  });
  const porta = (servidor.address() as AddressInfo).port;

  let fechando: Promise<void> | null = null;
  let vigia: NodeJS.Timeout | undefined;
  let prazo: NodeJS.Timeout | undefined;
  let margem: NodeJS.Timeout | undefined;
  const fechar = (): Promise<void> => {
    fechando ??= new Promise<void>((resolve) => {
      clearInterval(vigia);
      clearTimeout(prazo);
      clearTimeout(margem);
      servidor.close(() => resolve());
      servidor.closeAllConnections();
    });
    return fechando;
  };

  prazo = setTimeout(() => void fechar(), o.validadeMs ?? 600_000);
  prazo.unref();
  vigia = setInterval(() => {
    try {
      if (!o.conectado() || margem) return;
    } catch {
      return; // não deu para ler o estado agora; tenta na próxima volta
    }
    margem = setTimeout(() => void fechar(), o.margemMs ?? 5_000);
    margem.unref();
  }, o.verificarMs ?? 1_000);
  vigia.unref();

  return { url: `http://127.0.0.1:${porta}${caminho}`, fechar };
}
