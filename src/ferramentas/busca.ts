import { z } from 'zod';
import { formatarData } from '../dominio/datas.js';
import { paraMensagem } from '../dominio/mensagens.js';
import { encurtar, trechoComTermo } from '../dominio/texto.js';
import { AVISO_TERCEIROS, atualizar, definir } from './base.js';
import { nomeDaConversa } from './conversas.js';
import { DATA, periodoEmSegundos } from './periodo.js';
import { jidDaConversa } from './resolver.js';

const JANELA_PADRAO_DIAS = 30;

export const buscarMensagens = definir({
  nome: 'buscar_mensagens',
  descricao:
    'Procura um termo no texto e nas legendas das mensagens de um período (padrão: últimos 30 dias, sem limite máximo), ' +
    'em todas as conversas ou em uma só, sem diferenciar maiúsculas nem acentos. Resultados do mais recente para o mais antigo. ' +
    'Inclui áudios já transcritos; os não transcritos ficam de fora. ' +
    AVISO_TERCEIROS,
  schema: z.object({
    termo: z.string().trim().min(2).describe('texto a procurar'),
    conversa: z.string().min(1).optional().describe('jid ou número para buscar só nessa conversa'),
    desde: DATA.optional().describe('AAAA-MM-DD (padrão: 30 dias antes de ate)'),
    ate: DATA.optional().describe('AAAA-MM-DD, inclusive (padrão: agora)'),
    limite: z.number().int().min(1).max(50).default(20).describe('máximo de resultados (padrão 20, máx. 50)'),
  }),
  anotacoes: { readOnlyHint: true, openWorldHint: false },
  async executar(a, deps) {
    const { gte, lte } = periodoEmSegundos(a, deps.agora(), JANELA_PADRAO_DIAS);
    const { aviso } = await atualizar(deps);
    const jid = a.conversa ? jidDaConversa(a.conversa, deps.armazem).jid : undefined;

    const contatos = new Map(deps.armazem.contatos().map((c) => [c.jid, c]));
    const nomes = new Map(deps.armazem.conversas().map((c) => [c.jid, nomeDaConversa(c, contatos)]));

    // O armazém monta a consulta; aqui o termo segue como a pessoa digitou.
    const resultados = deps.armazem.buscar({ termo: a.termo, jid, gte, lte, limite: a.limite }).map((linha) => {
      const m = paraMensagem(linha);
      const fonte = m.texto || deps.armazem.transcricao(m.id) || '';
      const trecho = trechoComTermo(fonte, a.termo) ?? encurtar(fonte, 120);
      return { jid: m.jid, conversa_nome: nomes.get(m.jid) ?? m.jid, id: m.id, autor: m.autor, data: m.data, trecho };
    });

    const r: Record<string, unknown> = {
      resultados,
      periodo: { desde: formatarData(gte), ate: formatarData(lte) },
    };
    // Avisa quando o período começa antes do que há guardado: o que falta não foi verificado.
    const maisAntiga = deps.armazem.maisAntigaTs();
    if (maisAntiga !== null && gte < maisAntiga) r.historico_desde = formatarData(maisAntiga);
    if (aviso) r.aviso = aviso;
    return r;
  },
});
