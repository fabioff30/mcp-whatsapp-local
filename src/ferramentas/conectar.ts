import { chmodSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import QRCode from 'qrcode';
import { garantirPasta } from '../config.js';
import { ErroEntrada } from '../dominio/erros.js';
import { abrirNavegador } from '../pareamento/navegador.js';
import { iniciarPaginaQr } from '../pareamento/pagina.js';
import { LEMBRETE_CELULAR } from '../whatsapp/tipos.js';
import { definir, RespostaComImagem } from './base.js';

const ESPERA_QR_MS = 15_000;
const PASSO_QR_MS = 100;

const MSG_JA_CONECTADO = 'Seu WhatsApp já está conectado. Para usar outro número, peça primeiro para desconectar o WhatsApp.';
const MSG_EM_ANDAMENTO =
  'Já há uma conexão em andamento. Se você ainda não confirmou no celular, termine por lá com o código ou o QR que recebeu. ' +
  'Se já confirmou, o histórico está chegando: peça para ver o status do WhatsApp.';

const instrucoesCodigo = (codigo: string) =>
  `No celular, abra o WhatsApp → Configurações (ou os três pontinhos) → Aparelhos conectados → Conectar aparelho → "Conectar com número de telefone" e digite o código ${codigo}. Depois me peça para ver o status.`;

const INSTRUCOES_QR =
  'Abri uma página no seu navegador com o QR. No celular, abra o WhatsApp → Configurações (ou os três pontinhos) → Aparelhos conectados → Conectar aparelho e aponte a câmera para o QR. Se a página não abriu, use o endereço em "pagina" ou o arquivo em "arquivo_qr". Depois me peça para ver o status.';

const INSTRUCOES_SO_IMAGEM =
  'Não consegui abrir a página do QR. Escaneie a imagem que acompanha esta resposta (ou abra o arquivo em "arquivo_qr"): no celular, abra o WhatsApp → Configurações (ou os três pontinhos) → Aparelhos conectados → Conectar aparelho e aponte a câmera para o QR. Depois me peça para ver o status.';

export const conectarWhatsapp = definir({
  nome: 'conectar_whatsapp',
  descricao:
    'Conecta este computador ao seu WhatsApp. Com o número (DDI + DDD + número), devolve um código para digitar no celular; ' +
    'sem número, abre uma página com um QR para escanear.',
  schema: z.object({
    numero: z.string().optional().describe('número com DDI e DDD, só dígitos, por exemplo 5584900000088 (opcional)'),
  }),
  anotacoes: { readOnlyHint: false, openWorldHint: true },
  async executar(a, { conexao, pastaDados, pareamento }) {
    const { estado } = conexao.estado();
    if (estado === 'sincronizando') throw new ErroEntrada(MSG_EM_ANDAMENTO);
    if (estado !== 'nao_conectado' && estado !== 'sessao_encerrada') throw new ErroEntrada(MSG_JA_CONECTADO);

    if (a.numero !== undefined && a.numero.trim() !== '') {
      const digitos = a.numero.trim();
      if (!/^\d{12,}$/.test(digitos)) {
        throw new ErroEntrada('Informe o número com DDI e DDD, por exemplo 5584900000088.');
      }
      const codigo = await conexao.parearPorCodigo(digitos);
      return { codigo, instrucoes: instrucoesCodigo(codigo) };
    }

    await conexao.iniciarPareamentoQr();
    const qr = await esperarQr(() => conexao.qrAtual());
    if (!qr) throw new ErroEntrada('Não consegui gerar o QR agora. Tente de novo em instantes.');

    const png = await QRCode.toBuffer(qr, { type: 'png', width: 400 });
    const caminho = path.join(pastaDados, 'qr.png');
    garantirPasta(pastaDados);
    writeFileSync(caminho, png, { mode: 0o600 });
    if (process.platform !== 'win32') chmodSync(caminho, 0o600);

    // A página é um conforto: se não subir ou o navegador não abrir, a imagem e o arquivo bastam.
    let url: string | null = null;
    try {
      const p = pareamento ?? { iniciarPaginaQr, abrirNavegador };
      const pagina = await p.iniciarPaginaQr({
        qrAtual: () => conexao.qrAtual(),
        // Sem QR e com sessão em andamento: o celular leu o código (ou o pareamento acabou de terminar).
        conectado: () => {
          const e = conexao.estado().estado;
          return (e === 'sincronizando' || e === 'pronto') && conexao.qrAtual() === null;
        },
      });
      url = pagina.url;
      p.abrirNavegador(url);
    } catch {
      // segue só com a imagem
    }
    return new RespostaComImagem(
      { pagina: url, arquivo_qr: caminho, instrucoes: url ? INSTRUCOES_QR : INSTRUCOES_SO_IMAGEM },
      png,
    );
  },
});

async function esperarQr(qrAtual: () => string | null): Promise<string | null> {
  const limite = Date.now() + ESPERA_QR_MS;
  for (;;) {
    const qr = qrAtual();
    if (qr) return qr;
    if (Date.now() >= limite) return null;
    await new Promise((r) => setTimeout(r, PASSO_QR_MS));
  }
}

export const desconectarWhatsapp = definir({
  nome: 'desconectar_whatsapp',
  descricao:
    'Desconecta este computador do seu WhatsApp. Com apagar_dados, apaga também todo o histórico e as transcrições guardadas aqui. Confirme com a pessoa antes.',
  schema: z.object({
    apagar_dados: z.boolean().default(false).describe('apagar também o histórico e as transcrições guardadas (padrão: não)'),
  }),
  anotacoes: { destructiveHint: true, openWorldHint: true },
  async executar(a, { conexao }) {
    const { saiuDoCelular } = await conexao.desconectar(a.apagar_dados);
    return {
      desconectado: true,
      dados_apagados: a.apagar_dados,
      ...(saiuDoCelular ? {} : { aviso: `Não consegui avisar o celular (sem internet?). ${LEMBRETE_CELULAR}` }),
    };
  },
});
