import { z } from 'zod';
import { formatarData } from '../dominio/datas.js';
import { paraMensagem } from '../dominio/mensagens.js';
import { AVISO_TERCEIROS, atualizar, definir } from './base.js';
import { nomeDaConversa } from './conversas.js';
import { DATA, periodoEmSegundos } from './periodo.js';

const JANELA_PADRAO_DIAS = 7;

export const pendencias = definir({
  nome: 'pendencias',
  descricao:
    'Mostra as conversas que estão esperando resposta: aquelas em que a última mensagem do período não é sua. ' +
    'Para cada uma, traz as mensagens recebidas desde a sua última resposta. ' +
    "Use para perguntas como 'o que ficou pendente no meu WhatsApp esta semana?'. " +
    'Áudios vêm com a dica de usar transcrever_audio. ' +
    AVISO_TERCEIROS,
  schema: z.object({
    desde: DATA.optional().describe('AAAA-MM-DD (padrão: 7 dias antes de ate)'),
    ate: DATA.optional().describe('AAAA-MM-DD, inclusive (padrão: agora)'),
    incluir_grupos: z.boolean().default(false).describe('incluir grupos (padrão false)'),
    limite_conversas: z.number().int().min(1).max(50).default(20).describe('máximo de conversas (padrão 20, máx. 50)'),
    mensagens_por_conversa: z.number().int().min(1).max(20).default(5).describe('mensagens recebidas por conversa (padrão 5, máx. 20)'),
  }),
  anotacoes: { readOnlyHint: true, openWorldHint: false },
  async executar(a, deps) {
    const { gte, lte } = periodoEmSegundos(a, deps.agora(), JANELA_PADRAO_DIAS);
    const { aviso } = await atualizar(deps);
    const contatos = new Map(deps.armazem.contatos().map((c) => [c.jid, c]));
    const conversas = deps.armazem
      .pendencias({
        gte,
        lte,
        incluirGrupos: a.incluir_grupos,
        limiteConversas: a.limite_conversas,
        mensagensPorConversa: a.mensagens_por_conversa,
      })
      .map((p) => ({
        jid: p.conversa.jid,
        nome: nomeDaConversa(p.conversa, contatos),
        nao_lidas: p.conversa.naoLidas,
        esperando_desde: formatarData(p.esperandoDesde),
        mensagens: p.recebidas.map(paraMensagem).map(({ jid: _jid, ...resto }) => resto),
      }));
    const r: Record<string, unknown> = {
      periodo: { desde: formatarData(gte), ate: formatarData(lte) },
      conversas,
    };
    if (aviso) r.aviso = aviso;
    return r;
  },
});
